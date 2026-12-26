import type { Finding, SuppressedItem, VirtualFile } from '../types/scanner';
import { getRealContextSnippet } from './astJs';
import { makeFindingId } from './hash';
import { lexSource } from './lexer';

export interface SuppressionMap {
  /** key: `${file}|${line}|${ruleId}` (or line+1 for next-line comment) */
  byKey: Map<string, string>;
}

/**
 * Extracts inline suppression directives:
 *   // ghostclock-ignore TB-NO-TIMEOUT -- reason
 *   # ghostclock-ignore EG-LOCAL-PATH -- dev only
 */
export function extractInlineSuppressions(files: VirtualFile[]): SuppressionMap {
  const byKey = new Map<string, string>();
  const re = /(?:\/\/|#)\s*ghostclock-ignore\s+([A-Z][A-Z0-9-]+)(?:\s*(?:--|:)\s*(.*))?$/i;

  for (const file of files) {
    const lines = file.content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (m) {
        const ruleId = m[1].toUpperCase();
        const reason = (m[2] || 'Suppressed inline').trim();
        byKey.set(`${file.path}|${i + 1}|${ruleId}`, reason);
        byKey.set(`${file.path}|${i + 2}|${ruleId}`, reason);
      }
    }
  }
  return { byKey };
}

export function applyInlineSuppressions(
  findings: Finding[],
  suppressionMap: SuppressionMap
): { kept: Finding[]; suppressed: SuppressedItem[] } {
  const kept: Finding[] = [];
  const suppressed: SuppressedItem[] = [];

  for (const f of findings) {
    const reason =
      suppressionMap.byKey.get(`${f.file}|${f.line}|${f.ruleId.toUpperCase()}`) ||
      suppressionMap.byKey.get(`${f.file}|${f.line}|ALL`);
    if (reason) {
      suppressed.push({
        file: f.file,
        line: f.line,
        ruleId: f.ruleId,
        reason,
      });
    } else {
      kept.push(f);
    }
  }
  return { kept, suppressed };
}

function resolveRelativePath(fromFile: string, specifier: string, existingPaths: Set<string>): string | null {
  const dirParts = fromFile.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') dirParts.pop();
    else dirParts.push(part);
  }
  const base = dirParts.join('/');
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
  ];
  for (const c of candidates) {
    if (existingPaths.has(c)) return c;
  }
  return null;
}

/**
 * Bounded cross-file circular dependency detector (JS/TS relative imports).
 */
