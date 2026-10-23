// ---------------------------------------------------------------------------
// Backlink reconciliation — shared type contract.
//
// This module is the SINGLE SOURCE OF TRUTH for the Backlinks module. Every
// other backlink file (canonical, classify, detect, decode, worker, importer,
// hooks, columns, views) imports its shapes from here. Do not redefine these
// types elsewhere. db.ts imports the record interfaces for its EntityTable
// declarations + the version(3) schema block.
//
// See docs/Backlinks-Reconciliation-Plan.md §4 for the design rationale.
// ---------------------------------------------------------------------------

/** Bump when canonicalUrlKey / domainKeys rules change (forces lazy re-normalize). */
export const CANONICAL_VERSION = 1;

/** GSC export row cap by report family (used to flag `truncated`). */
export const GSC_TABLE_CAP = 1000; // Top linking sites / Top target pages / Top linking text
export const GSC_LINKS_CAP = 100000; // Latest links / More sample links

// --- Unions -----------------------------------------------------------------

export type BacklinkTool = "gsc" | "ahrefs" | "semrush" | "mangools" | "dataforseo" | "manual";

export type BacklinkReportType =
  | "gsc_top_linking_sites" // domain-level + link/target counts (cap 1k)
  | "gsc_top_target_pages" // your target URLs + incoming counts (cap 1k)
  | "gsc_top_linking_text" // anchors only (cap 1k; stored, low value)
  | "gsc_latest_links" // linking-page URLs + first discovered (cap 100k)
  | "gsc_sample_links" // linking-page URLs only (cap 100k)
  | "ahrefs_backlinks" // full source→target rows
  | "ahrefs_refdomains" // domain rollup + DR/counts
  | "semrush_backlinks"
  | "semrush_refdomains"
  | "mangools_backlinks" // Mangools LinkMiner link-level export (Majestic CF/TF)
  | "dataforseo_backlinks" // DataForSEO Backlinks API: source→target rows (API pull, no CSV)
  | "dataforseo_refdomains" // DataForSEO Backlinks API: referring domains + link counts
  /**
   * Links typed or pasted in by the operator.
   *
   * A real report type rather than a side table, because linkEntity is DERIVED:
   * reconcile rebuilds it from raw import rows, so anything written straight onto
   * it disappears on the next import. Entering the pipeline here is what makes a
   * hand-added link behave like any other — verdicts, sources, spam, the work
   * plan and the index checker all work on it without knowing where it came from.
   */
  | "manual_links";

export type LinkGranularity = "link" | "sourcePage" | "domain" | "targetPage";

/** How strongly GSC acknowledges a link/domain. */
export type GscPresence = "url" | "domain" | "none";

/**
 * Presence/verification axis ONLY. rel (nofollow/ugc/sponsored) and live/lost
 * are ORTHOGONAL badge axes — the bucket must never vary by rel, because
 * nofollow links do appear in GSC's Links report.
 */
export type LinkBucket =
  | "confirmed" // in GSC AND in a crawler tool
  | "gsc-only" // GSC has it, crawlers missed it
  | "crawler-unverified" // crawler-only; index status unknown (default)
  | "crawler-indexed" // crawler-only; linking page VERIFIED indexed → sampling
  | "crawler-not-indexed"; // crawler-only; linking page VERIFIED not indexed → real gap

export type Confidence = "high" | "medium" | "low";
export type LiveStatus = "live" | "lost" | "unknown";

export type VerificationKind = "page-indexed" | "page-fetch";

export type LinkActionKind = "force-index" | "outreach" | "disavow-review" | "ignore" | "citation" | "reclaim";
export type LinkActionStatus = "todo" | "submitted" | "indexed" | "gave-up" | "dismissed";

/** Confidence in the auto-detection of a file's format. */
export type FormatConfidence = "exact" | "fuzzy" | "manual";

