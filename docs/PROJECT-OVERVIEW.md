# RankLens: the whole project on one page

> **RankLens v1 is DONE (2026-10-08).** Everything in the plans is built, reviewed, fixed and live. What's on, what
> costs money and how to switch each feature on: **`docs/SWITCHES.md`**. The section "7. What is left" below is kept
> as history; what's left now is LinkMap's side (its own `SEO-ENGINE-PLAN.md`) and using RankLens.

Written 2026-10-01 by the main session, for whoever continues: either
laptop's Claude, or a person.

- **How to work:** `docs/START-HERE-NEW-LAPTOP.md`, including its Progress
  log.
- **Rules:** `docs/memory/`.
- **Details:** `docs/HANDOFF-2026-09-25-mcp-read-write.md`, the log of every
  build.

---

## 1. What RankLens is, and the end goal

RankLens is the SEO suite the agency (Shop Positioner) runs about 40 client
sites from, aiming for 60. They are mostly auto detailing, tint and PPF shops.
It brings each client's real data into one place:
- Google Search Console;
- backlinks from GSC, Ahrefs, Semrush and Mangools;
- rankings;
- local data;
- the work done for the client.

Claude can then run the SEO month through the MCP. It finds problems, plans
the work, buys and verifies links, sends PRs, and proves what worked.

**End goal:** one morning check covers every client. RankLens shows which
5–10 sites need attention and why. Every link and PR is on record: what went
out, where, what it cost and what it did. Each month's plan and the client
report are drafted from real data, with nothing invented and nothing touched
without the user's say-so.

---

## 2. How it is built

