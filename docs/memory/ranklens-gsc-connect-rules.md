---
name: ranklens-gsc-connect-rules
description: HARD RULES from the user — only the user connects a client to GSC (Imports, or MCP connect_gsc_property after their yes); a connected client then syncs in the background; nothing auto-connects; no Google = no sync
metadata:
  node_type: memory
  type: feedback
  originSessionId: 2118ef89-8d2c-41a2-86e8-b8c303f431cc
  modified: 2026-09-30T04:43:34.569Z
---

The user's hard rules for Search Console in RankLens (2026-09-29):

- **Only the user connects a client to GSC**, by hand, on the Imports page (GscConnect). Portfolio, and every other screen, may only check and report a client's connection. None of them may set a property or start a sync.
- **A connected client syncs in the background, with no buttons** (refined 2026-09-30). "Connected" means the user set its property: on Imports, or through the MCP after their yes.
  - `server/gscAutoSync.mjs` checks every 2 minutes and starts syncing newly connected clients, while Google is connected.
  - Clients without a property are never touched.
  - "Track all" was removed; its one-time retire still exists. Under the refined rule, the 19 clients whose properties are set resume syncing.
- **No Google connection, no sync.** If Google isn't connected (companion `status().connected` is false), the fetcher, a refresh and the routes do nothing at all: `canSync` in gscIngest and gscApi.
- **Claude's MCP connects only when the user orders it, and only after their explicit yes.**
  - The tool is `connect_gsc_property`.
  - Without `confirm` it only previews.
  - `confirm: true` goes only after the user says yes to that exact client and property.
  - The server's POST `/api/gsc/connect` needs `confirm` to equal the property. It refuses when Google isn't connected, when the login can't read the property, or when another client already uses it.
- **Accuracy:**
  - Show 28-day numbers only for clients being synced. A stopped client's stored days end where they stopped, so they would read as a false drop.
  - Never show made-up data as real. Local test stand-ins must be labelled as such.

**Why:** the user wants data kept accurate and safe, and wants control over which client accounts are touched. They were upset that the Portfolio matcher (with an Apply button) and "Track all" connected and synced clients without them.

**How to apply:**
- Before building anything that sets `gscProperty` (the "connect" step), stop. Connecting must be a user click on Imports, or an MCP action the user explicitly ordered and confirmed.
- Syncing a client that is already connected, in the background, is allowed.
- Tracking or syncing a client that has no property never is.
- Suggestions (for example, "this property is in your Google account") are fine only when they are read-only.

Related: [[ranklens-gsc-storage-decision]], [[ranklens-parallel-sessions]]
