# GhostClock — Final GenHacks GO/NO-GO Submission Checklist

## Freeze Confirmation
- **Scope frozen:** No risky features pending. Scanner, `activeFindings` single source of truth, universal paste fingerprinting, Error Boundaries, mobile responsiveness, exports, and hosting configs are ready.
- **Runtime guarantees:** 100% browser-local, zero backend, zero API keys, zero runtime LLM calls.
- **Honest limits preserved:** Prominent **What GhostClock Cannot Prove** card, modeled-estimate chart labeling, **Partial / Unverified by Compiler** badge on Tier 3 fallback languages, and pre-export **Safe-to-Share Secret Check**.

## Exact Verification Commands
Run all three locally before pushing your final tag:

```bash
npm run lint
npm run build
npx tsx scripts/verify-ghostclock.ts
```

## 60-Second Demo Shot List
1. **0:00–0:10 — Privacy hook:** Show `DropView` (`0 bytes uploaded · 0 API keys`) and the three built-in sample repos.
2. **0:10–0:22 — VibeShop scan:** Click **VibeShop Checkout**; highlight **What this means**, **Setup Check**, **Future Bugs**, 4 buckets, and modeled Day 1–90 chart.
3. **0:22–0:34 — Fix & single source of truth:** Open one issue, show **Why it matters / Next step / Suggested snippet**, press `d` (or click **Mark as false positive**) to show KPI count, **Hidden: 1**, Undo toast, and chart all updating together.
4. **0:34–0:46 — Universal Paste Mode:** Open **Paste**, drop in a Go or Rust snippet with a hardcoded key or `while (true)`, show auto-detected language and **Partial / Unverified by Compiler** badge.
5. **0:46–0:55 — Download Fixes:** Show the 6 export files (`.env.example`, `SETUP_GUIDE.md`, `k6-load-test.js`, `ghostclock-gate.yml`, `ghostclock-report.json`, `ghostclock.sarif.json`) + **Download handoff pack (.zip)**.
6. **0:55–1:00 — Honest close:** Scroll to **What GhostClock cannot prove** and end on the Privacy Receipt.

## Final GO / NO-GO Items
- [ ] Public GitHub repository accessible without login
- [ ] All teammates linked on the Devpost submission page
- [ ] Track selected: `AI, Agentic Systems, Cybersecurity, and Dev Tools`
- [ ] Demo video uploaded to YouTube/Vimeo (≤ 3 minutes, embedding enabled)
- [ ] AI tools & libraries disclosure included (Google AI Studio + open-source libs)
- [ ] `[CONFIRM]` line in `DEVPOST_SUBMISSION.md` reviewed against official organizer deadline
- [ ] Live static deploy checked (`vercel.json` / `netlify.toml` / `public/_redirects`)
- [ ] Smoke check at `1280×720`, `1440×900`, `150%` zoom, and `390px` mobile width
- [ ] All 3 verification commands pass cleanly on the final commit
