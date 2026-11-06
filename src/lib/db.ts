import type { RankSchedule } from "./rank/schedule";
import type { MapsSchedule } from "./rank/mapsSchedule";
import type { FinderSchedule } from "./rank/finderSchedule";
import type { ReportShots } from "./shots/shots";
import type { AiAliases, AiPrompt, AiTracking } from "./ai/types";
import type { CompetitorPullSchedule } from "./market/pullSchedule";
import Dexie, { type EntityTable } from "dexie";
import type {
  BacklinkImport,
  BacklinkRow,
  LinkEntity,
  DomainEntity,
  VerificationResult,
  DomainMetricsResult,
  LinkAction,
  BacklinkMeta,
  SourceLibraryEntry,
} from "@/lib/backlinks/types";
import type { LinkVendor, MarketplaceImportRun } from "@/lib/marketplace/types";
import type { SerpCheck } from "@/lib/serp/types";
import type { RankFact, TrackedKeyword } from "@/lib/rank/types";
import type { WorkItem } from "@/lib/work/types";
import type { DecisionRow } from "@/lib/linkmap/decisions";
import type { Playbook } from "@/lib/work/playbook";
import type { LinkVerdict } from "@/lib/backlinks/verdict";
import type { DomainFlag } from "@/lib/backlinks/quarantine";
import type { SpamReview } from "@/lib/backlinks/spamReview";
import type { DomainPrimary } from "@/lib/backlinks/primaryLink";
import type { RedirectResult } from "@/lib/backlinks/redirects";
import type { ProfileEntry } from "@/lib/client/profiles";
import type { ServicePage } from "@/lib/client/services";
import type { SitePage } from "@/lib/schema/sitePages";
import type { PlaceRef } from "@/lib/schema/places";
import type { Brand } from "@/lib/schema/brands";
import type { IntakeAnswer } from "@/lib/client/intake";
import type { BusinessFacts, OwnerIdentity } from "@/lib/client/types";
import type { CheckLocationSetting, HomePoint } from "./serp/point";
import type { GbpTracking } from "./gbp/types";
import type { Onboarding } from "./onboarding/state";
import type { MapGridSetting } from "./grid/schedule";
import type { KeywordLocationSetting } from "./rank/keywordLocation";
import type { AreaConfig } from "./area/area";
import type { VolumesConfig } from "./volumes/volumes";
import type { Issue } from "@/lib/issues/model";
import type { LinkBudget, LinkPlanItem } from "@/lib/linkplan/model";
import type { AuthorProfile, GoogleUpdate, PlacementKit, PlacementVersion, PrRelease, Syndication } from "@/lib/placement/types";
import type { Provenance } from "@/lib/provenance";
import type { PinnedLink } from "@/lib/client/pinnedLinks";
import type { ReportAgency, ReportBrandChoice } from "@/lib/report/brand/brands";

// Re-export the backlink record types so consumers can import them from either
// module. Their definitions + rationale live in src/lib/backlinks/types.ts.
export type {
  BacklinkImport,
  BacklinkRow,
  LinkEntity,
  DomainEntity,
  VerificationResult,
  DomainMetricsResult,
  LinkAction,
  BacklinkMeta,
  SourceLibraryEntry,
} from "@/lib/backlinks/types";
export type { LinkVendor, VendorContact, VendorStatus, MarketplaceImportRun } from "@/lib/marketplace/types";
export type { SerpCheck, SerpResultItem, SerpDevice, SerpLocationScope } from "@/lib/serp/types";
export type { RankFact, TrackedKeyword } from "@/lib/rank/types";
export type { WorkItem, WorkArea, WorkStatus, WorkPriority, WorkSubjectKind } from "@/lib/work/types";
export type { Issue } from "@/lib/issues/model";
export type { LinkBudget, LinkPlanItem } from "@/lib/linkplan/model";
export type { AuthorProfile, FileRef, GoogleUpdate, PlacementKit, PlacementVersion, PrRelease, Syndication } from "@/lib/placement/types";

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

export type SourceType = "zip" | "csv" | "xlsx" | "sample" | "api";
export type GamePlanKind = "keyword" | "page";
export type GamePlanStatus = "todo" | "doing" | "done";
export type GamePlanPriority = "low" | "medium" | "high";
export type Intent = "informational" | "commercial" | "transactional" | "local" | "navigational" | "unknown";

/** Where a Local grid place came from — see Project.localPlaces. */
export type LocalPlaceSource = "address" | "city-page" | "gbp" | "tracked-keyword" | "manual";

export interface LocalPlace {
  name: string; // "Estero"
  region: string; // "FL" (USPS abbreviation); "" if genuinely unknown
  source: LocalPlaceSource;
  addedAt: number;
}

/**
 * A client's Google Analytics (GA4) property, written only by the owner's connect (Imports) or by Claude after their yes
 * (connect_ga4_property). `leadEvents: null` means "the property's own key events". See docs/GA4-PLAN.md §5.1.
 */