// --- Source Library (global; NOT project-scoped) ----------------------------
// A curated, cross-client checklist of referring domains every site should have
// (citations, foundational/social profiles, directories, industry sources).
// Per client, gap = library − that client's imported referring domains.

/**
 * The categories that ship with the app.
 *
 * Kept as a closed union so the built-in label, short-label and colour maps stay
 * exhaustive — adding one here is a compile error until every map covers it,
 * which is what has kept them in step.
 */
export type BuiltinSourceCategory =
  | "citation" // core NAP directories (Yelp, YP, BBB, …)
  | "data-aggregator" // feed the ecosystem (Data Axle, Localeze, Foursquare)
  | "social" // foundational social/profile links
  | "bio" // author/profile bio links on someone else's platform
  | "guest-post" // an article placement we wrote or commissioned
  | "pr" // syndicated press release — a wire pickup, not earned coverage
  | "news" // earned editorial coverage on a real news outlet
  | "directory" // general business directories
  | "review" // review platforms
  | "industry" // niche/vertical directories
  | "maps" // map/local platforms (Apple, Bing)
  | "other";

/**
 * A source's category — a built-in, or any operator-defined string.
 *
 * `string & {}` keeps editor autocomplete on the built-ins while still accepting
 * a custom value. Custom categories are NOT stored in a table of their own: a
 * category exists precisely because some source uses it, so the set is derived
 * from the library (see customCategories()). That means no migration, no second
 * place for the list to drift out of sync, and an emptied category disappearing
 * on its own — which is the right behaviour, since a category with no sources in
 * it is not a category anyone needs to see.
 */
export type SourceCategory = BuiltinSourceCategory | (string & {});

export type SourceAppliesTo = "gmb" | "website" | "both";
/** "must-have" = pre-launch baseline: the site shouldn't go live without these. */
export type SourcePriority = "must-have" | "core" | "recommended" | "optional";
export type SourceOrigin = "seed" | "portfolio" | "manual";

/** One curated source in the global library. */
export interface SourceLibraryEntry {
  id: string; // uid()
  domainKey: string; // primary registrable domain used to match imported data (e.g. "yelp.com")
  aliases?: string[]; // other registrable domains that count as the SAME source (e.g. yp.com ↔ yellowpages.com)
  name: string; // "Yelp"
  /**
   * The PRIMARY category — the one chosen first, and the only one the Domains
   * row shows.
   *
   * A source can be several things at once (a PDF host that also takes profile
   * links), but a table cell can only show one, and a cell whose meaning shifted
   * would be worse than one that is merely incomplete. So this stays stable:
   * changing it means removing the source and re-adding it under the category
   * you want to see.
   */
  category: SourceCategory;
  /** Additional categories. The source is listed under each of these too. */
  alsoCategories?: string[];
  appliesTo: SourceAppliesTo;
  industryTags: string[]; // ["universal"] or ["window-tint", "automotive", …]
  priority: SourcePriority;
  submitUrl?: string; // where to get listed / claim the profile
  homepageUrl?: string;
  /**
   * A REAL live backlink on this source, proving the placement is obtainable.
   *
   * submitUrl says where to apply; this says what success looks like. It is the
   * field that makes the library hand-offable: a VA given a domain name has to
   * guess what to build, while a VA given a working example can copy the shape.
   */
  exampleUrl?: string;
  /** Which client the example was proven on — context for whoever works the list. */
  exampleFrom?: string;
  /**
   * Whether this source belongs in the per-client gap CHECKLIST.
   *
   * Undefined means "decide from the category", which is how PR is excluded by
   * default and how anything already added is handled without a migration. Set
   * explicitly to override for one entry.
   */
  inChecklist?: boolean;
  /**
   * Obtainable without paying. Orthogonal to category, which is why it is its
   * own field: "guest post" says nothing about whether this one costs money, and
   * that is the first thing that decides whether a VA can act on the row alone.
   */
  free?: boolean;
  defaultDr?: number;
  notes?: string;
  origin: SourceOrigin; // how it entered the library
  active: boolean; // shown in the checklist vs archived
  createdAt: number;
  updatedAt: number;
}

