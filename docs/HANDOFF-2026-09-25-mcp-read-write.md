# Handoff — MCP read + write (Claude runs every client through RankLens)

**Date:** 2026-09-25. **Session/branch:** `claude/ranklens-rate-limiting-1bffa8`.
**Spec:** [`ROADMAP-2026-09-25-seo-suite.md`](ROADMAP-2026-09-25-seo-suite.md) §2 (the user's, in full).
**Tool reference:** [`MCP-TOOLS.md`](MCP-TOOLS.md) — generated, 66 tools (47 new).

Read this before touching the vault routes, `db.ts`, the work/playbook stores,
or `mcp/`. Other sessions: the invariants in §4 are what keeps Claude's writes
and the browser's saves from destroying each other.

## 1. What changed, and why

Claude sessions in the SEO vault use RankLens through `mcp/server.mjs`, which
was read-only. It can now write, but the vault is one JSON file that browsers
save **whole**. A second writer that did the same (download, change a row,
upload everything) would overwrite whatever it held stale. So the write path is
record-level:

| Piece | Where | What |
|---|---|---|
| Record-level vault routes | `server/vaultPatch.mjs`, `server/vaultCore.mjs` | `GET /__vault/tables?names=a,b` returns a few tables' raw bytes (byte-sliced, never parsed; gzipped over 64 KB). `POST /__vault/patch {ops}` upserts rows into a few whitelisted tables and splices them back between the untouched bytes, inside the vault's write lock, after re-checking `X-Vault-Base-Mtime`. |
| Rate limits | `server/index.mjs` | own buckets: `vtables` 120/min, `vpatch` 60/min (not the snapshot's 10). |
| MCP write client | `mcp/vaultWrite.mjs` | read → compute → patch; 412 → recompute from a fresh read, max 3 retries, then fail loudly. Table reads cached by vault mtime (a `/meta` check says when the cache is still exact). |
| Shared pure models | `src/lib/work/model.ts`, `src/lib/issues/model.ts`, `src/lib/linkplan/model.ts`, `src/lib/projectDomain.ts`, `src/lib/provenance.ts` | Loaded by the app **and** by the MCP (Node type stripping; only `import type` or `./x.ts` imports with no runtime deps). `store.ts` / `playbook.ts` now call `buildWorkItem`, `patchWorkItem`, `playbookCandidates`, `withStepAdded`… so the doneOn rule and deterministic playbook ids have one definition. |
| Schema v24 | `src/lib/db.ts` | new stores `issue`, `linkPlanItem`, `linkBudget`; optional columns (no bump): `Project.domain`, provenance fields on WorkItem/Issue/GamePlanItem/Annotation/TrackedKeyword/Playbook, `TrackedKeyword.location/device/priority/tags`, `Annotation.url`. Cascade delete (`projects.ts`) and export (v9) include the new tables. |
| Issues UI | `src/views/Issues.tsx`, `src/lib/issues/store.ts` | per-client register (sidebar **Issues**) and **Issues · all clients**. Status changes only; never deletes. |
| GSC store additions | `server/gscStore.mjs`, `server/gscApi.mjs` | `rankingUrls` → `/api/gsc/query-urls` (which URL ranked each day, from `d_qp`); `fleetSummary` → `/api/gsc/fleet` (every property's totals in one query). |
| City parser fix | `src/lib/engine/enrich.ts` | the `"<city>, <state>"` branch now applies the same checks as the comma-less one (ambiguous state codes need a known city; service/question words are never a city). "is tint legal, in georgia" was the city "legal" in Indiana. |
| MCP engine | `mcp/engine.mjs` | carries Ahrefs' `isSpam` (OR across tools), which the quarantine needs. |
| Quarantine + anchors | `mcp/anchors.mjs` | the app's quarantine rule (override → toxic verdict → Ahrefs spam), per domain, and the app's anchor classifier, shared by `anchor_report`, `anchor_plan_check`, `list_backlinks`, `quarantine`. |
| Tools | `mcp/tools/*.mjs`, `mcp/toolkit.mjs` | work, issues, annotations, rank, marketplace/link plan, site data/fleet. `server.mjs` now exports `server` and only opens stdio when run as a program. |

## 2. How to verify

```bash
cd mcp && npm install && cd ..
npm install --no-save fake-indexeddb
npx tsc -b --noEmit && npm run build
node test/vault_patch_check.mjs        # splice, tombstones, validation, routes, precondition, counts
node test/mcp_write_check.mjs          # the §2.10 acceptance run: real server, real MCP client
TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/vault_fixes_check.ts   # includes scenario "mcp"
```

All suites pass except the four that were already failing (`metrics_cache_check`,
`metrics_fixes_check`, `metrics_migration_check`, `real_check`; see the audit doc).

`test/mcp_write_check.mjs` proves, on two throwaway clients: project resolution
by name / any domain spelling / id and refusal of unknown ones; a work item
dry-run → create → idempotent re-create → update → complete (doneOn) → reopen
(doneOn cleared) → soft-drop, and disavow refused; an issue created,
deduped, verified and linked to its work item, with the fleet rollup; a
playbook applied to one month for two clients, re-applied with nothing created,
the grid, retire/revive keeping the step key; an annotation returned by
`gsc_history` on the day of the seeded cliff; a tracked keyword with a URL swap
and cannibalization flagged in `rank_history`, and `rank_movers`; a budget, a
planned link (vendor price, linked work item), a verified dofollow placement
and a nofollow one marked lost; and **a browser save landing between Claude's
read and write: 412, recomputed, 200, and the browser's rename and note intact**.

Scenario `mcp` in `vault_fixes_check.ts` runs the app's real `vault.ts` + Dexie:
a browser holds an **unsaved** edit to the row Claude patches. Result: the
browser's edit wins that row, Claude's other row and new issue survive the
browser's save, and the browser pulls them into IndexedDB.

## 3. The conflict status is 412, not 409

The spec says "on 409". The vault has always answered a stale base with
**412 `stale-base`** (browser PUTs included), and the patch route uses the same
code so there is one meaning. 409 is `tables-missing` / `shrink-refused` /
`no-vault`, which are not retryable.

## 4. Invariants (do not break)

1. **The patch route never deletes and never seeds a vault.** Upsert only;
   refuses a row that is tombstoned or whose client is tombstoned; 409 when no
   vault exists yet.
2. **Only whitelisted tables are patchable** (`PATCHABLE_TABLES` in
   `vaultPatch.mjs`): project, workItem, playbook, gamePlanItem, annotation,
   trackedKeyword, linkVendor, issue, linkPlanItem, linkBudget. GSC rows,
   backlink imports and paid Ahrefs results are written only by the app.
3. **A new table must be in `db.ts` before anything writes it.** A browser
   that pulls a table it does not know marks itself outdated and stops saving
   (by design). Deploy the schema first; the patch can only follow.
4. **A browser's unsaved edit beats a patch on the same row.** That is the
   merge rule in `vault.ts` for every writer; do not "fix" it for Claude.
5. **linkVendor paid fields**: `update_vendor_status` changes status/notes only.
   The browser's merge still folds in newer paid lookups by timestamp.
6. **No disavow through the MCP**: the kind is not in the tool enums,
   `apply_playbook` refuses a playbook with such a step, and `scrubDisavow`
   runs over every tool's output (`toolkit.mjs`). The in-app generator stays.
7. **Work item rules live in `work/model.ts`** — change them there, and both
   the app and the MCP follow.

## 5. Costs and known gaps

- Each Claude write moves the vault version, so each open tab re-pulls the
  whole snapshot once (and the snapshot bucket is 10/min per IP). Bulk tools
  exist for that reason; a per-table sync would remove the cost (audit open
  item 4).
- `rank_history` has no Ahrefs source (not stored per day) and does not read
  the browser's `rankFact` (never uploaded); Search Console from the lifetime
  store is the per-day source, SERP checks the located one.
- Vendors have no dofollow or language field, so `list_vendors` cannot filter
  on them (it says so).
- The link plan has no screen yet: it is visible through the MCP
  (`link_plan`), and its work items appear in the Work Plan.
- `backfill_project_domains` has not been run against the live vault; run it
  with `dryRun: true` first.
- The MCP runs from the main checkout; after this lands, fast-forward
  `~/Claude/RankLens` and **run `npm install` in `mcp/`** before starting a new session.
