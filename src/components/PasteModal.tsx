import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface PasteModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (fileName: string, code: string, envText: string, languageOverride: string) => void;
}

const DEFAULT_SNIPPET = `import express from 'express';

const app = express();
let currentUser = null;
const logs = [];

app.get('/api/profile', async (req, res) => {
  currentUser = req.query.user;
  const r = await fetch('https://api.example.com/user');
  const data = await r.json();
  logs.push({ key: process.env.SECRET_API_KEY, data });
  res.json(data);
});

app.listen(3000);`;

export function PasteModal({ open, onClose, onSubmit }: PasteModalProps) {
  const [fileName, setFileName] = useState('server.ts');
  const [code, setCode] = useState(DEFAULT_SNIPPET);
  const [envText, setEnvText] = useState('');
  const [languageOverride, setLanguageOverride] = useState('auto');
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    firstInputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Scan pasted code"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-[#0c1422] border border-[#1e2d44] rounded-xs">
        <div className="sticky top-0 px-4 py-2.5 bg-[#111c2e] border-b border-[#1e2d44] flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[#e6edf7]">Scan pasted code</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-[#8fa3bf] hover:text-[#e6edf7] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2 flex items-center gap-2">
              <label htmlFor="modal-file" className="text-[11px] font-medium text-[#8fa3bf] shrink-0">
                File name
              </label>
              <input
                ref={firstInputRef}
                id="modal-file"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="server.ts or main.py"
                className="flex-1 min-w-0 px-2.5 py-1.5 text-[12px] font-mono bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa]"
              />
            </div>
            <select
              value={languageOverride}
              onChange={(e) => setLanguageOverride(e.target.value)}
              aria-label="Language override"
              className="px-2 py-1.5 text-[11px] bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa]"
            >
              <option value="auto">Language: Auto</option>
              <option value="TypeScript">TypeScript</option>
              <option value="TSX">TSX (React)</option>
              <option value="JavaScript">JavaScript</option>
              <option value="Python">Python</option>
              <option value="SQL">SQL</option>
              <option value="Dockerfile">Dockerfile</option>
              <option value="YAML">YAML / CI</option>
              <option value="Go">Go (fallback)</option>
              <option value="Rust">Rust (fallback)</option>
              <option value="Java">Java (fallback)</option>
            </select>
          </div>

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={11}
            placeholder="Paste JavaScript, TypeScript, React, Python, SQL, Dockerfile, or other code..."
            className="w-full p-3 text-[12px] font-mono leading-relaxed bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa] resize-y"
          />

          <div>
            <label htmlFor="modal-env" className="block text-[11px] font-medium text-[#8fa3bf] mb-1">
              Optional .env.example keys (one per line)
            </label>
            <textarea
              id="modal-env"
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              rows={2}
              placeholder="PORT=3000"
              className="w-full px-2.5 py-1.5 text-[12px] font-mono bg-[#060b14] border border-[#1e2d44] rounded-xs text-[#e6edf7] focus:outline-none focus:border-[#60a5fa]"
            />
          </div>

          <p className="text-[10.5px] text-[#6d829f]">
            Only paste code you are allowed to inspect. Everything stays in your browser memory.
          </p>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] font-medium text-[#c5d4e8] hover:text-[#e6edf7] bg-[#111c2e] border border-[#2a3f5f] rounded-xs cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!code.trim()}
              onClick={() => {
                onSubmit(fileName, code, envText, languageOverride);
                onClose();
              }}
              className="px-3.5 py-1.5 text-[12px] font-medium text-[#060b14] bg-[#60a5fa] hover:bg-[#93c5fd] disabled:opacity-40 rounded-xs cursor-pointer"
            >
              Run scan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
