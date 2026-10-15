# Prompt: bigger map grids, plus a BrightLocal grid import and the skill a Haiku session runs per PDF (session "GRID-IMPORT")

Kalraj keeps old map grid scans in BrightLocal (Local Search Grid). They only download as PDFs (one PDF = one scan date of one
location, about 17 keywords, about 53 pages). He wants every client's BrightLocal history in RankLens. A cheap **Haiku session**
will read the PDFs one by one with a skill you write. RankLens's grids are also too small next to BrightLocal's.

Repo: `/Users/kalrajvirk/Claude/RankLens`. Pull `main` first. Read:
- `docs/DESIGN-SYSTEM.md`;
- the Local → Map grid section of `docs/RANKLENS-BLUEPRINT.md`;
- `src/lib/grid/geometry.ts`, `src/lib/grid/metrics.ts`, `server/gridScanner.mjs`;
- the grid tables in `server/marketStore.mjs`;
- `mcp/tools/grid.mjs`;
- `src/views/local/MapGrid.tsx`.

The RankLens PM is **"RankLens General Builder"**: report to it with SendMessage.

## 1. Bigger grids
- **Sizes:** 3×3, 5×5, 7×7, 9×9, 11×11, 13×13, 15×15 (BrightLocal's list). The default stays 7×7.
- **Spacing:** 0.1, 0.25, 0.5, then 1–10 miles in whole miles, plus meters (shown as both).
- **Cost:** shown before every scan and schedule as today (cost per scan = points × the Maps check price). A 15×15 is 225
  points, about $0.135 a keyword. The spend guard and the second click stay.
- **The screen** must fit at 1280 and 375 px: the map, the heat dots, and the four numbers.

## 2. Imported scans (from another tool)
- **Model:** a grid scan can be `source: "brightlocal"` (more tools later), with:
  - its own size, spacing, centre and date;
  - each point's rank (1–20, a point "not found" = 21; a missing point is left out);
  - the average map rank as the tool printed it;
  - the tool's top competitors (name, average rank, reviews, rating, primary and extra categories, links, authority).
- **Never costs anything,** never re-posted to DataForSEO.
- **Kept with RankLens's own scans:**
  - in the history and trend of Local → Map grid, labelled "BrightLocal · 9×9 · 2 mi";
  - Market's grid cell and the reports read them too;
  - a BrightLocal point is never mixed into a RankLens average, because the grids differ.
- **Where the points are:** worked out from the client's confirmed pin (or the centre the PDF states), the size and the spacing,
  in the same row/column order RankLens uses (row 1 = north, column 1 = west).
- **Idempotent:** the same client + keyword + date + source replaces itself. Nothing is deleted.
- **MCP:**
  - `import_grid_scan`: dry run by default, `confirm: true` writes. It takes `{project, source, scannedOn, keyword, size,
    spacingMiles, center?, points: [[rank|null, …] per row], averageRank, competitors: [...]}` and validates the size against the
    rows, ranks 1–21, and the date.
  - `grid_results` and `grid_competitors` include imported scans, with `source`.

## 3. The skill: `.claude/skills/brightlocal-grid-import/SKILL.md`
For a Haiku session, step by step, with no judgement calls left open:
1. **The PDF:** ask for its path and the client.
2. **The text layer** (PyMuPDF `fitz`, run from an empty folder): the scan date (the selected timeline date, also "Generated:" on
   page 1), each keyword's page ("Results for '…'"), its average map rank, and the competitor table pages. Write down how to read
   the competitor columns, which come out of the text in blocks.
3. **The grid:** the ranks are only in the map image. Render each keyword's grid page at 200 dpi, crop to the grid, and read the
   numbers point by point, row by row.
   - Before going on, check the row and column count against the size, and that the average of the found points is close to
     the printed average.
   - If anything doesn't match, stop and tell the owner; never guess a number.
4. **Show the owner one keyword** (the grid as a table) and ask before importing the rest.
5. **Import:** run `import_grid_scan` with a dry run, then `confirm: true`, one keyword at a time. Record the date, the size and
   the spacing; ask the owner for the spacing if the PDF doesn't say it (Kalraj's NVS scans: 9×9, 2 miles).
6. **When done:** a short report of keywords imported, dates and anything skipped, then the next PDF.

Include a worked example from page 3 of an NVS PDF: 'Window Tint', 10 Aug 2026, average 3, a 9×9 grid.

## Rules
- No change to what RankLens scans on its own, or when. Nothing is deleted. Imported scans are clearly labelled everywhere.
- Tests:
  - geometry for every size and spacing;
  - import validation (bad sizes, ranks, dates refused);
  - idempotent replace;
  - imported scans never in RankLens's own averages;
  - the MCP dry run writes nothing.
- **Do not run** the full test suite, tsc, a dev server or a browser; the PM does that.
- Push branch `claude/grid-import` (never `main`). When done, SendMessage the PM: the branch, the MCP tool, the skill path, and
  anything left out.
