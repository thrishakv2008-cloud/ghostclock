import JSZip from 'jszip';
import type {
  AnalysisTier,
  CapabilityTier,
  FileRole,
  IngestResult,
  ScanCoverage,
  SkipReason,
  SkippedEntry,
  SupportTier,
  VirtualFile,
} from '../types/scanner';
import { fnv1aHex } from './hash';
import { classifyFileRole } from './lexer';

const IGNORED_DIRS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  '.next/',
  '.nuxt/',
  '.vite/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'coverage/',
  '.cache/',
  '.turbo/',
  'out/',
  'target/',
  'vendor/',
];

const IGNORED_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'poetry.lock',
  'Cargo.lock',
  '.DS_Store',
  'Thumbs.db',
]);

const TEXT_EXTENSIONS = new Set([
  'js', 'mjs', 'cjs', 'jsx',
  'ts', 'mts', 'cts', 'tsx',
  'py', 'json', 'yml', 'yaml',
  'toml', 'md', 'mdx', 'txt', 'rst', 'sh',
  'bash', 'zsh', 'sql', 'graphql',
  'gql', 'html', 'css', 'scss',
  'env', 'example', 'sample', 'template',
  'ini', 'cfg', 'conf', 'dockerfile',
  // Polyglot Tier 3 fallback languages (scanned with honest partial notice)
  'go', 'rs', 'java', 'kt', 'cs', 'php', 'rb', 'c', 'cc', 'cpp', 'h', 'hpp', 'swift', 'dart',
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'svg', 'bmp', 'avif',
  'mp3', 'mp4', 'wav', 'mov', 'avi', 'webm', 'ogg',
  'pdf', 'zip', 'tar', 'gz', 'rar', '7z',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'exe', 'dll', 'so', 'dylib', 'bin', 'pyc', 'class', 'jar', 'wasm',
  'db', 'sqlite', 'sqlite3',
]);

const PRESERVED_DOTFILES = new Set([
  '.env',
  '.env.local',
  '.env.development',
  '.env.production',
  '.env.staging',
  '.env.test',
  '.env.example',
  '.env.sample',
  '.env.template',
  '.gitignore',
  '.nvmrc',
  '.node-version',
  '.python-version',
]);

const MANIFEST_NAMES = new Set([
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env',
  '.gitignore',
  '.nvmrc',
  '.node-version',
  '.python-version',
  'dockerfile',
  'go.mod',
  'cargo.toml',
  'pom.xml',
  'composer.json',
  'gemfile',
]);

export const MAX_FILE_SIZE_BYTES = 450_000;
export const MAX_TOTAL_FILES = 350;
export const MAX_TOTAL_TEXT_BYTES = 8_000_000;
export const MAX_PATH_DEPTH = 25;
export const MAX_ZIP_BOMB_RATIO = 120;
const BATCH_YIELD_SIZE = 24;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function hasUnsafePath(raw: string): boolean {
  if (!raw || raw.includes('\u0000')) return true;
  const posix = raw.replace(/\\/g, '/');
  if (posix.startsWith('/') || /^[a-zA-Z]:\//.test(posix)) return true;
  const parts = posix.split('/');
  if (parts.length > MAX_PATH_DEPTH) return true;
  if (parts.some((p) => p === '..')) return true;
  return false;
}

/** Strips zero-width/control characters and normalizes slashes to POSIX. */
export function normalizePosixPath(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\ufeff]/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/');
}

export function isPreservedDotfile(baseName: string): boolean {
  const lower = baseName.toLowerCase();
  return (
    PRESERVED_DOTFILES.has(lower) ||
    lower.startsWith('.env.') ||
    lower === 'dockerfile' ||
    lower.startsWith('dockerfile.')
  );
}

