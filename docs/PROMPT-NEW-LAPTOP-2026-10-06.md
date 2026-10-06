# RankLens: continue from the old laptop (written 2026-10-06)

You are taking over RankLens from a Claude Code session on my other laptop, which ran out of tokens. This prompt has
everything: what RankLens is, how to work with me, what has been built, where the pilot stands, and the plan.
Read it all before you do anything.

---

## 1. What RankLens is

RankLens is the SEO suite my agency runs about 40 client sites from, aiming for 60. They are mostly auto
detailing, window tint and PPF shops.
- It brings each client's real data into one place: Google Search Console, backlinks (GSC, Ahrefs, Semrush,
  Mangools, DataForSEO), rankings, local data, and the work done for the client.
- You run the SEO month through RankLens's MCP: find problems, plan work, buy and verify links, send PRs, and
  prove what worked.
- **End goal:** one morning check covers every client and shows which sites need attention and why. Every link
  and PR is on record. Each month's plan and client report are drafted from real data, with nothing invented
  and nothing touched without my say-so.

**How it's built:**
- **Web app:** `src/`, React + Vite, IndexedDB via Dexie. The browser holds a copy of the data and syncs it to
  the server ("the vault").
- **Server:** `server/index.mjs`, Node 22 on Hostinger. It handles sign-in and the vault (one JSON store).
  - The Search Console store is SQLite: `server/gscStore.mjs`, the lifetime history.
  - The market store is SQLite: `server/marketStore.mjs`, holding SERP checks and competitor backlinks.
  - It also has the file store (Cloudflare R2), backups, and background jobs (GSC sync, placement monitor,
    rank scheduler).
- **Companion:** `companion/`, mounted in the server. It has Google OAuth + the GSC API, the
  Ahrefs/DataForSEO/Serper calls, and the spend guard with daily ceilings.
- **MCP:** `mcp/server.mjs`, run locally. Over 95 tools for reading and writing RankLens; list in `docs/MCP-TOOLS.md`.
- **Live site:** https://saddlebrown-horse-415982.hostingersite.com. It deploys from the branch
  `claude/github-repo-push-84767e` about 2 minutes after a push.

**Screens:**
- **Per client:** Today's Focus, Client, Schema, Keywords, Pages, Cannibalisation, Local, Backlinks (with
  Compare), SERP Tracker, Rank Tracker, Issues, Work Plan, Link Plan (kit sheets), Monthly PR, Game Plan,
  Imports (GSC connect, CSVs, Backlinks, API connections).
- **All clients:** Portfolio, Link spend, Campaigns, Issues for all clients, Link Marketplace, Claude activity.

**Docs to read after this prompt:**
- `docs/START-HERE-NEW-LAPTOP.md`: setup and the full progress log.
- `docs/PROJECT-OVERVIEW.md`.
- `docs/COMPETITOR-PLAN.md`: the current roadmap.
- `docs/HANDOFF-2026-10-06-serp-changes-maps.md`: the next build, in more detail.
- `docs/memory/*.md`: my standing rules, binding.

---

## 2. How to work with me (binding)

**Talking to me**
- Write plainly and keep it short. Give me a recommendation, not a menu.
- Don't end replies with lists of "still open" items I didn't ask about. Never re-raise the old Disavow work
  action or GSC access for other clients. **Semrush: wait** until I bring it up; don't test, set up or suggest it.

**Money and live data**
- Ask me before anything that spends money (DataForSEO, Ahrefs, Semrush) or writes live data. Show the cost first.
- Every paid call goes through the server's spend guard: `MAX_DATAFORSEO_USD_PER_DAY` (25),
  `MAX_AHREFS_UNITS_PER_DAY` (50000), `MAX_SEMRUSH_UNITS_PER_DAY` (20000).
- Schedules are off per client until I switch them on, with the monthly cost shown first.

**Things only I do**
- Connect Search Console: on Imports, or through the MCP `connect_gsc_property` only after my explicit yes.
  Nothing syncs without a Google connection.
- Enter API keys and passwords: in the app (Imports → API connections), or in Hostinger's hPanel. You never
  handle credentials.
- Permanent deletes. The MCP never hard-deletes.

**Hard bans**
- **No disavow, anywhere.**
- The agency name ("shoppositioner", any spelling) never appears in client-facing content.
- Never invent authors, social profiles or numbers.
- Cloudflare R2: buckets `ranklens-backups` and `ranklens-files`. Keep the bill at $5/mo. Don't touch the
  account's other projects.

