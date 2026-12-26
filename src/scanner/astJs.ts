import { lexSource, type LexedFile } from './lexer';

export interface ParsedImport {
  specifier: string;
  line: number;
  isTypeOnly: boolean;
  isDynamic: boolean;
  rawLine: string;
}

export interface ParsedEnvAccess {
  name: string;
  line: number;
  rawLine: string;
  isDynamic: boolean;
}

export interface ParsedCallSite {
  callee: string;
  line: number;
  rawLine: string;
  argsText: string;
  endLine: number;
}

export interface ParsedUseEffect {
  line: number;
  rawLine: string;
  callbackBody: string;
  hasDependencyArg: boolean;
  hasCleanupReturn: boolean;
  hasSetterOrFetch: boolean;
}

export interface ParsedDynamicConstruct {
  kind: 'eval' | 'new_function' | 'dynamic_import' | 'computed_env';
  line: number;
  rawLine: string;
}

export interface JsAnalysis {
  lexed: LexedFile;
  imports: ParsedImport[];
  envAccesses: ParsedEnvAccess[];
  fetchCalls: ParsedCallSite[];
  jsonParseCalls: { line: number; rawLine: string; guardedByTry: boolean }[];
  useEffects: ParsedUseEffect[];
  llmCalls: ParsedCallSite[];
  dynamicConstructs: ParsedDynamicConstruct[];
}

/**
 * Extracts balanced call argument text starting at the `(` index in a joined string.
 */
function sliceBalancedParens(source: string, openParenIdx: number): { text: string; endIdx: number } {
  let depth = 0;
  for (let i = openParenIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return { text: source.slice(openParenIdx + 1, i), endIdx: i };
      }
    }
  }
  return { text: source.slice(openParenIdx + 1, Math.min(source.length, openParenIdx + 800)), endIdx: Math.min(source.length, openParenIdx + 800) };
}

/**
 * Splits top-level comma-separated arguments respecting (), {}, and [].
 */
function splitTopLevelArgs(argsText: string): string[] {
  const args: string[] = [];
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let start = 0;

  for (let i = 0; i < argsText.length; i++) {
    const ch = argsText[i];
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '{') brace++;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      args.push(argsText.slice(start, i));
      start = i + 1;
    }
  }
  const tail = argsText.slice(start);
  if (tail.trim()) args.push(tail);
  return args;
}

