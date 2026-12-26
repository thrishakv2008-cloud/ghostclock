import type { FileRole } from '../types/scanner';

export interface LexedFile {
  rawLines: string[];
  /** Comments replaced with spaces; string contents preserved (line numbers intact). */
  stringMaskedLines: string[];
  /** Both comments and string literal bodies replaced with spaces (line numbers intact). */
  codeLines: string[];
}

function isJsFamily(language: string): boolean {
  return language === 'TypeScript' || language === 'TSX' || language === 'JavaScript' || language === 'JSX';
}

function isCStyleFamily(language: string): boolean {
  return (
    language === 'Go' ||
    language === 'Rust' ||
    language === 'Java' ||
    language === 'C/C++' ||
    language === 'C#' ||
    language === 'PHP' ||
    language === 'Swift' ||
    language === 'Dart'
  );
}

/**
 * Lightweight state-machine lexer preserving exact 1-based line numbers.
 * - `stringMaskedLines`: strips comments only (keeps string literals for path/secret/env checks)
 * - `codeLines`: strips comments AND string literal interiors (for structural syntax checks)
 */
export function lexSource(content: string, language: string): LexedFile {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');

  if (language === 'Python' || language === 'Ruby') {
    return lexPython(normalized, rawLines);
  }
  if (isJsFamily(language) || isCStyleFamily(language)) {
    return lexJs(normalized, rawLines);
  }
  if (language === 'SQL') {
    return lexSql(normalized, rawLines);
  }
  if (language === 'YAML' || language === 'Shell' || language === 'Dockerfile' || language === 'Environment' || language === 'TOML') {
    const stripped = rawLines.map((line) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('#')) return ' '.repeat(line.length);
      const hashIdx = findUnquotedHash(line);
      return hashIdx >= 0 ? line.slice(0, hashIdx) : line;
    });
    return { rawLines, stringMaskedLines: stripped, codeLines: stripped };
  }
  return { rawLines, stringMaskedLines: rawLines, codeLines: rawLines };
}

function lexSql(source: string, rawLines: string[]): LexedFile {
  const n = source.length;
  const noComments: string[] = new Array(n);
  const codeOnly: string[] = new Array(n);

  let i = 0;
  let state: 'code' | 'line_comment' | 'block_comment' | 'single' | 'double' = 'code';

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (state === 'code') {
      if (ch === '-' && next === '-') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'line_comment';
        continue;
      }
      if (ch === '/' && next === '*') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'block_comment';
        continue;
      }
      if (ch === "'") {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'single';
        continue;
      }
      if (ch === '"') {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'double';
        continue;
      }
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      continue;
    }

    if (state === 'line_comment') {
      if (ch === '\n') {
        noComments[i] = '\n';
        codeOnly[i] = '\n';
        state = 'code';
      } else {
        noComments[i] = ' ';
        codeOnly[i] = ' ';
      }
      i++;
      continue;
    }

    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'code';
        continue;
      }
      noComments[i] = ch === '\n' ? '\n' : ' ';
      codeOnly[i] = ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }

    const delim = state === 'single' ? "'" : '"';
    if (ch === delim && next === delim) {
      noComments[i] = ch;
      noComments[i + 1] = next;
      codeOnly[i] = ' ';
      codeOnly[i + 1] = ' ';
      i += 2;
      continue;
    }
    if (ch === delim) {
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      state = 'code';
      continue;
    }
    noComments[i] = ch;
    codeOnly[i] = ch === '\n' ? '\n' : ' ';
    i++;
  }

  return {
    rawLines,
    stringMaskedLines: noComments.join('').split('\n'),
    codeLines: codeOnly.join('').split('\n'),
  };
}

function findUnquotedHash(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return i;
    }
  }
  return -1;
}

