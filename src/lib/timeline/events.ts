// ---------------------------------------------------------------------------
// One timeline of everything done and everything that moved (docs/DATA-PLAN.md §4, §5.6).
//
// Every dated thing on a client — a link that went live or was lost, a change found on a page by the page watch, a piece of work
// marked done, a change in the client's Google Business Profile, a Google update, a change someone logged by hand — becomes a
// TimelineEvent. The timeline chart draws them as markers; "Did it work?" lines the same events up beside a result as "also in the
// window". Nothing is stored here: events are built from the records that already exist.
//
// Pure and erasable TypeScript only: the app, the server (server/learnData.mjs) and the MCP load it.
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";
import { changeKindLabel } from "./changeKinds.ts";
import { fmtRange } from "../ui/format.ts";

export type EventSource = "logged" | "page-watch" | "work" | "link" | "gbp" | "google-update" | "issue" | "patch";

export const SOURCE_LABEL: Record<EventSource, string> = {
  logged: "Logged change",
  "page-watch": "Page change seen",
  work: "Work done",
  link: "Link",
  gbp: "Google Business Profile",
  "google-update": "Google update",
  issue: "Site issue",
  patch: "Page patch handed over",
};

export type Subject = { kind: "site" } | { kind: "page"; value: string } | { kind: "keyword"; value: string };

export interface TimelineEvent {
  /** Stable across reads: built from the record's own id. */
  id: string;
  /** yyyy-mm-dd */
  day: string;
  source: EventSource;
  /** The kind of change: title, meta, content, schema, internal-links, gbp, technical, other, link-live, link-lost, work kind, … */
  kind: string;
  title: string;
  detail?: string;
  before?: string | null;
  after?: string | null;
  url?: string;
  keywords?: string[];
  subject: Subject;
  /** up = something good happened (a link went live), down = something bad (a link was lost); neutral otherwise. */
  tone: "up" | "down" | "neutral";
  /** The record behind it, to open it. */
  ref?: { annotationId?: string; workItemId?: string; linkId?: string; changeId?: string; updateName?: string; patchId?: string };
}

// --- inputs: only the fields read, so the app's rows, the vault's rows and a test's rows all fit ------------------------------------

export interface AnnotationIn {
  id: string;
  projectId: string;
  date: string;
  kind: string;
  label: string;
  url?: string;
  keywords?: string[];
  note?: string;
  source?: string;
}
export interface WorkIn {
  id: string;
  projectId: string;
  kind: string;
  title: string;
  status: string;
  subjectKind?: string;
  subjectValue?: string;
  doneOn?: string;
}
export interface LinkIn {
  id: string;
  projectId: string;
  targetPage: string;
  anchorText?: string;
  vendorDomain?: string;
  liveUrl?: string;
  status: string;
  liveAt?: string;
  lostAt?: number;
}
export interface GoogleUpdateIn {
  id?: string;
  name: string;
  date: string;
  endDate?: string;
  sourceUrl?: string;
}
export interface PageChangeIn {
  id: string;
  url: string;
  at: number;
  day: string;
  field: string;
  kind: string;
  before: string | null;
  after: string | null;
  summary: string;
}
export interface GbpEventIn {
  id: string;
  kind: string;
  at: number;
  day: string;
  summary: string;
  who?: string;
  detail?: { you?: boolean } | null;
}

/** A page patch LinkMap handed to the web team (contract §15.4), as the market store keeps it. */
export interface PatchIn {
  patchId: string;
  page: string;
  /** ISO time the patch was handed over. */
  handedOverAt: string;
  summary: string;
  changes?: readonly { type: string; what: string }[];
  scores?: { content?: { before: number | null; after: number | null }; links?: { before: number | null; after: number | null } } | null;
  keyword?: string | null;
  version?: string | null;
  layer?: string | null;
}