export interface Ga4Link {
  propertyId: string;
  name?: string;
  timeZone?: string;
  currency?: string;
  /** The client's own hostnames in the property ("precisiontintga.com"); anything else is reported as a foreign host. */
  hosts?: string[];
  leadEvents?: string[] | null;
  connectedAt?: number;
  connectedBy?: "operator" | "claude-after-yes";
}

/** A note on one competitor: whether it is being watched or was stopped, why, who decided and when. */
export interface CompetitorNote {
  status: "watching" | "stopped";
  note: string;
  by: "you" | "claude";
  at: number;
}

export interface Project {
  id: string;
  name: string;
  client?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
  /** Selected GSC property (siteUrl) for the API source. */
  gscProperty?: string;
  /** Connected Google Analytics (GA4) property (see Ga4Link). Absent until the owner connects it. */
  ga4?: Ga4Link;
  /**
   * The client's website as a bare host ("acme.com": no scheme, no www, no
   * path). What the MCP resolves a project by, alongside name and id. Optional:
   * where it is missing it is derived from the GSC property or the business
   * website (see lib/projectDomain.ts).
   */
  domain?: string;
  /** Stable slug for the companion's data-access API (client=... in every route). Assigned once, never regenerated on rename — see apiClientId.ts. */
  apiClientId?: string;
  // Editable enrichment rules (override auto-derived defaults).
  brandTerms?: string[];
  identityExclusions?: string[];
  identityNonBrand?: string[];
  serviceTerms?: string[];
  cities?: string[];
  /**
   * The Local grid's own curated place list (round-5 Local rebuild) — richer
   * than `cities` above: source-tagged, and always wins matchPlace()'s
   * disambiguation guardrail outright, no state needed. `cities` is left
   * untouched and keeps feeding the legacy geo stamp (parseLocation()); the
   * two are not migrated into each other. See src/lib/local/suggestPlaces.ts
   * for how this gets seeded from the client's address, site pages, and
   * `cities`.
   */
  localPlaces?: LocalPlace[];
  /**
   * Phrases that identify a competitor's own business name in a query (e.g.
   * "oasis naples boat detailing") — matched, tagged, and excluded from
   * demand by the Local grid. Suggested from real SERP-check local-pack
   * results (src/lib/local/competitorSeed.ts) but never auto-applied; the
   * operator always confirms.
   */
  competitorNames?: string[];
  /**
   * Competitor DOMAINS chosen for any of this client's keywords (the union of
   * trackedKeyword.competitors), so a domain chosen once is offered for every
   * keyword. Small; the positions themselves live in the server's market store.
   */
  competitorDomains?: string[];
  /**
   * Why a competitor was kept or stopped being watched, by domain: the owner's or Claude's note, newest decision only
   * (src/lib/rank/competitorNotes.ts). A stopped one stays here so the reason and "Watch again" are kept.
   */
  competitorNotes?: Record<string, CompetitorNote>;
  /** When this client's tracked keywords are checked on Google (lib/rank/schedule.ts). Absent = off: nothing spends until it is switched on. */
  rankSchedule?: RankSchedule;
  /** The day the SEO project started (ms, UTC midnight): the SERP change log counts from here. Absent = from the first check. */
  startedAt?: number;
  /** Pinned links at the top of the Client page (Drive folders of GBP photos, docs…), and the unpinned ones kept (lib/client/pinnedLinks.ts). */
  pinnedLinks?: PinnedLink[];
  /** Whose name this client's reports carry: Shop Positioner (absent) or one of the agencies in `reportAgency` (src/lib/report/brand/brands.ts). */
  reportBrand?: ReportBrandChoice;
  /** The day the SEO work began (yyyy-mm-dd), set in Client → Business. The server writes the client's baseline from it (lib/report/startDate.ts). `startedAt` is the same day in ms. */
  startedOn?: string;
  /** AI visibility tracking (lib/ai): OFF until switched on; nothing is sent to an AI platform before. */
  aiTracking?: AiTracking;
  /** The prompts tracked across AI platforms (about 30): small, so the vault keeps them. */
  aiPrompts?: AiPrompt[];
  /** Extra names that identify the client and its competitors in AI answers. */
  aiAliases?: AiAliases;
  /** "Send to LinkMap": OFF until switched on. `since` is when it was switched on; only records changed from then on are queued (server/lmEnqueue.mjs). */
  linkmapSync?: { on: boolean; since: number };
  /**
   * The shop's pin: where rankings are checked from (lib/serp/point.ts). Found from the client's own Google listing in a
   * Maps check; it counts only once the user has confirmed it (`confirmedAt`). Absent or unconfirmed = checks use the
   * city's location code.
   */
  homePoint?: HomePoint;
  /**
   * Where the client's own-city and "near me" Google (organic) checks are made from (lib/serp/point.ts CheckLocationSetting):
   * the city name (the default when absent), the shop's ZIP, or the shop pin. Maps and the grid always use the pin.
   */
  checkLocation?: CheckLocationSetting;
  /**
   * The local map grid (lib/grid/geometry.ts): its size, spacing and zoom, and the keywords scanned on their own, each with its
   * cadence (lib/grid/schedule.ts: `scheduled`, plus the old `weekly` list read as weekly). Each scan spends; absent or empty =
   * nothing is scanned unless a person starts it.
   */
  mapGrid?: MapGridSetting;
  /**
   * Where the client's keywords are checked by default (lib/rank/keywordLocation.ts): a city (the default, pre-filled from the business
   * address), the state, or the whole country. New keywords are given it; absent = the business address's city.
   */
  keywordLocation?: KeywordLocationSetting;
  /** "Keyword volumes" (lib/volumes/volumes.ts): each tracked keyword's searches a month in its own city, monthly, and what #1 is worth (an estimate). Absent = off: nothing spends until it is switched on. */
  keywordVolumes?: VolumesConfig;
  /** "All shops nearby" (lib/area/area.ts): a monthly search of every business in the client's categories around the shop. Absent = off: nothing spends until it is switched on. */
  areaShops?: AreaConfig;
  /**
   * Onboarding (lib/onboarding/state.ts): the phase the pipeline is at, the gate decisions, and Kalraj's "Unlock anyway" for the tracking-first lock.
   * A column on the client's record, so it syncs and is backed up with it. Only the app writes `override` (the server refuses it from the MCP).
   */
  onboarding?: Onboarding;
  /** The moment tracking first read as ready for this client (ms), stamped by the app and cleared if a tracking item breaks: "Tracking ready since 23 Oct". */
  trackingReadySince?: number;
  /** GBP tracking (lib/gbp/tracking.ts): daily profile snapshots, reviews and posts of the client and its main competitors. Absent = off: nothing spends until it is switched on. */
  gbpTracking?: GbpTracking;
  /** The map pack's top 10 (Google Maps) on the same cadence (lib/rank/mapsSchedule.ts). Absent = off: nothing spends until it is switched on. */
  mapsSchedule?: MapsSchedule;
  /** The Local Finder rank ("More places") on the same cadence (lib/rank/finderSchedule.ts). Absent = off: nothing spends until it is switched on. */
  finderSchedule?: FinderSchedule;
  /** A monthly set of Google results screenshots for the client report, copied to file storage (lib/shots/shots.ts). Absent = off. */
  reportShots?: ReportShots;
  /** Monthly re-pull of the competitors chosen on its keywords (lib/market/pullSchedule.ts). Absent = off. */
  competitorPulls?: CompetitorPullSchedule;
  // Spam/unwanted URL exclusions (non-destructive; hide from all views).
  excludedPages?: string[]; // exact page URLs
  excludedPatterns?: string[]; // substring patterns, e.g. "/commodity/"
  /** Industry tags for the Source Library gap (e.g. ["window-tint"]); universal sources always apply. */
  industry?: string[];
  /**
   * Who this client actually is — name, address, geo, hours, contact.
   *
   * A column, not a table: one row per client already exists here, and a
   * stores() string declares INDEXES not columns, so this needs no version bump
   * and rewrites nothing. It also rides the vault sync, the project export and
   * the MCP bridge for free, since all three hand over the whole project record.
   */
  business?: BusinessFacts;
  /** The person behind it — for the Person entity that the business links to. */
  owner?: OwnerIdentity;
  /**
   * Moved to trash, not deleted: `trashProject()` sets both, `restoreProject()`
   * clears both. Nothing about the project's data changes here — it is only
   * hidden from the active list until `purgeAt`, when the real (server +
   * local) purge runs. See src/lib/projects.ts and projectPurge.ts.
   */
  trashedAt?: number;
  purgeAt?: number;
}

