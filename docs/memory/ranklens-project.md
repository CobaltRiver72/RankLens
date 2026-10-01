---
name: ranklens-project
description: "What RankLens is, its stack, and the core GSC data constraint"
metadata: 
  node_type: memory
  type: project
  originSessionId: 8a5e14f4-4e6e-4ea6-8cf7-fb9f9f718b36
---

RankLens (`/Users/kalrajvirk/Claude/RankLens`) is a **local-first** desktop-style web app turning Google Search Console exports into a prioritized SEO workspace for a solo SEO. 100% local: no backend, IndexedDB (Dexie) storage, parsing/scoring in a Web Worker. Stack: Vite + React + TS (strict) + Tailwind/shadcn-style + TanStack Table/Virtual + Recharts + PapaParse/SheetJS/JSZip. Navigation is app-state-driven (no router).

MVP is complete (7 phases) plus: URL normalization, Filters.csv metadata + 1,000-cap notice, inferred keyword↔page links, **GSC API source** (in-browser GIS OAuth, paginated uncapped sync, per-page keyword pull, searchable property picker, re-sync replaces range), **Local view** (city/state/zip parsing → by-city + Service×City matrix), **editable per-project enrichment rules** (brand/services/cities) with live re-enrich, **Device & Country** dimensions (schema v2), and **annotations** + daily performance chart. App is code-split (initial bundle ~387kB; Recharts lazy). User is a local SEO with 60+ GSC properties (one project per client/property). Also built: URL exclusions (spam like /commodity/*, persistent), in-row Add-to-Game-Plan, and a full **per-URL keyword view** (open a page → all its query×page keywords in a table).

A read-only **MCP server** exists (`mcp/`, export-bridge: app exports project JSON → server reads folder). **NEXT MAJOR effort (on hold by user request): a LIVE MCP for Claude CoWork** — no manual export (shared local data layer / auto file-sync), Claude can **edit** (game plan, rules, exclusions, projects) and **generate lists of articles & keywords** written back into RankLens. Full status + roadmap in `docs/PROJECT-NOTES.md`.

Key data constraint: a standard GSC **manual export has no query×page join and no per-keyword daily history** — keyword/page linking is inferred via slug/text similarity until a GSC API source (v2) provides real `queryPageRow` data. Trends work *across dated snapshots* (import several exports over time).

Node 22 LTS lives in `~/.local` (no system install); `npm install && npm run dev` (port 5173). Verify UI changes by driving headless Chrome over CDP (Node 22 global WebSocket) — `--virtual-time-budget` does NOT advance IndexedDB, so use real waits. See [[ranklens-verify-via-cdp]].
