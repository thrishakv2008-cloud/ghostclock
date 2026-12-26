import { RotateCcw, Code2, EyeOff } from 'lucide-react';
import type { ScanReport } from '../types/scanner';

interface TopBarProps {
  report: ScanReport | null;
  dismissedCount: number;
  techDetails: boolean;
  onToggleTechDetails: (next: boolean) => void;
  onReviewHidden: () => void;
  onReset: () => void;
  onBrandClick: () => void;
}

export function TopBar({
  report,
  dismissedCount,
  techDetails,
  onToggleTechDetails,
  onReviewHidden,
  onReset,
  onBrandClick,
}: TopBarProps) {
  const timeStr = (() => {
    if (!report?.scannedAt) return null;
    const d = new Date(report.scannedAt);
    if (Number.isNaN(d.getTime())) return 'Just now';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  })();

  return (
    <header className="sticky top-0 z-30 min-h-11 shrink-0 bg-[#0c1422] border-b border-[#1e2d44] px-3 md:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
      {/* Left: Brand + Active Project */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onBrandClick}
          className="text-[13.5px] font-semibold tracking-tight text-[#e6edf7] hover:text-white whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 min-h-[34px] sm:min-h-0"
        >
          <span className="inline-block w-2 h-2 rounded-xs bg-[#60a5fa]" aria-hidden="true" />
          GhostClock
        </button>

        {report && (
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-[#8fa3bf] border-l border-[#1e2d44] pl-2.5 min-w-0 truncate tabular-nums">
            <span className="text-[#e6edf7] truncate max-w-[200px]">{report.projectName}</span>
            <span className="text-[#4a607e]" aria-hidden="true">·</span>
            <span className="shrink-0">{timeStr}</span>
            {report.coverage.supportTier === 'universal-fallback' ? (
              <>
                <span className="text-[#4a607e]" aria-hidden="true">·</span>
                <span className="text-[#fbbf24] shrink-0">Partial / Unverified</span>
              </>
            ) : report.coverage.partialScan ? (
              <>
                <span className="text-[#4a607e]" aria-hidden="true">·</span>
                <span className="text-[#fbbf24] shrink-0">Partial scan</span>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* Right: Calm, non-duplicated controls */}
      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
        {report && dismissedCount > 0 && (
          <button
            type="button"
            onClick={onReviewHidden}
            className="px-2.5 py-1.5 sm:py-1 text-[11px] font-medium text-[#fde68a] bg-[#fbbf24]/10 hover:bg-[#fbbf24]/20 border border-[#fbbf24]/40 rounded-xs transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums"
          >
            <EyeOff className="w-3 h-3" />
            Hidden: {dismissedCount}
          </button>
        )}

        {report && (
          <button
            type="button"
            onClick={() => onToggleTechDetails(!techDetails)}
            aria-pressed={techDetails}
            className={`px-2.5 py-1.5 sm:py-1 text-[11px] font-medium rounded-xs border transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              techDetails
                ? 'text-[#60a5fa] bg-[#17253b] border-[#60a5fa]/60'
                : 'text-[#c5d4e8] bg-[#0c1422] hover:bg-[#17253b] border-[#2a3f5f]'
            }`}
          >
            <Code2 className="w-3 h-3" />
            Technical details
          </button>
        )}

        <button
          type="button"
          onClick={onReset}
          className="px-2.5 py-1.5 sm:py-1 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <RotateCcw className="w-3 h-3 text-[#8fa3bf]" />
          Reset
        </button>
      </div>
    </header>
  );
}
