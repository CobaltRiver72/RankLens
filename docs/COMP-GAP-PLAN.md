# Competitor gap: backlinks and business profiles (2026-10-12)

## What Kalraj asked for
For each client and each main keyword, take 5 competitors and measure what they have that the client doesn't. Then close the
gap.

| Part | Who | How |
|---|---|---|
| Internal links: where they point, the internal anchor mix | **LinkMap** | crawls the chosen competitors' sites |
| Backlinks: anchor ratio, dofollow ratio, how many pages get links, each link's weight | **RankLens** | from the DataForSEO pulls |
| Business profiles: main category, extra categories, services, attributes, reviews, photos, posts | **RankLens** stores and calculates; **Jev** decides | from the GBP reads |

LinkMap and RankLens read each other's results. Jev's decisions come back as Decisions cards, and Kalraj makes the changes.

**Rules.**
- Kalraj picks the competitors. RankLens only suggests them.
- Nothing paid runs until the client's switch is on: backlink pulls (Compare → Keep competitors fresh) and GBP tracking.
- Spam is left out of every number.
- Patterns, not proof. A weight is our estimate, and it is labelled as one.

## Already built (2026-10-12)
- **Organic competitors per keyword.** The keyword's Competitors panel has a "Use the top 5 organic" button. It picks the first
  5 real businesses, leaving out directories, social sites and the client. The MCP's `suggest_competitors` returns
  `topOrganic5`. LinkMap reads the choice from `/api/v1/clients/:id/keywords`.
- **Competitor backlinks.**
  - The monthly pulls of chosen competitors (`project.competitorPulls`, `server/backlinkPull.mjs`).
  - Anchor compare, link gap and What it takes.
  - The §13.3 read. Each link now also carries `pageRank` (DataForSEO, 0–1000) and `placement`
    (`article | sidebar | footer | menu | other`; `null` means not judged).
- **Business profiles.**
  - `server/gbpTracker.mjs` reads the client and up to 10 businesses from the map checks: daily profiles, weekly reviews and
    posts.
  - `src/lib/gbp/compare.ts` builds the table and the "what to fix" list. Categories, reviews, review pace, replies and rating
    are compared today.
  - `GbpProfile.services` exists but is never filled.

## Part B: backlinks (RankLens), the laptop prompt is `docs/PROMPT-COMP-GAP-BACKLINKS.md`
1. **The numbers, for each chosen competitor and the client**, from the current imports, counted by referring domain (RD):
   - **anchor mix:** the existing classes (`src/lib/backlinks/anchors.ts` and `src/lib/market/competitorAnchors.ts`);
   - **dofollow share;**
   - **page spread:** how many pages get links, and the top linked pages with their RD and share. Home versus inner pages.
     The keyword's ranking page is marked.
   - **link weight:** each link, then summed per page and per site.
2. **Link weight:** External Authority v0 from LinkMap's method 6.6, so RankLens's weight and LinkMap's Page Score agree.
   - **Per referring domain:** its best link × (1 + log10(links from it)).
   - **The link:** confirmation (0.7 for both sides in a comparison) × rel (dofollow 1, nofollow 0.15, unknown 1). Redirect decay
     counts as "not judged" (1.0).
   - `weightVersion: "ea-v0"`, in `src/lib/market/linkWeight.ts` (pure).
   - `pageRank` and `placement` are shown beside the weight, not inside it, until the method adds them.
   - See contract §14.1.
3. **The gap per keyword:**
   - the client's target page against each chosen competitor's ranking page: RDs, weight, anchor mix and dofollow share;
   - the median of the competitors, and how far the client is behind;
   - the sites behind most of the weight that the client lacks: that is the link gap, ranked by weight.
4. **Screen:** the keyword's Competitors panel gets a "Backlink gap" block. Backlinks → Compare gets the page spread and weight
   columns. Phones: cards, no sideways scroll.
5. **MCP:** a `backlink_gap` read (per client or keyword). **Contract §14.1:**
   `GET /api/v1/clients/:id/competitors/compare?keyword=` gives the same numbers for LinkMap and Jev, with the field names in §14.1.
6. **Receiving LinkMap's internal links (§14.2):** `POST /api/v1/clients/:id/competitors/internal`.
   - Stored in the market store, dated and never overwritten.
   - Added to 14.1 as `internal` for each side.
   - Shown beside the backlink gap. The MCP `backlink_gap` returns it too.

