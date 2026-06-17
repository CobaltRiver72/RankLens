# RankLens — MVP Plan

**A local-first GSC analysis tool for finding what to work on, fast.**
Working name: **RankLens** (rename freely). Built for a solo SEO who wants the data to *tell them what to do* instead of drowning them in rows.

---

## 1. Goal & principles

Turn raw Google Search Console exports into a calm, visual workspace that surfaces opportunities and lets you build a game plan per client.

Design principles (these drive every decision):

- **Local-first & private.** All data stays on your machine. No server, no cloud, no accounts. Client data never leaves the laptop.
- **"Tell me what to do."** The default screen is a short list of prioritized actions, not a 5,000-row table.
- **Low-friction & focus-friendly.** Presets instead of rebuilding filters, remembers where you left off, one thing at a time, visible progress.
- **Fast on big data.** Tens of thousands of rows scroll smoothly (virtualized tables, indexed storage).

---

## 2. Recommended stack (and why)

**Local-first single web app — no server.** The "back end" is an in-browser data engine (a Web Worker doing the heavy parsing/processing); the front end is a modern React UI. This is the simplest to run, the most private, and plenty powerful for GSC-sized data.

| Layer | Choice | Why |
|---|---|---|
| Build/runtime | **Vite + React + TypeScript** | Fast, modern, easy for Claude Code to scaffold |
| UI | **Tailwind CSS + shadcn/ui** + lucide icons + Inter font | Clean, modern, consistent components out of the box |
| Data grid | **TanStack Table + TanStack Virtual** | Sort/filter/regex/column control + smooth scrolling on big data |
| Charts | **Recharts** | Trend / position-over-time sparklines and charts |
| Ingestion | **PapaParse** (CSV), **SheetJS/xlsx** (Excel), **JSZip** (GSC zip) | Handles every format you mentioned |
| Storage | **Dexie.js (IndexedDB)** | Local, persistent, multi-project, survives restarts |
| Heavy work | **Web Worker** | Parsing/scoring off the main thread so the UI never freezes |

> **Alternative if you ever want a real server back end** (e.g., to pull the GSC API automatically or handle millions of rows): Python **FastAPI + DuckDB**. Not needed for the MVP — note it as a v2 option. If you'd prefer this from day one, the build prompt can be swapped.

---

## 3. The GSC data reality (important — this shapes the MVP)

Google's **manual export** does not give per-keyword daily history. A standard export (or the bulk ZIP) gives separate tables, each **aggregated over the date range you picked**:

- **Queries** (query, clicks, impressions, CTR, position)
- **Pages** (page, clicks, impressions, CTR, position)
- **Dates** (date, clicks, impressions, CTR, position — site totals only)
- plus Countries, Devices, Search appearance.

It does **not** include a combined "query × page" table, and it does **not** include position-per-keyword-per-day. So:

- **How we get keyword trends in the MVP → "snapshots."** Every import is saved as a dated **snapshot**. Import several exports over time (e.g., monthly) and RankLens stitches them, so you can watch a keyword's clicks/impressions/position move **across snapshots**. This works with normal exports today.
- **Keyword → page join and true daily trends → v2 via the GSC API** (the API can return query+page and per-day data). The MVP is built so this drops in later without a rewrite.
- The MVP still delivers ~90% of the value on standard exports: search, regex, sort/filter, the opportunity finder, CTR analysis, projects, and snapshot-over-snapshot trends.

---

## 4. Data model (IndexedDB via Dexie)

- **project** — `{ id, name, client, createdAt, updatedAt, notes }`
- **snapshot** — `{ id, projectId, label, rangeStart, rangeEnd, importedAt, sourceType }` (one per import = a point in time)
- **queryRow** — `{ id, snapshotId, query, clicks, impressions, ctr, position, branded, intent, geo, modifier }`
- **pageRow** — `{ id, snapshotId, page, clicks, impressions, ctr, position }`
- **dateRow** — `{ id, snapshotId, date, clicks, impressions, ctr, position }` (site totals over time)
- **queryPageRow** *(optional, only if a combined export/API import provides it)* — `{ id, snapshotId, query, page, clicks, impressions, ctr, position }`
- **gamePlanItem** — `{ id, projectId, kind('keyword'|'page'), value, targetPage, targetPosition, priority, status('todo'|'doing'|'done'), notes }`
- **tag** — `{ id, projectId, kind, value, tags[] }`
- **annotation** — `{ id, projectId, date, label, kind }` (mark "updated title / added redirect / launched page" → see impact on trends)
- **viewState** — last project, last view, last filters (so it reopens where you left off)

---

## 5. MVP feature set (v1)

**Import**
- Drag-drop a GSC **ZIP**, or CSV / XLSX / Google-Sheets export. Auto-detect which table is which (Queries/Pages/Dates).
- Each import becomes a **snapshot** (you label it + set its date range). Re-import and delete snapshots.
- Parsing runs in a worker with a progress bar.

**Projects**
- Create/rename projects (one per client). Switch instantly. Everything stored locally and persists.

**Keywords view**
- Virtualized table: Query, Clicks, Impressions, CTR, Position (+ computed columns: branded, intent, geo/modifier, CTR-gap, opportunity score).
- **Search that returns exact + close matches** (substring + word-token + fuzzy).
- **Regex** filter toggle, plus column filters, multi-sort, show/hide columns.
- **Preset chips:** Quick Wins · Low CTR · Zero-Click · Branded · Near-Me/Local.
- Row → **detail drawer**: trend across snapshots (clicks/impr/position sparkline), add to Game Plan, tag, note.

