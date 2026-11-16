// ---------------------------------------------------------------------------
// The change Log: every source a client has, merged into one list, newest first (docs/RANKLENS-BLUEPRINT.md, Timeline → Log).
//
// Each source keeps the shape its store gives; the builders below turn one source into entries, and `buildChangeLog` merges them without
// keeping two copies of one record:
//   - a record the activity log already has (a change Claude made, an edit the owner made in the app) is not also read from the record;
//   - a paid check or scan carries its cost, and the spend run that bought it is not listed again;
//   - many like things done at once (a keyword import) are one entry with a count.
// Nothing is stored here and nothing is deleted. Pure and erasable TypeScript: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { changeKindLabel, shortUrl } from "../timeline/changeKinds.ts";
import { featureName, sourceText } from "../spend/ledger.ts";
import { dayInZone } from "../ui/format.ts";
import { diffRows } from "./diff.ts";
import type { ChangeCost, ChangeEntry, ChartLink, FieldDiff, LogKind, LogScope, Who } from "./types.ts";
import { whoOfActor, whoOfRecord, whoOfSource, whoOfSpend } from "./who.ts";

type Row = Record<string, unknown>;

// --- inputs ---------------------------------------------------------------------------------------------------------------------------

/** One entry of the vault's activity log (server/activityLog.mjs). `title` and `uid` are on the owner's edits. */
export interface ActivityRow {
  at: number;
  n?: number;
  actor: string;
  table: string;
  key: string;
  projectId: string | null;
  status: string;
  before: Row | null;
  after: Row | null;
  title?: string;
  uid?: string;
  /** On the owner's edits: what kind of record it is and what it is about (the edit itself carries only what changed). */
  ctx?: Row;
}
export interface SpendRunIn {
  id: string;
  startedAt: number;
  endedAt?: number | null;
  feature: string;
  action?: string | null;
  source: string;
  sourceDetail?: string | null;
  label: string;
  balanceBefore?: number | null;
  balanceAfter?: number | null;
  charged: number;
  calls?: number;
}
/** A Google check job on the server (server/serpJobs.mjs), as far as the Log needs it. */
export interface SerpJobIn {
  id: string;
  startedAt: number;
  source: string;
  label: string;
  depth?: number;
  entries: readonly { keyword: string; location: string; device: string; status: string; error?: string; checkId?: string }[];
}
export interface CheckIn {
  id: string;
  keyword: string;
  location?: string;
  device?: string;
  depth?: number;
  checkedAt: number;
  source: string;
  /** maps | finder; absent for a Google results check */
  kind?: string;
}
export interface ScanIn {
  id: string;
  keyword: string;
  startedAt: number;
  finishedAt?: number | null;
  costUsd?: number | null;
  status: string;
  source: string;
  size?: number;
  imported?: boolean;
  error?: string;
  /** share of grid points where the client is in the top 3 (0-100), when read */
  shareTop3?: number | null;
  /** The scan is set aside (kept, hidden from every number): it stays in this list, marked. */
  setAside?: { at: number; reason?: string | null } | null;
}
/** One map grid scan DELETED by the owner in the app: the line it left (its numbers, never its points). */
export interface ScanDeleteIn {
  scanId: string;
  keyword: string;
  at: number;
  by: string;
  summary: { startedAt?: number; source?: string; imported?: boolean; size?: number; spacingMiles?: number; zoom?: number; points?: number; avgRank?: number | null; avgTotalRank?: number | null; shareTop3?: number | null; foundAt?: number | null; baseline?: boolean; costUsd?: number };
}
/** One set-aside or bring-back of a map grid scan (server/marketStore.mjs grid_scan_aside_log). */
export interface ScanAsideIn {
  scanId: string;
  keyword: string;
  at: number;
  aside: boolean;
  reason?: string | null;
  /** "you" (the app) or "claude" (the MCP). */
  by: string;
}
/** One set-aside or bring-back of a stored Google check (server/marketStore.mjs serp_check_aside_log). */
export interface CheckAsideIn {
  checkId: string;
  keyword: string;
  kind?: string;
  device?: string;
  checkedAt?: number;
  at: number;
  aside: boolean;
  reason?: string | null;
  /** "you" (the app), "claude" (the MCP) or "auto" (the broken-check detector). */
  by: string;
}
export interface ImportIn {
  id: string;
  at: number;
  competitor?: string;
  tool: string;
  report: string;
  rows?: number;
  fileName?: string | null;
  source?: string;
}
export interface GbpEventIn {
  id: string;
  at: number;
  kind: string;
  summary: string;
  detail?: { you?: boolean } | null;
}
export interface PageChangeIn {
  id: string;
  url: string;
  at: number;
  field: string;
  before: string | null;
  after: string | null;
  summary: string;
}
export interface PatchIn {
  patchId: string;
  page: string;
  handedOverAt: string;
  summary: string;
  keyword?: string | null;
  scores?: { content?: { before: number | null; after: number | null }; links?: { before: number | null; after: number | null } } | null;
}
export interface RecordsIn {
  annotation?: Row[];
  workItem?: Row[];
  linkPlanItem?: Row[];
  snapshot?: Row[];
  backlinkImport?: Row[];
  /** Any other table's rows that carry createdBy/updatedBy: only the ones marked "claude" are read. */
  marked?: { table: string; rows: Row[] }[];
}

