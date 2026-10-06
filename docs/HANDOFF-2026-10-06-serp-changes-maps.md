# Handoff 2026-10-06: SERP change log, map pack top 10, SERP vs map competitors

This continues the competitor work (docs/COMPETITOR-PLAN.md) from the old laptop's session, which ran out of
tokens. Read, in order:

1. `docs/START-HERE-NEW-LAPTOP.md`: setup, deploy, tests, hard rules, progress log.
2. `docs/memory/*.md`: the user's standing rules and preferences.
   - `ranklens-no-unasked-followups.md` is new: never end a reply with a list of "still open" items the user
     didn't ask about.
   - Semrush: wait until the user brings it up.
3. `docs/COMPETITOR-PLAN.md`: phases 1–3 and "What it takes" are BUILT; phase 4 waits on LinkMap (Jev).
4. This file.

## Where things stand (2026-10-06, main = 542bcf8 or later)

### Built and live
- **Rank schedule:**
  - Server scheduler in `server/rankScheduler.mjs`: 15-minute ticks, due by cadence, every check goes
    through the spend guard.
  - Checks go through DataForSEO's standard queue via `companion/providers/dataforseo.mjs` `serpCheck`.
  - Every check, organic plus the 3-result local pack, is stored in the market store
    (`STATE_DIR/market/market.sqlite`, tables `serp_check` and `serp_item`, see `server/marketStore.mjs`).
  - The latest check per keyword is mirrored into the vault as a `sched|…` row.
- **Competitors per keyword:**
  - Chosen per keyword (`TrackedKeyword.competitors`), with `project.competitorDomains` as the client's list.
  - UI: Rank Tracker → a keyword → Competitors sheet (`src/views/rank/CompetitorsSheet.tsx`).
- **Competitor backlinks:**
  - Imports or API pulls (DataForSEO / Ahrefs / Semrush) via `server/backlinkPull.mjs`, `/api/market/*`.
  - Spam filtering: `src/lib/market/spam.ts`.
  - Compare tab: `src/views/backlinks/Compare.tsx`.
  - Monthly auto-pulls exist, off per client until switched on.
- **What it takes:**
  - Code: `src/lib/market/whatItTakes.ts`, panel `src/views/rank/WhatItTakes.tsx`, MCP `what_it_takes`.
  - The panel pulls the missing competitors' links (estimate first, then a second click) and asks for the
    target page when one is missing.
  - "Add N to Link Plan" is deduped.

### SFSC pilot (sofreshsocleandetailers.com, project id 91d47d31-db5f-4990-a55e-9a94baabcb39)
- **Keywords:** 16 tracked. Daily schedule, depth 20, about $0.58 a month. All 16 have target pages
  (set 2026-10-06 with the user's yes). Estero uses the city page `/area-we-serve/estero-fl/`, by the user's choice.
- **Competitor link data:** 15 of the 23 chosen competitors have it.
  - Still missing: tintworld, spinellisdetail, sudsandscrubsfl, ceramicpro.com, ceramicprobonitasprings,
    primodetailingstudio, carboncoatingsfl, performance-tinting.
  - Stopped at 250 rows (pulled before the Ahrefs paging fix): ceramicpronaples, detailersofnaples,
    naplesautoarmour.
  - Pulling them is about $1 on DataForSEO. The user has not said yes to that yet, so ask first.
- **SFSC's own links:** ~8,500 junk links from injected spam domains. The user marks those as spam in Compare
  ("Mark all as spam").

### Found on 2026-10-06: a bad scheduled check
The 06:02 UTC daily run returned non-local organic results for SFSC on every keyword:
- "boat detailing near me" came back as forums, Yelp Daytona Beach, a boat shop in Naples, **Maine**, and
  Kansas City.
- "ceramic coating naples fl" returned 8 of 20 results, all forums plus a spam outlet.
- SFSC and the competitors vanished from organic everywhere. The local pack was still correct.

Yesterday's check and this one sent the same request (location `Naples,Florida,United States`, desktop,
depth 20, standard queue). A manual re-check of "boat detailing near me" right after showed SFSC back at #13
with normal Naples results. **It was a bad one-off check, not a Google change.**

That bad check is now the "latest" check that Rank Tracker and What it takes read. Item A below fixes this.

## What the user asked for next (their words, condensed)

> When Google changes the algorithm, the SERP changes: positions and competitors. We need RankLens to note
> these things, because this is very important. We start project X on date X, and while we work on it, if
> something changes on the SERP it should be noted so we can review it and change strategy. Matching the
> consensus of the SERP is the number one ranking factor. If we started and the top 10 were directory sites,
> so we built a directory-style page, and a month later Google ranks blogs or news articles instead, the
> directory page won't rank: we must change the page layout/type. That's why the SERP checker runs daily.
> I want a page where we keep storing the competitors and see on what date which competitors moved, and us
> as well.
>
> Checking the GMB (map pack) and the SERP in the same platform is the whole point. Most local searches and
> clicks go to GMB, so map competitors are major competitors. Track who ranks on the SERP for which keywords,
> and who ranks in the map pack for which keywords. A competitor ranking in BOTH is our main competitor:
> track it and beat it. Those only in maps, or only in organic, are not the main ones.
>
> GMB competitors and SERP competitors must be shown separately. If one shows in both, show that it's in
> both, with its positions and keywords. And not the top 3: I want the **top 10 from GMB**. Fix that.

## Build, in this order

### A. A bad check can't replace a good one (small, do first)
- When a scheduled check looks broken, mark it `suspect` and keep the previous good check as "latest" for
  Rank Tracker, What it takes and the vault mirror.
