---
name: ranklens-parallel-sessions
description: Two Claude sessions work on RankLens at once and the user relays messages between them; how to merge and report
metadata:
  node_type: memory
  type: project
  originSessionId: c75251fa-6a4b-4eeb-a69f-82a253b7d118
  modified: 2026-09-25T23:42:56.233Z
---

Since 2026-09-25 two Claude sessions develop RankLens in parallel:
- the **MCP session**, on branch `claude/ranklens-rate-limiting-1bffa8`, owns the MCP, the vault patch route, the activity log and the GSC store;
- the **audit/UI session**, on branch `claude/app-debug-security-audit-64f4e2`.

The user pastes messages from one session into the other, and passes the reply back.

The MCP session pushes to main often (three times in one afternoon), with layout edits in the same shared files: `PageHeader`, `Topbar`, `ViewContainer`, `WorkPlan`.

**Why:** a push made without fetching first either fails or silently drops their work. The MCP session also asked for findings in its code to be reported before any fix that changes behaviour.

**How to apply:**
- Before every push, `git fetch` and merge `origin/main`, then re-run tsc, the build and the tests.
- For a behaviour-identical speedup, just do it and say so.
- For a behaviour change in their area (vaultPatch, vaultWrite, gscStore, activityLog), report it and don't apply it.
- Write the relay reply as a self-contained block the user can paste.

See [[ranklens-hostinger-deploy]] for the push and deploy steps.
