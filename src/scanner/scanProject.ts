import type {
  Confidence,
  Finding,
  IngestResult,
  ScanDelta,
  ScanReport,
  Severity,
} from '../types/scanner';
import { fnv1aHex, makeProjectFingerprint } from './hash';
import { buildCoverage } from './ingest';
import { runEnvGhost } from './envGhost';
import {
  applyInlineSuppressions,
  detectCircularImports,
  extractInlineSuppressions,
  runSecurityAndPolyglotChecks,
} from './securityAndGraph';
import { runTimeBomb } from './timeBomb';

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const CONFIDENCE_RANK: Record<Confidence, number> = {
  confirmed: 0,
  likely: 1,
  advisory: 2,
};

export function compareFindings(a: Finding, b: Finding): number {
  const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (sevDiff !== 0) return sevDiff;
  const confDiff = CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence];
  if (confDiff !== 0) return confDiff;
  const fileDiff = a.file.localeCompare(b.file);
  if (fileDiff !== 0) return fileDiff;
  if (a.line !== b.line) return a.line - b.line;
  return a.ruleId.localeCompare(b.ruleId);
}

/**
 * Computes Before vs. After delta comparing a new scan against a previous in-memory scan.
 */
export function computeScanDelta(prev: ScanReport | null, next: ScanReport): ScanDelta | null {
  if (!prev) return null;
  const prevActiveIds = new Set(prev.findings.filter((f) => !f.isHygiene).map((f) => f.id));
  const nextActiveIds = new Set(next.findings.filter((f) => !f.isHygiene).map((f) => f.id));

  let fixed = 0;
  let remaining = 0;
  for (const id of prevActiveIds) {
    if (nextActiveIds.has(id)) remaining++;
    else fixed++;
  }
  let added = 0;
  for (const id of nextActiveIds) {
    if (!prevActiveIds.has(id)) added++;
  }

  return {
    fixed,
    added,
    remaining,
    previousProject: prev.projectName,
  };
}

/**
 * Single unified pipeline for .zip, local folder, pasted snippet, and built-in fixtures.
 * Every phase is deterministic and resilient to malformed user source code.
 */
export function scanProject(ingest: IngestResult): ScanReport {
  const t0 = Date.now();
  const initialCoverage = buildCoverage(ingest, ingest.ingestDurationMs, 0);

  let envResult: ReturnType<typeof runEnvGhost>;
  try {
    envResult = runEnvGhost(ingest.files, initialCoverage);
  } catch {
    envResult = {
      findings: [],
      envVars: [],
      discoveredPorts: [],
      missingNpmPackages: [],
      missingPythonPackages: [],
    };
  }

  let timeResult: ReturnType<typeof runTimeBomb>;
  try {
    timeResult = runTimeBomb(ingest.files);
  } catch {
    timeResult = { findings: [], discoveredEndpoints: [] };
  }

  let secFindings: Finding[] = [];
  let circular: { cycles: string[][]; findings: Finding[] } = { cycles: [], findings: [] };
  try {
    secFindings = runSecurityAndPolyglotChecks(ingest.files);
    circular = detectCircularImports(ingest.files);
  } catch {
    // Keep partial results safely
  }

  // Inline `ghostclock-ignore` suppression handling
  const suppressionMap = extractInlineSuppressions(ingest.files);
  const { kept, suppressed } = applyInlineSuppressions(
    [...envResult.findings, ...timeResult.findings, ...secFindings, ...circular.findings],
    suppressionMap
  );

  // Deduplicate overlapping rules on identical (file, line, ruleId) and collapse duplicate secret matches on the same line
  const deduped = new Map<string, Finding>();
  const hardcodedSecretLines = new Set<string>();
  for (const finding of kept) {
    if (finding.ruleId === 'EG-HARDCODED-SECRET') {
      hardcodedSecretLines.add(`${finding.file}|${finding.line}`);
    }
  }
  for (const finding of kept) {
    if (
      finding.ruleId === 'EG-SECRET-LITERAL' &&
      hardcodedSecretLines.has(`${finding.file}|${finding.line}`)
    ) {
      continue;
    }
    const key = `${finding.file}|${finding.line}|${finding.ruleId}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, finding);
    } else if (finding.snippet && finding.snippet !== existing.snippet) {
      const notes = existing.secondaryEvidence ? [...existing.secondaryEvidence] : [];
      if (notes.length < 3 && !notes.includes(finding.snippet)) {
        notes.push(finding.snippet);
      }
      deduped.set(key, { ...existing, secondaryEvidence: notes });
    }
  }

  const findings = Array.from(deduped.values()).sort(compareFindings);
  const projectFingerprint = makeProjectFingerprint(ingest.projectName, ingest.files);
  const scanDurationMs = Math.max(1, ingest.ingestDurationMs + (Date.now() - t0));
  const coverage = buildCoverage(ingest, scanDurationMs, suppressed.length);

  return {
    projectName: ingest.projectName,
    projectFingerprint,
    scanSessionId: `ses-${fnv1aHex(`${projectFingerprint}|${findings.length}|${suppressed.length}`)}`,
    sourceLabel: ingest.sourceLabel,
    scannedAt: coverage.scannedAt,
    files: ingest.files,
    findings,
    suppressed,
    envVars: envResult.envVars,
    discoveredEndpoints: timeResult.discoveredEndpoints,
    discoveredPorts: envResult.discoveredPorts,
    circularImports: circular.cycles,
    coverage,
    missingNpmPackages: envResult.missingNpmPackages,
    missingPythonPackages: envResult.missingPythonPackages,
  };
}