/** Seed shape (the curated starter list); loadStarterLibrary() fills the rest. */
export type SourceSeed = Omit<SourceLibraryEntry, "id" | "origin" | "active" | "createdAt" | "updatedAt"> & {
  active?: boolean;
};

/** One row of the per-client gap checklist (library entry × this client's data). */
export interface SourceGapRow {
  entry: SourceLibraryEntry;
  present: boolean;
  matchedDomainKey?: string; // which of entry.domainKey/aliases matched
  matchedUrl?: string; // the client's actual listing URL from imported data (present + link-level only)
  inGsc: boolean;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools: boolean;
  inDataforseo: boolean;
  domainRating?: number;
  queued: boolean; // has an open "citation" action in the queue
}

/** A data-driven suggestion: a domain recurring across the portfolio, not yet in the library. */
export interface PortfolioSuggestion {
  domainKey: string;
  displayHost: string;
  projectCount: number; // # distinct projects it appears in
  bestDomainRating?: number;
  anySpam: boolean;
}

// --- Persisted records (Dexie tables) ---------------------------------------

export interface BacklinkImport {
  id: string; // uid()
  projectId: string;
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  /** yyyy-mm-dd; point-in-time of the export. */
  asOf: string;
  importedAt: number; // epoch ms
  label: string; // "Ahrefs backlinks · 2026-07-01"
  rowCount: number;
  /** SHA-256 of file bytes — duplicate-file detection. */
  contentHash: string;
  /** Parsed export scope ("domain" | "subdomains" | "prefix:/blog/" | "default"). */
  targetScope: string;
  // non-indexed metadata (extend without schema bump):
  fileName?: string;
  truncated?: boolean; // row count hit the report's cap
  columnsDetected?: string[];
  unmappedHeaders?: string[];
  formatConfidence?: FormatConfidence;
  canonicalVersion?: number;
  duplicatesMerged?: number;
  skippedRows?: number;
  notes?: string;
}

export interface BacklinkRow {
  id: string; // uid()
  importId: string; // FK → BacklinkImport
  projectId: string;
  granularity: LinkGranularity;
  // raw values, exactly as exported (display + audit):
  sourceUrlRaw?: string;
  targetUrlRaw?: string;
  // normalized keys (canonical.ts), precomputed at import time:
  sourceUrlKey?: string; // strict canonical
  sourceUrlLenient?: string; // lenient canonical (match tier 3)
  sourceDomainKey?: string; // PSL registrable domain incl. private suffixes (foo.blogspot.com)
  sourceRegDomain?: string; // ICANN-only (blogspot.com) — UI grouping, never matching
  targetUrlKey?: string;
  linkKey?: string; // `${sourceUrlKey} ${targetUrlKey}` iff granularity === "link"
  // attributes (tool-dependent, all optional):
  anchor?: string;
  nofollow?: boolean;
  ugc?: boolean;
  sponsored?: boolean;
  linkType?: string; // "text" | "image" | "redirect" | "frame" | "form" | ...
  firstSeen?: string; // yyyy-mm-dd
  lastSeen?: string;
  lost?: boolean; // vendor-reported; row is KEPT and badged
  lostDate?: string;
  domainRating?: number; // Ahrefs DR
  urlRating?: number; // Ahrefs UR
  pageAscore?: number; // Semrush Page AS
  citationFlow?: number; // Mangools/Majestic Citation Flow (0–100)
  trustFlow?: number; // Mangools/Majestic Trust Flow (0–100)
  externalLinks?: number;
  internalLinks?: number;
  linkCount?: number; // GSC top-linking-sites links count / top-target-pages incoming
  targetCount?: number; // GSC top-linking-sites distinct target pages
  domainTraffic?: number; // Ahrefs "Domain traffic" (backlinks) / "Traffic" (refdomains)
  pageTraffic?: number; // Ahrefs "Page traffic"
  isSpam?: boolean; // Ahrefs "Is spam"
  referringTitle?: string; // Ahrefs "Referring page title"
  platform?: string; // Ahrefs "Platform"
  linksInGroup?: number; // Ahrefs "Links in group"
  extra?: Record<string, string | number>; // unmapped columns preserved verbatim
}

