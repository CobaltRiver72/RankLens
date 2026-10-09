// ---------------------------------------------------------------------------
// An issue's history (docs/ISSUES-HISTORY-PLAN.md §1): every change to the register, dated, kept for good.
//
// The server writes one row per change when a save lands (server/historyStore.mjs, table issue_event), from the issue's row before and after the
// save, so nothing depends on the app remembering to log. This file is the pure part: the event shape, the diff that makes events from a
// before and an after, the words for an event, and "what status was it on that day" read back from the events.
//
// Pure: no database, no network. The server, the MCP and the app load it (relative imports carry the .ts extension for Node's type stripping).
// ---------------------------------------------------------------------------

import { CATEGORY_LABEL, SEVERITY_LABEL, STATUS_LABEL, type Issue, type IssueCategory, type IssueSeverity, type IssueStatus } from "./model.ts";

export type IssueEventKind = "created" | "status" | "severity" | "category" | "verified" | "linked" | "unlinked" | "edited" | "count" | "found-again";

/** Where an event came from: the browser's save, the MCP's patch, the one-time backfill from today's rows, or from older backups. */
export type IssueEventSource = "app" | "mcp" | "backfill" | "backup";

export interface IssueEvent {
  id: string;
  issueId: string;
  /** The client (project) id. */
  client: string;
  /** Epoch ms; for a backfilled event, the day it was first seen at noon UTC. */
  at: number;
  /** yyyy-mm-dd (UTC). */
  day: string;
  /** "you", "claude", "linkmap", "check" (a check RankLens ran itself). */
  who: string;
  kind: IssueEventKind;
  /** The field, for a status, severity, category or edit. */
  field: string | null;
  before: string | null;
  after: string | null;
  note: string | null;
  source: IssueEventSource;
}

export const WHO_LABEL: Record<string, string> = { you: "You", claude: "Claude", linkmap: "LinkMap", check: "A check" };
export const whoLabel = (who: string) => WHO_LABEL[who] ?? who;

export const SOURCE_NOTE: Record<IssueEventSource, string> = {
  app: "",
  mcp: "",
  backfill: "from the register when history began",
  backup: "from backups",
};

/** Who made a change: the row's own `updatedBy` (or `createdBy` for a new one), else the caller's actor header, else you. */
export function whoOf(row: Pick<Issue, "createdBy" | "updatedBy">, created: boolean, actor?: string | null): string {
  const raw = String((created ? row.createdBy : row.updatedBy) ?? actor ?? "").trim().toLowerCase();
  if (!raw || raw === "operator" || raw === "you" || raw === "user") return "you";
  if (raw.includes("linkmap")) return "linkmap";
  if (/^(check|monitor|evidence|placement|scheduler|server)/.test(raw)) return "check";
  return raw.slice(0, 32);
}

const DAY = 86_400_000;
export const dayOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const noonOf = (day: string) => Date.parse(`${day}T12:00:00Z`);

const clip = (v: unknown, n = 300): string | null => {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v);
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/** The fields whose change is an "edited" event, with their words. */
export const EDIT_FIELDS: Record<string, string> = {
  title: "Title",
  url: "Page",
  subject: "Subject",
  evidence: "Evidence",
  evidencePath: "Evidence file",
  notes: "Notes",
  clientLine: "Line for the client",
};

export interface DiffContext {
  at: number;
  source: IssueEventSource;
  actor?: string | null;
  /** A fresh id for each event. */
  newId: () => string;
}

/**
 * The events a save made: a new row is "created"; an existing one gets one event per thing that changed (status, severity, category, a live
 * check, a work item linked or unlinked, an edited field). No change that matters, no event: only `updatedAt` moving is nothing.
 */
