import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { SAMPLE_PROJECTS, sampleToIngestResult } from '../src/data/samples';
import {
  fingerprintSnippetLanguage,
  hasUnsafePath,
  ingestPaste,
  ingestRawMap,
  ingestZip,
} from '../src/scanner/ingest';
import { lexSource } from '../src/scanner/lexer';
import { computeScanDelta, scanProject } from '../src/scanner/scanProject';
import { computeTimelineProjection } from '../src/scanner/timeBomb';
import {
  EXPORT_SCHEMA_VERSION,
  generateCiWorkflow,
  generateEnvExample,
  generateJsonReport,
  generateK6Script,
  generatePrChecklist,
  generateSarifReport,
  generateSetupGuide,
} from '../src/scanner/exporters';
import {
  DEFAULT_SIM_PARAMS,
  selectActiveFindings,
  selectHygieneFindings,
  selectSummaryCounts,
} from '../src/state/selectors';
import {
  safeStorageClearPrefix,
  safeStorageGet,
  safeStorageSet,
  sanitizeExportFilename,
  scanTextForSecrets,
} from '../src/utils/safeBrowser';

async function runTests() {
  let passed = 0;
  const check = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        console.log(`PASS  ${name}`);
        passed++;
      });

  // 1. Sample fixtures manifest validity & CleanStarter zero-critical guarantee
  await check('Built-in sample manifests are valid and CleanStarter has 0 active issues', () => {
    for (const s of SAMPLE_PROJECTS) {
      if (s.rawFiles['package.json']) {
        const parsed = JSON.parse(s.rawFiles['package.json']);
        assert.ok(parsed.name, `${s.id} package.json missing name`);
      }
      assert.ok(!JSON.stringify(s.rawFiles).includes("fron '"), `${s.id} contains typo "fron '"`);
    }

    const clean = SAMPLE_PROJECTS.find((s) => s.id === 'clean-starter')!;
    const report = scanProject(sampleToIngestResult(clean));
    const active = selectActiveFindings(report, new Set(), false);
    const hygiene = selectHygieneFindings(report, new Set(), false);
    const counts = selectSummaryCounts(report, active, hygiene, new Set());
    assert.equal(active.length, 0, `Expected 0 active in CleanStarter, got: ${active.map((f) => f.ruleId).join(', ')}`);
    assert.equal(counts.totalActive, 0);
  });

  // 2. VibeShop deterministic coverage & exact counts
  await check('VibeShop detects expected Setup Check + Future Bugs issues with exact sums', () => {
    const vibe = SAMPLE_PROJECTS.find((s) => s.id === 'vibeshop-api')!;
    const report = scanProject(sampleToIngestResult(vibe));
    const rules = new Set(report.findings.map((f) => f.ruleId));

    for (const expected of [
      'EG-MISSING-DEP',
      'EG-ENV-UNDOCUMENTED',
      'EG-LOCAL-PATH',
      'EG-CLIENT-SECRET-ENV',
      'EG-LOCALHOST',
      'EG-GITIGNORE-ENV',
      'TB-SHARED-USER-STATE',
      'TB-UNBOUNDED-MEMORY',
      'TB-RETRY-STORM',
      'TB-N-PLUS-ONE',
      'TB-EFFECT-LOOP',
      'TB-INTERVAL-LEAK',
      'TB-HARDCODED-DATE',
      'TB-WILDCARD-CORS',
      'TB-UNSAFE-JSON',
    ]) {
      assert.ok(rules.has(expected), `Missing expected rule ${expected}`);
    }

    const active = selectActiveFindings(report, new Set(), false);
    const hygiene = selectHygieneFindings(report, new Set(), false);
    const counts = selectSummaryCounts(report, active, hygiene, new Set());
    assert.equal(counts.envGhost + counts.timeBomb, active.length);
  });

  // 3. StudyBuddy Python alias + bundled .env + LLM cap
  await check('StudyBuddy triggers Python deps, bundled .env, google-genai alias, and LLM cap', () => {
    const study = SAMPLE_PROJECTS.find((s) => s.id === 'studybuddy-ai')!;
    const report = scanProject(sampleToIngestResult(study));
    const rules = new Set(report.findings.map((f) => f.ruleId));
    assert.ok(rules.has('EG-ENV-INCLUDED'));
    assert.ok(rules.has('EG-MISSING-PY-DEP'));
    assert.ok(rules.has('TB-PY-TIMEOUT'));
    assert.ok(rules.has('TB-UNCAPPED-LLM'));
    assert.ok(report.missingPythonPackages.includes('google-genai'));
  });

  // 4. Corrupt / empty ZIP recovery
  await check('Corrupt and empty ZIP uploads throw friendly actionable errors', async () => {
    const junk = new TextEncoder().encode('this is not a zip file').buffer;
    await assert.rejects(() => ingestZip(junk, 'fake.zip'), /corrupt|truncated|not a real ZIP/i);
    await assert.rejects(() => ingestZip(new ArrayBuffer(0), 'empty.zip'), /empty/i);
  });

  // 5. Wrapped ZIP + dotfiles + path traversal guard verification
  await check('ingestZip strips wrapper dir, preserves dotfiles, and hasUnsafePath blocks traversal', async () => {
    assert.equal(hasUnsafePath('../evil/escape.ts'), true);
    assert.equal(hasUnsafePath('/etc/passwd'), true);
    assert.equal(hasUnsafePath('src/file\u0000.ts'), true);
    assert.equal(hasUnsafePath('a/'.repeat(30) + 'file.ts'), true);
    assert.equal(hasUnsafePath('my-repo-main/src/app.ts'), false);

    const zip = new JSZip();
    zip.file('my-repo-main/package.json', '{"name":"demo","scripts":{"dev":"vite"}}');
    zip.file('my-repo-main/.env', 'SECRET_TOKEN=sk-test12345678901234567890');
    zip.file('my-repo-main/.env.example', 'API_KEY=placeholder\n');
    zip.file('my-repo-main/.gitignore', '.env\n');
    zip.file('my-repo-main/.nvmrc', '20\n');
    zip.file('my-repo-main/Dockerfile', 'FROM node:20\nUSER root\n');
    zip.file('my-repo-main/node_modules/pkg/index.js', 'module.exports = {};');

    const buffer = await zip.generateAsync({ type: 'arraybuffer' });
    const ingested = await ingestZip(buffer, 'my-repo-main.zip');
    assert.equal(ingested.strippedWrapperDir, 'my-repo-main/');
    const paths = new Set(ingested.files.map((f) => f.path));
    assert.ok(paths.has('.env'));
    assert.ok(paths.has('.env.example'));
    assert.ok(paths.has('.nvmrc'));
    assert.ok(!paths.has('node_modules/pkg/index.js'));

    const report = scanProject(ingested);
    assert.equal(report.coverage.skippedByReason.ignored_dir, 1);
    assert.ok(report.findings.some((f) => f.ruleId === 'EG-DOCKER-ROOT'));
  });

  // 6. BOM & CRLF normalization + malformed JS/JSON resilience
  await check('BOM/CRLF are normalized and malformed user code does not crash scanning', () => {
    const messy = '\ufeffconst x = "unclosed string\r\n{\r\n  JSON.parse(bad;\r\n';
    const ingested = ingestPaste('broken.ts', messy);
    assert.equal(ingested.bomStrippedCount, 1);
    assert.equal(ingested.crlfNormalizedCount, 1);
    const report = scanProject(ingested);
    assert.ok(report.coverage.filesScanned === 1);

    const badPkg = ingestRawMap('bad-pkg', 'test', {
      'package.json': '{ "name": "oops", }',
    });
    const badReport = scanProject(badPkg);
    assert.ok(badReport.findings.some((f) => f.ruleId === 'EG-PKG-SYNTAX'));
  });

  // 7. Accuracy: parameterized vs string-concatenated SQL, placeholder secrets, inline ignore, circular imports
  await check('Accuracy rules distinguish parameterized SQL, placeholders, suppressions, and cycles', () => {
    const repo = ingestRawMap('accuracy-repo', 'test', {
      'package.json': '{"name":"acc","scripts":{"dev":"vite"},"engines":{"node":">=20"}}',
      'a.ts': `import { b } from './b';\nexport const a = () => b();\n`,
      'b.ts': `import { a } from './a';\nexport const b = () => a();\n`,
      'db.ts': [
        'const safe = db.query("SELECT * FROM users WHERE id = $1", [id]);',
        'const bad = db.query(`SELECT * FROM users WHERE id = ${id}`);',
        'const fakeKey = "sk-example_placeholder_123456789012";',
        '// ghostclock-ignore EG-UNSAFE-HTML -- trusted static banner',
        'el.innerHTML = banner;',
      ].join('\n'),
    });
    const report = scanProject(repo);
    const sqlHits = report.findings.filter((f) => f.ruleId === 'EG-SQL-INTERP');
    assert.equal(sqlHits.length, 1, 'Only string-interpolated SQL should flag, not parameterized $1');
    assert.ok(!report.findings.some((f) => f.ruleId === 'EG-HARDCODED-SECRET'), 'Placeholder secret must be suppressed');
    assert.ok(!report.findings.some((f) => f.ruleId === 'EG-UNSAFE-HTML'), 'Inline ghostclock-ignore must suppress HTML smell');
    assert.equal(report.suppressed.length, 1);
    assert.ok(report.circularImports.length >= 1, 'Expected circular import cycle detection');
  });

  // 8. Polyglot Tier 3 fallback & unsupported stack notice
  await check('Go/Rust repo triggers unsupported stack notice instead of misleading clean score', () => {
    const goRepo = ingestRawMap('go-svc', 'test', {
      'main.go': 'package main\nfunc main() {}\n',
      'handler.go': 'package main\nfunc handle() {}\n',
    });
    const report = scanProject(goRepo);
    assert.ok(report.coverage.unsupportedStackNotice, 'Expected honest unsupported stack notice');
    assert.equal(report.coverage.analysisTiers[3], 2);
  });

  // 9. Zero/negative/NaN slider math safety
  await check('Zero, negative, and NaN slider values produce finite non-negative projections', () => {
    const vibe = SAMPLE_PROJECTS.find((s) => s.id === 'vibeshop-api')!;
    const report = scanProject(sampleToIngestResult(vibe));
    const activeTb = report.findings.filter((f) => f.engine === 'timebomb' && !f.isHygiene);

    const zeroProj = computeTimelineProjection(activeTb, {
      horizonDays: 30,
      dailyUsers: 0,
      requestsPerUser: 0,
      costPerThousandCalls: 0,
    });
    for (const pt of zeroProj) {
      assert.ok(Number.isFinite(pt.failureProbability) && pt.failureProbability === 0);
      assert.ok(Number.isFinite(pt.estimatedWastedUsd) && pt.estimatedWastedUsd === 0);
    }

    const weirdProj = computeTimelineProjection(activeTb, {
      horizonDays: 30,
      dailyUsers: -500,
      requestsPerUser: Number.NaN,
      costPerThousandCalls: Number.POSITIVE_INFINITY,
    });
    for (const pt of weirdProj) {
      assert.ok(Number.isFinite(pt.failureProbability) && pt.failureProbability >= 0);
      assert.ok(Number.isFinite(pt.estimatedWastedUsd) && pt.estimatedWastedUsd >= 0);
    }
  });

  // 10. safeStorage fallback & filename sanitization & pre-export secret scan
  await check('Safe browser helpers work without window, sanitize filenames, and detect leaked secrets', () => {
    safeStorageSet('gc_test_k', 'v1');
    assert.equal(safeStorageGet('gc_test_k'), 'v1');
    safeStorageClearPrefix('gc_test_');
    assert.equal(safeStorageGet('gc_test_k'), null);

    assert.equal(sanitizeExportFilename('.env.example'), '.env.example');
    assert.equal(sanitizeExportFilename('bad/name:here?.json'), 'bad_name_here_.json');

    const warnings = scanTextForSecrets('API_KEY=sk-live123456789012345678901234');
    assert.ok(warnings.length >= 1, 'Expected secret scanner warning on real-looking token');
  });

  // 11. Single-source-of-truth parity across dismiss/restore, JSON v2.2, SARIF 2.1.0, CI, k6, PR checklist, delta
  await check('Exports, SARIF 2.1.0, delta, and counts stay synchronized on dismiss/restore', () => {
    const vibe = SAMPLE_PROJECTS.find((s) => s.id === 'vibeshop-api')!;
    const clean = SAMPLE_PROJECTS.find((s) => s.id === 'clean-starter')!;
    const report = scanProject(sampleToIngestResult(vibe));
    const cleanReport = scanProject(sampleToIngestResult(clean));
    const delta = computeScanDelta(report, cleanReport)!;
    assert.ok(delta.fixed > 0 && delta.remaining === 0);

    const active = selectActiveFindings(report, new Set(), false);
    const hygiene = selectHygieneFindings(report, new Set(), false);
    const dismissed = new Set(active.slice(0, 3).map((f) => f.id));
    const afterActive = selectActiveFindings(report, dismissed, false);
    const afterHygiene = selectHygieneFindings(report, dismissed, false);
    const afterCounts = selectSummaryCounts(report, afterActive, afterHygiene, dismissed);
    const afterProj = computeTimelineProjection(
      afterActive.filter((f) => f.engine === 'timebomb'),
      DEFAULT_SIM_PARAMS
    );

    const guide = generateSetupGuide(report, afterActive, afterHygiene, afterCounts.dismissed, DEFAULT_SIM_PARAMS);
    assert.ok(guide.includes('What GhostClock Cannot Prove'));
    assert.ok(guide.includes(`**Dismissed:** ${dismissed.size}`));

    const json = JSON.parse(generateJsonReport(report, afterActive, afterHygiene, dismissed, DEFAULT_SIM_PARAMS, afterProj));
    assert.equal(json.schemaVersion, EXPORT_SCHEMA_VERSION);
    assert.equal(json.activeFindings.length, afterActive.length);
    assert.equal(json.dismissedCount, dismissed.size);

    const sarif = JSON.parse(generateSarifReport(report, afterActive, afterHygiene, dismissed));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'GhostClock');
    assert.equal(sarif.runs[0].results.length, afterActive.length + afterHygiene.length);

    const k6 = generateK6Script(report, DEFAULT_SIM_PARAMS);
    assert.ok(k6.includes('soakStages') && k6.includes('RATE-LIMIT / BILLING CIRCUIT BREAKER'));

    const ci = generateCiWorkflow();
    assert.ok(ci.includes('permissions:') && ci.includes('contents: read'));

    const envOut = generateEnvExample(report);
    assert.ok(envOut.includes('STRIPE_SECRET_KEY') && envOut.includes('Do NOT overwrite'));

    const checklist = generatePrChecklist(report, afterActive);
    assert.ok(checklist.includes('- [ ]'));
  });

  // 12. Paste fingerprinting across polyglot languages & manual override
  await check('Paste fingerprinting detects polyglot snippets and respects manual override', () => {
    assert.equal(fingerprintSnippetLanguage('package main\nfunc main() { fmt.Println("hi") }'), 'Go');
    assert.equal(fingerprintSnippetLanguage('fn main() {\n  let mut x = 1;\n  println!("{}", x);\n}'), 'Rust');
    assert.equal(fingerprintSnippetLanguage('public class App {\n  public static void main(String[] a) { System.out.println("x"); }\n}'), 'Java');
    assert.equal(fingerprintSnippetLanguage('#include <stdio.h>\nint main() { printf("hi"); }'), 'C/C++');
    assert.equal(fingerprintSnippetLanguage('using System;\nConsole.WriteLine("hi");'), 'C#');
    assert.equal(fingerprintSnippetLanguage('<?php\necho "hi";'), 'PHP');
    assert.equal(fingerprintSnippetLanguage('def greet\n  puts "hi"\nend'), 'Ruby');
    assert.equal(fingerprintSnippetLanguage('SELECT id FROM users WHERE active = 1'), 'SQL');
    assert.equal(fingerprintSnippetLanguage('FROM node:20\nUSER root\nCMD ["node", "index.js"]'), 'Dockerfile');
    assert.equal(fingerprintSnippetLanguage('#!/usr/bin/env bash\necho hi'), 'Shell');
    assert.equal(fingerprintSnippetLanguage('{"name": "demo"}'), 'JSON');

    const overridden = ingestPaste('snippet.txt', 'print("hi")', '', 'Rust');
    assert.equal(overridden.files[0].language, 'Rust');
    assert.equal(overridden.files[0].supportTier, 'universal-fallback');
  });

  // 13. Universal Paste Rule Pack + C-style/SQL comment stripping line accuracy
  await check('Universal Paste Rule Pack maps 1-based lines accurately and sets universal-fallback tier', () => {
    const goCode = [
      'package main',
      '// const ignored = "sk-live12345678901234567890"',
      'func run() {',
      '  for {',
      '    http.Get("https://example.com")',
      '  }',
      '  exec.Command("sh", "-c", userInput)',
      '}',
    ].join('\n');
    const lexed = lexSource(goCode, 'Go');
    assert.equal(lexed.stringMaskedLines.length, goCode.split('\n').length);
    assert.ok(!lexed.stringMaskedLines[1].includes('sk-live'), 'Comment line must be masked');

    const report = scanProject(ingestPaste('snippet.txt', goCode));
    assert.equal(report.coverage.supportTier, 'universal-fallback');
    assert.ok(!report.findings.some((f) => f.ruleId === 'EG-HARDCODED-SECRET'), 'Commented secret must not fire');
    const loopHit = report.findings.find((f) => f.ruleId === 'TB-UNIVERSAL-LOOP');
    const execHit = report.findings.find((f) => f.ruleId === 'EG-UNIVERSAL-EXEC');
    assert.equal(loopHit?.line, 4);
    assert.equal(execHit?.line, 7);

    const sqlLex = lexSource('-- SELECT ${bad}\nSELECT * FROM users WHERE id = $1', 'SQL');
    assert.equal(sqlLex.stringMaskedLines.length, 2);
    assert.ok(!sqlLex.stringMaskedLines[0].includes('SELECT'));
  });

  // 14. Binary, minified, and huge paste guards
  await check('Binary, minified, and oversized pastes are safely guarded', () => {
    const binary = ingestPaste('blob.txt', 'abc\u0000def');
    assert.equal(binary.files.length, 0);
    assert.equal(binary.skipped[0]?.reason, 'binary');

    const minified = ingestPaste('bundle.js', 'const a=1;' + 'x'.repeat(11_000));
    assert.ok(minified.warnings.some((w) => /minified/i.test(w)));

    const huge = ingestPaste('big.ts', 'const x = 1;\n'.repeat(40_000));
    assert.equal(huge.truncated, true);
    assert.ok(huge.warnings.some((w) => /450 KB/i.test(w)));
  });

  console.log(`\nAll ${passed} GhostClock verification checks passed.`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
