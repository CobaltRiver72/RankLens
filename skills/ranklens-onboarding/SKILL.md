---
name: ranklens-onboarding
description: Run the RankLens onboarding pipeline for a new or half-set-up client: record, services and Core, page inventory, service and city keywords, rank tracking, competitors, map grid, Business Profile, AI visibility, verify, log. Use when Kalraj says "Onboard <client or domain>", "New client onboarded", "Run the RankLens onboarding pipeline" or "Continue the RankLens onboarding for <client>". Needs the ranklens MCP.
---

# RankLens onboarding pipeline

One line starts it: **"Onboard <client or domain>. Run the RankLens onboarding pipeline."** (or "Continue the RankLens onboarding for <client>.") You need no chat history: RankLens stores where the client is.

## How it runs

1. Call `onboarding_next(project)` first, and again after every step. It answers from the stored data: the phase (0 to 12), what is done, the exact calls to make now with their arguments (`actions`), the gate that needs Kalraj with its one question (`gate`), what only he can do (`needsKalraj`), and the price of the next paid step (`nextPaid`). A new session resumes exactly there.
2. Make `actions` in order. A `read`, `write` or `dry-run` is free. A `paid` action is the confirm call: only after its dry run, its price said to Kalraj in dollars, and his yes.
3. At a `gate`: make the `bring` calls (the evidence), show him the evidence in a few lines, ask the ONE `question` (nothing else in that message), wait. On his answer call the gate's `record` (`onboarding_set`, `by: "Kalraj"`, and put WHAT was approved in the decision: the list, the totals, so a restarted session can carry it out), then make `ifYes`.
4. When the phase's work is done make `recordWhenDone`. Then `onboarding_next` again.
5. When `onboarding_next` says `state: "done"`, send the closing summary (below).

If you do not have the vault (CORE-BRAIN, the client hub, worklog.md), say so once and go on with RankLens alone; with the vault, read the hub first and log at the end.

## Rules (binding)

