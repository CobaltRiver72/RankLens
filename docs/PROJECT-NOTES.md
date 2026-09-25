# RankLens — project notes & roadmap

Living record of what's built, the key decisions, and what's planned. (Companion to `RankLens-MVP-Plan.md` and `docs/GSC-API-Plan.md`.)

_Last updated: 2026-06-18._

> **2026-09-24 — read first:** GSC data now lives in a server-side lifetime store
> (one row per day, synced per client), and the app reads date ranges live from
> it instead of storing snapshots. "Local-first / no backend" below is no longer
> true for GSC. See [`HANDOFF-2026-09-24-gsc-lifetime-store.md`](HANDOFF-2026-09-24-gsc-lifetime-store.md)
> for what changed, the invariants, and merge guidance.
>
> **2026-09-24 — security & bug audit.** ~190 fixes across the server, vault sync, companion and every view, with new contracts (vault tombstones, job abort, 429 shape, db v22/v23). Read [`AUDIT-2026-09-24.md`](AUDIT-2026-09-24.md) before touching sync, the companion or the server.

> **2026-09-25 — MCP read + write.** Claude can now write work items, issues, playbooks, annotations, tracked keywords, vendor status and the link plan, one record at a time through `/__vault/patch`. Read [`HANDOFF-2026-09-25-mcp-read-write.md`](HANDOFF-2026-09-25-mcp-read-write.md) before touching the vault routes, `db.ts` or `mcp/`.
>
> **2026-09-25 — roadmap.** What to build next for 60 sites a month, in order, starting with MCP read + write: [`ROADMAP-2026-09-25-seo-suite.md`](ROADMAP-2026-09-25-seo-suite.md). The LinkMap integration plan is on hold: [`PLAN-2026-09-25-linkmap-integration.md`](PLAN-2026-09-25-linkmap-integration.md).

## What it is

A **local-first** desktop-style web app that turns Google Search Console data into a prioritized SEO workspace for a solo / local SEO. 100% local: no backend, all data in **IndexedDB (Dexie)**, heavy work in a **Web Worker**, no network calls with user data except the optional GSC API sync (the user's own Google account).

Stack: Vite + React + TypeScript (strict) · Tailwind + shadcn-style UI · TanStack Table/Virtual · Recharts · PapaParse / SheetJS / JSZip · Dexie. Navigation is app-state-driven (no router). Bundle is code-split (initial ~387 kB; Recharts lazy).

Run: `npm install && npm run dev` → http://localhost:5173. Node 22 LTS lives in `~/.local` (no system install).

## Built (current state)

- **Import** — drag-drop GSC ZIP/CSV/XLSX in a worker; auto-detects Queries/Pages/Dates/Countries/Devices (+ Filters.csv metadata); header normalize + value coercion; URL normalization (merge www/non-www, strip UTM); each import = a dated **snapshot**; sample data.
- **GSC API source** — in-browser OAuth (Google Identity Services, no backend/secret); searchable property picker (handles 60+ properties); **uncapped** paginated sync of a date range (no 1,000 cap); coverage incl. real **keyword×page join**; per-page uncapped keyword pull; re-sync replaces the same range; 16-month default. Setup in `docs/GSC-API-Plan.md`.
- **Keywords & Pages** — virtualized tables (tens of thousands of rows): multi-sort, column filters, regex, column show/hide, typo-tolerant ranked search, **preset chips** (quick wins / low CTR / zero-click / branded / near-me / decaying), "X of Y" filtered counts, **This snapshot ↔ All snapshots** scope, CSV export, in-row **Add to Game Plan**.
- **Today's Focus** — KPI cards w/ trend vs previous + daily sparklines; **Performance-over-time** chart with **annotations** (mark a change on a date); action cards (quick wins / decaying / zero-click) deep-linking into filtered views; **Devices** + **Top countries** breakdowns.
- **Local** — real city/state/zip + near-me parsing → geo + local intent; **By-city** aggregates + **Service × City** position matrix.
- **Detail drawer** — metrics, opportunity callout, cross-snapshot trend, tags/notes, keyword↔page links (real "from GSC" or inferred), **Add to Game Plan**, **Exclude this page**.
- **Per-URL keyword view** — open a page → full searchable/sortable/exportable table of every keyword it ranks for (from query×page). Entry: drawer → "Open full list →".
- **Game Plan** — prioritized list (status todo/doing/done, target page/position, notes, progress counter), CSV export.
- **Editable enrichment rules** (per project) — brand terms / services / service-area cities; saving re-tags all keywords.
- **Exclude spam URLs** — pattern + exact, non-destructive & persistent across syncs, restorable; hides pages + keywords that only rank via them (for hacked-spam like `/commodity/*`).
- **Projects** — create / rename / **delete** (full cascade purge, typed confirm) / switch; persisted last project/view/snapshot/filters.
- **Command bar** (⌘K), empty states, opportunity engine (CTR curve, CTR gap, striking distance, capped opportunity score, momentum).
- **MCP server** (`mcp/`) — see below.

Data model (Dexie v2): project, snapshot, queryRow, pageRow, dateRow, queryPageRow, deviceRow, countryRow, gamePlanItem, tag, annotation, viewState.

## Key decisions / constraints

- **Local-first**: IndexedDB can't be read by outside processes → the MCP needs data exported to disk.
- **GSC data reality**: manual exports cap Queries at 1,000 and have **no query×page join**; only the **API** removes the cap and provides the join. Even via API, GSC withholds anonymized low-volume queries and only serves the last 16 months.
- Verification is done by driving headless Chrome over the DevTools Protocol (see `memory`), since the app is browser-only.

## MCP — current vs. planned (resume here)

**Current (shipped, read-only, export-bridge):** `mcp/` is a stdio MCP server that reads `ranklens-*.json` files exported from the app (sidebar project menu → "Export for MCP") and exposes read-only tools: `list_projects`, `list_snapshots`, `search_keywords`, `top_opportunities`, `pages_for_keyword`, `keywords_for_page`, `keywords_by_city`, `game_plan`, `summary`. Setup in `mcp/README.md`.

**Planned — LIVE MCP for Claude CoWork (next major effort, on hold by user request):**
The user wants a **live** MCP server connected to Claude CoWork where Claude can not just read but **act**:
- **Live data** (no manual export): a shared local data layer both the web app and the MCP read/write — likely a small local server (e.g. FastAPI/Node + SQLite/DuckDB) or a file the app auto-syncs (File System Access). This replaces the export-bridge so changes reflect immediately both ways.
- **Editable / write tools**: Claude can add/edit/remove **Game Plan** items, set targets/status/notes, edit **enrichment rules**, manage **exclusions**, create/rename projects.
- **Generative work lists**: Claude can **make lists of articles** (content briefs/topics from keyword clusters & gaps), **keyword lists** (by city/service/intent, striking-distance sets), internal-linking suggestions, etc., and write them back into RankLens (Game Plan / a new "Content" entity).
- "and a lot more" — open-ended; treat as an agentic SEO assistant over the live RankLens dataset.
- Design implication: introduce a writeable API/contract shared by app + MCP; decide the live-data mechanism (local server vs file-sync); add new entities if needed (e.g. content/articles, keyword lists). Keep local-first.

## Roadmap (other)

- Search-Appearance view; per-keyword **daily** trends within a snapshot (store date×query).
- Bulk "add all shown to Game Plan"; one-click row exclude on Pages.
- Auto-sync export to a folder (File System Access) so the current MCP is near-live without manual export.
- Client PDF report; dark mode; join crawl/Ahrefs/Semrush (incl. backlinks) via CSV.
