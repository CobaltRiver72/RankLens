# Backlink Reconciliation — full blueprint (GSC × Ahrefs × Semrush)

Status: **PLANNED** — blueprint for a new top-level **Backlinks** module in RankLens.

_Companion to `RankLens-MVP-Plan.md`, `docs/GSC-API-Plan.md`, and `docs/PROJECT-NOTES.md`. Produced 2026-07-07 from a multi-agent design pass (codebase readers → 3 designers → adversarial critic) and reconciled into a single contract._

---

## 1. The problem

Agency reality: GSC's Links report says a client has 122 linking sites; Ahrefs says 530 referring domains; Semrush says something else again. There is no sane way to compare them by hand, and the numbers will **never** match because the tools measure different things:

- **GSC Links report** = a *sampled, truncated* view of links Google has crawled and associated with the property. Absence from a GSC export is **weak evidence** — it does not mean Google ignores the link.
- **Ahrefs / Semrush** = everything *their* crawler found: nofollow, UGC, dead links, links on pages Google would never index. Presence there does not mean Google indexed anything.

So the module's job is not "make the numbers match" — it is to put **every row from every tool** in one table, matched by normalized URL/domain, and classify each link with **evidence-based indicators** so the user can decide what to act on (e.g. force-index requests, outreach, disavow review).

### Product principles (non-negotiable)

1. **Show everything.** Every row from every tool is visible by default. Nofollow/UGC/spam is *badged*, never hidden. Filters are strictly opt-in and user-controlled.
2. **Honest copy.** The words "not indexed" appear **only** on verification-backed states. Unverified absence is always "not in the GSC export". All such copy lives in one constants module (`src/lib/backlinks/copy.ts`) so it cannot drift.
3. **Local-first.** Parsing, matching, classification: 100% in-browser (Dexie + workers). The only network calls are the optional verification layer, via a localhost companion process and the user's own API keys.
4. **The user decides.** Classification suggests; the Action Queue records the user's decisions (force-index, outreach, disavow review, ignore) and tracks their status over time.

---

## 2. Data reality (honest limits — drives all UI copy)

| Source / report | Row cap | Nature | Consequence |
|---|---|---|---|
| GSC — table downloads (Top linking sites / Top target pages / Top linking text) | **1,000 rows per table** | Sampled rollups; Top linking sites is **domain-level only** | Cap badge on ~1,000-row files; absence ≠ not counted |
| GSC — "Export external links" → **Latest links** / **More sample links** | **100,000 rows** | Linking-page URLs (+ first-discovered date); **no target URL** | Still a sample — same copy rule; much better coverage, so onboarding tells the user to export this too |
| Ahrefs Site Explorer exports | plan/credit dependent | Ahrefs' own crawl; full source→target rows | Presence ≠ Google indexed it |
| Semrush Backlink Analytics exports | plan dependent | Semrush's own crawl | Same |

Two corrections locked in (they invalidate "obvious" designs — do not regress):

- **Nofollow links DO appear in GSC's Links report.** Google does not filter link reports by rel. A nofollow link absent from GSC is the same weak sampling evidence as an absent dofollow link. No copy may claim "nofollow — never expected in GSC".
- **The ~1,000-row cap applies only to the table downloads.** Latest links / More sample links cap at 100k. Cap copy must be per report type.

GSC granularity consequence: GSC contributes at **domain level** (Top linking sites) and **linking-page level** (Latest/Sample links). GSC never gives a (source→target) pair — matching against Ahrefs/Semrush happens at domain level and source-URL level only.

Import onboarding hint: *"For the fullest GSC data: Links report → EXPORT EXTERNAL LINKS → Latest links (up to 100k rows), plus the Top linking sites table download."*

---

## 3. Architecture overview

Two storage layers, all compute off the main thread:

```
exports (CSV/TSV/XLSX/ZIP)
   │  backlinks worker: decode → detect → parse → normalize → dedupe
   ▼
RAW LAYER      backlinkImport + backlinkRow          (immutable per import)
   │  match worker pass: join on precomputed keys → classify
   ▼
DERIVED LAYER  linkEntity + domainEntity             (recomputed, deterministic ids)
   │  useLiveQuery hooks
   ▼
Backlinks view (Overview / All Links / Domains / Action Queue)

verificationResult + linkAction                      (keyed by canonical URL keys —
                                                      survive re-imports & recomputes)
optional: companion process (localhost) ── SERP API / page fetches
```

- **Raw layer** mirrors the existing `snapshot`+`queryRow` convention but uses **dedicated tables** — backlink imports are point-in-time (`asOf`), not date-range, and must never appear in the performance snapshot picker (Topbar).
- **Derived layer** is fully materialized by a worker whenever the "current set" of imports changes (decision: materialized from Phase 1, not read-time joins — the Overview/classification UI depends on it and 100k-row joins on the main thread would jank).
- Dexie is v4 in this repo (`dexie ^4.0.9`), so worker-side writes propagate to `useLiveQuery` consumers automatically (requires ≥3.2 — satisfied).

---

## 4. Data model (Dexie `version(3)`)

All tables follow existing conventions: `EntityTable<T, "id">`, `projectId` on every record, manual cascade deletes. **No boolean indexes** (IndexedDB can't index booleans — the existing `queryRow.branded` index silently excludes rows; don't copy that mistake).

### 4.1 Type unions

```ts
export type BacklinkTool = "gsc" | "ahrefs" | "semrush";

export type BacklinkReportType =
  | "gsc_top_linking_sites"   // domain-level + link/target counts (cap 1k)
  | "gsc_top_target_pages"    // your target URLs + incoming counts (cap 1k)
  | "gsc_top_linking_text"    // anchors only (cap 1k; stored, low value)
  | "gsc_latest_links"        // linking-page URLs + first discovered (cap 100k)
  | "gsc_sample_links"        // linking-page URLs only (cap 100k)
  | "ahrefs_backlinks"        // full source→target rows
  | "ahrefs_refdomains"       // domain rollup + DR/counts
  | "semrush_backlinks"
  | "semrush_refdomains";

export type LinkGranularity = "link" | "sourcePage" | "domain" | "targetPage";
export type GscPresence = "url" | "domain" | "none";

// Presence/verification axis ONLY. rel and lost/live are orthogonal badge axes —
// classification must not vary by rel (nofollow links appear in GSC too).
export type LinkBucket =
  | "confirmed"            // in GSC AND in a crawler tool
  | "gsc-only"             // GSC has it, crawlers missed it
  | "crawler-unverified"   // crawler-only; index status unknown (default)
  | "crawler-indexed"      // crawler-only; linking page VERIFIED indexed → sampling
  | "crawler-not-indexed"; // crawler-only; linking page VERIFIED not indexed → real gap

export type Confidence = "high" | "medium" | "low";
export type LiveStatus = "live" | "lost" | "unknown";
```

