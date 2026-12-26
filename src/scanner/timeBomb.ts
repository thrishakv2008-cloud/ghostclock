import type {
  AnalysisTier,
  DetectionScope,
  Finding,
  FindingBucket,
  SimulationParams,
  TimelinePoint,
  VirtualFile,
} from '../types/scanner';
import { clampFiniteNonNegative } from '../utils/safeBrowser';
import { analyzeJsSource, getRealContextSnippet } from './astJs';
import { makeFindingId } from './hash';
import {
  extractBalancedCallWindow,
  getBoundedWindow,
  lexSource,
} from './lexer';

export interface TimeBombResult {
  findings: Finding[];
  discoveredEndpoints: string[];
}

function enrichTimeFinding(
  raw: Omit<Finding, 'analysisTier' | 'detectionScope' | 'accuracyTier' | 'bucket' | 'whyAccurate' | 'whyFalsePositive' | 'verificationLimit'>
): Finding {
  const analysisTier: AnalysisTier = raw.capability === 'unsupported' ? 3 : 1;
  const detectionScope: DetectionScope = raw.capability === 'ast-backed' ? 'ast-or-token' : 'heuristic-smell';
  const accuracyTier =
    raw.confidence === 'confirmed'
      ? 'verified-syntax-or-manifest'
      : raw.capability === 'ast-backed'
        ? 'scoped-flow'
        : 'heuristic-estimate';
  const bucket: FindingBucket =
    raw.category === 'Cost & Loops' || raw.category === 'Memory & Leaks' || raw.category === 'Concurrency'
      ? 'scale'
      : 'logic';
  return {
    ...raw,
    analysisTier,
    detectionScope,
    accuracyTier,
    bucket,
    whyAccurate:
      raw.capability === 'ast-backed'
        ? 'Found in balanced JS/TS call arguments outside comments and strings.'
        : 'Matched a multi-line reliability smell outside comments and test files.',
    whyFalsePositive:
      'A wrapper helper, middleware, or separate config file may already handle this safely.',
    verificationLimit:
      'Static check only — verify real latency, memory, and retry behavior with k6-load-test.js on staging.',
  };
}

