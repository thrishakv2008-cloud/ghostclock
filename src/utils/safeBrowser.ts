/**
 * Browser-safe utilities for GhostClock:
 * - Storage wrapper handling QuotaExceededError, SecurityError, sandboxed iframes
 * - Clipboard wrapper with textarea fallback and explicit result status
 * - Blob download wrapper with filename sanitization and honest feedback
 * - Pre-export heuristic secret scanner (explicitly NOT a DLP guarantee)
 */

const memoryStore = new Map<string, string>();
let storageAvailableCache: boolean | null = null;

export function isLocalStorageAvailable(): boolean {
  if (storageAvailableCache !== null) return storageAvailableCache;
  try {
    const key = '__gc_probe__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    storageAvailableCache = true;
  } catch {
    storageAvailableCache = false;
  }
  return storageAvailableCache;
}

export function safeStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Blocked by browser privacy/iframe rules
  }
  return memoryStore.get(key) ?? null;
}

export function safeStorageSet(key: string, value: string): boolean {
  memoryStore.set(key, value);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return true;
    }
  } catch {
    // QuotaExceededError or SecurityError
  }
  return false;
}

export function safeStorageRemove(key: string): void {
  memoryStore.delete(key);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

export function safeStorageClearPrefix(prefix: string): number {
  let cleared = 0;
  for (const key of Array.from(memoryStore.keys())) {
    if (key.startsWith(prefix)) {
      memoryStore.delete(key);
      cleared++;
    }
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) toRemove.push(k);
      }
      for (const k of toRemove) {
        window.localStorage.removeItem(k);
        cleared++;
      }
    }
  } catch {
    // Ignore
  }
  return cleared;
}

export type CopyResult = { ok: boolean; method: 'clipboard' | 'fallback' | 'failed'; message: string };

export async function safeCopyText(text: string): Promise<CopyResult> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, method: 'clipboard', message: 'Copied' };
    } catch {
      // Fall through to legacy textarea copy
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(ta);
      if (copied) {
        return { ok: true, method: 'fallback', message: 'Copied' };
      }
    } catch {
      // Fall through to explicit failure message
    }
  }

  return {
    ok: false,
    method: 'failed',
    message: 'Copy blocked — select text and press Ctrl/Cmd+C',
  };
}

/**
 * Sanitizes export filenames across Windows, macOS, and Linux while preserving
 * intentional leading-dot filenames like `.env.example`.
 */
export function sanitizeExportFilename(raw: string): string {
  const trimmed = raw.trim().replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_');
  if (!trimmed) return 'ghostclock-export.txt';
  if (trimmed === '.env.example') return '.env.example';
  return trimmed.replace(/\.{2,}/g, '.').replace(/\s+/g, '-').slice(0, 120);
}

export type DownloadResult = { ok: boolean; message: string };

export function safeDownloadBlob(filename: string, blob: Blob): DownloadResult {
  const safeName = sanitizeExportFilename(filename);
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {
      ok: false,
      message: 'Downloads are not available in this browser context — use Copy instead.',
    };
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup failure
      }
    }, 1500);
    return {
      ok: true,
      message: 'Download started — if nothing saves, use Copy.',
    };
  } catch {
    return {
      ok: false,
      message: 'Download was blocked by your browser or extension — use Copy instead.',
    };
  }
}

export function safeDownloadText(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8'
): DownloadResult {
  try {
    const blob = new Blob([content], { type: mime });
    return safeDownloadBlob(filename, blob);
  } catch {
    return {
      ok: false,
      message: 'Could not prepare file for download — use Copy instead.',
    };
  }
}

export interface SecretWarning {
  kind: string;
  count: number;
}

const EXPORT_SECRET_PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: 'OpenAI / sk- style token', re: /\bsk-(?:live_|test_)?[a-zA-Z0-9_-]{18,}\b/g },
  { kind: 'Google API key (AIza...)', re: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
  { kind: 'GitHub token (ghp_/gho_/...)', re: /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'AWS access key (AKIA...)', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'Private key header', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { kind: 'JWT token', re: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{10,}\b/g },
];

/**
 * Best-effort client-side warning before sharing exported text.
 * Explicitly NOT a comprehensive DLP guarantee.
 */
export function scanTextForSecrets(text: string): SecretWarning[] {
  const hits: SecretWarning[] = [];
  for (const pat of EXPORT_SECRET_PATTERNS) {
    const matches = text.match(pat.re);
    if (matches && matches.length > 0) {
      // Ignore already masked values containing bullets
      const real = matches.filter((m) => !m.includes('•') && !/example|placeholder|YOUR_/i.test(m));
      if (real.length > 0) {
        hits.push({ kind: pat.kind, count: real.length });
      }
    }
  }
  return hits;
}

export function clampFiniteNonNegative(val: number, fallback = 0, max = 1_000_000_000): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || Number.isNaN(val)) return fallback;
  return Math.min(max, Math.max(0, val));
}

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  return /ChunkLoadError|Loading chunk \d+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    msg
  );
}
