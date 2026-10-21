# Costs: what SEO management costs each month, and what it saves (2026-10-09)

Kalraj reports to the CEO every month: what was spent, on what, per client, and how much RankLens and CloudPush save against
buying the same tools. Today RankLens keeps:
- what each bought link cost (Link Plan: price, fees, invoice);
- **today's** DataForSEO / AI / Ahrefs / Semrush spend against the daily limits (`/api/spend`), with no monthly history.

Nothing holds subscriptions, hosting, the CloudPush platforms or the comparison with other tools.

## 1. The cost ledger (one place for every cost)
- A line per cost:
  - **vendor** (DataForSEO, Ahrefs, Semrush, Hostinger, Cloudflare R2, Anthropic / Claude, each CloudPush platform …);
  - **category**: data APIs, SEO tools, hosting & cloud, AI, publishing platforms, links, people / other;
  - **amount** and currency;
  - **month** (yyyy-mm), or **recurring** (monthly or yearly, from a start month until stopped; a yearly cost is shown as 1/12 per
    month);
  - **who it's for**: all clients (shared) or one client;
  - **note**, and an optional **invoice reference / file** (the same rules as `record_cost`: never a card or bank number).
- Recurring lines fill every month by themselves. A month's amount can be corrected without changing the others.
- Nothing is ever deleted: a line is stopped (recurring) or voided (with a reason).

## 2. Costs RankLens measures by itself (no typing)
- **A daily spend log:**
  - each day's DataForSEO, AI, Ahrefs-units and Semrush-units totals, kept forever;
  - today they reset at midnight and are lost.
- **Per feature and per client** where the stores already know it: rank checks, map pack, grids, GBP, area shops, AI runs
  (`ai_run.cost_usd`), LinkMap jobs (`lm_result.cost_usd`). A month shows "DataForSEO $X: rankings $a, maps $b, AI $c …" and each
  client's share.
- **Links bought:** from the Link Plan (price + fees on links ordered or later), per client.
- These lines are marked **measured**. Typed lines are marked **entered**. The report always says which is which.

## 3. Shared costs per client
- A shared cost (Ahrefs, hosting, the CloudPush platforms) is split across the active clients that month, evenly by default.
- The report shows the split, so "cost per client" = its own costs + its share.
- Clients: the non-trashed projects. Sample projects and "My First Project" are left out (a setting lists which).

## 4. Money saved
- A **comparison table**: the tools RankLens and CloudPush stand in for.
  - Each row: the tool, how it's priced (per client / per location / flat / per keyword), its price, the source and the date
    checked, and which of our features it replaces.
  - Seeded with the 2026-10-09 research, all editable:
    - BrightLocal: about $39–49 a location;
    - Local Falcon: Premium $199.99 for 63,000 credits;
    - an AI visibility tool: Otterly Standard $189 for 100 prompts;
    - a daily rank tracker: about $129–224;
    - AgencyAnalytics: $20–25 a client.
  - Each one is marked "price from a review site, check".
- Savings for a month = what the replaced tools would cost for that month's client count, minus what we actually spent on the
  matching features.
  - Shown as a range when a price is a range.
  - Never presented as exact.
- CloudPush's side (the 20 platforms vs. a publishing service, or vs. paid content tools) has rows of its own, entered by Kalraj.

## 5. The screens
- **Costs** (sidebar, "All clients" group):
  - the month's total and its trend (12 months);
  - by category, by vendor, by client;
  - measured vs. entered;
  - the ledger with Add cost;
  - the comparison table;
  - the month's savings.
- **The CEO report:** a "Costs and savings" section in the internal CEO portfolio report (`src/lib/report/portfolio.ts`, built by
  data session 2):
  - this month vs. last month;
  - by category;
  - cost per client;
  - money saved;
  - the 12-month trend.

  Internal only. It may name vendors and the agency, and it is never in a client's report.
- Every number says its source and month. Plain words.

## 6. MCP (Claude can do all of it)
- `add_cost` (one line, or recurring) and `update_cost` (correct a month, stop a recurring line, void a line with a reason).
  `dryRun` on both, `createdBy: "claude"`, `evidence` (an invoice email, a billing page), and `dedupeKey`. A pasted card or bank
  number is refused.
- `list_costs` (month or range; by category / vendor / client; measured and entered).
- `cost_report` (one month: totals, by category, per client, savings, vs. last month, the 12-month trend).
- `cost_comparison` (read) and `set_comparison_price` (edit a row: price, source, date checked).
- **CloudPush:** Claude can read CloudPush's own spending through the CloudPush MCP (`cp_get_generation_spending`) and record it
  here with `add_cost` (vendor "CloudPush: <platform>", category publishing). No direct link between the two apps is needed.