export function runTimeBomb(files: VirtualFile[]): TimeBombResult {
  const rawFindings: Parameters<typeof enrichTimeFinding>[0][] = [];
  const findings = {
    push: (item: Parameters<typeof enrichTimeFinding>[0]) => rawFindings.push(item),
  };
  const endpoints = new Set<string>();

  for (const file of files) {
    try {
    const isJsFamily = ['TypeScript', 'TSX', 'JavaScript', 'JSX'].includes(file.language);
    const isPython = file.language === 'Python';
    if (!isJsFamily && !isPython) continue;

    const isTestOrFixture = file.role === 'test' || file.role === 'fixture';
    const isServer = file.role === 'server';
    const lexed = lexSource(file.content, file.language);

    // Discover backend routes
    const joinedNoComments = lexed.stringMaskedLines.join('\n');
    const routeRegexes = [
      /(?:app|router)\.(?:get|post|put|delete|patch)\(\s*['"](\/[^'"]*)['"]/gi,
      /@(?:app|router)\.(?:get|post|put|delete|patch)\(\s*['"](\/[^'"]*)['"]/gi,
    ];
    for (const re of routeRegexes) {
      let rm: RegExpExecArray | null;
      while ((rm = re.exec(joinedNoComments)) !== null) {
        if (rm[1]) endpoints.add(rm[1]);
      }
    }

    // JS/TS AST-backed structural checks
    if (isJsFamily && !isTestOrFixture) {
      const js = analyzeJsSource(file.content, file.language);

      // fetch() / axios timeout & status checks
      for (const call of js.fetchCalls) {
        const around = getBoundedWindow(js.lexed.codeLines, call.line - 1, 5, 10);
        const hasTimeout =
          /\b(signal|AbortSignal|AbortController|timeout)\b/.test(call.argsText) ||
          /\bAbortSignal\.timeout\b|\bnew\s+AbortController\b/.test(around);

        if (!hasTimeout) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-NO-TIMEOUT', file.path, call.line, call.rawLine),
            engine: 'timebomb',
            ruleId: 'TB-NO-TIMEOUT',
            title: `${call.callee}() call has no request timeout`,
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'ast-backed',
            file: file.path,
            line: call.line,
            fileRole: file.role,
            snippet: call.rawLine,
            contextSnippet: getRealContextSnippet(js.lexed.rawLines, call.line),
            whyItBreaks: 'When an upstream API stalls without disconnecting, this request stays open indefinitely and exhausts sockets or server workers.',
            whenItTriggers: 'Upstream slowdown or network stall',
            fixSummary: 'Pass signal: AbortSignal.timeout(8000) so stalled requests fail promptly.',
            beforeCode: call.rawLine,
            afterCode: `${call.rawLine.replace(/\)\s*;?\s*$/, '')}, { signal: AbortSignal.timeout(8000) });`,
            triggerDay: 7,
            triggerUsers: 120,
            riskWeight: 0.16,
            costAmplifier: 1.0,
            category: 'Resilience',
          });
        }

        if (call.callee === 'fetch') {
          const assigns = call.rawLine.match(/\b(?:const|let|var)\s+(\w+)\s*=\s*await\s+fetch\s*\(/);
          if (assigns) {
            const varName = assigns[1];
            const ahead = getBoundedWindow(js.lexed.codeLines, call.line - 1, 0, 12);
            if (!new RegExp(`\\b${varName}\\.(ok|status)\\b`).test(ahead)) {
              findings.push({
                id: makeFindingId('timebomb', 'TB-UNCHECKED-STATUS', file.path, call.line, call.rawLine),
                engine: 'timebomb',
                ruleId: 'TB-UNCHECKED-STATUS',
                title: `HTTP status not checked on "${varName}"`,
                severity: 'medium',
                confidence: 'likely',
                isHygiene: false,
                capability: 'ast-backed',
                file: file.path,
                line: call.line,
                fileRole: file.role,
                snippet: call.rawLine,
                contextSnippet: getRealContextSnippet(js.lexed.rawLines, call.line),
                whyItBreaks: 'fetch() resolves on 404, 429, and 500 responses. Parsing JSON without checking .ok turns HTTP errors into silent data bugs.',
                whenItTriggers: 'When an API returns 4xx / 429 / 500',
                fixSummary: `Guard with if (!${varName}.ok) before calling ${varName}.json().`,
                beforeCode: `${call.rawLine}\nconst data = await ${varName}.json();`,
                afterCode: `${call.rawLine}\nif (!${varName}.ok) throw new Error(\`HTTP \${${varName}.status}\`);\nconst data = await ${varName}.json();`,
                triggerDay: 4,
                triggerUsers: 50,
                riskWeight: 0.11,
                costAmplifier: 0.7,
                category: 'Resilience',
              });
            }
          }
        }
      }

      // useEffect missing dependency array (accurate top-level arg parsing, capped at likely)
      for (const eff of js.useEffects) {
        if (!eff.hasDependencyArg && eff.hasSetterOrFetch && !eff.hasCleanupReturn) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-EFFECT-LOOP', file.path, eff.line, eff.rawLine),
            engine: 'timebomb',
            ruleId: 'TB-EFFECT-LOOP',
            title: 'useEffect updates state or fetches with no dependency array',
            severity: 'critical',
            confidence: 'likely',
            isHygiene: false,
            capability: 'ast-backed',
            file: file.path,
            line: eff.line,
            fileRole: file.role,
            snippet: eff.rawLine,
            contextSnippet: getRealContextSnippet(js.lexed.rawLines, eff.line, 2),
            whyItBreaks: 'Without a dependency array, React runs this effect after every render — risking infinite re-render and request loops.',
            whenItTriggers: 'Immediately on component mount',
            fixSummary: 'Add an explicit dependency array (such as [] or [id]).',
            beforeCode: getRealContextSnippet(js.lexed.rawLines, eff.line, 2),
            afterCode: '// Pass explicit dependency list as 2nd argument:\nuseEffect(() => {\n  ...\n}, []);',
            triggerDay: 1,
            triggerUsers: 1,
            riskWeight: 0.3,
            costAmplifier: 4.0,
            category: 'Cost & Loops',
          });
        }
      }

      // JSON.parse outside lexical try block
      for (const jp of js.jsonParseCalls) {
        if (!jp.guardedByTry) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-UNSAFE-JSON', file.path, jp.line, jp.rawLine),
            engine: 'timebomb',
            ruleId: 'TB-UNSAFE-JSON',
            title: 'JSON.parse() outside try/catch error handling',
            severity: 'low',
            confidence: 'likely',
            isHygiene: false,
            capability: 'ast-backed',
            file: file.path,
            line: jp.line,
            fileRole: file.role,
            snippet: jp.rawLine,
            contextSnippet: getRealContextSnippet(js.lexed.rawLines, jp.line),
            whyItBreaks: 'One corrupted localStorage value, truncated webhook, or malformed response throws an uncaught SyntaxError.',
            whenItTriggers: 'First malformed or partial JSON input',
            fixSummary: 'Wrap JSON.parse inside a try/catch block with a safe fallback.',
            beforeCode: jp.rawLine,
            afterCode: `let parsed = null;\ntry {\n  ${jp.rawLine}\n} catch {\n  parsed = null;\n}`,
            triggerDay: 12,
            triggerUsers: 180,
            riskWeight: 0.08,
            costAmplifier: 0.3,
            category: 'Resilience',
          });
        }
      }

      // Uncapped JS/TS LLM calls
      for (const llm of js.llmCalls) {
        const hasCap = /\b(max_tokens|maxOutputTokens|maxTokens|max_output_tokens|max_completion_tokens)\b/.test(
          llm.argsText
        );
        if (!hasCap) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-UNCAPPED-LLM', file.path, llm.line, llm.rawLine),
            engine: 'timebomb',
            ruleId: 'TB-UNCAPPED-LLM',
            title: 'AI API call missing output token cap',
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'ast-backed',
            file: file.path,
            line: llm.line,
            fileRole: file.role,
            snippet: llm.rawLine,
            contextSnippet: getRealContextSnippet(js.lexed.rawLines, llm.line, 2),
            whyItBreaks: 'Unbounded LLM responses cause latency spikes and unpredictable token spend as user inputs grow.',
            whenItTriggers: 'As prompt length and traffic grow',
            fixSummary: 'Specify maxOutputTokens / max_tokens / max_completion_tokens explicitly.',
            beforeCode: llm.rawLine,
            afterCode: `${llm.rawLine}\n// Add explicit cap inside config:\n// maxOutputTokens: 600`,
            triggerDay: 8,
            triggerUsers: 150,
            riskWeight: 0.17,
            costAmplifier: 2.8,
            category: 'Cost & Loops',
          });
        }
      }
    }

    // Shared line/window heuristic checks (both JS/TS and Python)
    const fileCodeJoined = lexed.codeLines.join('\n');
    const fileHasClearInterval = /\bclearInterval\b/.test(fileCodeJoined);
    const fileHasRemoveListener = /\bremoveEventListener\b/.test(fileCodeJoined);
    const fileHasAbortCleanup = /\breturn\s*\(\s*\)\s*=>/.test(fileCodeJoined);
    const fileHasMemBound = /\b(MAX_|slice\(|splice\(|shift\(|delete\s+|LRU|ttl|maxlen|deque)\b/i.test(
      fileCodeJoined
    );

    for (let idx = 0; idx < lexed.rawLines.length; idx++) {
      const lineNum = idx + 1;
      const rawLine = lexed.rawLines[idx];
      const codeLine = lexed.codeLines[idx];
      const noComment = lexed.stringMaskedLines[idx];
      const trimmedRaw = rawLine.trim();

      if (!codeLine.trim()) continue;
      if (isTestOrFixture) continue;

      const aroundCode = getBoundedWindow(lexed.codeLines, idx, 5, 10);

      // Python requests timeout & LLM cap (windowed-heuristic -> capped at likely)
      if (isPython && /\brequests\.(get|post|put|delete|patch)\s*\(/.test(codeLine)) {
        const callWindow = extractBalancedCallWindow(lexed.codeLines, idx, 10);
        if (!/\btimeout\s*=/.test(callWindow)) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-PY-TIMEOUT', file.path, lineNum, trimmedRaw),
            engine: 'timebomb',
            ruleId: 'TB-PY-TIMEOUT',
            title: 'Python requests call has no timeout',
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'windowed-heuristic',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmedRaw,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum),
            whyItBreaks: 'Python requests waits forever by default. One stalled upstream locks a FastAPI/Flask worker thread.',
            whenItTriggers: 'First slow upstream response under concurrency',
            fixSummary: 'Add timeout=10 to every requests call.',
            beforeCode: trimmedRaw,
            afterCode: trimmedRaw.replace(/\)\s*$/, ', timeout=10)'),
            triggerDay: 5,
            triggerUsers: 80,
            riskWeight: 0.16,
            costAmplifier: 1.0,
            category: 'Resilience',
          });
        }
      }

      if (isPython && /\b(generate_content|chat\.completions\.create|messages\.create)\s*\(/.test(codeLine)) {
        const callWindow = extractBalancedCallWindow(lexed.codeLines, idx, 14);
        const hasCap = /\b(max_tokens|max_output_tokens|max_completion_tokens)\b/.test(callWindow);
        if (!hasCap) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-UNCAPPED-LLM', file.path, lineNum, trimmedRaw),
            engine: 'timebomb',
            ruleId: 'TB-UNCAPPED-LLM',
            title: 'AI API call missing output token cap',
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'windowed-heuristic',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmedRaw,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 2),
            whyItBreaks: 'Unbounded LLM outputs trigger latency spikes and surprise token bills once users submit long prompts.',
            whenItTriggers: 'As prompt length and traffic grow',
            fixSummary: 'Set max_output_tokens / max_tokens explicitly on the call config.',
            beforeCode: getRealContextSnippet(lexed.rawLines, lineNum, 2),
            afterCode: `${trimmedRaw}\n# Pass explicit output cap:\n# config={"max_output_tokens": 600}`,
            triggerDay: 8,
            triggerUsers: 150,
            riskWeight: 0.17,
            costAmplifier: 2.8,
            category: 'Cost & Loops',
          });
        }
      }

      // Uncapped retry loop
      if (/\bwhile\s*\(\s*(?:true|!\s*\w+|retries|attempt|ok)/i.test(codeLine)) {
        const loopWindow = getBoundedWindow(lexed.codeLines, idx, 0, 14);
        const makesNetworkCall = /\b(fetch|axios|openai|genai|generateContent|generate_content|requests\.|callApi)\b/i.test(loopWindow);
        if (makesNetworkCall) {
          const hasBackoff = /\b(setTimeout|sleep|backoff|jitter|Math\.pow)\b|\*\*/i.test(loopWindow);
          const hasCap = /\b(maxRetries|MAX_RETR|retries\s*<|attempts?\s*<|attempt\s*<)/i.test(loopWindow);
          if (!hasBackoff || !hasCap) {
            findings.push({
              id: makeFindingId('timebomb', 'TB-RETRY-STORM', file.path, lineNum, trimmedRaw),
              engine: 'timebomb',
              ruleId: 'TB-RETRY-STORM',
              title: 'Uncapped retry loop risks API storm and runaway cost',
              severity: 'critical',
              confidence: 'likely',
              isHygiene: false,
              capability: file.capability,
              file: file.path,
              line: lineNum,
              fileRole: file.role,
              snippet: trimmedRaw,
              contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 2),
              whyItBreaks: !hasCap
                ? 'Without an attempt cap, transient outages turn into infinite retry storms that exhaust quotas and inflate bills.'
                : 'Immediate retries without backoff amplify load during outages and delay recovery.',
              whenItTriggers: 'First upstream outage or 429 rate limit',
              fixSummary: 'Bound retries to 3 attempts with exponential backoff and jitter.',
              beforeCode: trimmedRaw,
              afterCode: 'for (let attempt = 0; attempt < 3; attempt++) {\n  try { return await callApi(); } catch (err) {\n    if (attempt === 2) throw err;\n    await new Promise(r => setTimeout(r, 300 * 2 ** attempt));\n  }\n}',
              triggerDay: 3,
              triggerUsers: 100,
              riskWeight: 0.28,
              costAmplifier: 3.4,
              category: 'Cost & Loops',
            });
          }
        }
      }

      // N+1 sequential await fetch / DB call inside loop
      if (/\b(for\s*\(|forEach\s*\(|\.map\s*\(|for\s+\w+\s+in\s+)/.test(codeLine)) {
        const bodyAhead = getBoundedWindow(lexed.codeLines, idx, 0, 7);
        const hasSerialIo = /\b(await\s+fetch|await\s+axios|await\s+db\.|await\s+prisma\.|requests\.(get|post))/.test(bodyAhead);
        if (hasSerialIo && !/\bPromise\.all\b/.test(aroundCode)) {
          findings.push({
            id: makeFindingId('timebomb', 'TB-N-PLUS-ONE', file.path, lineNum, trimmedRaw),
            engine: 'timebomb',
            ruleId: 'TB-N-PLUS-ONE',
            title: 'Sequential network or DB request inside loop (N+1)',
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: file.capability,
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmedRaw,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
            whyItBreaks: 'Works on 3–5 sample items, then stalls for 15–40 seconds once real lists exceed a few hundred items.',
            whenItTriggers: 'Lists exceeding ~100 records',
            fixSummary: 'Batch lookups into a single query or bound concurrency with a small worker pool.',
            beforeCode: trimmedRaw,
            afterCode: '// Batch in one call or cap concurrency (e.g. 5 workers):\nconst rows = await db.items.findMany({ where: { id: { in: ids } } });',
            triggerDay: 18,
            triggerUsers: 400,
            riskWeight: 0.19,
            costAmplifier: 2.2,
            category: 'Cost & Loops',
          });
        }
      }

      // Uncleaned setInterval / addEventListener
      if (/\bsetInterval\s*\(/.test(codeLine) && !fileHasClearInterval && !fileHasAbortCleanup) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-INTERVAL-LEAK', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-INTERVAL-LEAK',
          title: 'setInterval() is never cleared',
          severity: 'medium',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'Each remount stacks another live timer, consuming CPU and duplicating periodic API requests.',
          whenItTriggers: 'Repeated navigation or long-lived tabs',
          fixSummary: 'Store the timer handle and call clearInterval(timerId) in cleanup.',
          beforeCode: trimmedRaw,
          afterCode: `const timerId = ${trimmedRaw}\nreturn () => clearInterval(timerId);`,
          triggerDay: 14,
          triggerUsers: 250,
          riskWeight: 0.17,
          costAmplifier: 1.5,
          category: 'Memory & Leaks',
        });
      }

      if (/\baddEventListener\s*\(/.test(codeLine) && !fileHasRemoveListener && /\buseEffect\b/.test(fileCodeJoined)) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-LISTENER-LEAK', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-LISTENER-LEAK',
          title: 'Event listener registered without cleanup',
          severity: 'medium',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'Dangling listeners retain references to unmounted components and fire duplicate callbacks over time.',
          whenItTriggers: 'During extended user sessions',
          fixSummary: 'Pass a named handler and call removeEventListener in the effect cleanup return.',
          beforeCode: trimmedRaw,
          afterCode: 'window.addEventListener("resize", handleResize);\nreturn () => window.removeEventListener("resize", handleResize);',
          triggerDay: 21,
          triggerUsers: 500,
          riskWeight: 0.12,
          costAmplifier: 0.6,
          category: 'Memory & Leaks',
        });
      }

      // Unbounded server collection (heuristic -> capped at likely)
      if (isServer && !fileHasMemBound) {
        const jsMem = codeLine.match(
          /^(?:export\s+)?(?:const|let|var)\s+(\w*(?:cache|logs|history|sessions|events|queue|store|messages|items)\w*)(?:\s*:[^=]+)?\s*=\s*(?:\[\]|new\s+Map\b|new\s+Set\b|\{\s*\})/i
        );
        const pyMem = isPython
          ? codeLine.match(/^(\w*(?:cache|logs|history|sessions|events|queue|store|messages|items)\w*)\s*=\s*(?:\[\s*\]|\{\s*\})/i)
          : null;
        const memMatch = jsMem || pyMem;
        if (memMatch) {
          const varName = memMatch[1];
          findings.push({
            id: makeFindingId('timebomb', 'TB-UNBOUNDED-MEMORY', file.path, lineNum, trimmedRaw),
            engine: 'timebomb',
            ruleId: 'TB-UNBOUNDED-MEMORY',
            title: `In-memory store "${varName}" grows without bound`,
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: 'windowed-heuristic',
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmedRaw,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
            whyItBreaks: `On Day 1 "${varName}" stays tiny. Under sustained traffic it accumulates indefinitely until the server hits Out-Of-Memory and crashes.`,
            whenItTriggers: 'Weeks after launch or under sustained traffic',
            fixSummary: `Cap "${varName}" with max length / TTL eviction or persist it in Redis or a database.`,
            beforeCode: trimmedRaw,
            afterCode: isPython
              ? `from collections import deque\n${varName} = deque(maxlen=1000)`
              : `${trimmedRaw}\nconst MAX_ENTRIES = 1000;\nif (${varName}.length >= MAX_ENTRIES) ${varName}.shift();`,
            triggerDay: 24,
            triggerUsers: 800,
            riskWeight: 0.24,
            costAmplifier: 1.4,
            category: 'Memory & Leaks',
          });
        }
      }

      // Shared mutable module-level user/cart/session global
      if (isServer && /^(?:export\s+)?let\s+(current\w*|active\w*|lastUser|loggedIn\w*|cart|sessionData)\b/i.test(codeLine.trim())) {
        const varName = codeLine.trim().match(/^let\s+(\w+)|^export\s+let\s+(\w+)/);
        const ident = varName?.[1] || varName?.[2] || 'currentUser';
        findings.push({
          id: makeFindingId('timebomb', 'TB-SHARED-USER-STATE', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-SHARED-USER-STATE',
          title: `Shared module variable "${ident}" risks cross-user data leaks`,
          severity: 'critical',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: `Invisible to one tester, but when two users hit the server simultaneously, User B overwrites "${ident}" inside User A's active request.`,
          whenItTriggers: 'First concurrent requests from 2+ users',
          fixSummary: 'Scope user/session state strictly inside each request handler.',
          beforeCode: trimmedRaw,
          afterCode: `// Inside route handler instead of module scope:\nconst ${ident} = req.auth.user;`,
          triggerDay: 2,
          triggerUsers: 25,
          riskWeight: 0.34,
          costAmplifier: 0.5,
          category: 'Concurrency',
        });
      }

      // Hardcoded calendar date & naive 24-hour DST math
      const hardDate = noComment.match(/\bnew\s+Date\(\s*['"](202[4-9])-(\d{2})-(\d{2})['"]\s*\)/);
      if (hardDate) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-HARDCODED-DATE', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-HARDCODED-DATE',
          title: `Hardcoded calendar date (${hardDate[1]}-${hardDate[2]}-${hardDate[3]})`,
          severity: 'medium',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'Cutoff and promo timestamps silently flip behavior once the date passes with zero runtime warnings.',
          whenItTriggers: `After ${hardDate[1]}-${hardDate[2]}-${hardDate[3]}`,
          fixSummary: 'Load expiry dates from configuration or database instead of literals.',
          beforeCode: trimmedRaw,
          afterCode: 'const cutoff = new Date(process.env.CAMPAIGN_END_ISO || Date.now() + 30 * 86400_000);',
          triggerDay: 30,
          triggerUsers: 1,
          riskWeight: 0.14,
          costAmplifier: 0.4,
          category: 'Dates & Time',
        });
      }

      if (/\b86400000\b|\b24\s*\*\s*60\s*\*\s*60\s*\*\s*1000\b/.test(codeLine) && !/\b(cache|ttl|cookie|maxAge|expiresIn)\b/i.test(noComment)) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-DST-MATH', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-DST-MATH',
          title: 'Day calculation assumes every day is exactly 24 hours',
          severity: 'low',
          confidence: 'advisory',
          isHygiene: true,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'During Daylight Saving Time transitions, local days span 23 or 25 hours, shifting streaks or billing dates by a day.',
          whenItTriggers: 'Spring/fall DST transitions',
          fixSummary: 'Use UTC calendar helpers (setUTCDate) for date arithmetic.',
          beforeCode: trimmedRaw,
          afterCode: 'const nextDay = new Date(date);\nnextDay.setUTCDate(nextDay.getUTCDate() + 1);',
          triggerDay: 60,
          triggerUsers: 100,
          riskWeight: 0.06,
          costAmplifier: 0.2,
          category: 'Dates & Time',
        });
      }

      // Wildcard CORS in server code
      if (isServer && (/\bcors\(\s*\)/.test(codeLine) || /origin\s*:\s*['"]\*['"]/.test(noComment) || /Access-Control-Allow-Origin['"],\s*['"]\*['"]/.test(noComment))) {
        findings.push({
          id: makeFindingId('timebomb', 'TB-WILDCARD-CORS', file.path, lineNum, trimmedRaw),
          engine: 'timebomb',
          ruleId: 'TB-WILDCARD-CORS',
          title: 'Wide-open CORS allows any origin to call backend',
          severity: 'medium',
          confidence: 'confirmed',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum, 1),
          whyItBreaks: 'Permitting every origin simplifies local testing but lets arbitrary third-party websites call your API once deployed.',
          whenItTriggers: 'Upon public deployment',
          fixSummary: 'Restrict CORS origins to your deployed frontend domain via ALLOWED_ORIGIN.',
          beforeCode: trimmedRaw,
          afterCode: 'app.use(cors({ origin: process.env.ALLOWED_ORIGIN?.split(",") || ["http://localhost:5173"] }));',
          triggerDay: 10,
          triggerUsers: 200,
          riskWeight: 0.14,
          costAmplifier: 1.2,
          category: 'Resilience',
        });
      }
    }
    } catch {
      // Malformed user file — skip safely without crashing the scan
    }
  }

  return {
    findings: rawFindings.map(enrichTimeFinding),
    discoveredEndpoints: Array.from(endpoints).sort().slice(0, 12),
  };
}

