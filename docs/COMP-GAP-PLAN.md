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
2. **Link weight** (`src/lib/market/linkWeight.ts`, pure, versioned as `weightVersion: 1`). Per link:
   - `domainStrength` (DR when known, otherwise DataForSEO rank / 10);
   - × `pageFactor` (from `pageRank` when known, otherwise 1);
   - × rel (dofollow 1, nofollow 0.1);
   - × placement (article 1, null 0.8, other 0.6, sidebar 0.4, menu 0.3, footer 0.25);
   - × repeat (the first link from a site counts 1, then 0.25 each, at most 3 links counted per site per page);
   - spam = 0, lost = 0.

   The factors are constants in one place, so they can be calibrated later. Every number shows its inputs.
3. **The gap per keyword:**
   - the client's target page against each chosen competitor's ranking page: RDs, weight, anchor mix and dofollow share;
   - the median of the competitors, and how far the client is behind;
   - the sites behind most of the weight that the client lacks: that is the link gap, ranked by weight.
4. **Screen:** the keyword's Competitors panel gets a "Backlink gap" block. Backlinks → Compare gets the page spread and weight
   columns. Phones: cards, no sideways scroll.
5. **MCP:** a `backlink_gap` read (per client or keyword). **Contract §14.1:**
   `GET /api/v1/clients/:id/competitors/backlink-gap?keyword=` gives the same numbers for LinkMap and Jev.

## Part G: business profiles (RankLens), the laptop prompt is `docs/PROMPT-COMP-GAP-GBP.md`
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
6. **MCP:** a `gbp_gap` read. **Contract §14.2:** `GET /api/v1/clients/:id/gbp/gap?keyword=` for Jev. Jev's decisions come back
   through LinkMap as Decisions cards marked "Kalraj only" (the LinkMap PM proposes the shape). RankLens never changes a profile.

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