export function detectCircularImports(files: VirtualFile[]): {
  cycles: string[][];
  findings: Finding[];
} {
  const jsFiles = files.filter((f) => f.analysisTier === 1 && f.language !== 'Python' && f.language !== 'JSON');
  const existing = new Set(jsFiles.map((f) => f.path));
  const graph = new Map<string, string[]>();

  for (const f of jsFiles) {
    const deps: string[] = [];
    try {
      const lexed = lexSource(f.content, f.language);
      const text = lexed.stringMaskedLines.join('\n');
      const re = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        const target = resolveRelativePath(f.path, m[1], existing);
        if (target && target !== f.path) deps.push(target);
      }
    } catch {
      // Skip malformed file safely
    }
    graph.set(f.path, Array.from(new Set(deps)));
  }

  const cycles: string[][] = [];
  const seenKey = new Set<string>();
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(node: string, stack: string[]) {
    if (cycles.length >= 6) return;
    visiting.add(node);
    stack.push(node);
    for (const next of graph.get(node) || []) {
      if (visiting.has(next)) {
        const startIdx = stack.indexOf(next);
        if (startIdx >= 0) {
          const cycle = [...stack.slice(startIdx), next];
          const key = [...cycle].sort().join('|');
          if (!seenKey.has(key)) {
            seenKey.add(key);
            cycles.push(cycle);
          }
        }
      } else if (!visited.has(next)) {
        dfs(next, stack);
      }
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  }

  for (const f of jsFiles) {
    if (!visited.has(f.path)) dfs(f.path, []);
  }

  const findings: Finding[] = cycles.map((cycle) => {
    const entry = cycle[0];
    const chain = cycle.join(' -> ');
    return {
      id: makeFindingId('envghost', 'EG-CIRCULAR-IMPORT', entry, 1, chain),
      engine: 'envghost',
      ruleId: 'EG-CIRCULAR-IMPORT',
      title: `Circular import loop between ${cycle.length - 1} files`,
      severity: 'medium',
      confidence: 'likely',
      isHygiene: true,
      capability: 'ast-backed',
      analysisTier: 1,
      detectionScope: 'ast-or-token',
      accuracyTier: 'scoped-flow',
      bucket: 'logic',
      file: entry,
      line: 1,
      fileRole: 'app',
      snippet: chain,
      contextSnippet: `Import loop: ${chain}`,
      whyItBreaks: 'When two files import each other in a circle, one can load half-empty and crash with "undefined is not a function".',
      whenItTriggers: 'During app startup or bundler builds',
      fixSummary: 'Move the shared helper or type into a third file that both files import.',
      whyAccurate: 'Built directly from relative import edges across your scanned files.',
      whyFalsePositive: 'Type-only imports can look like loops if not marked with "import type".',
      verificationLimit: 'Static relative import graph only; ignores tsconfig path aliases.',
      trace: cycle,
      beforeCode: chain,
      afterCode: '// Extract shared logic into src/shared/helpers.ts and import from there.',
      category: 'Architecture',
    };
  });

  return { cycles, findings };
}

/**
 * Deeper security & Tier 2/3 polyglot checks:
 * - Unsafe HTML sinks (dangerouslySetInnerHTML / innerHTML)
 * - SQL string concatenation / template interpolation (ignores parameterized queries!)
 * - Weak crypto hashes (md5 / sha1)
 * - Shell command interpolation
 * - Missing graceful shutdown in server entrypoints
 * - Dockerfile USER root / missing HEALTHCHECK
 * - Unpinned GitHub Actions
 * - Tier 3 polyglot fallback checks
 */
