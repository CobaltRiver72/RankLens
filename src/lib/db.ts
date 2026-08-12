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

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

export type SourceType = "zip" | "csv" | "xlsx" | "sample" | "api";
export type GamePlanKind = "keyword" | "page";
export type GamePlanStatus = "todo" | "doing" | "done";
export type GamePlanPriority = "low" | "medium" | "high";
export type Intent = "informational" | "commercial" | "transactional" | "local" | "navigational" | "unknown";

export interface Project {
  id: string;
  name: string;
  client?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
  /** Selected GSC property (siteUrl) for the API source. */
  gscProperty?: string;
  /** Stable slug for the companion's data-access API (client=... in every route). Assigned once, never regenerated on rename — see apiClientId.ts. */
  apiClientId?: string;
  // Editable enrichment rules (override auto-derived defaults).
  brandTerms?: string[];
  serviceTerms?: string[];
  cities?: string[];
  // Spam/unwanted URL exclusions (non-destructive; hide from all views).
  excludedPages?: string[]; // exact page URLs
  excludedPatterns?: string[]; // substring patterns, e.g. "/commodity/"
  /** Industry tags for the Source Library gap (e.g. ["window-tint"]); universal sources always apply. */
  industry?: string[];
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

export interface GamePlanItem {
  id: string;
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

export interface Annotation {
  id: string;
  projectId: string;
  date: string; // yyyy-mm-dd
  label: string;
  kind: string; // "title" | "redirect" | "launch" | ...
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
  // SERP Tracker (v7) — project-scoped keyword SERP history (local + state-level).
  serpCheck!: EntityTable<SerpCheck, "id">;
  // Bulk-import run checkpoints (v8) — per-browser, deliberately NOT vault-synced.
  marketplaceImportRun!: EntityTable<MarketplaceImportRun, "id">;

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
    // v7: SERP Tracker — permanent per-project keyword SERP history (each run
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
  }
}

export const db = new RankLensDB();

/** Small id helper — crypto.randomUUID is available in all modern browsers. */
export function uid(): string {
  return crypto.randomUUID();
}
