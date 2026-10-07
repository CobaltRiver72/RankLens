// ---------------------------------------------------------------------------
// Decisions: turning what LinkMap said into work the operator approves (docs/LINKMAP-API-CONTRACT.md §8).
//
// A result's suggestions (score_placement) and page changes (score_page) are SUGGESTIONS. This file turns each one into a
// decision with a stable key, says what applying it would change, and builds the Work Plan item adding it would create.
// Nothing here writes: the app and the MCP both call these and write only after the operator's click (or a dryRun-first call),
// so the two cannot disagree about a key, a mapping or a work item.
//
// Pure, no runtime imports except types: the MCP loads this file directly through Node's type stripping.
// ---------------------------------------------------------------------------

import { ruleBrokenBy } from "../placement/guards.ts";
import { pageLabel, safeLine } from "../report/evidence.ts";
import type { WorkItem } from "../work/types.ts";

export const PLAN_ANCHOR_TYPE_LIST = ["branded", "partial", "exact", "naked", "generic"] as const;
export type DecisionAnchorType = (typeof PLAN_ANCHOR_TYPE_LIST)[number];

/** A field of the kit and Link Plan item a suggestion can set. */
export type ApplyField = "anchorText" | "anchorType" | "targetPage";
export interface ApplyChange {
  field: ApplyField;
  value: string;
}

export interface Decision {
  /** Stable: the same suggestion on the same record is always the same key, so adding twice adds nothing. */
  key: string;
  kind: "suggestion" | "page-change";
  projectId: string;
  what: string;
  why: string;
  /** Page changes: section | mention | internal-link | title | h1 | schema. */
  changeType?: string;
  /** Suggestions: the Link Plan item. */
  itemId?: string;
  stage?: string;
  /** Page changes: the page and the keyword it should win. */
  pageUrl?: string;
  keyword?: string;
  evidence: string[];
  /** The kit / Link Plan fields it maps to, when it maps to any. Empty: "Add to Work Plan" only. */
  apply: ApplyChange[];
  scoredAt: number;
  /** The record changed since this was scored: shown, never applied or added. */
  stale: boolean;
  /** Known to be of the record as it is now (the result's `stale` is false). Unknown (null) is NOT current: it is never applied. */
  current: boolean;
}

/** A stored decision: what the operator did with it. "added" is derived from the Work Plan, not stored. */
export interface DecisionRow {
  id: string;
  projectId: string;
  key: string;
  /** dismissed / applied: suggestions and page changes. approved / rejected: a site plan's page (src/lib/siteplan/plan.ts), which the owner may flip. */
  state: "dismissed" | "applied" | "approved" | "rejected";
  at: number;
  by?: string;
  /** Site plan: a short signature of what was proposed when the owner answered; a changed proposal asks again. */
  sig?: string;
}
export const decisionRowId = (projectId: string, key: string) => `lmd|${projectId}|${key}`;