| Part | Where | What |
|---|---|---|
| Web app | `src/` (React + Vite, IndexedDB via Dexie) | Every screen. The browser holds a copy of the data and syncs it to the server ("the vault"). |
| Server | `server/index.mjs` (Node 22, on Hostinger) | Sign-in; the vault (one JSON store, saved by the browser or patched by record); the Search Console store (SQLite, the lifetime history); file store; backups; background jobs. |
| Companion | `companion/` (mounted in the server) | Google OAuth + Search Console API, Ahrefs/LinkDetective/DataForSEO/Serper calls with spend ceilings, the client registry. |
| MCP | `mcp/server.mjs` (runs on the user's laptop) | 92 tools that let Claude read and write RankLens (list in `docs/MCP-TOOLS.md`). |
| Storage | Hostinger disk + Cloudflare R2 | Vault JSON; GSC SQLite (`gsc.sqlite`); R2 `ranklens-backups` (daily off-site sets, 5 GB cap) and `ranklens-files` (images/PDFs/HTML snapshots, 4 GB cap). R2 bill: $0. |
| Live site | https://saddlebrown-horse-415982.hostingersite.com | Deploys from branch `claude/github-repo-push-84767e` about 2 minutes after a push. Always push `main` and that branch together. |

---

## 3. Every screen

**Per client** (sidebar, top group):

| Screen | What it's for |
|---|---|
| Today's Focus | The client's to-do for today: alerts, due work, opportunities. |
| Client | The client's facts: business details, owner, services, cities, brand terms, exclusions. |
| Schema | Structured-data builder and checks. |
| Keywords | Every Search Console query for a date range: clicks, impressions, position, branded/intent/city. |
| Pages | Every page with its queries; page history. |
| Cannibalisation | Two or more pages ranking for the same keyword. |
| Local | Place × service grid: local demand, position, competitors (US Census places). |
| Backlinks | Reconciled backlinks across tools, quarantine, anchors, **Links to a page**. |
| SERP Tracker | Paid SERP checks (depth up to 100, cost shown). |
| Rank Tracker | Tracked keywords' daily position from the stored GSC history, plus SERP points. |
| Issues | The client's problem register (audit findings, severity, evidence). |
| Work Plan | The month's planned work and the work log (done, with dates). |
| Link Plan | Planned and bought links per month against the budget. Each link opens a **kit sheet**: article, link, images, author, pre-order checks, **Costs** and **Results**. |
| Monthly PR | The client's press releases: versions, approval lock, fact check, syndication URLs with 404 control test, independent sources. |
| Game Plan | Longer-term opportunities, archived when done. |
| Imports | **Connect Google Search Console** (the only place a client is connected), plus GSC and backlink CSV imports. |

**All clients** (sidebar, bottom group):

| Screen | What it's for |
|---|---|
| Portfolio | Every client's 28-day clicks, impressions and position against the 28 days before; Search Console history state; the read-only connection check; **Needs attention** alerts. |
| Link spend | Spend, paid, verified links and cost per verified link, by client or by vendor. |
| Campaigns | Playbooks applied across clients by month (who hasn't had X done). |
| Issues · all clients | Every client's open issues by severity. |
| Link Marketplace | The vendor directory (prices, DR, status). |
| Claude activity | Everything Claude changed through the MCP. |

---

## 4. What Claude can do (MCP, 92 tools, full list in docs/MCP-TOOLS.md)

- **Read:**
  - clients and summaries;
  - keywords, pages, GSC history and top opportunities;
  - rank history and movers, SERP snapshots;
  - backlinks, gaps, anchors, links to a page;
  - local grid, cannibalisation;
  - issues, work plan and log, game plan, campaigns;
  - link plan, vendors;
  - PR releases, syndication report;
  - `alerts`, `fleet_overview`, `placement_report`, Google updates;
  - activity.
- **Write:** every write supports dryRun and records who and why (evidence).
  - work items, issues, annotations, tracked keywords, playbooks;
  - link plan items, budgets, `verify_link_placement`;
  - placement kits, author profiles, `record_live_version`, `record_cost`;
  - PR releases: draft and update, `approve_pr_release` (needs the user's
    quoted yes), `add_syndication_urls`;
  - `add_google_update`;
  - `connect_gsc_property` (preview first; only with the user's yes).
- **Never:** hard deletes, disavow, connecting Search Console on its own.

---

## 5. Hard rules (binding: full text in docs/memory)

1. **Search Console:**
   - Only the user connects a client to a property: on Imports, or through
     MCP `connect_gsc_property` after their explicit yes.
   - A connected client then syncs in the background.
   - Nothing syncs without Google connected.
   - Nothing auto-connects.
2. **Data:**
   - Never write the live vault without a reason; test on throwaway data.
   - No hard deletes; cancel or archive instead.
   - No "disavow".
   - Never invent authors, social profiles or data. Label test data.
3. **Placements and PRs:**
   - Pre-order checks are warnings.
   - **Hard blocks:** the agency name anywhere, even hidden in HTML; an author
     not on the client's saved list; disavow.
   - An approved PR is locked; a change becomes a new version.
4. **Money:** R2 stays free (5 + 4 GB caps). Never store card or bank
   details. Ask before spending, and before anything touching Cloudflare.
5. **Accuracy:** show numbers only for clients being synced. Before/after
   results are "indicative, not proof" when anything else overlaps.

---

## 6. What is done (with dates)

- **2026-09-25: MCP read and write.** 92 tools by 2026-10-01. Roadmap #1.
- **2026-09-28:**
  - Links to a page;
  - Cannibalisation;
  - DR from the metrics cache;
  - the storage decision: stay on Hostinger SQLite.
- **2026-09-29:**
  - Hostinger hardening for the GSC store: worker threads, paced backups,
    sliced deletes; the self-test passed 14/14;
  - loading only what's needed;
  - deletes reaching the server;
  - the off-site R2 backup (live, $0);
  - Portfolio (roadmap #3);
  - alerts (roadmap #4);
  - 32 project domains filled;
  - the phone-width top bar.
- **2026-09-30:**
  - the Search Console hard rules and background sync of connected clients;
  - `connect_gsc_property`;
  - round 7 Sessions A (file store, tables, server guards), B (kit and
    checks), C (PR), D (verification and monitor) and E (costs and results,
    Link spend);
  - the Google updates list.
- **2026-10-01:**
  - the R2 file store verified live;
  - Pristinedetailmn disconnected (wrong property);
  - the handoff to the new laptop.

**Clients:** 39 projects; 23 connected to Search Console and syncing; 15 not
connected. Five have no Search Console access yet: Superior Sounds,
Pristinedetailmn, Saints Auto Glass, Car Kulture and Pure Precision.

---

### 2026-10-03 → 2026-10-08: competitors, local, AI, LinkMap connection, reports (v1 complete)
- **Competitors:**
  - competitors per keyword and the daily rank schedule;
  - competitor backlinks (imports and API pulls), Compare, the link gap, junk-link detection;
  - "What it takes" (links needed, pace, anchors, sites first);
  - the Competitors page (organic / map pack / both), the SERP change log and "who moved when".
- **Local:**
  - exact-pin checks with saved proof (bad checks set aside);
  - map pack top 10;
  - Business profiles (GBP);
  - the map grid (BrightLocal-style);
  - all shops nearby;
  - keyword volumes and $ worth;
  - Local Finder, the Local Services Ads flag, SERP screenshots.
- **AI visibility:** ChatGPT, Gemini, AI Overviews, AI Mode, Copilot, plus Claude and Perplexity after a price
  check. It covers prompts, samples, citations, sources, competitors, LLM Mentions and sentiment.
- **LinkMap connection** (`docs/LINKMAP-API-CONTRACT.md`):
  - integration tokens and the read API;
  - a job queue LinkMap pulls from;
  - results, Decisions (Apply / Add to Work Plan);
  - the site plan (prune / merge / 301 on approval cards, no redirect chains);
  - observations, which mark approved work done from LinkMap's crawls.
  - It was proven live on SFSC on 2026-10-07.
- **Automatic client reports:** work marked done by evidence, plain client lines, monthly drafts on the 4th that you
  approve and lock, a private share link, one style. Nothing is ever sent automatically.
- **Reviews:** five independent code reviews (LinkMap API, Decisions, AI-1 and the grid, site plan and reports, AI-2/3
  with volumes and extras), every finding fixed and verified.
- **Live fixes found by these checks:**
  - a missing root package that had stopped the market store;
  - the server's loopback calls to itself on Hostinger;
  - the CSP reaching the browser through a meta tag.
- **MCP:** 145 tools. Tests: 136+ suites.

## 7. What is left, and when the project is finished

### Stage 1: finish round 7 (≈3–4 h). DONE when every box is ticked
- [ ] Session D re-reviewed. The monitor's in-process writes go through the
      412 precondition, the guards, the write lock and tombstones; hostile
      HTML is fast; there's no hourly loop and no false "lost".
- [ ] Placement monitor turned on, with its first runs watched and clean.
- [ ] Acceptance 1–9 (`docs/ROUND-7-PLAN.md`) pass on throwaway data, each
      written in the Progress log.
- [ ] Kit sheet (Costs/Results), Monthly PR, Link spend and Portfolio
      checked at 1024 and 375 px.
- [ ] "ROUND 7 DONE" written in the Progress log.

### Stage 2: the rest of the roadmap (`docs/ROADMAP-2026-09-25-seo-suite.md` §3)
- [x] **#5 Draft monthly plan per client (built 2026-10-01):** from alerts, opportunities,
      issues, playbooks and the link budget, as draft work items the user
      approves.
- [x] **#6 "Did it work?" for every finished task (built 2026-10-01):** before/after for the
      page or keyword at `doneOn`. Reuse `src/lib/placement/results.ts`. It
      shows on the Work Plan and in the MCP.
- [x] **#7 Monthly client reports (built 2026-10-01, neutral style: the Shop Positioner skin wasn't on this laptop):** one per client, in batch. Wins, work
      done, links/PR with costs and results. Use the existing
      `seo-report-deck` style (Shop Positioner skin).
- Batch export is bounded to four clients at a time and has been exercised against a 40-client throwaway fleet; duplicate display names receive distinct file names.
- [ ] The user's UI/UX list (not supplied yet; current candidate: Monthly PR's wide placements table on a phone).
- [x] A cleanup action for orphaned GSC data (cornerstonetint.com, 490
      days): admin-only, backup first, the user's yes. **Built 2026-10-01, not run:** Portfolio → "Search Console history no client uses" → Remove…

### Stage 3: LinkMap integration (on hold until JEV works inside LinkMap; `docs/PLAN-2026-09-25-linkmap-integration.md`)
- [ ] Phase 0 (RankLens side): read-only API tokens,
      `GET /api/links/inbound` and `/api/links/pages`, the canonical-page
      fixture.
- [ ] Phases 1–3 are on the LinkMap side; their prompts are in that plan's
      §10.

### When is the project finished?
**RankLens v1 is done** when Stages 1 and 2 are ticked. In practice that
means:
- every connected client syncs in the background;
- the Portfolio morning check works;
- every link and PR is on record with cost and results;
- monthly plans and reports are drafted from real data;
- all tests pass, and the live site checks out.

After that comes ongoing SEO work, with Stage 3 when LinkMap is ready.

**Rough time:**
- Stage 1: one working session, about 3–4 hours.
- Stage 2: core roadmap items are built; remaining work is UI/UX feedback and final checks.

---

## 8. How to keep going if a budget runs out
- Work in small steps. After each: all tests pass, then push both branches,
  then write a line in the Progress log (`docs/START-HERE-NEW-LAPTOP.md`).
- **To pick up on either laptop:** "git pull, read docs/PROJECT-OVERVIEW.md
  and docs/START-HERE-NEW-LAPTOP.md including the Progress log, and continue
  from where it stops."
- The old laptop's Claude reviews the new laptop's work when its limit
  resets, from the same log.
