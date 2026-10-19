---
name: ranklens-mcp-parity
description: "MCP parity build (round 8) runs on 2 laptop sessions; this Mac's session is PM and does the live testing"
metadata:
  node_type: memory
  type: project
  originSessionId: 0236185d-1470-4a66-aec9-290e40e7b25d
  modified: 2026-10-09T16:57:19.935Z
---

2026-10-09: the MCP gaps (everything the app does that Claude can't) are being built from `docs/MCP-PARITY-PLAN.md` by two
laptop sessions: `docs/PROMPT-MCP-SESSION-A.md` (clients, GSC control, site integrity, spend, run now, services, report admin)
and `docs/PROMPT-MCP-SESSION-B.md` (backlink triage, Marketplace, link spend, rank table, citations, imports). §0 fixes done here.

**Status 2026-10-09:** DONE and live (238 tools): session A (branch mcp-session-a) and B merged by me, 178 suites pass. Not built (app needs an archive state first): annotation remove, PR cancel, kit archive, syndication remove, service retire.

**Why:** the user wants Claude Desktop to do through the MCP whatever the app can; work over ~20 min goes to laptop sessions.
**How to apply:** I'm PM: review their pushes, run the suite, and live-test the new tools on SFSC with dry runs only (no writes,
no spend without the user's yes). User decided: domain spam/clean marks allowed via MCP with preview + confirm + clients listed.
Data sessions ([[ranklens-data-plan]]) build their own MCP tools.