function lexJs(source: string, rawLines: string[]): LexedFile {
  const n = source.length;
  const noComments: string[] = new Array(n);
  const codeOnly: string[] = new Array(n);

  let i = 0;
  let state: 'code' | 'line_comment' | 'block_comment' | 'single' | 'double' | 'template' = 'code';

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (state === 'code') {
      if (ch === '/' && next === '/') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'line_comment';
        continue;
      }
      if (ch === '/' && next === '*') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'block_comment';
        continue;
      }
      if (ch === "'") {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'single';
        continue;
      }
      if (ch === '"') {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'double';
        continue;
      }
      if (ch === '`') {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'template';
        continue;
      }
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      continue;
    }

    if (state === 'line_comment') {
      if (ch === '\n') {
        noComments[i] = '\n';
        codeOnly[i] = '\n';
        state = 'code';
      } else {
        noComments[i] = ' ';
        codeOnly[i] = ' ';
      }
      i++;
      continue;
    }

    if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        noComments[i] = ' ';
        noComments[i + 1] = ' ';
        codeOnly[i] = ' ';
        codeOnly[i + 1] = ' ';
        i += 2;
        state = 'code';
        continue;
      }
      noComments[i] = ch === '\n' ? '\n' : ' ';
      codeOnly[i] = ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }

    // String states: single, double, template
    const delim = state === 'single' ? "'" : state === 'double' ? '"' : '`';
    if (ch === '\\' && i + 1 < n) {
      noComments[i] = ch;
      noComments[i + 1] = next;
      codeOnly[i] = next === '\n' ? '\n' : ' ';
      codeOnly[i + 1] = next === '\n' ? '\n' : ' ';
      i += 2;
      continue;
    }
    if (ch === delim) {
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      state = 'code';
      continue;
    }
    if (ch === '\n' && state !== 'template') {
      noComments[i] = '\n';
      codeOnly[i] = '\n';
      state = 'code';
      i++;
      continue;
    }
    noComments[i] = ch;
    codeOnly[i] = ch === '\n' ? '\n' : ' ';
    i++;
  }

  return {
    rawLines,
    stringMaskedLines: noComments.join('').split('\n'),
    codeLines: codeOnly.join('').split('\n'),
  };
}

function lexPython(source: string, rawLines: string[]): LexedFile {
  const n = source.length;
  const noComments: string[] = new Array(n);
  const codeOnly: string[] = new Array(n);

  let i = 0;
  let state: 'code' | 'comment' | 'single' | 'double' | 'triple_single' | 'triple_double' = 'code';

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';
    const next2 = i + 2 < n ? source[i + 2] : '';

    if (state === 'code') {
      if (ch === '#') {
        noComments[i] = ' ';
        codeOnly[i] = ' ';
        i++;
        state = 'comment';
        continue;
      }
      if (ch === "'" && next === "'" && next2 === "'") {
        noComments[i] = noComments[i + 1] = noComments[i + 2] = "'";
        codeOnly[i] = codeOnly[i + 1] = codeOnly[i + 2] = ' ';
        i += 3;
        state = 'triple_single';
        continue;
      }
      if (ch === '"' && next === '"' && next2 === '"') {
        noComments[i] = noComments[i + 1] = noComments[i + 2] = '"';
        codeOnly[i] = codeOnly[i + 1] = codeOnly[i + 2] = ' ';
        i += 3;
        state = 'triple_double';
        continue;
      }
      if (ch === "'") {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'single';
        continue;
      }
      if (ch === '"') {
        noComments[i] = ch;
        codeOnly[i] = ch;
        i++;
        state = 'double';
        continue;
      }
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      continue;
    }

    if (state === 'comment') {
      if (ch === '\n') {
        noComments[i] = '\n';
        codeOnly[i] = '\n';
        state = 'code';
      } else {
        noComments[i] = ' ';
        codeOnly[i] = ' ';
      }
      i++;
      continue;
    }

    if (state === 'triple_single' || state === 'triple_double') {
      const q = state === 'triple_single' ? "'" : '"';
      if (ch === '\\' && i + 1 < n) {
        noComments[i] = ch;
        noComments[i + 1] = next;
        codeOnly[i] = ' ';
        codeOnly[i + 1] = next === '\n' ? '\n' : ' ';
        i += 2;
        continue;
      }
      if (ch === q && next === q && next2 === q) {
        noComments[i] = noComments[i + 1] = noComments[i + 2] = q;
        codeOnly[i] = codeOnly[i + 1] = codeOnly[i + 2] = ' ';
        i += 3;
        state = 'code';
        continue;
      }
      noComments[i] = ch;
      codeOnly[i] = ch === '\n' ? '\n' : ' ';
      i++;
      continue;
    }

    const q = state === 'single' ? "'" : '"';
    if (ch === '\\' && i + 1 < n) {
      noComments[i] = ch;
      noComments[i + 1] = next;
      codeOnly[i] = ' ';
      codeOnly[i + 1] = next === '\n' ? '\n' : ' ';
      i += 2;
      continue;
    }
    if (ch === q) {
      noComments[i] = ch;
      codeOnly[i] = ch;
      i++;
      state = 'code';
      continue;
    }
    if (ch === '\n') {
      noComments[i] = '\n';
      codeOnly[i] = '\n';
      state = 'code';
      i++;
      continue;
    }
    noComments[i] = ch;
    codeOnly[i] = ' ';
    i++;
  }

  return {
    rawLines,
    stringMaskedLines: noComments.join('').split('\n'),
    codeLines: codeOnly.join('').split('\n'),
  };
}