export function diffIssue(before: Issue | null | undefined, after: Issue, ctx: DiffContext): IssueEvent[] {
  const out: IssueEvent[] = [];
  const base = { issueId: after.id, client: after.projectId, at: ctx.at, day: dayOfMs(ctx.at), source: ctx.source };
  const push = (kind: IssueEventKind, o: { field?: string | null; before?: unknown; after?: unknown; note?: unknown }, created = false) =>
    out.push({ id: ctx.newId(), ...base, who: whoOf(after, created, ctx.actor), kind, field: o.field ?? null, before: clip(o.before), after: clip(o.after), note: clip(o.note), });
  if (!before) {
    push("created", { field: "status", after: after.status, note: after.title }, true);
    return out;
  }
  if (before.status !== after.status) push("status", { field: "status", before: before.status, after: after.status });
  if (before.severity !== after.severity) push("severity", { field: "severity", before: before.severity, after: after.severity });
  if (before.category !== after.category) push("category", { field: "category", before: before.category, after: after.category });
  if ((before.lastVerifiedAt ?? 0) !== (after.lastVerifiedAt ?? 0) || (before.verifiedHow ?? "") !== (after.verifiedHow ?? "")) {
    if (after.lastVerifiedAt || after.verifiedHow) push("verified", { field: "verifiedHow", before: before.verifiedHow, after: after.verifiedHow, note: after.status });
  }
  // A crawl's count of affected pages (issues from LinkMap's crawl): every change is a dated event, so 27 → 12 → 0 can be read back.
  if (after.count !== undefined && (before.count ?? null) !== after.count) push("count", { field: "count", before: before.count, after: after.count });
  const was = new Set(before.linkedWorkItemIds ?? []);
  const now = new Set(after.linkedWorkItemIds ?? []);
  for (const id of now) if (!was.has(id)) push("linked", { field: "linkedWorkItemIds", after: id });
  for (const id of was) if (!now.has(id)) push("unlinked", { field: "linkedWorkItemIds", before: id });
  // An issue a crawl keeps (it has a `rule`) rewrites its title and evidence at every crawl: the count event says what changed.
  const managed = !!after.rule;
  for (const f of Object.keys(EDIT_FIELDS)) {
    if (managed && (f === "title" || f === "evidence")) continue;
    const a = (before as unknown as Record<string, unknown>)[f] ?? "";
    const b = (after as unknown as Record<string, unknown>)[f] ?? "";
    if (a !== b) push("edited", { field: f, before: a, after: b });
  }
  return out;
}

/** An event in a plain sentence (the app's history list, the MCP's issue_history). */
export function eventLine(e: Pick<IssueEvent, "kind" | "field" | "before" | "after" | "note">): string {
  const status = (s: string | null) => (s && s in STATUS_LABEL ? STATUS_LABEL[s as IssueStatus] : (s ?? "—"));
  const severity = (s: string | null) => (s && s in SEVERITY_LABEL ? SEVERITY_LABEL[s as IssueSeverity] : (s ?? "—"));
  const category = (s: string | null) => (s && s in CATEGORY_LABEL ? CATEGORY_LABEL[s as IssueCategory] : (s ?? "—"));
  switch (e.kind) {
    case "created":
      return `Recorded as ${status(e.after)}${e.note ? `: ${e.note}` : ""}`;
    case "status":
      return `Status ${status(e.before)} → ${status(e.after)}`;
    case "severity":
      return `Severity ${severity(e.before)} → ${severity(e.after)}`;
    case "category":
      return `Category ${category(e.before)} → ${category(e.after)}`;
    case "verified":
      return `Checked on the live site${e.after ? `: ${e.after}` : ""}${e.note ? ` (now ${status(e.note)})` : ""}`;
    case "linked":
      return "A work item was linked to fix it";
    case "unlinked":
      return "A work item was unlinked";
    case "edited":
      return `${EDIT_FIELDS[e.field ?? ""] ?? e.field ?? "A field"} changed`;
    case "count":
      return `Pages affected ${e.before ?? "—"} → ${e.after ?? "—"}`;
    case "found-again":
      return `Found again by a crawl${e.note ? `: ${e.note}` : ""}`;
  }
}

/** Newest first, ties in the order they were made (a later one of the same save first). */
export const newestFirst = (a: Pick<IssueEvent, "at">, b: Pick<IssueEvent, "at">) => b.at - a.at;

/**
 * The day an issue was first fixed: its own `fixedOn`, else the first "status → fixed" event. Null when it never was.
 */
export function fixedDay(issue: Pick<Issue, "id" | "fixedOn">, events: readonly IssueEvent[]): string | null {
  if (issue.fixedOn) return issue.fixedOn;
  const hit = events.filter((e) => e.issueId === issue.id && e.kind === "status" && e.after === "fixed").sort((a, b) => a.at - b.at)[0];
  return hit?.day ?? null;
}

/** The day an issue was set aside (won't fix), by the same rule. */
export function setAsideDay(issue: Pick<Issue, "id" | "status" | "setAsideOn">, events: readonly IssueEvent[]): string | null {
  if (issue.setAsideOn) return issue.setAsideOn;
  const hit = events.filter((e) => e.issueId === issue.id && e.kind === "status" && e.after === "wontfix").sort((a, b) => b.at - a.at)[0];
  return hit?.day ?? null;
}

