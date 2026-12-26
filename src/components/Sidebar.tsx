import { useState } from 'react';
import {
  Upload,
  FolderOpen,
  Code2,
  Search,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Trash2,
} from 'lucide-react';
import type {
  Confidence,
  ScanReport,
  Severity,
  SimulationParams,
  TimeHorizon,
  TimelinePoint,
} from '../types/scanner';
import type { SummaryCounts } from '../state/selectors';
import { SAMPLE_PROJECTS, type SampleProject } from '../data/samples';
import { PLAIN_SEVERITY_LABELS } from '../scanner/aliases';

interface SidebarProps {
  report: ScanReport | null;
  counts: SummaryCounts;
  finalPoint: TimelinePoint | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  severityFilter: 'all' | Severity;
  onSeverityChange: (s: 'all' | Severity) => void;
  confidenceFilter: 'all' | Confidence;
  onConfidenceChange: (c: 'all' | Confidence) => void;
  showDismissed: boolean;
  onToggleShowDismissed: (v: boolean) => void;
  onRestoreAllDismissed: () => void;
  onClearLocalData: () => void;
  onOpenSkipped: () => void;
  simParams: SimulationParams;
  onSimParamsChange: (next: SimulationParams) => void;
  onTriggerZip: () => void;
  onTriggerFolder: () => void;
  onOpenPaste: () => void;
  onLoadSample: (sample: SampleProject) => void;
}

