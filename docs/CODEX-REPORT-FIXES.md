# Report fixes — 4 November 2026

Branch: **codex-report-fixes**. Implemented A, then C, then B; committed fixes separately. No push, deployment, report approval, data deletion or paid test calls.

Paths below are relative to this repo. Tests are under `test/`.

| Item | Change and main files | Focused tests |
| --- | --- | --- |
| A#25 | Shared location/proof eligibility for reports, market share, timelines and latest reads. Wrong-city tests remain stored. Latest reads recover an earlier eligible check when a newer check has wrong coordinate proof. `src/lib/rank/checkEligibility.ts`; `server/eligibleLatest.mjs`, `reportData.mjs`, `marketApi.mjs`, `marketOverview.mjs`, `v1Read.mjs`. | `report_fixes_location_check.ts`, `report_fixes_integration_check.ts` |
| A#26/#29, B1 | Phone is every client's reporting default. Labels, rankings, Google market share, headline and report work outcomes follow the saved device. Both displays both devices and uses Computer for the main summary. No silent device fallback. `src/lib/report/settings.ts`, `rankings.ts`, `rankingsHtml.ts`; `src/lib/market/overview.ts`; `server/reportRankResults.mjs`; `mcp/tools/clientReport.mjs`. | `report_fixes_device_check.ts`, `report_fixes_outcomes_check.ts`, integration |
| A#28 | Businesses with social/directory websites retain separate listing identities and names. Shared directory hosts cannot become rivals. `src/lib/market/competitorsView.ts`, `entities.ts`, `overview.ts`. | `report_fixes_competitors_check.ts` |
| A#31, B4 | Core services only / All tracked / Pick markets. Core uses the client's marked Core services, never guesses from keyword tiers. Search Console impressions supply weights when search volume is missing; explicit volume wins. Side-market rivals are excluded with their markets. `server/marketOverview.mjs`, `index.mjs`; `src/lib/market/overview.ts`. | `report_fixes_settings_check.ts`, integration |
| A#27 | “Fill in earlier months” retries unavailable months. Final snapshots stay frozen. `server/reportService.mjs`. | `report_fixes_empty_month_check.ts`, integration |
| A#23 | Browser user agent, 25-second timeout, GET fallback for refused HEAD requests, visible HTTP codes. `server/linkCheckApi.mjs`; `src/lib/html/copyChecks.ts`. | `report_fixes_link_check.ts` |
| C / A#30 | Pool all eligible Google checks in the calendar month. Show “Google showed an AI box on X of Y searches we checked. When it did, it named you Z times.” Below 10 readable boxes: “too few readings yet,” no percentage/bar/strongest/weakest claim or overall-share contribution. Paid keyword answers have the same minimum per keyword/platform. `server/aiKeywords.mjs`, `aiApi.mjs`; `src/lib/ai/keywords.ts`, `sample.ts`; `src/lib/market/overview.ts`, `visibility.ts`; `src/lib/report/aiSearch.ts`, `marketShare.ts`. | `report_fixes_ai_check.ts` covers 1/9/10, month boundaries, wrong cities and paid answers |
| B2 | Seven source switches filter report evidence before headlines, sections and custom charts. Ahrefs/Semrush/Mangools authority data stays out. AI answers and the Google box can be displayed independently. `src/lib/report/settings.ts`, `sources.ts`; `mcp/tools/clientReport.mjs`; `server/reportService.mjs`. | settings |
| B3 | Automatic DataForSEO/device statement above rankings; each row carries check location/point and date. Custom introductions preserve the statement. `src/lib/report/rankings.ts`, `rankingsHtml.ts`. | `report_fixes_tracker_check.ts`, `report_selection_check.ts` |
| B5 | Separate small table for the client's own social/directory profile ranks, or off. Ownership comes from exact business-profile inventory URLs; another shop or owner's personal page never becomes the website rank. `src/lib/report/profiles.ts`, `rankingsHtml.ts`; `server/reportData.mjs`, `marketApi.mjs`. | `report_fixes_profiles_check.ts` includes Plano website absent/Facebook #4 |
| B6 | One per-client defaults panel in Reports → Settings, available before any draft. Sources, device, market scope, profiles, section visibility/order and reusable templates share saved preferences. Templates can apply to all active clients in one action; existing approved reports remain locked. `src/views/reports/Settings.tsx`, `Customise.tsx`, `Choices.tsx`; `src/lib/report/custom.ts`, `template.ts`; `server/reportService.mjs`; MCP preference/template tools. | settings; updated custom/selection/sections fixtures |

## Verification

Passed 11 new `report_fixes_*_check.ts` files and the three updated report custom/selection/sections tests. Fakes and in-memory stores only; no paid API calls. Passed `npx tsc -p tsconfig.app.json --noEmit` and `npx vite build`. Vite reports chunk-size/mixed-import warnings, without build errors.

## Not done / PM handoff

- **A#24: not in RankLens, not done.** Kalraj explicitly asked to skip it; PM will route the external release scorer.
- No recurring wrong-city job was stopped: these were PM one-off tests. The coordinating PM verified `job_mw1boydd_uzkqip` is already done with no waiting tasks.
- Defaults take effect for every client when this code runs; no production preferences were changed here. Core-only needs marked Core services. Missing Phone checks stay missing. Report work outcomes require comparable numeric readings in the 28 days before/after the work.
- PM must integrate `rank-accuracy` and `no-data-results`, rebuild/review 407's October and November drafts, and review/deploy. Those branches' features were not reimplemented or merged here. Frozen historical share records are preserved; new report/share views can recalculate from stored checks using current settings.
- Concurrent PM-owned layout/review changes are also on this shared branch (`3082e0e`, `2530773`). They are separate from this chat's A/B/C work. Existing unrelated untracked files were left alone.

## November 6 fleet repair

The consolidated reporting repair extends these existing fixes. See `docs/REPORTING-SYSTEM-V3.md`; release `reporting-v3-2026-11-06-r4`. The handoff STATUS records actual deployment/live verification separately.
