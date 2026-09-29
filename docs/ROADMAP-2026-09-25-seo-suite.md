# Roadmap: RankLens as the SEO suite for 60 sites a month

**Written:** 2026-09-25, by session `claude/ranklens-rate-limiting-1bffa8`.
**Goal (the user's words):** *"I want this to be an SEO suite, so it'll be easier for me to manage 60 sites per month, make SEO plans, find problems and fix them, and increase the rankings of the websites."*

## Order of work

| # | What | Status |
|---|---|---|
| **1** | **MCP read + write**: Claude runs every client through RankLens (§2) | **Built 2026-09-25** — see [`HANDOFF-2026-09-25-mcp-read-write.md`](HANDOFF-2026-09-25-mcp-read-write.md) and [`MCP-TOOLS.md`](MCP-TOOLS.md) |
| 2 | All sites into the lifetime GSC store; backup and compaction fixes (§3.1) | **On hold (2026-09-28)**: the storage is chosen first (Hostinger SQLite or Cloudflare), built and tested bug-free; only then is lifetime GSC loaded for every client. Comparison and recommendation: [`STORAGE-COMPARISON-2026-09-28.md`](STORAGE-COMPARISON-2026-09-28.md). The interrupted-backup bug is fixed for the two clients already stored |
| 3 | Portfolio screen: every client on one page (§3.2) | After 2 |
| 4 | Automatic alerts (§3.3) | |
| 5 | Draft monthly plan per client (§3.4) | |
| 6 | "Did it work?" on every task (§3.5) | |
| 7 | Monthly client reports in one batch (§3.6) | |
| — | LinkMap integration | **On hold** until JEV works inside LinkMap. See [`PLAN-2026-09-25-linkmap-integration.md`](PLAN-2026-09-25-linkmap-integration.md), prompts in its §10 |

Smaller items to fit in between: **Links to a page** (paste a URL, see every backlink to it; doesn't depend on LinkMap) — **built 2026-09-28**, Backlinks → Links to a page and MCP `links_to_page`, see the handoff §10 — and a **keyword cannibalisation report** (two pages ranking for the same keyword; the data is stored) — **built 2026-09-28**, the Cannibalisation screen and MCP `cannibalisation_report`, handoff §12. It covers only the clients in the lifetime store until the storage decision.

## 1. The diagnosis

Almost every screen is about **one client at a time**: Keywords, Pages, Backlinks, Anchors, Work Plan, SERP, Schema. The only screen that covers every client is **Campaigns**. With 60 sites the hard part isn't analysing one site. It's knowing **which sites need attention today, and what to do there**. Today that means opening 60 clients.

The server now keeps every day of Search Console data per tracked site (SQLite, `server/gscStore.mjs`), so it can compare all sites in a fraction of a second. That makes a fleet view possible.

## 2. Priority 1 — MCP read and write (the spec, as given by the user)

Claude sessions in the SEO vault (`/Users/kalrajvirk/Claude/Projects/SEO-Main`) use RankLens through `mcp/server.mjs`, which was read-only. The goal is for RankLens to be the suite Claude runs every client from: find problems, store them, plan the month, log what was done, track rankings, and plan links from the marketplace, reading and writing safely.

### 2.0 Safety rules for every write tool (non-negotiable)
1. Writes change only the records they touch. Never PUT a whole vault built from a stale copy. Use the existing `X-Vault-Base-Mtime` precondition; on conflict, re-read, re-apply the one change, retry (max 3), then fail loudly.
2. Never hard-delete. Use the app's own soft states (status `dropped`, `archivedAt`), same as the UI, so the upsert-restore can't resurrect or lose data.
3. Every write tool takes `dryRun` (default false) and returns the exact before/after.
4. Every record Claude creates carries `createdBy: "claude"`, `updatedBy`, and an optional `evidence` (vault file path or URL).
5. Idempotency: create tools accept a `dedupeKey`; calling twice with the same key returns the existing record.
6. Reject unknown projects. Every tool accepts a project by name, domain or id, and resolves domains with or without www/https/trailing slash. Backfill a canonical domain field where `client` is null.
7. Build and test against a throwaway test project first. Tests go in `test/`.
8. **Never expose disavow generation or suggestions through MCP**, and strip disavow wording from tool outputs. Agency rule since 2026-09-25: we never disavow. The in-app generator can stay.

### 2.1 Work Plan / Work Log (WorkItem)
`create_work_item`, `bulk_create_work_items`, `update_work_item`, `complete_work_item` (done, doneOn, observed), `list_work_items` (status, month, area, subject contains, overdue). Keep `work_plan` / `work_log`.

### 2.2 Issues register (new)
Per-project "problems found", separate from the plan, permanent and diffable. Fields: id, projectId, title, category (technical, on-page, content, duplication, internal-links, schema, links, gbp, speed, entity), severity (critical/high/medium/low), url or subject, evidence (text + vault path), sourceTool (linkmap, ahrefs, semrush, gsc, infranodus, live-check, manual), status (open, verified, in-progress, fixed, wontfix), firstSeen, lastVerifiedAt, verifiedHow, linkedWorkItemIds, dedupeKey.
Tools: `create_issue`, `bulk_create_issues`, `update_issue`, `verify_issue`, `list_issues`, `issue_summary`, `link_issue_to_work_item`. UI: per project plus a fleet rollup.

### 2.3 Game Plan
`create_game_plan_item`, `update_game_plan_item`. Keep `game_plan`.

### 2.4 Playbooks and Campaigns
`list_playbooks`, `create_playbook`, `update_playbook` (add/retire steps with the existing key-revival logic), `apply_playbook` (playbook, month, projects or "all"; idempotent per project+step+month), `campaign_grid` (who hasn't had X done this month). Keep `campaign_status`.

### 2.5 Annotations (timeline events)
`add_annotation` (date, label, kind: launch, redirect, title, content, schema, links, gbp, algorithm-update), `list_annotations`. `gsc_history` and rank series return the annotations inside their range. (SoFreshSoClean's rebuild went live 2026-05-19, the same day as the main cliff; seeing that took four agents because nothing was logged.)

### 2.6 Rank Tracker
Reads: `list_tracked_keywords`, `rank_history` (per-point source and ranking URL), `rank_movers`, `serp_snapshot`. Writes: `add_tracked_keyword`, `update_tracked_keyword`, `set_target_page` (flag cannibalisation when the ranking URL is not the target). Provenance on every point: source, fetchedAt, location.

### 2.7 Link Marketplace
Reads: `list_vendors` (filters: category, DR/traffic/price range, status, metric freshness, dofollow, language/country), `vendor_detail`. Writes: `update_vendor_status`, `create_link_plan_item` (project, month, target page, anchor type/text, vendor, price, status planned/ordered/live/verified/lost, liveUrl, verifiedAt, linked WorkItem), `link_plan` (with budget used vs set), `set_link_budget`, `verify_link_placement` (fetch the live URL, confirm the link, record rel, anchor, status), `anchor_plan_check` (current anchor mix + planned links; warn when exact-match gets too high).

### 2.8 Site data (reads)
`list_site_pages`, `redirect_results`, `verification_results`, `intake_answers`, `profile_entries`.

### 2.9 Fixes to existing read tools
- `anchor_report` ignores quarantine: add `excludeQuarantined` (default true) and a quarantine read tool.
- `list_backlinks` / `backlink_gaps` cap at 5,000: cursor pagination everywhere.
- GSC-only link rows have no source URL: mark `sourceUrlUnknown: true`.
- `keywords_by_city` parses fragments as cities ("…legal in Georgia" → "Legal, In"): validate against a real place list.
- `refresh_data` hit 429 right after a refresh: back off and say "rate-limited, retry after N s".
- New `fleet_overview`: per project, 28-day clicks/impressions/position vs previous 28, open issues by severity, open and overdue work, last activity, link budget used.

### 2.10 Acceptance
A test run on a test project that: creates, updates, completes and soft-drops a work item; creates and verifies an issue; applies a playbook to a month for 2 projects; adds an annotation that then appears in `gsc_history`; adds a tracked keyword; creates a link plan item and verifies a placement; and proves a stale-base write gets a conflict and retries cleanly without losing a concurrent browser edit. Then a list of every new tool with its input schema.

## 3. After the MCP work (the portfolio roadmap)

### 3.1 All sites into the lifetime store
- Only SoFreshSoClean and NVS are tracked now. Add a "Track all" step and let the 16-month backfill run in batches.
- **First:** the store keeps 7 daily full backups. At ~8 MB per site, 60 sites ≈ 500 MB, so 7 copies ≈ 3.5 GB on Hostinger. Switch to compressed weekly backups before loading everyone.
- `compactIfSparse()` runs `VACUUM` synchronously and pauses the process for a second or two; that grows with the store. Move it off the request path (audit open item 13).

### 3.2 Portfolio screen
One row per site, ranked by "needs attention": 28-day clicks vs previous 28 and vs last year with a trend line; keywords moving on/off page 1; pages losing traffic; striking-distance keywords (4–15); last work done and what's due next. The morning check: open only the 5–10 sites that need you.
- Must be built from small per-client summaries computed on the server, never full rows: big live ranges are currently fetched whole (audit open item 12, up to 1,000,000 keyword×page rows on "All stored history").
- Shares its numbers with MCP `fleet_overview` (§2.9).

### 3.3 Automatic alerts
The server fetches every 6 hours, so it can flag: a sitewide drop, a money page losing clicks, a keyword falling off page 1, two pages competing for one keyword, lost backlinks. Shown in the Portfolio screen; optionally a daily email or Slack message.

### 3.4 Draft monthly plan per client
RankLens drafts next month's Work Plan with the reason behind each item ("refresh /ceramic-coating: clicks down 38% since June", "6 keywords at position 5–9", "40 backlinks but no internal links", "anchors 70% exact-match, diversify"). The operator approves or edits.

### 3.5 "Did it work?"
When a task is marked done, compare the page's clicks and position before and after from the stored history. Over time, this shows which kinds of work move rankings for these clients.

### 3.6 Monthly client reports
One report per client, all generated at once, from the same numbers.
