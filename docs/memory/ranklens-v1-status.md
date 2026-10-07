---
name: ranklens-v1-status
description: RankLens v1 DONE 2026-10-08 — all plans built/reviewed/live; docs/SWITCHES.md lists every paid feature (off per client), cost, and whether proven on real data
metadata:
  type: project
---

RankLens v1 was declared done on 2026-10-08 (commit 6c52f40): competitors, local L0–L3/D/R, AI visibility AI-1..3, LinkMap connection (contract §1–§11), automatic reports R1–R5, five code reviews all fixed. `docs/SWITCHES.md` is the source of truth for what's on, costs, and "proven on real data" (several paid features have never made a real request yet; first switch-on costs cents).

**Why:** the user wanted RankLens finished this week and to move to using it; LinkMap continues on its own SEO-ENGINE-PLAN.

**How to apply:** treat new RankLens work as fixes or user-requested changes, not plan phases. Before saying a paid feature "works", check SWITCHES.md's Proven column. Live LinkMap worker runs on this MacBook Air (service plist has RANKLENS_TOKEN "LinkMap – desktop"); SFSC has Send to LinkMap ON, Jev OFF (LINKMAP_WORKER_JEV unset — LinkMap PM's call). Related: [[ranklens-competitor-plan]], [[ranklens-no-unasked-followups]], [[ranklens-hostinger-deploy]].