function offsetToLine(source: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

/**
 * Lexical nesting check verifying whether `offset` sits inside an active `try { ... }` block.
 */
function isOffsetInsideTry(codeOnly: string, offset: number): boolean {
  const stack: { isTry: boolean }[] = [];
  let i = 0;

  while (i < offset) {
    const ch = codeOnly[i];
    if (ch === '{') {
      const lookback = codeOnly.slice(Math.max(0, i - 16), i);
      stack.push({ isTry: /\btry\s*$/.test(lookback) });
    } else if (ch === '}') {
      stack.pop();
    }
    i++;
  }
  return stack.some((frame) => frame.isTry);
}

/**
 * Lightweight browser-safe JS/TS structural parser/analyzer (0 KB external compiler bloat).
 * Operates over comment/string-stripped views while preserving exact 1-based line numbers.
 */
export function analyzeJsSource(content: string, language: string): JsAnalysis {
  const lexed = lexSource(content, language);
  const noComments = lexed.stringMaskedLines.join('\n');
  const codeOnly = lexed.codeLines.join('\n');

  const imports: ParsedImport[] = [];
  const envAccesses: ParsedEnvAccess[] = [];
  const fetchCalls: ParsedCallSite[] = [];
  const jsonParseCalls: { line: number; rawLine: string; guardedByTry: boolean }[] = [];
  const useEffects: ParsedUseEffect[] = [];
  const llmCalls: ParsedCallSite[] = [];
  const dynamicConstructs: ParsedDynamicConstruct[] = [];

  // 1. Static imports & requires (comments stripped, strings preserved)
  const staticImportRe = /(^|[\n;])\s*(import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?|require\(\s*)['"]([^'"]+)['"]/g;
  let im: RegExpExecArray | null;
  while ((im = staticImportRe.exec(noComments)) !== null) {
    const matchStart = im.index + im[1].length;
    const line = offsetToLine(noComments, matchStart);
    const isTypeOnly = /^import\s+type\b/.test(im[2].trim());
    imports.push({
      specifier: im[3],
      line,
      isTypeOnly,
      isDynamic: false,
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
    });
  }

  // Dynamic import(expr)
  const dynImportRe = /\bimport\s*\(([^)]+)\)/g;
  let dm: RegExpExecArray | null;
  while ((dm = dynImportRe.exec(noComments)) !== null) {
    const line = offsetToLine(noComments, dm.index);
    const arg = dm[1].trim();
    const isLiteral = /^['"][^'"]+['"]$/.test(arg);
    if (isLiteral) {
      imports.push({
        specifier: arg.slice(1, -1),
        line,
        isTypeOnly: false,
        isDynamic: true,
        rawLine: (lexed.rawLines[line - 1] || '').trim(),
      });
    } else {
      dynamicConstructs.push({
        kind: 'dynamic_import',
        line,
        rawLine: (lexed.rawLines[line - 1] || '').trim(),
      });
    }
  }

  // 2. Environment accesses
  const envStaticRe = /\b(?:process\.env|import\.meta\.env)\.([A-Z_][A-Z0-9_]*)/g;
  let em: RegExpExecArray | null;
  while ((em = envStaticRe.exec(noComments)) !== null) {
    const line = offsetToLine(noComments, em.index);
    envAccesses.push({
      name: em[1],
      line,
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
      isDynamic: false,
    });
  }

  const envBracketRe = /\b(?:process\.env|import\.meta\.env)\[\s*([^\]]+)\s*\]/g;
  while ((em = envBracketRe.exec(noComments)) !== null) {
    const line = offsetToLine(noComments, em.index);
    const inner = em[1].trim();
    const lit = inner.match(/^['"]([A-Z_][A-Z0-9_]*)['"]$/);
    if (lit) {
      envAccesses.push({
        name: lit[1],
        line,
        rawLine: (lexed.rawLines[line - 1] || '').trim(),
        isDynamic: false,
      });
    } else {
      dynamicConstructs.push({
        kind: 'computed_env',
        line,
        rawLine: (lexed.rawLines[line - 1] || '').trim(),
      });
    }
  }

  // 3. eval / new Function
  const evalRe = /\b(eval\s*\(|new\s+Function\s*\()/g;
  while ((em = evalRe.exec(codeOnly)) !== null) {
    const line = offsetToLine(codeOnly, em.index);
    dynamicConstructs.push({
      kind: em[1].startsWith('eval') ? 'eval' : 'new_function',
      line,
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
    });
  }

  // 4. fetch() and axios.* calls
  const fetchRe = /\b(fetch|axios\.(?:get|post|put|delete|patch|request))\s*\(/g;
  let fm: RegExpExecArray | null;
  while ((fm = fetchRe.exec(codeOnly)) !== null) {
    const openIdx = fm.index + fm[0].length - 1;
    const { text, endIdx } = sliceBalancedParens(codeOnly, openIdx);
    const line = offsetToLine(codeOnly, fm.index);
    fetchCalls.push({
      callee: fm[1],
      line,
      endLine: offsetToLine(codeOnly, endIdx),
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
      argsText: text,
    });
  }

  // 5. JSON.parse() with full lexical try-block check
  const jsonRe = /\bJSON\.parse\s*\(/g;
  let jm: RegExpExecArray | null;
  while ((jm = jsonRe.exec(codeOnly)) !== null) {
    const line = offsetToLine(codeOnly, jm.index);
    jsonParseCalls.push({
      line,
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
      guardedByTry: isOffsetInsideTry(codeOnly, jm.index),
    });
  }

  // 6. useEffect(callback, deps?) exact top-level argument splitting
  const effRe = /\buseEffect\s*\(/g;
  let uem: RegExpExecArray | null;
  while ((uem = effRe.exec(codeOnly)) !== null) {
    const openIdx = uem.index + uem[0].length - 1;
    const { text } = sliceBalancedParens(codeOnly, openIdx);
    const args = splitTopLevelArgs(text);
    const callbackBody = args[0] || '';
    const line = offsetToLine(codeOnly, uem.index);
    useEffects.push({
      line,
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
      callbackBody,
      hasDependencyArg: args.length >= 2 && args[1].trim().length > 0,
      hasCleanupReturn: /\breturn\s*(?:\(\s*\)\s*=>|function\b)/.test(callbackBody),
      hasSetterOrFetch: /\bset[A-Z]\w*\s*\(|\bfetch\s*\(|\baxios\./.test(callbackBody),
    });
  }

  // 7. LLM calls (balanced option tree)
  const llmRe = /\b(generateContent|chat\.completions\.create|messages\.create)\s*\(/g;
  let lm: RegExpExecArray | null;
  while ((lm = llmRe.exec(codeOnly)) !== null) {
    const openIdx = lm.index + lm[0].length - 1;
    const { text, endIdx } = sliceBalancedParens(codeOnly, openIdx);
    const line = offsetToLine(codeOnly, lm.index);
    llmCalls.push({
      callee: lm[1],
      line,
      endLine: offsetToLine(codeOnly, endIdx),
      rawLine: (lexed.rawLines[line - 1] || '').trim(),
      argsText: text,
    });
  }

  return {
    lexed,
    imports,
    envAccesses,
    fetchCalls,
    jsonParseCalls,
    useEffects,
    llmCalls,
    dynamicConstructs,
  };
}

export function getRealContextSnippet(rawLines: string[], lineNum: number, radius = 1): string {
  const start = Math.max(0, lineNum - 1 - radius);
  const end = Math.min(rawLines.length, lineNum + radius);
  return rawLines
    .slice(start, end)
    .map((line, idx) => `${start + idx + 1}: ${line}`)
    .join('\n');
}
