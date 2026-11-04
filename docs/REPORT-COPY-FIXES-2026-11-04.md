# Monthly report copy fixes, 4 November 2026

Review branch: `codex/report-copy-fixes`. This builds on reviewed `main` at `a4f75f4`, including the accuracy/settings work. The isolated checkout is `/private/tmp/ranklens-report-copy`; another active chat was using and switching the original checkout. Its preserved WIP commit remains available; unrelated documents are excluded from the final report-fixes branch.

No paid provider calls, grid scans, approvals, sends, permanent data deletion, production push or deployment were performed by this chat. Live inputs were read free; draft writes for the exports used an in-memory report store. The exports are local review previews, not changes to the app's saved drafts. Existing HTML exports were copied to `*-draft-before-copy-fixes-20261104.html` before replacement.

## Work in the requested order

| Step | What changed | Main files | Verification |
| --- | --- | --- | --- |
| 1: A1/A2 | Shared keyword-location/request-proof eligibility retained. New free audit previews every wrong-location check, sets it aside as suspect, and stops affected unfinished jobs before restart/resume. Late answers remain flagged and stored. Phone label and one device source retained from main. | `src/lib/rank/checkEligibility.ts`, `server/checkLocations.mjs`, `server/serpJobs.mjs`, `server/index.mjs`, `server/marketApi.mjs`, `mcp/tools/market.mjs`; existing ranking renderers | New audit test plus existing location/device/integration/accuracy checks pass. The known `job_mw1boydd_uzkqip` was already finished; live quarantine awaits deployment of the audit. |
| 2: G1/G2, F2/F3 | Every honest-part line can be replaced, hidden and reverted. The strip has selectable measured numbers and editable labels. Automatic honest copy excludes pre-start work and hidden-section references. Unverified new-review figures remain unavailable in the strip. | `src/lib/report/content.ts`, `custom.ts`, `monthly.ts`, `brand/parts.ts`; `server/reportService.mjs`, MCP custom tools | Pure, real-store/server and actual MCP edit/hide/revert tests pass. October has neither the July/August line nor “Did it work? below.” |
| 3: E | Fake listings remain a per-client opt-in, default off. Rating and lifetime reviews stay. Small single grids use two columns; real compatible comparisons remain previous left/latest right. A later-month preview with no newer scan shows an explicitly blank unavailable panel instead of invented results. | `src/lib/report/gridPicture.ts`, `local.ts`, existing `reviewQuality.ts`, `gbpPart.ts` and brand CSS | Grid, November layout, review suppression and local-report checks pass. October's two-column geometry and November's paired placeholders were inspected in the browser. Dense packing keeps two single-scan cards together even when full-width pairs are mixed in. |
| 4: rest of G, F1/F4 | Copy catalog covers closing panel, section sub-parts, columns/cells/rows, captions, legends, picture alternatives, Work Log items and competitor names. Both client defaults and draft edits support item-level auto reset; history/approved locks remain. Custom blocks allow 40 × 6000 characters, bold and numbered lists. Recognized edited headline counts (including starting-point counts) can be re-synced. Client copy says search visibility and explains calculation and sales distinction. Unknown listing names are labelled as unrecorded rather than printing a raw cid. | Copy/custom modules, `headlineNumbers.ts`, market/chart/KPI/goal renderers, brand skin; report service, MCP custom/templates, instructions | All three new edit/audit tests, existing custom/selection tests and actual MCP tests pass. Draft catalogs expose over 2000 editable ids each. |
| 5: A3–A8, B, C | Reviewed main's listing identities, source/device/market preferences, independent social-profile ranks, template application, unavailable-month retry, browser-style link check and whole-month/sample-minimum AI handling are preserved. | Existing report/market/AI/settings modules and tests, described in `CODEX-REPORT-FIXES.md` | All existing `report_fixes_*` checks pass. No facebook.com competitor in November's visibility tables. Google AI-box rows use X of Y / named Z / too few readings; no small-sample AI-box bar. |

**A9: outside RankLens, not done.** Kalraj explicitly directed this chat to leave the external release scorer for its separate app.

## 407 Sunset Customs: before and after

Project: `14685b31-1ece-49df-9fbc-4edc679bdba6`. Both months stay drafts.

| Item | Before | Verified local preview |
| --- | --- | --- |
| October first five website ranks | 5, 6, 6, 9, 9 under “computer” | Same stored phone positions, labelled “On Google, phone”; tracker/device/location/date statement retained |
| October current page-1 count | Export: 5 of 25; an earlier live headline was also recorded as 2 of 25 by the coordinating PM | Summary, strip and ranking section: 5 of 25 |
| October starting page-1 count | Edited headline: 2; rebuilt phone section: 5 | Re-sync sets headline to 5 at the start, matching phone evidence |
| October map top 3 | Export: 7; an earlier headline had 8 | Summary and section: 7; 12 at the SEO starting point |
| October honest part | July 28/August 28 work and reference to hidden Did it work | Neither remains; the current attention line is “1 AI question no longer names the business.” Individual sentences and labels are now editable. |
| October strip | 59 clicks; 5 of 25 page 1; **4 new reviews**; 20 of 101 AI answers | 59 clicks; 5 of 25 page 1; 20 of 101 AI answers; 14 leads |
| October Business Profile | Fake listings and monthly new-review column present in the supplied file | Both absent; rating and lifetime totals retained |
| October map pictures | Full-width individual cards | Four single-scan cards, two per row |
| November preview | Recorded baseline: 5 of 25, labelled computer; 19 markets; facebook.com; 48% AI-box bar/strongest | 4 of 22 searches with eligible month readings, labelled phone; map top 3: 7; 5 core markets; search visibility: 17/100; no shared-directory competitor or small-sample AI-box bar |
| November map comparisons | Four single scans | Earlier scan left, blank “After: next scan not available” right. No second matching scan exists yet for the selected pictures, and none was purchased. |

Exports are made by the actual `client_reports` implementation with the requested audits `outDir`, using the local service's rebuilt drafts. Supporting `407-2026-10-preview-layout.json`, `407-2026-11-preview-layout.json`, per-month preview data and `407-report-preview-verification.json` record the copy ids and numbers. `scripts/preview-client-reports.mjs` can repeat this without remote writes; remote operations after sign-in are GET-only.

## Tests and remaining work

The 52-test report/market/accuracy run finished: **43 passed, 9 failed**. Each of the same nine failures was independently reproduced on unchanged `main` (`a4f75f4`), so none is a new failure introduced by these copy changes:

- `market_lib_check.ts`: old small-sample expectation.
- `market_overview_check.mjs`: old fixture without Core-service settings.
- `market_share_server_check.mjs`: frozen/recalculated-view call-count expectation.
- `report_brand_check.ts`: old ban on DataForSEO's name conflicts with the required tracker statement.
- `report_brand_server_check.mjs`, `report_data_server_check.mjs`, `report_sections_server_check.mjs`: old rank fixtures incompatible with location/Phone defaults.
- `report_r2_check.ts`: existing period fixture returns no usable data.
- `report_round4_check.ts`: old “location only once” expectation conflicts with the required per-row source statement.

Type checking and the production build pass. Vite reports existing large-chunk and mixed-import warnings. After the broad run, the focused copy, server, grid and custom checks were rerun for the final starting-count and formatting changes.

Still open: production approval/deployment, free live location quarantine, rebuilding the app's saved October/November drafts with v2, and final live checks. No SEO session may approve or send them. The underlying review-data repair and the missing future scan are not claimed complete. A9 stays outside RankLens, not done, per Kalraj.
