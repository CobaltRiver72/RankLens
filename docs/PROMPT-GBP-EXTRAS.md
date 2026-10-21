# Prompt: Business Profile extras on Local (RankLens)

Written by the PM session ("RankLens General Builder") on 2026-10-21. Starts AFTER the Local session (`claude/local-gbp-demand`: Local becomes
the client's Google Business Profile and Maps screen, Demand moved to Search Console keywords) is merged, because it builds on that page.

## What Kalraj asked
"Now the GMB is alone, what other things can we do with DataForSEO for the GMB?" He approved all five below (2026-10-21).

## What exists (read first, don't rebuild)
- Maps checks, Local Finder, the Map grid (`src/views/local/*`, `src/lib/grid/*`, `server/rankScheduler.mjs`).
- Profile tracking: `my_business_info`, `my_business_updates`, `reviews` in `companion/providers/dataforseo.mjs` (task_post / task_get), and
  the MCP reads `gbp_history`, `gbp_changes`, `gbp_reviews`, `gbp_compare`, `gbp_gap`, `category_by_search`, `area_businesses`,
  `competitor_map`, `local_finder_ranks`.
- Business listings search (`business_data/business_listings/search/live`) used by area businesses.
Reuse these reads and their stores. A new paid read only where nothing stored answers.

## Build (each a section on Local, each with an MCP read)
1. **Fake and spam listings:** businesses in the client's Maps results (latest Maps checks, map grid scans, business listings search) with:
   - keyword-stuffed names (a service or city word that isn't part of the brand: compare against the business's website title and domain);
   - duplicate listings (the same phone, website or address on two listings);
   - addresses that look virtual (suite numbers at known virtual-office addresses; no photos of the outside; a residential spot for a
     storefront category).
   Each with the evidence, the positions it holds on the client's keywords, and a link to Google's "Suggest an edit" / redressal form.
   Claude never reports anything itself. A "Not spam" mark per listing, kept and never deleted.
2. **Review race:** the client vs the top 3 on Maps for its main keywords:
   - new reviews a month (12 months), the rating trend;
   - the services and cities customers name in reviews (match against the client's services and target cities);
   - the client's reply rate and median reply time.
   "Draft a reply" for an unanswered review: Claude writes it, the owner copies it, nothing is posted.
3. **Competitors' posts and photos:** posts a month and photos added (from `my_business_updates` and `my_business_info` photo counts, read
   over time), the client vs the top 3. "They posted 12 times this month, you 0".
4. **Profile gap vs the top 3:** categories (primary and additional), services, attributes, photo count, hours filled, description length,
   products: what the top 3 have and the client's profile lacks, as a checklist the owner fills in (ticks kept per client).
5. **Reviews from other sites:** the third-party reviews Google shows on the profile (DataForSEO `extended_reviews`, if available on the
   account; read the docs), the client and the top 3, by site.

## Money
- Every read shows its price first (`ConfirmCost` in the app; a dry run in the MCP, writing only with `confirm: true`). It goes through the
  daily spend ceiling and the spend ledger, using each response's own `cost`.
- #2 and #3 grow over time: a monthly switch each, OFF by default, with the monthly cost shown before it's switched on.
- Never call DataForSEO for real: there are no keys on the builder's machine. Mocked fetch in tests.

## Rules
- Read `docs/PROMPT-NEW-LAPTOP-2026-10-06.md`, `docs/memory/*.md`, `docs/DESIGN-SYSTEM.md`.
- No delete features. No new npm package. Server code is plain ESM with root dependencies only. LinkMap-frozen MCP tools untouched.
- New work in new files (`src/views/local/*`, `server/gbp*.mjs`, `mcp/tools/gbpExtras.mjs` with register lines). Say every file you touch
  outside them.
- No sideways scroll at 1280, 800, 390. `test/ui_consistency_check.mjs` with no new allowlist entry.
- Tests: each detector (spam rules on fixtures), the review counts, the gap checklist, the dry runs that write nothing, the switches' costs.
- Docs: `docs/RANKLENS-BLUEPRINT.md` (Local), `docs/MCP-TOOLS.md`, `mcp/instructions.mjs` (when to use the new reads).
- Push to `claude/gbp-extras` only.

## Done means
SendMessage the PM session "RankLens General Builder": branch and commits, each part with its test, the endpoints and prices, files touched,
what you couldn't check.