- What "broken" means:
  - organic results far fewer than the depth asked;
  - the client AND most chosen competitors dropped out of organic at once, on most of a client's keywords
    in the same run;
  - results not local, e.g. pages naming other states/cities.
- Re-try a suspect check once, about an hour later. The cost is tiny, but it still goes through the spend guard.
- Show "suspect check (re-checked)" in the SERP detail.
- Never delete the suspect check: keep it, flagged.
- Mark the 2026-10-06 06:02 SFSC run suspect, and say so to the user.

### B. Map pack top 10 (GMB)
- Today the only map data is Google's 3-result `local_pack` inside the organic SERP. Top 10 needs DataForSEO's
  **Google Maps SERP** endpoint (`/v3/serp/google/maps/task_post` + `task_get/advanced`, depth up to 100).
- **Check the real price on dataforseo.com before building**, and show the monthly cost per client.
- Add it to the daily schedule as its own per-client switch: off until the user turns it on, with the cost
  shown first, like the rank schedule.
- Store the results in the market store as `type = "maps"` items: position, business title, domain, cid /
  place_id, rating, votes, category, address.
- A business without a website still counts; key it by cid/place id when there is no domain.

### C. SERP competitors and map competitors, separate, with "both"
A per-client **Competitors** view (a new Rank Tracker tab or page) built from the stored checks:
- **Organic competitors:** domains in the top 10 organic, per keyword, with positions.
- **Map competitors:** businesses in the map top 10, per keyword, with positions.
- **Both:** businesses in organic AND maps. Badge them; they are the **main competitors**, sorted first,
  with "organic #x / maps #y" per keyword.
- Match a map listing to a domain by its website. If a listing has no website, match by business name to
  the organic domain's brand when that's confident, otherwise leave it maps-only.
- The client's own position is shown in both, every day.
- Keep `project.competitorDomains` and the per-keyword chosen competitors working. Offer "choose as
  competitor" from this view.

### D. SERP change log: what changed, and when (the core ask)
Per client, a timeline from the project's start date (add `project.startedAt` if there is no start date, and
let the user set it):
- **Daily diff per keyword**, previous good check vs this one:
  - who entered or left the organic top 10 and the map top 10;
  - moves of 3+ places;
  - the client's own moves;
  - SERP features appearing or going: AI overview, local pack, people also ask, videos.
- **Page-type mix ("the consensus"):** classify each top-10 result as directory, forum/social, blog/news
  article, local business service page, national brand/franchise, or marketplace.
  - Use the existing helpers in `src/lib/rank/competitors.ts` (FORUM_RE, DIRECTORIES).
  - Record the dominant type per keyword per day.
  - **Flag when the dominant type changes**, e.g. directories → blogs, and when it no longer matches the
    client's target page type (the page kinds from `list_site_pages`: service, location, blogpost…).
  - This is the most important note: it means "change the page layout/type".
- **Store each change as a dated event** the user can review:
  - What: keyword, date, what changed, before → after.
  - User fields: a note, a "reviewed" state, and an "action taken" field (e.g. "changed page to blog
    layout").
  - Group a day's changes across many keywords into one event when it looks like a Google update.
  - Offer to link it to `add_annotation` kind `algorithm-update`.
- **A "who moved when" view:** one row per competitor (organic and maps separately), columns by date,
  positions in the cells, the client's row on top. Filter by keyword.
- **Where it lives:** the market store (server SQLite) is where the history is; the vault stays small (see
  `docs/memory/ranklens-hosted-vault-size.md`). Compute the diffs on the server when a check lands, or on
  read from `serp_check`/`serp_item`. Keep the user's notes and review states server-side too, or in small
  vault rows. Keep bulk out of the vault.
- **MCP tools:** `serp_changes(project, from, to, keyword?)`, `competitor_timeline(project, keyword?)` and
  `review_serp_change`. Add the map data to `competitor_positions` / `what_it_takes`.

### E. What it takes counts the map pack
A competitor at #1 in the map pack currently counts as "not in the results"; `positionOf` only looks at
organic. Show the organic and maps positions both. For local keywords, a map-pack competitor above the client
belongs in the comparison.

## How to work (the user's rules; details in docs/memory)
- **Money and live data:**
  - Ask before anything that spends money or writes live data.
  - Each paid pull shows its cost first.
  - Daily spend limits come from the server env (`MAX_DATAFORSEO_USD_PER_DAY` etc.).
- **What only the user does:**
  - Connect Search Console.
  - Enter API keys or passwords.
  - Permanent deletes. The MCP never hard-deletes.
- **Hard bans:** no disavow, ever. The agency name never appears in client-facing content.
- **How to talk to the user:**
  - Write plainly and keep it short. Give a recommendation, not a menu.
  - No "still open" lists at the end.
  - Don't re-raise Disavow, GSC access for other clients, or Semrush.
- **Testing:**
  - Test on throwaway local data first. UI sweep recipe: `docs/memory/ranklens-ui-sweep-recipe.md`.
  - Don't run prettier over whole files: the repo is formatted at about 200 columns and has no prettier config.
- **Deploy:**
  - Run the full test suite: every `test/*.mjs` with node, and every `test/*.ts` with
    `TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx`. 86 suites pass today.
  - Run `tsc`.
  - Push `main` AND `claude/github-repo-push-84767e`.
  - Watch `/healthz` `startedAt` change (~2 min).
  - Other sessions push to main too (LinkMap, service categories), so fetch and merge before every push.
- **Docs:** update `docs/COMPETITOR-PLAN.md` and the START-HERE progress log as you go.