export function detectLanguage(path: string): string {
  const lower = path.toLowerCase();
  const base = lower.split('/').pop() || lower;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'Dockerfile';
  if (base === '.gitignore') return 'Config';
  if (base === '.nvmrc' || base === '.node-version' || base === '.python-version') return 'Runtime Pin';
  if (base === '.env' || base.startsWith('.env.')) return 'Environment';
  if (base === 'requirements.txt') return 'Python';
  if (base === 'go.mod') return 'Go';
  if (base === 'cargo.toml') return 'Rust';

  const ext = base.includes('.') ? base.split('.').pop() || '' : '';
  switch (ext) {
    case 'ts':
    case 'mts':
    case 'cts':
      return 'TypeScript';
    case 'tsx':
      return 'TSX';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'JavaScript';
    case 'jsx':
      return 'JSX';
    case 'py':
      return 'Python';
    case 'json':
      return 'JSON';
    case 'yml':
    case 'yaml':
      return 'YAML';
    case 'toml':
      return 'TOML';
    case 'md':
    case 'mdx':
    case 'rst':
      return 'Markdown';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'Shell';
    case 'html':
      return 'HTML';
    case 'css':
    case 'scss':
      return 'Styles';
    case 'sql':
      return 'SQL';
    case 'go':
      return 'Go';
    case 'rs':
      return 'Rust';
    case 'java':
    case 'kt':
      return 'Java';
    case 'cs':
      return 'C#';
    case 'php':
      return 'PHP';
    case 'rb':
      return 'Ruby';
    case 'c':
    case 'cc':
    case 'cpp':
    case 'h':
    case 'hpp':
      return 'C/C++';
    case 'swift':
      return 'Swift';
    case 'dart':
      return 'Dart';
    default:
      return 'Text';
  }
}

export function detectCapabilityTier(language: string): CapabilityTier {
  if (language === 'TypeScript' || language === 'TSX' || language === 'JavaScript' || language === 'JSX') {
    return 'ast-backed';
  }
  if (
    language === 'Python' ||
    language === 'JSON' ||
    language === 'TOML' ||
    language === 'YAML' ||
    language === 'Dockerfile' ||
    language === 'Environment' ||
    language === 'Config' ||
    language === 'Runtime Pin' ||
    language === 'Shell' ||
    language === 'SQL'
  ) {
    return 'windowed-heuristic';
  }
  return 'unsupported';
}

export function detectAnalysisTier(language: string): AnalysisTier {
  if (
    language === 'TypeScript' ||
    language === 'TSX' ||
    language === 'JavaScript' ||
    language === 'JSX' ||
    language === 'Python' ||
    language === 'JSON' ||
    language === 'TOML' ||
    language === 'Environment' ||
    language === 'Config' ||
    language === 'Runtime Pin'
  ) {
    return 1;
  }
  if (
    language === 'SQL' ||
    language === 'Dockerfile' ||
    language === 'YAML' ||
    language === 'Shell' ||
    language === 'HTML'
  ) {
    return 2;
  }
  return 3;
}

export function detectSupportTier(tier: AnalysisTier): SupportTier {
  if (tier === 1) return 'deep-static';
  if (tier === 2) return 'heuristic-pack';
  return 'universal-fallback';
}

/**
 * Fingerprints pasted code snippets across common languages when the filename
 * is missing, generic (e.g., snippet.txt), or mismatched.
 */
