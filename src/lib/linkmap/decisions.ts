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
import { foldKey } from "../gsc/pageWindows.ts";
import type { WorkItem } from "../work/types.ts";

export const PLAN_ANCHOR_TYPE_LIST = ["branded", "partial", "exact", "naked", "generic"] as const;
export type DecisionAnchorType = (typeof PLAN_ANCHOR_TYPE_LIST)[number];

/** A field of the kit and Link Plan item a suggestion can set. */
export type ApplyField = "anchorText" | "anchorType" | "targetPage";
export interface ApplyChange {
  field: ApplyField;
  value: string;
}

/** What a draft is for (contract §13.6). An unknown `for` is kept as text. */
export const DRAFT_FOR = ["title", "meta", "h1", "section", "faq", "schema", "heading", "first_line", "mention", "alt", "image_filename"] as const;
export const DRAFT_TEXT_CAP = 20_000;

/** An AI draft of a page change (§13.6): shown on the card and copied into the work item's notes. RankLens never applies it to the site. */
export interface Draft {
  text: string;
  format: "html" | "markdown" | "plain";
  for: string;
  /** The current text on the page, when LinkMap read it. */
  before?: string;
  /** The facts the draft is built on, and where each came from. */
  factsUsed?: { label: string; value: string; from: string }[];
  gate?: "PASS" | "WARN";
  /** The text was longer than 20,000 characters and was cut. */
  truncated?: boolean;
}

/** backlink-redirect (§13.5): a link that reaches the page through a redirect. */
export interface RedirectFacts {
  from: string;
  hops: number | null;
  finalStatus: number | null;
  referringDomains: number | null;
  /** The proposed one-hop https target. */
  target: string | null;
}