export function runSecurityAndPolyglotChecks(files: VirtualFile[]): Finding[] {
  const findings: Finding[] = [];

  for (const file of files) {
    if (file.role === 'test' || file.role === 'fixture' || file.role === 'docs') continue;

    let lexed;
    try {
      lexed = lexSource(file.content, file.language);
    } catch {
      continue;
    }

    const lowerPath = file.path.toLowerCase();
    const isJsFamily = ['TypeScript', 'TSX', 'JavaScript', 'JSX'].includes(file.language);
    const isPython = file.language === 'Python';
    const isDockerfile = file.language === 'Dockerfile';
    const isWorkflow = lowerPath.includes('.github/workflows/') && (file.language === 'YAML');
    const isSql = file.language === 'SQL';
    const isServer = file.role === 'server';
    const codeJoined = lexed.codeLines.join('\n');

    // Server missing graceful shutdown cue (only for files with listen())
    if (isServer && isJsFamily && /\.listen\s*\(/.test(codeJoined)) {
      const hasSignal = /\bSIGTERM\b|\bSIGINT\b/.test(lexed.stringMaskedLines.join('\n'));
      if (!hasSignal) {
        const lineIdx = lexed.codeLines.findIndex((l) => /\.listen\s*\(/.test(l));
        const lineNum = lineIdx >= 0 ? lineIdx + 1 : 1;
        const rawLine = (lexed.rawLines[lineNum - 1] || '').trim();
        findings.push({
          id: makeFindingId('timebomb', 'TB-NO-SHUTDOWN', file.path, lineNum, rawLine),
          engine: 'timebomb',
          ruleId: 'TB-NO-SHUTDOWN',
          title: 'Server has no clean shutdown handler',
          severity: 'low',
          confidence: 'advisory',
          isHygiene: true,
          capability: 'windowed-heuristic',
          analysisTier: 1,
          detectionScope: 'heuristic-smell',
          accuracyTier: 'heuristic-estimate',
          bucket: 'scale',
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: rawLine,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'When you redeploy, open requests can get cut off mid-save instead of finishing neatly.',
          whenItTriggers: 'During restarts or deploys under active traffic',
          fixSummary: 'Add a SIGTERM handler that closes the HTTP server and database pool.',
          whyAccurate: 'Checked the server entrypoint file for SIGTERM/SIGINT listeners.',
          whyFalsePositive: 'Shutdown handlers sometimes live in a separate bootstrap file.',
          verificationLimit: 'Cannot see process manager or container stop hooks.',
          beforeCode: rawLine,
          afterCode: 'const server = app.listen(port);\nprocess.on("SIGTERM", () => server.close(() => process.exit(0)));',
          triggerDay: 30,
          triggerUsers: 200,
          riskWeight: 0.05,
          costAmplifier: 0.2,
          category: 'Resilience',
        });
      }
    }

    // Dockerfile checks (Tier 2)
    if (isDockerfile) {
      let hasUserNonRoot = false;
      let hasHealthcheck = false;
      let rootUserLine = 0;

      for (let i = 0; i < lexed.rawLines.length; i++) {
        const line = lexed.stringMaskedLines[i].trim();
        if (/^USER\s+(?!root\b|0\b)\S+/i.test(line)) hasUserNonRoot = true;
        if (/^USER\s+(?:root|0)\b/i.test(line)) rootUserLine = i + 1;
        if (/^HEALTHCHECK\s+/i.test(line)) hasHealthcheck = true;
      }

      if (rootUserLine > 0 || !hasUserNonRoot) {
        const lineNum = rootUserLine || 1;
        const rawLine = (lexed.rawLines[lineNum - 1] || '').trim();
        findings.push({
          id: makeFindingId('envghost', 'EG-DOCKER-ROOT', file.path, lineNum, rawLine),
          engine: 'envghost',
          ruleId: 'EG-DOCKER-ROOT',
          title: 'Container runs as root (admin) user',
          severity: 'medium',
          confidence: 'likely',
          isHygiene: true,
          capability: 'windowed-heuristic',
          analysisTier: 2,
          detectionScope: 'manifest-check',
          accuracyTier: 'verified-syntax-or-manifest',
          bucket: 'security',
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: rawLine,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'If someone exploits a bug inside the container, running as root gives them full control inside it.',
          whenItTriggers: 'Every time the container runs in production',
          fixSummary: 'Add a non-root USER (like USER node) before CMD.',
          whyAccurate: 'Direct check of Dockerfile USER instructions.',
          whyFalsePositive: 'Base images or orchestrators sometimes drop privileges externally.',
          verificationLimit: 'Static Dockerfile check only; cannot inspect Kubernetes/runtime security context.',
          beforeCode: rawLine,
          afterCode: `${rawLine}\nUSER node`,
          category: 'Security Smell',
        });
      }
      if (!hasHealthcheck) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-DOCKER-HEALTHCHECK', file.path, 1, 'HEALTHCHECK'),
          engine: 'timebomb',
          ruleId: 'TB-DOCKER-HEALTHCHECK',
          title: 'Dockerfile is missing a HEALTHCHECK',
          severity: 'low',
          confidence: 'advisory',
          isHygiene: true,
          capability: 'windowed-heuristic',
          analysisTier: 2,
          detectionScope: 'manifest-check',
          accuracyTier: 'heuristic-estimate',
          bucket: 'scale',
          file: file.path,
          line: 1,
          fileRole: file.role,
          snippet: 'No HEALTHCHECK instruction found',
          contextSnippet: getRealContextSnippet(lexed.rawLines, 1, 2),
          whyItBreaks: 'If your app freezes, hosting platforms may keep sending users to the broken container.',
          whenItTriggers: 'When the server hangs without crashing',
          fixSummary: 'Add a HEALTHCHECK instruction or configure HTTP health probes on your host.',
          whyAccurate: 'Checked all lines of the Dockerfile for HEALTHCHECK.',
          whyFalsePositive: 'Many hosts (Fly, Render, K8s) configure probes outside the Dockerfile.',
          verificationLimit: 'Cannot inspect external hosting dashboard settings.',
          beforeCode: '# No HEALTHCHECK',
          afterCode: 'HEALTHCHECK --interval=30s --timeout=5s CMD curl -f http://localhost:3000/health || exit 1',
          triggerDay: 30,
          triggerUsers: 300,
          riskWeight: 0.04,
          costAmplifier: 0.1,
          category: 'Resilience',
        });
      }
      continue;
    }

    // GitHub Actions workflow unpinned action tags (Tier 2)
    if (isWorkflow) {
      for (let i = 0; i < lexed.rawLines.length; i++) {
        const line = lexed.stringMaskedLines[i];
        const uses = line.match(/uses:\s*([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)@([a-zA-Z0-9_.-]+)/);
        if (uses && (uses[2] === 'main' || uses[2] === 'master')) {
          const lineNum = i + 1;
          const rawLine = lexed.rawLines[i].trim();
          findings.push({
            id: makeFindingId('envghost', 'EG-CI-UNPINNED', file.path, lineNum, rawLine),
            engine: 'envghost',
            ruleId: 'EG-CI-UNPINNED',
            title: `CI step tracks moving branch "@${uses[2]}"`,
            severity: 'medium',
            confidence: 'likely',
            isHygiene: true,
            capability: 'windowed-heuristic',
            analysisTier: 2,
            detectionScope: 'manifest-check',
            accuracyTier: 'verified-syntax-or-manifest',
            bucket: 'security',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: rawLine,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
            whyItBreaks: 'A moving branch can change unexpectedly and break or hijack your build pipeline.',
            whenItTriggers: 'Every time CI runs',
            fixSummary: 'Pin the action to a fixed version tag or full commit SHA.',
            whyAccurate: 'Matched a uses: line pointing at @main or @master.',
            whyFalsePositive: 'Internal team actions sometimes intentionally follow main.',
            verificationLimit: 'Does not verify whether third-party action releases are trustworthy.',
            beforeCode: rawLine,
            afterCode: rawLine.replace(`@${uses[2]}`, '@v4 # prefer full commit SHA'),
            category: 'Security Smell',
          });
        }
      }
      continue;
    }

    // Per-line checks for code files
    for (let i = 0; i < lexed.rawLines.length; i++) {
      const lineNum = i + 1;
      const rawLine = lexed.rawLines[i];
      const noComment = lexed.stringMaskedLines[i];
      const codeLine = lexed.codeLines[i];
      const trimmed = rawLine.trim();
      if (!noComment.trim()) continue;

      // Unsafe HTML sinks (suppressed if sanitize/DOMPurify on same line or file)
      if (isJsFamily && (/\bdangerouslySetInnerHTML\b/.test(codeLine) || /\.innerHTML\s*=/.test(codeLine))) {
        const hasSanitize = /\b(DOMPurify|sanitize|escapeHtml)\b/i.test(noComment);
        if (!hasSanitize) {
          findings.push({
            id: makeFindingId('envghost', 'EG-UNSAFE-HTML', file.path, lineNum, trimmed),
            engine: 'envghost',
            ruleId: 'EG-UNSAFE-HTML',
            title: 'Raw HTML injection risk (XSS smell)',
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'ast-backed',
            analysisTier: 1,
            detectionScope: 'ast-or-token',
            accuracyTier: 'scoped-flow',
            bucket: 'security',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmed,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
            whyItBreaks: 'Putting raw text into HTML without cleaning it can let attackers run sneaky scripts in users’ browsers.',
            whenItTriggers: 'If user input ever reaches this HTML string',
            fixSummary: 'Render normal React text instead, or clean HTML with DOMPurify first.',
            whyAccurate: 'Found direct innerHTML or dangerouslySetInnerHTML without a sanitizer on that line.',
            whyFalsePositive: 'Safe if the HTML comes strictly from a hardcoded trusted constant.',
            verificationLimit: 'Does not trace whether upstream helpers already sanitized the string.',
            beforeCode: trimmed,
            afterCode: '// Prefer safe React JSX text rendering, or sanitize:\n// DOMPurify.sanitize(html)',
            category: 'Security Smell',
          });
        }
      }

      // SQL string interpolation (suppresses parameterized ? / $1 / allowlisted helpers!)
      if (
        (isJsFamily || isPython || isSql || file.analysisTier === 3) &&
        /\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(noComment) &&
        (/\$\{/.test(noComment) || (/\+\s*[a-zA-Z_]/.test(noComment) && /['"]\s*\+/.test(noComment)) || /\bf['"].*\{/.test(noComment)) &&
        !/\$\d|\?\s*[,)]|\b(allowlist|ALLOWED_TABLES|ALLOWED_COLUMNS|safeTable)\b/i.test(noComment)
      ) {
        findings.push({
          id: makeFindingId('envghost', 'EG-SQL-INTERP', file.path, lineNum, trimmed),
          engine: 'envghost',
          ruleId: 'EG-SQL-INTERP',
          title: 'SQL query glues variables directly into text',
          severity: 'high',
          confidence: file.analysisTier === 3 ? 'advisory' : 'likely',
          isHygiene: false,
          capability: file.capability,
          analysisTier: file.analysisTier,
          detectionScope: file.analysisTier === 3 ? 'heuristic-smell' : 'ast-or-token',
          accuracyTier: file.analysisTier === 3 ? 'heuristic-estimate' : 'scoped-flow',
          bucket: 'security',
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmed,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'Gluing user input directly into SQL lets someone trick your database into running unwanted commands.',
          whenItTriggers: 'When untrusted text reaches this query',
          fixSummary: 'Use query parameters ($1, ?) instead of pasting variables into SQL.',
          whyAccurate: 'Detected SQL keyword with template interpolation or string concat and no parameter placeholders.',
          whyFalsePositive: 'Safe if only allowlisted table/column constants are interpolated.',
          verificationLimit:
            file.analysisTier === 3
              ? 'Partial / Unverified by Compiler: universal fallback check only.'
              : 'Bounded line check; does not trace multi-line ORM builders.',
          beforeCode: trimmed,
          afterCode: '// Use parameterized query instead:\n// db.query("SELECT * FROM users WHERE id = $1", [userId]);',
          category: 'Security Smell',
        });
      }

      // Weak crypto hashes (md5 / sha1)
      if ((isJsFamily || isPython) && /\b(?:createHash\s*\(\s*['"](?:md5|sha1)['"]|hashlib\.(?:md5|sha1)\s*\()/i.test(noComment)) {
        findings.push({
          id: makeFindingId('envghost', 'EG-WEAK-HASH', file.path, lineNum, trimmed),
          engine: 'envghost',
          ruleId: 'EG-WEAK-HASH',
          title: 'Older weak hash used (MD5 / SHA-1)',
          severity: 'medium',
          confidence: 'likely',
          isHygiene: true,
          capability: file.capability,
          analysisTier: file.analysisTier,
          detectionScope: 'ast-or-token',
          accuracyTier: 'verified-syntax-or-manifest',
          bucket: 'security',
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmed,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'MD5 and SHA-1 are too weak for passwords or security checks — attackers can crack or fake matches.',
          whenItTriggers: 'If used for passwords, tokens, or signatures',
          fixSummary: 'Use SHA-256 for checksums or bcrypt/Argon2 for passwords.',
          whyAccurate: 'Exact call matched md5 or sha1.',
          whyFalsePositive: 'Fine for non-security cache keys or quick file fingerprints.',
          verificationLimit: 'Cannot tell whether the hash guards secrets or plain cache keys.',
          beforeCode: trimmed,
          afterCode: trimmed.replace(/md5|sha1/i, 'sha256'),
          category: 'Security Smell',
        });
      }

      // Shell command string interpolation (suppresses allowlisted helpers)
      if (
        (isJsFamily || isPython) &&
        /\b(?:child_process\.exec|execSync|os\.system)\s*\(/.test(noComment) &&
        /\$\{|\+\s*[a-zA-Z_]/.test(noComment) &&
        !/\b(allowlist|ALLOWED_COMMANDS|escapeShellArg|shlex\.quote)\b/i.test(noComment)
      ) {
        findings.push({
          id: makeFindingId('envghost', 'EG-SHELL-INTERP', file.path, lineNum, trimmed),
          engine: 'envghost',
          ruleId: 'EG-SHELL-INTERP',
          title: 'Shell command builds text from a variable',
          severity: 'high',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          analysisTier: file.analysisTier,
          detectionScope: 'ast-or-token',
          accuracyTier: 'scoped-flow',
          bucket: 'security',
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmed,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'If a variable has special shell characters like ";", it can accidentally run extra computer commands.',
          whenItTriggers: 'When dynamic input reaches this command',
          fixSummary: 'Use execFile / spawn with an argument array (no shell parsing).',
          whyAccurate: 'Matched exec/os.system with string concatenation or interpolation.',
          whyFalsePositive: 'Low risk if inputs come only from hardcoded local scripts.',
          verificationLimit: 'Does not trace upstream input validation.',
          beforeCode: trimmed,
          afterCode: '// Prefer execFile(cmd, [arg1, arg2]) without shell interpolation.',
          category: 'Security Smell',
        });
      }

      // Tier 3 Universal Paste Rule Pack (honest Partial / Unverified by Compiler fallback)
      if (file.analysisTier === 3) {
        // 1. Obvious hardcoded tokens (skip placeholders/examples)
        const tokenMatch = noComment.match(
          /['"](?:sk-[a-zA-Z0-9_-]{18,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}|sk_(?:live|test)_[0-9A-Za-z]{16,})['"]/
        )?.[0];
        if (tokenMatch && !/example|placeholder|changeme|dummy|xxxx|your_|sample_|mock_|fake_|test_key|000000/i.test(tokenMatch)) {
          const masked = trimmed.replace(/(['"])([^'"]{6})[^'"]+\1/g, '$1$2••••••••$1');
          findings.push({
            id: makeFindingId('envghost', 'EG-HARDCODED-SECRET', file.path, lineNum, masked),
            engine: 'envghost',
            ruleId: 'EG-HARDCODED-SECRET',
            title: 'Possible hardcoded API key (Partial / Unverified by Compiler)',
            severity: 'critical',
            confidence: 'likely',
            isHygiene: false,
            capability: 'unsupported',
            analysisTier: 3,
            detectionScope: 'heuristic-smell',
            accuracyTier: 'heuristic-estimate',
            bucket: 'security',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: masked,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1).replace(trimmed, masked),
            whyItBreaks: 'API keys typed right inside code get exposed when you share the project.',
            whenItTriggers: 'Immediately when shared or pushed to Git',
            fixSummary: 'Move the key to an environment variable and rotate it.',
            whyAccurate: 'Matched a known API-key prefix pattern outside comments.',
            whyFalsePositive: 'This language uses universal fallback scanning — confirm it is not a fake example.',
            verificationLimit: 'Partial / Unverified by Compiler for this language.',
            beforeCode: masked,
            afterCode: '// Load this secret from an environment variable instead.',
            category: 'Secrets',
          });
        }

        // 2. Dynamic execution sinks across Go/Rust/Java/C/C++/C#/PHP/Ruby/Shell
        const execSink = codeLine.match(
          /\b(?:eval\s*\(|system\s*\(|popen\s*\(|shell_exec\s*\(|passthru\s*\(|Runtime\.getRuntime\(\)\.exec|Process\.Start|exec\.Command\s*\(|std::process::Command|unsafe\s*\{)/
        );
        if (execSink && !/\b(allowlist|ALLOWED_COMMANDS|escapeShellArg)\b/i.test(noComment)) {
          findings.push({
            id: makeFindingId('envghost', 'EG-UNIVERSAL-EXEC', file.path, lineNum, trimmed),
            engine: 'envghost',
            ruleId: 'EG-UNIVERSAL-EXEC',
            title: `Dynamic command or unsafe block (${execSink[0].trim()})`,
            severity: 'high',
            confidence: 'advisory',
            isHygiene: false,
            capability: 'unsupported',
            analysisTier: 3,
            detectionScope: 'heuristic-smell',
            accuracyTier: 'heuristic-estimate',
            bucket: 'security',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmed,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
            whyItBreaks: 'Running shell commands, eval, or unsafe blocks can cause crashes or security holes if untrusted input reaches them.',
            whenItTriggers: 'When untrusted input or edge-case memory reaches this line',
            fixSummary: 'Avoid dynamic eval/shell strings; pass fixed commands with strict allowlisted arguments.',
            whyAccurate: 'Matched a dynamic execution or unsafe construct outside comments.',
            whyFalsePositive: 'May be safe if inputs are strictly hardcoded constants or wrapped safely.',
            verificationLimit: 'Partial / Unverified by Compiler: universal text fallback only.',
            beforeCode: trimmed,
            afterCode: '// Avoid dynamic eval/shell interpolation; validate arguments against an allowlist.',
            category: 'Security Smell',
          });
        }

        // 3. Unbounded loops / retry smells in polyglot snippets
        if (/\b(?:while\s*\(\s*true\s*\)|while\s+true\b|for\s*\{\s*$|loop\s*\{)/i.test(codeLine)) {
          const ahead = lexed.codeLines.slice(i, Math.min(lexed.codeLines.length, i + 12)).join('\n');
          const hasCapOrBreak = /\b(break|return|maxRetries|max_retries|attempts?|retry_limit|sleep|backoff)\b/i.test(ahead);
          const hasIo = /\b(http|fetch|client\.|requests|curl|sql|query|db\.|send|dial|connect)\b/i.test(ahead);
          if (hasIo || !hasCapOrBreak) {
            findings.push({
              id: makeFindingId('timebomb', 'TB-UNIVERSAL-LOOP', file.path, lineNum, trimmed),
              engine: 'timebomb',
              ruleId: 'TB-UNIVERSAL-LOOP',
              title: 'Unbounded loop or retry without visible cap',
              severity: hasIo ? 'high' : 'medium',
              confidence: 'advisory',
              isHygiene: false,
              capability: 'unsupported',
              analysisTier: 3,
              detectionScope: 'heuristic-smell',
              accuracyTier: 'heuristic-estimate',
              bucket: 'scale',
              file: file.path,
              line: lineNum,
              fileRole: file.role,
              snippet: trimmed,
              contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
              whyItBreaks: 'A loop without an obvious stop limit or wait can freeze CPU or hammer external services during outages.',
              whenItTriggers: 'When an external call fails or an exit condition is missed',
              fixSummary: 'Add a clear max-attempt counter and backoff delay before retrying.',
              whyAccurate: 'Matched an infinite-style loop header outside comments with no visible cap in the next 12 lines.',
              whyFalsePositive: 'Server event loops and worker daemons intentionally loop forever with signals.',
              verificationLimit: 'Partial / Unverified by Compiler: universal text fallback only.',
              beforeCode: trimmed,
              afterCode: '// Bound retries with a max counter and backoff delay.',
              triggerDay: 7,
              triggerUsers: 120,
              riskWeight: 0.14,
              costAmplifier: hasIo ? 2.0 : 0.6,
              category: 'Cost & Loops',
            });
          }
        }
      }
    }
  }

  return findings;
}
