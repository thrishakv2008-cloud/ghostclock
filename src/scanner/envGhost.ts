import type {
  AnalysisTier,
  DetectionScope,
  EnvVarRecord,
  Finding,
  FindingBucket,
  ScanCoverage,
  VirtualFile,
} from '../types/scanner';
import {
  ALIAS_TABLE_NOTE,
  IGNORED_ENV_KEYS,
  NODE_BUILTINS,
  PYTHON_IMPORT_ALIASES,
  PYTHON_NAMESPACE_ALIASES,
  PYTHON_STDLIB,
} from './aliases';
import { analyzeJsSource, getRealContextSnippet } from './astJs';
import { makeFindingId } from './hash';
import { lexSource } from './lexer';

function enrichEnvFinding(raw: Omit<Finding, 'analysisTier' | 'detectionScope' | 'accuracyTier' | 'bucket' | 'whyAccurate' | 'whyFalsePositive' | 'verificationLimit'> & Partial<Pick<Finding, 'analysisTier' | 'detectionScope' | 'accuracyTier' | 'bucket' | 'whyAccurate' | 'whyFalsePositive' | 'verificationLimit'>>): Finding {
  const isManifest = ['EG-PKG-SYNTAX', 'EG-ENV-INCLUDED', 'EG-MISSING-DEP', 'EG-ENV-UNDOCUMENTED', 'EG-GITIGNORE-ENV', 'EG-NO-NODE-PIN', 'EG-NO-START-SCRIPT', 'EG-NO-REQUIREMENTS'].includes(raw.ruleId);
  const analysisTier: AnalysisTier = raw.analysisTier ?? (raw.capability === 'unsupported' ? 3 : 1);
  const detectionScope: DetectionScope = raw.detectionScope ?? (isManifest ? 'manifest-check' : raw.capability === 'ast-backed' ? 'ast-or-token' : 'heuristic-smell');
  const accuracyTier = raw.accuracyTier ?? (raw.confidence === 'confirmed' ? 'verified-syntax-or-manifest' : raw.capability === 'ast-backed' ? 'scoped-flow' : 'heuristic-estimate');
  const bucket: FindingBucket = raw.bucket ?? (raw.category === 'Secrets' || raw.category === 'Security Smell' ? 'security' : raw.category === 'Manual Review' ? 'logic' : 'setup');
  return {
    ...raw,
    analysisTier,
    detectionScope,
    accuracyTier,
    bucket,
    whyAccurate: raw.whyAccurate ?? (isManifest ? 'Checked directly against your project manifests and source references.' : 'Matched outside comments and type-only lines.'),
    whyFalsePositive: raw.whyFalsePositive ?? (raw.confidence === 'confirmed' ? 'Rarely wrong unless this file is unused or replaced by a custom build script.' : 'Could be intentional for local-only demos or test scripts.'),
    verificationLimit: raw.verificationLimit ?? 'Static browser check only; confirm by running a fresh install on a second laptop.',
  };
}

function normalizePyName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

function parseEnvKeys(content: string): Set<string> {
  const keys = new Set<string>();
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/);
    if (match) keys.add(match[1]);
  }
  return keys;
}