## 7. Where it lives
- A server store, `server/costStore.mjs` (`costs.sqlite`: `cost_line`, `cost_month_override`, `daily_spend`, `comparison`). It is
  small, in the daily off-server backup set (`server/offsiteBackup.mjs`) and kept forever.
- Routes: `/api/costs/*` (signed-in only, read and write).
- No vault table: the vault stays small.

## 8. Rules
- Every amount is entered by Kalraj or by Claude from a document he points to. No guessed amounts in the seed: the ledger starts
  empty except the measured lines and the comparison prices.
- No paid calls. Nothing deleted. Currency kept per line (USD by default), never converted silently. A total with mixed
  currencies shows each currency.

## 9. The CloudPush platforms: fixed list, a different amount per client each month (added 2026-10-09)
Kalraj's setup: CloudPush publishes every client on the same cloud platforms. The **platforms are fixed**; the **amount differs per
client and per month**. At the end of each month he pulls each platform's official billing report, then enters the amounts himself or
gives the reports to Claude to enter. Typing 14 platforms × 40 clients as single ledger lines every month is not workable.

- **The platform list** (a cost setting, editable: add, rename, retire; never deleted). Seeded with the 14 from Kalraj:
  AWS, Azure, DigitalOcean, Vultr, Wasabi, Linode, Oracle, Backblaze, Bunny, IBM, OVHcloud, UpCloud, Scaleway, Netlify.
  - Category: publishing platforms ("Publishing platforms (CloudPush)").
  - No amounts are seeded.
  - The ledger and the comparison stay as they are: the ledger is empty, and the 5 comparison prices are the money-saved basis,
    not costs.
- **The month grid** (Costs → Platforms):
  - Pick a month. One row per active client, one column per platform, plus a "Shared" row for a bill that isn't per client.
  - Each cell is that client's amount on that platform for that month: type it, Tab to the next, saved as you go.
  - An empty cell reads "not entered" (never $0: $0 must be typed).
  - Row totals (per client), column totals (per platform) and the month's total.
  - "N of 560 entered" so it's clear what's missing.
  - A second view, "one platform", lists every client for one platform. It matches how a platform's billing report reads.
  - A cell is stored as a ledger line: once, vendor = the platform, client, month, category publishing,
    `dedupeKey: platform|<platform>|<client>|<month>`. Changing a cell corrects that line (the correction history stays), and
    clearing it voids it with the reason "cleared in the grid".
  - Nothing new in the report: these lines flow into by category, by vendor and per client like any other cost.
- **MCP** (Claude fills the grid from the reports):
  - `list_platforms`, `set_platforms`: add / rename / retire, with dryRun.
  - `platform_costs` (read): the month's grid, the totals and what's missing.
  - `set_platform_costs` (bulk, one month):
    - takes `[{platform, client (name, domain or id), amount, currency?}]`, up to 1,000 rows;
    - dryRun shows every cell before → after, and a client or platform it can't match is listed, never guessed;
    - idempotent by the dedupeKey (sending the same report twice changes nothing);
    - `evidence` names the report file.

---

## Build brief (for a laptop session)
Paste this into a new Claude Code session opened in the RankLens folder:

> You are the Costs builder. Build everything in `docs/COSTS-PLAN.md` (round 2: §9, the platform list and the month grid; §1–§8 are
> live).
> - Read first: `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`, `docs/memory/*.md`, then the plan.
> - Your files:
>   - new `server/costStore.mjs` and `server/costApi.mjs`, with their wiring in `server/index.mjs`;
>   - the daily spend log hook where the spend guard rolls its day (`createSpendGuard` in `server/companionMount.mjs`);
>   - `src/views/Costs.tsx` and `src/views/costs/*` (§9 adds `src/views/costs/Platforms.tsx`);
>   - the sidebar entry ("All clients" group, `src/components/layout/Sidebar.tsx`);
>   - the Costs section in `src/lib/report/portfolio.ts` and its screen;
>   - the backup set line in `server/offsiteBackup.mjs`;
>   - `mcp/tools/costs.mjs`.
>   - Keep shared-file changes small.
> - **This laptop is overloaded:**
>   - do NOT run the test suite, tsc, a dev server or a browser;
>   - write the code and its test files (copy the patterns of `test/baseline_report_check.mjs` and
>     `test/baseline_report_mcp_check.mjs`);
>   - commit, then `git fetch` and merge `origin/main`;
>   - push to the branch **`costs-builder`**, never to `main` or `claude/github-repo-push-84767e`.
> - The PM on the other Mac runs the tests, fixes what fails, deploys and tests it live.
> - End with a short report: what you built, the commit, the files, anything you weren't sure about. Plain words, no "still open"
>   lists.

