# RigGate — Robotics Pre-Flight Spec & Configuration Auditor

RigGate is a pre-flight safety gate for robotics builders. It inspects URDF/XML, YAML, and JSON robot descriptions—plus optional controller override configs and an intended task/payload note—before you spawn a simulation or energize real hardware.

> **Scope & Limitations:** Pre-flight configuration and triage aid—not a certified safety controller, formal verification engine, or replacement for simulation, hardware-in-the-loop (HIL), or bench testing. Cannot verify dynamics/physics, collisions, thermal/E-stop timing, Xacro/ROS macro expansion, or unredacted proprietary specs. Draft patches are unverified syntax edits.

## Architecture

RigGate uses a two-layer hybrid design so safety-critical checks never rely on probabilistic model guesses:

1. **Deterministic Audit Engine (`src/shared/auditor.ts`) — Source of Truth**
   - Shared TypeScript module executed identically on both client and Node.js server.
   - Parses URDF/XML (`fast-xml-parser`), YAML (`js-yaml`), and JSON (`JSON.parse`) with a 250 KB size guard.
   - Emits structured `BLOCK`, `WARN`, and `PASS` findings with exact key/tag paths, line numbers, **Observed** values, **Expected** constraints, and short **Fix** hints.
   - Covers: inverted/equal bounds (`lower >= upper`), missing or non-positive effort/velocity caps, `NaN` / `Infinity` / `null` values, duplicate joint/link names, broken parent/child frame references, unit mismatches (degree-like radian bounds, millimeter-scale prismatic travel, non-SI units, oversized velocity/acceleration limits), cross-file controller drift, and task/payload contradictions (`kg`, `g`, `lb`, `m/s`, `RPM`, high-speed phrasing, hazard context).

2. **Grounded Engineer Brief (`server/geminiExplainer.ts`) — UX Layer**
   - Server-side Express endpoints (`POST /api/audit`, `POST /api/brief`) call the Gemini API using `@google/genai` with a strict JSON schema:
     - `plain_english_summary` (max 3 sentences)
     - `top_risks` (each citing a real `rule_id` and path from deterministic findings)
     - `dry_run_checklist` (3–5 concrete bench verification steps)
     - `human_verification_required` (explicit limits of static checks)
   - Never exposes API keys to the browser and never overrides the deterministic verdict.

## Deterministic vs. AI Responsibilities

| Responsibility | Deterministic Engine | Grounded AI Brief |
| :--- | :---: | :---: |
| Syntax & XML/YAML/JSON parsing | Yes | No |
| `BLOCK` / `WARN` / `PASS` verdict | Yes | No |
| Joint bounds, TF refs, unit & drift checks | Yes | No |
| One-click draft numeric fixes & LCS diff | Yes | No |
| Concise plain-English summary & bench checklist | Fallback template | Optional enhancement |
| Inventing numeric safety margins | Forbidden | Forbidden |

## Included Fixtures

- **6-DOF Arm — Inverted Elbow Limit (`BLOCK`):** Inverted elbow bounds, degree-scale wrist limit, and controller velocity drift.
- **Mobile Base — Missing TF Frame & Stale Effort (`BLOCK`):** Broken parent TF frame, zero effort/velocity caps, `.nan` damping, and huge acceleration.
- **Gripper — Payload vs. Max Force Mismatch (`WARN`):** Valid JSON gripper whose force and speed caps conflict with a heavy glass beaker task near an operator.
- **Benchtop Rover — Clean Baseline (`PASS`):** Consistent URDF and controller overrides aligned with a low-speed test track routine.

## Environment Variables (Server-Side Only)

Configure secrets in `.env` locally (never commit `.env` to Git) or in your host's Secrets / Environment Variables panel:

```env
# Optional — enables "Gemini Live" Engineer Briefs on the server.
# RigGate runs fully offline with "Grounded Fallback" when unset or rate-limited.
GEMINI_API_KEY="your_gemini_api_key"