export interface LinkEntity {
  id: string; // DETERMINISTIC: "le_" + fnv1a64hex(projectId + " " + linkIdentity)
  projectId: string;
  linkIdentity: string; // linkKey when target known, else sourceUrlKey
  sourceUrlKey: string;
  targetUrlKey?: string;
  /**
   * The target as a tool exported it (scheme, www and all). targetUrlKey is a
   * matching key with those stripped, so it is not the URL a redirect trace
   * should start from — "https://" + key skips the very http/www hops it exists
   * to find.
   */
  targetDisplayUrl?: string;
  sourceDomainKey: string;
  displayUrl: string; // best raw source URL for display
  // merged attributes (ahrefs > semrush for metrics; rel flags OR-union):
  anchor?: string;
  nofollow: boolean;
  ugc: boolean;
  sponsored: boolean;
  relDisagreement?: boolean; // tools reported different rel → "Mixed" badge
  domainRating?: number;
  urlRating?: number;
  pageAscore?: number;
  citationFlow?: number; // Mangools/Majestic Citation Flow
  trustFlow?: number; // Mangools/Majestic Trust Flow
  domainTraffic?: number;
  pageTraffic?: number;
  /** Read-time only, same contract as DomainEntity.drLive — never persisted. */
  drLive?: number;
  trafficLive?: number;
  isSpam?: boolean;
  referringTitle?: string;
  platform?: string;
  firstSeen?: string;
  lastSeen?: string;
  // presence (current set only):
  gsc: GscPresence;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools: boolean;
  inDataforseo: boolean;
  /** Entered by the operator, not found by a crawler. */
  inManual?: boolean;
  ahrefsLost?: boolean;
  semrushLost?: boolean;
  mangoolsLost?: boolean;
  dataforseoLost?: boolean;
  matchTier?: 1 | 2 | 3 | 4;
  // denormalized latest verification (source of truth: VerificationResult):
  pageIndexed?: boolean; // undefined = never verified
  pageNoindex?: boolean;
  linkLive: LiveStatus;
  verifiedAt?: number;
  /**
   * The operator's own verdict, merged in at READ time from linkVerdict and
   * never persisted here — same rule as drLive/trafficLive on DomainEntity.
   * Present so the filter registry can read it like any other field.
   */
  verdict?: string;
  /** Why this link's site is spam (quarantine.ts), merged at READ time like `verdict`. Never stored. */
  spamReason?: "override" | "verdict" | "ahrefs";
  /** "Looks like spam": the stricter rules (src/lib/spam/engine.ts) on this link's site, suggested only. Read-time, never stored; the link is NOT hidden. */
  suggestedSpam?: "source" | "network" | "seo-spam";
  // classification:
  bucket: LinkBucket;
  confidence: Confidence;
  reasons: string[]; // human-readable rule trail
  computedAt: number;
}

