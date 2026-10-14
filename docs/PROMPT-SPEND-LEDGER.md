# Prompt: what DataForSEO really charged, every call, checked against the balance (session "SPEND")

Kalraj: "I want to be sure that every month the cost of tracking and spending is accurate. If DataForSEO charges more than it
should, how will I know where the money went? RankLens only has the fixed price. Read the balance before and after, compare it
with the posted cost, keep track of it, put it on the Costs page, and highlight in red when it cost more than RankLens expected,
so I can review that client's spending."

## How it works today
- The Costs page's "measured" DataForSEO costs are **counts × list price** (`server/costMeasured.mjs`). They are what RankLens
  *expects* to pay, not what was charged.
- DataForSEO returns the real charge on every response: the top-level `cost` and each task's `cost`. Only some of it is kept today
  (`taskProof.costUsd` in `companion/providers/dataforseo.mjs`).
- The balance is read by `GET /api/dataforseo/balance` (the free `appendix/user_data` call, kept a minute; `server/index.mjs`).
  Check again in SERP Explorer already reads it before and after its run.

## Build
Repo: `/Users/kalrajvirk/Claude/RankLens`. Pull `main` first. Read the Costs section of `docs/RANKLENS-BLUEPRINT.md`,
`docs/COSTS-PLAN.md` and `docs/SWITCHES.md`.

1. **One way out to DataForSEO.** Every DataForSEO request goes through one wrapper (e.g. `server/dfsClient.mjs`). Today the
   calls are spread over:
   - `companion/providers/dataforseo.mjs` and `companion/server.mjs`;
   - `server/aiProviders.mjs`, `aiApi.mjs`, `backlinkPull.mjs`, `gbpTracker.mjs`, `volumes.mjs`, `rankScheduler.mjs`, `shots.mjs`,
     `areaShops.mjs`, `placementMonitor.mjs`, `gridScanner.mjs`;
   - and anything else that posts to `api.dataforseo.com` (search for it).

   The wrapper behaves exactly as the calls do now; it only also records the call. The free `user_data` balance read is not
   recorded as spend.
2. **The spend ledger** is a server SQLite table (in an existing store, e.g. the cost store), kept for at least a year like the
   other stores and included in the R2 backup. Each paid call becomes one row:
   - **when and who:** the time, the client (or "agency" when it has none), the feature (Google check, map pack, Local Finder,
     map grid, AI · questions, AI · keyword, AI Overview, volumes, screenshots, GBP read, backlinks pull, shops nearby, index
     check, Check again, Check now…), and the endpoint;
   - **the call:** the task id(s), the keyword or what was asked, depth or rows, and the source (schedule / person / Claude MCP);
   - **expected:** RankLens's list price for it (the same functions the pages use: `src/lib/dataforseo/prices.ts`, `serp/depth.ts`);
   - **charged:** DataForSEO's own `cost` for that call;
   - **status:** ok / failed-but-charged / failed-not-charged / retried, plus the run id.
3. **The balance, before and after each run.** A run is one scheduler pass, one manual or MCP action (Check now, Check again, a
   grid scan, a volumes pull…) or one AI pass.
   - Read the balance fresh just before and just after the run, and store both with the run.
   - **Balance drop vs charged:** the drop is compared with the sum of the run's charged rows. When other runs overlapped, the
     comparison is marked "shared", not judged.
   - **Snapshots:** also read the balance once an hour into a balance log.
   - **Top-ups:** a rise is a top-up and is noted, never counted as negative spend.
   - **Unexplained:** each day, the balance drop minus everything RankLens charged is "Unexplained" (another tool using the same
     DataForSEO login, or a call that went around the wrapper).
4. **Flags:**
   - **charged over expected:** a call or run where charged > expected by more than 10% (and at least $0.0005);
   - **drop over charged:** a run whose balance drop > its charged sum by more than $0.002 (when not shared);
   - **unexplained:** any day with more than $0.01 unexplained;
   - **month over plan:** a client's month where charged > its expected monthly cost from its switches (the Tracking setup
     totals) by more than 15%.
