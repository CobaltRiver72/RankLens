# Prompt: GA-1 Foundation (Google Analytics in RankLens)

Paste everything below the line into a NEW Claude Code session opened in the RankLens folder. Start this one **alone**: GA-2 and GA-3
start only after GA-1 is merged, deployed and checked live.

---

You are building the foundation of Google Analytics (GA4) in RankLens: the Google permission, each client's property, the daily store,
backups, the server API, the Imports card and Claude's tools. Two more sessions build the screens on top of your work, so **the API
you write is their contract**.

## Read first, in order
1. `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`: what RankLens is and my rules. Binding.
2. `docs/memory/*.md`: standing rules (Hostinger gotchas, deploys, Search Console connect rules, no unasked follow-ups).
3. **`docs/GA4-PLAN.md`: the plan.** You build §3 step 1's guide, §4, §5, §6, §7, §8 (your tools), §9 (the Imports card), §12 and §13
   (your tests). If the plan must change, change the file and tell me. Never change only the code.
4. How Search Console does it, which you copy: `companion/gsc.mjs` (the token), `server/gscStore.mjs`, `server/gscIngest.mjs`,
   `server/gscWriter.mjs` + `gscWriteWorker.mjs`, `server/gscReader.mjs` + `gscReadWorker.mjs`, `server/gscApi.mjs`, `server/gscAlerts.mjs`,
   `server/gscBackup.mjs`, `server/offsiteBackup.mjs`, `server/index.mjs` (`openGsc`, the `/api/gsc/` mount, `dailyGscBackup`),
   `src/components/GscConnect.tsx`, `src/components/PropertyPicker.tsx`, `src/views/Imports.tsx`, `mcp/tools/gscControl.mjs`,
   `mcp/tools/site.mjs` (`connect_gsc_property`), `mcp/gscSource.mjs`, `mcp/instructions.mjs`, `test/gsc_store_check.mjs`,
   `test/lib/throwawayServer.mjs`.

## Rules
- **This laptop must not freeze:** write code and test files; you may run **your own new test files one at a time**
  (`node test/x.mjs`, `node_modules/.bin/tsx test/x.ts`). Never the whole suite, never `tsc`, never `vite` or a browser. I run those.
- Push to the branch **`claude/ga4-foundation`** only, never `main` or `claude/github-repo-push-84767e`. `git fetch` and merge
  `origin/main` before every push.
- Stay in your files (plan §11). A change needed elsewhere: tell me, don't make it.
- **Search Console must keep working exactly as before** with an old token, a new token, and a token with Analytics unticked
  (plan §12). This is the riskiest line in the project: `companion/gsc.mjs` holds the one Google token for every client.
- Only the owner connects a property. `connect_ga4_property` and `set_lead_events` are dry runs unless the call says the owner said yes
  in chat (copy `connect_gsc_property`'s rule and wording).
- No Google SDK, no new package: `fetch` only (`test/server_deps_check.mjs`). No call from the server to itself over the network
  (`server/inProcessFetch.mjs`). Shared `.ts` in `src/lib/ga4/` uses erasable syntax only (no enums, parameter properties, namespaces):
  the server imports it with Node's type stripping.
- No new delete button or delete tool. Nothing measured is ever trimmed.

## Build, in this order
1. **Shared rules** `src/lib/ga4/channels.ts`, `pageKey.ts`, `leads.ts`, `numbers.ts` (plan §6) and their tests. Move
   `isBusinessProfileUrl`'s word list into `channels.ts` and re-export it from `src/lib/rank/cannibalisation.ts` so nothing else changes.
2. **The token** (plan §4, §7): both scopes, `include_granted_scopes=true`, granted scopes stored beside the refresh token, `hasScope()`,
   `status()` reports `scopes`. `test/ga4_scope_check.mjs` proves the three token cases.
3. **Google calls** `server/ga4Google.mjs`: account summaries, property details, key events, data streams, `runReport` with paging,
   `returnPropertyQuota`, backoff on 429/5xx (jittered, capped), and a clear error per failure ("the login can't see this property: ask
   for Viewer access").
4. **The store and the pass** (plan §5.2, §5.3, §7): `ga4Store.mjs`, `ga4Ingest.mjs`, worker-thread reads and writes, the per-client
   lock, history newest first in 30-day chunks, the last 3 days re-fetched, final after 4, flags stored, quota stop. The server reads
   `project.ga4` from the vault with `vault.read(["project"])`. `test/ga4_store_check.mjs` against a fake Google.
5. **Backups:** the daily local copy (keep 7) and the offsite R2 set, with the restore test reading it. Add the line to
   `docs/RESTORE.md`.
6. **The API** `server/ga4Api.mjs` (plan §7.1), mounted in `server/index.mjs` like `/api/gsc/`. Create **stub files**
   `server/ga4ApiScreens.mjs` (GA-2's) and `server/ga4ApiChannels.mjs` (GA-3's), each exporting a `handle()` that answers nothing,
   and mount them with one line each. GA-2 and GA-3 fill them in; no import is conditional (a "load it if present" import breaks the
   build).
   **Write the appendix of `docs/GA4-PLAN.md`:** every route, its query, its answer with an example. That is GA-2's and GA-3's contract.
7. **Alerts** `server/ga4Alerts.mjs` (plan §7.2) and `/api/ga4/alerts`.
8. **The Imports card** `src/components/Ga4Connect.tsx` under the Search Console card (plan §9): the permission state with **Reconnect
   Google** when Analytics isn't granted; a table of clients with the property matched by domain, **Connect** (preview first), **What
   counts as a lead** (ticks of key events and candidates with their counts over the last 90 days), last pass, and a slot for GA-3's
   health check: create the stub `src/components/Ga4Health.tsx` (renders nothing) and place it in the card; GA-3 fills it in. Absent for nothing else: no other screen changes in GA-1. `src/lib/ga4/client.ts`
   holds the app's fetchers and a `useGa4(projectId)` hook (connected?, range, approx days) that GA-2 and GA-3 reuse.
9. **Claude's tools** `mcp/tools/ga4.mjs` (plan §8), registered with one line in `mcp/server.mjs`; standing instructions updated.
10. **`docs/GA4-SETUP.md`:** the owner's steps in Google Cloud (enable the two APIs, add the scope on the consent screen), the
    reconnect, the Viewer access for the team, and how to check it worked. Click by click.

## Bugs along the way
While you read the GSC code and Imports, write down anything broken in plan §15 (screen, steps, what's wrong). Fix it if it's in your
files; otherwise report it to me.

## Done means (report to me, the PM session "RankLens General Builder", with SendMessage, and push the branch)
- Your branch name and commits; every new test file and what it proves; what you couldn't check on this laptop.
- The appendix written.
- Anything in the plan you changed, and why.
- I then run the suite, tsc and the browser, merge, deploy, and Kalraj reconnects Google and connects Precision. You may be asked to
  fix what the live check finds.
