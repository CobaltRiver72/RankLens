# Market: fixes after the review on SFSC's real data (2026-10-13)

The data side is **live** (main e4f1b0d: `/api/market/overview`, `/fleet`, `/api/v1/clients/:id/market`, MCP `market_overview` and
`market_fleet`). The page (`origin/claude/market-page`, e3b7f3c) is **not merged**. Both sessions exited before reading this
review.

Real SFSC output, for reference: the RankLens PM saved it from the live route. Read it yourself with the MCP `market_overview`
(project sofreshsocleandetailers.com).

## MK-DATA-2: the numbers (files: `src/lib/market/*`, `server/marketOverview.mjs`, `server/v1Market.mjs`, `mcp/tools/market.mjs`, tests)
1. **`checkedFrom`** reads "[object Object] (the shop's confirmed pin)". Use the label. SFSC's pin is NOT confirmed (its checks run
   from the Naples city centre): take the wording from the real state.
2. **Markets are too fragmented:** 14 for SFSC. "ceramic coating shop" is apart from "ceramic coating", and PPF is split five ways.
   In `markets.ts`, data-driven so a client override can come later:
   - **A filler strip:** shop(s), installer(s), service(s), company, best, top, near me, cost, price.
   - **A synonym table:**
     - {ppf, paint protection film, clear bra} → "PPF";
     - {window tint, window tinting, auto window tinting} → "Window tinting";
     - {ceramic coating(s)} → "Ceramic coating";
     - {auto detailing, car detailing} → "Auto detailing";
     - {boat detailing, marine detailing} → "Boat detailing".
   - **Brand modifiers** (tesla, 3m, xpel) are variants of their service, not markets.

   Target for SFSC: about 6 markets (Ceramic, PPF, Window tint, Auto detailing and Boat in Naples, plus the other towns).
3. **AI is "off" in every market,** while coverage says partial (54 answers): the prompts carry no `keyword`. Map a prompt to a
   market with the same normalisation, run on the prompt text plus its city. Brand checks stay out. Expected for SFSC (non-brand):

   | Market | AI answers | AI Overview |
   |---|---|---|
   | Ceramic | 2 of 16 | 1 of 2 |
   | PPF | 1 of 16 | 1 of 2 |
   | Tint | 0 of 8 | — |
   | Boat | 2 of 8 | 1 of 1 |
4. **Two causes are missing live:**
   - The AI-sources cause: 0 of 54 answers cite SFSC's pages, and `ai_sources` lists the directories. It is probably gated on AI
     cells.
   - The open cannibalisation issue (`iss|…|cannibal:southwest florida ceramic coatings`). It should land on Ceramic · Naples by
     its url and subject.

   LinkMap causes must also name the markets they hurt: match the issue's pages to each market's target page and the pages linking
   to it.
5. **Moves can't be ranked:** every LinkMap fix has gain 1 and cost null, so "Duplicate title tag (blog category pages)" ranks
   first.
   - **Gain:** weight it by the markets touched (service and target pages ≫ category pages), severity and the pages involved.
   - **Cost:** effort-based, using the web team's hourly rate when a vendor or cost entry has one, else "unpriced: web team hours"
     with an hours estimate.
   - **Merge the near-duplicates:** the missing "/" links and the links to redirects become one "fix internal links" move.
   - **Small fixes:** group the low-value ones as "small fixes (N)".
6. **Status:** with most places off, almost every market reads "lost" from one organic cell. Add `status: "unmeasured"` when fewer
   than 2 places are measured. It is in `types.ts`, so MK-PAGE-2 needs it too.

## MK-PAGE-2: the page (files: `src/views/Market.tsx`, `src/views/market/*`; start from `origin/claude/market-page`, then merge `origin/main`)
1. **Scoreboard height:** a place that is "off" for EVERY market (the map pack for SFSC) is shown once. The column header reads
   "Map pack · not measured"; the cells are a slim dash. The coverage strip holds the switch and price. The same goes for "no
   prompt yet".
2. **Cells:** the number plus ONE short line ("best #9 · 7% of #1's clicks"). The variants, depth, place and date go to the
   tooltip and the proof.
3. **"Who is ahead":** one line per merged competitor ("Detailers of Naples · Google #1 on 3 of 4 · AI 11 of 16"), never one per
   place.
4. **Bug, the chosen check:** tintworld.com IS chosen on "window tinting naples fl", yet the page said "not chosen yet". Chosen on
   any keyword of the market means chosen.
5. **The fixture:**
   - It invented facts as SFSC's ("312 reviews", "41 linking sites", "180 words", "31 of 54 answers"). Use the real numbers or mark
     them illustrative.
   - **Production must never show the sample:** SOURCE is "route", the fixture is allowed only in `import.meta.env.DEV`, and a
     failed route shows the error and a retry.
6. **Status `unmeasured`** (from MK-DATA-2) reads as "not enough measured", not "Lost". Drop the "Lost / Won" pill unless it means
   a change since last week.
7. **Next moves:** show "helps N markets" plus the estimate badge, not "+0.8 markets won".
8. **Checks:** 1280, 800 and 375 px; no sideways scroll. The PM checks in the browser.

## Both
- No tests, tsc, dev server or browser on this machine. Push `claude/market-data-2` and `claude/market-page-2`.
- Report to "RankLens General Builder" by SendMessage. Agree the `unmeasured` status between you first.