export interface LogSources {
  projectId: string;
  /** The owner's zone, for the chart's day. */
  tz?: string;
  activity?: readonly ActivityRow[];
  records?: RecordsIn;
  spend?: readonly SpendRunIn[];
  checks?: readonly CheckIn[];
  /** Google check jobs on the server: a check is a row from the moment it is posted ("waiting"), not only once its answer is stored. */
  serpJobs?: readonly SerpJobIn[];
  scans?: readonly ScanIn[];
  scanAsides?: readonly ScanAsideIn[];
  checkAsides?: readonly CheckAsideIn[];
  scanDeletes?: readonly ScanDeleteIn[];
  imports?: readonly ImportIn[];
  gbpEvents?: readonly GbpEventIn[];
  pageChanges?: readonly PageChangeIn[];
  patches?: readonly PatchIn[];
}

// --- words ----------------------------------------------------------------------------------------------------------------------------

const NOUN: Record<string, [string, string]> = {
  project: ["client record", "client records"],
  trackedKeyword: ["tracked keyword", "tracked keywords"],
  workItem: ["work item", "work items"],
  annotation: ["logged change", "logged changes"],
  gamePlanItem: ["Game Plan item", "Game Plan items"],
  issue: ["issue", "issues"],
  linkPlanItem: ["planned link", "planned links"],
  linkBudget: ["link budget", "link budgets"],
  placementKit: ["placement kit", "placement kits"],
  placementVersion: ["placement version", "placement versions"],
  authorProfile: ["author profile", "author profiles"],
  prRelease: ["press release", "press releases"],
  syndication: ["press placement", "press placements"],
  profileEntry: ["profile", "profiles"],
  servicePage: ["service", "services"],
  intakeAnswer: ["intake answer", "intake answers"],
  linkVerdict: ["link verdict", "link verdicts"],
  domainFlag: ["domain mark", "domain marks"],
  spamReview: ["spam suggestion answer", "spam suggestion answers"],
  linkVendor: ["vendor", "vendors"],
  playbook: ["playbook", "playbooks"],
  serpCheck: ["SERP check", "SERP checks"],
  backlinkImport: ["backlink import", "backlink imports"],
  snapshot: ["Search Console import", "Search Console imports"],
  competitorImport: ["competitor backlink import", "competitor backlink imports"],
  lmDecision: ["LinkMap decision", "LinkMap decisions"],
  googleUpdate: ["Google update", "Google updates"],
  reportAgency: ["report agency", "report agencies"],
  ownerSetting: ["setting", "settings"],
  sitePage: ["page", "pages"],
};
const noun = (t: string, plural = false) => (NOUN[t] ?? [t, `${t}s`])[plural ? 1 : 0];
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Which kind of thing a table's record is. A client record is split by field (kindOfField), an annotation by its own kind. */
export function kindOfTable(table: string): LogKind {
  switch (table) {
    case "trackedKeyword":
    case "project":
    case "ownerSetting":
      return "settings";
    case "linkBudget":
      return "spend";
    case "issue":
    case "servicePage":
    case "sitePage":
    case "lmDecision":
      return "site";
    case "linkPlanItem":
    case "linkVendor":
    case "placementKit":
    case "placementVersion":
    case "authorProfile":
    case "prRelease":
    case "syndication":
    case "profileEntry":
    case "linkVerdict":
    case "domainFlag":
    case "spamReview":
      return "links";
    case "serpCheck":
      return "checks";
    case "backlinkImport":
    case "snapshot":
    case "competitorImport":
      return "imports";
    default:
      return "notes";
  }
}

/** A logged change's kind (title, meta, gbp …) → the Log's kind. */
export function kindOfAnnotation(kind: string | undefined): LogKind {
  if (kind === "gbp") return "gbp";
  if (["title", "meta", "content", "schema", "internal-links", "technical", "redirect", "launch"].includes(String(kind))) return "site";
  if (kind === "links") return "links";
  return "notes";
}

/** A work item's kind (lib/work/types.ts WORK_KINDS) → the Log's kind. */
export function kindOfWork(kind: string | undefined): LogKind {
  const k = String(kind ?? "");
  if (/gbp|business-profile|profile/.test(k)) return "gbp";
  if (/link|citation|press|pr-/.test(k)) return "links";
  if (/title|meta|content|schema|redirect|technical|page|site|internal/.test(k)) return "site";
  return "notes";
}

/** One field of a client record → the Log's kind: the Business Profile's facts are "gbp", everything else (schedules, switches, keywords' places, competitors) "settings". */
export function kindOfField(path: string): LogKind {
  return path.startsWith("business.") || path === "business" ? "gbp" : "settings";
}

// --- sorting and the common touches ---------------------------------------------------------------------------------------------------

