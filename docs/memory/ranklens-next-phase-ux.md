---
name: ranklens-next-phase-ux
description: "After v1 the user will USE RankLens first, then redesign UI/UX (too many tight, disconnected pages) and add tools/MCP/LinkMap links; token rotation is ON HOLD until then"
metadata:
  node_type: memory
  type: project
  originSessionId: 988fb144-03ab-4b3f-b2ee-71171f290056
  modified: 2026-10-13T21:04:20.947Z
---

2026-10-08: the user said the UI/UX is bad: too many tight pages, each built one at a time, nothing connects, no plan for daily operation. They have not really used RankLens yet; they'll use it, learn how they work, then tell Claude what to change — "make the changes while we work along the way". New tools, MCPs and LinkMap connections come after that.

**Why:** design should follow their real daily workflow, not the feature-by-feature build.

**2026-10-13 update:** redesign has started page by page as the user hits friction. First pair: Rank Tracker → "Rankings", SERP Tracker → "Google Results" (docs/RANKINGS-REDESIGN.md, built by session B33; view keys unchanged).

**2026-10-14 update:** user asked for one consistent design across the app. Plan in 3 phases: (1) session "DS" builds docs/DESIGN-SYSTEM.md + shared parts + docs/UI-AUDIT.md + PROMPT-UI-FIX-A/B/C (docs/PROMPT-DESIGN-SYSTEM.md); (2) three fix sessions by page group, shared components owned by DS only; (3) I check every page at 1280/800/375, merge, deploy. SERP Tracker is the reference page (✦ for Claude, ★ main, service groups). Friction notes live in docs/UX-NOTES.md.

**How to apply:** don't propose a redesign or new builds unprompted; collect their friction notes (screenshots, "this should be with that") into one file grouped by the job they were doing (docs/UX-NOTES.md), and when they're ready, start from their workflow (what to merge/cut, the daily screen). Token/key rotation is ON HOLD until they say so — don't remind. Related: [[ranklens-v1-status]], [[ranklens-no-unasked-followups]].