export function classifyFileRole(path: string, content: string): FileRole {
  const lower = path.toLowerCase();
  const base = lower.split('/').pop() || lower;

  // Test & fixture files
  if (/(^|\/)(__tests__|tests?|spec|e2e|cypress|playwright)\//.test(lower) || /\.(test|spec|stories)\.[jt]sx?$/.test(lower) || /(^|\/)test_[^/]+\.py$/.test(lower) || /_test\.py$/.test(lower)) {
    return 'test';
  }
  if (/(^|\/)(mocks?|fixtures?|__mocks__|seeds?|samples?)\//.test(lower)) {
    return 'fixture';
  }

  // Docs
  if (/\.(md|mdx|txt|rst)$/.test(lower) && base !== 'requirements.txt') {
    return 'docs';
  }

  // Config files
  if (
    base === 'package.json' ||
    base === 'tsconfig.json' ||
    base === 'requirements.txt' ||
    base === 'pyproject.toml' ||
    base === 'dockerfile' ||
    base.startsWith('dockerfile.') ||
    base === '.gitignore' ||
    base === '.nvmrc' ||
    base === '.node-version' ||
    base === '.python-version' ||
    base.startsWith('.env') ||
    /(^|\/)(vite|webpack|vitest|jest|playwright|eslint|prettier|tailwind|postcss|rollup|next|drizzle)\.config\./.test(lower) ||
    /\.(yml|yaml|toml|ini|cfg)$/.test(lower)
  ) {
    return 'config';
  }

  // Server files
  if (
    /(^|\/)(server|api|backend|routes?|controllers?|handlers?|workers?|middleware)\//.test(lower) ||
    /^(server|app|main|index)\.(ts|js|mjs|cjs|py)$/.test(base) ||
    /express\(|FastAPI\(|Flask\(|http\.createServer|app\.(get|post|put|delete)\(|@app\.(get|post|put|delete)\(/.test(content)
  ) {
    // Distinguish React entry index.tsx / main.tsx from backend server files
    if (/\.tsx$|\.jsx$/.test(base) || /createRoot\(|ReactDOM/.test(content)) {
      return 'client';
    }
    return 'server';
  }

  // Client files
  if (/\.(tsx|jsx|css|scss|html)$/.test(base) || /from\s+['"]react['"]|import\s+React/.test(content)) {
    return 'client';
  }

  return 'app';
}

export function getBoundedWindow(lines: string[], idx: number, before = 4, after = 10): string {
  const start = Math.max(0, idx - before);
  const end = Math.min(lines.length, idx + after + 1);
  return lines.slice(start, end).join('\n');
}

/**
 * Returns true if line `idx` is inside a surrounding `try { ... }` block
 * within a bounded lookback window of `maxLookback` lines.
 */
export function isInsideTryBlock(codeLines: string[], idx: number, maxLookback = 12): boolean {
  const start = Math.max(0, idx - maxLookback);
  let braceDepth = 0;

  for (let i = idx; i >= start; i--) {
    const line = codeLines[i];
    // Scan backward on the line
    for (let j = line.length - 1; j >= 0; j--) {
      const ch = line[j];
      if (ch === '}') {
        braceDepth++;
      } else if (ch === '{') {
        if (braceDepth > 0) {
          braceDepth--;
        } else {
          // Opening brace encloses idx; inspect prefix + previous line for `try`
          const prefix = line.slice(0, j);
          const prevLine = i > 0 ? codeLines[i - 1] : '';
          if (/\btry\s*$/.test(prefix) || /\btry\s*$/.test(prevLine)) {
            return true;
          }
          // Check inline same-line catch
          if (/\bcatch\b/.test(line.slice(j))) {
            return false;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Extracts a balanced call expression / hook window starting at `idx`, stopping before
 * the next top-level statement or sibling `useEffect(`.
 */
export function extractBalancedCallWindow(codeLines: string[], startIdx: number, maxLines = 20): string {
  let parenDepth = 0;
  let started = false;
  const collected: string[] = [];

  for (let i = startIdx; i < Math.min(codeLines.length, startIdx + maxLines); i++) {
    const line = codeLines[i];
    collected.push(line);

    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === '(') {
        parenDepth++;
        started = true;
      } else if (ch === ')') {
        parenDepth--;
        if (started && parenDepth <= 0) {
          return collected.join('\n');
        }
      }
    }
  }
  return collected.join('\n');
}