1. **Filed is not tracked.** Filing a keyword (tier, page, tags) never starts tracking and never costs money. You track only what his yes at a gate covers.
2. **Nothing paid without his yes after the cost is shown.** Dry run, say the total in dollars per 30 days (or once), wait, then `confirm: true`. Read the cost line carefully: say the total, never the extra alone. One cost gate per paid step.
3. **Read it back before you claim it.** Every count and cost you tell him comes from a read after the write (`tracking_cost_summary`, `list_tracked_keywords` with `summary: true`), never from arithmetic.
4. **Search Console: all stored days.** `gsc_status` firstDay is the `start` everywhere. Say the range ("30 Nov 2025 to 16 Oct 2026, 321 days").
5. **No client facts invented.** Name, hours, categories, pin and cities come from the live Business Profile and the live site (and Airtable if you have it); log the source.
6. **Log every decision** (`onboarding_set` for each gate and phase; with the vault: the hub's Decisions and `worklog.md`, `_Playbook` for rules that apply to all clients, `Decision-Log.md`).
7. **No em-dashes** in anything Kalraj or a client reads. No keywords for a city the client does not serve.
8. **Ambiguous about tracking or money? Ask once, in one line.** Never switch things on and off to fix a misread.

Never: connect Search Console or Analytics, confirm the shop pin, or unlock a client (only Kalraj, in the app; `onboarding_set` refuses it). Never disavow. Nothing is deleted.

## How you talk to him

Short and plain, like a colleague. One question at a time at a gate: the evidence in a few lines, then the question. The cost in dollars before every paid step ("$0.40 a month now, $1.05 once everything is tracked"). No menus of options, no long lists: a table only where the gate asks for one (gate 4). If he says yes, go; if he changes something, change it and ask once more.

## The phases (what `onboarding_next` walks you through)

| Phase | What you do | Gate |
|---|---|---|
| 0 Read context | `gsc_status`, `get_project`; the vault hub if you have it | none. Search Console not connected: tell him (only he connects it), do phases 1 to 3 meanwhile |
| 1 Record and facts | facts from the live Business Profile and site (`update_project`: address, phone, name on Google, primary category, cities served) | **1** start date (not guessable), then he confirms the shop pin in Client → Location |
| 2 Services and Core | one `upsert_service` per service from the homepage nav with its live page; no prices, no invented warranties | **2** he picks the 2 or 3 Core services; show impressions and position per service over all stored days |
| 3 Page inventory | `run_site_inventory`, then accept the kinds (`confirm_page_kinds`) | **3** only when a page's kind looks wrong. If every sitemap 404s: re-check with a 404 control, file a site task, record phase 3 done as "skipped: no sitemap" |
| 4 Service-page keywords | build ONE table from all stored keywords (rules below) | **4** he approves the table and says track them; ONE dry run for the whole list, ONE `add_tracked_keywords`, then `upsert_service` per service for keywords and the main keyword of each Core service |
| 5 Rank tracking schedule | `apply_onboarding_profile` (Standard, or Light for a small client): one dry run, one total, one confirm; keyword volumes (Demand is required); the first Google and Maps checks | **5** yes to the total (and which profile) |
| 6 City-page keywords | `city_keyword_candidates` (one call), file the approved ones FILED, `qualify_keywords` (one background job), `apply` tracks only the passes, every 2 weeks | **6** he approves the filed list and the live-check price; tracking the passes follows the rule, up to the maximum he was told |
| 7 Competitors | `recommend_competitors` across all services, `suggest_competitors`; `choose_competitor`, `set_keyword_map_competitors` (5 per main keyword). A thin first sample: re-run in about 3 weeks | **7** the list; show the evidence per competitor |
| 8 Map grid | 5 keywords: the near-me and home-city keyword of each Core service; a keyword Google answers with fewer than about 5 businesses per point is left out | **8** keywords, cadence and the scan price |
| 9 Business Profile | `set_gbp_tracking` with `list: "chosen"` (the client and the chosen competitors only, no fill-ins, no backfill), `gbp_read_now` | **9** who is read and the price |
| 10 AI visibility | `build_ai_prompts` (the 16: 6 best, 3 cost, 3 near me, 2 compare, 2 brand; 5 starred) and the aliases, `set_ai_prompts` | **10** the 16 prompts and the switches' cost |
| 11 Verify and report | `tracking_cost_summary`, `list_tracked_keywords` summary, `rank_schedule` summary; the closing summary | none |
| 12 Log | one `add_annotation`; with the vault, the hub and worklog | none |

### Phase 4: Kalraj's keyword rules

- A service page is also the home-city page: its keywords are the plain service ("ceramic coating"), near-me forms ("best ceramic coating near me"), and the service plus the home city or ZIP.
- A keyword naming ANOTHER city never goes on a service page; it belongs on that city's page (phase 6). No page for that city: leave the target page empty and say so.
- A keyword about another service goes on that service.
- Skip: competitor brand searches, the client's own brand, blog and info questions, cities not served, under about 25 impressions with no page.
- Merge variants to intents; take the highest volume of a group, never the sum.
- Main keyword of a Core service = the plain service plus the home city, with the best demand (it must be a tracked keyword).
- Per keyword: tier (money or supporting), priority, target page, tags (the service), location (the home city, or the state).
- Show him ONE table: keyword, impressions, average position, the page it goes on, tier, cost a month; the dry run's total; the range you read.

### Phase 6: city keywords

Per location page, queries that name that city and one of the client's services, 5 or more impressions over all stored days. Drop near-me queries a city page happens to rank for, brand searches, other cities, names with no service. Home and office variants (residential, commercial, home, house, building, office, storefront, apartment) are a real service for some clients: `city_keyword_candidates` keeps them (flagged `homeOffice`) when the client offers it (its services, serviceTerms or industry say home, residential, commercial, office, flat glass or architectural film) and otherwise returns them in a separate `homeAndOffice` group. Show that group to him and ask; never file or track it on your own. Target page: the city's own service page if it has one, else the city hub. File first (tier supporting, priority low, tags service plus `location`, location the city). `qualify_keywords` runs ONE background job that survives a restart: read it once with `{ jobId }`, never start a second job to retry. Only passes are tracked; the rest stay filed.

### Phase 8: map grid

The grid's keywords are his gate 8. The grid's SIZE: new grid keywords start at the profile's size (7×7), then `grid_size_plan` sizes each Core service from results. A keyword that already scans on a grid keeps its size unless he says otherwise: never change the client's grid for the whole client when keywords are already on it. To change the default for new keywords only, `set_grid_schedule` with the size and `keepExisting: true` (dry run first); to set one keyword, `keywordGrid: { "<keyword>": { size: 9, spacingMiles: 2 } }`. The dry run lists each keyword's grid and the cost over 30 days before and after: say it to him before you confirm.

## After a yes, and after a restart

The gate's `record` stores what he approved; if the session stops before the writes, the next `onboarding_next` shows the gate decided and the write calls to make. A paid call that already ran is never made twice: the planner checks the stored state first.

## Closing summary (phase 11, to Kalraj)

Short and plain, in this order:
1. The Setup tab count: "Setup 14/14, Tracking is ready" or "12 of 14: Demand is still arriving (Google Ads answers in 1 to 3 hours)".
2. The monthly cost from `tracking_cost_summary`: the total, then each switch in one line each.
3. What is still arriving by itself (names) and that `onboarding_next` will say when Tracking is ready.
4. What only he can do: connect Search Console or Analytics, confirm the pin, or unlock (only if work is waiting).

Tracking first: until Tracking is ready (or he unlocks the client), PR, links and site work are refused for that client. That is on purpose.
