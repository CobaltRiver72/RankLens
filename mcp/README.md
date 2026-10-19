# RankLens MCP server

Connects Claude (Desktop, Code, CoWork) to RankLens. Against the hosted site it
**reads** every client's data — Search Console, backlinks, anchors, rankings,
work — and **writes** the records Claude manages: work items, the issue
register, the Game Plan, playbooks and campaigns, annotations, tracked
keywords, vendor status and the link plan with its budgets.

Full tool reference with every input schema: [`docs/MCP-TOOLS.md`](../docs/MCP-TOOLS.md)
(regenerate with `node mcp/list-tools.mjs > docs/MCP-TOOLS.md`).

## Writing: the rules every write tool follows

1. **One record at a time.** A write reads only the tables it changes
   (`GET /__vault/tables`), computes the new rows, and sends only them
   (`POST /__vault/patch`) with the vault version it read as
   `X-Vault-Base-Mtime`. If anything saved in between (a browser, another
   Claude), the server answers **412 stale-base**; the change is recomputed from
   a fresh read and sent again, up to 3 retries, then the tool fails loudly and
   nothing is written. The MCP never uploads the whole vault.
2. **Never hard-delete.** The patch route cannot delete. Work items are retired
   with status `dropped`, playbooks with `archive`, issues with `wontfix`,
   planned links with `cancelled`.
3. **`dryRun: true`** on every write returns the exact before/after, writing nothing.
4. **Provenance.** Rows Claude creates carry `createdBy: "claude"`, `updatedBy`,
   and the optional `evidence` (a vault file path or URL).
5. **Idempotent creates.** A `dedupeKey` makes a repeat call return the existing record.
6. **Projects** resolve by name, id, or domain in any spelling; unknown or
   ambiguous is refused.
7. **No disavow.** Agency rule since 2026-09-25: the disavow work kind cannot be
   created, and disavow wording is scrubbed from every tool's output.

A browser's **unsaved** edit to the same row wins: its next pull keeps the rows
it has pending, and its save carries them. Claude never overwrites the
operator's own edits. (Proven in `test/vault_fixes_check.ts` scenario `mcp`.)

Writes need the server from 2026-09-25 or later (the `/__vault/tables` and
`/__vault/patch` routes, and the v24 browser schema with the `issue`,
`linkPlanItem` and `linkBudget` tables). An older deploy answers with a clear
"needs the deploy that added MCP writes".

Each Claude write moves the vault version, so every open RankLens tab pulls
the snapshot once afterwards. Prefer the bulk tools (`bulk_create_work_items`,
`bulk_create_issues`, `apply_playbook`) over many single writes.

Every write carries `X-Vault-Actor: claude`, so the server logs it with its
before and after (`GET /__vault/activity`); the app's **Claude activity**
screen shows that log and opens each record.

Acceptance run (a real server on a throwaway vault, a real MCP client):
`node test/mcp_write_check.mjs`.

## Reading from exported files (offline)

It can also run **locally** against JSON files you export from RankLens, read-only.

## Two ways to feed it

**A. Live from the hosted instance (recommended).** One authenticated fetch covers
every client, with no export step. Set two environment variables and the folder
argument becomes optional:

| Variable | Meaning |
| --- | --- |
| `RANKLENS_URL` | Site root, e.g. `https://your-site.hostingersite.com` |
| `RANKLENS_PASSWORD` | The same password you sign in to the site with |
| `RANKLENS_CACHE_MS` | Optional. How long the copy is trusted when the site cannot say whether anything changed (`/meta` down or rate-limited). Default 300000 (5 min). |

It signs in at `POST /auth/login`, reads `GET /__vault/snapshot`, and splits that
whole-database payload into per-project shape — so every tool below works
identically whichever source is used.

The copy is never served stale. Every read asks `GET /__vault/meta?tables=1`
(~0.1 s) for the vault's version and per-table fingerprints: the same version
reuses the copy; a moved one fetches only the tables that changed
(`/__vault/tables`), and the whole snapshot only when that cannot be done
safely. So a fix saved in the app, or a write tool's change, shows on Claude's
very next read. Reads within 3 s of a check share it. `refresh_data` drops the
copy outright.

Parallel tool calls share one fetch, the session cookie is reused until the site
answers 401, and a 429 from the host is waited out once (for its `Retry-After`,
at most 60 s) before the call fails.

> **Do not put `RANKLENS_PASSWORD` in a project-level `.mcp.json`.** That file is
> tracked by git, so the password would be committed. Use a **user-scoped** MCP
> config (`claude mcp add -s user …`) or export the variables in your shell.
> `.mcp.json` is gitignored here as a second line of defence, not as permission.

Register it user-scoped:

```bash
claude mcp add -s user ranklens \
  -e RANKLENS_URL=https://your-site.hostingersite.com \
  -e RANKLENS_PASSWORD='your-password' \
  -- node /ABSOLUTE/PATH/RankLens/mcp/server.mjs
```

Note the snapshot is the whole database — hundreds of thousands of rows. It is
fetched once per cache window and reduced before anything reaches the model;
tools aggregate rather than dump, and that pattern must be kept.