export interface DomainEntity {
  id: string; // "de_" + fnv1a64hex(projectId + " " + domainKey)
  projectId: string;
  domainKey: string; // matching identity (PSL private-aware)
  regDomain: string; // ICANN-only, UI grouping of blog-host families
  displayHost?: string; // Unicode (IDN-decoded) for display
  inGsc: boolean;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools: boolean;
  inDataforseo: boolean;
  /** At least one of this domain's links was entered by hand. */
  inManual?: boolean;
  gscLinkCount?: number;
  ahrefsLinkCount?: number;
  semrushLinkCount?: number;
  mangoolsLinkCount?: number;
  dataforseoLinkCount?: number;
  followedLinkCount: number;
  nofollowLinkCount: number;
  linkCount: number; // best known links from this domain: max(link entities, tool-reported counts)
  bestDomainRating?: number;
  bestAscore?: number;
  bestTrustFlow?: number; // Mangools/Majestic Trust Flow (max across the domain's links)
  domainTraffic?: number;
  /**
   * Set ONLY by the read-time merge in views/backlinks/Domains.tsx, never
   * persisted and never written by reconcile: `checkedAt` of the paid Ahrefs
   * result that filled the sibling field above, so the column can mark the cell
   * as a live check rather than an imported figure. Absent means the value came
   * from an import (or there is no value).
   */
  drLive?: number;
  trafficLive?: number;
  firstSeen?: string;
  lastSeen?: string;
  bucket: LinkBucket; // best (most-confirmed) bucket among the domain's links
  confidence: Confidence;
  computedAt: number;
  /** Operator's own verdict, merged at READ time from linkVerdict. Never stored here. */
  verdict?: string;
  /** Why this site is spam (quarantine.ts), merged at READ time. Never stored. */
  spamReason?: "override" | "verdict" | "ahrefs";
  /** "Looks like spam" (see LinkEntity.suggestedSpam): this site, suggested only. Read-time, never stored. */
  suggestedSpam?: "source" | "network" | "seo-spam";
  /**
   * How many of this domain's links Ahrefs flagged "Is spam", merged at READ
   * time from the LinkEntity rows. Never stored: reconcile owns those rows.
   *
   * A count rather than a boolean — "3 of 8 links flagged" and "1 of 1" are
   * different situations, and a bare yes/no hides which.
   */
  spamLinks?: number;
  /**
   * The actual backlink URL to open for this domain, merged at READ time from
   * the domain's LinkEntity rows. Never stored — reconcile owns these rows.
   * Absent when no link URL is known, in which case callers fall back to the
   * domain root.
   */
  bestLinkUrl?: string;
}

export interface VerificationResult {
  id: string; // uid()
  projectId: string;
  kind: VerificationKind;
  subjectKey: string; // sourceUrlKey — survives recomputes and re-imports
  checkedAt: number; // epoch ms
  method: string; // "serp:dataforseo" | "serp:serper" | "fetch:companion" | "manual"
  // kind === "page-indexed":
  indexed?: boolean;
  // kind === "page-fetch":
  httpStatus?: number;
  noindexMeta?: boolean;
  noindexHeader?: boolean;
  robotsBlocked?: boolean;
  linkFound?: boolean;
  linkRel?: string[];
  anchorFound?: string;
  canonicalUrl?: string;
  error?: string;
}

/**
 * A DR / organic-traffic observation for a referring DOMAIN — deliberately
 * separate from DomainEntity.bestDomainRating/domainTraffic (which come from
 * imported CSVs). Keeping this layer distinct from the reconciled layer means a
 * fresh API check never overwrites — or gets silently overwritten by — import
 * data, and the provenance of any number on screen stays unambiguous.
 *
 * As of v9 this is also the SHARED, GLOBAL cache the Link Marketplace reads
 * before it spends Ahrefs units, keyed on `host`. See lib/metricsCache.ts for
 * the key derivation, the freshness rule, and the two write rules.
 */
