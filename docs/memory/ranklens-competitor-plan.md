---
name: ranklens-competitor-plan
description: "Competitor/rank-schedule/brain roadmap lives in docs/COMPETITOR-PLAN.md; user decisions 2026-10-03 (all 3 APIs, daily top 20, pilot SFSC)"
metadata:
  node_type: memory
  type: project
  originSessionId: 2118ef89-8d2c-41a2-86e8-b8c303f431cc
  modified: 2026-10-03T07:41:04.563Z
---

The roadmap after Stage 2 is docs/COMPETITOR-PLAN.md (both RankLens and LinkMap sessions build from it): Phase 1 keyword hub + scheduled rank checks + competitors per keyword (Rank Tracker), Phase 2 competitor backlinks/anchors from files, Phase 3 APIs, Phase 4 competitor pages via LinkMap, Phase 5 planning brain (stages A–F).

User decisions 2026-10-03: has DataForSEO Backlinks, Ahrefs API units and Semrush API units (pull all three in Phase 3, files stay); default rank schedule daily/top 20, but nothing spends until a client's schedule is switched on; pilot client is SFSC (not SoFlo) — live run only on the user's go.

**Why:** user wants everything interconnected, competitors chosen per keyword by the user and Claude, no new pages (extend Rank Tracker, Backlinks, SERP sheet).
**How to apply:** bulk competitor/SERP history goes in a server SQLite store, never the vault ([[ranklens-hosted-vault-size]]); paid pulls through the spend guard with cost shown first.
