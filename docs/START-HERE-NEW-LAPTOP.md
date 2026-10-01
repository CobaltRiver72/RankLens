# Start here (new laptop, 2026-10-01)

The whole project — goal, every screen, every tool, what's done, what's left
and when it's finished — is in **`docs/PROJECT-OVERVIEW.md`**. Read that first.

This is the handoff from the main session on the old laptop. Read this next,
then `docs/ROUND-7-PLAN.md`, `docs/memory/*.md` (the old laptop's memory
notes, which hold the user's HARD RULES), and the handoff log
`docs/HANDOFF-2026-09-25-mcp-read-write.md` (§9–§25).

## Setup
- **Repo:** `main` is the latest. Hostinger deploys from the branch
  `claude/github-repo-push-84767e`, so **always push both** `main` and that
  branch. A push auto-deploys in about 2 minutes; watch `startedAt` on
  https://saddlebrown-horse-415982.hostingersite.com/healthz to confirm.
- **First steps:** `npm install`, then
  `(cd mcp && npm install)` and `(cd companion && npm install)` if they have
  package.json files.
- **Tests:** run every `test/*_check.*`:
  - `.mjs`: `node test/x.mjs`;
  - `.ts`: `TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/x.ts`.

  Also run `npx tsc -b --noEmit`. All 68 suites passed on 2026-10-01.
- **Claude's MCP (optional):** the server is `mcp/server.mjs`. It needs the
  env `RANKLENS_URL` (the site) and `RANKLENS_PASSWORD`. **The user** sets
  these. Claude never handles passwords.

## Hard rules (also in docs/memory)
- **Search Console:**
  - Only the user connects a client's property: on Imports, or through the
    MCP `connect_gsc_property` after the user's explicit yes.
  - A connected client then syncs in the background.
  - Nothing syncs without a Google connection.
  - Never connect or sync anything automatically.
- **Data:**
  - Never write the live vault without cause; test on throwaway local data.
  - No hard deletes through the MCP.
  - No disavow, anywhere.
  - No files in the vault; they go in the R2 file store.
  - Never store card or bank details.
  - Never invent an author or a social profile.
- **R2 (Cloudflare):**
  - Buckets: `ranklens-backups` (5 GB cap) and `ranklens-files` (4 GB cap).
    The total stays under the free 10 GB, so the bill stays at $5/mo.
  - Don't touch the account's other projects (setup-kit, cloudpush,
    nvscustoms).
- **Round 7:**
  - Pre-order checks are warnings only.
  - **Hard blocks:** the agency name ("shoppositioner", any spelling, even
    hidden in HTML), an author not on the client's saved list, and disavow.
  - An approved PR is locked.
- **The user:** write plainly, keep it short, and give a recommendation.

## State of round 7 (see docs/ROUND-7-PLAN.md)
- **A (foundation):** done and live.
- **B (kit and checks):** done. Its last review passed.
- **C (PR):** done. Its last 3 small fixes are in the commit "Session C
  round-3 fixes", on main.
- **D (verification and monitor):** fixes pushed (fa6ef83, 3161cc7,
  73acce4, b83a441), but **not yet re-reviewed**. The re-review was cut off.
- **E (costs and results):** done (main session). Its sections are mounted in
  the kit sheet by B.

## What's left, in order
1. **Re-review Session D** (verify, don't trust):
   - each earlier blocker is fixed: pinned DNS; no hourly re-fetch, with a
     `lastAttemptAt`; HTML parsing that's linear or on a worker with a time
     limit (measure it with 2–5 MB hostile pages); two misses before "lost";
     PR nofollow alerts only after dofollow; no HTML kept in memory; quieter
     diff; `record_live_version` without the file store; alerts in Today's
     Focus and the MCP;
   - **critical:** b83a441 makes the monitor write through the vault's
     handlers in-process. Confirm it still goes through the same precondition
     (412), the round-7 guards (`server/vaultGuards.mjs`), the write lock,
     tombstones and the guard cache;
   - fix anything small yourself, and run all tests.
2. **Turn the monitor on** only after that passes. It is OFF unless
   `RANKLENS_PLACEMENT_MONITOR=1` (`server/index.mjs`). Either set the env in
   hPanel (the user does it) or change the default. Watch the first runs.
3. **DONE 2026-10-01:** the R2 token covers `ranklens-files`. A test upload
   was checked live: 1 file of 70 bytes, shown through `/api/files/<sha>`.
   Note: the browser can't `fetch()` a signed R2 link (CORS). `<img src>`
   and plain links work. Never read file bytes from page scripts.
4. **Run the acceptance list** in docs/ROUND-7-PLAN.md (1–9) on throwaway
   data:
   - acceptance 6 uses `test/fixtures/sfsc_pr_wave_2026_08.json` (24 URLs, 1
     release, which should group to 1 independent source);
   - acceptance 7 is already covered in `test/mcp_write_check.mjs`.
5. **Browser-check** the kit sheet's Costs and Results sections, and the
   Link spend screen, at 1024 and 375 px.
6. **Pristinedetailmn, DONE 2026-10-01:** the user confirmed
   cornerstonetint.com is a different business. Its `gscProperty` was
   removed from the vault project and the registry, and it is untracked, so
   nothing syncs for it.
   - **Left over:** 490 days of `sc-domain:cornerstonetint.com` history still
     sit in the GSC store, belonging to no client and shown nowhere.
   - The delete was blocked by the old session's safety settings.
   - If the user wants it gone, there is no route yet for data no client
     points at. Add one, with a backup first, a confirm and the user's yes.
7. **After round 7, optional:** monthly plan drafts, client reports, and the
   user's UI/UX list.

## Progress log

- 2026-10-01 (old laptop): handoff written; R2 files verified live; Pristinedetailmn disconnected. Next: Stage 1 step 1 (re-review Session D).