export interface DomainMetricsResult {
  id: string; // uid()
  /**
   * PROVENANCE, not identity: which project's Backlinks module initiated the
   * check. Optional since v9 — a Marketplace check has no project at all, and
   * the vendor directory is global. Existing rows all carry it and the
   * `projectId` index is unchanged, so companionSync.ts's per-project push is
   * unaffected (a row with no projectId simply isn't in that index).
   */
  projectId?: string;
  /** PROVENANCE: the PSL registrable domain this rolled up to. NOT what reads match on — see `host`. */
  domainKey: string;
  /**
   * IDENTITY: the exact host, lowercased, `www.` stripped (metricsHost()).
   * Indexed, and the only thing a cache read matches on.
   *
   * Exact host rather than registrable domain because Ahrefs reports subdomains
   * separately and they genuinely differ — money.mymotherlode.com has its own
   * DR, unrelated to mymotherlode.com's — so a check on the parent must not
   * answer for the child. Optional because the 454 rows that predate v9 have no
   * host until backfillMetricsHosts() stamps them; an unstamped row is simply
   * invisible to the cache rather than wrongly matched.
   */
  host?: string;
  /**
   * How this number was obtained. "live" = an Ahrefs call RankLens made and
   * timed; "import" = a CSV/marketplace export of unknown recency.
   *
   * ONLY "live" satisfies the 30-day reuse window. An import row is stored and
   * readable in both modules but can never stand in for a paid check — a stale
   * sheet is not evidence that a domain was verified.
   */
  source?: "live" | "import";
  kind: "dr-free" | "traffic";
  checkedAt: number; // epoch ms
  method: string; // "ahrefs:domain-rating-free" | "ahrefs:site-explorer-metrics" | "import:<file>"
  // kind === "dr-free":
  domainRating?: number;
  // kind === "traffic" (Ahrefs Site Explorer "metrics", 10 units/request):
  orgTraffic?: number;
  orgKeywords?: number;
  paidTraffic?: number;
  unitsUsed?: number;
  error?: string;
}