---

## Built (2026-10-09, branch `costs-builder`)
What is where:
- **Store and routes:** `server/costStore.mjs` (`costs.sqlite`: `cost_line`, `cost_month_override`, `cost_event`, `daily_spend`, `comparison`, `comparison_edit`, `cost_setting`), `server/costMeasured.mjs` (the measured costs), `server/costApi.mjs` (`/api/costs/*`, signed in only). Wired in `server/index.mjs` as `startCosts()`; `/healthz` shows `up.costs`.
- **The numbers:** `src/lib/costs/` (`model.ts` months and lines, `report.ts` the month's report and the CEO section, `savings.ts` the comparison and its seed prices, `guard.ts` the card / bank refusal, `client.ts` the app's calls). Pure, shared by the server, the MCP and the screens.
- **Daily spend log:** `createSpendGuard` (`server/companionMount.mjs`) tells the log the day's totals after every write (`attachLog`). At start-up the log also takes in the earlier day files the guard already keeps in `STATE_DIR/spend/`, so it begins at the first day there is a record of.
- **Screen:** Costs, under "All clients" (`src/views/Costs.tsx`, `src/views/costs/*`): Overview, Ledger (Add cost, Change), Comparison.
- **CEO report:** "Costs and savings" in the portfolio (`src/lib/report/portfolio.ts`, passed in by `server/reportService.mjs`); it is on the Reports → All clients page.
- **MCP:** `mcp/tools/costs.mjs`: `add_cost`, `update_cost`, `list_costs`, `cost_report`, `cost_comparison`, `set_comparison_price` (listed in `docs/MCP-TOOLS.md`).
- **Backup:** `costs.sqlite` is in the daily off-server set (`server/index.mjs` offsite sources; `docs/RESTORE.md`).
- **Tests:** `test/costs_check.mjs` (logic and store), `test/costs_server_check.mjs` (a throwaway server), `test/costs_mcp_check.mjs`; `test/healthz_up_check.mjs` and `test/offsite_server_check.mjs` now expect `costs`.

Choices the plan left open:
- **What is "measured":** the daily spend log (DataForSEO, AI, Ahrefs and Semrush units); rank, map-pack and Local Finder checks counted from `serp_check` at the DataForSEO list price for their depth (counted, not billed: the line says so); `grid_scan.cost`, `area_pull.cost`, `kw_task.cost`, `serp_shot.cost`; `ai_run.cost_usd` and `ai_mention.cost_usd`; `lm_result.cost_usd` (LinkMap, category AI); the Link Plan's links ordered or later (price plus fees, by the month each link is planned for, as the Link spend screen does).
- **DataForSEO's month total** is the daily log's total. What the features add up to is shown beside it, and the rest is one line, "DataForSEO, not itemised" (Business Profile reads, index checks, backlink pulls), shared across clients. Where the log does not cover a month, the features stand alone.
- **Do not enter measured costs again.** DataForSEO usage, AI runs, LinkMap jobs and Link Plan links are counted by RankLens; the ledger is for subscriptions and fixed fees. Press release distribution is not counted yet.
- **Active clients for a month:** non-trashed projects, minus "My First Project", projects whose name starts with "Sample" and the ones the owner unticks on the Overview, and minus a client whose start date (`startedOn`) is in a later month.
- **Prices:** money is kept to a hundredth of a cent (rank checks cost fractions of a cent) and shown with up to four decimals below $1.
- **Comparison:** the five seed rows carry the plan's prices, the source "Review-site pricing, research of 2026-10-09 (not the vendor's own page)" and the date 2026-10-09. No CloudPush row is seeded (Kalraj enters them). A row's `matches` (`feature:grid`, `vendor:Ahrefs`, `category:publishing`) say which of our costs stand against it; each cost counts once however many rows it matches. A price per keyword with no keyword count is listed and left out of the total.

