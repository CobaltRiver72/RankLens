# Onboarding pipeline and the "tracking first" lock (2026-10-22)

Written by the PM session ("RankLens General Builder") from Kalraj's brief
`SEO-Main/_Review/2026-10-22-RankLens-Onboarding-Pipeline-PM-Brief.md`. That brief records the full real onboarding of Precision Auto
Styling: 6 days, hundreds of single tool calls, 10 decisions that are Kalraj's. This plan adds his rule of the same day.

> "I don't want anyone to do PRs or backlinks or any of this stuff without setting up the proper tracking first. How are you going to
> know whether what you did performed well? There's no point doing a PR and setting up the tracking a month later."

## Part 1. The "tracking first" lock

### 1.1 Tracking ready = every item below is DONE for the client, measured from stored data (not ticked by hand)
| # | Item | Done when (read from RankLens's own data) |
|---|---|---|
| 1 | Search Console | Connected, with history stored (`gsc_status` firstDay). |
| 2 | Start date and baseline | `startedOn` set, and the start baseline written (the frozen "before" picture). |
| 3 | Shop pin | `homePoint` confirmed (rank, Maps and grid checks run from it). |
| 4 | Services and Core | Services filed with pages; Core services picked; a main keyword per Core service. |
| 5 | Google rankings | Service keywords tracked, the schedule on (computer and phone by default), AND a first check of each stored. |
| 6 | Google Maps | Maps checks on AND a first Maps result stored. |
| 7 | City keywords | Only if the site has location pages: city keywords filed and qualified (the live top-50 check run), passes tracked. |
| 8 | Competitors | Website competitors chosen; map competitors on each main keyword. |
| 9 | Map grid | At least one keyword scheduled AND a first scan stored. |
| 10 | Business Profile | Own-profile tracking on AND a first read stored (reviews, posts, profile). |
| 11 | AI visibility | Prompts set (the hand-written set), tracking on, AND a first cycle of answers stored. |
| 12 | AI per keyword | The AI-for-each-keyword switch on AND a first read stored. |
| 13 | Demand | Keyword volumes read for the tracked keywords (the Local demand / By city data). |
| 14 | Google Analytics | Connected (only Kalraj connects it). **Decision 3: required or recommended.** |

"Switched on" is not enough: a **first result must be stored**, because that first result is the "before" every report measures against.

### 1.2 What is locked until Tracking ready (decision 1)
Proposed:
- **Monthly PR:** creating or approving a release.
- **Link Plan:** planning or buying a link (new items; the marketplace's "Plan a link"; the gap's "Plan a link").
- **Placement kits:** new kits.
- **Work Plan:** new work on the website or the Business Profile (page edits, titles, schema, GBP posts, categories). Research and
  setup work stays open, because setting up tracking IS work.
- **Claude, through the MCP:** the same writes refuse with "Tracking isn't ready for <client>: missing X, Y" (`create_pr_release`,
  `create_link_plan_item`, `create_placement_kit`, `create_work_item` / `bulk_create_work_items` for site and GBP kinds, `file_link`).
- Never locked: reading anything, reports, imports, tracking setup itself, and fixing a broken site (an "urgent fix" kind).

### 1.3 Override (decision 2)
Proposed: Kalraj (the app, never Claude) can **"Unlock anyway"** per client, with a short reason. It is logged in the Change Log
with who, when, the reason and what was missing. The lock re-arms if a tracking item breaks later (e.g. Search Console disconnected).

### 1.4 Where it shows
- **Client page → Setup** (new tab):
  - the 14 items with status (Done / Missing / Waiting for first data), what each costs a month, a "Set it up" link or button per item,
    and Kalraj's decisions recorded (who, when);
  - a big status line: **"Tracking ready since 23 Oct"** or **"3 of 14 to go"**.
- **The locked screens** (Monthly PR, Link Plan, Work Plan): a banner "Tracking isn't ready for Precision: missing Map grid, AI per
  keyword. Finish setup →".
- **Portfolio:** a "Tracking" column (Ready / 11 of 14).
- **MCP:**
  - `onboarding_status(project)` returns the items, the phase, the gates and the costs;
  - every refused write names the missing items.

## Part 2. The onboarding pipeline: from 6 days to about 90 minutes of Claude time

You type 3 lines; Claude runs the pipeline in your brief (phases 0 to 12), stops only at your 10 gates, and shows the cost before every
paid switch. A new session picks up where the last one stopped. What makes that possible, ranked by time saved:

