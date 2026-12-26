import { useMemo, useState } from 'react';
import { Copy, Check, Download, Package, AlertTriangle, ClipboardList } from 'lucide-react';
import type { Finding, ScanReport, SimulationParams, TimelinePoint } from '../types/scanner';
import {
  downloadHandoffPack,
  downloadTextFile,
  generateCiWorkflow,
  generateEnvExample,
  generateJsonReport,
  generateK6Script,
  generatePrChecklist,
  generateSarifReport,
  generateSetupGuide,
} from '../scanner/exporters';
import { safeCopyText, scanTextForSecrets } from '../utils/safeBrowser';

interface ExportPanelProps {
  report: ScanReport;
  activeFindings: Finding[];
  hygieneFindings: Finding[];
  dismissedIds: Set<string>;
  params: SimulationParams;
  projection: TimelinePoint[];
}

type ExportKey = 'env' | 'guide' | 'k6' | 'ci' | 'json' | 'sarif';

const PREVIEW_CHAR_CAP = 120_000;

export function ExportPanel({
  report,
  activeFindings,
  hygieneFindings,
  dismissedIds,
  params,
  projection,
}: ExportPanelProps) {
  const [selected, setSelected] = useState<ExportKey>('env');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const dismissedCount = useMemo(
    () => report.findings.filter((f) => dismissedIds.has(f.id)).length,
    [report, dismissedIds]
  );

  const artifacts = useMemo(
    () => ({
      env: {
        filename: '.env.example',
        label: 'Key list template',
        desc: 'All keys found in code with safe placeholder values.',
        mime: 'text/plain;charset=utf-8',
        content: generateEnvExample(report),
      },
      guide: {
        filename: 'SETUP_GUIDE.md',
        label: 'Teammate setup guide',
        desc: 'Plain checklist, active issues, and what GhostClock cannot prove.',
        mime: 'text/markdown;charset=utf-8',
        content: generateSetupGuide(report, activeFindings, hygieneFindings, dismissedCount, params),
      },
      k6: {
        filename: 'k6-load-test.js',
        label: 'Load & soak test starter',
        desc: 'Smoke + 15-min soak checks with auth and billing safety TODOs.',
        mime: 'application/javascript;charset=utf-8',
        content: generateK6Script(report, params),
      },
      ci: {
        filename: 'ghostclock-gate.yml',
        label: 'GitHub Actions CI starter',
        desc: 'Put in .github/workflows/ to run checks on every PR.',
        mime: 'text/yaml;charset=utf-8',
        content: generateCiWorkflow(),
      },
      json: {
        filename: 'ghostclock-report.json',
        label: 'Full JSON report',
        desc: 'Matches every count on screen (schema v2.2.0).',
        mime: 'application/json;charset=utf-8',
        content: generateJsonReport(report, activeFindings, hygieneFindings, dismissedIds, params, projection),
      },
      sarif: {
        filename: 'ghostclock.sarif.json',
        label: 'SARIF 2.1.0 report',
        desc: 'Standard format for GitHub Code Scanning & IDE tools.',
        mime: 'application/json;charset=utf-8',
        content: generateSarifReport(report, activeFindings, hygieneFindings, dismissedIds),
      },
    }),
    [report, activeFindings, hygieneFindings, dismissedIds, dismissedCount, params, projection]
  );

  const current = artifacts[selected];
  const secretWarnings = useMemo(() => scanTextForSecrets(current.content), [current.content]);
  const isTruncated = current.content.length > PREVIEW_CHAR_CAP;
  const previewText = isTruncated
    ? `${current.content.slice(0, PREVIEW_CHAR_CAP)}\n\n... [Preview truncated to keep browser responsive — click Download for full file]`
    : current.content;

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  const handleCopy = async (key: string, text: string) => {
    const res = await safeCopyText(text);
    if (res.ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } else {
      flashStatus(res.message);
    }
  };

  const handleCopyPrChecklist = async () => {
    const md = generatePrChecklist(report, activeFindings);
    await handleCopy('pr', md);
    flashStatus('PR checklist copied — re-scan if files change outside GhostClock.');
  };

  const handleDownloadOne = () => {
    const res = downloadTextFile(current.filename, current.content, current.mime);
    flashStatus(res.message);
  };

  const handleDownloadPack = async () => {
    const files = (Object.keys(artifacts) as ExportKey[]).map((k) => ({
      filename: artifacts[k].filename,
      content: artifacts[k].content,
    }));
    const res = await downloadHandoffPack(report.projectName, files);
    flashStatus(res.message);
  };

  return (
    <div className="space-y-3 min-h-0 flex-1 flex flex-col">
      {/* Compact guidance & single-click pack actions */}
      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="text-[11px] text-[#c5d4e8] space-y-0.5 min-w-0">
          <p>
            <strong className="text-[#e6edf7]">Where to put these:</strong> put <span className="font-mono text-[#60a5fa]">.env.example</span> at repo root and <span className="font-mono text-[#60a5fa]">k6-load-test.js</span> inside <span className="font-mono">load-tests/</span> (run a dry smoke test first).
          </p>
          <p className="text-[#fde68a] text-[10.5px]">
            Do not overwrite an existing <span className="font-mono">.env</span> file with <span className="font-mono">.env.example</span>, and never commit secrets.
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyPrChecklist()}
            className="px-2.5 py-1.5 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs flex items-center gap-1.5 cursor-pointer"
          >
            {copiedKey === 'pr' ? (
              <Check className="w-3.5 h-3.5 text-[#4ade80]" />
            ) : (
              <ClipboardList className="w-3.5 h-3.5 text-[#60a5fa]" />
            )}
            {copiedKey === 'pr' ? 'Copied checklist' : 'Copy PR checklist'}
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadPack()}
            className="px-3 py-1.5 text-[11px] font-medium text-[#060b14] bg-[#60a5fa] hover:bg-[#93c5fd] rounded-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Package className="w-3.5 h-3.5" />
            Download handoff pack (.zip)
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-3 py-1.5 bg-[#17253b] border border-[#60a5fa]/50 rounded-xs text-[11px] font-mono text-[#e6edf7]" role="status">
          {statusMsg}
        </div>
      )}

      {secretWarnings.length > 0 && (
        <div className="px-3.5 py-2 bg-[#f87171]/10 border border-[#f87171]/40 rounded-xs flex items-start gap-2 text-[11px] text-[#fca5a5]" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Safe-to-share check:</strong> This file may contain {secretWarnings.map((s) => `${s.count} ${s.kind}`).join(', ')}. Review before sharing — automatic checks cannot guarantee catching every secret.
          </div>
        </div>
      )}

      {/* Strictly two-pane workbench (NO duplicated KPI strip, NO sample-zip box!) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-0 flex-1 items-start">
        <div className="lg:col-span-4 bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden">
          <div className="px-3 py-2 bg-[#111c2e] border-b border-[#1e2d44] text-[11px] font-mono text-[#8fa3bf]">
            Ready to download · 6 files
          </div>
          <div className="divide-y divide-[#182438]">
            {(Object.keys(artifacts) as ExportKey[]).map((key) => {
              const item = artifacts[key];
              const isActive = selected === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelected(key)}
                  className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#17253b] text-[#e6edf7]'
                      : 'hover:bg-[#111c2e]/70 text-[#c5d4e8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className={`text-[12px] font-mono font-medium truncate ${isActive ? 'text-[#60a5fa]' : 'text-[#e6edf7]'}`}>
                      {item.filename}
                    </span>
                    <span className="text-[10px] font-mono text-[#8fa3bf] tabular-nums shrink-0">
                      {item.content.split('\n').length}L
                    </span>
                  </div>
                  <p className="text-[11px] text-[#c5d4e8] mt-0.5">{item.label}</p>
                  <p className="text-[10.5px] text-[#8fa3bf] mt-0.5 leading-snug">{item.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-8 bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden flex flex-col min-h-0">
          <div className="px-3.5 py-2.5 bg-[#111c2e] border-b border-[#1e2d44] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[12px] font-mono font-semibold text-[#e6edf7] truncate">
                {current.filename}
              </span>
              <span className="text-[11px] text-[#8fa3bf] hidden sm:inline">· {current.label}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy(selected, current.content)}
                className="px-2.5 py-1 text-[11px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs transition-colors flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === selected ? (
                  <>
                    <Check className="w-3 h-3 text-[#4ade80]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-[#8fa3bf]" />
                    Copy
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadOne}
                className="px-2.5 py-1 text-[11px] font-medium text-[#060b14] bg-[#60a5fa] hover:bg-[#93c5fd] rounded-xs transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download
              </button>
            </div>
          </div>

          <pre className="p-4 text-[11.5px] font-mono leading-relaxed text-[#c5d4e8] bg-[#060b14] overflow-auto min-h-[260px] max-h-[calc(100vh-225px)]">
            <code>{previewText}</code>
          </pre>
          <div className="px-3.5 py-1.5 bg-[#0c1422] border-t border-[#1e2d44] text-[10px] font-mono text-[#6d829f]">
            Local-only · Modeled estimate · Static triage only (re-scan if you edit files outside GhostClock)
          </div>
        </div>
      </div>
    </div>
  );
}