export interface Snapshot {
  id: string;
  projectId: string;
  label: string;
  rangeStart?: string; // ISO date (yyyy-mm-dd)
  rangeEnd?: string;
  importedAt: number;
  sourceType: SourceType;
  /** Which GSC tables this snapshot actually contains. */
  tables: { queries: number; pages: number; dates: number; queryPages: number };
  // Metadata parsed from the export (non-indexed; no schema bump needed).
  searchType?: string;
  filters?: string[];
  queriesCapped?: boolean;
  urlsNormalized?: boolean;
  gscProperty?: string; // for API snapshots: the synced property
  /** File imports: a digest of what was read (table sizes and totals), so the same export imported twice is noticed. */
  importFingerprint?: string;
}

export interface DeviceRow {
  id: string;
  snapshotId: string;
  projectId: string;
  device: string; // MOBILE | DESKTOP | TABLET
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface CountryRow {
  id: string;
  snapshotId: string;
  projectId: string;
  country: string; // ISO-3 code or localized name
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** Enrichment fields are computed at import time and stored alongside the row. */
export interface QueryRow {
  id: string;
  snapshotId: string;
  projectId: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number; // 0..1
  position: number;
  // enrichment
  branded: boolean;
  intent: Intent;
  geo?: string; // detected city / "near me"
  modifier?: string; // best / cost / emergency / ...
}

export interface PageRow {
  id: string;
  snapshotId: string;
  projectId: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface DateRow {
  id: string;
  snapshotId: string;
  projectId: string;
  date: string; // yyyy-mm-dd
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface QueryPageRow {
  id: string;
  snapshotId: string;
  projectId: string;
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GamePlanItem extends Provenance {
  id: string;
  /** Set instead of deleting (a deleted row comes back from another browser's copy). Hidden from the plan. */
  archivedAt?: number;
  projectId: string;
  kind: GamePlanKind;
  value: string; // the query or page url
  targetPage?: string;
  targetPosition?: number;
  priority: GamePlanPriority;
  status: GamePlanStatus;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

/** Per-item tags + notes, keyed by (projectId, kind, value). */
export interface TagRecord {
  id: string;
  projectId: string;
  kind: GamePlanKind;
  value: string;
  tags: string[];
  note?: string;
}

export interface Annotation extends Provenance {
  id: string;
  projectId: string;
  date: string; // yyyy-mm-dd
  label: string;
  /** "launch" | "redirect" | "title" | "meta" | "content" | "schema" | "links" | "internal-links" | "gbp" | "technical" | "other" | "algorithm-update" | "note" | … (lib/timeline/changeKinds.ts) */
  kind: string;
  /** The page it concerns, when it is about one page. */
  url?: string;
  /** A change logged by hand ("Log a change"): the keywords it was meant to move, and the owner's own note. */
  keywords?: string[];
  note?: string;
  /** How it got here: "log-a-change" (the button) or left out (an older annotation). */
  source?: string;
  createdAt?: number;
  updatedAt?: number;
}

/** Persisted UI state so the app reopens where you left off. */
export interface ViewState {
  id: string; // "global"
  lastProjectId?: string;
  lastView?: string;
  activeSnapshotId?: string;
  compareSnapshotId?: string;
  filters?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Dexie database
// ---------------------------------------------------------------------------

export class RankLensDB extends Dexie {
  project!: EntityTable<Project, "id">;
  snapshot!: EntityTable<Snapshot, "id">;
  queryRow!: EntityTable<QueryRow, "id">;
  pageRow!: EntityTable<PageRow, "id">;
  dateRow!: EntityTable<DateRow, "id">;
  queryPageRow!: EntityTable<QueryPageRow, "id">;
  gamePlanItem!: EntityTable<GamePlanItem, "id">;
  tag!: EntityTable<TagRecord, "id">;
  annotation!: EntityTable<Annotation, "id">;
  viewState!: EntityTable<ViewState, "id">;
  deviceRow!: EntityTable<DeviceRow, "id">;
  countryRow!: EntityTable<CountryRow, "id">;
  // Backlink reconciliation (v3)
  backlinkImport!: EntityTable<BacklinkImport, "id">;
  backlinkRow!: EntityTable<BacklinkRow, "id">;
  linkEntity!: EntityTable<LinkEntity, "id">;
  domainEntity!: EntityTable<DomainEntity, "id">;
  verificationResult!: EntityTable<VerificationResult, "id">;
  linkAction!: EntityTable<LinkAction, "id">;
  backlinkMeta!: EntityTable<BacklinkMeta, "id">;
  // Source Library (v4) — GLOBAL, not project-scoped.
  sourceLibrary!: EntityTable<SourceLibraryEntry, "id">;
  // Live Ahrefs domain metrics (v5) — separate from DomainEntity's import-derived fields.
  domainMetricsResult!: EntityTable<DomainMetricsResult, "id">;
  // Link Marketplace (v6) — GLOBAL vendor directory, not project-scoped (see marketplace/types.ts).
  linkVendor!: EntityTable<LinkVendor, "id">;
  // SERP Explorer (v7) — project-scoped keyword SERP history (local + state-level).
  serpCheck!: EntityTable<SerpCheck, "id">;
  // Bulk-import run checkpoints (v8) — per-browser, deliberately NOT vault-synced.
  marketplaceImportRun!: EntityTable<MarketplaceImportRun, "id">;
  // SERP Tracker (v10). rankFact is a large, re-fetchable CACHE and is NOT
  // vault-synced; trackedKeyword is the small hand-made roster and is.
  rankFact!: EntityTable<RankFact, "id">;
  trackedKeyword!: EntityTable<TrackedKeyword, "id">;
  // Work plan (v11) — one model for planned / doing / done work, including the
  // dated `doneOn` + `observed` pair that ties an intervention to an outcome.
  workItem!: EntityTable<WorkItem, "id">;
  // Campaigns (v12) — a step list applied across many clients at once.
  playbook!: EntityTable<Playbook, "id">;
  // Manual link verdicts (v13) — the operator's own call on a link or domain.
  linkVerdict!: EntityTable<LinkVerdict, "id">;
  // Spam overrides (v14) — GLOBAL, keyed by domainKey. Not project-scoped: a
  // wrongly-flagged domain is wrong for every client.
  domainFlag!: EntityTable<DomainFlag, "id">;
  domainPrimary!: EntityTable<DomainPrimary, "id">;
  redirectResult!: EntityTable<RedirectResult, "id">;
  profileEntry!: EntityTable<ProfileEntry, "id">;
  servicePage!: EntityTable<ServicePage, "id">;
  // The client's own pages (v19), from their sitemap — as distinct from pageRow,
  // which holds only the pages GSC saw traffic on.
  sitePage!: EntityTable<SitePage, "id">;
  // Places and brands (v20) — GLOBAL, like sourceLibrary and domainFlag. A city
  // is the same city for every client who serves it, and XPEL is the same brand
  // for everyone who installs it.
  placeRef!: EntityTable<PlaceRef, "id">;
  brand!: EntityTable<Brand, "id">;
  // v21 — what the client said about their own business, kept verbatim.
  intakeAnswer!: EntityTable<IntakeAnswer, "id">;
  // v24 — the issue register and the link plan (see lib/issues, lib/linkplan).
  issue!: EntityTable<Issue, "id">;
  linkPlanItem!: EntityTable<LinkPlanItem, "id">;
  linkBudget!: EntityTable<LinkBudget, "id">;
  // v25 — round 7: every link and PR placement on record (lib/placement/types.ts).
  placementKit!: EntityTable<PlacementKit, "id">;
  placementVersion!: EntityTable<PlacementVersion, "id">;
  authorProfile!: EntityTable<AuthorProfile, "id">;
  prRelease!: EntityTable<PrRelease, "id">;
  syndication!: EntityTable<Syndication, "id">;
  googleUpdate!: EntityTable<GoogleUpdate, "id">;
  /** The agencies a client report can carry instead of Shop Positioner (GLOBAL, no projectId; hidden, never deleted). */
  reportAgency!: EntityTable<ReportAgency, "id">;
  // v26 — what the operator did with a LinkMap suggestion (lib/linkmap/decisions.ts).
  lmDecision!: EntityTable<DecisionRow, "id">;
  // v29 — your answer to a "Looks like spam" suggestion (lib/backlinks/spamReview.ts): GLOBAL, keyed by domainKey, apart from domainFlag.
  spamReview!: EntityTable<SpamReview, "id">;

  constructor() {
    super("ranklens");
    this.version(1).stores({
      project: "id, name, updatedAt",
      snapshot: "id, projectId, importedAt, rangeEnd",
      queryRow: "id, snapshotId, projectId, query, clicks, impressions, position, branded, intent",
      pageRow: "id, snapshotId, projectId, page, clicks, impressions, position",
      dateRow: "id, snapshotId, projectId, date",
      queryPageRow: "id, snapshotId, projectId, query, page",
      gamePlanItem: "id, projectId, kind, status, value",
      tag: "id, projectId, [projectId+kind+value]",
      annotation: "id, projectId, date",
      viewState: "id",
    });
    // v2: store Device & Country breakdowns (previously detected but discarded).
    this.version(2).stores({
      deviceRow: "id, snapshotId, projectId",
      countryRow: "id, snapshotId, projectId",
    });
    // v3: backlink reconciliation (GSC × Ahrefs × Semrush).
    // NB: no boolean indexes — IndexedDB can't key on booleans (the queryRow
    // `branded` index silently excludes rows). Filter by the `bucket` string.
    // The [projectId+computedAt] index makes the recompute stale-sweep an index
    // range delete instead of a full-table scan.
    this.version(3).stores({
      backlinkImport: "id, projectId, importedAt, asOf, [projectId+tool+reportType], [projectId+contentHash]",
      backlinkRow: "id, importId, projectId, sourceDomainKey",
      linkEntity: "id, projectId, sourceDomainKey, bucket, [projectId+computedAt]",
      domainEntity: "id, projectId, domainKey, bucket, [projectId+computedAt]",
      verificationResult: "id, projectId, checkedAt, [projectId+kind+subjectKey]",
      linkAction: "id, projectId, kind, status, [projectId+subjectKind+subjectKey]",
      backlinkMeta: "id",
    });
    // v4: global Source Library (cross-client citation/foundational-link checklist).
    // Not project-scoped; matched against each project's imported referring domains.
    this.version(4).stores({
      sourceLibrary: "id, domainKey, category, priority",
    });
    // v5: live Ahrefs domain metrics (DR-free + paid traffic checks).
    this.version(5).stores({
      domainMetricsResult: "id, projectId, checkedAt, [projectId+kind+domainKey]",
    });
    // v6: Link Marketplace — global vendor directory (pricing + contacts +
    // authority/traffic), shared across every client, not tied to a project.
    this.version(6).stores({
      linkVendor: "id, domain, status",
    });
    // v7: SERP Explorer — permanent per-project keyword SERP history (each run
    // adds new rows, never overwrites a prior check — same rule as
    // verificationResult/domainMetricsResult).
    this.version(7).stores({
      serpCheck: "id, projectId, keyword, checkedAt, [projectId+keyword]",
    });
    // v8: Link Marketplace bulk-import run state — the resume checkpoint for a
    // chunked LinkDetective pricing run, so an interrupted 25k-domain run picks
    // up at its cursor instead of re-spending quota from zero.
    //
    // Additive, exactly like every version above it: only the NEW store is
    // named, and Dexie alters only the tables a version explicitly mentions —
    // so v1–v7's stores (linkVendor's 14k real rows included) are untouched by
    // this upgrade. Nothing here rewrites, renames, or re-indexes an existing
    // store, which is the one property that makes a version bump safe on a
    // database that has already lost data once.
    //
    // `tags` and `lastLinkDetectiveCheckAt` on LinkVendor deliberately do NOT
    // appear here and need no bump of their own: a stores() string declares
    // INDEXES, not columns, and the object store holds whole structured-clone
    // records — so a new optional property is readable and writable at the
    // current version. Only a multiEntry `*tags` index would require one, and
    // tag filtering runs in memory over the rows useLiveQuery already has.
    this.version(8).stores({
      marketplaceImportRun: "id, status, createdAt",
    });
    // v9: ONE new index — `host` on domainMetricsResult — which turns that
    // store into the shared, GLOBAL DR/traffic cache both the Backlinks module
    // and the Link Marketplace read before spending Ahrefs units, keyed on the
    // exact host rather than the PSL registrable domain (see lib/metricsCache.ts
    // for why exactness is the point).
    //
    // WHY THIS IS ADDITIVE, in the same sense as v8:
    //
    //   • Only ONE store is named, so Dexie alters only that store. Every other
    //     table from v1–v8 — linkVendor's 25,688 rows and domainEntity's 454
    //     included — is carried forward untouched, because a version's stores()
    //     applies exclusively to the tables it mentions.
    //   • The store is ALTERED, not recreated: the object store keeps its name,
    //     its primary key (`id`) and all four of its v5 indexes, which are
    //     repeated verbatim below. Dexie deletes an index only when a redeclared
    //     store OMITS it, so repeating them is what keeps them. Nothing is
    //     renamed and nothing is dropped (a dropped store is written
    //     `store: null`, which appears nowhere in this file).
    //   • Adding an index does not read, rewrite or move a single record.
    //     IndexedDB builds index entries from the values already stored; the 454
    //     existing rows have no `host` property yet, so they simply have no
    //     entry in the new index — invisible to a cache read, never wrongly
    //     matched, and completely unmodified on disk.
    //   • There is NO upgrade() hook here, and there is none anywhere in this
    //     file. Not one byte of existing row data is touched by this bump. The
    //     454 legacy rows are stamped with `host`/`source` only by
    //     backfillMetricsHosts(), which an operator runs by hand from the
    //     devtools console and which fills missing fields only.
    //
    // `source` ("live" | "import") is deliberately NOT indexed and needs no
    // mention: a stores() string declares INDEXES, not columns, and the object
    // store holds whole structured-clone records — so a new optional property is
    // readable and writable at the current version. Freshness filtering by
    // source runs in memory over the handful of rows one host's read returns.
    // Same reasoning that let `tags` land on LinkVendor without a bump.
    this.version(9).stores({
      domainMetricsResult: "id, projectId, checkedAt, host, [projectId+kind+domainKey]",
    });

    // v10 — SERP Tracker.
    //
    // rankFact carries the two compound indexes the feature actually reads by:
    // [projectId+date] for "the window between these two dates" (the before/after
    // comparison, and the coverage summary), and [projectId+query] for "this one
    // keyword's whole series" (the drill-in). A plain projectId index would make
    // both of those a full-table scan once this reaches six figures of rows.
    //
    // No upgrade hook: both stores are new, so there is nothing to migrate, and
    // every row is re-derivable from Search Console.
    this.version(10).stores({
      rankFact: "id, projectId, date, query, [projectId+date], [projectId+query]",
      trackedKeyword: "id, projectId, status, [projectId+query]",
    });

    // v11 — the work plan.
    //
    // Indexes chosen for the three reads the UI actually does: everything for a
    // client ([projectId+status], which also serves the plain project list),
    // the month view ([projectId+plannedFor]), and the dated log that pairs
    // interventions with rank data ([projectId+doneOn]).
    //
    // gamePlanItem and linkAction are deliberately LEFT ALONE. Both are live,
    // both have working UIs, and a migration that folded them in would risk the
    // one thing that must not happen — losing hand-entered rows — to buy tidiness
    // rather than capability. They can be bridged later behind a derived read.
    this.version(11).stores({
      workItem: "id, projectId, area, status, kind, [projectId+status], [projectId+plannedFor], [projectId+doneOn]",
    });

    // v12 — campaigns. workItem is re-declared only to ADD indexes for the
    // cross-client grid: [playbookId+plannedFor] answers "every client's state
    // for this campaign this month" in one read instead of one query per client,
    // which is the difference between a grid that loads instantly at 34 clients
    // and one that fires 34 queries. Adding indexes to an existing store needs
    // no upgrade hook and no data migration.
    this.version(12).stores({
      playbook: "id, name, updatedAt",
      workItem:
        "id, projectId, area, status, kind, playbookId, [projectId+status], [projectId+plannedFor], [projectId+doneOn], [playbookId+plannedFor]",
    });

    // v13 — manual verdicts. [projectId+subjectKind] is the read the tables do
    // (every domain verdict for this client, in one hit); verdict is indexed so
    // "show me everything dead" does not scan.
    this.version(13).stores({
      linkVerdict: "id, projectId, verdict, [projectId+subjectKind], [projectId+verdict]",
    });

    // v14 — global spam overrides. Keyed by domainKey so one decision per domain
    // replaces rather than accumulates; `flag` indexed for "show me everything I
    // pushed back on".
    this.version(14).stores({
      domainFlag: "id, flag, setAt",
    });

    // v15 — the pinned link a domain row opens. Per-PROJECT, unlike domainFlag:
    // "dexknows.com is spam" is true everywhere, but "the dexknows page worth
    // opening" is this client's city page and nobody else's. Keyed by
    // projectId+domainKey so re-pinning replaces rather than accumulates.
    this.version(15).stores({
      domainPrimary: "id, projectId, [projectId+domainKey]",
    });

    // v16 — redirect traces. GLOBAL and keyed by the starting url's key, so a
    // re-trace replaces rather than stacking, and a chain traced from one
    // client's project is visible from the other's — which is the entire point
    // when one domain redirects to another.
    this.version(16).stores({
      redirectResult: "id, checkedAt, finalStatus",
    });

    // v17 — the per-client profile inventory. Per-PROJECT, unlike sourceLibrary:
    // that one is global and keyed by registrable domain, so it cannot hold the
    // same platform twice under two roles — which is the whole point here, since
    // the company and the owner each have their own Facebook. The id is
    // `${projectId}|${platformKey}|${belongsTo}`, so re-seeding replaces rather
    // than accumulates and never touches a hand-typed URL.
    this.version(17).stores({
      profileEntry: "id, projectId, [projectId+belongsTo], [projectId+platformKey]",
    });

    // v18 — services and the pages that sell them. urlKey is indexed because
    // the link count joins on it against reconciled backlinks; everything else
    // about a service is read one project at a time.
    this.version(18).stores({
      servicePage: "id, projectId, urlKey, [projectId+name]",
    });

    // v19 — the site's own page inventory, discovered from its sitemap. Per
    // PROJECT and keyed `${projectId}|${urlKey}`, so re-crawling a client
    // corrects its rows instead of stacking a second copy of every page.
    //
    // Two indexes and no more: the view lists one client at a time (projectId),
    // and the joins that matter — against a backlink's targetUrlKey or a
    // service's urlKey — are done in memory over rows useLiveQuery already
    // holds. urlKey is indexed anyway because it is the one lookup that will be
    // asked ACROSS clients, when a page turns out to belong to somebody else's
    // site after a domain moves.
    this.version(19).stores({
      sitePage: "id, projectId, urlKey",
    });

    // v20 — resolved places and the brand catalogue. Both GLOBAL: "Englewood,
    // Colorado is Q1334472" and "XPEL makes paint protection film" are facts
    // about the world, not about one client, and holding them per-project would
    // mean resolving one city 35 times and disagreeing 35 ways.
    //
    // placeRef.resolution is indexed because the one query that matters is
    // "what still needs looking up" — a string discriminator rather than a
    // boolean, since IndexedDB cannot key on booleans (see the v4 note above).
    //
    // brand.categories is multiEntry (*) — the one case that genuinely forces a
    // version bump rather than riding along as a plain column, because the
    // Services dropdown filters by category and a brand sits in several:
    // LLumar and XPEL are both window film and paint protection film.
    this.version(20).stores({
      placeRef: "id, resolution, qid",
      brand: "id, *categories",
    });

    // v21 — intake answers, per project. The id is `${projectId}|${fieldId}`,
    // so a re-import corrects a row rather than stacking a second copy of the
    // same question. That key has no client component, which is why the
    // importer refuses a duplicate field id and warns when answers land on a
    // project that already holds somebody else's: every row would collide.
    //
    // [projectId+section] is NOT read by anything. The view loads a client's
    // whole record — 55 rows — and groups in memory. It is left in place
    // rather than churned out in a v22, but the comment that claimed "the view
    // reads one section at a time" described a read pattern that never
    // existed, which is the opposite of what a comment in this file is for.
    //
    // This is the most irreplaceable table in the app. Everything else can be
    // re-fetched from somewhere — Search Console hands back a rank history, a
    // crawl hands back a page list, Wikidata hands back a city. Nobody hands
    // back what a client typed into a form in September. So unlike rankFact it
    // is synced to the vault AND carried in the export, and the answer itself
    // is never written to by anything but an import.
    this.version(21).stores({
      intakeAnswer: "id, projectId, [projectId+section]",
    });

    // v22 — the vault's change log. LOCAL-ONLY: never dumped into a snapshot,
    // never restored from one (vault.ts lists it with viewState and rankFact).
    //
    // One row per primary key a local write touched since the last save that
    // carried it, written in the SAME IndexedDB transaction as the write
    // itself, plus the deletes this browser knows about. It is what lets a pull
    // or a merge after a 412 leave unsaved edits alone, what lets a delete
    // reach the other devices at all, and what survives a reload — none of
    // which an in-memory "dirty" flag could do. See the header of vault.ts.
    //
    // Additive like every version above: one new store, nothing else named.
    this.version(22).stores({
      vaultLog: "id, table, pending, op, seq",
    });

    // v23 — one compound index, nothing else. Opening a link's detail drawer
    // read every raw backlink row the project has (every tool, every old
    // snapshot — hundreds of thousands on a big client) and filtered them in
    // JavaScript for one sourceUrlKey. With the pair indexed it is a keyed read.
    // Additive: IndexedDB builds the index from the rows already there.
    this.version(23).stores({
      backlinkRow: "id, importId, projectId, sourceDomainKey, [projectId+sourceUrlKey]",
    });

    // v24 — three new stores, nothing else named.
    //
    // issue: the problems found on a client's site, kept (lib/issues/model.ts).
    // linkPlanItem / linkBudget: links planned and bought per client per month,
    // against that month's budget (lib/linkplan/model.ts).
    //
    // All three are written by the MCP (Claude) through the vault's
    // record-level patch as well as by the app, which is why they must exist in
    // this schema BEFORE anything writes them: a browser that finds a table in
    // the vault it has never heard of stops saving and asks for a reload.
    // Every one carries projectId, so deleting a client cascades to them and a
    // deleted client's tombstone covers them (vault.ts projectChildren()).
    this.version(24).stores({
      issue: "id, projectId, status, severity",
      linkPlanItem: "id, projectId, month, [projectId+month]",
      linkBudget: "id, projectId",
    });

    // v25 — round 7 (docs/ROUND-7-PLAN.md), every new store at once so the
    // sessions building on them never change this schema in parallel.
    //
    // placementKit / placementVersion: what went out for a link plan item and
    // what was found live; authorProfile: the client's real people;
    // prRelease / syndication: the monthly press release and where it landed;
    // googleUpdate: fleet-wide Google update dates (GLOBAL, no projectId).
    // No files here: a FileRef points at the file store (server/filesStore.mjs).
    // Written by the MCP too, so they exist before anything writes them.
    this.version(25).stores({
      placementKit: "id, projectId, linkPlanItemId",
      placementVersion: "id, projectId, kitId, linkPlanItemId",
      authorProfile: "id, projectId",
      prRelease: "id, projectId, month, [projectId+month]",
      syndication: "id, projectId, prReleaseId",
      googleUpdate: "id, date",
    });
    // v26 — lmDecision: a LinkMap suggestion or page change dismissed or applied (one row each, never deleted).
    this.version(26).stores({
      lmDecision: "id, projectId, key",
    });
    // v27 — the person activity log's outbox. LOCAL-ONLY (vault.ts keeps it out of every snapshot): the owner's edits wait here, written in the
    // same transaction as the edit, until src/lib/personLog.ts has sent them to the server's activity log (POST /__vault/activity). One new store.
    this.version(27).stores({
      activityOutbox: "id, at",
    });
    // v28 — reportAgency: the custom agencies a client report can be drawn for (name, logo, website, accent). Global; hidden, never deleted.
    this.version(28).stores({
      reportAgency: "id",
    });
    // v29 — spamReview: a "Looks like spam" suggestion answered Not spam (dismissed, never suggested again). Global, keyed by domainKey, kept
    // apart from domainFlag (your confirmed marks). One new store; nothing is deleted.
    this.version(29).stores({
      spamReview: "id, status, setAt",
    });
  }
}

export const db = new RankLensDB();

/** Small id helper — crypto.randomUUID is available in all modern browsers. */
export function uid(): string {
  return crypto.randomUUID();
}