**Data and testing**
- The vault stays small: bulk data goes in server SQLite, never the vault.
- Test on throwaway local data first, never the live vault.
- UI checks: `docs/memory/ranklens-ui-sweep-recipe.md`. Use a throwaway server with its own STATE_DIR and a
  temporary `.claude/launch.json` entry; restore launch.json before committing. Check 800 px and 375 px:
  no page-level sideways scroll.
- Don't run prettier over whole files. The repo is formatted at about 200 columns and has no prettier config.

**Tests and deploy**
1. Run every `test/*.mjs` with `node`, and every `test/*.ts` with
   `TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx`. **86 suites pass today.** Also run
   `node_modules/.bin/tsc -p tsconfig.app.json --noEmit`.
2. Commit, then `git fetch` + merge `origin/main`. Other sessions push to main too (LinkMap, service
   categories); report it if their changes alter behaviour in your code.
3. **Push both** `main` and `claude/github-repo-push-84767e`.
4. Watch `startedAt` on `/healthz` change (about 2 min).
5. Update `docs/COMPETITOR-PLAN.md` and the progress log in `docs/START-HERE-NEW-LAPTOP.md`.

**MCP setup**
- The MCP server needs `RANKLENS_URL` and `RANKLENS_PASSWORD` in its env. I set those.
- After new MCP tools are added, I reconnect the MCP.

---

## 3. What has been built (history)

**Rounds 1–7 (to 2026-10-02): done and live.**
- Search Console lifetime store, with per-client opt-in sync.
- Backlink reconciliation across tools, with quarantine and spam.
- Anchors, Links to a page.
- Link Plan with kit sheets: pre-order checks, costs, results.
- Monthly PR: versions, approval lock, syndication URLs with a 404 control test.
- Placement monitor: weekly re-checks, lost-link alerts. On by default.
- R2 backups and file store.
- "Did it work?" for finished work.
- Monthly plan drafts and monthly client reports (printable HTML).
- Orphaned GSC data cleanup on Portfolio.
- Independent reviews done and fixed.

**Competitor roadmap (`docs/COMPETITOR-PLAN.md`), all live:**
- **Phase 1, the keyword hub (2026-10-03).**
  - Rank schedule per client (daily/weekly/monthly/custom, depth 20, OFF until switched on, cost shown).
    The server scheduler (`server/rankScheduler.mjs`) ticks every 15 minutes.
  - Checks go through DataForSEO's standard queue (`companion/providers/dataforseo.mjs` `serpCheck`). Every
    check (organic + the 3-result local pack) is stored in `market.sqlite` tables `serp_check` and `serp_item`.
    The latest per keyword is mirrored into the vault as a `sched|…` row.
  - Competitors per keyword (`TrackedKeyword.competitors`, chosen by me or you, suggested from the top 10).
    The client's list is `project.competitorDomains`.
  - Rank Tracker → a keyword → Competitors sheet (`src/views/rank/CompetitorsSheet.tsx`).
  - MCP: `suggest_competitors`, `set_keyword_competitors`, `competitor_positions`, `rank_schedule`,
    `set_rank_schedule`.
- **Phase 2, competitor backlinks (2026-10-05).**
  - Import a competitor's Ahrefs/Semrush/Mangools/DataForSEO export ("Whose links are these?").
  - Backlinks → Compare: anchor mix vs the client, link gap ("Mark all as spam").
  - Competitor spam filter (`src/lib/market/spam.ts`):
    - global spam marks;
    - toxic and Ahrefs flags;
    - spam score ≥ 50;
    - template networks (same long anchor on 3+ domains);
    - SEO-sales anchors, throwaway TLDs and site-checker domains.
  - MCP: `competitor_backlinks`, `link_gap`, `anchor_compare`.
- **Phase 3, API pulls (2026-10-05).**
  - Pull a competitor's links from DataForSEO (offset paging, up to 20,000), Ahrefs (paged by `first_seen`,
    because the plan caps rows per request) or Semrush (`server/backlinkPull.mjs`). Each shows its estimate first.
  - API keys are saved in the app (`server/apiKeys.mjs`, `STATE_DIR/secrets/api-keys.json`, never returned to
    the browser). "Test connection" is free.
  - Imports → Backlinks card. DataForSEO is a first-class backlink tool (cyan "D" chip).
  - Monthly competitor pulls (off per client until switched on).
  - Client junk-link detection (`src/lib/backlinks/injected.ts`): SFSC has ~8,500 junk links from 139 domains
    pointing at made-up pages. Compare shows the count and "Mark all as spam".
  - SERP result URLs are clickable.
  - MCP: `pull_competitor_backlinks`, `set_competitor_pulls`.