| # | Build | Kills this friction (brief §5) | Rough time saved per client |
|---|---|---|---|
| 1 | **Onboarding state per client:** phases 0 to 12, gate decisions, costs approved, stored in RankLens; `onboarding_status` / `onboarding_set`; the Setup tab above. Shared with the lock. | "continue" with no chat; ambiguity errors (13) | hours of re-explaining |
| 2 | **Bulk keyword tools, one dry run and one total cost:** `add_tracked_keywords` (array: tier, page, tags, location, cadence, device, depth, track), `update_tracked_keywords`, `untrack_keywords`, cadence/device/depth on FILED keywords too; three clear states (filed / tracking / retired). | 100+ single calls (1, 5, 6) | ~1 day |
| 3 | **`qualify_keywords`:** a list, depth, devices, the rule ("track if in the top 50 on either device, biweekly"). Price first, then ONE background job that survives restarts, a compact result table, and `apply: true` tracks the passes. | Phase 6 by hand, hung paid checks, lost jobs (2) | ~1 day |
| 4 | **`city_keyword_candidates`:** per location page, the queries naming that city and a service of the client's (5+ impressions), with on-roster and wrong-page flags. One call. Home and office queries (residential, commercial, home, office...; Kalraj 2026-10-23: "we have a wide variety of clients") are kept, flagged `homeOffice`, when the client offers that service (services, serviceTerms or industry say home, residential, commercial, office, flat glass or architectural film); otherwise they come back in a separate `homeAndOffice` group for Kalraj, never dropped and never filed by the pipeline on its own. `excludeWords` still overrides. | 17 calls plus a hand filter (7) | ~2 hours |
| 5 | **Compact reads:** `positions_table(keywords, devices)` (keyword, device, position, ranking page, map pack) from stored checks; `summary: true` on `rank_schedule` and `list_tracked_keywords`; **`tracking_cost_summary`** (every switch, per 30 days, total, matching the screens to the cent). | 60 snapshot calls, giant reads, cost split over many calls (3, 4, 8) | ~2 hours |
| 6 | **Onboarding profile** (built 2026-10-23; changed the same day): your defaults saved once (computer and phone, weekly, depth 20, Maps same, city keywords biweekly, GBP reviews and posts with no backfill, chosen competitors only with a cap, AI Core and AI per keyword **monthly on the 4 list-priced platforms** (Kalraj, 2026-10-23: every client under $200 a month together), **keyword volumes ON but read ONCE** (a one-time cost, no monthly refresh; Google Ads gives one number for computer and phone together, DataForSEO has no device split), and **the map grid sized from results**, below) and applied with ONE confirm that shows the whole monthly cost, with the one-time costs apart. | 10 separate switch calls | ~1 hour |
| 6b | **Map grid size from results** (`grid_size_plan`, Kalraj 2026-10-23): per Core service, scan its top 3 keywords at 7×7 (price first, confirm). STRONG = the client in the Maps top 3 at 80% of points or more (the average of the 3; the 80% is a profile setting). Strong → the next step, one at a time with its price first: 9×9, then 3 mi apart, then zoomed out one step; stop at the first step that is not strong. The service settles on that step (or the widest when strong all the way; a service weak at 7×7 stays 7×7), and the size applies to ALL its keywords on the grid schedule (stored per keyword in `mapGrid.keywordGrid`). **A grid by hand (Kalraj 2026-10-23, Precision's 5 keywords at 9×9):** a keyword that already scans on a grid keeps its size unless Kalraj says; new ones start at the profile's size. `set_grid_schedule` takes `keywordGrid` (or `keyword` + size/spacing/zoom) for one keyword and `keepExisting: true` to change the client's default without touching the keywords already on (it pins each to its current grid first); the dry run shows each keyword's grid and the cost over 30 days before and after. GMB → Map grid → Scan settings has the same choice per keyword (the client's grid, or its own). `grid_size_plan` apply never overwrites a grid set by hand. Results and the size per service are recorded in `project.onboarding.gridSizing` (shown on the Setup tab and by `onboarding_status`) for the pipeline. | Guessing the grid size | accuracy and money |
| 7 | **AI prompt builder:** your 16-prompt pattern (6 best / who to hire, 3 cost, 3 near-me, 2 compare, 2 brand; 5 starred) from the client's services, cities, brands and competitors, plus aliases filled. For review, not the mechanical 32. | A session of drafting (10) | ~1 hour |
| 8 | **GBP competitor reading from an explicit list** (the chosen map competitors), no automatic fill-ins, with a cap. | Unrelated fill-ins, no cap (9) | small, but saves money |
| 9 | **"Checked from" per keyword** made explicit in setup (shop pin / city center / both). | Live check vs Search Console disagree (12) | accuracy |
| 10 | **Spend day in Pacific time** for the "today" total, not UTC. | Total drops mid-evening (11) | clarity |

**Built 2026-10-23 (#3, #4, #5):** `qualify_keywords` (price first, one background job that survives a restart, a compact table, `apply` tracks
the passes), `city_keyword_candidates`, `positions_table`, `rank_schedule` `summary: true`, `tracking_cost_summary`; `run_serp_check` now runs
as the same background job. See the SERP Tracker section of `docs/RANKLENS-BLUEPRINT.md` and `server/serpJobs.mjs`.

Already built since the brief (reuse, don't rebuild):
- the SERP "Check now" runs in the background with progress, and paid answers are recovered after a restart (the MCP `run_serp_check`
  path must use the same, see #3);
- `rank_history` summary;
- `search_keywords` all, offset and countOnly;
- `keyword_overview`;
- per-client API usage.

### 2.1 The pipeline itself
A skill / standing MCP instruction, `ranklens-onboarding`, holding your brief's phases 0 to 12, rules 1 to 8 and gate list, written to
call the new tools. With it, "New client onboarded: <domain>. Run the RankLens onboarding pipeline." works from a fresh session. It
reads `onboarding_status` first and resumes at the right phase.

**Built 2026-10-23 (§2.1):** `onboarding_next(project)` (MCP read: phase, done, the exact next calls with arguments, the gate and its one
question, what only Kalraj can do, the price of the next paid step from the tools' own dry runs; pure planner in
`src/lib/onboarding/next.ts`), the section "THE ONBOARDING PIPELINE" of `mcp/instructions.mjs`, and the Claude Code skill
`skills/ranklens-onboarding/SKILL.md` (the PM installs it user-wide). `onboarding_set` takes `phases: [...]` to catch the record up in
one call. Acceptance: `test/onboarding_pipeline_check.mjs` (a never-seen client on a throwaway server, a fake DataForSEO, a scripted
Kalraj, three simulated restarts, a second client with Search Console not connected). Design choices: a phase is DONE when its data is
there or a session recorded it; a restarted session therefore resumes from the stored state with no chat; the profile (gate 5) also
switches keyword volumes on (Demand is required) and runs the first Google and Maps checks; the first AI answers, the grid scans, the
baseline and the volumes arrive by the server's own timers, so the pipeline ends with "N of 14, the rest arriving", not by waiting.

### 2.2 The cost per client (your numbers)
About $5 to $7 a month per client with every switch on, so 60 clients is about $300 to $420 a month. The onboarding profile lets you
pick a lighter profile for small clients (decision 4).

## Part 3. Build order (Sonnet sessions; the PM tests, merges and deploys each)
1. **Onboarding state + the lock + the Setup tab** (Part 1 and Part 2 #1). One session. It comes first: it protects every client from
   now on, and everything after writes into it.
2. **Bulk keyword tools + filed/tracking states + cadence on filed** (#2), in parallel with 1 (different files).
3. **`qualify_keywords` + `city_keyword_candidates` + compact reads + `tracking_cost_summary`** (#3, 4, 5), after 2.
4. **Onboarding profile + AI prompt builder + GBP explicit list + Pacific spend day** (#6, 7, 8, 10), after 1.
5. **The pipeline skill** (2.1) and the acceptance test from the brief §7 on a client RankLens has never seen, after 3 and 4.

The Backlinks reorganisation (`docs/BACKLINKS-PLAN.md`) keeps running beside this.

## Decisions for Kalraj
1. **What gets locked** until Tracking ready (§1.2: Monthly PR, Link Plan, placement kits, website and GBP work in the Work Plan, and the
   same in Claude's tools), or less, or more?
2. **Override:** "Unlock anyway" with a reason, logged (recommended), or no override at all?
3. **Google Analytics:** required for Tracking ready, or recommended only (some clients may not give access)?
4. **Clients already being worked on** (NVS, SoFlo and others): lock them too until their setup is complete, or let existing clients
   keep working and lock only new ones?

**Decided by Kalraj, 2026-10-22:**
1. **Lock scope:** Monthly PR, Link Plan and buying links, placement kits, and website and GBP work in the Work Plan; the same in Claude's
   tools. Setup, research, reports and urgent fixes stay open.
2. **Override:** "Unlock anyway" by Kalraj in the app only (never Claude), a reason required, logged in the Change Log.
3. **Google Analytics:** recommended, NOT required for Tracking ready.
4. **Rollout:** every client is locked from day one, existing clients included. Kalraj unlocks a client whose PR or links are mid-flight
   until its setup is done. All current clients (about 40) are onboarded through the pipeline; only Precision is close today.