/** The result rows decisions are read from (the shape /api/linkmap/results returns). */
export interface ResultLike {
  kind: string;
  subjectKey: string;
  scoredAt: number;
  stale?: boolean | null;
  payload: unknown;
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 600): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** The guard (server/lmGuard.mjs) replaces a text that breaks a hard rule with a "[withheld: …]" notice: never a decision. */
const withheld = (s: string) => s.startsWith("[withheld");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The host of an address, lowercased, no "www." (null when it isn't one). */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * A target page as a full address on the client's own domain, or null: "/services/" becomes https://<domain>/services/; another
 * site (a rival's, or one with look-alike text) is refused; with no domain known nothing is accepted.
 */
export function ownPage(value: string, domain: string | undefined): string | null {
  const host = (domain ?? "").toLowerCase().replace(/^www\./, "");
  const v = value.trim();
  if (!host || !v) return null;
  if (/^\/(?!\/)\S*$/.test(v)) return `https://${host}${v}`;
  if (!/^https?:\/\/\S+$/.test(v)) return null;
  const h = hostOf(v);
  return h === host ? v : null;
}

/** Why a value can't be written to the plan or kit, or null: the hard rules and, for a target page, the client's domain. */
export function valueProblem(field: ApplyField, value: string, domain: string | undefined): string | null {
  if (value.startsWith("[withheld") || ruleBrokenBy(value)) return "That text breaks a RankLens rule, so it is not applied.";
  if (field === "targetPage" && !ownPage(value, domain)) return "A target page must be on this client's own site.";
  return null;
}

/** FNV-1a 32-bit over the normalised text: a short, stable id for "the same sentence". */
export function textHash(s: string): string {
  const t = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const QUOTE = `['"‘’“”«»]`;
const ARROW = `(?:→|->|=>|to|:)`;
const TYPE_ALT = PLAN_ANCHOR_TYPE_LIST.join("|");

/**
 * What a suggestion changes. An explicit `apply` from LinkMap wins (`[{field, value}]`, checked); otherwise the documented text
 * forms are read: "anchor → partial: 'ceramic coating in Naples'", "anchor → 'text'", "anchor type → exact",
 * "target page → https://…". Anything else maps to nothing and is only ever added to the Work Plan.
 */
export function applyOf(s: Record<string, unknown>, domain?: string): ApplyChange[] {
  const out: ApplyChange[] = [];
  const set = (field: ApplyField, value: string) => {
    let v = value.trim();
    if (!v || out.some((c) => c.field === field)) return;
    if (valueProblem(field, v, domain)) return;
    if (field === "targetPage") v = ownPage(v, domain)!;
    if (field === "anchorType" && !(PLAN_ANCHOR_TYPE_LIST as readonly string[]).includes(v.toLowerCase())) return;
    if (field === "anchorText" && v.length > 300) return;
    out.push({ field, value: field === "anchorType" ? v.toLowerCase() : v });
  };
  for (const a of arr(s.apply)) {
    if (!isRec(a)) continue;
    if (a.field === "anchorText" || a.field === "anchorType" || a.field === "targetPage") set(a.field, str(a.value, 2000));
  }
  if (out.length) return out;
  const what = str(s.what, 600);
  let m = new RegExp(`^anchor\\s*${ARROW}\\s*(${TYPE_ALT})\\s*:\\s*${QUOTE}(.+?)${QUOTE}\\s*\\.?$`, "i").exec(what);
  if (m) {
    set("anchorType", m[1]);
    set("anchorText", m[2]);
    return out;
  }
  m = new RegExp(`^anchor(?:\\s*text)?\\s*${ARROW}\\s*${QUOTE}(.+?)${QUOTE}\\s*\\.?$`, "i").exec(what);
  if (m) return set("anchorText", m[1]), out;
  m = new RegExp(`^anchor\\s*type\\s*${ARROW}\\s*(${TYPE_ALT})\\b\\.?$`, "i").exec(what);
  if (m) return set("anchorType", m[1]), out;
  m = /^(?:target(?:\s*page)?|link to)\s*(?:→|->|=>|to|:)\s*(\S+?)\.?$/i.exec(what);
  if (m) return set("targetPage", m[1]), out;
  return out;
}

/** Work Plan kind for a page change type. */
export function workKindOfChange(type: string | undefined): string {
  switch ((type ?? "").toLowerCase()) {
    case "internal-link":
      return "internal-links";
    case "title":
      return "title-meta";
    case "h1":
      return "headings";
    case "schema":
      return "schema";
    default:
      return "copy"; // section, mention, anything LinkMap adds later
  }
}

/** The decisions in a client's latest results, newest first. Only the newest result of each record counts. */
export function decisionsFromResults(projectId: string, results: readonly ResultLike[], opts: { domain?: string } = {}): Decision[] {
  const latest = new Map<string, ResultLike>();
  for (const r of results) {
    const cur = latest.get(r.subjectKey);
    if (!cur || r.scoredAt > cur.scoredAt) latest.set(r.subjectKey, r);
  }
  const out: Decision[] = [];
  for (const r of latest.values()) {
    if (!isRec(r.payload)) continue;
    const stale = r.stale === true;
    const current = r.stale === false;
    const parts = r.subjectKey.split("|");
    if (r.kind === "score_placement") {
      const itemId = parts[2];
      const stage = parts[3];
      if (!itemId) continue;
      for (const s0 of arr(r.payload.suggestions)) {
        if (!isRec(s0)) continue;
        const what = str(s0.what);
        if (!what || withheld(what) || withheld(str(s0.why))) continue;
        out.push({ key: `lmd:s:${itemId}:${textHash(what)}`, kind: "suggestion", projectId, what, why: str(s0.why), itemId, stage, evidence: [], apply: applyOf(s0, opts.domain), scoredAt: r.scoredAt, stale, current });
      }
    } else if (r.kind === "score_page") {
      const pageKey = parts[2];
      const keyword = parts[3] ?? "";
      if (!pageKey) continue;
      const pageUrl = str(r.payload.page, 2000) || pageKey;
      for (const c0 of arr(r.payload.changes)) {
        if (!isRec(c0)) continue;
        const what = str(c0.what);
        if (!what || withheld(what) || withheld(str(c0.why))) continue;
        const type = str(c0.type, 40).toLowerCase() || undefined;
        const evidence = arr(c0.evidence).map((e) => str(e, 2000)).filter(Boolean).slice(0, 10);
        out.push({ key: `lmd:p:${pageKey}:${keyword}:${textHash(`${type ?? ""} ${what}`)}`, kind: "page-change", projectId, what, why: str(c0.why), changeType: type, pageUrl, keyword: keyword || undefined, evidence, apply: [], scoredAt: r.scoredAt, stale, current });
      }
    }
  }
  return out.sort((a, b) => b.scoredAt - a.scoredAt || a.key.localeCompare(b.key));
}

export type DecisionState = "pending" | "added" | "applied" | "dismissed" | "approved" | "rejected";

/** Where each decision stands: dismissed/applied from the stored rows, added from the Work Plan (by dedupeKey). */
export function stateOf(d: Decision, rows: readonly DecisionRow[], work: readonly Pick<WorkItem, "projectId" | "dedupeKey" | "id">[]): { state: DecisionState; workItemId?: string } {
  const row = rows.find((r) => r.projectId === d.projectId && r.key === d.key);
  if (row) return { state: row.state };
  const w = work.find((x) => x.projectId === d.projectId && x.dedupeKey === d.key);
  return w ? { state: "added", workItemId: w.id } : { state: "pending" };
}

export function pendingDecisions(all: readonly Decision[], rows: readonly DecisionRow[], work: readonly Pick<WorkItem, "projectId" | "dedupeKey" | "id">[]): Decision[] {
  return all.filter((d) => stateOf(d, rows, work).state === "pending");
}

/** The Work Plan item adding a decision creates: its reason, evidence, page, keyword, the LinkMap mark and the dedupe key. */
export function workInputOf(d: Decision, target?: { pageUrl?: string }): {
  kind: string;
  title: string;
  subjectKind: "page" | "keyword" | "site";
  subjectValue?: string;
  notes: string;
  evidence?: string;
  dedupeKey: string;
  source: "linkmap";
  keyword?: string;
  reason: string;
  evidenceUrls: string[];
  clientLine: string;
} {
  const page = d.kind === "page-change" ? d.pageUrl : target?.pageUrl;
  const kind = d.kind === "page-change" ? workKindOfChange(d.changeType) : "link-purchase";
  const title = `LinkMap: ${d.what}`.slice(0, 280);
  const lines = [d.why ? `Why: ${d.why}` : "", d.keyword ? `Keyword: ${d.keyword}` : "", page ? `Page: ${page}` : "", d.evidence.length ? `Seen on: ${d.evidence.join(", ")}` : "", "From LinkMap (a suggestion and an estimate until \"Did it work?\" calibrates it)."].filter(Boolean);
  return {
    kind,
    title,
    subjectKind: page ? "page" : "site",
    subjectValue: page || undefined,
    notes: lines.join("\n").slice(0, 3900),
    evidence: d.evidence.length ? d.evidence.join(" ").slice(0, 900) : `LinkMap ${d.kind === "page-change" ? "page changes" : "score"}, scored ${new Date(d.scoredAt).toISOString().slice(0, 10)}`,
    dedupeKey: d.key,
    source: "linkmap",
    keyword: d.keyword,
    reason: d.why,
    evidenceUrls: d.evidence,
    clientLine: clientLineOf(d, page),
  };
}

/** The plain line a client reads once this is done ("Improved the ceramic coating page: …"). Checked by the hard-rule guard; the owner can edit it. */
export function clientLineOf(d: Decision, page?: string): string {
  const where = page ? (pageLabel(page) === "home" ? "your home page" : `your ${pageLabel(page)} page`) : "your site";
  const what = d.what.replace(/[.\s]+$/, "");
  const fallback = d.kind === "page-change" ? `Improved ${where}.` : `Improved how ${where} is linked to.`;
  return safeLine(d.kind === "page-change" ? `Improved ${where}: ${what.charAt(0).toLowerCase()}${what.slice(1)}.` : fallback, fallback);
}

/** The deterministic id of the work item a decision becomes, so two tabs or two machines make one row. */
export const workItemIdOf = (projectId: string, key: string) => `wi|lmd|${projectId}|${key}`;

export interface Planned {
  field: ApplyField;
  label: string;
  from: string;
  to: string;
}
const LABEL: Record<ApplyField, string> = { anchorText: "Anchor text", anchorType: "Anchor type", targetPage: "Target page" };

/** What applying would change on a Link Plan item (and so on its kit): only fields whose value really differs. */
export function applyPlan(d: Decision, item: { anchorText?: string; anchorType?: string; targetPage?: string } | undefined): Planned[] {
  if (!item) return [];
  return d.apply
    .map((c) => ({ field: c.field, label: LABEL[c.field], from: String(item[c.field] ?? ""), to: c.value }))
    .filter((p) => p.from.trim() !== p.to.trim());
}