function parsePyprojectDeps(content: string): Set<string> {
  const out = new Set<string>();
  const matches = content.matchAll(/["']([a-zA-Z0-9_.-]+)(?:\[[^\]]+\])?(?:[=<>!~].*?)?["']/g);
  for (const m of matches) {
    if (m[1]) out.add(normalizePyName(m[1]));
  }
  return out;
}

function getPackageRoot(specifier: string): string | null {
  if (
    !specifier ||
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('@/') ||
    specifier.startsWith('~/') ||
    specifier.startsWith('#') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('http://') ||
    specifier.startsWith('https://') ||
    specifier.startsWith('data:')
  ) {
    return null;
  }
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
}

function isLiveEnvFile(baseLower: string): boolean {
  if (
    baseLower === '.env.example' ||
    baseLower === '.env.sample' ||
    baseLower === '.env.template' ||
    baseLower === '.env.schema'
  ) {
    return false;
  }
  return baseLower === '.env' || baseLower.startsWith('.env.');
}

function isExampleEnvFile(baseLower: string): boolean {
  return (
    baseLower === '.env.example' ||
    baseLower === '.env.sample' ||
    baseLower === '.env.template'
  );
}

function maskSecretValue(line: string): string {
  return line
    .replace(/(['"])(sk-[a-zA-Z0-9_-]{4})[a-zA-Z0-9_-]+\1/g, '$1$2••••••••$1')
    .replace(/(['"])(AIza[0-9A-Za-z_-]{4})[0-9A-Za-z_-]+\1/g, '$1$2••••••••$1')
    .replace(/(['"])((?:ghp|gho|ghu|ghs)_[0-9A-Za-z]{4})[0-9A-Za-z]+\1/g, '$1$2••••••••$1')
    .replace(/(['"])(AKIA[0-9A-Z]{4})[0-9A-Z]+\1/g, '$1$2••••••••$1')
    .replace(/(['"])(sk_(?:live|test)_[0-9A-Za-z]{4})[0-9A-Za-z]+\1/g, '$1$2••••••••$1');
}

export interface EnvGhostResult {
  findings: Finding[];
  envVars: EnvVarRecord[];
  discoveredPorts: number[];
  missingNpmPackages: string[];
  missingPythonPackages: string[];
}

export function runEnvGhost(files: VirtualFile[], coverage: ScanCoverage): EnvGhostResult {
  const rawFindings: Parameters<typeof enrichEnvFinding>[0][] = [];
  const findings = {
    push: (item: Parameters<typeof enrichEnvFinding>[0]) => rawFindings.push(item),
  };
  const envMap = new Map<string, EnvVarRecord>();
  const portSet = new Set<number>();
  const missingNpmSet = new Set<string>();
  const missingPySet = new Set<string>();

  const envExampleKeys = new Set<string>();
  const liveEnvKeys = new Set<string>();

  let pkgJson: {
    name?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    engines?: Record<string, string>;
  } | null = null;
  let pkgJsonRaw = '';
  let pkgJsonPath = 'package.json';
  let hasPkgJson = false;
  let hasValidPkgJson = false;
  let hasRuntimePin = false;

  let gitignoreContent = '';
  let hasGitignore = false;
  let hasPyManifest = false;
  const reqTxtPackages = new Set<string>();

  // Pass 1: Manifests and env templates (root or depth <= 2)
  for (const file of files) {
    const base = (file.path.split('/').pop() || file.path).toLowerCase();
    const depth = file.path.split('/').length;
    if (depth > 2) continue;

    if (isExampleEnvFile(base)) {
      parseEnvKeys(file.content).forEach((k) => envExampleKeys.add(k));
    } else if (isLiveEnvFile(base)) {
      parseEnvKeys(file.content).forEach((k) => liveEnvKeys.add(k));
    } else if (base === '.nvmrc' || base === '.node-version' || base === '.python-version') {
      hasRuntimePin = true;
    } else if (base === 'package.json' && !hasPkgJson) {
      hasPkgJson = true;
      pkgJsonPath = file.path;
      pkgJsonRaw = file.content;
      try {
        pkgJson = JSON.parse(file.content);
        hasValidPkgJson = true;
        if (pkgJson?.engines?.node || pkgJson?.engines?.npm) {
          hasRuntimePin = true;
        }
      } catch {
        const snippet = file.content.split('\n').slice(0, 6).join('\n');
        findings.push({
          id: makeFindingId('envghost', 'EG-PKG-SYNTAX', file.path, 1, snippet),
          engine: 'envghost',
          ruleId: 'EG-PKG-SYNTAX',
          title: 'package.json has a syntax error',
          severity: 'critical',
          confidence: 'confirmed',
          isHygiene: false,
          capability: 'ast-backed',
          file: file.path,
          line: 1,
          fileRole: file.role,
          snippet,
          contextSnippet: getRealContextSnippet(file.content.split('\n'), 1, 2),
          whyItBreaks: 'npm stops installing on every laptop when package.json is not valid JSON.',
          whenItTriggers: 'First npm install',
          fixSummary: 'Fix trailing commas, comments, or missing quotes in package.json.',
          beforeCode: snippet,
          afterCode: '// Fix JSON syntax (no trailing commas or comments) and re-run npm install',
          category: 'Runtime Setup',
        });
      }
    } else if (base === '.gitignore') {
      hasGitignore = true;
      gitignoreContent += '\n' + file.content;
    } else if (base === 'requirements.txt') {
      hasPyManifest = true;
      for (const raw of file.content.split('\n')) {
        const line = raw.trim().split('#')[0].trim();
        if (!line || line.startsWith('-')) continue;
        const pkg = line.split(/[=<>!~[\s]/)[0];
        if (pkg) reqTxtPackages.add(normalizePyName(pkg));
      }
    } else if (base === 'pyproject.toml') {
      hasPyManifest = true;
      parsePyprojectDeps(file.content).forEach((d) => reqTxtPackages.add(d));
    }
  }

  const declaredNpm = new Set<string>([
    ...Object.keys(pkgJson?.dependencies || {}),
    ...Object.keys(pkgJson?.devDependencies || {}),
    ...Object.keys(pkgJson?.peerDependencies || {}),
  ]);

  const localPyModules = new Set<string>();
  for (const f of files) {
    if (f.language === 'Python') {
      const base = (f.path.split('/').pop() || '').replace(/\.py$/i, '').toLowerCase();
      if (base && base !== '__init__') localPyModules.add(base);
      const topDir = f.path.split('/')[0]?.toLowerCase();
      if (topDir && f.path.includes('/')) localPyModules.add(topDir);
    }
  }

  const registerEnv = (name: string, file: VirtualFile, line: number) => {
    if (IGNORED_ENV_KEYS.has(name) || name.length < 2) return;
    const isClientPublic =
      name.startsWith('VITE_') || name.startsWith('NEXT_PUBLIC_') || name.startsWith('REACT_APP_');
    const existing = envMap.get(name);
    if (existing) {
      if (!existing.usages.some((u) => u.file === file.path && u.line === line)) {
        existing.usages.push({ file: file.path, line, role: file.role });
      }
    } else {
      envMap.set(name, {
        name,
        usages: [{ file: file.path, line, role: file.role }],
        inEnvExample: envExampleKeys.has(name),
        inLiveEnv: liveEnvKeys.has(name),
        isClientPublic,
      });
    }
  };

  // Pass 2: Source inspection (per-file try/catch so malformed user code never crashes)
  for (const file of files) {
    try {
    const baseLower = (file.path.split('/').pop() || file.path).toLowerCase();
    const isJsFamily = ['TypeScript', 'TSX', 'JavaScript', 'JSX'].includes(file.language);
    const isPython = file.language === 'Python';
    const isDockerfile = file.language === 'Dockerfile';
    const isTestOrFixture = file.role === 'test' || file.role === 'fixture';
    const isDocs = file.role === 'docs';

    // Bundled live .env* file (deterministic manifest fact -> confirmed)
    if (isLiveEnvFile(baseLower)) {
      const redactedPreview =
        file.content
          .split('\n')
          .filter((l) => l.trim() && !l.trim().startsWith('#'))
          .slice(0, 4)
          .map((l) => l.replace(/=.+/, '=<redacted>'))
          .join('\n') || `${file.path} (empty env file)`;

      findings.push({
        id: makeFindingId('envghost', 'EG-ENV-INCLUDED', file.path, 1, file.path),
        engine: 'envghost',
        ruleId: 'EG-ENV-INCLUDED',
        title: `Live secret file included (${file.path})`,
        severity: 'critical',
        confidence: 'confirmed',
        isHygiene: false,
        capability: 'windowed-heuristic',
        file: file.path,
        line: 1,
        fileRole: file.role,
        snippet: redactedPreview,
        contextSnippet: redactedPreview,
        whyItBreaks: 'Zipping a real .env file shares your private keys with everyone who opens the folder.',
        whenItTriggers: 'When shared with teammates or pushed to Git',
        fixSummary: 'Delete live .env files before sharing, rotate exposed keys, and share .env.example instead.',
        beforeCode: redactedPreview,
        afterCode: '# Keep only placeholder keys in .env.example\nAPI_KEY="YOUR_API_KEY_HERE"\n\n# Add to .gitignore\n.env\n.env.*\n!.env.example',
        category: 'Secrets',
      });
      continue;
    }

    if (isDocs || (!isJsFamily && !isPython && !isDockerfile)) continue;

    // JS/TS AST-backed pass
    if (isJsFamily) {
      const js = analyzeJsSource(file.content, file.language);

      if (!isTestOrFixture) {
        for (const ev of js.envAccesses) {
          registerEnv(ev.name, file, ev.line);
        }

        // Dynamic / ambiguous constructs surfaced honestly as advisory manual review
        for (const dc of js.dynamicConstructs) {
          const titleMap = {
            eval: 'Dynamic eval() detected — manual review required',
            new_function: 'Dynamic new Function() detected — manual review required',
            dynamic_import: 'Runtime-computed dynamic import() cannot be checked statically',
            computed_env: 'Computed environment lookup (env[key]) cannot be verified against .env.example',
          };
          findings.push({
            id: makeFindingId('envghost', 'EG-DYNAMIC-REVIEW', file.path, dc.line, `${dc.kind}:${dc.rawLine}`),
            engine: 'envghost',
            ruleId: 'EG-DYNAMIC-REVIEW',
            title: titleMap[dc.kind],
            severity: 'low',
            confidence: 'advisory',
            isHygiene: true,
            capability: 'ast-backed',
            file: file.path,
            line: dc.line,
            fileRole: file.role,
            snippet: dc.rawLine,
            contextSnippet: getRealContextSnippet(js.lexed.rawLines, dc.line),
            whyItBreaks: 'Static analyzers cannot resolve runtime-computed keys, modules, or evaluated strings without executing your code.',
            whenItTriggers: 'Manual code review / security audit',
            fixSummary: 'Replace with explicit static references or document expected keys manually.',
            beforeCode: dc.rawLine,
            afterCode: '// Prefer explicit static lookup/import where possible\n' + dc.rawLine,
            category: 'Manual Review',
          });
        }

        // Check npm imports against package.json
        if (hasValidPkgJson && file.role !== 'config') {
          for (const imp of js.imports) {
            if (imp.isTypeOnly) continue;
            const pkg = getPackageRoot(imp.specifier);
            if (!pkg) continue;
            if (NODE_BUILTINS.has(pkg) || NODE_BUILTINS.has(pkg.split('/')[0])) continue;
            if (declaredNpm.has(pkg)) continue;
            if (!missingNpmSet.has(pkg)) {
              missingNpmSet.add(pkg);
              findings.push({
                id: makeFindingId('envghost', 'EG-MISSING-DEP', file.path, imp.line, pkg),
                engine: 'envghost',
                ruleId: 'EG-MISSING-DEP',
                title: `Package "${pkg}" imported but missing from package.json`,
                severity: 'critical',
                confidence: 'confirmed',
                isHygiene: false,
                capability: 'ast-backed',
                file: file.path,
                line: imp.line,
                fileRole: file.role,
                snippet: imp.rawLine,
                contextSnippet: getRealContextSnippet(js.lexed.rawLines, imp.line),
                whyItBreaks: `"${pkg}" is imported in code but absent from dependencies, devDependencies, and peerDependencies in ${pkgJsonPath}. Fresh installs fail with MODULE_NOT_FOUND.`,
                whenItTriggers: 'First npm install on a teammate laptop',
                fixSummary: `Install "${pkg}" so package.json records it explicitly.`,
                beforeCode: imp.rawLine,
                afterCode: `# Run in terminal:\nnpm install ${pkg}`,
                category: 'Dependencies',
              });
            }
          }
        }
      }
    }

    const lexed = lexSource(file.content, file.language);

    for (let idx = 0; idx < lexed.rawLines.length; idx++) {
      const lineNum = idx + 1;
      const rawLine = lexed.rawLines[idx];
      const noComment = lexed.stringMaskedLines[idx];
      const codeOnly = lexed.codeLines[idx];
      const trimmedRaw = rawLine.trim();

      if (!noComment.trim()) continue;

      // Python env accesses (windowed-heuristic)
      if (isPython && !isTestOrFixture) {
        const pyEnvRes = [
          /\bos\.environ(?:\.get)?\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
          /\bos\.environ\[\s*['"]([A-Z_][A-Z0-9_]*)['"]\s*\]/g,
          /\bos\.getenv\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g,
        ];
        for (const re of pyEnvRes) {
          let m: RegExpExecArray | null;
          while ((m = re.exec(noComment)) !== null) {
            registerEnv(m[1], file, lineNum);
          }
        }
      }

      // Hardcoded personal OS paths
      const pathMatch =
        noComment.match(/[A-Za-z]:\\+Users\\+[^'"`\s,)]+/)?.[0] ||
        noComment.match(/\/Users\/[a-zA-Z0-9._-]+\/[^'"`\s,)]*/)?.[0] ||
        noComment.match(/\/home\/[a-zA-Z0-9._-]+\/[^'"`\s,)]*/)?.[0];
      if (pathMatch && !isTestOrFixture) {
        findings.push({
          id: makeFindingId('envghost', 'EG-LOCAL-PATH', file.path, lineNum, trimmedRaw),
          engine: 'envghost',
          ruleId: 'EG-LOCAL-PATH',
          title: 'Hardcoded personal laptop path',
          severity: 'high',
          confidence: isJsFamily ? 'confirmed' : 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum),
          whyItBreaks: `"${pathMatch}" exists only on the original author's computer. Every other laptop and deployment container fails with File Not Found.`,
          whenItTriggers: 'First execution on another machine',
          fixSummary: 'Use relative paths derived from project root or configure the path via an environment variable.',
          beforeCode: trimmedRaw,
          afterCode: isPython
            ? 'from pathlib import Path\nDATA_DIR = Path(__file__).resolve().parent / "data"'
            : 'import path from "node:path";\nconst dataDir = path.join(process.cwd(), "data");',
          category: 'Portability',
        });
      }

      // Hardcoded localhost URL without env fallback
      const localMatch = noComment.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::(\d{2,5}))?/i);
      if (localMatch && !isTestOrFixture && file.role !== 'config' && !/\blisten\s*\(/.test(codeOnly)) {
        if (localMatch[1]) {
          const p = Number(localMatch[1]);
          if (p >= 80 && p <= 65535) portSet.add(p);
        }
        const hasFallback = /\|\||\?\?|process\.env|import\.meta\.env|os\.getenv|os\.environ/.test(noComment);
        if (!hasFallback) {
          findings.push({
            id: makeFindingId('envghost', 'EG-LOCALHOST', file.path, lineNum, trimmedRaw),
            engine: 'envghost',
            ruleId: 'EG-LOCALHOST',
            title: `Hardcoded localhost URL (${localMatch[0]})`,
            severity: 'medium',
            confidence: 'likely',
            isHygiene: false,
            capability: file.capability,
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: trimmedRaw,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum),
            whyItBreaks: `Outside the author's laptop, "${localMatch[0]}" points back to the visitor's own machine instead of your backend server.`,
            whenItTriggers: 'Remote teammates or deployed environments',
            fixSummary: 'Read the base URL from environment configuration and keep localhost strictly as a dev fallback.',
            beforeCode: trimmedRaw,
            afterCode: isPython
              ? `API_BASE_URL = os.getenv("API_BASE_URL", "${localMatch[0]}")`
              : `const apiBaseUrl = import.meta.env.VITE_API_URL || "${localMatch[0]}";`,
            category: 'Portability',
          });
        }
      }

      // Port discovery
      const listenMatch = noComment.match(/(?:\blisten\s*\(\s*|PORT\s*[:=]\s*|\bEXPOSE\s+)(\d{2,5})\b/i);
      if (listenMatch) {
        const p = Number(listenMatch[1]);
        if (p >= 80 && p <= 65535) portSet.add(p);
      }

      // High-confidence secret tokens (masked output, ignores obvious placeholders)
      const tokenRules: { label: string; re: RegExp }[] = [
        { label: 'OpenAI-style API key', re: /['"]sk-[a-zA-Z0-9_-]{18,}['"]/ },
        { label: 'Google API key', re: /['"]AIza[0-9A-Za-z_-]{20,}['"]/ },
        { label: 'GitHub token', re: /['"](?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}['"]/ },
        { label: 'AWS access key ID', re: /['"]AKIA[0-9A-Z]{16}['"]/ },
        { label: 'Stripe secret key', re: /['"]sk_(?:live|test)_[0-9A-Za-z]{16,}['"]/ },
      ];
      let secretMatched = false;
      for (const rule of tokenRules) {
        const hit = noComment.match(rule.re)?.[0];
        if (hit && !/example|placeholder|changeme|dummy|xxxx|your_|sample_|mock_|fake_|demo_|test_key|000000/i.test(hit)) {
          secretMatched = true;
          const masked = maskSecretValue(trimmedRaw);
          findings.push({
            id: makeFindingId('envghost', 'EG-HARDCODED-SECRET', file.path, lineNum, masked),
            engine: 'envghost',
            ruleId: 'EG-HARDCODED-SECRET',
            title: isTestOrFixture ? `Possible test token (${rule.label})` : `Hardcoded ${rule.label}`,
            severity: isTestOrFixture ? 'low' : 'critical',
            confidence: isTestOrFixture ? 'advisory' : 'confirmed',
            isHygiene: isTestOrFixture,
            capability: file.capability,
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: masked,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum).replace(trimmedRaw, masked),
            whyItBreaks: isTestOrFixture
              ? 'Looks like a token inside a test/fixture file — verify it is synthetic and never a real credential.'
              : 'Secrets embedded in source code leak immediately when zipped, shared, or committed, and trigger automated provider revocation.',
            whenItTriggers: isTestOrFixture ? 'If a real key was accidentally pasted into a test file' : 'Immediately on share or commit',
            fixSummary: 'Move the credential into a local .env file, reference it via environment variables, and rotate the exposed key.',
            whyFalsePositive: isTestOrFixture
              ? 'Test files often use realistic-looking fake strings.'
              : 'Confirm this string is not a synthetic example or documentation sample.',
            beforeCode: masked,
            afterCode: isPython
              ? 'API_KEY = os.environ["API_KEY"]'
              : 'const apiKey = process.env.API_KEY;\nif (!apiKey) throw new Error("Missing API_KEY");',
            category: 'Secrets',
          });
          break;
        }
      }

      // Quoted credential literal (ignores TS `password: string`)
      if (!secretMatched && !isTestOrFixture) {
        const credMatch = noComment.match(/\b(password|passwd|api_?secret|jwt_?secret|db_?pass)\s*[:=]\s*['"]([^'"]{6,})['"]/i);
        if (credMatch && !/example|placeholder|changeme|your_|xxx|dummy|redacted|mock|sample|fake|demo|000000/i.test(credMatch[2])) {
          const masked = trimmedRaw.replace(credMatch[2], '••••••••');
          findings.push({
            id: makeFindingId('envghost', 'EG-SECRET-LITERAL', file.path, lineNum, masked),
            engine: 'envghost',
            ruleId: 'EG-SECRET-LITERAL',
            title: `Hardcoded credential assigned to "${credMatch[1]}"`,
            severity: 'high',
            confidence: 'likely',
            isHygiene: false,
            capability: file.capability,
            file: file.path,
            line: lineNum,
            fileRole: file.role,
            snippet: masked,
            contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum).replace(trimmedRaw, masked),
            whyItBreaks: 'All environments share one static credential baked in code, exposing accounts if shared or pushed.',
            whenItTriggers: 'When shared in Git or deployed publicly',
            fixSummary: `Read ${credMatch[1].toUpperCase()} from environment variables instead of a literal string.`,
            beforeCode: masked,
            afterCode: isPython
              ? `${credMatch[1].toUpperCase()} = os.environ["${credMatch[1].toUpperCase()}"]`
              : `const ${credMatch[1]} = process.env.${credMatch[1].toUpperCase()};`,
            category: 'Secrets',
          });
        }
      }

      // Client-public env prefix wrapping secret-named variable
      const pubSecret = noComment.match(
        /\b((?:VITE|NEXT_PUBLIC|REACT_APP)_[A-Z0-9_]*(?:SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|API_KEY))\b/
      );
      if (pubSecret && !isTestOrFixture) {
        findings.push({
          id: makeFindingId('envghost', 'EG-CLIENT-SECRET-ENV', file.path, lineNum, pubSecret[1]),
          engine: 'envghost',
          ruleId: 'EG-CLIENT-SECRET-ENV',
          title: `Secret-named key exposed to browser (${pubSecret[1]})`,
          severity: 'critical',
          confidence: 'likely',
          isHygiene: false,
          capability: file.capability,
          file: file.path,
          line: lineNum,
          fileRole: file.role,
          snippet: trimmedRaw,
          contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum),
          whyItBreaks: `Variables prefixed with VITE_, NEXT_PUBLIC_, or REACT_APP_ are compiled directly into browser JavaScript where any visitor can inspect "${pubSecret[1]}".`,
          whenItTriggers: 'Every browser build / production deployment',
          fixSummary: 'Remove the public prefix, move the secret to server-only code, and proxy requests through your backend.',
          beforeCode: trimmedRaw,
          afterCode: `// Move to server route (drop public prefix):\nconst secret = process.env.${pubSecret[1].replace(/^(?:VITE|NEXT_PUBLIC|REACT_APP)_/, '')};`,
          category: 'Secrets',
        });
      }

      // Python imports checked against requirements.txt / pyproject.toml (heuristic -> capped at likely)
      if (isPython && hasPyManifest && !isTestOrFixture) {
        const pyMatch = noComment.match(
          /^\s*(?:from\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s+import\s+([a-zA-Z_][a-zA-Z0-9_]*)|import\s+([a-zA-Z_][a-zA-Z0-9_]*))/
        );
        if (pyMatch) {
          const fromMod = (pyMatch[1] || '').toLowerCase();
          const imported = (pyMatch[2] || '').toLowerCase();
          const directMod = (pyMatch[3] || '').toLowerCase();
          const mod = fromMod.split('.')[0] || directMod;

          if (mod && !PYTHON_STDLIB.has(mod) && !localPyModules.has(mod)) {
            const nsKey = `${fromMod}${imported ? `.${imported}` : ''}`;
            const nsMatch =
              PYTHON_NAMESPACE_ALIASES[fromMod] ||
              PYTHON_NAMESPACE_ALIASES[nsKey] ||
              PYTHON_IMPORT_ALIASES[mod];
            const pypiName = nsMatch || mod;
            const normPyPi = normalizePyName(pypiName);
            const normMod = normalizePyName(mod);

            if (
              !reqTxtPackages.has(normPyPi) &&
              !reqTxtPackages.has(normMod) &&
              !missingPySet.has(pypiName)
            ) {
              missingPySet.add(pypiName);
              findings.push({
                id: makeFindingId('envghost', 'EG-MISSING-PY-DEP', file.path, lineNum, pypiName),
                engine: 'envghost',
                ruleId: 'EG-MISSING-PY-DEP',
                title: `Python package "${pypiName}" missing from requirements.txt`,
                severity: 'high',
                confidence: 'likely',
                isHygiene: false,
                capability: 'windowed-heuristic',
                file: file.path,
                line: lineNum,
                fileRole: file.role,
                snippet: trimmedRaw,
                contextSnippet: getRealContextSnippet(lexed.rawLines, lineNum),
                whyItBreaks: `A fresh virtual environment installing from requirements.txt will raise ModuleNotFoundError: No module named '${fromMod || mod}'.`,
                whenItTriggers: 'Fresh venv setup on another laptop',
                fixSummary: `Add "${pypiName}" to requirements.txt or pyproject.toml. ${ALIAS_TABLE_NOTE}`,
                beforeCode: trimmedRaw,
                afterCode: `# Add to requirements.txt:\n${pypiName}`,
                category: 'Dependencies',
              });
            }
          }
        }
      }
    }
    } catch {
      // Malformed user file — skip safely without crashing the scan
    }
  }

  // Pass 3: Cross-file undocumented env vars (deterministic manifest cross-reference)
  for (const envVar of envMap.values()) {
    if (!envVar.inEnvExample) {
      const first = envVar.usages[0];
      const looksRequired =
        envVar.isClientPublic || /KEY|SECRET|TOKEN|URL|URI|DATABASE|PASSWORD/i.test(envVar.name);
      const refFile = files.find((f) => f.path === first.file);
      const refSnippet = refFile
        ? getRealContextSnippet(refFile.content.split('\n'), first.line, 1)
        : undefined;
      findings.push({
        id: makeFindingId('envghost', 'EG-ENV-UNDOCUMENTED', first.file, first.line, envVar.name),
        engine: 'envghost',
        ruleId: 'EG-ENV-UNDOCUMENTED',
        title: `Undocumented environment variable: ${envVar.name}`,
        severity: looksRequired ? 'high' : 'medium',
        confidence: 'confirmed',
        isHygiene: false,
        capability: refFile?.capability ?? 'ast-backed',
        file: first.file,
        line: first.line,
        fileRole: first.role,
        snippet: `Referenced in ${envVar.usages.length} location${envVar.usages.length === 1 ? '' : 's'} (${envVar.usages.slice(0, 2).map((u) => `${u.file}:${u.line}`).join(', ')})`,
        contextSnippet: refSnippet,
        whyItBreaks: envExampleKeys.size > 0
          ? `"${envVar.name}" is read in source code but missing from .env.example. Teammates only discover it after startup fails.`
          : `"${envVar.name}" is read in source code and the project has no .env.example template at all.`,
        whenItTriggers: 'First startup on a clean environment',
        fixSummary: `Document ${envVar.name} inside .env.example with a safe placeholder value.`,
        beforeCode: `# .env.example (currently missing ${envVar.name})`,
        afterCode: `${envVar.name}="YOUR_${envVar.name}_HERE"`,
        category: 'Environment',
      });
    }
  }

  // .gitignore check for .env protection
  if (envMap.size > 0 || coverage.manifestsDetected.some((m) => m.toLowerCase().includes('.env'))) {
    const ignoresEnv = /(^|\n)\s*\.env(\*|\s|$)/m.test(gitignoreContent);
    if (!hasGitignore || !ignoresEnv) {
      const fileLabel = hasGitignore ? '.gitignore' : 'Project Root';
      const existingGitignore = hasGitignore
        ? gitignoreContent.trim().split('\n').slice(0, 6).join('\n')
        : '# .gitignore not present';
      findings.push({
        id: makeFindingId('envghost', 'EG-GITIGNORE-ENV', fileLabel, 1, 'missing-.env-gitignore'),
        engine: 'envghost',
        ruleId: 'EG-GITIGNORE-ENV',
        title: '.env files are not excluded by .gitignore',
        severity: 'medium',
        confidence: 'confirmed',
        isHygiene: false,
        capability: 'windowed-heuristic',
        file: fileLabel,
        line: 1,
        fileRole: 'config',
        snippet: hasGitignore ? 'No .env entry in .gitignore' : 'No .gitignore manifest found',
        contextSnippet: existingGitignore,
        whyItBreaks: 'Once a teammate creates a local .env file, "git add ." can accidentally commit real API keys to a public repository.',
        whenItTriggers: 'First Git commit after setup',
        fixSummary: 'Add .env and .env.* to .gitignore while keeping .env.example tracked.',
        beforeCode: existingGitignore,
        afterCode: `${existingGitignore}\n.env\n.env.local\n.env.*\n!.env.example`,
        category: 'Secrets',
      });
    }
  }

  // Hygiene check: Missing Node version pin (demoted into Setup Hygiene!)
  if (hasValidPkgJson && !hasRuntimePin) {
    const realLines = pkgJsonRaw.split('\n');
    const previewLines = realLines.slice(0, Math.min(8, realLines.length)).join('\n');
    findings.push({
      id: makeFindingId('envghost', 'EG-NO-NODE-PIN', pkgJsonPath, 1, 'engines.node'),
      engine: 'envghost',
      ruleId: 'EG-NO-NODE-PIN',
      title: 'No Node.js version pinned (engines.node / .nvmrc)',
      severity: 'low',
      confidence: 'advisory',
      isHygiene: true,
      capability: 'windowed-heuristic',
      file: pkgJsonPath,
      line: 1,
      fileRole: 'config',
      snippet: 'Missing "engines.node" and .nvmrc',
      contextSnippet: getRealContextSnippet(realLines, 1, 3),
      whyItBreaks: 'Node 18, 20, and 22 differ in global fetch, --env-file, and ESM flags, which can cause machine-specific setup friction.',
      whenItTriggers: 'Across teammates running different Node versions',
      fixSummary: 'Add an "engines" field to package.json or commit a .nvmrc file.',
      beforeCode: previewLines,
      afterCode: `// Add inside ${pkgJsonPath}:\n"engines": { "node": ">=20.0.0" }`,
      category: 'Setup Hygiene',
    });
  }

  // Missing dev/start scripts
  if (hasValidPkgJson && pkgJson && !pkgJson.scripts?.start && !pkgJson.scripts?.dev) {
    const realLines = pkgJsonRaw.split('\n');
    const scriptsList = Object.keys(pkgJson.scripts || {}).join(', ') || 'none';
    findings.push({
      id: makeFindingId('envghost', 'EG-NO-START-SCRIPT', pkgJsonPath, 1, scriptsList),
      engine: 'envghost',
      ruleId: 'EG-NO-START-SCRIPT',
      title: 'No "dev" or "start" script in package.json',
      severity: 'medium',
      confidence: 'confirmed',
      isHygiene: false,
      capability: 'windowed-heuristic',
      file: pkgJsonPath,
      line: 1,
      fileRole: 'config',
      snippet: `Scripts present: ${scriptsList}`,
      contextSnippet: getRealContextSnippet(realLines, 1, 3),
      whyItBreaks: 'Both teammates and deployment hosts expect npm run dev or npm start to launch the app.',
      whenItTriggers: 'First handoff or deployment',
      fixSummary: 'Define clear "dev" and "start" scripts in package.json.',
      beforeCode: `"scripts": ${JSON.stringify(pkgJson.scripts || {})}`,
      afterCode: '"scripts": {\n  "dev": "vite",\n  "start": "node server.js"\n}',
      category: 'Runtime Setup',
    });
  }

  // Python files present without requirements.txt / pyproject.toml
  const hasPythonFiles = files.some((f) => f.language === 'Python' && f.role !== 'test');
  if (hasPythonFiles && !hasPyManifest) {
    findings.push({
      id: makeFindingId('envghost', 'EG-NO-REQUIREMENTS', 'Project Root', 1, 'no-requirements-txt'),
      engine: 'envghost',
      ruleId: 'EG-NO-REQUIREMENTS',
      title: 'Python source files found without requirements.txt or pyproject.toml',
      severity: 'high',
      confidence: 'confirmed',
      isHygiene: false,
      capability: 'windowed-heuristic',
      file: 'Project Root',
      line: 1,
      fileRole: 'config',
      snippet: 'Missing requirements.txt / pyproject.toml',
      whyItBreaks: 'Teammates have to guess every Python dependency manually after hitting ModuleNotFoundError crashes.',
      whenItTriggers: 'First Python virtual environment setup',
      fixSummary: 'Export installed packages with pip freeze > requirements.txt or add pyproject.toml.',
      beforeCode: '# Missing Python manifest',
      afterCode: 'pip freeze > requirements.txt',
      category: 'Dependencies',
    });
  }

  return {
    findings: rawFindings.map(enrichEnvFinding),
    envVars: Array.from(envMap.values()).sort(
      (a, b) => Number(a.inEnvExample) - Number(b.inEnvExample) || a.name.localeCompare(b.name)
    ),
    discoveredPorts: Array.from(portSet).sort((a, b) => a - b),
    missingNpmPackages: Array.from(missingNpmSet).sort(),
    missingPythonPackages: Array.from(missingPySet).sort(),
  };
}