- **"What it takes" (Phase 5 stage D, 2026-10-05/06).**
  - Code: `src/lib/market/whatItTakes.ts`, panel `src/views/rank/WhatItTakes.tsx`, MCP `what_it_takes`.
  - For one keyword it compares the client's target page with the chosen competitors ranking above it (spam
    left out): linking sites to the page and to the whole site, strong (DR 40+), dofollow, new per month,
    anchor mix.
  - It works out how many links close the gap, at what pace (2–8 a month), and an anchor plan within the Link
    Plan's exact-match rule (≤20% from 5 linking sites, else one a month; partial ≤35%). It also lists
    keyword anchors that worked for them and the sites to ask first.
  - "Add N to Link Plan" is deduped.
  - The panel pulls missing competitors' links (estimate, then a second click). It asks for the target page
    when the keyword has none, then works it out again.

---

## 4. The SFSC pilot (So Fresh So Clean Detailers, sofreshsocleandetailers.com, Naples FL)

- **Keywords:** 16 tracked. Daily schedule, depth 20, about $0.58 a month. Competitors chosen on 14 of them;
  23 competitors in all.
- **Target pages:** all 16 set (2026-10-06, with my yes).
  - Naples service keywords → `/auto-detailing/`, `/ceramic-coating/`, `/paint-protection-film/` (PPF, clear
    bra, Tesla PPF), `/window-tinting/`, `/marine-detailing/`.
  - City keywords → the `/area-we-serve/<city>-fl/` pages. Bonita Springs ceramic →
    `/area-we-serve/bonita-springs-fl/ceramic-coatings/`.
  - **Estero ceramic coating → the Estero city page**, by my choice, because it already ranks #5.
- **Competitor link data:** 15 of 23 competitors have it.
  - Still missing: tintworld, spinellisdetail, sudsandscrubsfl, ceramicpro.com, ceramicprobonitasprings,
    primodetailingstudio, carboncoatingsfl, performance-tinting.
  - Stopped at 250 rows (pulled before the Ahrefs fix): ceramicpronaples, detailersofnaples, naplesautoarmour.
  - Pulling them is about $1 on DataForSEO. **Ask me first.**
- **Accounts:** DataForSEO Backlinks API is active (balance about $48). Ahrefs is on the Standard plan.
- **Data cleanup:** the cornerstonetint orphaned GSC data was removed (2026-10-05, by me).

**A problem found on 2026-10-06: a bad scheduled check.**
- What happened: the 06:02 UTC run returned non-local organic results for SFSC on every keyword. "boat
  detailing near me" came back as forums, Yelp Daytona Beach, a boat shop in Naples, Maine, and Kansas City.
  "ceramic coating naples fl" returned 8 of 20 results, all forums plus a spam page. SFSC and the competitors
  vanished from organic everywhere. The local pack was still right.
- It was the same request as the day before.
- A manual re-check minutes later showed SFSC back at #13 with normal Naples results. **A bad one-off check,
  not a Google change.**
- That bad check is now the "latest" for Rank Tracker and What it takes. Build item A fixes it.

---

## 5. What to build next (in this order)

What I said, condensed:

> When Google changes the algorithm, the SERP changes: positions and competitors. RankLens must note these
> changes with dates. We start a project on a date, and if the SERP changes while we work, it's noted so we can
> review it and change strategy. Matching the SERP's consensus is the number one ranking factor. If the top 10
> were directories and we built a directory-style page, and a month later Google ranks blogs or news instead,
> we must change the page layout/type. That's why the SERP checker runs daily. I want a page where we keep
> storing the competitors and see on what date which competitors moved, and us as well.
>
> GMB (map pack) and SERP in one platform is the whole point. Most local searches and clicks go to GMB, so
> map competitors are major competitors. Track who ranks in organic for which keywords and who ranks in the map
> pack for which keywords. A competitor in BOTH is our main competitor: track it and beat it. Maps-only or
> organic-only ones are not the main ones.
>
> GMB competitors and SERP competitors are shown separately. If one is in both, show that, with its
> positions and keywords. Not the top 3: I want the **top 10 from GMB**.

You have my yes for a new page/view for this. The competitor plan's "no new top-level pages" rule is lifted
for it.

### A. A bad check never replaces a good one (do first, it's small)
- Mark a scheduled check `suspect` when it looks broken:
  - far fewer organic results than the depth asked;
  - the client AND most chosen competitors drop out of organic at once, across most of a client's keywords
    in the same run;
  - results not local (other states or cities named).
- A suspect check keeps the previous good check as "latest": Rank Tracker, What it takes and the vault mirror
  all use the good one.
- Re-check it once, about an hour later. It's tiny money, but still through the spend guard.
- Never delete it. Keep it, flagged, and show "suspect (re-checked)" in the SERP detail.
- Mark the 2026-10-06 06:02 SFSC run suspect and tell me.