### Round 2 built: the CloudPush platforms and the month grid (§9)
- **Platforms:** the `platform` table in `costs.sqlite` (id kept when renamed, `retired` flag, every edit in `platform_edit`), seeded once with Kalraj's 14, no amounts. `Costs → Platforms → "Platforms"` adds, renames, retires and restores.
- **A cell is a ledger line** (`server/costStore.mjs` `setCells`): once, vendor = the platform's name, client, month, category publishing, `dedupeKey` `platform|<platform id>|<client id or shared>|<yyyy-mm>`.
  - Same figure again: nothing changes. A different figure: a correction on the same line (history kept).
  - Clearing voids the line with "cleared in the grid" and frees the cell, so it can be entered again (the voided line's key gets a `|voided|<id>` suffix).
  - A different currency voids the old line and writes a new one: nothing is converted.
  - A typed 0 is an entered cell; an empty one is "not entered".
  - Renaming a platform puts the new name on its lines (each gets an "edited" event); the key uses the platform id, so cells are still found.
- **The grid:** `src/lib/costs/platforms.ts` (`buildPlatformGrid`: a row per active client, the Shared row, "N of M entered" = active clients × platforms in use, totals per client, per platform and for the month; cells outside that count are said, not hidden). Screen: `src/views/costs/Platforms.tsx` (month grid and one-platform view; each cell saves when you leave it; a month opens on the one that just ended).
- **Routes:** `/api/costs/platforms` (list, edit), `/platforms/grid?month=`, `/platforms/cell`, `/platforms/costs` (a whole report, up to 1,000 rows).
- **The ledger list leaves the cells out** (`/api/costs/lines` returns `gridLines`; `?grid=1` includes them), so Ledger and `list_costs` are not flooded; the cells still count in by category, by vendor and per client.
- **MCP:** `list_platforms`, `set_platforms`, `platform_costs`, `set_platform_costs` (dry run lists every cell before → after; clients match by id, exact name or domain, or "shared"; an unmatched platform or client is in `skipped`, two different figures for one cell are in `conflicts`; the whole entry is one step, so a failure leaves the grid as it was).
- **Tests:** `test/costs_platforms_check.mjs`, `costs_platforms_server_check.mjs`, `costs_platforms_mcp_check.mjs`.
- **Choices:** a month later than the current one is refused (platforms bill at month end); the sample projects and clients the owner unticks have no row unless they hold an amount; cells for a platform that is later retired stay and show as a "retired" column that month.


## 12. The DataForSEO spend ledger (2026-10-14, docs/PROMPT-SPEND-LEDGER.md)
The "measured" DataForSEO figures above are counts times the list price: what RankLens *expects* to pay. From 2026-10-14 every DataForSEO call also goes
through one wrapper (`server/dfsClient.mjs`) into a ledger (`server/spendLedger.mjs`) that keeps what DataForSEO **charged**, who asked, and the account balance
before and after each run. From the day the ledger began a month's DataForSEO cost is the charged figure; earlier months stay "expected only". The routes are
`/api/costs/spend/*` (`server/spendApi.mjs`), the screen is Costs → DataForSEO spend, the MCP tools `dataforseo_spend` and `dataforseo_runs`. See the Blueprint's
Costs section for the flags and `docs/LINKMAP-API-CONTRACT.md` §17 (proposed) for LinkMap's own calls.

## 13. API usage per client: Ahrefs units, Mangools rows, Semrush units (2026-10-21)
The owner asked how much of each plan a client uses ("Precision used 3,000 Ahrefs units this month"). Until now only DataForSEO was per client (§12); the other three
were counted per DAY in `daily_spend` for the spend ceiling and nothing named a client. From 2026-10-21 every place that spends one of them also writes a row to
`api_use` (`server/apiUse.mjs`, in the cost store's own file; the sink every spender calls is `server/apiUseSink.mjs`): client (or "agency"), API, feature, units or
rows, how the figure was got (read back from Ahrefs' usage counter / counted from the rows that came back / the price list's estimate), who asked, run. `daily_spend`
and the spend guard are untouched. Units stay units: there is no price per unit in Costs, so none is shown and nothing is converted to dollars. The pure sums are
`src/lib/costs/apiUse.ts` (`monthUse`); routes `/api/costs/usage/month|months|uses`; the screen is Costs → API usage (`src/views/costs/ApiUse.tsx`); the MCP is
`api_usage` and `cost_report`'s additive `apiUsage`. Tests: `test/api_usage_check.mjs`, `test/api_usage_mcp_check.mjs`. Not counted: use before 2026-10-21 (nothing named a
client then), and the free Domain Rating check (0 units).
