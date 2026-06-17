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

## Build status

- ✅ **Phase 1 — Scaffold:** app shell (sidebar + topbar), Dexie schema, project switching, persisted view state.
- ⬜ Phase 2 — Import pipeline (worker, GSC detection, snapshots, sample data)
- ⬜ Phase 3 — Keywords & Pages tables
- ⬜ Phase 4 — Opportunity engine + Today's Focus dashboard
- ⬜ Phase 5 — Detail drawer
- ⬜ Phase 6 — Game Plan + CSV export
- ⬜ Phase 7 — Polish (command bar, empty states, a11y)

## A note on `xlsx`

The `xlsx` (SheetJS) npm package carries published advisories (prototype pollution / ReDoS). RankLens only ever parses files **you** explicitly choose, entirely on your own machine, so the practical risk is low. The parser also runs inside a Web Worker, isolated from the main thread.