export interface Decision {
  /** Stable: the same suggestion on the same record is always the same key, so adding twice adds nothing. */
  key: string;
  kind: "suggestion" | "page-change" | "gbp";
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
  /** Page changes (§13.5): a stable subject LinkMap sends when its wording carries live counts; the key is made from it instead of the words. */
  subject?: string;
  /** page-role: the pages the owner chooses between. No default, so it is never applied: "Add to Work Plan" records the choice. */
  options?: { page: string; label: string }[];
  /** backlink-redirect: the redirect the links go through. */
  redirect?: RedirectFacts;
  /** An AI draft of the fix (§13.6). */
  draft?: Draft;
  /** gbp (§14.3): Jev's one typed answer for one gap item: add | maybe | skip (category, service, attribute), needs-page | gbp-entry-only | nothing (a service with no page). RankLens only records it. */
  answer?: string;
  /** gbp: how sure the answer is, 0–1 (an estimate). */
  confidence?: number;
  /** gbp: only the owner decides. Claude (the MCP) lists these and never acts on them; nothing changes on the profile without the owner's click, and RankLens never writes to a profile. */
  ownerOnly?: boolean;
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

/**
 * The Work Plan kind of a business-profile decision (§14.3): a category, a service (a GBP service entry, or a new page for it when Jev
 * answered needs-page), an attribute, and the rest of the profile's information (posts, photos, reviews, hours).
 */
export function gmbKindOf(type: string | undefined, answer?: string): string {
  const t = (type ?? "").toLowerCase();
  if (/categor/.test(t)) return "gmb-categories";
  if (/service/.test(t)) return /needs?-?\s?page/i.test(answer ?? "") ? "service-page" : "gmb-services";
  if (/post/.test(t)) return "gmb-post";
  if (/photo|image/.test(t)) return "gmb-photos";
  if (/review/.test(t)) return "gmb-reviews";
  return "gmb-hours"; // hours, attributes, anything else about the profile's information
}

/** Work Plan kind for a page change type. */
export function workKindOfChange(type: string | undefined): string {
  switch ((type ?? "").toLowerCase()) {
    case "backlink-redirect":
      return "redirect";
    case "technical":
      return "indexing";
    case "page-role":
      return "copy";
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

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A change's draft as stored with the decision, or undefined when it has none (or none with text). */
export function draftOf(v: unknown): Draft | undefined {
  if (!isRec(v) || typeof v.text !== "string" || !v.text.trim()) return undefined;
  const text = v.text.trim();
  const f = v.format;
  const format: Draft["format"] = f === "html" || f === "markdown" || f === "plain" ? f : "plain";
  const gate = v.gate;
  const facts = arr(v.factsUsed)
    .filter(isRec)
    .map((f) => ({ label: str(f.label, 200), value: str(f.value, 600), from: str(f.from, 600) }))
    .filter((f) => f.label || f.value)
    .slice(0, 30);
  const before = typeof v.before === "string" && v.before.trim() ? v.before.trim().slice(0, DRAFT_TEXT_CAP) : undefined;
  return {
    text: text.slice(0, DRAFT_TEXT_CAP),
    format,
    for: str(v.for, 40) || "section",
    ...(before ? { before } : {}),
    ...(facts.length ? { factsUsed: facts } : {}),
    ...(gate === "PASS" || gate === "WARN" ? { gate } : {}),
    ...(text.length > DRAFT_TEXT_CAP ? { truncated: true } : {}),
  };
}

/** A page change's key (§8, §13.5): from its stable `subject` when LinkMap sends one, else from its words. */
export const pageChangeKey = (pageKey: string, keyword: string, type: string | undefined, what: string, subject?: string) => `lmd:p:${pageKey}:${keyword}:${textHash(`${type ?? ""} ${subject || what}`)}`;

/** The site plan card (§10) that covers an old address: its key, the dedupe key of the work item its approval makes. */
export const sitePlanKeyOf = (url: string): string | null => {
  const k = foldKey(url);
  return k ? `siteplan|${k}` : null;
};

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
    } else if (r.kind === "gbp_decide") {
      // Business-profile decisions by Jev (§14.3), one subject per main keyword. OWNER ONLY: a card the owner reads and adds to the Work Plan
      // (a `gmb-*` item) or dismisses; RankLens never changes a profile. The key comes from the type and subject, so a changed answer or
      // wording is still the same card.
      const keyword = parts[2] ?? "";
      for (const x0 of arr(r.payload.decisions)) {
        if (!isRec(x0)) continue;
        const type = str(x0.type, 40).toLowerCase();
        const subject = str(x0.subject, 400);
        const answer = str(x0.answer, 400);
        // `reason` (a fixed list) is the contract's word; `why` is accepted too.
        const why = str(x0.reason, 600) || str(x0.why, 2000);
        const conf = typeof x0.confidence === "number" && Number.isFinite(x0.confidence) ? Math.min(1, Math.max(0, x0.confidence)) : undefined;
        if (!type || !subject || !answer || withheld(subject) || withheld(answer) || withheld(why) || NO_ANSWER.test(answer)) continue;
        const given = (typeof x0.given === "string" ? [x0.given] : arr(x0.given)).map((g) => str(g, 1000)).filter((g) => g && !withheld(g)).slice(0, 20);
        out.push({
          key: `lmd:g:${keyword}:${textHash(`${type} ${subject}`)}`,
          kind: "gbp",
          projectId,
          what: `Google Business Profile, ${type}: ${subject} (${answer})`,
          why,
          changeType: type,
          subject,
          answer,
          ...(conf != null ? { confidence: conf } : {}),
          keyword: keyword || undefined,
          evidence: given,
          ownerOnly: true,
          apply: [],
          scoredAt: r.scoredAt,
          stale,
          current,
        });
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
        const subject = str(c0.subject, 2000) || undefined;
        const extra: Partial<Decision> = {};
        if (subject && !withheld(subject)) extra.subject = subject;
        if (type === "page-role") {
          // Only pages on the client's own site can be chosen; none is preselected.
          const seen = new Set<string>();
          extra.options = arr(c0.options)
            .filter(isRec)
            .map((o) => ({ page: ownPage(str(o.page, 2000), opts.domain) ?? "", label: str(o.label, 200) }))
            .filter((o) => o.page && !withheld(o.label) && !seen.has(o.page) && !!seen.add(o.page))
            .map((o) => ({ page: o.page, label: o.label || o.page }))
            .slice(0, 10);
        }
        if (type === "backlink-redirect") {
          const from = str(c0.from, 2000) || subject || "";
          if (from && !withheld(from)) extra.redirect = { from, hops: num(c0.hops), finalStatus: num(c0.finalStatus), referringDomains: num(c0.referringDomains), target: str(c0.target, 2000) || null };
        }
        const draft = draftOf(c0.draft);
        if (draft && !withheld(draft.text)) extra.draft = draft;
        out.push({ key: pageChangeKey(pageKey, keyword, type, what, extra.subject), kind: "page-change", projectId, what, why: str(c0.why), changeType: type, pageUrl, keyword: keyword || undefined, evidence, ...extra, apply: [], scoredAt: r.scoredAt, stale, current });
      }
    }
  }
  return out.sort((a, b) => b.scoredAt - a.scoredAt || a.key.localeCompare(b.key));
}