export function fingerprintSnippetLanguage(code: string, fileName = ''): string {
  const sample = code.slice(0, 16_000);
  const lower = sample.toLowerCase();

  // Strong Dockerfile / YAML / JSON / SQL cues first
  if (/^\s*FROM\s+[a-z0-9._/:@-]+/im.test(sample) && /^\s*(?:RUN|CMD|COPY|ADD|ENV|EXPOSE|WORKDIR|USER|ENTRYPOINT)\s+/im.test(sample)) {
    return 'Dockerfile';
  }
  if (/^\s*\{[\s\S]*\}\s*$/.test(sample) && /"[^"]+"\s*:/.test(sample)) {
    try {
      JSON.parse(sample);
      return 'JSON';
    } catch {
      // Fall through if not valid JSON
    }
  }
  if (/^#!\/(?:usr\/bin\/env\s+|bin\/)(?:bash|sh|zsh)\b/m.test(sample)) {
    return 'Shell';
  }
  if (/^<\?php\b/im.test(sample) || /\$[a-z_]\w*\s*=\s*/i.test(sample) && /\becho\b|\bfunction\b/.test(lower)) {
    return 'PHP';
  }
  if (/\bpackage\s+main\b|\bfunc\s+\w+\s*\([^)]*\)\s*(?:\(|[a-zA-Z*[\]]+\s*\{)/.test(sample) && /\bfmt\.|\bhttp\.|\b:=/.test(sample)) {
    return 'Go';
  }
  if (/\bfn\s+\w+\s*\([^)]*\)\s*(?:->|\{)|\blet\s+mut\s+|\bimpl\s+\w+|\buse\s+std::|\bprintln!\s*\(/.test(sample)) {
    return 'Rust';
  }
  if (/\busing\s+System\b|\bnamespace\s+[A-Z][\w.]*|\bConsole\.WriteLine\b|\bpublic\s+async\s+Task\b/.test(sample)) {
    return 'C#';
  }
  if (/\bpublic\s+class\s+\w+|\bSystem\.out\.println\b|\bprivate\s+static\s+final\b|\bpackage\s+[a-z][\w.]*;/.test(sample)) {
    return 'Java';
  }
  if (/#include\s*<[^>]+>|\bstd::|\bint\s+main\s*\(|\bprintf\s*\(/.test(sample)) {
    return 'C/C++';
  }
  if (/^\s*(?:def\s+\w+|class\s+\w+|require\s+['"][^'"]+['"])/m.test(sample) && /\b(?:puts\s+|end\s*$|do\s*\|)/m.test(sample)) {
    return 'Ruby';
  }
  if (/^\s*(?:def\s+\w+|class\s+\w+|from\s+\w+\s+import\s+|import\s+(?:os|sys|json|re|requests|fastapi|flask)\b)/m.test(sample) && !/\b(?:function|const|let|var)\b/.test(sample)) {
    return 'Python';
  }
  if (/\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(sample) && !/\b(?:const|let|var|def|func)\b/.test(sample)) {
    return 'SQL';
  }
  if (/\b(?:import\s+.*from\s+['"]|export\s+(?:default|const|function|interface|type)\s+|const\s+\w+\s*=\s*|useEffect\s*\(|fetch\s*\()/.test(sample)) {
    const hasJsx = /<[A-Z][A-Za-z0-9]*[\s/>]|<\/[a-z]+>/.test(sample);
    const hasTs = /:\s*(?:string|number|boolean|any|unknown|void|Record<|Promise<)|\binterface\s+\w+|\btype\s+\w+\s*=/.test(sample);
    if (hasJsx && hasTs) return 'TSX';
    if (hasJsx) return 'JSX';
    if (hasTs) return 'TypeScript';
    return 'JavaScript';
  }
  if (/^\s*[a-zA-Z0-9_-]+:\s*(?:\S.*)?$/m.test(sample) && /\n\s{2,}[a-zA-Z0-9_-]+:/m.test(sample)) {
    return 'YAML';
  }
  if (/^\s*(?:export\s+[A-Z_]+=|set\s+-[a-z]+|curl\s+|echo\s+|npm\s+|pip\s+|docker\s+)/m.test(sample)) {
    return 'Shell';
  }

  const fromName = detectLanguage(fileName);
  return fromName === 'Text' ? 'Text' : fromName;
}

export function detectCommonWrapperDir(paths: string[]): string | null {
  const nonEmpty = paths.filter((p) => p && !p.startsWith('__MACOSX/'));
  if (nonEmpty.length === 0) return null;
  const segments = nonEmpty.map((p) => p.split('/'));
  if (segments.some((parts) => parts.length < 2)) return null;
  const first = segments[0][0];
  if (!first || first === '.' || first === '__MACOSX') return null;
  if (segments.every((parts) => parts[0] === first)) {
    return `${first}/`;
  }
  return null;
}

function classifySkip(cleanPath: string): { reason: SkipReason; detail: string } | null {
  const lower = cleanPath.toLowerCase();
  const base = cleanPath.split('/').pop() || cleanPath;
  const baseLower = base.toLowerCase();

  if (lower.startsWith('__macosx/') || lower.includes('/__macosx/')) {
    return { reason: 'ignored_dir', detail: 'macOS archive metadata (__MACOSX)' };
  }

  for (const dir of IGNORED_DIRS) {
    if (lower.startsWith(dir) || lower.includes(`/${dir}`)) {
      return { reason: 'ignored_dir', detail: `Vendor or build folder (${dir.replace('/', '')})` };
    }
  }

  if (IGNORED_FILES.has(base) || IGNORED_FILES.has(baseLower)) {
    return { reason: 'lockfile', detail: 'Lockfile or OS metadata file' };
  }

  if (/\.min\.(js|css)$/.test(baseLower) || baseLower.endsWith('.map')) {
    return { reason: 'minified', detail: 'Minified bundle or source map' };
  }

  if (isPreservedDotfile(base)) {
    return null;
  }

  const ext = baseLower.includes('.') ? baseLower.split('.').pop() || '' : '';
  if (BINARY_EXTENSIONS.has(ext)) {
    return { reason: 'binary', detail: `Binary asset (.${ext})` };
  }
  if (!ext || !TEXT_EXTENSIONS.has(ext)) {
    return {
      reason: 'unsupported_ext',
      detail: ext ? `Unsupported extension (.${ext})` : 'Extensionless non-manifest file',
    };
  }
  return null;
}

function toVirtualFile(
  path: string,
  rawContent: string,
  languageOverride?: string,
  allowFingerprint = false
): VirtualFile {
  const bomStripped = rawContent.charCodeAt(0) === 0xfeff;
  const withoutBom = bomStripped ? rawContent.slice(1) : rawContent;
  const crlfNormalized = /\r\n|\r/.test(withoutBom);
  const normalizedContent = withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  let language: string;
  let languageDetectedBy: VirtualFile['languageDetectedBy'] = 'filename';

  if (languageOverride && languageOverride !== 'auto') {
    language = languageOverride;
    languageDetectedBy = 'override';
  } else {
    const byName = detectLanguage(path);
    const baseLower = (path.split('/').pop() || path).toLowerCase();
    const isGenericName =
      byName === 'Text' ||
      baseLower === 'snippet.ts' ||
      baseLower === 'snippet.js' ||
      baseLower === 'snippet.txt' ||
      baseLower === 'paste.txt' ||
      baseLower === 'code.txt';
    if (allowFingerprint && isGenericName) {
      const guessed = fingerprintSnippetLanguage(normalizedContent, path);
      if (guessed !== 'Text') {
        language = guessed;
        languageDetectedBy = guessed === byName ? 'filename' : 'fingerprint';
      } else {
        language = byName;
      }
    } else {
      language = byName;
    }
  }

  const rawRole = classifyFileRole(path, normalizedContent);
  const role =
    allowFingerprint && rawRole === 'docs' && language !== 'Text' && language !== 'Markdown'
      ? 'app'
      : rawRole;
  const analysisTier = detectAnalysisTier(language);
  return {
    path,
    content: normalizedContent,
    size: normalizedContent.length,
    lines: normalizedContent.split('\n').length,
    language,
    role,
    capability: detectCapabilityTier(language),
    analysisTier,
    supportTier: detectSupportTier(analysisTier),
    fileHash: fnv1aHex(normalizedContent),
    bomStripped,
    crlfNormalized,
    languageDetectedBy,
  };
}

export interface IngestOptions {
  onProgress?: (label: string, processed: number, total: number) => void;
  signal?: AbortSignal;
  languageOverride?: string;
}

export async function ingestZip(
  file: File | Blob | ArrayBuffer,
  fileName = 'archive.zip',
  options: IngestOptions = {}
): Promise<IngestResult> {
  const startMs = Date.now();
  let buffer: ArrayBuffer;
  try {
    buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  } catch {
    throw new Error('Could not read the selected file from disk. Please re-select the .zip archive.');
  }

  if (buffer.byteLength === 0) {
    throw new Error('This .zip file is empty (0 bytes).');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypted/i.test(msg)) {
      throw new Error('This .zip archive is password-protected or encrypted. Unzip it locally first.');
    }
    throw new Error('Could not open this .zip file — it may be corrupt, truncated, or not a real ZIP archive.');
  }

  const allEntries = Object.values(zip.files).filter((entry) => !entry.dir);
  const compressedSize = Math.max(1, buffer.byteLength);

  const normalizedPaths = allEntries.map((entry) => normalizePosixPath(entry.name));
  const safeNormalizedPaths = allEntries
    .filter((entry) => !hasUnsafePath(entry.name))
    .map((entry) => normalizePosixPath(entry.name));
  const wrapperDir = detectCommonWrapperDir(safeNormalizedPaths);

  const files: VirtualFile[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: string[] = [];
  let truncated = false;
  let truncatedFiles = 0;
  let peakBytesProcessed = 0;
  let bomStrippedCount = 0;
  let crlfNormalizedCount = 0;
  let nonUtf8Warning = false;

  for (let i = 0; i < allEntries.length; i++) {
    if (options.signal?.aborted) {
      warnings.push('Scan canceled early.');
      truncated = true;
      break;
    }

    if (i > 0 && i % BATCH_YIELD_SIZE === 0) {
      options.onProgress?.('Reading archive entries...', i, allEntries.length);
      await yieldToMain();
    }

    const entry = allEntries[i];
    if (hasUnsafePath(entry.name)) {
      truncated = true;
      skipped.push({
        path: normalizePosixPath(entry.name).slice(0, 120) || 'unsafe-entry',
        reason: 'unsafe_path',
        detail: 'Blocked unsafe path (traversal, absolute path, or excessive depth)',
      });
      continue;
    }

    const normalized = normalizedPaths[i];
    const cleanPath =
      wrapperDir && normalized.startsWith(wrapperDir)
        ? normalized.slice(wrapperDir.length)
        : normalized;

    if (!cleanPath) continue;

    const skip = classifySkip(cleanPath);
    if (skip) {
      skipped.push({ path: cleanPath, ...skip });
      continue;
    }

    if (files.length >= MAX_TOTAL_FILES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'file_cap',
        detail: `Exceeded ${MAX_TOTAL_FILES}-file browser scan limit`,
      });
      continue;
    }

    if (peakBytesProcessed >= MAX_TOTAL_TEXT_BYTES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'memory_cap',
        detail: `Exceeded ${Math.round(MAX_TOTAL_TEXT_BYTES / 1_000_000)} MB total text budget`,
      });
      continue;
    }

    let content: string;
    try {
      content = await entry.async('string');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const isEncrypted = /encrypted|password/i.test(msg);
      truncated = true;
      skipped.push({
        path: cleanPath,
        reason: isEncrypted ? 'encrypted' : 'corrupt_entry',
        detail: isEncrypted ? 'Encrypted archive entry cannot be read' : 'Failed to extract entry text',
      });
      continue;
    }

    peakBytesProcessed += content.length;

    // Zip-bomb ratio guard
    if (peakBytesProcessed > 2_000_000 && peakBytesProcessed / compressedSize > MAX_ZIP_BOMB_RATIO) {
      truncated = true;
      truncatedFiles++;
      warnings.push('Stopped extracting early: archive compression ratio exceeded safety limit.');
      skipped.push({
        path: cleanPath,
        reason: 'memory_cap',
        detail: 'Stopped due to suspicious decompression ratio',
      });
      break;
    }

    if (content.length > MAX_FILE_SIZE_BYTES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'oversized',
        detail: `Larger than 450 KB (${Math.round(content.length / 1024)} KB)`,
      });
      continue;
    }

    if (content.includes('\u0000')) {
      skipped.push({ path: cleanPath, reason: 'binary', detail: 'Binary null bytes detected' });
      continue;
    }

    if (content.includes('\ufffd')) {
      nonUtf8Warning = true;
    }

    const vf = toVirtualFile(cleanPath, content, options.languageOverride);
    if (vf.bomStripped) bomStrippedCount++;
    if (vf.crlfNormalized) crlfNormalizedCount++;
    files.push(vf);
  }

  if (files.length === 0) {
    warnings.push('No readable source or config files were found in this archive.');
  }
  if (truncatedFiles > 0) {
    warnings.push(`Partial scan: ${truncatedFiles} file(s) hit browser safety limits (450 KB / 350 files / 8 MB).`);
  }
  if (nonUtf8Warning) {
    warnings.push('Some files contained non-UTF-8 characters; line numbers could shift slightly.');
  }

  return {
    projectName: fileName.replace(/\.zip$/i, '').slice(0, 80) || 'Uploaded Archive',
    sourceLabel: fileName,
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)),
    totalEntriesSeen: allEntries.length,
    truncated,
    truncatedFiles,
    peakBytesProcessed,
    strippedWrapperDir: wrapperDir,
    warnings,
    bomStrippedCount,
    crlfNormalizedCount,
    nonUtf8Warning,
    workerFallbackUsed: true,
    ingestDurationMs: Math.max(1, Date.now() - startMs),
  };
}