`rankFact` (the SERP Tracker's per-day positions) is deliberately **not** in the
vault, so it is not available through this source. Everything else is.

**B. From exported files (offline).** Point the server at a folder of
"Export for MCP" JSON files, one per project. Works with no credentials and no
network, at the cost of a manual export per project whenever data changes.

## Why the export step?



RankLens stores everything in the browser's IndexedDB, which a separate process can't read. So the bridge is: **RankLens → export JSON → this server reads it.**

## Setup

1. **Install** (once):
   ```bash
   cd mcp
   npm install
   ```
2. **Pick a data folder**, e.g. `~/RankLensData`, and **export your project(s)** into it:
   in RankLens → sidebar project menu (▾) → **Export for MCP (JSON)** → save the file into that folder. Re-export anytime to refresh; the server always reads the latest file (no restart needed). One file per project.
3. **Register the server** with your MCP client.

   **Claude Code:**
   ```bash
   claude mcp add ranklens -- node /ABSOLUTE/PATH/RankLens/mcp/server.mjs /ABSOLUTE/PATH/RankLensData
   ```

   **Claude Desktop** — add to `claude_desktop_config.json`:
   ```json
   {
     "mcpServers": {
       "ranklens": {
         "command": "node",
         "args": ["/ABSOLUTE/PATH/RankLens/mcp/server.mjs", "/ABSOLUTE/PATH/RankLensData"]
       }
     }
   }
   ```
   (Restart the client after editing.)

The data folder can also come from the `RANKLENS_DATA_DIR` env var instead of the argument.

## Lifetime Search Console store (hosted)

When the hosted server has it (`GET /api/gsc/status` → `available: true`), the
Search Console tools stop reading snapshots out of the vault and instead ask
the server for **one client and one date range**. The server keeps every day of
every property once, in SQLite under `RANKLENS_STATE_DIR/gsc/`, fetches missing
and still-changing days from Google every six hours, and sums a range from its
days on request. So:

- every GSC tool takes optional `start` / `end` (YYYY-MM-DD), anywhere inside
  the stored history, which grows past Google's 16 months;
- a call moves a few KB, not the 184 MB vault;
- keywords are classified with the app's own `src/lib/engine/enrich.ts`
  (Node 22.18+ loads it directly) using the rules the browser pushes per client.

Backlink, work and campaign tools still read the vault. If the store is not
available, the GSC tools fall back to the latest snapshot as before.

## Tools

| Tool | What it returns |
|---|---|
| `list_projects` | Projects in the folder (snapshots/keywords/pages counts) |
| `list_snapshots` | Snapshots (date ranges, source) for a project |
| `search_keywords` | Typo-tolerant ranked keyword search in the latest snapshot |
| `top_opportunities` | Ranked opportunities; `preset`: quickwins / lowctr / zeroclick / branded / local / all |
| `pages_for_keyword` | Pages a keyword ranks on (needs GSC API query×page data) |
| `keywords_for_page` | All keywords a page ranks for (needs query×page data) |
| `keywords_by_city` | Local keywords grouped by detected city (or filtered to one) |
| `game_plan` | The project's game-plan items |
| `summary` | KPI totals (clicks/impr/CTR/avg position) for the latest snapshot |
| `list_backlinks` | Reconciled backlinks (GSC × Ahrefs × Semrush); filter by `bucket` / `tool` / `rel` |
| `backlink_gaps` | Force-index candidates: `crawler-not-indexed` + dofollow `crawler-unverified` links |
| `refdomain_summary` | Per referring-domain rollup: presence per tool, best DR/AScore, best bucket |
| `anchor_report` | Anchor profile (branded / naked URL / exact / partial / generic / empty / other), top anchors with domains, dofollow share, DR, targets and tools, and each target page's anchor mix — same classifier as Backlinks → Anchors (`src/lib/backlinks/anchors.ts`) |
| `gsc_history` | Day-by-day clicks/impressions/CTR/position for the site, one keyword, or one page, over any stored range, plus the annotations inside it (lifetime store only) |
| `top_pages` | Pages by clicks or impressions for a range, exclusions applied (lifetime store only) |

Since 2026-09-25 the backlink tools hide spam-quarantined domains by default
(`excludeQuarantined`, the app's rule), page with `cursor` instead of big
limits, and mark rows whose source or target page is unknown. `keywords_by_city`
checks each city against the client's service area and RankLens's resolved
places, listing the rest as `unverified`. 47 more tools (work, issues,
playbooks, annotations, rank tracker, marketplace and link plan, site data,
fleet overview) are listed in [`docs/MCP-TOOLS.md`](../docs/MCP-TOOLS.md).

Most tools take an optional `project` (name or substring). If the folder has only one project, it's used automatically.

Notes: results use the **latest** snapshot of each project, honor the project's **URL exclusions** (spam pages and keywords that only rank via them are hidden), and reuse RankLens's opportunity scoring. `pages_for_keyword` / `keywords_for_page` only return data when you've synced with the GSC API (query×page coverage).

### Backlinks

The v2 export carries only the **raw** backlink layer (imports + rows + verification results + link actions); the derived link/domain entities are omitted because they recompute from the raw rows. The backlink tools therefore **recompute** the reconciliation in-process (`reconcileBacklinks` in `engine.mjs`) — a faithful, dependency-free port of the app's `reconcile.ts` + `classify.ts`. It runs entirely off the canonical keys the browser already stamped on each row (`sourceUrlKey` / `sourceDomainKey` / `linkKey` / …), so no PSL/canonicalization code is needed; buckets, tiers, presence and the domain rollup match the app exactly (only cosmetic display-hosts and entity ids are absent). If a project has no backlink imports, these tools report `hasBacklinkData: false` and empty results.

Two SEO invariants are preserved: **rel never changes a bucket**, and **"not indexed" only comes from a verified page-index check** — absence from a GSC export is "not in the GSC export", not proof Google ignores the link (each response carries this `note`).