export interface LinkAction {
  id: string; // uid()
  projectId: string;
  kind: LinkActionKind;
  subjectKind: "link" | "domain";
  subjectKey: string; // link: sourceUrlKey; domain: domainKey
  /**
   * link: the full linking-page URL at queue time. subjectKey is scheme-less and
   * www-stripped, which Google's disavow format cannot use, so once the link
   * leaves the current import set this is the only full URL left to write.
   */
  subjectUrl?: string;
  targetUrlKey?: string;
  /** kind "reclaim" (a link to a page that now answers 404 or 410): the live page to redirect that dead URL to (Backlinks → Broken links). Only ever a suggestion for a person. */
  redirectTo?: string;
  bucketAtQueueTime?: LinkBucket;
  status: LinkActionStatus;
  submittedAt?: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BacklinkMeta {
  id: string; // = projectId
  lastRecompute?: {
    status: "running" | "done" | "error";
    startedAt: number;
    finishedAt?: number;
    error?: string;
    generation: number;
  };
}

// --- Detection contract -----------------------------------------------------
// Shared by detect.ts (produces it) and the parse worker (consumes it).

/** Logical fields a backlink export column can map to. */
export type BacklinkField =
  | "sourceUrl"
  | "targetUrl"
  | "sourceDomain"
  | "anchor"
  | "firstSeen"
  | "lastSeen"
  | "domainRating"
  | "urlRating"
  | "authorityScore"
  | "citationFlow"
  | "trustFlow"
  | "nofollow"
  | "ugc"
  | "sponsored"
  | "linkType"
  | "lostStatus"
  | "httpCode"
  | "linkCount"
  | "targetCount"
  | "externalLinks"
  | "internalLinks"
  | "domainTraffic"
  | "pageTraffic"
  | "isSpam"
  | "referringTitle"
  | "platform"
  | "linksInGroup";

/** field → column index in the header row (-1 / absent when not present). */
export type BacklinkColumnMap = Partial<Record<BacklinkField, number>>;

/** Result of fingerprinting one table's header row. */
export interface BacklinkFormat {
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  granularity: LinkGranularity;
  columns: BacklinkColumnMap;
  formatConfidence: FormatConfidence;
  unmappedHeaders: string[];
}

// --- Worker protocol --------------------------------------------------------
// One worker handles two CPU-heavy jobs. All Dexie I/O stays on the main thread
// (matches the existing parse.worker pattern): the main thread reads rows, posts
// them to the worker, and writes back the results.

import type { InputFile } from "@/lib/worker/messages";

/** A parsed row before it gets id/importId/projectId (importer adds those). */
export type ParsedBacklinkRow = Omit<BacklinkRow, "id" | "importId" | "projectId">;

/** One recognized table from an uploaded file. */
export interface ParsedBacklinkFile {
  fileName: string;
  tool: BacklinkTool | null; // null = unrecognized
  reportType: BacklinkReportType | null;
  granularity: LinkGranularity;
  asOf?: string; // best-guess export date (max lastSeen → today)
  rowCount: number;
  truncated: boolean;
  columnsDetected: string[];
  unmappedHeaders: string[];
  formatConfidence: FormatConfidence;
  duplicatesMerged: number;
  skippedRows: number;
  encoding: string;
  /**
   * Populated ONLY when tool/reportType are null (unrecognized file): the
   * detected header row and up to ~5 data rows, so the UI can offer a manual
   * column-mapping grid. Absent for auto-recognized files.
   */
  headers?: string[];
  sampleRows?: string[][];
  /**
   * Set when the file is recognizably NOT a backlinks export (e.g. a GSC Search
   * performance report). The UI shows guidance and suppresses column-mapping,
   * since no mapping could produce valid backlinks.
   */
  notBacklinks?: "gsc-performance";
  /** Why the file could not be parsed at all (empty/corrupt/no header) — shown in review. */
  parseNote?: string;
  rows: ParsedBacklinkRow[];
}

export interface ParsedBacklinkImport {
  files: ParsedBacklinkFile[];
}

/** Minimal shape the reconcile step needs from a stored import + its rows. */
export interface ReconcileInputImport {
  import: BacklinkImport;
  rows: BacklinkRow[];
}

export interface ReconcileInput {
  projectId: string;
  imports: ReconcileInputImport[]; // CURRENT set only (latest per tool+reportType+scope)
  verifications: VerificationResult[];
  computedAt: number;
}

export interface ReconcileOutput {
  links: LinkEntity[];
  domains: DomainEntity[];
}

/** Per-file result surfaced after a commit (dedupe/replace outcome). */
export interface BacklinkImportFileResult {
  fileName: string;
  tool: BacklinkTool | null;
  reportType: BacklinkReportType | null;
  rowCount: number;
  truncated: boolean;
  duplicate: boolean; // identical file already imported (skipped)
  replaced: boolean; // replaced a prior import of same tool+reportType+scope+asOf
  formatConfidence: FormatConfidence | "unrecognized";
}

/** Summary returned to the UI after importing a batch. */
export interface BacklinkImportSummary {
  files: BacklinkImportFileResult[];
  totalRows: number;
  uniqueLinks: number;
  refDomains: number;
  matchedMultiTool: number;
  skippedRows: number;
  warnings: string[]; // e.g. wrong-project guard, unrecognized files
}

/**
 * A user-supplied column mapping for an otherwise-unrecognized file. Keyed by
 * fileName in the parse request. Lets the worker extract rows exactly as if the
 * format had been auto-detected (ADDITIVE — auto-detect is unaffected).
 */
export interface BacklinkManualMapping {
  tool: BacklinkTool;
  reportType: BacklinkReportType;
  columns: BacklinkColumnMap;
}

export type BacklinkWorkerRequest =
  | { type: "parse"; files: InputFile[]; manualMappings?: Record<string, BacklinkManualMapping> }
  | { type: "reconcile"; input: ReconcileInput };

export type BacklinkWorkerResponse =
  | { type: "progress"; pct: number; message: string }
  | { type: "parsed"; result: ParsedBacklinkImport }
  | { type: "reconciled"; result: ReconcileOutput }
  | { type: "error"; message: string };