### B. Map pack top 10 (GMB)
- Today we only get Google's 3-result local pack inside the organic results. For the top 10, use DataForSEO's
  **Google Maps SERP** endpoint (`/v3/serp/google/maps/task_post` + `task_get/advanced`).
- **Check the real price on dataforseo.com first** and show me the monthly cost per client.
- Add it to the daily schedule as its own per-client switch: off until I turn it on, cost shown first.
- Store results in the market store as `type = "maps"`: position, business name, domain, cid/place id,
  rating, review count, category, address.
- Businesses with no website still count: key them by cid/place id.

### C. Competitors view: organic and map competitors separate, "both" = main competitors
- **Organic competitors:** top 10 organic per keyword, with positions.
- **Map competitors:** map top 10 per keyword, with positions.
- **Both:** businesses in organic AND maps. Badge them, sort them first, and show "organic #x / maps #y"
  per keyword.
  - Match a listing to a domain by its website; with no website, by a confident name/brand match. Otherwise
    leave it maps-only.
- The client's own organic and map positions are always shown.
- Offer "choose as competitor" from here.
- Keep the per-keyword chosen competitors and `project.competitorDomains` working.

### D. SERP change log: what changed, and when (the core of what I want)
- **The baseline:** a per-client timeline from the project's start date. Add `project.startedAt`, which I can
  set, if there isn't one.
- **A daily diff per keyword**, previous good check vs the new one:
  - who entered or left the organic top 10 and the map top 10;
  - moves of 3+ places;
  - our own moves;
  - SERP features appearing or going (AI overview, local pack, people also ask, videos).
- **The consensus (page type):**
  - Classify each top-10 result as directory, forum/social, blog/news article, local business service page,
    national brand/franchise, or marketplace. Use `src/lib/rank/competitors.ts` (FORUM_RE, DIRECTORIES).
  - Record the dominant type per keyword per day.
  - **Flag when the dominant type changes**, e.g. directories → blogs.
  - **Flag when it no longer matches our target page's type** (page kinds from `list_site_pages`: service,
    location, blogpost…). That's the "change the page layout" signal.
- **Each change is a dated event I can review:**
  - what changed, before → after;
  - my note;
  - "reviewed";
  - "action taken", e.g. "changed the page to a blog layout".
  - One day's changes across many keywords group into one event when it looks like a Google update. Offer
    to log it with `add_annotation` kind `algorithm-update`.
- **A "who moved when" table:** one row per competitor (organic and maps separately) and our row on top.
  Dates as columns, positions in the cells. Filter by keyword.
- **Storage:** the history is already in the market store (`serp_check`/`serp_item`). Compute diffs there,
  when a check lands or on read. Keep notes and review states server-side, or in small vault rows; no bulk in
  the vault.
- **MCP:** `serp_changes`, `competitor_timeline`, `review_serp_change`. Add map data to `competitor_positions`
  and `what_it_takes`.

### E. What it takes counts the map pack
A competitor at #1 in the map pack currently counts as "not in the results", because `positionOf` only reads
organic. Show organic and maps positions. For local keywords, map-pack competitors above us belong in the
comparison.

After each item: tests, tsc, a UI check on throwaway data, push both branches, confirm `/healthz`, update the
docs. Then tell me in two or three lines what's live.

---

## 6. After that (the rest of the roadmap)

1. **Finish the SFSC pilot.**
   - Pull the missing competitor links: about $1, ask me first.
   - Run What it takes on all 16 keywords and give me one short list: links needed, pace, sites first.
   - I choose what goes into the Link Plan.
2. **Roll out to the other clients:** keywords, target pages, competitors, schedules. Each schedule is
   switched on by me, with its cost.
3. **Phase 4 (with LinkMap):** read the top 3–4 competitor pages per money keyword (title, headings, entities,
   word count, schema, layout, internal links) and compare them with our target page. This waits on Jev being
   fixed in the separate LinkMap session.
4. **Phase 5, the planning brain:**
   - B: a page model (entities and phrases).
   - C: gaps → work items (new pages, merges, internal links, content), each with competitor evidence.
   - E: AI drafts the fixes; I approve; nothing goes live on its own.
   - F: "Did it work?" results adjust the weights.

---

## 7. Start here

1. `git pull` on `main`.
2. `npm install`, plus `(cd mcp && npm install)` and `(cd companion && npm install)`.
3. Read the docs listed in section 1 and `docs/memory/*.md`.
4. Run the full test suite and tsc to confirm the baseline (86 suites).
5. Start item A. Tell me when it's live.
