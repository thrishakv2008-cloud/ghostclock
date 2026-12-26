# Devpost Submission — GhostClock

**Track:** AI, Agentic Systems, Cybersecurity, and Dev Tools (GenHacks)

## 30-Second Judge Hook (2 Sentences)
Most student and hackathon repos break on someone else's laptop or rack up surprise API bills because teams miss `.env` drift, unpinned dependencies, uncapped retries, and missing timeouts. **GhostClock** is a zero-backend, zero-API-key browser workbench that scans any `.zip`, folder, or pasted snippet locally in milliseconds and exports ready-to-share fixes (`.env.example`, `SETUP_GUIDE.md`, `k6-load-test.js`, CI starter, JSON v2.2.0, and SARIF 2.1.0).

## Inspiration
Teams waste hours debugging `ModuleNotFoundError`, leaking `.env` files into zips, or hitting runaway loop costs right after a demo. Existing enterprise SAST and load-testing tools require CI pipelines, accounts, or servers — too much friction for a quick pre-launch sanity check.

## What It Does
- **100% browser-local scanning:** Upload a `.zip`, pick a local folder, or paste code in any common language — zero bytes uploaded, zero API keys required.
- **Setup Check:** Flags missing npm/Python packages (including common import aliases like `cv2 -> opencv-python` and `google.genai -> google-genai`), undocumented env vars, bundled `.env` files, hardcoded personal paths, localhost URLs without fallback, missing `.gitignore` rules, Dockerfile `USER root`, and unpinned GitHub Actions.
- **Future Bugs:** Flags missing `fetch`/`requests` timeouts, uncapped LLM calls, retry storms, N+1 loops, uncleaned `setInterval`/listeners, unbounded in-memory arrays, shared mutable server state, wildcard CORS, unsafe `JSON.parse`, and hardcoded dates.
- **Universal Paste Mode:** Fingerprints pasted snippets across 15+ languages with manual override, strips comments/strings while preserving 1-based line numbers, and labels Tier 3 languages honestly as **Partial / Unverified by Compiler**.
- **Single source of truth:** Dismissing/hiding an issue immediately updates KPI cards, Overview buckets, the modeled Day 1–90 chart, JSON, SARIF 2.1.0, and `SETUP_GUIDE.md`.

## How We Built It
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, `lucide-react`
- **Archive & hashing:** JSZip (client-side ZIP ingest & handoff pack bundling) + deterministic FNV-1a IDs
- **Safety:** Top-level + scoped React Error Boundaries, `AbortController` + monotonic `scanId` cancellation, BOM/CRLF normalization, zip-bomb ratio and path-traversal guards, safe `localStorage`/clipboard/download wrappers, and a pre-export heuristic secret check

## Honest Challenges & Limitations
- Static browser triage cannot prove runtime behavior: it does **not** detect live OOM kills, deadlocks, slow SQL query plans, auth/IDOR logic bugs, git-history secrets, or exact cloud bills.
- Day 1–90 risk/cost curves are **modeled estimates**, not measurements from a live server.
- Scanning yields on the main thread every 24 entries (capped at `350` files / `450 KB` per file / `8 MB` total text) instead of using a separate Web Worker.
- Tier 3 languages use bounded fallback heuristics only and never claim compiler-level verification.

## AI Tools, Libraries & Templates Disclosure
- **AI Tools:** Built using **Google AI Studio** for architecture iteration, code authoring, and verification scripting. GhostClock itself makes **zero** runtime AI/LLM API calls.
- **Open-Source Libraries:** `react`, `react-dom`, `vite`, `typescript`, `tailwindcss`, `@tailwindcss/vite`, `jszip`, `lucide-react`, `tsx`.
- **Templates / External APIs:** None required at runtime. Built-in sample fixtures (`VibeShop Checkout`, `StudyBuddy FastAPI`, `CleanStarter Reference`) are synthetic demo projects stored in `src/data/samples.ts`.
- **[CONFIRM BEFORE SUBMITTING]:** Confirm hackathon project start date and deadline compliance (e.g., verify submission timing against the official GenHacks deadline of **Nov 1, 2026, 5:00 PM ET**, or update if changed by organizers).

## What's Next
- Dedicated Web Worker option for larger monorepos
- Optional CLI wrapper to run the exact same deterministic rule pack inside GitHub Actions alongside `Semgrep`, `gitleaks`, and `k6`
