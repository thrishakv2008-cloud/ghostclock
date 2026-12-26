import { useRef, useState } from 'react';
import { Upload, FolderOpen, Code2, Download, ArrowRight, ShieldCheck } from 'lucide-react';
import { SAMPLE_PROJECTS, downloadSampleAsZip, type SampleProject } from '../data/samples';

interface DropViewProps {
  isScanning: boolean;
  errorMessage: string | null;
  onZipSelected: (file: File) => void;
  onFolderSelected: (files: FileList) => void;
  onOpenPaste: () => void;
  onLoadSample: (sample: SampleProject) => void;
}

export function DropView({
  isScanning,
  errorMessage,
  onZipSelected,
  onFolderSelected,
  onOpenPaste,
  onLoadSample,
}: DropViewProps) {
  const [isDragging, setIsDragging] = useState(false);
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.zip')) {
      onZipSelected(file);
    } else {
      onFolderSelected(e.dataTransfer.files);
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-[980px] space-y-5">
      {/* 3-line "Start here" strip */}
      <div className="space-y-1.5">
        <h1 className="text-[20px] font-semibold text-[#e6edf7] tracking-tight">
          Start here: check your project before launch
        </h1>
        <p className="text-[13px] text-[#c5d4e8]">
          1. Drop a <span className="font-mono text-[#60a5fa]">.zip</span>, pick a folder, or paste code · 2. Or try a sample project below.
        </p>
        <p className="text-[12px] text-[#8fa3bf] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-[#4ade80] shrink-0" />
          Nothing leaves your computer — scans run 100% locally in your browser with zero uploads and zero API keys.
        </p>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`bg-[#0c1422] border border-dashed rounded-xs p-7 md:p-8 text-center transition-colors ${
          isDragging ? 'border-[#60a5fa] bg-[#111c2e]' : 'border-[#2c405e] hover:border-[#60a5fa]/70'
        }`}
      >
        <Upload className="w-6 h-6 text-[#60a5fa] mx-auto mb-2.5" />
        <p className="text-[14px] font-medium text-[#e6edf7]">
          {isScanning ? 'Reading and checking files locally...' : 'Drop a project .zip file here'}
        </p>
        <p className="mt-1 text-[11.5px] text-[#8fa3bf] max-w-md mx-auto">
          On phones where ZIP pickers are restricted, use <strong className="text-[#c5d4e8]">Paste code</strong> or try a sample below.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => zipRef.current?.click()}
            className="px-3.5 py-2 text-[12px] font-medium text-[#060b14] bg-[#60a5fa] hover:bg-[#93c5fd] rounded-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Choose .zip
          </button>
          <button
            type="button"
            onClick={() => folderRef.current?.click()}
            className="px-3.5 py-2 text-[12px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#8fa3bf]" />
            Select folder
          </button>
          <button
            type="button"
            onClick={onOpenPaste}
            className="px-3.5 py-2 text-[12px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5 text-[#8fa3bf]" />
            Paste code
          </button>
        </div>

        <input
          ref={zipRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onZipSelected(file);
            e.target.value = '';
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) onFolderSelected(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {errorMessage && (
        <div
          className="px-3 py-2.5 bg-[#f87171]/10 border border-[#f87171]/40 text-[#fca5a5] text-[12px] font-mono rounded-xs"
          role="alert"
        >
          {errorMessage}
        </div>
      )}

      {/* Sample projects (with .zip download kept right here in the samples area) */}
      <div>
        <h2 className="text-[11px] font-mono uppercase tracking-wider text-[#8fa3bf] mb-2">
          Sample projects
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {SAMPLE_PROJECTS.map((sample) => (
            <div
              key={sample.id}
              className="bg-[#0c1422] border border-[#1e2d44] hover:border-[#2c405e] rounded-xs p-3.5 flex flex-col justify-between gap-3 transition-colors"
            >
              <div>
                <p className="text-[13px] font-semibold text-[#e6edf7]">{sample.name}</p>
                <p className="text-[10px] font-mono text-[#60a5fa] mt-0.5">{sample.stack}</p>
                <p className="text-[11.5px] text-[#8fa3bf] mt-2 leading-relaxed">{sample.summary}</p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#1e2d44]">
                <button
                  type="button"
                  onClick={() => void downloadSampleAsZip(sample)}
                  className="text-[11px] font-mono text-[#8fa3bf] hover:text-[#e6edf7] flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  .zip
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample(sample)}
                  className="px-2.5 py-1 text-[11.5px] font-medium text-[#e6edf7] bg-[#17253b] hover:bg-[#1f314d] border border-[#2e4466] rounded-xs flex items-center gap-1 cursor-pointer"
                >
                  Scan
                  <ArrowRight className="w-3 h-3 text-[#60a5fa]" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
