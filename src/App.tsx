import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  ShieldCheck,
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  Undo2,
} from 'lucide-react';
import type {
  ActiveTab,
  Confidence,
  FilesSubTab,
  ScanDelta,
  ScanReport,
  Severity,
  SimulationParams,
} from './types/scanner';
import {
  PLAIN_ENGINE_LABELS,
  PLAIN_SEVERITY_LABELS,
  SCOPE_DISCLAIMER,
  WHAT_CANNOT_PROVE_ITEMS,
} from './scanner/aliases';
import { ingestFileList, ingestPaste, ingestZip } from './scanner/ingest';
import { computeScanDelta, scanProject } from './scanner/scanProject';
import { computeTimelineProjection } from './scanner/timeBomb';
import {
  DEFAULT_SIM_PARAMS,
  selectActiveFindings,
  selectHygieneFindings,
  selectSummaryCounts,
} from './state/selectors';
import {
  safeCopyText,
  safeStorageClearPrefix,
  safeStorageGet,
  safeStorageSet,
} from './utils/safeBrowser';
import { SAMPLE_PROJECTS, sampleToIngestResult, type SampleProject } from './data/samples';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { DropView } from './components/DropView';
import { TimeBombChart } from './components/TimeBombChart';
import { FindingDetail } from './components/FindingDetail';
import { FilesCoverageView } from './components/FilesCoverageView';
import { ExportPanel } from './components/ExportPanel';
import { PasteModal } from './components/PasteModal';

const DISMISSED_STORAGE_PREFIX = 'ghostclock_dismissed_v2_';

