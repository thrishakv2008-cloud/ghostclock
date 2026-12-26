# GhostClock — Browser-Local Pre-Launch Blindspot & Scale Risk Scanner

GhostClock is a pre-launch static triage workbench for developers. It inspects uploaded `.zip` archives, selected folders, and pasted code snippets—plus optional project/environment files—to surface setup drift, configuration blind spots, code/logic smells, security exposure risks, and future scale pressure before you ship or hand off a project.

> **Scope & Limitations:** Browser-local static triage and pre-launch aid—not a compiler, type checker, formal verification engine, runtime sandbox, or replacement for CI checks, load testing, or security audits. It cannot execute code, compile every language, prove live runtime safety, verify database locks/auth/IDOR logic, or guarantee zero false positives or zero false negatives. Draft guidance and triage notes are unverified until checked by your own toolchain.

## Architecture

GhostClock uses a 100% browser-local architecture with zero backend servers, zero database dependencies, and zero required API keys:

1. **Client Workbench & State Layer (`src/App.tsx`, `src/components/*`, `src/state/selectors.ts`)**
   - Built with React 19, TypeScript, Vite, Tailwind CSS v4, JSZip, and `lucide-react`.
   - Keeps `activeFindings` as the single source of truth across KPI cards, filters, `Hidden: N` / false-positive controls, Day 1/7/30/90 projections, and export bundles.
   - Includes `ErrorBoundary.tsx`, `DropView.tsx`, `PasteModal.tsx`, `FindingDetail.tsx`, `ExportPanel.tsx`, `FilesCoverageView.tsx`, `TimeBombChart.tsx`, `Sidebar.tsx`, and `TopBar.tsx`.

2. **Deterministic Browser-Local Scanner Engine (`src/scanner/*`, `src/types/scanner.ts`, `src/utils/safeBrowser.ts`)**
   - **Ingestion & Normalization (`ingest.ts`, `safeBrowser.ts`, `hash.ts`):** Handles `.zip` archives (including wrapped/corrupt/truncated archive guards), folder selections, and pasted snippets with BOM/CRLF normalization, truncation limits, and `scanId` cancellation on sample switches or resets.
   - **Lexing & AST/Alias Helpers (`lexer.ts`, `astJs.ts`, `aliases.ts`):** Maps findings to 1-based line/column spans, strips comments/strings safely where supported without corrupting line numbers, and resolves aliases across files.
   - **Rule & Risk Modules (`envGhost.ts`, `timeBomb.ts`, `securityAndGraph.ts`, `scanProject.ts`):** Evaluates cross-environment setup drift (`EnvGhost`), future scale/latency/cost pressure (`TimeBomb`), dependency/secret/sink patterns, and multi-language fallback heuristics.
   - **Exporters (`exporters.ts`):** Generates deterministic outputs from the active scan state, including `ghostclock-report.json`, SARIF 2.1.0, `SETUP_GUIDE.md`, and `k6-load-test.js`.

## Multi-Language Inspection Tiers & Accuracy Model

Because browser-local triage cannot run every compiler or runtime in the tab, GhostClock separates coverage into explicit tiers instead of claiming universal compiler verification:

| Tier | Coverage Scope | Typical Signals | Honesty & Caveats |
| :--- | :--- | :--- | :--- |
| **Tier 1 — Deepest Client-Side** | JS/TS/JSX/TSX, Python, manifests & configs | Import/export mismatches, env drift, cleanup smells | Still does not replace `tsc`, ESLint, or runtime tests |
| **Tier 2 — Structural & Pattern Rules** | SQL, Dockerfiles, CI workflows, shell scripts | Exposed secrets, unsafe execution patterns, config traps | Context-gated; cannot prove live DB or infra behavior |
| **Tier 3 — Universal Fallback** | Any other pasted or archived language | Comment/string-aware heuristics, bracket/balance cues | Marked partial/unverified—never a "0 issues / safe" claim |

## Responsibility Boundaries

| Responsibility | GhostClock Browser Engine | External Tooling / Human Review |
| :--- | :---: | :---: |
| Client-side `.zip`, folder, and paste ingestion | Yes | Complementary CI/Git checks |
| Deterministic triage & cross-view counts | Yes | Required |
| Secret/placeholder & sink pattern hints | Yes | Manual security review |
| Full compiler/type-checking & runtime execution | No | Required (`tsc`, language compilers, tests) |
| Live load, concurrency, and billing verification | Estimates only | Required (`k6`, staging telemetry) |
| Claiming production safety guarantees | Forbidden | Human sign-off required |

## Bundled Samples & Verification Flows

- **VibeShop Checkout (Express · React · TS):** Exercises multi-file web/checkout setup checks, `EnvGhost` / `TimeBomb` summaries, and traffic/cost estimation controls.
- **StudyBuddy FastAPI (Python · FastAPI · React):** Exercises backend/API configuration and cross-stack triage.
- **CleanStarter Reference (TS · React · Vite):** Baseline reference project for comparing low-noise scan output.

## Environment Variables & Secrets

GhostClock requires **no API key** to scan, triage, or export in the browser:

```env
# Optional template placeholders present in AI Studio starter configs.
# GhostClock itself runs 100% locally in the browser with zero backend API keys.
GEMINI_API_KEY="MY_GEMINI_API_KEY"
APP_URL="MY_APP_URL"
