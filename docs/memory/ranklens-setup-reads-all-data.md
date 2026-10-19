---
name: ranklens-setup-reads-all-data
description: "When setting up a client or making first picks (keywords, main keyword, services, targets, competitors), read ALL stored data, never a 28/90-day window"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 3be60b25-605b-46fc-97b9-39498e60ceb9
  modified: 2026-10-16T18:46:50.446Z
---

Kalraj, 2026-10-16: on first setup/tracking of a client, Claude must "check and pick and make decisions from last 16 [months]
or all stored data, not based on week or month worth data."

**Why:** short defaults mislead (NVS: 214 clicks in 28 days vs 5,857 over all 321 stored days).
**How to apply:** gsc_status → firstDay, pass start: firstDay to the Search Console reads; longest windows elsewhere
(competitor_positions days 730, serp_changes 365); say which range was read. Built into the MCP server's standing
instructions (mcp/instructions.mjs, test/mcp_instructions_check.mjs). The 14 LinkMap-frozen tools keep their 28-day defaults
(see [[ranklens-linkmap-frozen-shapes]]), so the rule lives in the instructions, not the defaults.
Related: [[ranklens-on-hold-onboarding-paste]].
