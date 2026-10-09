# Prompt: MCP session A (RankLens repo): clients, Search Console, health, run now, reports

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder.

---

You are giving Claude (through the RankLens MCP) the parts of the app it can't reach yet: setting up and editing clients, Search
Console control, the hacked-site check, spend, "run now" actions, services and profiles, report admin, and the small gaps.
Three other sessions work in this repo at the same time:
- **MCP session B:** backlinks, Marketplace, Link Plan, rank tracking, citations, imports.
- **Data sessions 1 and 2:** backups, the change timeline, baselines, reports (with their own MCP tools).

Rules for sharing the repo:
- `git fetch` and merge `origin/main` before every push.
- Stay in your own files (list below). If you must change a shared file, keep the change small and say so in your report.
- Every push goes to `main` and `claude/github-repo-push-84767e` (the live site builds from the second).

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is, my rules, how to test and deploy. Binding.
2. `docs/memory/*.md`: my standing rules (Hostinger gotchas, deploys, GSC rules, no unasked follow-ups).
3. **`docs/MCP-PARITY-PLAN.md`: the plan and my decisions.** You build **§1, §2, §3, §4, §5, §10, §11, §13**, in that order.
   §0 is done. If the plan must change, change the file and tell me. Never change only the code.
4. How the MCP is built: `mcp/server.mjs` (registration), `mcp/toolkit.mjs` (`guarded`, `PROJECT`, `DRY_RUN`, `EVIDENCE`,
   `writeReport`), `mcp/vaultWrite.mjs` (`readTables` / `writeTables`: read → compute → patch, 412 retry, dry runs),
   `mcp/vaultSource.mjs` (`authedFetch` for server routes). Copy the patterns of `mcp/tools/ai.mjs` (server routes, confirm gates)
   and `mcp/tools/marketplace.mjs` (vault writes). Tests: copy `test/ai_mcp_check.mjs` (a throwaway server + an MCP client).
5. The app code for each feature you expose, so the MCP does exactly what the app does: `src/views/Client.tsx`,
   `src/views/client/*`, `src/components/SiteIntegrityCard.tsx`, `src/components/ExclusionManager.tsx`, `server/gscApi.mjs`,
   `server/index.mjs` (`/api/spend`, `/api/providers`), `server/marketApi.mjs`, `server/placementMonitor.mjs`, `server/evidence.mjs`,
   `server/lmApi.mjs`, `server/reportService.mjs` (read only: data session 2 owns it).

## Your files
- New MCP tool files only: `mcp/tools/clients.mjs`, `gscControl.mjs`, `health.mjs` (site integrity + spend + keys),
  `runNow.mjs`, `services.mjs`, `reportAdmin.mjs`, `smallGaps.mjs`. One line each in `mcp/server.mjs` to register them.
- Their tests: `test/mcp_clients_check.mjs`, `test/mcp_gsc_control_check.mjs`, `test/mcp_health_check.mjs`,
  `test/mcp_run_now_check.mjs`, `test/mcp_services_check.mjs`, `test/mcp_report_admin_check.mjs`.
- A server route only where the plan needs one that doesn't exist. Say which in your report.
- **Not yours:** `src/views/*` (no UI work in this job), `server/reportService.mjs` / `reportStore.mjs` / `reportData.mjs`,
  `server/offsiteBackup.mjs`, `mcp/tools/clientReport.mjs`, and anything session B lists.

## The rules every new tool follows
- **Reads** say where each number comes from and its date. No secrets ever: provider keys are true/false only.
- **Writes:**
  - `dryRun` (the exact before → after, nothing written);
  - `createdBy` / `updatedBy: "claude"`;
  - `evidence` where it makes sense;
  - `dedupeKey` for anything that creates a row;
  - writes go through `writeTables` (412 retry) or the server's own route;
  - each write shows in `list_activity`.
- **Never a hard delete.** Archive, cancel or "remove from the list" only.
- **Anything that spends** (§5 run now): a preview with the runs, the cost and today's spend left (from `/api/spend`) until
  `confirm: true`; then the server's spend guard. Paid features that are switched off for a client stay off: run now never
  switches them on.
- **GSC:** only I connect Google. `gsc_sync_now` and `gsc_track` work for clients already connected and refuse the others.
- **Stays app-only** (the plan's list): disavow, deleting data, keys and tokens, Google sign-in, approving or sharing reports,
  confirming the map pin, restoring backups.
- The agency name never appears in anything client-facing.

## Order and proof
1. **§1 clients** first (`get_project`, `create_project`, `update_project`, `set_exclusions`): I need them to set up Next Level
   Detailing.
2. Then §2, §3, §4, §5, §10, §11, §13.
3. Each tool gets a test on throwaway data (never the live vault): a dry run writes nothing, a write lands with createdBy
   "claude", a bad input is refused, a paid tool spends nothing without confirm.
4. After each section:
   - run the full test suite (`node test/*.mjs` and the `tsx` .ts tests) and `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`;
   - regenerate `docs/MCP-TOOLS.md` (`node mcp/list-tools.mjs > docs/MCP-TOOLS.md`);
   - push both branches and confirm `/healthz`;
   - mark the section BUILT in `docs/MCP-PARITY-PLAN.md`.
5. **Live testing is the PM's job, not yours.** Don't call the live MCP on real clients. After each push, end with a short report
   I can paste to the PM: the tools added (name + one line), the commit, and anything you weren't sure about.
6. Tell me in a few plain lines what Claude can now do. No "still open" lists.