**Built 2026-10-12 (laptop session COMP-B-RL, awaiting the PM's tests and deploy):** the weight (`linkWeight.ts`, EA v0), the measures and the gap (`backlinkGap.ts`),
the keyword's Competitors panel → "Backlink gap" (cards), Compare's page-spread and weight columns, the MCP `backlink_gap`, the routes `competitors/compare` (§14.1) and
`competitors/internal` (§14.2, the `comp_internal` table). As built: contract §14.5.

## Part G: business profiles (RankLens), the laptop prompt is `docs/PROMPT-COMP-GAP-GBP.md`
**Built 2026-10-12 on branch `claude/comp-gap-gbp` (the PM tests and deploys).** What is where, and the notes on what differs, are in contract §14.3 ("[RankLens build]").
Code: `src/lib/rank/mapCompetitors.ts`, `src/lib/gbp/{gap,compare,tracking}.ts`, `server/gbpTracker.mjs`, `server/lmQueue.mjs` / `lmEnqueue.mjs` / `lmApi.mjs`,
`src/views/rank/MapCompetitors.tsx`, `src/views/competitors/GbpGap.tsx`; MCP `suggest_competitors` (`topMaps5`), `set_keyword_map_competitors`, `gbp_gap`.
Tests: `gbp_gap_check.ts`, `gbp_gap_server_check.mjs`, `gbp_gap_mcp_check.mjs`.
1. **Map competitors per main keyword.** "Main" means the keywords marked as money keywords (`tier: "money"`).
   - New, optional, on the tracked keyword: `mapCompetitors: [{cid, name, domain?, chosenBy, since}]`, at most 10.
   - Suggested from the newest good map check: the top 5 businesses, never the client. A "Use the top 5 in the map pack" button
     sits next to the organic one.
   - MCP: `suggest_competitors` returns `topMaps5`. A new `set_keyword_map_competitors` (dryRun first) sets them.
2. **Reads.** GBP tracking reads the chosen map competitors of the money keywords first, then the map pack's top few as today.
   Each business is read once, even when it competes on many keywords. `MAX_BUSINESSES` goes from 10 to 25. The switch shows
   the new monthly cost before the second click.
3. **Fill `services`** when DataForSEO returns them (check the field in a stored raw response first). If it never does, say so
   and leave services to LinkMap, which reads competitor websites.
4. **The gap per main keyword**, against the client's own profile, in `src/lib/gbp/gap.ts` (pure):
   - **main category:** what the 5 use, counted (e.g. "4 of 5: Car detailing service");
   - **extra categories:** each one with how many of the 5 list it, and whether the client does;
   - **services** (when known);
   - **attributes** (available ones the client lacks);
   - **review topics;**
   - **reviews:** count, rating, pace a month, reply rate;
   - **photos and posts:** the last 30 days;
   - **hours a week.**

   Each line gives the evidence (which businesses, read on which day). Nothing is a decision; Jev decides.
5. **Screen:** Competitors → Business profiles gets a per-keyword "Gap" view, with the existing "what to fix" list kept.
   Phones: cards.
6. **MCP:** a `gbp_gap` read. The route `GET /api/v1/clients/:id/gbp/gap?keyword=`.
7. **Jev's decisions (§14.3):**
   - A new job kind `gbp_decide`: queued when a money keyword's gap changes, with the payload in §14.3.
   - The worker's answers become Decisions cards marked owner only.
   - "Add to Work Plan" makes a `gmb-*` work item.
   - RankLens never changes a profile.

## Part D: after a profile change: the cloud-blog drip and the G-Stack (notes only, no connection)
Decided 2026-10-12: **nothing is connected.** RankLens, LinkMap and CloudPush stay apart; RankLens only keeps the notes.
1. Kalraj makes a GBP change and marks its `gmb-*` work item done.
2. Two follow-ups are then due for that client:
   - **Cloud-blog drip (CloudPush):** done by Claude through the CloudPush MCP (client facts, pages, content). See
     `docs/GBP-BOOST-NOTES.md`.
   - **G-Stack / entity stack:** done by the VAs.
3. RankLens's part, when built: on a done `gmb-*` item, offer "Add the follow-ups". The owner clicks; it is never automatic. That
   adds two Work Plan items (`cloud-drip`, owner Claude; `g-stack`, owner VA) with what changed, so the dates sit on the timeline
   and "what Google did after" can be read. Nothing is sent anywhere.

## Contract §14 (proposed, for the LinkMap PM)
- **14.1** `competitors/backlink-gap` (Part B).
- **14.2** `gbp/gap` (Part G).
- **14.3** LinkMap → RankLens, internal links: LinkMap proposes a read RankLens calls. Per competitor site and the client:
  - the pages crawled;
  - for each page, the in-content internal links coming in and the menu or footer links coming in;
  - for each page, the internal anchor mix (one anchor rule: see below);
  - click depth.

  RankLens shows it beside the backlink gap.
- **One anchor rule.** RankLens and LinkMap's `classify_anchor` differ:
  - brand + service is branded in RankLens and partial in LinkMap;
  - partial is whole-phrase in RankLens and any shared word in LinkMap;
  - the generic word lists differ.

  To be settled with the LinkMap PM before §14 is built.

## Order
B and G are independent: two laptop sessions, different files. The PM (this Mac) merges each one, runs the tests, deploys,
then pilots on So Fresh So Clean after Kalraj switches on backlink pulls and GBP tracking for it.
