# Competitors, scheduled rankings and the planning brain — the plan

Written 2026-10-03 from the user's brief. Both sessions (RankLens and LinkMap) build from this file;
change it here, not in chat. Nothing in it is built yet unless a line says so.

## The goal, in the user's words (condensed)

Everything is connected. When a keyword is set up in the Rank Tracker, RankLens keeps fresh data for it
from Search Console, DataForSEO, Ahrefs and Semrush on the schedule we choose (daily, weekly, monthly,
custom). For each keyword, **the user and Claude choose the competitors** (the 3–4 that matter), and we
store their positions, pages, backlinks and anchors — imported as files or pulled through the MCP — and
compare them against us. LinkMap reads the pages (ours and theirs); RankLens holds the data and the plans;
Claude uses both through the MCP to make the decisions. **No new pages where an existing one can carry it.**

## Rules for this work

- **Extend existing screens.** Rank Tracker becomes the keyword hub; Backlinks gets a "compare" view;
  the existing SERP detail sheet gets a Competitors tab. No new top-level pages without the user's yes.
- **Competitors are chosen, never assumed.** RankLens *suggests* (the domains in the stored top 10);
  the user or Claude confirms. Claude's choices go through the MCP with `dryRun` first and are logged
  as Claude's, like every other MCP write.
- **Bulk data never goes in the vault.** The vault keeps only small, hand-picked things: which competitors,
  which schedule. Positions history, competitor backlinks and anchors live in a server SQLite store, like
  Search Console (`server/gscStore.mjs`), read through `/api/market/*`.
- **Money:** every paid pull goes through the existing spend guard (`companionMount.mjs` `createSpendGuard`,
  daily ceilings). A schedule shows its monthly cost before it is saved. Files from all three tools are always
  accepted, free.
- **Nothing invented.** A number shows its source and date; a competitor with no data says so.
- No disavow anywhere; the agency name never appears in anything client-facing (existing hard rules).

## What already exists (2026-10-03)

| Piece | Where | Note |
|---|---|---|
| Tracked keywords (target page, city, device, tier, priority, tags) | `trackedKeyword`, Rank Tracker | No competitors, no schedule |
| Our daily position from Search Console | `rankFact` (browser only) + server GSC store | Free, ours only |
| SERP checks: top results, local pack, every domain ranking | `serpCheck` via the companion → DataForSEO (task mode) | **Manual only**; stored in the vault (will not scale to daily) |
| `serp_snapshot`, `run_serp_check` (cost shown, confirm) | `mcp/tools/rank.mjs` | Competitors computed on the fly, not stored |
| Backlink imports: GSC, Ahrefs, Semrush, Mangools CSVs | `src/lib/backlinks/detect.ts` | Every row is assumed to be **the client's**; no "whose links" field |
| Anchor classifier and profile | `src/lib/backlinks/anchors.ts`, `anchor_report` | Ours only |
| Competitor *business names* (for the Local grid) | `project.competitorNames` | Per client, names not domains |
| Ahrefs API | `companion/providers/ahrefs.mjs` | DR / traffic only, no backlinks |
| Background jobs | `gscAutoSync.mjs`, `placementMonitor.mjs` | The pattern a schedule follows |

## Phase 1 — the keyword hub (Rank Tracker)

1. **Competitors per keyword.** `trackedKeyword.competitors: { domain, page?, chosenBy: user|claude, since }[]`
   (vault, small). A client-level list too (`project.competitorDomains`), so a domain chosen once is offered
   for every keyword. Suggestions come from the stored top 10.
