---
name: ranklens-competitor-picking
description: "Kalraj picks competitors by how often they recur across a service's important keywords, never a fixed top-N per keyword; same for GBP, AI, SERP"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 988fb144-03ab-4b3f-b2ee-71171f290056
  modified: 2026-10-14T23:45:28.740Z
---

Kalraj (2026-10-14): competitors are the ones that show up across many of the service's important keywords (head terms and
their variations, e.g. "ceramic coating near me" and "ceramic coating wilmington"). A site that ranks for one keyword but not for
the ten that matter is not picked. The count is not fixed: it can be 3 or 10 per service/category. The same goes for map
(GBP), AI and SERP competitors.

**Why:** the same few sites rank for most variations of a head term; a fixed "top 5 per keyword" picks noise.

**How to apply:** never tell him to pick "the top 5 per keyword". Point to Competitors (service filter, sorted by the
Keywords count = how many tracked keywords it ranks on) and Choose the recurring ones. When building competitor features,
rank by recurrence across a service's keywords, with no fixed N. Related: [[ranklens-competitor-plan]].
