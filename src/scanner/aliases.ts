/**
 * Versioned import alias, stdlib exclusion, and honest-scope tables used by GhostClock.
 * Verify suggested package names against the target lockfile or registry before installing.
 */
export const ALIAS_TABLE_VERSION = '2026.12';
export const ALIAS_TABLE_LAST_REVIEWED = '2026-12-26';
export const ALIAS_TABLE_NOTE = 'Check package names in your lockfile or registry before installing.';

export const NODE_BUILTINS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console',
  'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain',
  'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector',
  'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode',
  'querystring', 'readline', 'repl', 'stream', 'stream/promises', 'string_decoder',
  'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url',
  'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

export const PYTHON_STDLIB = new Set([
  'abc', 'argparse', 'asyncio', 'base64', 'collections', 'concurrent',
  'contextlib', 'copy', 'csv', 'dataclasses', 'datetime', 'decimal',
  'enum', 'functools', 'glob', 'hashlib', 'hmac', 'html', 'http',
  'importlib', 'inspect', 'io', 'itertools', 'json', 'logging',
  'math', 'mimetypes', 'multiprocessing', 'operator', 'os', 'pathlib',
  'pickle', 'platform', 'pprint', 'queue', 'random', 're', 'secrets',
  'shutil', 'signal', 'socket', 'sqlite3', 'ssl', 'statistics', 'string',
  'subprocess', 'sys', 'tempfile', 'textwrap', 'threading', 'time',
  'traceback', 'typing', 'unittest', 'urllib', 'uuid', 'warnings', 'xml', 'zipfile',
]);

export const PYTHON_IMPORT_ALIASES: Record<string, string> = {
  cv2: 'opencv-python',
  pil: 'Pillow',
  sklearn: 'scikit-learn',
  yaml: 'PyYAML',
  dotenv: 'python-dotenv',
  bs4: 'beautifulsoup4',
  jwt: 'PyJWT',
  dateutil: 'python-dateutil',
  serial: 'pyserial',
  crypto: 'pycryptodome',
  wx: 'wxPython',
  dns: 'dnspython',
};

export const PYTHON_NAMESPACE_ALIASES: Record<string, string> = {
  'google.genai': 'google-genai',
  'google.cloud': 'google-cloud-core',
  'google.auth': 'google-auth',
  'azure.identity': 'azure-identity',
  'azure.storage': 'azure-storage-blob',
};

export const IGNORED_ENV_KEYS = new Set([
  'NODE_ENV', 'MODE', 'DEV', 'PROD', 'SSR', 'BASE_URL', 'PWD', 'HOME', 'PATH', 'CI', 'TZ',
]);

export const KNOWN_BLIND_SPOTS: string[] = [
  'Live out-of-memory (OOM) kills, deadlocks, and runtime race conditions',
  'Database slow queries, missing indexes, and ORM query plans',
  'Login/permission logic (auth, IDOR) and business-logic bugs',
  'Old secrets hidden in Git history or supply-chain package tampering',
  'Dynamic eval(), reflection, and runtime-computed imports',
  'Real API rate limits, cloud bills, and seeded staging data',
];

export const WHAT_CANNOT_PROVE_ITEMS: { area: string; nextStep: string }[] = [
  { area: 'Out-of-memory & soak leaks', nextStep: 'Run k6-load-test.js soak stage against staging with memory alerts' },
  { area: 'SQL query plans & deadlocks', nextStep: 'Enable DB slow-query logging and run EXPLAIN ANALYZE' },
  { area: 'Auth / IDOR & deep taint flows', nextStep: 'Run Semgrep / CodeQL in CI plus manual permission review' },
  { area: 'Git-history secrets & supply chain', nextStep: 'Run gitleaks + npm audit / pip-audit in CI' },
  { area: 'Live cloud spend & rate limits', nextStep: 'Set hard provider billing caps and rate-limit middleware' },
];

export const SCOPE_DISCLAIMER =
  'GhostClock is a browser-only pre-launch triage tool — not a replacement for Semgrep/CodeQL, database profilers, or live k6 load tests. Chart numbers are modeled estimates.';

export const PLAIN_SEVERITY_LABELS = {
  critical: 'Fix first',
  high: 'Fix soon',
  medium: 'Good to fix',
  low: 'Tidy-up',
} as const;

export const PLAIN_ENGINE_LABELS = {
  envghost: {
    name: 'Setup Check',
    subtitle: 'Will this run on a teammate’s laptop?',
  },
  timebomb: {
    name: 'Future Bugs',
    subtitle: 'Will this break later under traffic or cost?',
  },
} as const;
