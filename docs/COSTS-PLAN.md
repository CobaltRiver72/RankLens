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

---

## Build brief (for a laptop session)
Paste this into a new Claude Code session opened in the RankLens folder:

> You are the Costs builder. Build everything in `docs/COSTS-PLAN.md`.
> - Read first: `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`, `docs/memory/*.md`, then the plan.
> - Your files:
>   - new `server/costStore.mjs` and `server/costApi.mjs`, with their wiring in `server/index.mjs`;
>   - the daily spend log hook where the spend guard rolls its day (`createSpendGuard` in `server/companionMount.mjs`);
>   - `src/views/Costs.tsx` and `src/views/costs/*`;
>   - the sidebar entry ("All clients" group, `src/components/layout/Sidebar.tsx`);
>   - the Costs section in `src/lib/report/portfolio.ts` and its screen;
>   - the backup set line in `server/offsiteBackup.mjs`;
>   - new `mcp/tools/costs.mjs`.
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
