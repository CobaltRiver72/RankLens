import Dexie, { type EntityTable } from "dexie";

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
  // Editable enrichment rules (override auto-derived defaults).
  brandTerms?: string[];
  serviceTerms?: string[];
  cities?: string[];
  // Spam/unwanted URL exclusions (non-destructive; hide from all views).
  excludedPages?: string[]; // exact page URLs
  excludedPatterns?: string[]; // substring patterns, e.g. "/commodity/"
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
  }
}

export const db = new RankLensDB();

/** Small id helper — crypto.randomUUID is available in all modern browsers. */
export function uid(): string {
  return crypto.randomUUID();
}