function readDismissed(fingerprint: string): Set<string> {
  try {
    const raw = safeStorageGet(DISMISSED_STORAGE_PREFIX + fingerprint);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function writeDismissed(fingerprint: string, ids: Set<string>): void {
  safeStorageSet(DISMISSED_STORAGE_PREFIX + fingerprint, JSON.stringify(Array.from(ids)));
}

const SEV_META: Record<Severity, { color: string; icon: typeof AlertCircle }> = {
  critical: { color: 'text-[#f87171]', icon: AlertCircle },
  high: { color: 'text-[#fb923c]', icon: AlertTriangle },
  medium: { color: 'text-[#fbbf24]', icon: Info },
  low: { color: 'text-[#c5d4e8]', icon: CheckCircle2 },
};

function Workbench() {
  const initialReport = useMemo(() => scanProject(sampleToIngestResult(SAMPLE_PROJECTS[0])), []);

  const [report, setReport] = useState<ScanReport | null>(initialReport);
  const [scanDelta, setScanDelta] = useState<ScanDelta | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [filesSubTab, setFilesSubTab] = useState<FilesSubTab>('scanned');
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgressLabel, setScanProgressLabel] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [hygieneOpen, setHygieneOpen] = useState(false);
  const [techDetails, setTechDetails] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [undoToast, setUndoToast] = useState<{ id: string; wasDismissed: boolean; title: string } | null>(null);

  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
    readDismissed(initialReport.projectFingerprint)
  );
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    () => initialReport.findings.find((f) => !f.isHygiene)?.id ?? initialReport.findings[0]?.id ?? null
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | Severity>('all');
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | Confidence>('all');
  const [includeTestConfig, setIncludeTestConfig] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);

  // Locked deterministic simulator defaults
  const [simParams, setSimParams] = useState<SimulationParams>(DEFAULT_SIM_PARAMS);
  const [userEditedSim, setUserEditedSim] = useState(false);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanIdRef = useRef<number>(1);
  const previousReportRef = useRef<ScanReport | null>(initialReport);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (report) {
      writeDismissed(report.projectFingerprint, dismissedIds);
    }
  }, [report, dismissedIds]);

  const applyReport = useCallback(
    (newReport: ScanReport, targetTab: ActiveTab = 'overview', targetFilesSub: FilesSubTab = 'scanned') => {
      const prev = previousReportRef.current;
      setScanDelta(prev ? computeScanDelta(prev, newReport) : null);
      previousReportRef.current = newReport;

      setReport(newReport);
      setDismissedIds(readDismissed(newReport.projectFingerprint));
      setSelectedFindingId(
        newReport.findings.find((f) => !f.isHygiene)?.id ?? newReport.findings[0]?.id ?? null
      );
      setActiveTab(targetTab);
      setFilesSubTab(targetFilesSub);
      setSearchQuery('');
      setSeverityFilter('all');
      setConfidenceFilter('all');
      setErrorMessage(null);
      setHygieneOpen(false);
      setShowDismissed(false);
      if (!userEditedSim) {
        setSimParams(DEFAULT_SIM_PARAMS);
      }
    },
    [userEditedSim]
  );

  const handleZipSelected = async (file: File) => {
    scanAbortRef.current?.abort();
    const abort = new AbortController();
    scanAbortRef.current = abort;
    const myScanId = ++scanIdRef.current;

    setIsScanning(true);
    setScanProgressLabel('Reading .zip archive locally...');
    setErrorMessage(null);
    try {
      const ingested = await ingestZip(file, file.name, {
        signal: abort.signal,
        onProgress: (label, done, total) => {
          if (myScanId === scanIdRef.current) {
            setScanProgressLabel(`${label} (${done}/${total})`);
          }
        },
      });
      if (myScanId !== scanIdRef.current || abort.signal.aborted) return;

      const scanned = scanProject(ingested);
      if (ingested.files.length === 0) {
        applyReport(scanned, 'files', 'skipped');
        setErrorMessage('No readable code or config files were found in this .zip archive.');
        return;
      }
      applyReport(scanned);
    } catch (err) {
      if (myScanId !== scanIdRef.current || abort.signal.aborted) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not read this .zip file. Make sure it is a valid, unencrypted archive.';
      setErrorMessage(msg);
    } finally {
      if (myScanId === scanIdRef.current) {
        setIsScanning(false);
        setScanProgressLabel(null);
      }
    }
  };

  const handleFolderSelected = async (fileList: FileList) => {
    scanAbortRef.current?.abort();
    const abort = new AbortController();
    scanAbortRef.current = abort;
    const myScanId = ++scanIdRef.current;

    setIsScanning(true);
    setScanProgressLabel('Reading local folder...');
    setErrorMessage(null);
    try {
      const ingested = await ingestFileList(fileList, {
        signal: abort.signal,
        onProgress: (label, done, total) => {
          if (myScanId === scanIdRef.current) {
            setScanProgressLabel(`${label} (${done}/${total})`);
          }
        },
      });
      if (myScanId !== scanIdRef.current || abort.signal.aborted) return;

      const scanned = scanProject(ingested);
      if (ingested.files.length === 0) {
        applyReport(scanned, 'files', 'skipped');
        setErrorMessage('No readable code or config files were found in this folder.');
        return;
      }
      applyReport(scanned);
    } catch {
      if (myScanId !== scanIdRef.current || abort.signal.aborted) return;
      setErrorMessage('Could not read the selected folder. Please check browser folder permissions.');
    } finally {
      if (myScanId === scanIdRef.current) {
        setIsScanning(false);
        setScanProgressLabel(null);
      }
    }
  };

  const handlePasteSubmit = (fileName: string, code: string, envText: string, languageOverride: string) => {
    scanAbortRef.current?.abort();
    scanIdRef.current++;
    setIsScanning(false);
    setScanProgressLabel(null);
    applyReport(scanProject(ingestPaste(fileName, code, envText, languageOverride)));
  };

  const handleLoadSample = (sample: SampleProject) => {
    scanAbortRef.current?.abort();
    scanIdRef.current++;
    setIsScanning(false);
    setScanProgressLabel(null);
    applyReport(scanProject(sampleToIngestResult(sample)));
  };

  const handleSimParamsChange = (next: SimulationParams) => {
    setUserEditedSim(true);
    setSimParams(next);
  };

  const handleReset = () => {
    scanAbortRef.current?.abort();
    scanIdRef.current++;
    setIsScanning(false);
    setScanProgressLabel(null);
    setReport(null);
    setScanDelta(null);
    setDismissedIds(new Set());
    setSelectedFindingId(null);
    setSimParams(DEFAULT_SIM_PARAMS);
    setUserEditedSim(false);
    setSearchQuery('');
    setSeverityFilter('all');
    setConfidenceFilter('all');
    setShowDismissed(false);
    setErrorMessage(null);
    setUndoToast(null);
  };

  const handleClearLocalData = () => {
    safeStorageClearPrefix(DISMISSED_STORAGE_PREFIX);
    setDismissedIds(new Set());
    setShowDismissed(false);
    setSimParams(DEFAULT_SIM_PARAMS);
    setUserEditedSim(false);
    setUndoToast(null);
  };

  const toggleDismiss = useCallback(
    (id: string) => {
      const target = report?.findings.find((f) => f.id === id);
      const wasDismissed = dismissedIds.has(id);
      setDismissedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      if (target) {
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setUndoToast({ id, wasDismissed, title: target.title });
        undoTimerRef.current = setTimeout(() => setUndoToast(null), 4000);
      }
    },
    [report, dismissedIds]
  );

  const handleUndoToast = () => {
    if (!undoToast) return;
    setDismissedIds((prev) => {
      const next = new Set(prev);
      if (undoToast.wasDismissed) next.add(undoToast.id);
      else next.delete(undoToast.id);
      return next;
    });
    setUndoToast(null);
  };

  const handleCopyFingerprint = async () => {
    if (!report) return;
    const res = await safeCopyText(report.projectFingerprint);
    if (res.ok) {
      setCopiedFp(true);
      setTimeout(() => setCopiedFp(false), 1500);
    }
  };

  // Single-source-of-truth derived selectors
  const activeFindings = useMemo(
    () => selectActiveFindings(report, dismissedIds, includeTestConfig),
    [report, dismissedIds, includeTestConfig]
  );
  const hygieneFindings = useMemo(
    () => selectHygieneFindings(report, dismissedIds, includeTestConfig),
    [report, dismissedIds, includeTestConfig]
  );
  const counts = useMemo(
    () => selectSummaryCounts(report, activeFindings, hygieneFindings, dismissedIds),
    [report, activeFindings, hygieneFindings, dismissedIds]
  );

  const activeTimeBombs = useMemo(
    () => activeFindings.filter((f) => f.engine === 'timebomb'),
    [activeFindings]
  );

  const projection = useMemo(
    () => computeTimelineProjection(activeTimeBombs, simParams),
    [activeTimeBombs, simParams]
  );
  const finalPoint = projection[projection.length - 1] ?? null;

  const filteredFindings = useMemo(() => {
    if (!report) return [];
    const engineFilter =
      activeTab === 'envghost' ? 'envghost' : activeTab === 'timebomb' ? 'timebomb' : 'all';
    const baseList = showDismissed
      ? report.findings.filter(
          (f) => !f.isHygiene && (includeTestConfig || (f.fileRole !== 'test' && f.fileRole !== 'fixture'))
        )
      : activeFindings;

    return baseList.filter((f) => {
      if (engineFilter !== 'all' && f.engine !== engineFilter) return false;
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (confidenceFilter !== 'all' && f.confidence !== confidenceFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${f.title} ${f.file} ${f.ruleId} ${f.category} ${f.whyItBreaks}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    report,
    activeFindings,
    activeTab,
    showDismissed,
    includeTestConfig,
    severityFilter,
    confidenceFilter,
    searchQuery,
  ]);

  const tabHygieneFindings = useMemo(() => {
    if (!report) return [];
    const engineFilter =
      activeTab === 'envghost' ? 'envghost' : activeTab === 'timebomb' ? 'timebomb' : 'all';
    return report.findings.filter((f) => {
      if (!f.isHygiene) return false;
      if (engineFilter !== 'all' && f.engine !== engineFilter) return false;
      if (!showDismissed && dismissedIds.has(f.id)) return false;
      if (!includeTestConfig && (f.fileRole === 'test' || f.fileRole === 'fixture')) return false;
      return true;
    });
  }, [report, activeTab, dismissedIds, showDismissed, includeTestConfig]);

  const selectedFinding = useMemo(() => {
    if (!report) return null;
    return (
      filteredFindings.find((f) => f.id === selectedFindingId) ||
      tabHygieneFindings.find((f) => f.id === selectedFindingId) ||
      filteredFindings[0] ||
      tabHygieneFindings[0] ||
      null
    );
  }, [report, filteredFindings, tabHygieneFindings, selectedFindingId]);

  const selectedSourceFile = useMemo(() => {
    if (!report || !selectedFinding) return null;
    return report.files.find((f) => f.path === selectedFinding.file) ?? null;
  }, [report, selectedFinding]);

  const navigableQueue = useMemo(
    () => [...filteredFindings, ...(hygieneOpen ? tabHygieneFindings : [])],
    [filteredFindings, tabHygieneFindings, hygieneOpen]
  );

  const selectedIdx = selectedFinding ? navigableQueue.findIndex((f) => f.id === selectedFinding.id) : -1;

  const handleNextIssue = useCallback(() => {
    if (navigableQueue.length === 0) return;
    const next = navigableQueue[(selectedIdx + 1) % navigableQueue.length];
    if (next) setSelectedFindingId(next.id);
  }, [navigableQueue, selectedIdx]);

  // Fast keyboard triage shortcuts (j/k, ArrowDown/ArrowUp, d to dismiss/restore)
  useEffect(() => {
    if (activeTab !== 'envghost' && activeTab !== 'timebomb') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || pasteOpen) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        if (navigableQueue.length === 0) return;
        e.preventDefault();
        const nextIdx = selectedIdx < 0 ? 0 : Math.min(navigableQueue.length - 1, selectedIdx + 1);
        setSelectedFindingId(navigableQueue[nextIdx].id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        if (navigableQueue.length === 0) return;
        e.preventDefault();
        const prevIdx = selectedIdx <= 0 ? 0 : selectedIdx - 1;
        setSelectedFindingId(navigableQueue[prevIdx].id);
      } else if (e.key === 'd' && selectedFinding) {
        e.preventDefault();
        toggleDismiss(selectedFinding.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTab, navigableQueue, selectedIdx, selectedFinding, pasteOpen, toggleDismiss]);

  // Plain-English Overview helpers
  const topBlocker = activeFindings[0] ?? null;
  const blockerCount = counts.critical + counts.high;
  const slowdownCount = counts.medium + counts.low;
  const isUniversalFallback = report?.coverage.supportTier === 'universal-fallback';
  const bucketCounts = useMemo(() => {
    const out = { setup: 0, logic: 0, security: 0, scale: 0 };
    for (const f of activeFindings) out[f.bucket] += 1;
    return out;
  }, [activeFindings]);
  const setupSummaryText =
    counts.envGhost === 0
      ? isUniversalFallback
        ? 'Fallback scan only — compiler & full setup checks did not run for this language.'
        : 'Looks ready to open on another laptop (still test a fresh install).'
      : `${counts.envGhost} setup problem${counts.envGhost === 1 ? '' : 's'} could stop a teammate from running this.`;
  const futureSummaryText =
    counts.timeBomb === 0
      ? isUniversalFallback
        ? 'Fallback scan only — deep timeout/leak rules do not cover this language.'
        : 'No big traffic or cost smells spotted right now.'
      : `${counts.timeBomb} warning${counts.timeBomb === 1 ? '' : 's'} could slow down or cost extra money later.`;

  return (
    <div className="min-h-screen bg-[#060b14] text-[#e6edf7] flex flex-col overflow-x-hidden">
      <TopBar
        report={report}
        dismissedCount={counts.dismissed}
        techDetails={techDetails}
        onToggleTechDetails={setTechDetails}
        onReviewHidden={() => {
          setShowDismissed(true);
          setActiveTab('overview');
        }}
        onReset={handleReset}
        onBrandClick={() => {
          if (report) setActiveTab('overview');
        }}
      />

      {/* Hidden file inputs */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleZipSelected(file);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) void handleFolderSelected(e.target.files);
          e.target.value = '';
        }}
      />

      <PasteModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        onSubmit={handlePasteSubmit}
      />

      {/* Undo dismiss toast */}
      {undoToast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-3.5 py-2 bg-[#111c2e] border border-[#60a5fa]/60 rounded-xs flex items-center gap-3 text-[12px] text-[#e6edf7]"
        >
          <span className="max-w-[240px] truncate">
            {undoToast.wasDismissed ? 'Kept' : 'Hidden'}: {undoToast.title}
          </span>
          <button
            type="button"
            onClick={handleUndoToast}
            className="text-[#60a5fa] hover:text-[#93c5fd] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
        </div>
      )}

      {/* Independent Scroll Shell */}
      <div className="flex-1 flex flex-col lg:flex-row lg:h-[calc(100vh-44px)] lg:overflow-hidden min-h-0">
        <Sidebar
          report={report}
          counts={counts}
          finalPoint={finalPoint}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          severityFilter={severityFilter}
          onSeverityChange={setSeverityFilter}
          confidenceFilter={confidenceFilter}
          onConfidenceChange={setConfidenceFilter}
          showDismissed={showDismissed}
          onToggleShowDismissed={setShowDismissed}
          onRestoreAllDismissed={() => setDismissedIds(new Set())}
          onClearLocalData={handleClearLocalData}
          onOpenSkipped={() => {
            setActiveTab('files');
            setFilesSubTab('skipped');
          }}
          simParams={simParams}
          onSimParamsChange={handleSimParamsChange}
          onTriggerZip={() => zipInputRef.current?.click()}
          onTriggerFolder={() => folderInputRef.current?.click()}
          onOpenPaste={() => setPasteOpen(true)}
          onLoadSample={handleLoadSample}
        />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col lg:h-[calc(100vh-44px)] lg:overflow-y-auto bg-[#060b14]">
          {scanProgressLabel && (
            <div className="px-4 py-2 bg-[#17253b] border-b border-[#324a6e] flex items-center justify-between text-[11px] font-mono text-[#e6edf7]">
              <span>{scanProgressLabel}</span>
              <button
                type="button"
                onClick={() => scanAbortRef.current?.abort()}
                className="text-[#fbbf24] hover:underline cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {!report ? (
            <DropView
              isScanning={isScanning}
              errorMessage={errorMessage}
              onZipSelected={(f) => void handleZipSelected(f)}
              onFolderSelected={(fl) => void handleFolderSelected(fl)}
              onOpenPaste={() => setPasteOpen(true)}
              onLoadSample={handleLoadSample}
            />
          ) : (
            <>
              {/* Single consolidated tab strip with plain-English names */}
              <div className="sticky top-0 z-20 px-2 sm:px-4 h-10 shrink-0 bg-[#0c1422] border-b border-[#1e2d44] flex items-center gap-0.5 overflow-x-auto">
                {([
                  { id: 'overview', label: 'Overview', badge: String(counts.totalActive) },
                  { id: 'envghost', label: 'Setup Check', badge: String(counts.envGhost) },
                  { id: 'timebomb', label: 'Future Bugs', badge: String(counts.timeBomb) },
                  { id: 'files', label: 'Files Checked', badge: String(report.coverage.filesScanned) },
                  { id: 'exports', label: 'Download Fixes', badge: '6 files' },
                ] as { id: ActiveTab; label: string; badge: string }[]).map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`h-full px-2.5 sm:px-3 text-[12px] font-medium border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 ${
                        isActive
                          ? 'border-[#60a5fa] text-[#e6edf7] bg-[#111c2e]/80'
                          : 'border-transparent text-[#8fa3bf] hover:text-[#e6edf7]'
                      }`}
                    >
                      {tab.label}
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded-xs border tabular-nums ${
                          tab.id === 'exports'
                            ? 'bg-[#060b14] border-[#1e2d44] text-[#8fa3bf]'
                            : 'bg-[#060b14] border-[#1e2d44] text-[#c5d4e8]'
                        }`}
                      >
                        {tab.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Content */}
              <div className="flex-1 p-3 md:p-4 min-h-0 flex flex-col gap-3">
                {errorMessage && (
                  <div
                    className="px-3.5 py-2 bg-[#f87171]/10 border border-[#f87171]/40 rounded-xs text-[11.5px] font-mono text-[#fca5a5]"
                    role="alert"
                  >
                    {errorMessage}
                  </div>
                )}

                {report.coverage.partialScan && activeTab !== 'exports' && (
                  <div className="px-3.5 py-2 bg-[#fbbf24]/10 border border-[#fbbf24]/40 rounded-xs flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#fde68a]">
                    <span>
                      Partial scan: some files were skipped, oversized, or unsupported. Results cover only the readable text files.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('files');
                        setFilesSubTab('skipped');
                      }}
                      className="text-[#fbbf24] hover:underline font-medium cursor-pointer shrink-0"
                    >
                      See skipped files
                    </button>
                  </div>
                )}

                {report.coverage.unsupportedStackNotice && activeTab !== 'exports' && (
                  <div className="px-3.5 py-2 bg-[#60a5fa]/10 border border-[#60a5fa]/40 rounded-xs text-[11px] text-[#bfdbfe]">
                    <strong>Stack note:</strong> {report.coverage.unsupportedStackNotice}
                  </div>
                )}

                {/* OVERVIEW */}
                {activeTab === 'overview' && (
                  <>
                    {/* What This Means (5th-grader plain English summary) */}
                    <section className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[13px] font-semibold text-[#e6edf7]">
                          What this means
                        </h2>
                        <span className="text-[10.5px] font-mono text-[#4ade80] flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          0 bytes uploaded · 0 API keys · {report.coverage.scanDurationMs}ms · {report.coverage.filesScanned} files
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                        <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
                          <p className="text-[10.5px] font-medium text-[#60a5fa]">Laptop check</p>
                          <p className="text-[#e6edf7] mt-0.5">{setupSummaryText}</p>
                        </div>
                        <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
                          <p className="text-[10.5px] font-medium text-[#fbbf24]">Later check</p>
                          <p className="text-[#e6edf7] mt-0.5">{futureSummaryText}</p>
                        </div>
                        <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
                          <p className="text-[10.5px] font-medium text-[#f87171]">Fix #1 first</p>
                          <p className="text-[#e6edf7] mt-0.5">
                            {topBlocker
                              ? `${topBlocker.title} (${topBlocker.file}:${topBlocker.line})`
                              : 'Nothing urgent found — run real tests before launch.'}
                          </p>
                        </div>
                        <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
                          <p className="text-[10.5px] font-medium text-[#4ade80]">Privacy</p>
                          <p className="text-[#e6edf7] mt-0.5">
                            Everything runs inside your browser. Your code is never uploaded.
                          </p>
                        </div>
                      </div>
                    </section>

                    {/* Before vs After scan delta when re-scanning */}
                    {scanDelta && (
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                        <span className="text-[#8fa3bf]">
                          Compared to previous scan ({scanDelta.previousProject}):
                        </span>
                        <div className="flex items-center gap-3">
                          <span className="text-[#4ade80]">Fixed: {scanDelta.fixed}</span>
                          <span className="text-[#f87171]">New: {scanDelta.added}</span>
                          <span className="text-[#c5d4e8]">Remaining: {scanDelta.remaining}</span>
                        </div>
                      </div>
                    )}

                    {/* Fix in order + 4-bucket grouping */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11.5px]">
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between">
                        <span className="text-[#c5d4e8]">Blockers (fix before sharing)</span>
                        <strong className="font-mono text-[#f87171] tabular-nums">{blockerCount}</strong>
                      </div>
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between">
                        <span className="text-[#c5d4e8]">Likely slowdowns</span>
                        <strong className="font-mono text-[#fbbf24] tabular-nums">{slowdownCount}</strong>
                      </div>
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between">
                        <span className="text-[#c5d4e8]">Nice-to-fix tidy-ups</span>
                        <strong className="font-mono text-[#8fa3bf] tabular-nums">{counts.hygiene}</strong>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[#c5d4e8]">Setup & Config</span>
                        <strong className="font-mono text-[#60a5fa] tabular-nums">{bucketCounts.setup}</strong>
                      </div>
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[#c5d4e8]">Code & Logic</span>
                        <strong className="font-mono text-[#fbbf24] tabular-nums">{bucketCounts.logic}</strong>
                      </div>
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[#c5d4e8]">Security & Exposure</span>
                        <strong className="font-mono text-[#f87171] tabular-nums">{bucketCounts.security}</strong>
                      </div>
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[#c5d4e8]">Cleanup & Scale</span>
                        <strong className="font-mono text-[#c5d4e8] tabular-nums">{bucketCounts.scale}</strong>
                      </div>
                    </div>

                    <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8fa3bf]">
                      <span>
                        <strong className="text-[#e6edf7]">Who fixes what first:</strong>{' '}
                        <span className="text-[#60a5fa]">Frontend / Setup</span> handles missing keys & packages ·{' '}
                        <span className="text-[#fbbf24]">Backend / Scale</span> handles timeouts, retries & shared state.
                      </span>
                      {techDetails && (
                        <button
                          type="button"
                          onClick={() => void handleCopyFingerprint()}
                          className="inline-flex items-center gap-1 font-mono text-[#60a5fa] hover:text-[#93c5fd] cursor-pointer"
                        >
                          <span>Fingerprint: {report.projectFingerprint}</span>
                          {copiedFp ? <Check className="w-3 h-3 text-[#4ade80]" /> : <Copy className="w-3 h-3" />}
                        </button>
                      )}
                    </div>

                    {/* Interactive SVG Projection Chart (scoped ErrorBoundary) */}
                    <section className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-3.5">
                      <ErrorBoundary scope="Chart">
                        <TimeBombChart points={projection} activeTrapCount={activeTimeBombs.length} />
                      </ErrorBoundary>
                    </section>

                    {/* Active findings table (renders ALL active rows — never truncated!) */}
                    <section className="bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden">
                      <div className="px-3.5 py-2 bg-[#111c2e] border-b border-[#1e2d44] flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[12px] font-semibold text-[#e6edf7]">
                          All active issues ({filteredFindings.length})
                        </h2>
                        <span className="text-[10.5px] text-[#8fa3bf]">
                          Click any row to see how to fix it
                        </span>
                      </div>
                      {filteredFindings.length === 0 ? (
                        <div
                          className={`p-6 text-center text-[12px] ${
                            isUniversalFallback ? 'text-[#fde68a]' : 'text-[#4ade80]'
                          }`}
                        >
                          {isUniversalFallback
                            ? 'Partial / Unverified by Compiler — fallback scan found 0 matches, which does NOT confirm this snippet is safe or bug-free.'
                            : 'No active setup or smell issues match your filter (runtime & security still need testing).'}
                        </div>
                      ) : (
                        <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                          <table className="w-full text-left border-collapse text-[11.5px]">
                            <thead className="sticky top-0 bg-[#0c1422] border-b border-[#1e2d44] text-[#8fa3bf] text-[10.5px]">
                              <tr>
                                <th className="py-2 px-3 font-medium">Priority</th>
                                <th className="py-2 px-3 font-medium">Type</th>
                                {techDetails && <th className="py-2 px-3 font-medium font-mono">Rule</th>}
                                <th className="py-2 px-3 font-medium">What broke</th>
                                <th className="py-2 px-3 font-medium">Where</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#182438]">
                              {filteredFindings.map((f) => {
                                const isDismissed = dismissedIds.has(f.id);
                                const meta = SEV_META[f.severity];
                                const SevIcon = meta.icon;
                                return (
                                  <tr
                                    key={f.id}
                                    onClick={() => {
                                      setSelectedFindingId(f.id);
                                      setActiveTab(f.engine);
                                    }}
                                    className={`cursor-pointer transition-colors hover:bg-[#111c2e] ${
                                      isDismissed ? 'opacity-50' : ''
                                    }`}
                                  >
                                    <td className={`py-2 px-3 font-medium whitespace-nowrap ${meta.color}`}>
                                      <span className="inline-flex items-center gap-1">
                                        <SevIcon className="w-3 h-3 shrink-0" />
                                        {techDetails ? f.severity.toUpperCase() : PLAIN_SEVERITY_LABELS[f.severity]}
                                      </span>
                                    </td>
                                    <td className="py-2 px-3 text-[#c5d4e8] whitespace-nowrap">
                                      {PLAIN_ENGINE_LABELS[f.engine].name}
                                    </td>
                                    {techDetails && (
                                      <td className="py-2 px-3 text-[#8fa3bf] font-mono whitespace-nowrap">
                                        {f.ruleId}
                                      </td>
                                    )}
                                    <td className="py-2 px-3 text-[#e6edf7]">{f.title}</td>
                                    <td className="py-2 px-3 text-[#60a5fa] font-mono text-[11px] whitespace-nowrap tabular-nums">
                                      {f.file}:{f.line}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    {/* Honest "What GhostClock Cannot Prove" card */}
                    <section className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3.5 py-3 text-[11px] text-[#8fa3bf] space-y-2">
                      <p className="text-[#e6edf7] font-medium">What GhostClock cannot prove</p>
                      <p>{SCOPE_DISCLAIMER}</p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[10.5px]">
                        {WHAT_CANNOT_PROVE_ITEMS.map((item) => (
                          <div key={item.area} className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-1.5">
                            <span className="text-[#c5d4e8] font-medium">{item.area}:</span> {item.nextStep}
                          </div>
                        ))}
                      </div>
                      <p className="text-[10px] font-mono text-[#6d829f]">
                        Local-only · Modeled estimate · Static triage only
                      </p>
                    </section>
                  </>
                )}

                {/* SETUP CHECK & FUTURE BUGS SPLIT WORKBENCH */}
                {(activeTab === 'envghost' || activeTab === 'timebomb') && (
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
                    <div className="xl:col-span-5 space-y-3 min-w-0">
                      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden">
                        <div className="px-3 py-2 bg-[#111c2e] border-b border-[#1e2d44] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#e6edf7] font-semibold">
                            {PLAIN_ENGINE_LABELS[activeTab].name} ({filteredFindings.length})
                          </span>
                          <span className="text-[#8fa3bf] text-[10.5px]">
                            {PLAIN_ENGINE_LABELS[activeTab].subtitle}
                          </span>
                        </div>

                        {filteredFindings.length === 0 ? (
                          <div
                            className={`p-5 text-center text-[12px] ${
                              isUniversalFallback ? 'text-[#fde68a]' : 'text-[#4ade80]'
                            }`}
                          >
                            {isUniversalFallback
                              ? 'Partial / Unverified by Compiler — 0 fallback matches does not prove this code is safe.'
                              : 'No active issues in this section (runtime still needs testing).'}
                          </div>
                        ) : (
                          <div className="divide-y divide-[#182438] max-h-[520px] overflow-y-auto">
                            {filteredFindings.map((f) => {
                              const isSelected = selectedFinding?.id === f.id;
                              const isDismissed = dismissedIds.has(f.id);
                              const meta = SEV_META[f.severity];
                              const SevIcon = meta.icon;
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => setSelectedFindingId(f.id)}
                                  className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-[#17253b] ring-1 ring-inset ring-[#60a5fa]/50'
                                      : 'hover:bg-[#111c2e]/70'
                                  } ${isDismissed ? 'opacity-50' : ''}`}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className={`font-medium inline-flex items-center gap-1 ${meta.color}`}>
                                        <SevIcon className="w-3 h-3 shrink-0" />
                                        {techDetails ? f.severity.toUpperCase() : PLAIN_SEVERITY_LABELS[f.severity]}
                                      </span>
                                      {techDetails && (
                                        <span className="text-[#8fa3bf] font-mono truncate">· {f.ruleId}</span>
                                      )}
                                    </div>
                                    {isDismissed && <span className="text-[#8fa3bf]">hidden</span>}
                                  </div>
                                  <p className="mt-1 text-[12px] font-medium text-[#e6edf7] truncate">
                                    {f.title}
                                  </p>
                                  <p className="mt-0.5 text-[10.5px] font-mono text-[#60a5fa] truncate tabular-nums">
                                    {f.file}:{f.line}
                                  </p>
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div className="px-3 py-1.5 bg-[#060b14] border-t border-[#1e2d44] text-[10px] font-mono text-[#6d829f]">
                          Keys: j/k or arrows to move · d to hide/keep
                        </div>
                      </div>

                      {/* Collapsible Tidy-up & Manual Review group */}
                      {tabHygieneFindings.length > 0 && (
                        <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setHygieneOpen((v) => !v)}
                            className="w-full px-3 py-2 bg-[#111c2e] hover:bg-[#17253b] flex items-center justify-between text-[11px] text-[#c5d4e8] cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5">
                              {hygieneOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-[#8fa3bf]" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-[#8fa3bf]" />
                              )}
                              Tidy-up & needs human eyes ({tabHygieneFindings.length})
                            </span>
                            <span className="text-[10px] text-[#8fa3bf]">optional</span>
                          </button>

                          {hygieneOpen && (
                            <div className="divide-y divide-[#182438]">
                              {tabHygieneFindings.map((f) => {
                                const isSelected = selectedFinding?.id === f.id;
                                return (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => setSelectedFindingId(f.id)}
                                    className={`w-full text-left px-3 py-2 transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-[#17253b] ring-1 ring-inset ring-[#60a5fa]/45'
                                        : 'hover:bg-[#111c2e]/70'
                                    }`}
                                  >
                                    <p className="text-[11.5px] text-[#e6edf7] truncate">{f.title}</p>
                                    <p className="text-[10px] font-mono text-[#60a5fa] truncate">{f.file}:{f.line}</p>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="xl:col-span-7 min-w-0">
                      <ErrorBoundary scope="Issue inspector" compact>
                        <FindingDetail
                          finding={selectedFinding}
                          sourceFile={selectedSourceFile}
                          isDismissed={selectedFinding ? dismissedIds.has(selectedFinding.id) : false}
                          techDetails={techDetails}
                          hasNext={navigableQueue.length > 1}
                          onNextIssue={handleNextIssue}
                          onToggleDismiss={toggleDismiss}
                        />
                      </ErrorBoundary>
                    </div>
                  </div>
                )}

                {/* FILES CHECKED */}
                {activeTab === 'files' && (
                  <ErrorBoundary scope="Files table" compact>
                    <FilesCoverageView
                      report={report}
                      activeSubTab={filesSubTab}
                      onChangeSubTab={setFilesSubTab}
                      includeTestConfig={includeTestConfig}
                      onToggleIncludeTestConfig={setIncludeTestConfig}
                      techDetails={techDetails}
                    />
                  </ErrorBoundary>
                )}

                {/* DOWNLOAD FIXES */}
                {activeTab === 'exports' && (
                  <ErrorBoundary scope="Download panel" compact>
                    <ExportPanel
                      report={report}
                      activeFindings={activeFindings}
                      hygieneFindings={hygieneFindings}
                      dismissedIds={dismissedIds}
                      params={simParams}
                      projection={projection}
                    />
                  </ErrorBoundary>
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Workbench />
    </ErrorBoundary>
  );
}