/** A plain "no" is an answer, not work: no card. */
const NO_ANSWER = /^(no|nothing|skip|none)\b/i;

export type DecisionState = "pending" | "added" | "applied" | "dismissed" | "approved" | "rejected";

/**
 * Where each decision stands: dismissed/applied from the stored rows, added from the Work Plan (by dedupeKey). A backlink-redirect whose old
 * address a site plan card already covers (§10: approved, or in the Work Plan) counts as added there (`coveredBy: "site-plan"`), so the
 * same redirect never becomes a second work item.
 */
export function stateOf(
  d: Decision,
  rows: readonly DecisionRow[],
  work: readonly Pick<WorkItem, "projectId" | "dedupeKey" | "id">[],
): { state: DecisionState; workItemId?: string; coveredBy?: "site-plan"; at?: number } {
  const row = rows.find((r) => r.projectId === d.projectId && r.key === d.key);
  if (row) return { state: row.state, at: row.at };
  const w = work.find((x) => x.projectId === d.projectId && x.dedupeKey === d.key);
  if (w) return { state: "added", workItemId: w.id };
  const ck = d.changeType === "backlink-redirect" && d.redirect ? sitePlanKeyOf(d.redirect.from) : null;
  if (ck) {
    const sw = work.find((x) => x.projectId === d.projectId && x.dedupeKey === ck);
    if (sw) return { state: "added", workItemId: sw.id, coveredBy: "site-plan" };
    const sr = rows.find((r) => r.projectId === d.projectId && r.key === ck && r.state === "approved");
    if (sr) return { state: "added", coveredBy: "site-plan", at: sr.at };
  }
  return { state: "pending" };
}

export function pendingDecisions(all: readonly Decision[], rows: readonly DecisionRow[], work: readonly Pick<WorkItem, "projectId" | "dedupeKey" | "id">[]): Decision[] {
  return all.filter((d) => stateOf(d, rows, work).state === "pending");
}

/** Why "Add to Work Plan" needs something first (a page-role choice), or null. */
export function addProblem(d: Decision, choice?: string): string | null {
  if (d.changeType !== "page-role") return null;
  if (!d.options?.length) return "LinkMap gave no pages of this site to choose from. Dismiss it, or ask LinkMap again.";
  if (!choice) return "Choose which page should rank first.";
  if (!d.options.some((o) => o.page === choice)) return "That page isn't one of the choices LinkMap gave.";
  return null;
}