export function sortEntries(list: ChangeEntry[]): ChangeEntry[] {
  return list.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

const noonOf = (day: string) => Date.parse(`${day.slice(0, 10)}T12:00:00Z`);
const DAY_RE = /^\d{4}-\d{2}-\d{2}/;

/** The chart for an entry: its day in the owner's zone (the day itself for a day-only entry) and the line that fits its kind. */
export function chartFor(e: Pick<ChangeEntry, "at" | "dayOnly" | "kind" | "subject"> & { onDay?: string }, tz?: string): ChartLink {
  const day = e.onDay ?? (e.dayOnly ? new Date(e.at).toISOString().slice(0, 10) : dayInZone(e.at, tz));
  return { day, metric: e.kind === "gbp" ? "coverage" : "position", scope: e.subject ?? { kind: "site" } };
}

/** The page or keyword a record is about, when it says. */
function subjectOfRow(table: string, row: Row | null, title?: string): LogScope | undefined {
  if (table === "trackedKeyword") {
    const q = (row?.query ?? title) as string | undefined;
    return q ? { kind: "keyword", value: q } : undefined;
  }
  if (!row) return undefined;
  if (table === "workItem") {
    if (row.subjectKind === "page" && row.subjectValue) return { kind: "page", value: String(row.subjectValue) };
    if (row.subjectKind === "keyword" && row.subjectValue) return { kind: "keyword", value: String(row.subjectValue) };
    return undefined;
  }
  if (table === "annotation") {
    if (row.url) return { kind: "page", value: String(row.url) };
    if (Array.isArray(row.keywords) && row.keywords.length === 1) return { kind: "keyword", value: String(row.keywords[0]) };
    return undefined;
  }
  if (table === "linkPlanItem" && row.targetPage) return { kind: "page", value: String(row.targetPage) };
  return undefined;
}

const titleOfRow = (r: Row | null | undefined, key: string): string => {
  for (const f of ["title", "label", "query", "keyword", "targetPage", "pageUrl", "name", "domain"]) {
    const v = r?.[f];
    if (typeof v === "string" && v.trim()) return v;
  }
  return key;
};

// --- activity log ---------------------------------------------------------------------------------------------------------------------

export type Internal = ChangeEntry & { burst?: string };

/**
 * The activity log's entries: Claude's changes through the MCP, the server's own passes (the placement monitor), and the owner's edits in the
 * app (actor "person"). A client record's edit is split by what it touched: Business Profile fields and settings are separate entries.
 */
export function entriesFromActivity(rows: readonly ActivityRow[], o: { projectId: string; tz?: string }): ChangeEntry[] {
  const out: Internal[] = [];
  for (const r of rows) {
    if (r.projectId && r.projectId !== o.projectId) continue;
    const who = whoOfActor(r.actor);
    const base = `act|${r.at}|${r.n ?? 0}|${r.table}|${r.key}`;
    const own = (r.after ?? r.before) as Row | null;
    const row = r.ctx ? { ...r.ctx, ...(own ?? {}) } : own;
    const name = r.title || titleOfRow(row, r.key);
    const verb = r.status === "inserted" ? "Added" : r.status === "removed" ? "Removed" : "Changed";
    const subject = subjectOfRow(r.table, row, r.title);
    const ref = { table: r.table, key: r.key };
    const whoDetail = r.actor && !["person", "claude"].includes(r.actor) ? r.actor : undefined;
    const hand = { who, ...(whoDetail ? { whoDetail } : {}) };

    if (r.table === "project") {
      if (r.status === "inserted") {
        out.push({ id: base, at: r.at, kind: "settings", ...hand, title: `Added client: ${name}`, ref, source: "activity" });
        continue;
      }
      const diffs = diffRows(r.before, r.after);
      if (!diffs.length) continue;
      const groups = new Map<LogKind, FieldDiff[]>();
      for (const d of diffs) groups.set(kindOfField(d.field), [...(groups.get(kindOfField(d.field)) ?? []), d]);
      for (const [kind, changes] of groups) {
        const what = changes.length <= 3 ? changes.map((c) => c.label.toLowerCase()).join(", ") : `${changes.length} fields`;
        out.push({ id: `${base}|${kind}`, at: r.at, kind, ...hand, title: kind === "gbp" ? `Changed Business Profile: ${what}` : `Changed settings: ${what}`, changes, ref, source: "activity" });
      }
      continue;
    }

    const changes = r.status === "updated" ? diffRows(r.before, r.after) : [];
    let kind = kindOfTable(r.table);
    if (r.table === "annotation") kind = kindOfAnnotation(row?.kind as string | undefined);
    if (r.table === "workItem") kind = kindOfWork(row?.kind as string | undefined);
    let title = `${verb} ${noun(r.table)}: ${name}`;
    if (r.table === "workItem" && changes.some((c) => c.field === "status" && c.to === "done")) title = `Marked work done: ${name}`;
    // An automatic depth change (server/depthAdapter.mjs): the keyword, the depth before → after, and why.
    const auto = r.table === "trackedKeyword" && r.status === "updated" ? (r.after?.depthAuto as { from?: number; to?: number; reason?: string; at?: number } | undefined) : undefined;
    if (auto && typeof auto.from === "number" && typeof auto.to === "number" && JSON.stringify(auto) !== JSON.stringify((r.before as Row | null)?.depthAuto)) title = `Depth for ${name}: top ${auto.from} → top ${auto.to} (auto, ${auto.reason ?? "ranking changed"})`;
    if (r.table === "linkPlanItem" && changes.some((c) => c.field === "status" && /live|verified/.test(c.to))) title = `Link live: ${name}`;
    const e: Internal = { id: base, at: r.at, kind, ...hand, title, ...(changes.length ? { changes } : {}), ...(subject ? { subject } : {}), ref, source: "activity" };
    // Many like things at once (an import of tracked keywords) read as one entry.
    if (r.status !== "updated") e.burst = `${who}|${r.table}|${r.status}|${r.projectId ?? ""}`;
    out.push(e);
  }
  return groupBursts(out);
}

const BURST_GAP_MS = 90_000;

function collapse(run: Internal[]): ChangeEntry {
  const first = run[0];
  const { burst, ...rest } = first;
  void burst;
  const table = first.ref?.table ?? "";
  const verb = first.title.split(" ")[0];
  const { changes, ref, subject, ...keep } = rest;
  void changes;
  void ref;
  void subject;
  return {
    ...keep,
    id: `${first.id}|x${run.length}`,
    title: `${verb} ${run.length} ${noun(table, true)}`,
    count: run.length,
    items: run.slice(0, 8).map((x) => x.title.replace(/^[^:]*: /, "")),
    ...(run.length > 8 ? { detail: `The first 8 of ${run.length}.` } : {}),
  };
}

/**
 * Like entries (the same hand, the same table, the same verb, each within 90 seconds of the next), three or more, become one with a count. Two hands
 * doing it at once are two groups. Input in any order; the result is newest first.
 */
export function groupBursts(list: Internal[]): ChangeEntry[] {
  const sorted = [...list].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const out: ChangeEntry[] = [];
  const open = new Map<string, Internal[]>();
  const strip = (x: Internal): ChangeEntry => {
    const { burst, ...rest } = x;
    void burst;
    return rest;
  };
  const close = (run: Internal[]) => {
    if (run.length >= 3) out.push(collapse(run));
    else for (const x of run) out.push(strip(x));
  };
  for (const e of sorted) {
    if (!e.burst) {
      out.push(strip(e));
      continue;
    }
    const run = open.get(e.burst);
    if (run && run[run.length - 1].at - e.at <= BURST_GAP_MS) run.push(e);
    else {
      if (run) close(run);
      open.set(e.burst, [e]);
    }
  }
  for (const run of open.values()) close(run);
  return out.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

// --- the records themselves -----------------------------------------------------------------------------------------------------------

/**
 * What the records say that the activity log does not: changes Claude made before the log existed (rows marked createdBy/updatedBy "claude"),
 * logged changes, work marked done, links that went live or were lost, imports. `covered` is the set of "table|key" the activity log already has.
 */
export function entriesFromRecords(rec: RecordsIn, o: { projectId: string; tz?: string; covered?: ReadonlySet<string> }): ChangeEntry[] {
  const covered = o.covered ?? new Set<string>();
  const out: ChangeEntry[] = [];
  const mine = (rows: Row[] | undefined) => (rows ?? []).filter((r) => r && r.projectId === o.projectId);
  const isCovered = (table: string, key: unknown) => covered.has(`${table}|${String(key)}`);

  for (const a of mine(rec.annotation)) {
    if (isCovered("annotation", a.id) || a.kind === "algorithm-update" || String(a.id).startsWith("ann|link-live|")) continue;
    const day = typeof a.date === "string" && DAY_RE.test(a.date) ? a.date.slice(0, 10) : null;
    const created = typeof a.createdAt === "number" ? a.createdAt : null;
    if (!day && !created) continue;
    const at = created ?? noonOf(day as string);
    const subject = subjectOfRow("annotation", a);
    const e: ChangeEntry = {
      id: `rec|annotation|${a.id}`,
      at,
      ...(created ? {} : { dayOnly: true }),
      kind: kindOfAnnotation(a.kind as string),
      who: whoOfRecord(a, "created"),
      title: `Logged: ${String(a.label ?? changeKindLabel(String(a.kind)))}`,
      ...(typeof a.note === "string" && a.note ? { detail: a.note } : {}),
      ...(subject ? { subject } : {}),
      ...(!a.url && Array.isArray(a.keywords) && a.keywords.length > 1 ? { resultScope: { kind: "keywords" as const, values: (a.keywords as unknown[]).map(String) } } : {}),
      ref: { table: "annotation", key: String(a.id) },
      source: "record",
    };
    // A change logged for another day than the one it was typed: say so.
    if (created && day && day !== new Date(created).toISOString().slice(0, 10)) {
      e.detail = [`Dated ${day}.`, e.detail].filter(Boolean).join(" ");
      // Its result and its place on the chart are from the day it says, not the day it was typed.
      e.onDay = day;
    }
    out.push(e);
  }

  for (const w of mine(rec.workItem)) {
    if (isCovered("workItem", w.id)) continue;
    if (w.status === "done" && typeof w.doneOn === "string" && DAY_RE.test(w.doneOn)) {
      const subject = subjectOfRow("workItem", w);
      out.push({
        id: `rec|work|${w.id}`,
        at: noonOf(w.doneOn),
        dayOnly: true,
        kind: kindOfWork(w.kind as string),
        who: w.doneBy === "evidence" ? "seen" : whoOfRecord(w),
        title: `Work done: ${String(w.title ?? w.id)}`,
        ...(w.doneBy === "evidence" ? { detail: "RankLens or LinkMap saw it done." } : {}),
        ...(subject ? { subject } : {}),
        ref: { table: "workItem", key: String(w.id) },
        source: "record",
      });
    } else if (w.createdBy === "claude" || w.updatedBy === "claude") out.push(markedEntry("workItem", w));
  }

  for (const l of mine(rec.linkPlanItem)) {
    if (isCovered("linkPlanItem", l.id)) continue;
    const from = String(l.vendorDomain ?? l.liveUrl ?? "a site");
    const to = shortUrl(String(l.targetPage ?? ""));
    const subject: LogScope | undefined = l.targetPage ? { kind: "page", value: String(l.targetPage) } : undefined;
    if (typeof l.liveAt === "string" && DAY_RE.test(l.liveAt)) {
      out.push({ id: `rec|link|${l.id}|live`, at: noonOf(l.liveAt), dayOnly: true, kind: "links", who: whoOfRecord(l), title: `Link live from ${from} to ${to}`, ...(l.anchorText ? { detail: `Anchor: ${String(l.anchorText)}` } : {}), ...(subject ? { subject } : {}), ref: { table: "linkPlanItem", key: String(l.id) }, source: "record" });
    }
    if (typeof l.lostAt === "number") {
      out.push({ id: `rec|link|${l.id}|lost`, at: l.lostAt, kind: "links", who: "schedule", title: `Link lost: ${from} no longer links to ${to}`, ...(subject ? { subject } : {}), ref: { table: "linkPlanItem", key: String(l.id) }, source: "record" });
    }
  }

  for (const s of mine(rec.snapshot)) {
    if (isCovered("snapshot", s.id) || s.sourceType === "api" || s.sourceType === "sample" || typeof s.importedAt !== "number") continue;
    out.push({ id: `rec|snapshot|${s.id}`, at: s.importedAt, kind: "imports", who: "you", title: `Imported Search Console file: ${String(s.label ?? s.id)}`, ref: { table: "snapshot", key: String(s.id) }, source: "record" });
  }
  for (const b of mine(rec.backlinkImport)) {
    if (isCovered("backlinkImport", b.id) || typeof b.importedAt !== "number") continue;
    out.push({ id: `rec|backlinkImport|${b.id}`, at: b.importedAt, kind: "imports", who: "you", title: `Imported backlinks: ${String(b.label ?? b.id)}`, ...(typeof b.rowCount === "number" ? { detail: `${b.rowCount} rows` } : {}), ref: { table: "backlinkImport", key: String(b.id) }, source: "record" });
  }

  for (const t of rec.marked ?? []) {
    for (const r of mine(t.rows)) {
      if (isCovered(t.table, r.id) || t.table === "workItem") continue;
      if (r.createdBy !== "claude" && r.updatedBy !== "claude") continue;
      out.push(markedEntry(t.table, r));
    }
  }
  return out;
}

/** A row marked as Claude's with no log entry (made before the log existed): its date, no field-level change. */
function markedEntry(table: string, r: Row): ChangeEntry {
  const created = r.createdBy === "claude";
  const at = (["updatedAt", "createdAt", "addedAt", "checkedAt"].map((f) => r[f]).find((v) => typeof v === "number") ?? 0) as number;
  let kind = kindOfTable(table);
  if (table === "annotation") kind = kindOfAnnotation(r.kind as string);
  if (table === "workItem") kind = kindOfWork(r.kind as string);
  const subject = subjectOfRow(table, r);
  return {
    id: `rec|${table}|${String(r.id)}|claude`,
    at,
    kind,
    who: "claude",
    title: `${created ? "Added" : "Changed"} ${noun(table)}: ${titleOfRow(r, String(r.id))}`,
    detail: "Made before the change log existed: only its date is known.",
    ...(subject ? { subject } : {}),
    ref: { table, key: String(r.id) },
    source: "record",
  };
}

// --- checks, scans, spend -------------------------------------------------------------------------------------------------------------

const CHECK_GAP_MS = 30 * 60_000;
const CHECK_FEATURE: Record<string, string> = { organic: "google-check", maps: "map-pack", finder: "local-finder" };
const CHECK_NAME: Record<string, string> = { organic: "SERP check", maps: "Google Maps rank check", finder: "More businesses rank check" };

/**
 * A run bought this kind of check. A SERP check started in the app (Check now, Check again, Check deeper) opens its run with no feature
 * (the companion's job names only the button): it is a SERP check run by its action. Without this the run was listed a second time,
 * as "Paid: Check deeper: 1 keyword", beside the check it bought.
 */
const APP_SERP_ACTION = /^(Check now|Check again|Check deeper|Check these again|Check all again)\b/;
const runIsFeature = (r: SpendRunIn, feature: string) => r.feature === feature || (!r.feature && feature === "google-check" && APP_SERP_ACTION.test(r.action ?? r.label ?? ""));

/**
 * One entry per pass of checks (the same hand, the same kind, each within 30 minutes of the next): "SERP check: 18 keywords". The cost is
 * the spend run(s) that bought it, matched by what was bought and when; those runs are returned in `used` so Spend does not list them again.
 */
export function entriesFromChecks(checks: readonly CheckIn[], runs: readonly SpendRunIn[] = []): { entries: ChangeEntry[]; used: Set<string> } {
  const used = new Set<string>();
  const entries: ChangeEntry[] = [];
  const groups = new Map<string, CheckIn[][]>();
  for (const c of [...checks].sort((a, b) => a.checkedAt - b.checkedAt)) {
    const kind = c.kind === "maps" || c.kind === "finder" ? c.kind : "organic";
    const k = `${kind}|${whoOfSource(c.source)}|${c.source}`;
    const lists = groups.get(k) ?? [];
    const last = lists[lists.length - 1];
    if (last && c.checkedAt - last[last.length - 1].checkedAt <= CHECK_GAP_MS) last.push(c);
    else lists.push([c]);
    groups.set(k, lists);
  }
  for (const [k, lists] of groups) {
    const [kind, who] = k.split("|") as [string, Who];
    for (const list of lists) {
      const first = list[0];
      const last = list[list.length - 1];
      const keywords = [...new Set(list.map((c) => c.keyword))];
      const places = [...new Set(list.map((c) => c.location).filter(Boolean))];
      const feature = CHECK_FEATURE[kind];
      const matched = runs.filter((r) => runIsFeature(r, feature) && whoOfSpend(r.source) === who && r.startedAt >= first.checkedAt - 10 * 60_000 && r.startedAt <= last.checkedAt + 10 * 60_000 && !used.has(r.id));
      let cost: ChangeCost | undefined;
      if (matched.length) {
        for (const r of matched) used.add(r.id);
        const sorted = [...matched].sort((a, b) => a.startedAt - b.startedAt);
        cost = { usd: matched.reduce((s, r) => s + r.charged, 0), balanceBefore: sorted[0].balanceBefore ?? null, balanceAfter: sorted[sorted.length - 1].balanceAfter ?? null };
      }
      const single = keywords.length === 1;
      entries.push({
        id: `chk|${kind}|${first.source}|${first.id}`,
        at: last.checkedAt,
        kind: "checks",
        who,
        title: single ? `${CHECK_NAME[kind]}: ${keywords[0]}` : `${CHECK_NAME[kind]}: ${keywords.length} keywords`,
        ...(single ? { subject: { kind: "keyword" as const, value: keywords[0] } } : { items: keywords.slice(0, 8), count: keywords.length }),
        ...(places.length === 1 ? { detail: String(places[0]) } : places.length > 1 ? { detail: `${places.length} places` } : {}),
        ...(cost ? { cost } : {}),
        source: "market-check",
      });
    }
  }
  return { entries, used };
}

/**
 * A check a person (or Claude) started, from the moment DataForSEO has it: "SERP check: car wrap fresno (waiting for Google)". When its answer is
 * stored the check's own row (entriesFromChecks) takes over, so a job lists only what is still on its way, or what failed with nothing stored.
 * The spend run that opened with it is returned in `used`, so it is not listed a second time as "Paid: Check again".
 */
export function entriesFromSerpJobs(jobs: readonly SerpJobIn[], runs: readonly SpendRunIn[] = []): { entries: ChangeEntry[]; used: Set<string> } {
  const used = new Set<string>();
  const entries: ChangeEntry[] = [];
  for (const j of jobs) {
    const waiting = j.entries.filter((e) => e.status === "posted" || e.status === "queued" || e.status === "posting");
    const lost = j.entries.filter((e) => e.status === "failed" && !e.checkId);
    if (!waiting.length && !lost.length) continue;
    const run = runs.find((r) => !used.has(r.id) && r.label === j.label && Math.abs(r.startedAt - j.startedAt) < 120_000);
    if (run) used.add(run.id);
    const who = whoOfSpend(j.source);
    const cost = run && run.charged > 0 ? { usd: run.charged, balanceBefore: run.balanceBefore ?? null, balanceAfter: run.balanceAfter ?? null } : undefined;
    const group = (list: typeof j.entries) => {
      const keywords = [...new Set(list.map((e) => e.keyword))];
      const places = [...new Set(list.map((e) => `${String(e.location).split(",")[0]} · ${e.device === "mobile" ? "phone" : "computer"}`))];
      return { keywords, single: keywords.length === 1, place: places.length === 1 ? places[0] : `${places.length} places` };
    };
    if (waiting.length) {
      const g = group(waiting);
      entries.push({
        id: `job|${j.id}|waiting`,
        at: j.startedAt,
        kind: "checks",
        who,
        title: g.single ? `SERP check: ${g.keywords[0]} (waiting for Google)` : `SERP check: ${g.keywords.length} keywords (waiting for Google)`,
        detail: `Posted to DataForSEO${j.depth ? `, top ${j.depth}` : ""} · ${g.place}. The answer is stored when Google gives it, even if no page is open.`,
        ...(g.single ? { subject: { kind: "keyword" as const, value: g.keywords[0] } } : { items: g.keywords.slice(0, 8), count: g.keywords.length }),
        ...(cost ? { cost } : {}),
        source: "serp-job",
      });
    }
    if (lost.length) {
      const g = group(lost);
      entries.push({
        id: `job|${j.id}|failed`,
        at: j.startedAt,
        kind: "checks",
        who,
        title: g.single ? `SERP check failed: ${g.keywords[0]}` : `SERP check failed: ${g.keywords.length} keywords`,
        detail: `${lost[0].error ?? "No answer was stored."} · ${g.place}`,
        ...(g.single ? { subject: { kind: "keyword" as const, value: g.keywords[0] } } : { items: g.keywords.slice(0, 8), count: g.keywords.length }),
        ...(cost && !waiting.length ? { cost } : {}),
        source: "serp-job",
      });
    }
  }
  return { entries, used };
}

/** A map grid scan, one entry each, with its own cost. */
export function entriesFromScans(scans: readonly ScanIn[]): ChangeEntry[] {
  return scans.map((s) => {
    const failed = s.status === "failed";
    const size = s.size ? `${s.size}×${s.size} grid` : "grid";
    const share = s.shareTop3 != null ? `, in the top 3 at ${Math.round(s.shareTop3)}% of the points` : "";
    return {
      id: `scan|${s.id}`,
      at: s.finishedAt ?? s.startedAt,
      kind: "checks" as const,
      who: s.imported ? ("you" as const) : whoOfSource(s.source),
      title: `${s.imported ? "Imported map grid scan" : "Map grid scan"}: ${s.keyword}`,
      detail: `${failed ? `Failed${s.error ? `: ${s.error}` : ""}` : s.status === "no_results" ? `No businesses found on Maps here${s.error ? `: ${s.error}` : ""} (kept as an answer, not a failure)` : `${size}, ${s.status}${share}`}${s.setAside ? " (set aside: kept, left out of the numbers)" : ""}`,
      ...(s.costUsd ? { cost: { usd: s.costUsd } } : {}),
      subject: { kind: "keyword" as const, value: s.keyword },
      source: "market-scan",
    };
  });
}

/** A map grid scan set aside or brought back: one entry each, with the reason. Nothing is deleted either way. */
export function entriesFromScanAsides(rows: readonly ScanAsideIn[]): ChangeEntry[] {
  return rows.map((a) => ({
    id: `scan-aside|${a.scanId}|${a.at}`,
    at: a.at,
    kind: "checks" as const,
    who: whoOfActor(a.by),
    title: `${a.aside ? "Set aside" : "Brought back"} a map grid scan: ${a.keyword}`,
    detail: a.aside ? `Kept, but left out of the numbers, comparisons and reports${a.reason ? `. Why: ${a.reason}` : ""}` : "Counts in the numbers, comparisons and reports again",
    subject: { kind: "keyword" as const, value: a.keyword },
    source: "market-scan-aside",
  }));
}

/** A stored Google check set aside or brought back: one entry each, with the reason. Nothing is deleted either way. */
export function entriesFromCheckAsides(rows: readonly CheckAsideIn[]): ChangeEntry[] {
  return rows.map((a) => ({
    id: `check-aside|${a.checkId}|${a.at}`,
    at: a.at,
    kind: "checks" as const,
    who: whoOfActor(a.by),
    title: `${a.aside ? "Set aside" : "Brought back"} a ${a.kind === "maps" ? "map" : a.kind === "finder" ? "More businesses" : "Google"} check: ${a.keyword}${a.device === "mobile" ? " (phone)" : ""}`,
    detail: a.aside ? `Kept, but left out of the numbers and reports${a.by === "auto" ? " (found broken by the broken-check rule)" : ""}${a.reason ? `. Why: ${a.reason}` : ""}` : "Counts in the numbers and reports again",
    subject: { kind: "keyword" as const, value: a.keyword },
    source: "market-check-aside",
  }));
}

/** A map grid scan deleted: who, when, which scan (keyword, day, grid) and the numbers it had, in one line. */
export function entriesFromScanDeletes(rows: readonly ScanDeleteIn[], tz?: string): ChangeEntry[] {
  return rows.map((d) => {
    const m = d.summary ?? {};
    const day = m.startedAt ? dayInZone(m.startedAt, tz) : null;
    const grid = m.size ? `${m.size}×${m.size}${m.spacingMiles != null ? ` · ${m.spacingMiles} mi` : ""}${m.imported || m.zoom == null ? "" : ` · zoom ${m.zoom}`}` : null;
    const nums = [m.avgRank != null ? `average rank ${m.avgRank}` : null, m.shareTop3 != null ? `in the top 3 at ${Math.round(m.shareTop3)}% of the points` : null, m.foundAt != null ? `found at ${Math.round(m.foundAt)}%` : null].filter(Boolean).join(", ");
    return {
      id: `scan-delete|${d.scanId}|${d.at}`,
      at: d.at,
      kind: "checks" as const,
      who: whoOfActor(d.by),
      title: `Deleted ${m.imported ? "an imported" : "a"} map grid scan: ${d.keyword}`,
      detail: `${[day ? `the ${day} scan` : "a scan", grid, m.imported ? `imported (${m.source})` : null, m.baseline ? "it was the baseline" : null].filter(Boolean).join(", ")}${nums ? `. It had: ${nums}` : ""}. Deleted for good (its points are gone; this line stays).`,
      subject: { kind: "keyword" as const, value: d.keyword },
      source: "market-scan-delete",
    };
  });
}

/**
 * Money spent on this client, one entry per run: what was bought, who asked, the balance before and after. A run already counted on a check
 * (`used`), or a map grid run whose scan is listed with its cost, is left out: it is the same record.
 */
export function entriesFromSpend(runs: readonly SpendRunIn[], o: { used?: ReadonlySet<string>; scans?: readonly ScanIn[] } = {}): ChangeEntry[] {
  const out: ChangeEntry[] = [];
  for (const r of runs) {
    if (!(r.charged > 0)) continue;
    if (o.used?.has(r.id)) continue;
    if (r.feature === "map-grid" && (o.scans ?? []).some((s) => s.startedAt >= r.startedAt - 120_000 && s.startedAt <= (r.endedAt ?? r.startedAt) + 120_000)) continue;
    out.push({
      id: `spend|${r.id}`,
      at: r.endedAt ?? r.startedAt,
      kind: "spend",
      who: whoOfSpend(r.source),
      whoDetail: sourceText(r.source, r.sourceDetail),
      title: `Paid: ${r.label || featureName(r.feature)}`,
      detail: [featureName(r.feature), r.calls ? `${r.calls} call${r.calls === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · "),
      cost: { usd: r.charged, balanceBefore: r.balanceBefore ?? null, balanceAfter: r.balanceAfter ?? null },
      source: "spend",
    });
  }
  return out;
}

// --- imports, profile changes, page changes, patches ----------------------------------------------------------------------------------

export function entriesFromImports(imports: readonly ImportIn[]): ChangeEntry[] {
  return imports.map((i) => ({
    id: `imp|${i.id}`,
    at: i.at,
    kind: "imports" as const,
    who: whoOfSource(i.source === "file" ? "manual" : i.source),
    title: `Imported ${i.competitor ? `${i.competitor}'s ` : ""}${i.tool} ${i.report}${i.rows != null ? `: ${i.rows} rows` : ""}`,
    ...(i.fileName ? { detail: `File: ${i.fileName}` } : {}),
    source: "market-import",
  }));
}

/** The client's own Business Profile changes RankLens saw on a read (a competitor's are not this client's). Nobody here did them: "seen". */
export function entriesFromGbp(events: readonly GbpEventIn[]): ChangeEntry[] {
  return events
    .filter((g) => g.kind.startsWith("gbp_") && g.detail?.you)
    .map((g) => ({ id: `gbp|${g.id}`, at: g.at, kind: "gbp" as const, who: "seen" as const, title: `Business Profile: ${g.summary}`, source: "gbp-read" }));
}

/** Changes the weekly page watch saw on the client's pages: one entry per page per read, with each field before → after. */
export function entriesFromPageChanges(changes: readonly PageChangeIn[]): ChangeEntry[] {
  const byPage = new Map<string, PageChangeIn[]>();
  for (const c of changes) byPage.set(`${c.url}|${c.at}`, [...(byPage.get(`${c.url}|${c.at}`) ?? []), c]);
  const clip = (s: string | null) => (s == null || s === "" ? "—" : s.length > 120 ? `${s.slice(0, 119)}…` : s);
  return [...byPage.values()].map((list) => ({
    id: `pw|${list[0].id}`,
    at: list[0].at,
    kind: "site" as const,
    who: "seen" as const,
    title: `Page changed: ${shortUrl(list[0].url)}`,
    detail: list.length === 1 ? list[0].summary : `${list.length} things changed.`,
    changes: list.map((c) => ({ field: c.field, label: cap(c.field), from: clip(c.before), to: clip(c.after) })),
    subject: { kind: "page" as const, value: list[0].url },
    source: "page-watch",
  }));
}

/** Page patches LinkMap handed to the web team. */
export function entriesFromPatches(patches: readonly PatchIn[]): ChangeEntry[] {
  const out: ChangeEntry[] = [];
  for (const p of patches) {
    const at = Date.parse(p.handedOverAt);
    if (!Number.isFinite(at)) continue;
    const changes: FieldDiff[] = [];
    for (const k of ["content", "links"] as const) {
      const s = p.scores?.[k];
      if (s && (s.before != null || s.after != null)) changes.push({ field: `${k}Score`, label: `${cap(k)} score`, from: s.before == null ? "—" : String(s.before), to: s.after == null ? "—" : String(s.after) });
    }
    out.push({
      id: `patch|${p.patchId}`,
      at,
      kind: "site",
      who: "linkmap",
      title: `Page patch handed over: ${p.summary.length > 160 ? `${p.summary.slice(0, 159)}…` : p.summary}`,
      ...(changes.length ? { changes } : {}),
      subject: { kind: "page", value: p.page },
      source: "linkmap-patch",
    });
  }
  return out;
}

// --- the merge ------------------------------------------------------------------------------------------------------------------------

/** Every source of one client as one list, newest first, no record twice. */
export function buildChangeLog(s: LogSources): ChangeEntry[] {
  const activity = entriesFromActivity(s.activity ?? [], { projectId: s.projectId, tz: s.tz });
  const covered = new Set<string>();
  for (const r of s.activity ?? []) if (!r.projectId || r.projectId === s.projectId) covered.add(`${r.table}|${r.key}`);
  const records = entriesFromRecords(s.records ?? {}, { projectId: s.projectId, tz: s.tz, covered });
  const runs = s.spend ?? [];
  const checks = entriesFromChecks(s.checks ?? [], runs);
  const scans = entriesFromScans(s.scans ?? []);
  const jobs = entriesFromSerpJobs(s.serpJobs ?? [], runs.filter((r) => !checks.used.has(r.id)));
  const spend = entriesFromSpend(runs, { used: new Set([...checks.used, ...jobs.used]), scans: s.scans });
  const all = [
    ...activity,
    ...records,
    ...checks.entries,
    ...jobs.entries,
    ...scans,
    ...entriesFromScanAsides(s.scanAsides ?? []),
    ...entriesFromCheckAsides(s.checkAsides ?? []),
    ...entriesFromScanDeletes(s.scanDeletes ?? [], s.tz),
    ...spend,
    ...entriesFromImports(s.imports ?? []),
    ...entriesFromGbp(s.gbpEvents ?? []),
    ...entriesFromPageChanges(s.pageChanges ?? []),
    ...entriesFromPatches(s.patches ?? []),
  ];
  for (const e of all) e.chart = chartFor(e, s.tz);
  return sortEntries(all);
}