export async function ingestFileList(
  fileList: FileList,
  options: IngestOptions = {}
): Promise<IngestResult> {
  const startMs = Date.now();
  const arr = Array.from(fileList);
  const normalizedPaths = arr.map((f) =>
    normalizePosixPath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
  );
  const wrapperDir = detectCommonWrapperDir(normalizedPaths);

  const files: VirtualFile[] = [];
  const skipped: SkippedEntry[] = [];
  const warnings: string[] = [];
  let truncated = false;
  let truncatedFiles = 0;
  let peakBytesProcessed = 0;
  let bomStrippedCount = 0;
  let crlfNormalizedCount = 0;
  let nonUtf8Warning = false;

  for (let i = 0; i < arr.length; i++) {
    if (options.signal?.aborted) {
      warnings.push('Scan canceled early.');
      truncated = true;
      break;
    }

    if (i > 0 && i % BATCH_YIELD_SIZE === 0) {
      options.onProgress?.('Reading local folder...', i, arr.length);
      await yieldToMain();
    }

    const f = arr[i];
    const normalized = normalizedPaths[i];
    const cleanPath =
      wrapperDir && normalized.startsWith(wrapperDir)
        ? normalized.slice(wrapperDir.length)
        : normalized;

    if (!cleanPath) continue;

    const skip = classifySkip(cleanPath);
    if (skip) {
      skipped.push({ path: cleanPath, ...skip });
      continue;
    }

    if (f.size > MAX_FILE_SIZE_BYTES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'oversized',
        detail: `Larger than 450 KB (${Math.round(f.size / 1024)} KB)`,
      });
      continue;
    }

    if (files.length >= MAX_TOTAL_FILES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'file_cap',
        detail: `Exceeded ${MAX_TOTAL_FILES}-file browser scan limit`,
      });
      continue;
    }

    if (peakBytesProcessed >= MAX_TOTAL_TEXT_BYTES) {
      truncated = true;
      truncatedFiles++;
      skipped.push({
        path: cleanPath,
        reason: 'memory_cap',
        detail: `Exceeded ${Math.round(MAX_TOTAL_TEXT_BYTES / 1_000_000)} MB total text budget`,
      });
      continue;
    }

    let content: string;
    try {
      content = await f.text();
    } catch {
      truncated = true;
      skipped.push({
        path: cleanPath,
        reason: 'corrupt_entry',
        detail: 'Permission denied or unreadable file',
      });
      continue;
    }

    peakBytesProcessed += content.length;

    if (content.includes('\u0000')) {
      skipped.push({ path: cleanPath, reason: 'binary', detail: 'Binary null bytes detected' });
      continue;
    }
    if (content.includes('\ufffd')) {
      nonUtf8Warning = true;
    }

    const vf = toVirtualFile(cleanPath, content, options.languageOverride);
    if (vf.bomStripped) bomStrippedCount++;
    if (vf.crlfNormalized) crlfNormalizedCount++;
    files.push(vf);
  }

  if (files.length === 0) {
    warnings.push('No readable source or config files were found in this folder.');
  }
  if (truncatedFiles > 0) {
    warnings.push(`Partial scan: ${truncatedFiles} file(s) hit browser safety limits (450 KB / 350 files / 8 MB).`);
  }
  if (nonUtf8Warning) {
    warnings.push('Some files contained non-UTF-8 characters; line numbers could shift slightly.');
  }

  return {
    projectName: wrapperDir ? wrapperDir.replace(/\/$/, '') : 'Local Folder',
    sourceLabel: 'Local folder',
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)),
    totalEntriesSeen: arr.length,
    truncated,
    truncatedFiles,
    peakBytesProcessed,
    strippedWrapperDir: wrapperDir,
    warnings,
    bomStrippedCount,
    crlfNormalizedCount,
    nonUtf8Warning,
    workerFallbackUsed: true,
    ingestDurationMs: Math.max(1, Date.now() - startMs),
  };
}

