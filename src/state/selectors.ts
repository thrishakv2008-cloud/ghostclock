import type { Finding, ScanReport, SimulationParams } from '../types/scanner';

/** Locked single-source-of-truth defaults for every scan and sample. */
export const DEFAULT_SIM_PARAMS: SimulationParams = {
  horizonDays: 30,
  dailyUsers: 1000,
  requestsPerUser: 12,
  costPerThousandCalls: 0.45,
};

function isVisibleByRole(finding: Finding, includeTestConfig: boolean): boolean {
  if (includeTestConfig) return true;
  return finding.fileRole !== 'test' && finding.fileRole !== 'fixture';
}

/**
 * Primary derived selector: active (non-dismissed, non-hygiene) traps.
 * Enforces exact invariant: activeEnvGhost.length + activeTimeBombs.length === activeFindings.length.
 */
export function selectActiveFindings(
  report: ScanReport | null,
  dismissedIds: Set<string>,
  includeTestConfig: boolean
): Finding[] {
  if (!report) return [];
  return report.findings.filter(
    (f) => !f.isHygiene && !dismissedIds.has(f.id) && isVisibleByRole(f, includeTestConfig)
  );
}

/** Derived selector: active (non-dismissed) setup hygiene & manual-review advisories. */
export function selectHygieneFindings(
  report: ScanReport | null,
  dismissedIds: Set<string>,
  includeTestConfig: boolean
): Finding[] {
  if (!report) return [];
  return report.findings.filter(
    (f) => f.isHygiene && !dismissedIds.has(f.id) && isVisibleByRole(f, includeTestConfig)
  );
}

export interface SummaryCounts {
  totalActive: number;
  envGhost: number;
  timeBomb: number;
  hygiene: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  dismissed: number;
}

export function selectSummaryCounts(
  report: ScanReport | null,
  activeFindings: Finding[],
  hygieneFindings: Finding[],
  dismissedIds: Set<string>
): SummaryCounts {
  const envGhost = activeFindings.filter((f) => f.engine === 'envghost').length;
  const timeBomb = activeFindings.filter((f) => f.engine === 'timebomb').length;
  return {
    totalActive: envGhost + timeBomb,
    envGhost,
    timeBomb,
    hygiene: hygieneFindings.length,
    critical: activeFindings.filter((f) => f.severity === 'critical').length,
    high: activeFindings.filter((f) => f.severity === 'high').length,
    medium: activeFindings.filter((f) => f.severity === 'medium').length,
    low: activeFindings.filter((f) => f.severity === 'low').length,
    dismissed: report ? report.findings.filter((f) => dismissedIds.has(f.id)).length : 0,
  };
}