### 4.2 `backlinkImport` — one record per imported export file

```ts
export interface BacklinkImport {
  id: string;                // uid()
  projectId: string;
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  asOf: string;              // yyyy-mm-dd; default = max lastSeen in file → export date → today; user-editable
  importedAt: number;
  label: string;             // "Ahrefs backlinks · 2026-07-01"
  rowCount: number;
  contentHash: string;       // SHA-256 of file bytes (crypto.subtle, in worker) — duplicate-file detection
  targetScope: string;       // parsed from filename/columns when possible ("domain", "subdomains", "prefix:/blog/", "default")
  // non-indexed metadata (extend without schema bump):
  fileName?: string;
  truncated?: boolean;       // row count hit the report's cap (per-reportType threshold)
  columnsDetected?: string[];
  unmappedHeaders?: string[];
  formatConfidence?: "exact" | "fuzzy" | "manual";
  canonicalVersion?: number; // CANONICAL_VERSION at import time
  duplicatesMerged?: number;
  notes?: string;
}
// index: "id, projectId, importedAt, asOf, [projectId+tool+reportType], [projectId+contentHash]"
```

- **Current set** = latest import per `(tool, reportType, targetScope)` ordered by `Date.parse(asOf)` fallback `importedAt`. Older imports are retained, browsable history.
- **Duplicate guard**: on import, `[projectId+contentHash]` hit → warn "this exact file was imported on {date}" with re-import/cancel.
- **Multi-scope guard**: if current set contains >1 `targetScope` for a tool, show a persistent notice (counts would mix scopes) and let the user pick the active scope.
- **Replace-in-place**: same `projectId+tool+reportType+targetScope+asOf` → delete prior import first (mirrors `writeParsedSnapshot`'s `replaceExisting`).

### 4.3 `backlinkRow` — raw, immutable, one row per export line (after in-file dedupe)

```ts
export interface BacklinkRow {
  id: string;                // uid()
  importId: string;          // FK → backlinkImport
  projectId: string;
  granularity: LinkGranularity;
  // raw values exactly as exported (display + audit):
  sourceUrlRaw?: string;
  targetUrlRaw?: string;
  // normalized keys (§5), precomputed at import time:
  sourceUrlKey?: string;     // strict canonical
  sourceUrlLenient?: string; // lenient canonical (match tier 3)
  sourceDomainKey?: string;  // PSL registrable domain incl. private suffixes (foo.blogspot.com)
  sourceRegDomain?: string;  // ICANN-only (blogspot.com) — UI grouping, never matching
  targetUrlKey?: string;
  linkKey?: string;          // `${sourceUrlKey} ${targetUrlKey}` iff granularity === "link"
  // attributes (tool-dependent, all optional):
  anchor?: string;
  nofollow?: boolean; ugc?: boolean; sponsored?: boolean;
  linkType?: string;         // "text" | "image" | "redirect" | "frame" | "form" | ...
  firstSeen?: string; lastSeen?: string;      // yyyy-mm-dd
  lost?: boolean; lostDate?: string;          // vendor-reported; row is KEPT and badged
  domainRating?: number;     // Ahrefs DR
  urlRating?: number;        // Ahrefs UR
  pageAscore?: number;       // Semrush Page AS
  externalLinks?: number; internalLinks?: number;
  linkCount?: number;        // GSC top-linking-sites links count / top-target-pages incoming
  targetCount?: number;      // GSC top-linking-sites distinct target pages
  extra?: Record<string, string | number>;    // unmapped columns preserved verbatim
}
// index: "id, importId, projectId, sourceDomainKey"
// (no long-URL indexes — reads are bulk by importId; filtering happens in TanStack Table)
```

### 4.4 `linkEntity` — derived, one row per canonical link identity

```ts
export interface LinkEntity {
  id: string;                // DETERMINISTIC: "le_" + fnv1a64hex(projectId + " " + linkIdentity)
  projectId: string;
  linkIdentity: string;      // linkKey when target known, else sourceUrlKey
  sourceUrlKey: string;
  targetUrlKey?: string;     // undefined when only GSC saw the page
  sourceDomainKey: string;
  // merged attributes — per field, value from highest-priority tool (ahrefs > semrush for
  // metrics); rel flags are OR-union; tools-disagree recorded in reasons:
  anchor?: string;
  nofollow: boolean; ugc: boolean; sponsored: boolean;
  relDisagreement?: boolean; // tools reported different rel → "Mixed" badge
  domainRating?: number; urlRating?: number; pageAscore?: number;
  firstSeen?: string; lastSeen?: string;
  // presence (current set only):
  gsc: GscPresence;          // "url" | "domain" | "none"
  inAhrefs: boolean; inSemrush: boolean;
  ahrefsLost?: boolean; semrushLost?: boolean;
  matchTier?: 1 | 2 | 3 | 4;
  // denormalized latest verification (source of truth: verificationResult):
  pageIndexed?: boolean;     // undefined = never verified
  pageNoindex?: boolean;
  linkLive: LiveStatus;
  verifiedAt?: number;
  // classification:
  bucket: LinkBucket;
  confidence: Confidence;
  reasons: string[];         // human-readable rule trail
  computedAt: number;
}
// index: "id, projectId, sourceDomainKey, bucket, [projectId+computedAt]"
// [projectId+computedAt] makes the stale sweep an index range delete, not a table scan.
```

Deterministic ids (tiny local FNV-1a 64-bit hex helper, no dependency): recomputes `bulkPut`-upsert instead of delete-all; row identity survives re-imports; stale entities removed via `where("[projectId+computedAt]").between([pid, 0], [pid, runStart])`.

### 4.5 `domainEntity` — derived rollup per referring domain

```ts
export interface DomainEntity {
  id: string;                // "de_" + fnv1a64hex(projectId + " " + domainKey)
  projectId: string;
  domainKey: string;         // matching identity (PSL private-aware)
  regDomain: string;         // ICANN-only, UI grouping of blog-host families
  displayHost?: string;      // Unicode (IDN-decoded) for display
  inGsc: boolean; inAhrefs: boolean; inSemrush: boolean;
  gscLinkCount?: number; ahrefsLinkCount?: number; semrushLinkCount?: number;
  followedLinkCount: number; nofollowLinkCount: number;
  bestDomainRating?: number; bestAscore?: number;
  firstSeen?: string; lastSeen?: string;
  bucket: LinkBucket;        // best (most-confirmed) bucket among the domain's links
  confidence: Confidence;
  computedAt: number;
}
// index: "id, projectId, domainKey, bucket, [projectId+computedAt]"
```

### 4.6 `verificationResult` — append-only history, keyed by canonical URL

```ts
export type VerificationKind = "page-indexed" | "page-fetch";
export interface VerificationResult {
  id: string;                // uid()
  projectId: string;
  kind: VerificationKind;
  subjectKey: string;        // sourceUrlKey — survives recomputes and re-imports
  checkedAt: number;
  method: string;            // "serp:dataforseo" | "serp:serper" | "fetch:companion" | "manual"
  // kind === "page-indexed":
  indexed?: boolean;
  // kind === "page-fetch":
  httpStatus?: number;
  noindexMeta?: boolean; noindexHeader?: boolean; robotsBlocked?: boolean;
  linkFound?: boolean;       // target link present in HTML
  linkRel?: string[];        // rel attrs actually observed
  anchorFound?: string;
  canonicalUrl?: string;
  error?: string;            // failure → outcome stays "unknown", never "link gone"
}
// index: "id, projectId, checkedAt, [projectId+kind+subjectKey]"
```

Freshness at read time (no stored TTL): indexation results stale after **30 days**, page-fetch after **14 days** — stale renders grey-with-date, never vanishes. Latest `checkedAt` per `(kind, subjectKey)` wins in the recompute overlay.

### 4.7 `linkAction` — user decisions (force-index queue etc.)

```ts
export type LinkActionKind = "force-index" | "outreach" | "disavow-review" | "ignore";
export type LinkActionStatus = "todo" | "submitted" | "indexed" | "gave-up" | "dismissed";
export interface LinkAction {
  id: string;                // uid()
  projectId: string;
  kind: LinkActionKind;
  subjectKind: "link" | "domain";
  subjectKey: string;        // LINKS: sourceUrlKey (stable even when a gsc-only entity is
                             // later absorbed into a full linkKey identity — avoids orphaning).
                             // DOMAINS: domainKey.
  targetUrlKey?: string;     // optional disambiguation when one source page links to N targets
  bucketAtQueueTime?: LinkBucket; // frozen for the "now Confirmed!" delta pill
  status: LinkActionStatus;
  submittedAt?: number;      // auto-stamped on status → submitted; editable
  notes?: string;
  createdAt: number; updatedAt: number;
}
// index: "id, projectId, kind, status, [projectId+subjectKind+subjectKey]"
```

Notes/tags on links and domains reuse the existing `tag` table by widening `TagRecord.kind` with `"backlink"` (value = sourceUrlKey) and `"backlinkDomain"` (value = domainKey) — string index, **no schema bump**.

### 4.8 `backlinkMeta` — recompute status + generation (one row per project)

```ts
export interface BacklinkMeta {
  id: string;                // = projectId
  lastRecompute?: { status: "running" | "done" | "error"; startedAt: number;
                    finishedAt?: number; error?: string; generation: number };
}
// index: "id"
```

Surfaced in the UI (slim bar under the Backlinks header: "Reconciling… / Reconciled 2m ago / Reconcile failed — Retry"). Cross-tab serialization via the Web Locks API: `navigator.locks.request("ranklens:backlinks:recompute:" + projectId, ...)`.

### 4.9 `version(3)` block

```ts
this.version(3).stores({
  backlinkImport:     "id, projectId, importedAt, asOf, [projectId+tool+reportType], [projectId+contentHash]",
  backlinkRow:        "id, importId, projectId, sourceDomainKey",
  linkEntity:         "id, projectId, sourceDomainKey, bucket, [projectId+computedAt]",
  domainEntity:       "id, projectId, domainKey, bucket, [projectId+computedAt]",
  verificationResult: "id, projectId, checkedAt, [projectId+kind+subjectKey]",
  linkAction:         "id, projectId, kind, status, [projectId+subjectKind+subjectKey]",
  backlinkMeta:       "id",
});
```

### 4.10 Cascades, writes, export, storage

- `writeBacklinkImport(parsed, opts)` in `src/lib/backlinks/importer.ts` mirrors `writeParsedSnapshot`: one rw transaction, chunked `bulkAdd` (CHUNK=2000); replace-in-place per §4.2.
- `deleteBacklinkImport(id)`: rows by `importId` → import record → schedule recompute.
- Extend `deleteProjectData` (`src/lib/projects.ts`) with all seven new tables.
- Extend `exportProjectData` (`src/lib/exportData.ts`): bump `ranklens-export` to **version 2**; include `backlinkImports`, `backlinkRows`, `verificationResults`, `linkActions` (+ backlink tags). **Derived tables are NOT exported** — restore recomputes them (defines the v2 round-trip; MCP server ignores unknown collections, backward-safe).
- Call `navigator.storage.persist()` on first backlink import; catch `QuotaExceededError` in the write path → user-facing error with per-table sizes and per-import delete affordances.

---

## 5. Normalization spec — ONE module: `src/lib/backlinks/canonical.ts`

**Do not reuse** `normalizeUrl` from `import/normalize.ts` — it strips whole query strings, which destroys forum/thread URLs (`viewtopic.php?t=123`) that are distinct backlink pages. The companion process ports this exact module (like `mcp/engine.mjs` ports the scoring engine) so browser matching and companion link-matching can never disagree. `CANONICAL_VERSION` constant stamped on imports; a rules change triggers lazy re-normalization of stale imports **and** a re-key migration for `verificationResult`/`linkAction` subject keys.

### 5.1 `canonicalUrlKey(raw): string | null` — strict key

1. Trim; strip surrounding quotes/angle brackets; prepend `https://` if schemeless; reject non-http(s) (→ null: row keeps raw value, gets no URL-tier matching, still displayed).
2. `new URL()` parse; null on failure.
3. **Host**: WHATWG-lowercased, IDNA/punycode ASCII form **is** the key (Unicode form kept separately for display). Strip one trailing dot. Strip leading `www.` only — never other subdomains.
4. **Port**: default ports dropped; non-default kept.
5. **Scheme**: dropped from the key (http/https variants must match across tools). Key = `host[:port]/path[?query]`.
6. **Path**: `u.pathname` (resolves dot-segments); **uppercase percent-encoding triplets explicitly** (`%2f` → `%2F` — WHATWG does *not* normalize case); collapse repeated slashes; strip trailing slash except root; **preserve path case**.
7. **Fragment**: dropped.
8. **Query**: drop tracking params — prefixes `utm_`, `_hs`, `mc_`, `pk_`, `mtm_`; exact `gclid dclid gbraid wbraid fbclid msclkid twclid igshid yclid ref ref_src spm srsltid`. Sort survivors by `key=value`; drop empties. Everything else (`t=123`, `p=456`) is **kept** — often the page identity.
9. `index.html`/`index.php` NOT stripped in the strict key.

### 5.2 `lenientUrlKey(raw)` — tier-3 fallback only

Strict key → drop entire query → lowercase path → strip trailing `/index.(html?|php)`. Never shown as identity; matches through it downgrade confidence.

### 5.3 Registrable domains — `domainKeys(host)` via **tldts**

`tldts` (MIT, TS, zero deps, embedded PSL snapshot, ~40 KB gz; lazy-loaded inside workers like recharts):

- `domainKey = getDomain(host, { allowPrivateDomains: true })` — **matching identity**. Blog-host tenants are separate referring domains (`foo.blogspot.com`), multi-label TLDs correct (`example.co.uk`).
- `regDomain = getDomain(host, { allowPrivateDomains: false })` — ICANN-only, UI grouping only.
- `EXTRA_PRIVATE_SUFFIXES: string[]` app-level list (~10 entries: `ameblo.jp`, `note.com`, `hatenablog.com` variants, …) checked first, for multi-tenant hosts missing from the PSL private section. Appendable per-project later (like `brandTerms`).
- Edge cases: IP hosts → key verbatim; `getDomain` null → full hostname. GSC bare domains → `new URL("http://" + value).hostname` → same pipeline.

### 5.4 Value coercion additions (next to existing coercers in `import/normalize.ts`)

- `coerceBool`: `true/false/yes/no/1/0/x/✓` case-insensitive.
- `coerceDateTime`: `2026-05-14 08:12:33` → `2026-05-14`; GSC locale dates (`M/D/YY`) via existing `coerceDate`.
- `coerceNumberLocale`: locale-aware — `"1 234"`/`"1 234"` (space/NBSP thousands), `"1.234"` vs `"1.234,56"` (if both separators present, last one is decimal; single `,` with ≤2 trailing digits → decimal). Fixture-tested against a non-English GSC export.

---

## 6. Ingestion: formats, detection, decoding

### 6.1 Canonical headers (fixture baseline — lock against one real export per tool before Phase 1 lands)

**GSC** (CSV UTF-8; filenames `<property>-<Table name>-<date>.csv`): Top linking sites = `Site, Linking pages, Target pages` (domain-level); Top target pages = `Target page, Incoming links, Linking sites`; Latest links = `Links, First discovered`; More sample links = `Links`.

**Ahrefs** (CSV; export dialog offers UTF-8 **and UTF-16 "for Excel" = UTF-16LE + BOM + tab-separated** — the notorious quirk): Backlinks ≈ `Referring page title, Referring page URL, Language, Platform, Referring page HTTP code, Domain rating, Domain traffic, …, Target URL, Left context, Anchor, Right context, Type, Nofollow, UGC, Sponsored, Rendered, Raw, Lost status, Drop reason, Discovered status, First seen, Last seen, Links in group`. Older exports: single `Type` column (`dofollow|nofollow|ugc|sponsored|redirect|image|frame|form`, sometimes comma-joined) instead of boolean columns — support both, booleans win. `Lost status` non-empty → badge, never drop. Refdomains ≈ `Domain, Domain rating, Domain traffic, …, Links to target, Dofollow links to target, New links, Lost links, First seen, Last seen`.

**Semrush** (CSV/XLSX UTF-8; headers map 1:1 to API fields): Backlinks ≈ `Page ascore, Source title, Source url, Target url, Anchor, External links, Internal links, Nofollow, Sponsored, UGC, Text/Image/Frame/Form, Sitewide, First seen, Last seen, New/Lost`. Refdomains ≈ `Domain ascore, Root domain, Backlinks, IP, Country, First seen, Last seen`. Booleans arrive as `true/false`, `TRUE/FALSE`, or `1/0` by vintage.

### 6.2 Detection — extend the existing two-stage strategy (`classifyHeader` tokens + `detectTable`)

New `src/lib/backlinks/detect.ts`: **Stage 1** token dictionary `BACKLINK_HEADER_TOKENS` via existing `normHeader()` (sourceUrl: `referring page url | source url | links | url from`; targetUrl: `target url | target page | url to`; sourceDomain: `site | domain | root domain | referring domain`; anchor / firstSeen / lastSeen / domainRating / authorityScore / nofollow / ugc / sponsored / linkType / lostStatus / sitewide / httpCode / GSC count columns / context…). **Stage 2** scored fingerprints per format id (required kinds + distinctive markers + filename-regex fallback à la `dimensionFromName`) covering all nine `BacklinkReportType`s. **Stage 3** drift strategy: unmapped columns preserved in `extra` per row; `unmappedHeaders` + `formatConfidence` on the import (amber badge when < exact); unrecognized-but-URL-shaped files fall to the manual column-mapping dialog (Phase 2); fingerprints live in one data structure so Moz/Majestic later = a table entry.

### 6.3 Decoding & parsing mechanics (in the worker — pipeline needs no structural change)

`decodeSmart(buf)` in `src/lib/backlinks/decode.ts`: BOM sniff (UTF-16LE/BE, UTF-8-BOM) → BOM-less UTF-16 heuristic (>30% NUL bytes in first 2KB) → UTF-8 fallback. `Papa.parse` with `delimiter: ""` (auto-sniff — handles Ahrefs tab-separated UTF-16 and European semicolon CSVs). ZIP/XLSX reuse `extractTables()`/`readXlsx()` unchanged.

### 6.4 Import-time guards

- **In-file dedupe** by `linkKey` (or `sourceUrlKey`): merge keeping max `lastSeen`, min `firstSeen`, OR rel flags, prefer non-lost; `duplicatesMerged` count on the import.
- **Duplicate file**: contentHash match → warn (§4.2).
- **Wrong-project guard**: if the project has a known domain (gscProperty or majority of prior data) and <50% of the file's `targetUrlKey` hosts match it → amber confirm before write ("These links point at acme-other.com — import into this project anyway?"). Catches Client A's export dropped into Client B.
- **Cap detection**: row count ≥ per-reportType threshold (1,000 for table downloads / 100,000 for link exports) → `truncated: true` + badge.
- **Invalid URLs**: rows whose URL fails to parse are counted and surfaced ("312 rows skipped (invalid URLs) — download skipped rows" via `downloadCsv`), never silently dropped.

---

## 7. Matching engine (worker)

### 7.1 Identities

- **Link identity** = `linkKey` (source + target) for crawler rows. GSC latest/sample-links rows (source only) are **absorbed** into existing entities for that source page: if the page links to N known targets, all N get `gsc: "url"` (Google crawled the page; which link it counted is unknowable — recorded in `reasons`). No crawler row → the GSC row becomes its own entity (`targetUrlKey: undefined`, gsc-only candidate). Because `linkAction.subjectKey` is `sourceUrlKey`, later absorption orphans nothing.
- **Domain identity** = `domainKey`. GSC `gsc_top_target_pages` feeds a per-target summary + `truncated` flag only.

### 7.2 Match tiers (strongest wins, recorded)

1. exact `linkKey` (Ahrefs ↔ Semrush)
2. exact `sourceUrlKey` (GSC latest-links ↔ crawler rows) → `gsc: "url"`
3. lenient `sourceUrlLenient` → confidence downgraded
4. domain only (`sourceDomainKey`) — the only tier GSC top-linking-sites reaches → `gsc: "domain"`

### 7.3 Recompute — full pass per project, in `src/lib/worker/backlinks.worker.ts`

One worker, three message types (`parse` / `match` / `diff`), protocol mirroring `parse.worker.ts`. Dexie opens its own connection inside the worker. Triggers: import write, import delete, verification batch done, `asOf` edit. Debounced 250ms; serialized per project via Web Locks; status + errors land in `backlinkMeta` (UI shows Retry — never silently stale).

Pipeline: load current-set rows → pass 1 build entities from crawler link rows (merge attrs, rel-OR, tool-priority metrics, `relDisagreement`) → pass 2 GSC source-URL rows (tier 2/3, absorb or create) → pass 3 domain presence (tier 4) → pass 4 verification overlay (latest per subject, freshness-aware) → pass 5 classify + domain rollup → transactional `bulkPut` (chunked 2000) + stale sweep on `[projectId+computedAt]`.

**Perf budget** (worker-side, main thread untouched): 50k rows ≈ read 0.3–0.8s + join/classify 0.2s + write 0.5–1s, ~25MB transient. 200k rows ≈ 2–4s read, 2–4s write, ~100MB transient — acceptable but flagged; upgrade path is per-`sourceDomainKey` partitioned recompute (deterministic ids already permit it). Raw+derived at 100k-row exports ≈ 400k records/project — hence `storage.persist()` + quota handling (§4.10).

### 7.4 Import diffing (on demand, not persisted)

`{type:"diff", importIdA, importIdB}` → set difference on `linkKey`/`domainKey` → `{newDomains, lostDomains, newLinks, lostLinks}`; default compare = current vs chronologically previous of same tool+reportType (`resolveCompareId` pattern). Copy caveat: for GSC report types a disappeared row is **"dropped out of export"** (sampling churn), never "lost link"; for Ahrefs/Semrush prefer the vendor's `lost` flag over export-diff.

---

## 8. Classification rules — `src/lib/backlinks/classify.ts` (pure, unit-tested)

`classify(e) → { bucket, confidence, reasons }`, first match wins. **rel does not change the bucket** (correction §2). `linkLive`, rel, and lost are orthogonal badge axes; nothing is filtered by default.

| # | Condition | bucket | confidence |
|---|---|---|---|
| 1 | `gsc !== "none"` AND (`inAhrefs` OR `inSemrush`) | `confirmed` | high if `gsc==="url"`, medium if domain-level only |
| 2 | `gsc !== "none"` AND no crawler tool | `gsc-only` | high / medium (url vs domain) |
| 3 | crawler-only AND `pageIndexed === true` | `crawler-indexed` | high if verified <30d, else medium |
| 4 | crawler-only AND (`pageIndexed === false` OR `pageNoindex`) | `crawler-not-indexed` | high if both SERP-miss and noindex; medium if one signal |
| 5 | crawler-only, unverified | `crawler-unverified` | low |

Modifiers:
- **Truncation caveat**: when the relevant current GSC import(s) have `truncated: true`, rules 3–5 add reason "GSC export truncated — absence is weak evidence" and confidence is capped (medium/low).
- **Action-worthiness** (drives Action Queue suggestions, not visibility): force-index candidates = `crawler-not-indexed` (dofollow sorted first); `crawler-unverified` queueable by choice.
- **liveStatus**: `lost` when a fetch confirms absence OR **all** tools that report the link flag it lost (vendor-only → reason "vendor-reported"); the Lost *preset chip* filters on ANY tool's flag (broader, user-facing) — the badge shows which.

**Copy constants** (`src/lib/backlinks/copy.ts` — single source for ~8 surfaces: chips, badges, Venn footnote, cap badges, CSV export values, client report):
- `confirmed` (url): "Found in the GSC export and in {tools}. Google has crawled this page's link."
- `confirmed` (domain): "GSC acknowledged this *site*; the specific page match is inferred."
- `gsc-only`: "In the GSC export but not in Ahrefs/Semrush — their crawlers missed it."
- `crawler-indexed`: "The linking page is indexed in Google (verified {date}), so Google can see this link. GSC's export is a sample — absence there is normal." *(no "counted" claims — an indexed page's link can still be ignored)*
- `crawler-not-indexed`: "The linking page was not found in Google (checked {date}) — this link is likely invisible to Google. Candidate for the Action Queue."
- `crawler-unverified`: "Not in the GSC **export** — index status unknown. GSC samples its link reports; absence is not proof. Run verification to find out."
- Nofollow badge: "rel=nofollow — treated by Google as a hint. Nofollow links can and do appear in GSC's Links report."
- Cap copy per report type: table downloads "capped at 1,000 rows"; latest/sample links "capped at 100,000 rows"; both "a sample of what Google knows".

---

## 9. UI / UX

### 9.1 Registration (standard 4-edit pattern)

`ViewKey` union + `Sidebar NAV` (between Local and Game Plan, icon `Link2`) + `App.tsx` lazy branch + `CommandBar VIEWS`. New `src/views/Backlinks.tsx` shell with `PageHeader` (actions: **Import backlinks**, **Report**) + Radix tabs (segmented pills): **Overview / All Links / Domains / Action Queue**. Tab + filters persist via `setFilter("backlinks", …)`; deep links via `NavPayload` (Overview KPIs → All Links with preset applied).

### 9.2 Import flow (dialog; reuses Imports building blocks: dropzone, phase machine, worker Progress)

1. **Drop zone** — `.csv .tsv .xlsx .zip`, multiple files; "All parsing happens locally in your browser."
2. **Detection review** — one row per file: `✔ acme-backlinks-ahrefs.csv — Ahrefs · Backlinks — 12,483 rows`; per-reportType cap badges; `asOf` date editable per file (default heuristic §4.2); duplicate-file and wrong-project warnings inline; unrecognized files → **Map columns…**.
3. **Column-mapping fallback** (Phase 2) — 5-row preview grid, Radix Select per column (Linking page URL / Linking domain / Target page / Anchor / Rel / Authority / First seen / Last seen / Ignore), tool picker, minimum mapping = source URL-or-domain + target; mapping saved per header-signature so repeat imports skip it. Files can always be skipped; the rest proceed.
4. **Running** — worker progress ("Parsing… 42%", "Normalizing 23,430 URLs…", "Matching links across tools… 61%"). Cancel terminates the worker; nothing written until worker `done`.
5. **Done** — "Imported 23,430 links from 3 tools · 12,004 unique links · 917 referring domains · 4,821 matched in 2+ tools" → **View reconciliation →**.

The existing Imports view also routes backlink files here on detection and lists backlink imports (with `Backlinks` badge + per-import delete) — rendered from `backlinkImport`, **not** `snapshot`; the Topbar snapshot pickers are untouched.

### 9.3 Overview tab (`ScrollView`)

- **KPI row** (5 `KpiCard`s, each deep-links to a preset): GSC links (+cap badge) · Ahrefs links (+refdomain count) · Semrush links (or muted "Add export") · Confirmed 2+ tools (+% of Ahrefs) · GSC coverage of dofollow.
- **Overlap visual**: hand-rolled inline SVG 3-circle Venn (schematic, clickable regions → presence presets; keyboard-accessible `<g role="button">`; theme tokens). When max/min circle ratio > ~25× the Venn auto-degrades to a 7-cell overlap matrix (a 998-vs-50k Venn misleads). Always-visible footnote: *"GSC's link exports are samples (table downloads cap at 1,000 rows; link exports at 100,000). A link missing from the GSC circle is 'not in the export' — it does NOT mean Google ignores it."*
- **Classification breakdown**: horizontal stacked bar (recharts, lazy) of the five buckets, segments clickable; badge legend.
- **Recent activity strip**: last import per tool + staleness amber >60 days + Import button; recompute status line from `backlinkMeta`.

### 9.4 All Links tab — the master table (`FillView` + `DataTable<LinkEntity>`, virtualized, rowHeight 44)

Subtitle: *"Every row from every tool — nothing hidden. Badges classify; filters are opt-in."* **Zero filters active by default.** GSC domain-level-only rows appear as domain rows with a muted `domain-level` chip.

Default-visible columns: Referring page/domain (pinned, two-line: domain bold + path muted; hover external-link) · **Tools** (fixed-order G·A·S chips — present = filled tint, absent = dashed ghost "checked and absent", tool-never-imported = not rendered) · **Rel** badge (Dofollow green / Nofollow muted / UGC amber / Sponsored amber / Mixed + tools-disagree dot) · **Classification** badge (bucket colors on the existing `pos` band tokens; evidence tooltip from copy.ts) · **Verification** badge (muted `—` until Phase 3) · **DR** (Ahrefs, right-aligned tabular-nums) · **AS** (Semrush — **separate column**, the two 0–100 scales never share a sort) · Target page (path-only, tooltip full) · Anchor (truncated 30ch; "(image/empty)") · **Action** (★ Queue toggle + note icon; always-on column).

Toggleable (`defaultHidden`): First seen per tool ×3 · Last seen/Lost (red `Lost` mini-badge) · UR · GSC link count (domain) · Match tier · Note preview.

Free from `DataTable`: multi-sort, chip text filters (contains/excludes, ≤15 terms), `gte` number filters, fuzzy+regex global search (debounced 150ms; worker-side prefilter above ~50k rows in Phase 4), column visibility, CSV export of current view, "X of Y rows" + amber `filtered` pill + clear. Default sort: bucket severity, then DR desc.

Row click → **link detail drawer** (`useDetail` kind `"backlink"`): per-tool raw values side by side, classification evidence in prose, verification history, note editor, queue controls.

### 9.5 Domains tab + drill-down drawer

`DataTable<DomainEntity>`: domain · Tools chips · per-tool link counts · best DR / best AS · rel mix ("12 dofollow · 3 nofollow") · worst-case classification · queued count. Row click → **Domain drawer** (Sheet, kind `"backlinkDomain"`): header stats; grouped list of every link from that domain with per-tool presence chips side by side, per-link badges, → target, anchor, first-seens; per-tool disagreements shown with amber "tools disagree" dot; actions: Add note · Queue all unconfirmed dofollow · Export.

### 9.6 Action Queue tab (force-index workflow)

Statuses **To do → Submitted → Indexed / Gave up** (inline Select styled as badge: muted/amber/green/gray-strikethrough). Columns: Referring page (copy/open for pasting into Google tools) · Target · bucket frozen at queue time + live bucket (green "now Confirmed!" delta pill when it upgrades) · Status · Submitted date (auto-stamped, editable) · Verification (re-check button, Phase 3) · Note (inline) · Remove. Status summary chips as quick filters (`To do (12) · Submitted (5) · …`), default all. Checkbox bulk bar: set status, export, remove.

**Auto-suggest hook** (built with this tab, Phase 2): every recompute diffs queue records' live bucket vs `bucketAtQueueTime`; when a queued link turns `confirmed`, the row pulses + inline "Detected in GSC import {date} — mark as Indexed?" — never auto-changes status. CSV export includes statuses + dates for agency work logs.

### 9.7 Client report (Report button, all tabs)

1. **CSV data appendix** via `downloadCsv`, respecting current filters/sort/columns; always includes: referring URL/domain, target, anchor, rel, in_gsc/in_ahrefs/in_semrush, first_seen per tool, dr, semrush_as, classification (copy.ts strings — the sampling phrasing reaches the CSV too), verification_status, action_status, note.
2. **Printable summary** — print-styled window (light theme, `@media print`, user prints to PDF; no new deps): client/project header · KPI table · Venn/matrix · classification breakdown + plain-English legend including the sampling caveat verbatim · Top 20 confirmed links (DR desc, "what's working") · Action Queue table with statuses ("what we're doing about it") · footer "Generated locally by RankLens — no data left this device."

### 9.8 Disavow export (Phase 4)

From the `disavow-review` queue: generate `disavow.txt` (`domain:` lines for queued domains, URL lines for queued links, comment header with project + date), with a review checklist step. This is the entire point of that queue kind — without the file it dead-ends.

### 9.9 Empty / partial / loading / error states

- **Empty**: shared `EmptyState` (icon `Link2`), CTA Import + "Load sample backlink data" (three tiny bundled fixture exports via the `?raw` pattern → demo shows every bucket).
- **Partial (one tool)**: tables render; missing-tool KPI cards muted "Add {tool} export"; dismissible notice: "With only Ahrefs imported, everything is 'not in GSC export' — import your GSC Links exports to reconcile."
- **Loading**: worker progress in dialog; tables keep prior data via `useLiveQuery` (no blank flash); recompute status bar from `backlinkMeta`.
- **Errors**: per-file red rows (unparseable / missing required columns → mapping panel / nothing recognized → danger banner); no empty import is ever written; skipped-row counts always surfaced with download; verification failures render "could not verify" — never "link gone".

---

## 10. Verification layer (Phase 3) — local-first architecture

### 10.1 Two independent checks

**(a) Indexation** — "is the linking page indexed in Google?" via SERP API: exact-URL quoted query + `site:` confirming variant. Conservative vocabulary: `indexed (verified {date})` / `not found in Google (checked {date})` — `site:`/exact-URL under-report, so never a hard "not indexed" claim beyond that phrasing.

**Providers** (adapter interface; verified July 2026):

| Provider | ~Cost / 1k checks | Model | Verdict |
|---|---|---|---|
| **DataForSEO** ★ default | $0.60 (Standard queue ~5 min) / $2.00 (Live) | pay-per-call, ~$50 min top-up, credits don't expire | Fits bursty agency use; Standard for overnight batches, Live for small selections |
| Serper.dev | $0.30–$1.00 (credit packs, 6-mo expiry) | prepaid | Supported alternate adapter |
| SerpApi | $75+/mo floor | subscription | Not supported — wrong shape for occasional verification |

Cost math shown in the confirm dialog before any batch: 2,000 Ahrefs-only rows → deduped ~800 unique linking pages → **~$0.48** on Standard.

**(b) Live-link check** — fetch the linking page: HTTP status/redirects, meta robots + `X-Robots-Tag`, robots.txt for Googlebot, canonical, and per target: link present? actual `rel`? anchor. Cross-origin fetches are **impossible from the browser (CORS)** → companion process.

### 10.2 Companion: `companion/` package (sibling of `mcp/`, same conventions — plain Node ≥18 ESM, no build step; `linkedom` the only nontrivial dep)

Run `node companion/server.mjs` (or `npx ranklens-companion` if published). Binds **127.0.0.1 only**. Options rejected: extending `mcp/server.mjs` as-is (stdio, not browser-reachable — but it later imports the same check modules to expose `verify_backlink` tools to Claude), desktop wrapper (repackages the app for one feature), third-party CORS proxy (violates privacy stance).

**Security model** (a localhost HTTP server is attack surface):
- One-time session token printed on startup; every request requires `Authorization: Bearer <token>` (browser keeps it in `sessionStorage`). The token is the primary defense.
- **Validate the `Host` header is `127.0.0.1`/`localhost`** — the canonical DNS-rebinding defense.
- Reject requests with absent or non-allowlisted `Origin` (default allowlist `http://localhost:5173`; extendable via `--origin`). For any non-localhost origin, answer Chrome **Private Network Access** preflights (`Access-Control-Allow-Private-Network`).
- Never log URLs-with-keys; SERP credentials pass through per-request, held only in memory.

**API**: `GET /v1/health` (capabilities) · `POST /v1/jobs` (`kind: "live-check" | "index-check"`, items, provider creds, settings) → `{jobId, estimated: {requests, usd}}` · `GET /v1/jobs/:id` (poll 2s; incremental results → written to Dexie as they arrive) · `DELETE /v1/jobs/:id`. Politeness defaults: concurrency 2, ≥2s per-host delay, 15s timeout, honest UA, robots.txt respected by default (toggle exposed). Link matching uses the **ported canonical.ts** — browser and companion can never disagree. Blocked fetches (Cloudflare etc.) → `error: "blocked"` → UI "could not verify".

### 10.3 Cost controls, caching, keys

- Batch entry points: selected rows, or one-click "Verify the crawler-only dofollow bucket" — never "verify everything".
- Dedupe before spend: by normalized linking page, skipping unexpired results; confirm dialog shows `N rows → M unique pages → K to check (rest cached) → est. $X`.
- Freshness: 30d (indexation) / 14d (fetch); stale = grey badge with date + Re-verify.
- Keys in `localStorage["ranklens:verify"]`, companion token in `sessionStorage`; both **excluded** from `exportProjectData` and MCP; masked inputs, copy: "Stored only in this browser. Never included in exports."
- Graceful absence: Backlinks view polls `/v1/health`; without a companion, Verify buttons render disabled with a setup hint. Phases 1–2 are fully useful without it.

---

## 11. MCP integration (Phase 4)

Read-only tools in `mcp/server.mjs` over the exported v2 data: `list_backlinks` (filters: bucket, tool presence, rel), `backlink_gaps` (crawler-not-indexed + unverified dofollow), `refdomain_summary`. Lets the user ask Claude "which confirmed links did we gain this month?" against local data.

---

## 12. Build phases (each independently shippable)

### Phase 1 — Reconciliation core (~5–7 dev-days)
Schema v3 · `canonical.ts` (+tldts) · `decode/detect` (all 9 fingerprints, UTF-16, delimiter sniff, locale coercers) · backlinks worker (parse+match, materialized derived layer, Web Locks, `backlinkMeta` status) · import guards (dedupe, contentHash, wrong-project, caps, skipped-row surfacing) · Backlinks view registration · **All Links** master table (presence chips, Rel badge, DR/AS columns, CSV export) · **Domains** table · import dialog (auto-detect + skip; no mapping UI yet) · Imports-view integration · sample fixture data · buckets `confirmed`/`gsc-only`/`crawler-unverified` (fall out of matching).
**End state:** drop GSC+Ahrefs+Semrush exports in; see every row from every tool in one sortable, filterable, exportable table. Already replaces the spreadsheet.

### Phase 2 — Triage layer (~4–5 dev-days)
Full classification engine + `copy.ts` constants + badge/tooltip system · **Overview** tab (KPIs, Venn/matrix, breakdown, activity strip) · link + domain detail drawers · **Action Queue** (statuses, bulk, auto-suggest hook) · column-mapping fallback dialog · presets (`BACKLINK_PRESETS`).
**End state:** triage by bucket, drill into domains, run the force-index worklist.

### Phase 3 — Verification (~5–7 dev-days)
`companion/` package (server, checks, README) · provider adapters (DataForSEO default, Serper alternate) · settings UI (keys/token, masked) · batch verify flows (estimate → progress → incremental writes) · `verificationResult` overlay in recompute · buckets upgrade to `crawler-indexed`/`crawler-not-indexed` · live/lost/noindex badges.
**End state:** ~$0.50 splits the crawler-only bucket into "Google has it, relax" vs "genuinely worth a force-index attempt"; links confirmed live before outreach emails.

### Phase 4 — Agency polish (~4–5 dev-days)
Import diffing (new/lost, DeltaClicks-style, GSC "dropped out of export" copy) · refdomain sparkline · client report (CSV appendix + printable summary) · `disavow.txt` export · MCP tools · export v2 restore path (derived recomputed) · perf hardening (worker-side search prefilter >50k rows; partitioned recompute if profiling demands).
**End state:** "we gained 14 referring domains this month, 3 confirmed by Google" — exportable, printable, queryable from Claude.

---

## 13. Testing strategy (existing convention: standalone `npx tsx test/<script>.ts`, exit-code-on-mismatch)

1. **Fixtures** `test/fixtures/backlinks/`: one per format id (~30–50 realistic messy rows: query strings, IDN, uppercase hosts, lost rows, empty anchors) + drift variants (renamed/reordered columns) + **generated** binary fixtures (`test/gen_fixtures.ts` writes UTF-16LE+BOM+tab and BOM-less UTF-16) + one non-English-locale GSC export. Freeze against one real export per tool from the user's accounts first.
2. `backlink_detect_check.ts` — decode + fingerprint per fixture: format id, encoding, mapped kinds, confidence downgrades, per-reportType cap flags.
3. `backlink_normalize_check.ts` — coercer matrices (bool, datetime, locale numbers); canonical cases: co.uk, www, trailing slash, fragments, IDN/punycode, percent-case, tracking params, `viewtopic.php?t=123` preserved; PSL private domains + EXTRA_PRIVATE_SUFFIXES.
4. `backlink_match_check.ts` — hand-built scenario (5 domains, ~20 links, 3 tools): expected tiers, absorption, buckets — plus a **copy assertion scanning every produced label for the forbidden substring "not indexed"** outside verified states.
5. `backlink_worker_check.ts` — fixture ArrayBuffers (incl. jszip-built ZIP) through the worker `run()`; counts + meta badges; duplicate-file + wrong-project guards.
6. `companion_check.ts` — companion vs local fixture site (link plain/nofollow/relative/`<base>`; missing; noindex; 404; redirect; timeout; robots-blocked); auth-token + Origin + Host rejections; SERP adapters against recorded JSON fixtures (no live spend).
7. Sample data wired into `loadSampleData()` so the demo project shows a populated Backlinks view.

---

## 14. Risks

- **Copy drift** — the sampling nuance lives in ~8 surfaces; anything phrased "not indexed" without verification misleads. Mitigation: `copy.ts` single source + test 4's forbidden-substring scan.
- **Vendor format drift** — token fingerprints + `extra` preservation + confidence badges + mapping dialog absorb renames; a radical change needs a fixture refresh.
- **Scale** — 100k-row exports → ~400k records/project; recompute is worker-side and budgeted, but quota (`storage.persist()`, QuotaExceeded handling) and main-thread search (debounce → worker prefilter) must land as specified.
- **Companion attack surface** — bearer token + Host validation + Origin allowlist + loopback bind, implemented exactly as specified, or it becomes a local SSRF proxy.
- **Indexation false negatives** — `site:`/exact-URL under-report; conservative vocabulary is the mitigation; tooltips carry the caveat.
- **tldts PSL snapshot staleness** — new blog hosts unrecognized until a dep bump; `EXTRA_PRIVATE_SUFFIXES` is the pressure valve and needs an owner.
- **FNV-1a id collisions** — negligible at ≤10⁶ keys but nonzero; a collision silently merges two links. Escape hatch: switch PK to the full identity string.
- **Tier-3 lenient false positives** — only fires when strict tiers fail, always downgrades confidence; a wrong `confirmed (medium)` remains possible.

## 15. Open questions (for the user)

1. **Real exports needed**: one export of each report type from your actual GSC / Ahrefs / Semrush accounts (your UI language + locale) to freeze the fixtures before Phase 1.
2. **Verification provider**: DataForSEO recommended (pay-as-you-go, ~$50 min top-up) — OK, or prefer Serper's cheaper-but-expiring credits as default?
3. **Blog-host tenants**: `foo.blogspot.com` counted as its own referring domain (matches how the tools count) — confirm, or want a per-project toggle to collapse tenants?
4. **Action Queue placement**: standalone tab only (as designed), or also surface queued links inside the existing Game Plan view?
5. **Semrush exports**: which exact Semrush reports do you pull (Backlink Analytics → Backlinks / Referring Domains / anything from Backlink Audit)? Affects fingerprint priorities.
6. **Sample data**: bundle ~15KB of fake exports so the empty state can demo every badge — yes/no?
