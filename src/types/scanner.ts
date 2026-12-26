export type EngineType = 'envghost' | 'timebomb';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type Confidence = 'confirmed' | 'likely' | 'advisory';

export type FileRole = 'app' | 'server' | 'client' | 'config' | 'test' | 'fixture' | 'docs';

export type CapabilityTier = 'ast-backed' | 'windowed-heuristic' | 'unsupported';

export type AnalysisTier = 1 | 2 | 3;

export type SupportTier = 'deep-static' | 'heuristic-pack' | 'universal-fallback';

export type DetectionScope = 'manifest-check' | 'ast-or-token' | 'heuristic-smell';

export type AccuracyTier = 'verified-syntax-or-manifest' | 'scoped-flow' | 'heuristic-estimate';

export type FindingBucket = 'setup' | 'logic' | 'security' | 'scale';

export type SkipReason =
  | 'ignored_dir'
  | 'lockfile'
  | 'minified'
  | 'binary'
  | 'oversized'
  | 'file_cap'
  | 'memory_cap'
  | 'unsafe_path'
  | 'encrypted'
  | 'corrupt_entry'
  | 'unsupported_ext';

export type TimeHorizon = 1 | 7 | 30 | 90;

export type ActiveTab = 'overview' | 'envghost' | 'timebomb' | 'files' | 'exports';

export type FilesSubTab = 'scanned' | 'skipped' | 'env';

export interface VirtualFile {
  path: string;
  content: string;
  size: number;
  lines: number;
  language: string;
  role: FileRole;
  capability: CapabilityTier;
  analysisTier: AnalysisTier;
  supportTier: SupportTier;
  fileHash: string;
  bomStripped?: boolean;
  crlfNormalized?: boolean;
  languageDetectedBy?: 'filename' | 'fingerprint' | 'override';
}

export interface SkippedEntry {
  path: string;
  reason: SkipReason;
  detail: string;
}

export interface ScanCoverage {
  archiveName: string;
  scannedAt: string;
  totalEntriesSeen: number;
  filesScanned: number;
  totalLinesScanned: number;
  skippedCount: number;
  skippedByReason: Record<SkipReason, number>;
  excludedByRole: Partial<Record<FileRole, number>>;
  capabilityTiers: Record<CapabilityTier, number>;
  analysisTiers: Record<AnalysisTier, number>;
  supportTier: SupportTier;
  manifestsDetected: string[];
  languagesDetected: string[];
  warnings: string[];
  truncated: boolean;
  truncatedFiles: number;
  partialScan: boolean;
  hasManifest: boolean;
  unsupportedStackNotice: string | null;
  bomStrippedCount: number;
  crlfNormalizedCount: number;
  nonUtf8Warning: boolean;
  suppressionsApplied: number;
  scanMode: 'full' | 'partial' | 'incremental';
  healthScore: number;
  peakBytesProcessed: number;
  workerFallbackUsed: boolean;
  scanDurationMs: number;
  strippedWrapperDir: string | null;
  skippedEntries: SkippedEntry[];
}

export interface Finding {
  id: string;
  engine: EngineType;
  ruleId: string;
  title: string;
  severity: Severity;
  confidence: Confidence;
  /** True for non-blocking setup hygiene or manual-review advisories (kept out of top-level trap counts) */
  isHygiene: boolean;
  capability: CapabilityTier;
  analysisTier: AnalysisTier;
  detectionScope: DetectionScope;
  accuracyTier: AccuracyTier;
  bucket: FindingBucket;
  file: string;
  line: number;
  endLine?: number;
  column?: number;
  fileRole: FileRole;
  snippet: string;
  /** Actual surrounding lines from target file when available */
  contextSnippet?: string;
  whyItBreaks: string;
  whenItTriggers: string;
  fixSummary: string;
  whyAccurate: string;
  whyFalsePositive: string;
  verificationLimit: string;
  secondaryEvidence?: string[];
  trace?: string[];
  beforeCode: string;
  afterCode: string;
  triggerDay?: number;
  triggerUsers?: number;
  riskWeight?: number;
  costAmplifier?: number;
  category:
    | 'Environment'
    | 'Portability'
    | 'Dependencies'
    | 'Secrets'
    | 'Runtime Setup'
    | 'Setup Hygiene'
    | 'Manual Review'
    | 'Resilience'
    | 'Cost & Loops'
    | 'Memory & Leaks'
    | 'Concurrency'
    | 'Dates & Time'
    | 'Security Smell'
    | 'Architecture';
}

export interface SuppressedItem {
  file: string;
  line: number;
  ruleId: string;
  reason: string;
}

export interface EnvVarRecord {
  name: string;
  usages: { file: string; line: number; role: FileRole }[];
  inEnvExample: boolean;
  inLiveEnv: boolean;
  isClientPublic: boolean;
}

export interface IngestResult {
  projectName: string;
  sourceLabel: string;
  files: VirtualFile[];
  skipped: SkippedEntry[];
  totalEntriesSeen: number;
  truncated: boolean;
  truncatedFiles: number;
  peakBytesProcessed: number;
  strippedWrapperDir: string | null;
  warnings: string[];
  bomStrippedCount: number;
  crlfNormalizedCount: number;
  nonUtf8Warning: boolean;
  workerFallbackUsed: boolean;
  ingestDurationMs: number;
}

export interface ScanDelta {
  fixed: number;
  added: number;
  remaining: number;
  previousProject: string;
}

export interface ScanReport {
  projectName: string;
  projectFingerprint: string;
  scanSessionId: string;
  sourceLabel: string;
  scannedAt: string;
  files: VirtualFile[];
  findings: Finding[];
  suppressed: SuppressedItem[];
  envVars: EnvVarRecord[];
  discoveredEndpoints: string[];
  discoveredPorts: number[];
  circularImports: string[][];
  coverage: ScanCoverage;
  missingNpmPackages: string[];
  missingPythonPackages: string[];
}

export interface SimulationParams {
  horizonDays: TimeHorizon;
  dailyUsers: number;
  requestsPerUser: number;
  costPerThousandCalls: number;
}

export interface TimelinePoint {
  day: number;
  label: string;
  dailyUsers: number;
  dailyRequests: number;
  failureProbability: number;
  estimatedWastedUsd: number;
  activeBombs: number;
}

export interface BaselineSnapshot {
  schemaVersion: string;
  projectName: string;
  fingerprint: string;
  createdAt: string;
  findingIds: string[];
}