export interface EventSources {
  projectId: string;
  annotations?: readonly AnnotationIn[];
  workItems?: readonly WorkIn[];
  linkItems?: readonly LinkIn[];
  googleUpdates?: readonly GoogleUpdateIn[];
  pageChanges?: readonly PageChangeIn[];
  gbpEvents?: readonly GbpEventIn[];
  patches?: readonly PatchIn[];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayOfMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const hostOf = (u?: string) => {
  try {
    return u ? new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, "") : "";
  } catch {
    return String(u ?? "").slice(0, 60);
  }
};
const pathOf = (u?: string) => {
  try {
    if (!u) return "";
    const p = new URL(u.includes("://") ? u : `https://${u}`);
    return p.pathname === "/" ? p.hostname.replace(/^www\./, "") : p.pathname;
  } catch {
    return String(u ?? "").slice(0, 60);
  }
};

function subjectOf(kind: string | undefined, value: string | undefined): Subject {
  if (kind === "page" && value) return { kind: "page", value };
  if (kind === "keyword" && value) return { kind: "keyword", value };
  return { kind: "site" };
}

/** Every event of one client from its records, oldest first. */
export function buildEvents(s: EventSources): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  const push = (e: TimelineEvent) => {
    if (DAY_RE.test(e.day)) out.push(e);
  };

  // A link going live writes an annotation too (lib/placement/results.ts, `ann|link-live|<item>`): the Link Plan's own event below is the
  // same link, so the annotation is left out, or every live link was on the timeline (and in the playbook) twice.
  const linkEvents = new Set((s.linkItems ?? []).filter((l) => l.projectId === s.projectId && l.liveAt).map((l) => `ann|link-live|${l.id}`));
  for (const a of s.annotations ?? []) {
    if (a.projectId !== s.projectId || linkEvents.has(a.id)) continue;
    const update = a.kind === "algorithm-update";
    const subject: Subject = a.url ? { kind: "page", value: a.url } : a.keywords?.length === 1 ? { kind: "keyword", value: a.keywords[0] } : { kind: "site" };
    push({
      id: `an|${a.id}`,
      day: a.date,
      source: update ? "google-update" : "logged",
      kind: a.kind,
      title: a.label,
      ...(a.note ? { detail: a.note } : {}),
      ...(a.url ? { url: a.url } : {}),
      ...(a.keywords?.length ? { keywords: a.keywords } : {}),
      subject,
      tone: "neutral",
      ref: { annotationId: a.id },
    });
  }

  for (const w of s.workItems ?? []) {
    if (w.projectId !== s.projectId || w.status !== "done" || !w.doneOn) continue;
    push({ id: `wk|${w.id}`, day: w.doneOn, source: "work", kind: w.kind, title: w.title, detail: `Work done: ${changeKindLabel(w.kind)}`, ...(w.subjectKind === "page" && w.subjectValue ? { url: w.subjectValue } : {}), ...(w.subjectKind === "keyword" && w.subjectValue ? { keywords: [w.subjectValue] } : {}), subject: subjectOf(w.subjectKind, w.subjectValue), tone: "neutral", ref: { workItemId: w.id } });
  }

  for (const l of s.linkItems ?? []) {
    if (l.projectId !== s.projectId) continue;
    const from = hostOf(l.vendorDomain || l.liveUrl) || "a site";
    const to = pathOf(l.targetPage);
    if (l.liveAt && DAY_RE.test(l.liveAt)) {
      push({ id: `lk|${l.id}|live`, day: l.liveAt, source: "link", kind: "link-live", title: `Link live from ${from} to ${to}`, ...(l.anchorText ? { detail: `Anchor: ${l.anchorText}` } : {}), url: l.targetPage, subject: { kind: "page", value: l.targetPage }, tone: "up", ref: { linkId: l.id } });
    }
    if (l.lostAt) {
      push({ id: `lk|${l.id}|lost`, day: dayOfMs(l.lostAt), source: "link", kind: "link-lost", title: `Link lost: ${from} no longer links to ${to}`, url: l.targetPage, subject: { kind: "page", value: l.targetPage }, tone: "down", ref: { linkId: l.id } });
    }
  }

  for (const c of s.pageChanges ?? []) {
    push({ id: `pw|${c.id}`, day: c.day, source: "page-watch", kind: c.kind, title: c.summary, before: c.before, after: c.after, url: c.url, subject: { kind: "page", value: c.url }, tone: "neutral", ref: { changeId: c.id } });
  }

  for (const g of s.gbpEvents ?? []) {
    // Only the client's own profile: a competitor's changes are the market's, not something done.
    if (!g.kind.startsWith("gbp_") || !g.detail?.you) continue;
    push({ id: `gb|${g.id}`, day: g.day, source: "gbp", kind: g.kind, title: g.summary, subject: { kind: "site" }, tone: "neutral", ref: {} });
  }

  // A page patch handed to the web team is a change made to that page on that day: it reads like finished work ("Did it work?", the playbook).
  for (const pt of s.patches ?? []) {
    const day = String(pt.handedOverAt ?? "").slice(0, 10);
    const fmt = (which: "before" | "after"): string | null => {
      const parts: string[] = [];
      for (const k of ["content", "links"] as const) {
        const s = pt.scores?.[k];
        if (s && s[which] != null) parts.push(`${k} ${s[which]}`);
      }
      return parts.length ? parts.join(" · ") : null;
    };
    const kinds = [...new Set((pt.changes ?? []).map((c) => c.type))];
    push({
      id: `pp|${pt.patchId}`,
      day,
      source: "patch",
      kind: "page-patch",
      title: `Page patch handed over: ${pt.summary.length > 200 ? `${pt.summary.slice(0, 200)}…` : pt.summary}`,
      detail: [kinds.length ? `Changes: ${kinds.join(", ")}` : "", pt.version ? `Version: ${pt.version}` : "", pt.layer ? `Layer: ${pt.layer}` : ""].filter(Boolean).join(" · ") || undefined,
      before: fmt("before"),
      after: fmt("after"),
      url: pt.page,
      ...(pt.keyword ? { keywords: [pt.keyword] } : {}),
      subject: { kind: "page", value: pt.page },
      tone: "neutral",
      ref: { patchId: pt.patchId },
    });
  }

  for (const u of s.googleUpdates ?? []) {
    push({ id: `gu|${u.id ?? u.name}`, day: u.date, source: "google-update", kind: "algorithm-update", title: u.name, detail: u.endDate ? `Rollout ${fmtRange(u.date, u.endDate)}` : "Still rolling out", subject: { kind: "site" }, tone: "neutral", ref: { updateName: u.name }, ...(u.sourceUrl ? { url: u.sourceUrl } : {}) });
  }

  // The same Google update can be in the fleet list and logged as an annotation: one marker, the fleet's.
  const seen = new Set<string>();
  const dedup = out.filter((e) => {
    if (e.source !== "google-update") return true;
    const k = `${e.day}|${e.title.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return dedup.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}

// --- scope: the whole client, one page, or one keyword -------------------------------------------------------------------------

export type Scope = { kind: "site" } | { kind: "page"; value: string } | { kind: "keyword"; value: string };

export interface ScopeContext {
  /** keyword (lower case) → the page it is meant to win (a pageKey), from the tracked keywords. */
  keywordPage: ReadonlyMap<string, string>;
}

const kwKey = (k: string) => k.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * What a note or change is about, for reading its results (docs/PROMPT-TIMELINE-NOTES.md): a page (its address; the keywords it names ride
 * along), else the keywords it names (one: that keyword; several: those keywords, never the whole site), else the whole client.
 */
export type NoteScope = Scope | { kind: "keywords"; values: string[] };
export interface ResultScope {
  scope: NoteScope;
  /** Keywords a page note also names. */
  keywords?: string[];
}
export function eventScope(e: Pick<TimelineEvent, "subject" | "keywords">): ResultScope {
  const seen = new Set<string>();
  const kws: string[] = [];
  for (const k of e.keywords ?? []) {
    const key = kwKey(k);
    if (key && !seen.has(key)) {
      seen.add(key);
      kws.push(k.trim().replace(/\s+/g, " "));
    }
  }
  if (e.subject.kind === "page") return { scope: { kind: "page", value: e.subject.value }, ...(kws.length ? { keywords: kws } : {}) };
  if (kws.length === 1) return { scope: { kind: "keyword", value: kws[0] } };
  if (kws.length > 1) return { scope: { kind: "keywords", values: kws } };
  if (e.subject.kind === "keyword") return { scope: { kind: "keyword", value: e.subject.value } };
  return { scope: { kind: "site" } };
}

/** The tracked keywords' target pages as the context the scope check needs. */
export function scopeContext(tracked: readonly { query: string; pageUrl?: string; status?: string }[]): ScopeContext {
  const m = new Map<string, string>();
  for (const t of tracked) if (t.pageUrl && t.status !== "retired") m.set(kwKey(t.query), pageKey(t.pageUrl));
  return { keywordPage: m };
}

/**
 * Does the event bear on this scope? Site-wide events (a Google update, a profile change, work on the whole site) bear on every
 * scope. For a page: events on that page, or naming a keyword whose target page it is. For a keyword: events naming it, or on the
 * page it is meant to win.
 */
export function inScope(e: TimelineEvent, scope: Scope | { kind: "keywords"; values: string[] }, ctx: ScopeContext): boolean {
  if (scope.kind === "site") return true;
  if (scope.kind === "keywords") return scope.values.some((v) => inScope(e, { kind: "keyword", value: v }, ctx));
  if (e.subject.kind === "site" && !e.keywords?.length) return true;
  const kws = (e.keywords ?? []).map(kwKey);
  if (scope.kind === "page") {
    const p = pageKey(scope.value);
    if (e.subject.kind === "page" && pageKey(e.subject.value) === p) return true;
    if (e.url && pageKey(e.url) === p) return true;
    return kws.some((k) => ctx.keywordPage.get(k) === p);
  }
  const k = kwKey(scope.value);
  const target = ctx.keywordPage.get(k);
  if (kws.includes(k) || (e.subject.kind === "keyword" && kwKey(e.subject.value) === k)) return true;
  if (!target) return false;
  if (e.subject.kind === "page" && pageKey(e.subject.value) === target) return true;
  return !!e.url && pageKey(e.url) === target;
}

/** One day's events as one marker (a day with several things is one dot with a count). */
export interface Marker {
  day: string;
  events: TimelineEvent[];
  /** The source that gives the dot its colour: the most specific thing that day (a change you made over a Google update). */
  source: EventSource;
}

const PRIORITY: EventSource[] = ["logged", "work", "patch", "page-watch", "link", "issue", "gbp", "google-update"];
export function markersByDay(events: readonly TimelineEvent[]): Marker[] {
  const days = new Map<string, TimelineEvent[]>();
  for (const e of events) days.set(e.day, [...(days.get(e.day) ?? []), e]);
  return [...days.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, list]) => ({ day, events: list, source: PRIORITY.find((p) => list.some((e) => e.source === p)) ?? list[0].source }));
}

/** The events within `days` of a day (either side), other than the event itself: what else happened around it. */
export function eventsAround(events: readonly TimelineEvent[], day: string, days: number, exceptId?: string | readonly string[]): TimelineEvent[] {
  const t = Date.parse(`${day}T00:00:00Z`);
  const span = days * 86_400_000;
  const skip = new Set(Array.isArray(exceptId) ? exceptId : exceptId ? [exceptId] : []);
  return events.filter((e) => !skip.has(e.id) && Math.abs(Date.parse(`${e.day}T00:00:00Z`) - t) <= span);
}
