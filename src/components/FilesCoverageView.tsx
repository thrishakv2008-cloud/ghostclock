import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { FilesSubTab, ScanReport } from '../types/scanner';

interface FilesCoverageViewProps {
  report: ScanReport;
  activeSubTab: FilesSubTab;
  onChangeSubTab: (sub: FilesSubTab) => void;
  includeTestConfig: boolean;
  onToggleIncludeTestConfig: (v: boolean) => void;
  techDetails: boolean;
}

export function FilesCoverageView({
  report,
  activeSubTab,
  onChangeSubTab,
  includeTestConfig,
  onToggleIncludeTestConfig,
  techDetails,
}: FilesCoverageViewProps) {
  const [filterText, setFilterText] = useState('');

  useEffect(() => {
    setFilterText('');
  }, [activeSubTab]);

  const filteredScanned = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return report.files;
    return report.files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        f.language.toLowerCase().includes(q) ||
        f.role.toLowerCase().includes(q)
    );
  }, [report.files, filterText]);

  const filteredSkipped = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return report.coverage.skippedEntries;
    return report.coverage.skippedEntries.filter(
      (s) =>
        s.path.toLowerCase().includes(q) ||
        s.reason.toLowerCase().includes(q) ||
        s.detail.toLowerCase().includes(q)
    );
  }, [report.coverage.skippedEntries, filterText]);

  const filteredEnv = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return report.envVars;
    return report.envVars.filter((v) => v.name.toLowerCase().includes(q));
  }, [report.envVars, filterText]);

  const skipEntries = Object.entries(report.coverage.skippedByReason).filter(([, count]) => count > 0);
  const excludedEntries = Object.entries(report.coverage.excludedByRole).filter(([, count]) => (count ?? 0) > 0);

  return (
    <div className="space-y-3">
      {/* Top coverage summary cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-3">
          <p className="text-[11px] font-medium text-[#8fa3bf] mb-1.5">
            Project setup files found ({report.coverage.manifestsDetected.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {report.coverage.manifestsDetected.length === 0 ? (
              <span className="text-[11px] text-[#fbbf24] font-mono">None found at project root</span>
            ) : (
              report.coverage.manifestsDetected.map((m) => (
                <span key={m} className="px-2 py-0.5 text-[11px] font-mono bg-[#060b14] border border-[#1e2d44] text-[#e6edf7] rounded-xs">
                  {m}
                </span>
              ))
            )}
          </div>
          {report.coverage.strippedWrapperDir && (
            <p className="mt-2 text-[10.5px] font-mono text-[#60a5fa]">
              Cleaned outer folder: {report.coverage.strippedWrapperDir}
            </p>
          )}
        </div>

        <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-3 space-y-2">
          <p className="text-[11px] font-medium text-[#8fa3bf]">What was checked</p>
          <label className="flex items-center gap-2 text-[11.5px] text-[#e6edf7] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeTestConfig}
              onChange={(e) => onToggleIncludeTestConfig(e.target.checked)}
              className="rounded-xs border-[#1e2d44] bg-[#060b14] accent-[#60a5fa]"
            />
            Include test & sample files
          </label>
          {techDetails && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono tabular-nums">
              <span className="px-1.5 py-0.5 bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#4ade80]">
                Tier 1: {report.coverage.analysisTiers[1]}
              </span>
              <span className="px-1.5 py-0.5 bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#fbbf24]">
                Tier 2: {report.coverage.analysisTiers[2]}
              </span>
              <span className="px-1.5 py-0.5 bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#8fa3bf]">
                Tier 3: {report.coverage.analysisTiers[3]}
              </span>
            </div>
          )}
          <p className="text-[10.5px] font-mono text-[#6d829f] tabular-nums">
            Scan completeness: {report.coverage.healthScore}/100 · {report.coverage.scanDurationMs}ms
          </p>
        </div>

        <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs p-3">
          <p className="text-[11px] font-medium text-[#8fa3bf] mb-1.5">Skipped entries</p>
          {skipEntries.length === 0 ? (
            <span className="text-[11px] text-[#4ade80] font-mono">None skipped</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {skipEntries.map(([reason, count]) => (
                <button
                  key={reason}
                  type="button"
                  onClick={() => {
                    onChangeSubTab('skipped');
                    setFilterText(reason);
                  }}
                  className="px-2 py-0.5 text-[10.5px] font-mono bg-[#060b14] hover:bg-[#17253b] border border-[#1e2d44] text-[#c5d4e8] rounded-xs tabular-nums cursor-pointer"
                >
                  {reason}: <strong className="text-[#e6edf7]">{count}</strong>
                </button>
              ))}
            </div>
          )}
          {excludedEntries.length > 0 && (
            <p className="mt-2 text-[10.5px] text-[#8fa3bf]">
              Hidden by default: {excludedEntries.map(([r, c]) => `${c} ${r}`).join(', ')}
            </p>
          )}
        </div>
      </div>

      {/* Text normalization & warning notices */}
      {(report.coverage.warnings.length > 0 ||
        report.coverage.bomStrippedCount > 0 ||
        report.coverage.crlfNormalizedCount > 0 ||
        report.suppressed.length > 0) && (
        <div className="bg-[#fbbf24]/10 border border-[#fbbf24]/35 rounded-xs px-3.5 py-2 space-y-1 text-[11px] text-[#fde68a]">
          {report.coverage.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
          {(report.coverage.bomStrippedCount > 0 || report.coverage.crlfNormalizedCount > 0) && (
            <p className="text-[#c5d4e8] text-[10.5px] font-mono">
              Normalized line endings/BOM in {report.coverage.crlfNormalizedCount + report.coverage.bomStrippedCount} file(s) so line numbers stay accurate.
            </p>
          )}
          {report.suppressed.length > 0 && (
            <p className="text-[#c5d4e8] text-[10.5px] font-mono">
              {report.suppressed.length} item(s) ignored using inline <code className="text-[#fde68a]">ghostclock-ignore</code> comments.
            </p>
          )}
        </div>
      )}

      {/* Searchable table */}
      <div className="bg-[#0c1422] border border-[#1e2d44] rounded-xs overflow-hidden">
        <div className="px-3 py-2 bg-[#111c2e] border-b border-[#1e2d44] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#060b14] border border-[#1e2d44] rounded-xs p-0.5">
            {([
              { id: 'scanned', label: `Checked (${report.coverage.filesScanned})` },
              { id: 'skipped', label: `Skipped (${report.coverage.skippedCount})` },
              { id: 'env', label: `Secret keys (${report.envVars.length})` },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeSubTab(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded-xs transition-colors cursor-pointer tabular-nums ${
                  activeSubTab === tab.id
                    ? 'bg-[#17253b] text-[#60a5fa]'
                    : 'text-[#8fa3bf] hover:text-[#e6edf7]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[200px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-[#6d829f] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter paths or keys..."
              className="w-full pl-7 pr-2 py-1 text-[11px] font-mono bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] placeholder:text-[#5b718f] focus:outline-none focus:border-[#60a5fa]"
            />
          </div>
        </div>

        <div className="max-h-[460px] overflow-auto">
          {activeSubTab === 'scanned' && (
            filteredScanned.length === 0 ? (
              <div className="p-8 text-center text-[12px] text-[#8fa3bf]">
                No readable files matched your filter.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead className="sticky top-0 bg-[#0c1422] border-b border-[#1e2d44] text-[#8fa3bf]">
                  <tr>
                    <th className="py-2 px-3 font-medium">File</th>
                    {techDetails && <th className="py-2 px-3 font-medium">Role</th>}
                    {techDetails && <th className="py-2 px-3 font-medium">Tier</th>}
                    <th className="py-2 px-3 font-medium">Language</th>
                    <th className="py-2 px-3 font-medium text-right">Lines</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#182438]">
                  {filteredScanned.map((f) => (
                    <tr key={f.path} className="hover:bg-[#111c2e]/70">
                      <td className="py-1.5 px-3 text-[#e6edf7]">{f.path}</td>
                      {techDetails && <td className="py-1.5 px-3 text-[#8fa3bf]">{f.role}</td>}
                      {techDetails && <td className="py-1.5 px-3 text-[#8fa3bf]">Tier {f.analysisTier}</td>}
                      <td className="py-1.5 px-3 text-[#8fa3bf]">{f.language}</td>
                      <td className="py-1.5 px-3 text-right text-[#c5d4e8] tabular-nums">{f.lines}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {activeSubTab === 'skipped' && (
            filteredSkipped.length === 0 ? (
              <div className="p-8 text-center text-[12px] text-[#8fa3bf]">
                No skipped entries match your filter.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead className="sticky top-0 bg-[#0c1422] border-b border-[#1e2d44] text-[#8fa3bf]">
                  <tr>
                    <th className="py-2 px-3 font-medium">Path</th>
                    <th className="py-2 px-3 font-medium">Why skipped</th>
                    <th className="py-2 px-3 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#182438]">
                  {filteredSkipped.map((s, idx) => (
                    <tr key={`${s.path}-${s.reason}-${idx}`} className="hover:bg-[#111c2e]/70">
                      <td className="py-1.5 px-3 text-[#c5d4e8]">{s.path}</td>
                      <td className="py-1.5 px-3 text-[#fbbf24]">{s.reason}</td>
                      <td className="py-1.5 px-3 text-[#8fa3bf]">{s.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {activeSubTab === 'env' && (
            filteredEnv.length === 0 ? (
              <div className="p-8 text-center text-[12px] text-[#8fa3bf]">
                No environment variable keys detected.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px] font-mono">
                <thead className="sticky top-0 bg-[#0c1422] border-b border-[#1e2d44] text-[#8fa3bf]">
                  <tr>
                    <th className="py-2 px-3 font-medium">Key name</th>
                    <th className="py-2 px-3 font-medium">In .env.example?</th>
                    <th className="py-2 px-3 font-medium">Where used</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#182438]">
                  {filteredEnv.map((v) => (
                    <tr key={v.name} className="hover:bg-[#111c2e]/70">
                      <td className="py-1.5 px-3 text-[#e6edf7] font-medium">{v.name}</td>
                      <td className={`py-1.5 px-3 ${v.inEnvExample ? 'text-[#4ade80]' : 'text-[#f87171]'}`}>
                        {v.inEnvExample ? 'Yes' : 'Missing'}
                      </td>
                      <td className="py-1.5 px-3 text-[#8fa3bf] tabular-nums">
                        {v.usages.slice(0, 3).map((u) => `${u.file}:${u.line}`).join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
      </div>
    </div>
  );
}
