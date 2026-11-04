# Monthly report layout v2: validation, 2026-11-04

The approved source is SEO-Main `_Review/report-sample/407-october-REPORT-LAYOUT-v2-for-CEO.html` and its 12-page Letter PDF. The implementation uses real stored report inputs. The preview's CEO banner, example badges, sample links and sample pickups are excluded.

## Implementation

- `src/lib/report/layoutV2.ts`, `layoutV2Css.ts`, `layoutV2Fonts.ts`: the new default monthly renderer, approved fonts/colors, both Parts, distinct section styles, print rules and responsive layout. Historical renderer/component tests explicitly retain coverage of the previous skin; the new default has dedicated v2 coverage.
- `cards.ts`, `phoneView.ts`, `queryArea.ts`, `custom.ts`: measured cards, phone-only presentation, displayed-query area filtering, persisted overrides and revert to auto. Matching map scans share the existing size/spacing/source/depth guard. Each declining before/after grid gets an honest card.
- `server/reportPdf.mjs`, `server/reportService.mjs`: authenticated, read-only headless Chrome PDF export; discovered automatic/effective card data and editable copy scopes.
- `src/lib/reports/client.ts`, `src/views/Reports.tsx`, `src/views/reports/parts.tsx`: a real PDF download and progress state in Monthly, including full screen. Other report kinds retain their print action.
- `mcp/tools/clientReport.mjs`, `mcp/tools/reportCustom.mjs`: compatible existing calls, new draft card fields and `client_reports.formats`. All tool descriptions and the blueprint are updated.

## Checks

- Checked production build and TypeScript pass.
- The 58-test report/market/location suite: 51 pass. Two resource-related timeouts passed on isolated retry, including the actual browser PDF download.
- Seven remaining failures reproduce in the unchanged production checkout at `41a92a23`: `market_lib_check.ts`, `market_share_server_check.mjs`, `report_brand_check.ts`, `report_brand_server_check.mjs`, `report_data_server_check.mjs`, `report_r2_check.ts`, `report_sections_server_check.mjs`. These are existing fixture/source expectations; no failure is presented as a successful check.
- Trend arrows and checklist ticks use CSS shapes; final server exports do not require host symbol fonts.
- New tests cover section order, honest empty states, grid compatibility, real publication status filters, print CSS, no long dash, unique copy IDs, edit/hide/revert for each new copy category, and measured-number validation.
- Server checks cover dry runs, draft isolation, rebuild preservation, retained history, per-item inheritance/reset, glossary matching, and approved-report locks. No production report was approved or sent.
- A native PDF regression check reproduces the host's unavailable input socket. The supported CommonJS browser entry avoids loading the command-line helper's input stream; the PDF engine remains lazy so unrelated report reads stay available. Linux stages the bundled binary/libraries in a private versioned state cache because the host does not execute binaries from `/tmp`. The regression also verifies cache permissions, libraries and reuse. Both direct command-line printing and the macOS process-pipe path pass with network connections refused. Production uses the supported Puppeteer control interface over a private process pipe, with GPU/WebGL/Vulkan initialization disabled. The bundled server shell does not support direct command-line printing; that mode is limited to full local Chrome. The full 407 command-line proof is 12 Letter pages. The runner also bounds a deliberately stalled child and uses file-based error capture so inherited output pipes cannot hang a finished process. The authenticated status route exposes the actual PDF phase without client approval or sending. Browser dependency errors use HTTP 424 to avoid the host proxy retrying failed jobs; protocol, print and close operations are bounded.
- Browser checks cover direct PDF download, full-screen behavior, client branding and the app at desktop/phone widths. A separate 390px report measurement found no elements wider than the screen.

## Review clients and known data limits

- 407 Sunset Customs, October: 59 Google clicks; 14 leads; search visibility 20/100; AI named the shop in 20 of 101 answers. Phone page-1 count is 5 of 25; Google map top-3 count is 7, from 12 at the start. All 25 phone ranking rows remain on one print page. Three map cards fit two per row, followed by the map-reading box. No new-review figures, fake-listing section or check-origin labels appear by default.
- 407's only release record belongs to November and is still `draft`. Its distribution metadata records November 3, despite the task brief referring to November 4. It is correctly excluded from sent/published report cards; no record was silently relabelled. October has no live links and uses the empty-state line.
- NVS Customs has three real matching before/after map pairs. Their declines are included in the honest part. Missing phone ranking data stays explicit. Its saved profile checklist has four items; the report uses that real denominator rather than inventing thirteen.
- Eco Wash Hawaii has no Analytics connection; the section and its missing-data reason stay visible. Its saved profile checklist also determines its actual denominator. Its November start-date baseline is excluded from the October comparison.
- Missing-data sections are intentionally short. Required new-page starts are retained; populated sections follow the approved order. The honest part has as many cards as the real declines require, rather than the sample's three cards.
- A9 release scoring remains **outside RankLens, not done**, in its separate app.

Final client PDFs/HTML are exported through `client_reports` into each client's `audits` folder. Existing exports are preserved as `before-layout-v2-20261104` backups. Final live verification and page screenshots accompany the client exports. No paid scans, AI runs or volume pulls were run.