export function Sidebar({
  report,
  counts,
  finalPoint,
  searchQuery,
  onSearchChange,
  severityFilter,
  onSeverityChange,
  confidenceFilter,
  onConfidenceChange,
  showDismissed,
  onToggleShowDismissed,
  onRestoreAllDismissed,
  onClearLocalData,
  onOpenSkipped,
  simParams,
  onSimParamsChange,
  onTriggerZip,
  onTriggerFolder,
  onOpenPaste,
  onLoadSample,
}: SidebarProps) {
  const [sourceOpen, setSourceOpen] = useState(false);

  const riskPct = finalPoint?.failureProbability ?? 0;
  const riskColor =
    riskPct >= 60 ? 'text-[#f87171]' : riskPct >= 30 ? 'text-[#fbbf24]' : 'text-[#4ade80]';

  const isSourceExpanded = !report || sourceOpen;

  return (
    <aside className="w-full lg:w-[272px] lg:shrink-0 lg:h-[calc(100vh-44px)] lg:overflow-y-auto min-h-0 bg-[#0c1422] border-b lg:border-b-0 lg:border-r border-[#1e2d44] flex flex-col">
      {/* 2x3 Compact Stats Grid */}
      <section className="p-3 border-b border-[#1e2d44]">
        <h2 className="text-[11px] font-medium text-[#8fa3bf] mb-2">Scan summary</h2>
        <div className="grid grid-cols-3 lg:grid-cols-2 gap-1.5">
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-2 min-w-0">
            <p className="text-[10px] text-[#8fa3bf] truncate">Scanned</p>
            <p className="text-[14px] font-semibold font-mono text-[#e6edf7] tabular-nums mt-0.5">
              {report ? report.coverage.filesScanned : '—'}
            </p>
          </div>
          <button
            type="button"
            disabled={!report}
            onClick={onOpenSkipped}
            title={report ? 'Open skipped files in Files Checked' : undefined}
            className={`text-left bg-[#060b14] border rounded-xs px-2.5 py-2 min-w-0 transition-colors ${
              report
                ? 'border-[#1e2d44] hover:border-[#60a5fa]/70 cursor-pointer'
                : 'border-[#1e2d44] cursor-default'
            }`}
          >
            <p className="text-[10px] text-[#8fa3bf] truncate">Skipped</p>
            <p
              className={`text-[14px] font-semibold font-mono tabular-nums mt-0.5 ${
                report && report.coverage.skippedCount > 0 ? 'text-[#e6edf7]' : 'text-[#8fa3bf]'
              }`}
            >
              {report ? report.coverage.skippedCount : '—'}
            </p>
          </button>
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-2 min-w-0">
            <p className="text-[10px] text-[#8fa3bf] truncate">Setup Check</p>
            <p className="text-[14px] font-semibold font-mono text-[#60a5fa] tabular-nums mt-0.5">
              {report ? counts.envGhost : '—'}
            </p>
          </div>
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-2 min-w-0">
            <p className="text-[10px] text-[#8fa3bf] truncate">Future Bugs</p>
            <p className="text-[14px] font-semibold font-mono text-[#fbbf24] tabular-nums mt-0.5">
              {report ? counts.timeBomb : '—'}
            </p>
          </div>
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-2 min-w-0">
            <p className="text-[10px] text-[#8fa3bf] truncate leading-tight">
              Day-{simParams.horizonDays} risk
            </p>
            <p
              className={`text-[14px] font-semibold font-mono tabular-nums mt-0.5 ${
                report ? riskColor : 'text-[#8fa3bf]'
              }`}
            >
              {report ? `${riskPct}%` : '—'}
            </p>
          </div>
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-2.5 py-2 min-w-0">
            <p className="text-[10px] text-[#8fa3bf] truncate leading-tight">Extra cost</p>
            <p className="text-[14px] font-semibold font-mono text-[#e6edf7] tabular-nums mt-0.5">
              {report ? `$${(finalPoint?.estimatedWastedUsd ?? 0).toFixed(0)}` : '—'}
            </p>
          </div>
        </div>
      </section>

      {/* Collapsible Change Source (compact once a scan is active!) */}
      <section className="p-3 border-b border-[#1e2d44]">
        <button
          type="button"
          onClick={() => report && setSourceOpen((v) => !v)}
          className={`w-full flex items-center justify-between text-[11px] font-medium text-[#c5d4e8] ${
            report ? 'cursor-pointer hover:text-[#e6edf7]' : 'cursor-default'
          }`}
        >
          <span>{report ? 'Change source' : 'Choose a project'}</span>
          {report &&
            (isSourceExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8fa3bf]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8fa3bf]" />
            ))}
        </button>

        {isSourceExpanded && (
          <div className="mt-2.5 space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={onTriggerZip}
                className="py-2 sm:py-1.5 px-2 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2a3f5f] rounded-xs flex flex-col items-center gap-1 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#60a5fa]" />
                .zip
              </button>
              <button
                type="button"
                onClick={onTriggerFolder}
                className="py-2 sm:py-1.5 px-2 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2a3f5f] rounded-xs flex flex-col items-center gap-1 cursor-pointer transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#60a5fa]" />
                Folder
              </button>
              <button
                type="button"
                onClick={onOpenPaste}
                className="py-2 sm:py-1.5 px-2 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2a3f5f] rounded-xs flex flex-col items-center gap-1 cursor-pointer transition-colors"
              >
                <Code2 className="w-3.5 h-3.5 text-[#60a5fa]" />
                Paste
              </button>
            </div>
            <p className="text-[10px] text-[#6d829f] sm:hidden">
              If your phone blocks .zip/folder pickers, tap Paste or pick a sample below.
            </p>

            <div className="space-y-1">
              <p className="text-[10px] text-[#8fa3bf]">Try a sample project</p>
              {SAMPLE_PROJECTS.map((sample) => {
                const isCurrent = report?.projectName === sample.name;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      onLoadSample(sample);
                      setSourceOpen(false);
                    }}
                    className={`w-full text-left rounded-xs border px-2.5 py-1.5 transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-[#17253b] border-[#60a5fa]/65'
                        : 'bg-[#060b14] border-[#1e2d44] hover:border-[#2e4466]'
                    }`}
                  >
                    <p className="text-[11px] font-medium text-[#e6edf7] truncate">{sample.name}</p>
                    <p className="text-[10px] text-[#8fa3bf] font-mono truncate">{sample.stack}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Filters */}
      <section className="p-3 border-b border-[#1e2d44] space-y-2">
        <h2 className="text-[11px] font-medium text-[#8fa3bf]">Filter issues</h2>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6d829f] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search file or issue..."
            aria-label="Search issues"
            className="w-full pl-7 pr-2 py-1.5 text-[11px] bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] placeholder:text-[#5b718f] focus:outline-none focus:border-[#60a5fa]"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={severityFilter}
            onChange={(e) => onSeverityChange(e.target.value as 'all' | Severity)}
            aria-label="Filter priority"
            className="px-2 py-1.5 text-[11px] bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa] cursor-pointer"
          >
            <option value="all">All priority</option>
            <option value="critical">{PLAIN_SEVERITY_LABELS.critical}</option>
            <option value="high">{PLAIN_SEVERITY_LABELS.high}</option>
            <option value="medium">{PLAIN_SEVERITY_LABELS.medium}</option>
            <option value="low">{PLAIN_SEVERITY_LABELS.low}</option>
          </select>

          <select
            value={confidenceFilter}
            onChange={(e) => onConfidenceChange(e.target.value as 'all' | Confidence)}
            aria-label="Filter certainty"
            className="px-2 py-1.5 text-[11px] bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa] cursor-pointer"
          >
            <option value="all">All certainty</option>
            <option value="confirmed">High</option>
            <option value="likely">Medium</option>
            <option value="advisory">Low</option>
          </select>
        </div>

        {counts.dismissed > 0 && (
          <div className="pt-2 border-t border-[#1e2d44]/70 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-[11px] text-[#c5d4e8] cursor-pointer select-none tabular-nums">
                <input
                  type="checkbox"
                  checked={showDismissed}
                  onChange={(e) => onToggleShowDismissed(e.target.checked)}
                  className="rounded-xs border-[#1e2d44] bg-[#060b14] accent-[#60a5fa]"
                />
                Show hidden ({counts.dismissed})
              </label>
              <button
                type="button"
                onClick={onRestoreAllDismissed}
                className="text-[10.5px] text-[#60a5fa] hover:text-[#93c5fd] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Restore all
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Future Bugs Simulator (single deduplicated Estimate only note!) */}
      <section className="p-3 pb-6 space-y-3 flex-1">
        <h2 className="text-[11px] font-medium text-[#8fa3bf]">Future traffic estimator</h2>

        <div className="grid grid-cols-4 gap-1 bg-[#060b14] p-0.5 border border-[#1e2d44] rounded-xs">
          {([1, 7, 30, 90] as TimeHorizon[]).map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => onSimParamsChange({ ...simParams, horizonDays: days })}
              className={`py-1 text-[10px] font-mono rounded-xs transition-colors cursor-pointer tabular-nums ${
                simParams.horizonDays === days
                  ? 'bg-[#17253b] text-[#60a5fa] font-semibold'
                  : 'text-[#8fa3bf] hover:text-[#e6edf7]'
              }`}
            >
              Day {days}
            </button>
          ))}
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-1 gap-2">
            <label htmlFor="sb-users" className="text-[#c5d4e8]">Daily users</label>
            <span className="font-mono text-[#e6edf7] tabular-nums">{simParams.dailyUsers.toLocaleString()}</span>
          </div>
          <input
            id="sb-users"
            type="range"
            min={0}
            max={10000}
            step={50}
            value={simParams.dailyUsers}
            onChange={(e) => onSimParamsChange({ ...simParams, dailyUsers: Number(e.target.value) })}
            className="w-full gc-slider"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-1 gap-2">
            <label htmlFor="sb-req" className="text-[#c5d4e8]">Requests / user</label>
            <span className="font-mono text-[#e6edf7] tabular-nums">{simParams.requestsPerUser}</span>
          </div>
          <input
            id="sb-req"
            type="range"
            min={0}
            max={60}
            step={2}
            value={simParams.requestsPerUser}
            onChange={(e) => onSimParamsChange({ ...simParams, requestsPerUser: Number(e.target.value) })}
            className="w-full gc-slider"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-1 gap-2">
            <label htmlFor="sb-cost" className="text-[#c5d4e8]">Cost / 1k calls</label>
            <span className="font-mono text-[#e6edf7] tabular-nums">${simParams.costPerThousandCalls.toFixed(2)}</span>
          </div>
          <input
            id="sb-cost"
            type="range"
            min={0}
            max={5}
            step={0.05}
            value={simParams.costPerThousandCalls}
            onChange={(e) => onSimParamsChange({ ...simParams, costPerThousandCalls: Number(e.target.value) })}
            className="w-full gc-slider"
          />
        </div>

        <p className="text-[10px] leading-relaxed text-[#6d829f]">
          Estimate only — based on active items above, not a real server test.
        </p>

        <div className="pt-2 border-t border-[#1e2d44]/70">
          <button
            type="button"
            onClick={onClearLocalData}
            className="w-full py-1.5 text-[10.5px] text-[#8fa3bf] hover:text-[#fca5a5] bg-[#060b14] hover:bg-[#17253b] border border-[#1e2d44] rounded-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3 h-3" />
            Clear saved hidden items
          </button>
        </div>
      </section>
    </aside>
  );
}