/** A draft as work item notes: what it is for, the text, what it replaces and the facts it used. */
function draftNotes(x: Draft): string {
  const facts = x.factsUsed?.length ? `Facts used: ${x.factsUsed.map((f) => `${f.label}: ${f.value}${f.from ? ` (${f.from})` : ""}`).join("; ")}` : "";
  return [
    `Draft from LinkMap (${x.for.replace(/_/g, " ")}, ${x.format}${x.gate ? `, ${x.gate}` : ""}). Never applied to the site by RankLens: review it, then make the change yourself.`,
    x.before ? `Now on the page:\n${x.before}` : "",
    `Draft:\n${x.text}${x.truncated ? "\n[cut at 20,000 characters]" : ""}`,
    facts,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * The Work Plan item adding a decision creates: its reason, evidence, page, keyword, the LinkMap mark and the dedupe key. A page-role
 * decision names the page the owner chose (`choice`, one of its options: addProblem says why not); a draft is copied into the notes.
 */
export function workInputOf(d: Decision, target?: { pageUrl?: string }, o: { choice?: string } = {}): {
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
  const chosen = d.changeType === "page-role" && o.choice && d.options?.some((x) => x.page === o.choice) ? o.choice : undefined;
  const page = chosen ?? (d.kind === "page-change" ? d.pageUrl : target?.pageUrl);
  const kind = d.kind === "page-change" ? workKindOfChange(d.changeType) : d.kind === "gbp" ? gmbKindOf(d.changeType, d.answer) : "link-purchase";
  const title = (chosen ? `LinkMap: ${d.what} (chosen: ${pageLabel(chosen)})` : `LinkMap: ${d.what}`).slice(0, 280);
  const r = d.redirect;
  const lines = [
    d.why ? `Why: ${d.why}` : "",
    d.keyword ? `Keyword: ${d.keyword}` : "",
    chosen ? `The owner chose this page to rank: ${chosen} (of ${d.options!.map((x) => x.page).join(", ")})` : page ? `Page: ${page}` : "",
    r ? `Redirect: ${r.from}${r.hops != null ? `, ${r.hops} hop${r.hops === 1 ? "" : "s"}` : ""}${r.finalStatus != null ? `, ends in ${r.finalStatus}` : ""}${r.referringDomains != null ? `, ${r.referringDomains} linking site${r.referringDomains === 1 ? "" : "s"}` : ""}${r.target ? `; proposed one-hop target: ${r.target}` : ""}` : "",
    d.evidence.length && d.kind !== "gbp" ? `Seen on: ${d.evidence.join(", ")}` : "",
    d.kind === "gbp" ? "Owner only: an answer from LinkMap's business-profile check. RankLens never changes a Google Business Profile: make the change yourself in Google." : "",
    d.kind === "gbp" && d.answer ? `Answer: ${d.answer}${d.confidence != null ? ` (confidence ${Math.round(d.confidence * 100)}%, an estimate)` : ""}` : "",
    d.kind === "gbp" && d.evidence.length ? `Given: ${d.evidence.join(" · ")}` : "",
    "From LinkMap (a suggestion and an estimate until \"Did it work?\" calibrates it).",
  ].filter(Boolean);
  const notes = lines.join("\n").slice(0, 3900);
  return {
    kind,
    title,
    subjectKind: page ? "page" : "site",
    subjectValue: page || undefined,
    notes: d.draft ? `${notes}\n\n${draftNotes(d.draft)}` : notes,
    evidence: d.evidence.length ? d.evidence.join(" ").slice(0, 900) : `LinkMap ${d.kind === "page-change" ? "page changes" : d.kind === "gbp" ? "business profile check" : "score"}, scored ${new Date(d.scoredAt).toISOString().slice(0, 10)}`,
    dedupeKey: d.key,
    source: "linkmap",
    keyword: d.keyword,
    reason: d.why,
    evidenceUrls: d.kind === "gbp" ? [] : d.evidence,
    clientLine: clientLineOf(d, page),
  };
}

/** The plain line a client reads once this is done ("Improved the ceramic coating page: …"). Checked by the hard-rule guard; the owner can edit it. */
export function clientLineOf(d: Decision, page?: string): string {
  if (d.kind === "gbp") return safeLine(`Updated your Google Business Profile (${d.changeType ?? "listing"}).`, "Updated your Google Business Profile.");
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