/**
 * What an issue's status was at the end of `day`, read from its events: null before it existed. With no event on record for it, today's status
 * stands (unless its own `statusChangedOn` is after the day, when it was still open): never a guess dressed up as a record.
 */
export function statusOn(issue: Issue, events: readonly IssueEvent[], day: string): IssueStatus | null {
  if (issue.firstSeen > day) return null;
  const mine = events.filter((e) => e.issueId === issue.id).sort((a, b) => a.at - b.at);
  const statusEvents = mine.filter((e) => e.kind === "status" || e.kind === "created");
  if (!statusEvents.length) return issue.statusChangedOn && issue.statusChangedOn > day ? "open" : issue.status;
  const first = statusEvents[0];
  let cur: IssueStatus = (first.kind === "created" ? first.after : first.before) as IssueStatus;
  if (!(cur in STATUS_LABEL)) cur = "open";
  for (const e of statusEvents) {
    if (e.day > day) break;
    if (e.after && e.after in STATUS_LABEL) cur = e.after as IssueStatus;
  }
  return cur;
}

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

// --- the one-time backfill ----------------------------------------------------------------------------------------------------------

/** A copy of the issue register as one backup held it. */
export interface IssueSnapshot {
  /** The day of the backup (yyyy-mm-dd). */
  day: string;
  issues: readonly Issue[];
}

/**
 * Events for what happened before history began (docs/ISSUES-HISTORY-PLAN.md §1, "Backfill once"). Every issue gets a "created" event on
 * its `firstSeen`. Then its states are walked in time order (each backup that holds it, then today's row): where two neighbours differ, the
 * differences are events. They are dated the issue's own date for its status when that falls between the two copies (fixedOn, setAsideOn,
 * statusChangedOn), else the day of the later copy, because that is when the change was first seen; those from a backup are marked
 * "from backups". With no backups the only thing known is today's row. Ids are made from what happened, so running it twice stores nothing new.
 * `liveIssueIds`: issues whose later changes were already recorded as they happened (they are walked only as far as the newest backup).
 */
export function backfillEvents(current: readonly Issue[], snapshots: readonly IssueSnapshot[], today: string, o: { liveIssueIds?: ReadonlySet<string> } = {}): IssueEvent[] {
  const out: IssueEvent[] = [];
  const ordered = [...snapshots].sort((a, b) => a.day.localeCompare(b.day));
  const stamp = (e: IssueEvent): IssueEvent => ({ ...e, id: `bf|${e.issueId}|${e.at}|${e.kind}|${e.field ?? ""}|${e.after ?? e.before ?? ""}` });
  const newId = () => "";
  const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  for (const now of current) {
    const foundOn = isDay(now.firstSeen) ? now.firstSeen : dayOfMs(now.createdAt);
    const createdAt = noonOf(foundOn);
    out.push(stamp({ id: "", issueId: now.id, client: now.projectId, at: createdAt, day: foundOn, who: whoOf(now, true), kind: "created", field: "status", before: null, after: "open", note: clip(now.title), source: "backfill" }));
    const copies: { day: string; row: Issue; source: IssueEventSource }[] = [];
    for (const s of ordered) {
      const row = s.issues.find((i) => i.id === now.id);
      if (row) copies.push({ day: s.day, row, source: "backup" });
    }
    copies.push({ day: today, row: now, source: "backfill" });
    // As it was when found: open, nothing linked, never checked.
    let prev: Issue = { ...copies[0].row, status: "open", linkedWorkItemIds: [], lastVerifiedAt: undefined, verifiedHow: undefined };
    let prevDay = foundOn;
    for (const c of copies) {
      // An issue that already has changes recorded live is not walked on to today's row: those changes are the record.
      if (c.source === "backfill" && o.liveIssueIds?.has(now.id)) continue;
      const own = [c.row.fixedOn, c.row.setAsideOn, c.row.statusChangedOn].filter(isDay).sort().pop();
      const day = own && own > prevDay && own <= c.day ? own : c.day < foundOn ? foundOn : c.day;
      for (const e of diffIssue(prev, c.row, { at: noonOf(day), source: c.source, actor: null, newId })) out.push(stamp(e));
      prev = c.row;
      prevDay = day;
    }
  }
  return out;
}
