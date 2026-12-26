import { useState } from 'react';
import {
  Copy,
  Check,
  EyeOff,
  RotateCcw,
  ChevronRight,
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { Finding, Severity, VirtualFile } from '../types/scanner';
import { PLAIN_ENGINE_LABELS, PLAIN_SEVERITY_LABELS } from '../scanner/aliases';
import { safeCopyText } from '../utils/safeBrowser';

interface FindingDetailProps {
  finding: Finding | null;
  sourceFile: VirtualFile | null;
  isDismissed: boolean;
  techDetails: boolean;
  hasNext: boolean;
  onNextIssue: () => void;
  onToggleDismiss: (id: string) => void;
}

const SEVERITY_STYLE: Record<Severity, { cls: string; icon: typeof AlertCircle }> = {
  critical: { cls: 'text-[#f87171] border-[#f87171]/40 bg-[#f87171]/10', icon: AlertCircle },
  high: { cls: 'text-[#fb923c] border-[#fb923c]/40 bg-[#fb923c]/10', icon: AlertTriangle },
  medium: { cls: 'text-[#fbbf24] border-[#fbbf24]/40 bg-[#fbbf24]/10', icon: Info },
  low: { cls: 'text-[#c5d4e8] border-[#2a3f5f] bg-[#111c2e]', icon: CheckCircle2 },
};

export function FindingDetail({
  finding,
  sourceFile,
  isDismissed,
  techDetails,
  hasNext,
  onNextIssue,
  onToggleDismiss,
}: FindingDetailProps) {
  const [copyMsg, setCopyMsg] = useState<string | null>(null);
  const [expandFile, setExpandFile] = useState(false);

  if (!finding) {
    return (
      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-6 flex flex-col items-center justify-center text-center min-h-[180px]">
        <p className="text-[13px] font-medium text-[#e6edf7]">No issue selected</p>
        <p className="mt-1 text-[11.5px] text-[#8fa3bf] max-w-xs">
          Pick any item on the left to see what broke, why it matters, and how to fix it.
        </p>
      </div>
    );
  }

  const sevStyle = SEVERITY_STYLE[finding.severity];
  const SevIcon = sevStyle.icon;

  const handleCopySnippet = async () => {
    const res = await safeCopyText(finding.afterCode);
    setCopyMsg(res.ok ? 'Copied' : res.message);
    setTimeout(() => setCopyMsg(null), res.ok ? 1600 : 3200);
  };

  const beforeLines = finding.beforeCode.split('\n');
  const afterLines = finding.afterCode.split('\n');
  const expandedContent = sourceFile
    ? sourceFile.content
        .split('\n')
        .slice(0, 260)
        .map((line, i) => `${String(i + 1).padStart(3, ' ')}: ${line}`)
        .join('\n')
    : '';

  return (
    <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden flex flex-col">
      {/* Header */}
      <div className="px-4 py-3 bg-[#111c2e] border-b border-[#1e2d44] flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-medium">
            <span className={`px-1.5 py-0.5 rounded-xs border inline-flex items-center gap-1 ${sevStyle.cls}`}>
              <SevIcon className="w-3 h-3" />
              {techDetails ? finding.severity.toUpperCase() : PLAIN_SEVERITY_LABELS[finding.severity]}
            </span>
            <span className="px-1.5 py-0.5 rounded-xs border border-[#1e2d44] bg-[#060b14] text-[#c5d4e8]">
              {PLAIN_ENGINE_LABELS[finding.engine].name}
            </span>
            {finding.analysisTier === 3 && (
              <span className="px-1.5 py-0.5 rounded-xs border border-[#fbbf24]/40 bg-[#fbbf24]/10 text-[#fde68a]">
                Partial / Unverified by Compiler
              </span>
            )}
            {techDetails && (
              <>
                <span className="px-1.5 py-0.5 rounded-xs border border-[#1e2d44] bg-[#060b14] text-[#8fa3bf] font-mono">
                  {finding.ruleId}
                </span>
                <span className="px-1.5 py-0.5 rounded-xs border border-[#1e2d44] bg-[#060b14] text-[#8fa3bf] font-mono">
                  {finding.accuracyTier}
                </span>
                <span className="px-1.5 py-0.5 rounded-xs border border-[#1e2d44] bg-[#060b14] text-[#8fa3bf] font-mono">
                  role:{finding.fileRole}
                </span>
              </>
            )}
          </div>

          <h3 className="mt-2 text-[14.5px] font-semibold text-[#e6edf7] leading-snug">
            {finding.title}
          </h3>
          <p className="mt-1 text-[11px] font-mono text-[#60a5fa] tabular-nums break-all">
            {finding.file}:{finding.line}
            {techDetails && <span className="text-[#5b718f] ml-2">id:{finding.id}</span>}
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {hasNext && (
            <button
              type="button"
              onClick={onNextIssue}
              className="px-2.5 py-1 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs flex items-center gap-1 cursor-pointer"
            >
              Next issue
              <ChevronRight className="w-3 h-3 text-[#60a5fa]" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleDismiss(finding.id)}
            className="px-2.5 py-1 text-[11px] font-medium text-[#e6edf7] bg-[#0c1422] hover:bg-[#17253b] border border-[#2e4466] rounded-xs flex items-center gap-1.5 cursor-pointer"
          >
            {isDismissed ? (
              <>
                <RotateCcw className="w-3 h-3 text-[#4ade80]" />
                Keep
              </>
            ) : (
              <>
                <EyeOff className="w-3 h-3 text-[#8fa3bf]" />
                Mark as false positive
              </>
            )}
          </button>
        </div>
      </div>

      {/* Plain-English 4-part summary */}
      <div className="p-4 space-y-3 border-b border-[#1e2d44] text-[12px]">
        <div>
          <p className="text-[10.5px] font-medium text-[#8fa3bf] mb-0.5">Why it matters</p>
          <p className="text-[#e6edf7] leading-relaxed">{finding.whyItBreaks}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
            <p className="text-[10.5px] font-medium text-[#8fa3bf] mb-0.5">When this hits</p>
            <p className="text-[#e6edf7] text-[11.5px] leading-snug">{finding.whenItTriggers}</p>
          </div>
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs px-3 py-2">
            <p className="text-[10.5px] font-medium text-[#8fa3bf] mb-0.5">Next step</p>
            <p className="text-[#e6edf7] text-[11.5px] leading-snug">{finding.fixSummary}</p>
          </div>
        </div>

        {/* Technical details / accuracy provenance (hidden by default!) */}
        {techDetails && (
          <div className="bg-[#060b14] border border-[#1e2d44] rounded-xs p-3 space-y-1.5 text-[11px] font-mono">
            <p className="text-[#60a5fa]">
              Accuracy: <span className="text-[#c5d4e8] font-sans">{finding.whyAccurate}</span>
            </p>
            <p className="text-[#fbbf24]">
              Possible false positive: <span className="text-[#c5d4e8] font-sans">{finding.whyFalsePositive}</span>
            </p>
            <p className="text-[#8fa3bf]">
              Limit: <span className="font-sans">{finding.verificationLimit}</span>
            </p>
            {finding.trace && finding.trace.length > 0 && (
              <p className="text-[#8fa3bf]">
                Why this fired: <span className="text-[#e6edf7]">{finding.trace.join(' → ')}</span>
              </p>
            )}
          </div>
        )}
      </div>

      {/* Compact 3-5 line code preview with Expand file */}
      {(finding.contextSnippet || sourceFile) && (
        <div className="px-4 pt-3.5 pb-1">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <p className="text-[10.5px] font-mono text-[#8fa3bf]">
              Where ({finding.file}:{finding.line})
            </p>
            {sourceFile && (
              <button
                type="button"
                onClick={() => setExpandFile((v) => !v)}
                className="text-[10.5px] text-[#60a5fa] hover:text-[#93c5fd] flex items-center gap-1 cursor-pointer"
              >
                {expandFile ? (
                  <>
                    <Minimize2 className="w-3 h-3" />
                    Compact view
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3" />
                    Expand file
                  </>
                )}
              </button>
            )}
          </div>
          <pre className="p-2.5 text-[11px] font-mono leading-relaxed text-[#c5d4e8] bg-[#060b14] border border-[#1e2d44] rounded-xs overflow-auto max-h-[300px]">
            <code>{expandFile && expandedContent ? expandedContent : finding.contextSnippet || finding.snippet}</code>
          </pre>
        </div>
      )}

      {/* Advisory Patch Diff */}
      <div className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-mono text-[#fbbf24]">
            Suggested snippet (verify before applying)
          </span>
          <button
            type="button"
            onClick={() => void handleCopySnippet()}
            className="px-2.5 py-1 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs transition-colors flex items-center gap-1 cursor-pointer"
          >
            {copyMsg === 'Copied' ? (
              <>
                <Check className="w-3 h-3 text-[#4ade80]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3 text-[#60a5fa]" />
                {copyMsg || 'Copy snippet only'}
              </>
            )}
          </button>
        </div>

        <pre className="text-[11px] font-mono leading-relaxed bg-[#060b14] border border-[#1e2d44] rounded-xs overflow-x-auto">
          <code>
            <div className="px-3 py-1 bg-[#111c2e] text-[#8fa3bf] border-b border-[#1e2d44]">
              Review before pasting · line {finding.line} (re-scan if file changed)
            </div>
            {beforeLines.map((line, i) => (
              <div key={`b-${i}`} className="px-3 py-0.5 bg-[#f87171]/10 text-[#fca5a5] whitespace-pre">
                <span className="select-none text-[#f87171] mr-2">-</span>
                {line}
              </div>
            ))}
            {afterLines.map((line, i) => (
              <div key={`a-${i}`} className="px-3 py-0.5 bg-[#4ade80]/10 text-[#bbf7d0] whitespace-pre">
                <span className="select-none text-[#4ade80] mr-2">+</span>
                {line}
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