export function ingestPaste(
  fileName: string,
  code: string,
  envText = '',
  languageOverride?: string
): IngestResult {
  const cleanName = normalizePosixPath(fileName.trim() || 'snippet.txt') || 'snippet.txt';
  const warnings: string[] = [];

  // Binary null-byte check for pasted blobs
  if (code.includes('\u0000')) {
    warnings.push('Pasted content contains binary null bytes and cannot be scanned safely as source code.');
    return {
      projectName: cleanName,
      sourceLabel: 'Pasted snippet',
      files: [],
      skipped: [{ path: cleanName, reason: 'binary', detail: 'Binary null bytes detected in pasted text' }],
      totalEntriesSeen: 1,
      truncated: true,
      truncatedFiles: 1,
      peakBytesProcessed: code.length,
      strippedWrapperDir: null,
      warnings,
      bomStrippedCount: 0,
      crlfNormalizedCount: 0,
      nonUtf8Warning: false,
      workerFallbackUsed: false,
      ingestDurationMs: 1,
    };
  }

  const truncated = code.length > MAX_FILE_SIZE_BYTES;
  const safeCode = truncated ? code.slice(0, MAX_FILE_SIZE_BYTES) : code;
  if (truncated) {
    warnings.push(`Pasted code exceeded 450 KB and was trimmed to the first ${Math.round(MAX_FILE_SIZE_BYTES / 1024)} KB.`);
  }

  const rawLines = safeCode.split(/\r\n|\r|\n/);
  const maxLineLen = rawLines.reduce((m, l) => Math.max(m, l.length), 0);
  if (maxLineLen > 10_000) {
    warnings.push('Pasted snippet looks minified (line exceeds 10,000 characters). Line-based results may be partial.');
  }

  const vf = toVirtualFile(cleanName, safeCode, languageOverride, true);
  const files: VirtualFile[] = [vf];
  let bomStrippedCount = vf.bomStripped ? 1 : 0;
  let crlfNormalizedCount = vf.crlfNormalized ? 1 : 0;
  const nonUtf8Warning = safeCode.includes('\ufffd');
  if (nonUtf8Warning) {
    warnings.push('Pasted text contained replacement characters; line numbers may shift slightly.');
  }

  if (envText.trim()) {
    const envFile = toVirtualFile('.env.example', envText);
    if (envFile.bomStripped) bomStrippedCount++;
    if (envFile.crlfNormalized) crlfNormalizedCount++;
    files.push(envFile);
  }

  return {
    projectName: cleanName,
    sourceLabel: 'Pasted snippet',
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    skipped: [],
    totalEntriesSeen: files.length,
    truncated,
    truncatedFiles: truncated ? 1 : 0,
    peakBytesProcessed: safeCode.length + envText.length,
    strippedWrapperDir: null,
    warnings,
    bomStrippedCount,
    crlfNormalizedCount,
    nonUtf8Warning,
    workerFallbackUsed: false,
    ingestDurationMs: 1,
  };
}

