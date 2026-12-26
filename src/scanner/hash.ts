/**
 * Deterministic 32-bit FNV-1a hash encoded as zero-padded 8-char hex.
 * Runs synchronously in both browser and Node.js without WebCrypto async overhead.
 */
export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function normalizeSnippet(snippet: string): string {
  return snippet.replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function makeFindingId(
  engine: string,
  ruleId: string,
  normalizedPath: string,
  line: number,
  snippet: string
): string {
  const key = `${engine}|${ruleId}|${normalizedPath}|${line}|${normalizeSnippet(snippet)}`;
  return `${engine === 'envghost' ? 'eg' : 'tb'}-${fnv1aHex(key)}`;
}

export function makeProjectFingerprint(
  projectName: string,
  files: { path: string; size: number }[]
): string {
  const signature = [
    projectName.toLowerCase().trim(),
    ...files
      .map((f) => `${f.path}:${f.size}`)
      .sort((a, b) => a.localeCompare(b)),
  ].join('|');
  return `gc-${fnv1aHex(signature)}`;
}