**Pages view**
- Same table/treatment for pages.

**Today's Focus (home dashboard)**
- KPI cards: total clicks / impressions / avg position, each with trend vs the previous snapshot.
- Action cards: **Top quick wins**, **Decaying** (down vs last snapshot), **Zero-click high-impression**, and counts that link into filtered views.

**Opportunity engine (computed)**
- **Striking distance:** position ~5–15 with high impressions (closest to page-1/top-3).
- **Low CTR:** actual CTR vs expected CTR for that position (built-in position→CTR curve); flag underperformers (title/meta wins).
- **Zero/low-click, high-impression** (untapped demand).
- **Decay/momentum:** biggest movers between two snapshots.
- Each item gets an **opportunity score** so the lists are ranked, not random.

**Keyword/page enrichment**
- Auto-tag **branded vs non-branded**, **intent** (info/commercial/local), and parse **service / city / modifier** (near me, cost, best, emergency) — great for local SEO.

**Game Plan**
- Send any keyword/page to a **Game Plan** with target page, target position, priority, status, notes.
- **Export** Game Plan (and any filtered table) to CSV (and copy-paste-friendly for Sheets/ClickUp/Airtable).

**Quality-of-life**
- Command bar (type to jump to any keyword/page/view).
- Remembers last project + view + filters.
- Empty states + a "load sample data" button so it's never a blank screen.

---

## 6. UI / UX design

**Layout**
- **Left sidebar:** project switcher + nav (Today's Focus · Keywords · Pages · Game Plan · Imports).
- **Top bar:** command/search bar, active snapshot selector, import button.
- **Main:** the active view. Detail opens in a right-side **drawer** (keeps context, no full page change).

**Visual language (modern, clean, light)**
- Inter font, generous spacing, rounded cards, soft shadows, lots of white space.
- Accent indigo/blue; **position color bands** (green ≤3, blue 4–10, amber 11–20, red 20+); **sparklines** for trends instead of number soup.
- Subtle motion, no clutter. Optional dark mode = v2.

**ADHD-friendly touches**
- Default to **few columns**; everything else behind "Columns."
- **Presets over manual filters.** Progress: mark items todo/doing/done with a visible counter.
- One primary action per screen. Reopen exactly where you left off.

---

## 7. Processing logic (the "engine")

- **Ingestion:** detect file type → parse in worker → normalize headers (handles GSC's localized/quoted headers) → coerce numbers (CTR "12.3%" → 0.123) → write rows under a snapshot.
- **Merge/dedupe:** importing overlapping exports into the same snapshot de-dupes by key; separate dates = separate snapshots.
- **Expected-CTR curve:** built-in lookup by position (editable later) → expected clicks → CTR gap.
- **Opportunity score:** `impressions × (expectedCTR(targetPos) − currentCTR)` (capped), so high-impression near-page-1 terms float to the top.
- **Search (match + close):** normalize → exact, then substring, then token-overlap, then fuzzy (Levenshtein), ranked by closeness.
- **Enrichment:** regex rule sets for branded (brand terms), intent, and geo/modifier parsing.

---

## 8. File / folder structure

```
ranklens/
  index.html
  src/
    main.tsx · App.tsx · routes/
    components/        (ui/ from shadcn, DataTable, Drawer, KpiCard, Sparkline, CommandBar)
    views/             (TodaysFocus, Keywords, Pages, GamePlan, Imports)
    lib/
      db.ts            (Dexie schema)
      import/          (csv.ts, xlsx.ts, zip.ts, detect.ts, normalize.ts)
      engine/          (opportunities.ts, ctrCurve.ts, search.ts, enrich.ts)
      worker/          (parse.worker.ts)
      export.ts
    store/             (project/view state)
    styles/
  sample-data/         (a small example GSC export)
```

---

## 9. Build phases (for Claude Code, incremental)

1. **Scaffold** — Vite+React+TS+Tailwind+shadcn, app shell (sidebar + topbar + routing), Dexie schema, dummy data.
2. **Import pipeline** — CSV/XLSX/ZIP parse in a worker, GSC table detection, snapshot creation, Imports screen.
3. **Tables** — Keywords & Pages with TanStack Table+Virtual: sort, column filters, regex toggle, column show/hide, match+close search.
4. **Engine + dashboard** — expected-CTR, opportunity scoring, preset chips, Today's Focus cards + KPI trends + charts.
5. **Detail drawer** — per keyword/page trend across snapshots, tags, notes, "add to Game Plan."
6. **Game Plan + export** — list, edit, statuses, CSV export.
7. **Polish** — command bar, persisted view state, empty/sample states, accessibility, responsive.

Each phase should end with the app running (`npm run dev`) and that phase's feature working before moving on.

---

## 10. Out of scope for the MVP (v2+)

GSC API auto-pull (daily data + query×page join) · automatic cannibalization detection at scale (needs query×page) · joining crawl/Ahrefs data (status, volume, difficulty) · client PDF reports · AI content-brief generator · dark mode · multi-device sync. The data model is built so these slot in without a rewrite.
