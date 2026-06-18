# RankLens

A **local-first** Google Search Console analysis workspace for solo SEOs. Import your GSC exports and RankLens turns them into a calm, prioritized list of *what to work on* — opportunity scoring, CTR-gap analysis, keyword/page enrichment, and a game plan you can export.

> **100% local & private.** All processing happens in your browser (in a Web Worker) and all data is stored locally in IndexedDB. Nothing is ever uploaded — no server, no accounts, no network calls with your data.

## Requirements

- Node.js 18+ (this project is developed on Node 22 LTS)

## Run it

```bash
npm install
npm run dev      # start the dev server at http://localhost:5173
```

Other scripts:

```bash
npm run build      # type-check + production build into dist/
npm run preview    # preview the production build
npm run typecheck  # type-check only
```

## How the data works (important)

Google Search Console **manual exports** are aggregated over the date range you pick and come as *separate* tables (Queries, Pages, Dates, Countries, Devices). There is no per-keyword daily history and no query×page join in a standard export.

So RankLens saves **every import as a dated "snapshot."** Import exports over time (e.g. monthly) and the app stitches them together so you can watch a keyword's clicks / impressions / position move **across snapshots**. The data model is built so a future GSC-API source (daily data + query×page) can be added without a rewrite.

## Tech

Vite · React · TypeScript (strict) · Tailwind + shadcn-style UI · TanStack Table/Virtual · Recharts · Dexie (IndexedDB) · PapaParse / SheetJS / JSZip · Web Worker for parsing + scoring.

## Project structure

```
src/
  components/   ui/ (shadcn-style), layout (Sidebar, Topbar), shared bits
  views/        TodaysFocus, Keywords, Pages, GamePlan, Imports
  lib/          db.ts (Dexie schema), import/, engine/, worker/, export.ts
  store/        app state (active project / view / snapshot), persisted to Dexie
sample-data/    a small example GSC export for the "Load sample data" button
```

## Features

- **Import** — drag-drop a GSC **ZIP / CSV / XLSX**; a Web Worker auto-detects the Queries / Pages / Dates tables, normalizes localized headers, coerces values (`"12.3%" → 0.123`), and enriches each keyword (branded / intent / geo / modifier). Each import is a dated **snapshot**. One-click **Load sample data**.
- **Projects** — one per client, switch instantly, all stored locally.
- **Keywords & Pages** — virtualized tables (tens of thousands of rows): multi-sort, per-column filters, **regex toggle**, column show/hide, and **typo-tolerant ranked search** (exact › prefix › substring › fuzzy). **Preset chips**: Quick wins · Low CTR · Zero-click · Branded · Near-me · Decaying.
- **Today's Focus** — KPI cards (clicks / impressions / avg position) with trend vs the previous snapshot + daily sparklines, plus action cards (Top quick wins, Decaying, Zero-click demand) that deep-link into filtered tables.
- **Opportunity engine** — built-in position→CTR curve, CTR gap, capped opportunity score, striking-distance, and snapshot-over-snapshot momentum.
- **Detail drawer** — per keyword/page trend across snapshots, enrichment, tags + notes, and **Add to Game Plan**.
- **Game Plan** — prioritized list with status (todo/doing/done), target page/position, notes, progress counter.
- **Export** — Game Plan and any filtered table to CSV.
- **Command bar** — press **⌘K / Ctrl-K** to jump to any view, keyword, or page.
- **GSC API source** — connect Search Console (in-browser OAuth, no backend) and pull **all** keywords for any date range (no 1,000 cap), the real keyword×page join, and per-page keyword lists. Searchable property picker for many properties.
- **Local** — city/state/zip parsing → a By-city view and a **Service × City position matrix**; per-project editable enrichment rules (brand / services / service-area cities) that re-tag your data.
- **Devices & Countries** breakdowns; **annotations** (mark a change on a date → see it on the daily performance chart).
- **Exclude spam URLs** (patterns + exact, restore, persistent across syncs) — for hacked/junk pages.
- **MCP server** (`mcp/`) — export a project to JSON and query it from Claude (Desktop/Code) via read-only tools. See [`mcp/README.md`](mcp/README.md).

## Build status — MVP complete ✅

All seven phases are done: Scaffold · Import pipeline · Tables · Opportunity engine + dashboard · Detail drawer · Game Plan + export · Polish (command bar, persisted project/view/snapshot/filters, empty states).

## Roadmap (v2)

- **GSC API source** — get *all* keywords (beyond GSC's 1,000-row export cap) via the Search Analytics API, plus the real query×page join and per-keyword daily trends. Detailed plan: [`docs/GSC-API-Plan.md`](docs/GSC-API-Plan.md).
- Countries / Devices / Search-Appearance breakdown views.
- Join crawl/Ahrefs/Semrush data (incl. backlinks) via CSV import · client PDF report · dark mode.

## A note on `xlsx`

The `xlsx` (SheetJS) npm package carries published advisories (prototype pollution / ReDoS). RankLens only ever parses files **you** explicitly choose, entirely on your own machine, so the practical risk is low. The parser also runs inside a Web Worker, isolated from the main thread.