5. **Costs page → a "DataForSEO spend" section** (new tab or card group; follow `docs/DESIGN-SYSTEM.md` if it has landed):
   - **Month by month:** expected, charged, balance drop, unexplained and top-ups, with the account balance now. Any flagged
     number is **red**, with a one-line reason.
   - **By client, then by feature:** expected vs charged, and the client's plan (what its switches should cost a month) next to it.
   - **The calls:** clicking a client, feature or red number lists the calls behind it (time, what, expected, charged, status,
     run), filterable, with CSV export.
   - **The runs:** each with before/after balance, drop, charged and its flag.
   - **Alerts:** a red flag also shows on Today's Focus ("DataForSEO charged $X more than expected for NVS Customs in
     October") and in the MCP alerts.
6. **Who asked: every row says it.** Kalraj wants to know when LinkMap or Claude caused a charge, not only RankLens's own schedule.
   Each ledger row and run carries a `source`:
   - `schedule` (the server's own passes);
   - `person` (a button in the app);
   - `claude-mcp` with the MCP tool name, e.g. `run_serp_check` or `grid_scan`: the MCP calls reach DataForSEO through the RankLens
     server, so tag them there;
   - `linkmap-request` with the LinkMap job id, when RankLens spends on LinkMap's behalf (a §13–§15 read that triggers a paid
     call, `request_linkmap_score` and the like);
   - `linkmap-reported`: see the next point.

   The Costs page and the MCP can filter and total by source ("Claude spent $0.42 this month, on these calls").
   - **LinkMap's own DataForSEO calls.** If LinkMap uses the same DataForSEO login, its own calls would only show up as
     "Unexplained". Propose contract **§17 "Spend report"** in `docs/LINKMAP-API-CONTRACT.md`, marked *proposed, not yet agreed*:
     - LinkMap posts each paid DataForSEO call to `POST /api/v1/spend` (task id, time, client id, feature, endpoint, charged cost,
       its job id), batched, idempotent by task id, with its token;
     - RankLens records those rows as `linkmap-reported` and subtracts them from Unexplained.
     - Build the RankLens side behind a switch that is OFF until the LinkMap PM agrees. The PM will take it to LinkMap.
   - **Anything that goes around RankLens** (a Claude session or a script calling DataForSEO directly with the key, another app on
     the same login) can't be tagged at the source. It shows as Unexplained, **by the hour**, so the time points to who did it.
     The Costs page says this in one line next to Unexplained.

7. **MCP:**
   - `dataforseo_spend` (month, client, feature, flaggedOnly → the same numbers and calls);
   - `dataforseo_runs` (before/after balances);
   - `cost_report` gains charged-vs-expected.
8. **Keep what exists:**
   - The Costs page's other costs (links bought, LinkMap, other tools) stay as they are.
   - The old "measured" DataForSEO figure becomes the **expected** column.
   - From the day this ships, months use charged figures. Older months say "expected only (before the ledger)".

## Rules
- No change to what gets checked or when, and no new paid calls (balance reads are free). The spend guard and daily limit stay
  as they are.
- **Nothing is lost:** a failed ledger write must never fail the DataForSEO call; log it and carry on.
- Tests for the pure parts:
  - expected vs charged flags;
  - shared-run detection;
  - top-up detection;
  - unexplained per day;
  - month totals per client and feature;
  - the wrapper recording a call (with a fake fetch).
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that.
- Commit to branch `claude/spend-ledger` and push it (never to `main` or `claude/github-repo-push-84767e`).
- Update the Costs section of `docs/RANKLENS-BLUEPRINT.md` and `docs/MCP-TOOLS.md` if your tooling regenerates it.
- When done, SendMessage to "RankLens General Builder": the branch, every DataForSEO call site moved to the wrapper (list them),
  anything that couldn't be, and anything left out.