export function computeTimelineProjection(
  activeTimeBombs: Finding[],
  params: SimulationParams
): TimelinePoint[] {
  const horizonDays = params.horizonDays === 1 || params.horizonDays === 7 || params.horizonDays === 30 || params.horizonDays === 90
    ? params.horizonDays
    : 30;
  const targetUsers = clampFiniteNonNegative(params.dailyUsers, 0, 10_000_000);
  const callsPerUser = clampFiniteNonNegative(params.requestsPerUser, 0, 10_000);
  const costPer1k = clampFiniteNonNegative(params.costPerThousandCalls, 0, 10_000);

  const milestones =
    horizonDays === 1
      ? [0.1, 0.25, 0.5, 0.75, 1]
      : horizonDays === 7
        ? [1, 2, 3, 5, 7]
        : horizonDays === 30
          ? [1, 3, 7, 14, 21, 30]
          : [1, 7, 14, 30, 60, 90];

  const baseWeight = activeTimeBombs.reduce((sum, f) => sum + clampFiniteNonNegative(f.riskWeight ?? 0.1, 0.1, 1), 0);
  const maxCostAmp = activeTimeBombs.reduce(
    (sum, f) => sum + Math.max(0, clampFiniteNonNegative(f.costAmplifier ?? 0.5, 0.5, 10) - 0.5),
    0
  );

  return milestones.map((day) => {
    const progress = Math.max(0, Math.min(1, day / Math.max(1, horizonDays)));
    const growthFactor = 0.15 + 0.85 * Math.pow(progress, 0.85);
    const dailyUsers = targetUsers === 0 ? 0 : Math.max(1, Math.round(targetUsers * growthFactor));
    const dailyRequests = Math.round(dailyUsers * callsPerUser);

    const triggered = activeTimeBombs.filter(
      (f) => (f.triggerDay ?? 14) <= day || (dailyUsers > 0 && (f.triggerUsers ?? 100) <= dailyUsers)
    );

    const scaleFactor = dailyUsers === 0 ? 0 : Math.log10(dailyUsers + 10) / 3.2;
    const rawRisk =
      (baseWeight * 0.45 + triggered.reduce((s, f) => s + clampFiniteNonNegative(f.riskWeight ?? 0.1, 0.1, 1), 0) * 0.9) *
      scaleFactor;
    const computedRisk =
      activeTimeBombs.length === 0 || dailyUsers === 0
        ? 0
        : Math.min(96, Math.round((1 - Math.exp(-rawRisk)) * 100));
    const failureProbability = Number.isFinite(computedRisk) ? Math.max(0, computedRisk) : 0;

    const wastedRatio = Math.min(
      3.5,
      maxCostAmp * 0.16 * (triggered.length / Math.max(1, activeTimeBombs.length))
    );
    const dailyBaseCost = (dailyRequests / 1000) * costPer1k;
    const rawWaste =
      activeTimeBombs.length === 0 || dailyUsers === 0 || callsPerUser === 0 || costPer1k === 0
        ? 0
        : dailyBaseCost * wastedRatio * Math.max(1, day * 0.55);
    const estimatedWastedUsd = Number.isFinite(rawWaste) ? Number(Math.max(0, rawWaste).toFixed(2)) : 0;

    const label = day < 1 ? `${Math.round(day * 24)}h` : `Day ${day}`;
    return {
      day,
      label,
      dailyUsers,
      dailyRequests,
      failureProbability,
      estimatedWastedUsd,
      activeBombs: triggered.length,
    };
  });
}