2. **Schedules.** Per client default + per keyword override: daily / weekly / monthly / custom days, depth
   (top 10/20/100), device, city. The editor shows the monthly cost
   (e.g. 40 clients × 20 keywords × weekly × top 20 ≈ $4/month; daily ≈ $29/month at today's DataForSEO price).
3. **A server scheduler** (copy of the placement monitor's pattern: hourly tick, "due" by last run, state on
   disk, spend guard, switch off with an env var) runs the due checks through the existing companion job.
4. **SERP history moves to the server store** (`market.sqlite`): one row per check, per position (domain,
   url, title, type), so "who held the top 4 for this keyword on any date" is one query. The vault keeps
   only the latest check per keyword for the screens that read it today. A one-time move of the existing rows.
5. **The Rank Tracker row** gets: our Search Console position, our checked position, the chosen competitors'
   positions and their trend, and "who's top 3–4 now". The detail sheet gets a **Competitors** tab.
6. **MCP:** `set_keyword_competitors`, `suggest_competitors`, `set_rank_schedule` (cost preview, confirm),
   `competitor_positions` (history per keyword and per competitor).

*Done when:* SoFlo's money keywords check on schedule for a week, cost matches the preview, and the user
and Claude have chosen competitors for each.

## Phase 2 — competitor backlinks and anchors (imports first)

1. **"Whose links are these?"** on the existing Backlinks import dialog: the client, or one of the client's
   competitors. Competitor rows go to the server store, never into the client's reconcile, anchor profile
   or the vault. All existing parsers (Ahrefs, Semrush, Mangools, GSC) are reused.
2. **MCP import:** `import_backlinks_file` (a local path, with the owner) so Claude can load exports too.
3. **Compare view** on the Backlinks page (a tab, not a page), us vs the chosen competitors:
   referring domains, dofollow share, anchor mix (same classifier for everyone), news/PR sites,
   links per target page, growth per month.
4. **Link gap:** sites linking to 2+ competitors and not to us — the outreach and paid-PR shortlist,
   one click to a Link Plan item.
5. **MCP:** `competitor_backlinks`, `anchor_compare`, `link_gap`.

*Done when:* for SoFlo's top 3 competitors, an Ahrefs and a Semrush export load, the compare view and
`link_gap` agree, and nothing changed in the client's own backlink numbers.

## Phase 3 — pulling instead of importing (APIs, within the caps)

DataForSEO Backlinks first (same account, same spend guard), then Ahrefs and Semrush **only if the user's
plans include API access**. Scheduled monthly per chosen competitor; each domain pulled once even when it
competes on many keywords. Files stay supported for everything.

## Phase 4 — what the top pages have (with LinkMap)

For each money keyword, LinkMap reads the top 3–4 competitor pages (only those pages, not whole sites)
through the same page model as ours: title, headings, first lines, entities, phrases, word count, schema,
layout, internal links and their anchors. Stored per page and date; compared against our target page.

## Phase 5 — the planning brain

The earlier stages, now fed by competitors:

| Stage | What | Where |
|---|---|---|
| A | Jev reliable on SoFlo (the gate for everything LinkMap does) | LinkMap |
| B | Page model: entities and phrases per page / section / site, weighted by place on the page | LinkMap + InfraNodus / OpenAI |
| C | Gaps into a plan: new pages, merges, internal links, content — each with its reason and the competitor evidence — sent to RankLens as work items | both |
| D | Off-site numbers: "the top 3 average N linking domains and M news PRs; you have X: about K links over T months, these sites first" → link campaigns | RankLens |
| E | AI drafts the fixes; the user approves; nothing goes live on its own | both |
| F | Learning: "Did it work?" results adjust the weights | RankLens |

## Order and who does what

1. **Now, LinkMap session:** fix Jev (city pages under `/area-we-serve/`, category archives in dupes,
   confidence bars tuned on real answers), re-run the SoFlo pilot.
2. **Now, RankLens:** Phase 1, then Phase 2. Pilot on SoFlo; then the other clients.
3. Phase 3 after the user confirms which API plans exist; Phase 4 after Jev passes; Phase 5 last.

## Decisions the user still owns

- Which paid APIs exist: DataForSEO Backlinks (has its own pricing/minimum — check before turning on),
  Ahrefs API, Semrush API units. Until then: files.
- The default schedule and the daily spend ceiling.
- The competitors (with Claude), per keyword.
