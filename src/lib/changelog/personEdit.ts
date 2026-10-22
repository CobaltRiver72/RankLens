// ---------------------------------------------------------------------------
// The person activity log: what the owner changed in the app, written the way the vault's activity log is written for Claude.
//
// The browser's write middleware (src/lib/vault.ts) sees every local write with the row before and after. This builds the record from
// them: who ("person"), when, the client, which record, and ONLY the fields that changed (before → after; a nested record's fields as a
// dotted path, "business.hours"), so an edit to a client with a big profile costs a few hundred bytes, not the whole row. It is posted
// to POST /__vault/activity and read back with the activity log. Nothing here deletes anything.
//
// Pure: the tests and the middleware load it.
// ---------------------------------------------------------------------------

import { changedPaths, flatten } from "./diff.ts";

type Row = Record<string, unknown>;

/** The tables whose edits are the owner's decisions about a client. Bulk or machine-made tables (rank facts, backlink rows, site page lists, snapshots' rows) are left out. */
export const PERSON_TABLES: ReadonlySet<string> = new Set([
  "project",
  "trackedKeyword",
  "workItem",
  "annotation",
  "gamePlanItem",
  "issue",
  "linkPlanItem",
  "linkBudget",
  "placementKit",
  "authorProfile",
  "prRelease",
  "syndication",
  "profileEntry",
  "servicePage",
  "intakeAnswer",
  "linkVerdict",
  "backlinkImport",
  "snapshot",
]);

/** Fields of a project that the app rewrites on its own, so an edit of them is not the owner's. */
const PROJECT_AUTO = new Set(["updatedAt", "apiClientId", "competitorDomains", "trashedAt", "purgeAt", "trackingReadySince"]);
/** Fields that are bookkeeping on any row. */
const ROW_AUTO = new Set(["updatedAt", "updatedBy", "createdAt", "createdBy", "lastCheck", "lastVerifiedAt", "verifiedAt", "dedupeKey"]);

export type PersonStatus = "inserted" | "updated" | "removed";

export interface PersonEdit {
  /** One per edit, so a retry of the same post is not logged twice. */
  uid: string;
  at: number;
  table: string;
  key: string;
  projectId: string | null;
  status: PersonStatus;
  /** A name for the record: its title, keyword, page or name. */
  title: string;
  before: Row | null;
  after: Row | null;
  /** On an update: the few unchanged fields that say what kind of record it is and what it is about (its kind, its page, its keyword), so the Log can file it. */
  ctx?: Row;
}

/** What each table's record is about, kept beside an update (the update itself carries only what changed). */
const IDENTITY: Record<string, readonly string[]> = {
  workItem: ["kind", "subjectKind", "subjectValue"],
  annotation: ["kind", "url", "keywords"],
  linkPlanItem: ["targetPage", "vendorDomain"],
  trackedKeyword: ["query", "pageUrl"],
};

const TITLE_FIELDS = ["title", "label", "query", "keyword", "name", "targetPage", "pageUrl", "domain"];
/** A record's name for the log. */
export function titleOf(row: Row | null | undefined, key: string): string {
  for (const f of TITLE_FIELDS) {
    const v = row?.[f];
    if (typeof v === "string" && v.trim()) return v.slice(0, 160);
  }
  return key;
}

/** The client a row belongs to (the project row is its own client). */
export function projectOfRow(table: string, row: Row | null | undefined, key: string): string | null {
  if (table === "project") return key;
  const p = row?.projectId;
  return typeof p === "string" && p ? p : null;
}

const MAX_ROW_JSON = 16 * 1024;
const MAX_FIELD_JSON = 4 * 1024;

/** A value that fits: a very long text or list is cut (the log says what changed, it is not a copy of the record). */
function fit(v: unknown): unknown {
  const s = JSON.stringify(v);
  if (s === undefined || s.length <= MAX_FIELD_JSON) return v;
  return typeof v === "string" ? `${v.slice(0, MAX_FIELD_JSON)}…` : Array.isArray(v) ? v.slice(0, 40) : `(${s.length} characters)`;
}

/** Every field of a row that the log may carry, fitted. */
function slim(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(flatten(row))) out[k] = fit(v);
  return out;
}

/**
 * The log record for one local write, or null when it is not worth a line: a table the owner does not decide in, a write that changed nothing
 * a person would call a change (only bookkeeping fields), or a project field the app maintains itself.
 *
 * @param o.before the row as it was (null for a create)
 * @param o.after the row as it is (null for a remove)
 */
export function buildPersonEdit(o: { table: string; key: string; before: Row | null | undefined; after: Row | null | undefined; at: number; uid: string }): PersonEdit | null {
  const { table, key } = o;
  if (!PERSON_TABLES.has(table)) return null;
  const before = o.before ?? null;
  const after = o.after ?? null;
  if (!before && !after) return null;
  const auto = table === "project" ? PROJECT_AUTO : ROW_AUTO;
  const title = titleOf(after ?? before, key);
  const projectId = projectOfRow(table, after ?? before, key);

  if (!before && after) {
    return { uid: o.uid, at: o.at, table, key, projectId, status: "inserted", title, before: null, after: JSON.stringify(after).length > MAX_ROW_JSON ? slimTop(after) : slim(after) };
  }
  if (before && !after) {
    return { uid: o.uid, at: o.at, table, key, projectId, status: "removed", title, before: JSON.stringify(before).length > MAX_ROW_JSON ? slimTop(before) : slim(before), after: null };
  }
  const paths = changedPaths(before, after).filter((p) => !auto.has(p.split(".")[0]) && !(table !== "project" && ROW_AUTO.has(p)));
  if (!paths.length) return null;
  const a = flatten(before);
  const b = flatten(after);
  const bo: Row = {};
  const ao: Row = {};
  for (const p of paths) {
    if (a[p] !== undefined) bo[p] = fit(a[p]);
    if (b[p] !== undefined) ao[p] = fit(b[p]);
  }
  const ctx: Row = {};
  for (const f of IDENTITY[table] ?? []) {
    const v = (after as Row)[f];
    if (v !== undefined && v !== null && v !== "") ctx[f] = fit(v);
  }
  return { uid: o.uid, at: o.at, table, key, projectId, status: "updated", title, before: bo, after: ao, ...(Object.keys(ctx).length ? { ctx } : {}) };
}

/** A big row, cut to its simple fields. */
function slimTop(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (v === null || ["string", "number", "boolean"].includes(typeof v)) out[k] = fit(v);
  return out;
}

// --- the gate: only what a person just did --------------------------------------------------------------------------------------------

/** How long after the last click, key press or form submit a local write still counts as the owner's. */
export const PERSON_WINDOW_MS = 30_000;

/** Is a write made at `at` the owner's, given when they last used the page (null = never)? A background timer's write long after the last input is not. */
export function isPersonWrite(at: number, lastInputAt: number | null | undefined): boolean {
  return lastInputAt != null && at - lastInputAt >= -1000 && at - lastInputAt <= PERSON_WINDOW_MS;
}