export function ingestRawMap(
  projectName: string,
  sourceLabel: string,
  rawFiles: Record<string, string>,
  skipped: SkippedEntry[] = []
): IngestResult {
  const files = Object.entries(rawFiles)
    .map(([path, content]) => toVirtualFile(normalizePosixPath(path), content))
    .sort((a, b) => a.path.localeCompare(b.path));

  const peakBytesProcessed = files.reduce((sum, f) => sum + f.size, 0);
  const bomStrippedCount = files.filter((f) => f.bomStripped).length;
  const crlfNormalizedCount = files.filter((f) => f.crlfNormalized).length;

  return {
    projectName,
    sourceLabel,
    files,
    skipped: [...skipped].sort((a, b) => a.path.localeCompare(b.path)),
    totalEntriesSeen: files.length + skipped.length,
    truncated: false,
    truncatedFiles: 0,
    peakBytesProcessed,
    strippedWrapperDir: null,
    warnings: [],
    bomStrippedCount,
    crlfNormalizedCount,
    nonUtf8Warning: false,
    workerFallbackUsed: false,
    ingestDurationMs: 1,
  };
}

export function buildCoverage(
  result: IngestResult,
  scanDurationMs: number,
  suppressionsApplied = 0
): ScanCoverage {
  const skippedByReason: Record<SkipReason, number> = {
    ignored_dir: 0,
    lockfile: 0,
    minified: 0,
    binary: 0,
    oversized: 0,
    file_cap: 0,
    memory_cap: 0,
    unsafe_path: 0,
    encrypted: 0,
    corrupt_entry: 0,
    unsupported_ext: 0,
  };
  for (const s of result.skipped) {
    skippedByReason[s.reason] += 1;
  }

  const excludedByRole: Partial<Record<FileRole, number>> = {};
  const capabilityTiers: Record<CapabilityTier, number> = {
    'ast-backed': 0,
    'windowed-heuristic': 0,
    unsupported: 0,
  };
  const analysisTiers: Record<AnalysisTier, number> = { 1: 0, 2: 0, 3: 0 };

  const languages = new Set<string>();
  const manifests = new Set<string>();
  let totalLinesScanned = 0;

  for (const f of result.files) {
    totalLinesScanned += f.lines;
    capabilityTiers[f.capability] += 1;
    analysisTiers[f.analysisTier] += 1;

    if (f.role === 'test' || f.role === 'fixture' || f.role === 'docs') {
      excludedByRole[f.role] = (excludedByRole[f.role] ?? 0) + 1;
    }

    const base = (f.path.split('/').pop() || f.path).toLowerCase();
    const depth = f.path.split('/').length;
    if (depth <= 2 && (MANIFEST_NAMES.has(base) || base.startsWith('.env.') || base.startsWith('dockerfile.'))) {
      manifests.add(f.path);
    }
    if (
      f.language !== 'Text' &&
      f.language !== 'Markdown' &&
      f.language !== 'Config' &&
      f.language !== 'Environment' &&
      f.language !== 'Runtime Pin'
    ) {
      languages.add(f.language);
    }
  }

  const hasManifest = Array.from(manifests).some((m) => {
    const b = (m.split('/').pop() || m).toLowerCase();
    return b === 'package.json' || b === 'requirements.txt' || b === 'pyproject.toml' || b === 'go.mod' || b === 'cargo.toml';
  });

  const nonPrimaryCount = result.files.filter(
    (f) => f.analysisTier === 3 && f.role !== 'docs' && f.role !== 'config'
  ).length;
  const primaryCodeCount = result.files.filter(
    (f) => (f.analysisTier === 1 || f.analysisTier === 2) && f.role !== 'docs' && f.role !== 'config'
  ).length;

  let unsupportedStackNotice: string | null = null;
  if (result.files.length > 0 && nonPrimaryCount > primaryCodeCount) {
    unsupportedStackNotice =
      'Mostly non-JS/Python files detected. GhostClock only runs basic fallback checks on Go/Rust/Java/C#/C++/PHP/Ruby — 0 issues does not mean your app is bug-free.';
  } else if (
    result.sourceLabel !== 'Pasted snippet' &&
    result.files.length > 0 &&
    !hasManifest
  ) {
    unsupportedStackNotice =
      'No package.json, requirements.txt, or pyproject.toml found. Dependency checks could not run, so a low issue count does not confirm a clean setup.';
  }

  const warnings = [...result.warnings];
  const hasUnsupported =
    skippedByReason.unsupported_ext > 0 ||
    skippedByReason.corrupt_entry > 0 ||
    skippedByReason.encrypted > 0 ||
    skippedByReason.unsafe_path > 0 ||
    capabilityTiers.unsupported > 0;
  const partialScan =
    result.truncated || result.truncatedFiles > 0 || hasUnsupported || result.files.length === 0;

  if (result.truncatedFiles > 0 && !warnings.some((w) => w.includes('Partial scan'))) {
    warnings.push(`Partial scan: ${result.truncatedFiles} oversized/capped file(s) were skipped.`);
  }
  if (skippedByReason.unsupported_ext > 0) {
    warnings.push(
      `${skippedByReason.unsupported_ext} file(s) with unsupported extensions were skipped — see Files Checked.`
    );
  }
  if (skippedByReason.unsafe_path > 0) {
    warnings.push(`${skippedByReason.unsafe_path} unsafe path(s) (e.g. ../) were blocked for safety.`);
  }

  // Honest Scan Health score (measures scan completeness, NOT security proof!)
  let healthScore = 100;
  if (partialScan) healthScore -= 25;
  if (unsupportedStackNotice) healthScore -= 20;
  if (result.files.length === 0) healthScore = 0;
  if (suppressionsApplied > 3) healthScore -= 10;
  healthScore = Math.max(0, Math.min(100, healthScore));

  const supportTier: SupportTier =
    result.files.length === 0
      ? 'universal-fallback'
      : nonPrimaryCount > primaryCodeCount
        ? 'universal-fallback'
        : analysisTiers[1] > 0
          ? 'deep-static'
          : analysisTiers[2] > 0
            ? 'heuristic-pack'
            : 'universal-fallback';

  return {
    archiveName: result.sourceLabel,
    scannedAt: new Date().toISOString(),
    totalEntriesSeen: result.totalEntriesSeen,
    filesScanned: result.files.length,
    totalLinesScanned,
    skippedCount: result.skipped.length,
    skippedByReason,
    excludedByRole,
    capabilityTiers,
    analysisTiers,
    supportTier,
    manifestsDetected: Array.from(manifests).sort(),
    languagesDetected: Array.from(languages).sort(),
    warnings,
    truncated: result.truncated,
    truncatedFiles: result.truncatedFiles,
    partialScan,
    hasManifest,
    unsupportedStackNotice,
    bomStrippedCount: result.bomStrippedCount,
    crlfNormalizedCount: result.crlfNormalizedCount,
    nonUtf8Warning: result.nonUtf8Warning,
    suppressionsApplied,
    scanMode: partialScan ? 'partial' : 'full',
    healthScore,
    peakBytesProcessed: result.peakBytesProcessed,
    workerFallbackUsed: result.workerFallbackUsed,
    scanDurationMs: Math.max(1, scanDurationMs),
    strippedWrapperDir: result.strippedWrapperDir,
    skippedEntries: result.skipped,
  };
}
