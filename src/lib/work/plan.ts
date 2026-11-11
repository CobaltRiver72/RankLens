// ---------------------------------------------------------------------------
// Draft a client's monthly Work Plan (roadmap §3.4).
//
// From what RankLens already knows — the last 28 days of Search Console against
// the 28 before, open issues, the sync alerts — propose next month's work, each
// item with the reason behind it and the numbers, e.g. "Refresh /ceramic-coating:
// clicks down 38% (112 → 69) vs the previous 28 days". The operator approves or
// edits: nothing here writes anything. A draft is a proposal, never a work item.
//
// Pure: no database, no network. The MCP (`draft_monthly_plan`) and the app both
// gather the inputs and call this.
//
// What it will NOT do: invent a number, propose work it can't give a reason for,
// or propose what is already planned or was done this month (those are listed as
// skipped, with why), or touch Search Console.
// ---------------------------------------------------------------------------

import { packageAllowsWebsite, type ClientPackage } from '../packages/model.ts';
import { pageKey } from "../rank/trackedPositions.ts";
import { OPEN_ISSUE_STATUSES } from "../issues/model.ts";
import { WORK_KIND_BY_KEY } from "./types.ts";

export interface PageRow {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}
export interface QueryRow {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  /** The page that ranks for it, when known. */
  page?: string;
  /** A brand search: never "striking distance". */
  branded?: boolean;
  /** false: the caller did not look up which page ranks for it (so "no page" means unknown, not "no page"). */
  lookedUp?: boolean;
}
export interface IssueLike {
  id: string;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  status: string;
  url?: string;
  category?: string;
  linkedWorkItemIds?: string[];
}
export interface PlanWork {
  id: string;
  kind: string;
  title: string;
  status: string;
  subjectKind: string;
  subjectValue?: string;
  plannedFor?: string;
  doneOn?: string;
  /** dedupeKey if the item came from one (ids derived from it carry it too). */
  dedupeKey?: string;
}
export interface AlertLike {
  kind: string;
  severity?: string;
  title: string;
  detail?: string;
}

export interface PlanInput {
  /** The month the plan is for, yyyy-mm. */
  month: string;
  today: string;
  /** For the evidence line, e.g. "2026-09-03 to 2026-09-30 vs the 28 days before". */
  periodLabel: string;
  pagesNow: readonly PageRow[];
  pagesPrev: readonly PageRow[];
  queriesNow: readonly QueryRow[];
  issues: readonly IssueLike[];
  work: readonly PlanWork[];
  alerts?: readonly AlertLike[];
  /** The month's link budget and what's committed, for a note (never a work item). */
  linkBudget?: { amount: number; committed: number; currency: string } | null;
  /** The most items in the draft (default 12). */
  maxItems?: number;
  clientPackage?: ClientPackage | null;
}

export type DraftSignal = "page-decline" | "striking-distance" | "low-ctr" | "issue" | "alert" | "recurring";

export interface DraftItem {
  packageId?:string;
  packageQuantity?:number;
  packageUnit?:string;
  /** A key from WORK_KINDS. */
  kind: string;
  title: string;
  subjectKind: "site" | "page" | "keyword" | "domain";
  subjectValue?: string;
  priority: "high" | "medium" | "low";
  plannedFor: string;
  /** Why, in words, with the numbers. */
  reason: string;
  /** Where the numbers come from. */
  evidence: string;
  signal: DraftSignal;
  /** Stable: proposing the same thing again, or writing it twice, lands on the same item. */
  dedupeKey: string;
  /** For ordering inside a priority: the clicks or impressions at stake. */
  score: number;
  /** The issue this would fix, when it comes from one. */
  issueId?: string;
}

export interface SkippedDraft {
  title: string;
  signal: DraftSignal;
  why: string;
}

export interface PlanDraft {
  month: string;
  drafts: DraftItem[];
  skipped: SkippedDraft[];
  /** Plain-language things worth knowing that aren't work items. */
  notes: string[];
  /** What was read, so an empty draft can say why. */
  read: { pages: number; queries: number; openIssues: number; alerts: number };
}

// --- thresholds ---------------------------------------------------------------------

/** A page needs at least this many clicks in the earlier period to call a drop (below it, a drop is noise). */
export const DECLINE_MIN_PREV_CLICKS = 30;
/** Clicks down by at least this (%), to propose a refresh. */
export const DECLINE_MIN_DROP_PCT = 25;
/** "Striking distance": positions 4 to 15 with at least this many impressions. */
export const STRIKING_MIN_IMPRESSIONS = 100;
export const STRIKING_FROM = 4;
export const STRIKING_TO = 15;
/** Low CTR: ranking this well, with this many impressions, and a CTR under half of what that position typically earns. */
export const LOW_CTR_MAX_POSITION = 6;
export const LOW_CTR_MIN_IMPRESSIONS = 300;
/** Typical click-through rate by position (%), rounded; a rule of thumb, said so wherever it is shown. */
const TYPICAL_CTR: Record<number, number> = { 1: 28, 2: 15, 3: 10, 4: 7, 5: 5, 6: 4 };
/** Work of the same kind on the same subject, done in the last this-many days, is not proposed again. */
export const RECENTLY_DONE_DAYS = 45;
const DEFAULT_MAX = 12;
const PER_SIGNAL_MAX = 5;

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const pctChange = (now: number, prev: number) => (prev ? Math.round(((now - prev) / prev) * 1000) / 10 : null);
const round1 = (n: number) => Math.round(n * 10) / 10;

function pathOf(u: string): string {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
}
const plainSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** FNV-1a, 32-bit, base 36: a short tag for what a slug would lose. */
const tag = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};
// Plain for short ASCII text (the keys already drafted keep matching); with a tag when the slug would
// cut the text short or drop its letters, so two long URLs or two non-Latin keywords never share a key.
const slug = (s: string) => {
  const p = plainSlug(s);
  return s.length > 60 || p === "" || /[^\x00-\x7f]/.test(s) ? `${p.slice(0, 48)}-${tag(s)}` : p;
};

const OPEN_WORK = new Set(["planned", "doing"]);

/** A keyword the draft could use a ranking page for: striking distance, or ranking well enough that its click-through rate matters. */
export function needsPage(q: Pick<QueryRow, "branded" | "position" | "impressions">): boolean {
  if (q.branded) return false;
  const striking = q.position >= STRIKING_FROM && q.position <= STRIKING_TO && q.impressions >= STRIKING_MIN_IMPRESSIONS;
  const lowCtr = q.position <= LOW_CTR_MAX_POSITION && q.impressions >= LOW_CTR_MIN_IMPRESSIONS;
  return striking || lowCtr;
}

export function draftPlan(input: PlanInput): PlanDraft {
  const { month, today } = input;
  const max = input.maxItems ?? DEFAULT_MAX;
  const evidence = `Search Console, ${input.periodLabel}`;
  const raw: DraftItem[] = [];
  const mk = (d: Omit<DraftItem, "plannedFor" | "evidence">): DraftItem => ({ ...d, plannedFor: month, evidence });

  // 1. Pages losing traffic.
  // Loop over the PREVIOUS period's pages: a page that fell to nothing (or out
  // of the current top rows) is the biggest drop of all, and has no row now.
  const now = new Map(input.pagesNow.map((p) => [pageKey(p.page), p]));
  const declines: DraftItem[] = [];
  for (const before of input.pagesPrev) {
    const p = now.get(pageKey(before.page)) ?? { page: before.page, clicks: 0, impressions: 0, position: 0 };
    if (before.clicks < DECLINE_MIN_PREV_CLICKS) continue;
    const change = pctChange(p.clicks, before.clicks);
    if (change === null || change > -DECLINE_MIN_DROP_PCT) continue;
    const lost = before.clicks - p.clicks;
    declines.push(
      mk({
        kind: "copy",
        title: `Refresh ${pathOf(p.page)}`,
        subjectKind: "page",
        subjectValue: p.page,
        priority: change <= -50 || lost >= 100 ? "high" : "medium",
        reason: `Clicks down ${Math.abs(change)}% (${before.clicks} → ${p.clicks}) on ${pathOf(p.page)}; average position ${round1(before.position)} → ${p.impressions ? round1(p.position) : "not shown"}.`,
        signal: "page-decline",
        dedupeKey: `plan:${month}:decline:${slug(pageKey(p.page))}`,
        score: lost,
      }),
    );
  }
  // A page that has just gone from nothing in the other direction is not here: only drops.
  raw.push(...declines.sort((a, b) => b.score - a.score).slice(0, PER_SIGNAL_MAX));

  // 2. Striking distance: positions 4–15, grouped by the page that ranks.
  const strikers = input.queriesNow.filter((q) => !q.branded && q.position >= STRIKING_FROM && q.position <= STRIKING_TO && q.impressions >= STRIKING_MIN_IMPRESSIONS);
  const byPage = new Map<string, QueryRow[]>();
  const orphans: QueryRow[] = [];
  for (const q of strikers) {
    if (!q.page) {
      if (q.lookedUp !== false) orphans.push(q); // an unknown page is not a missing page
    }
    else byPage.set(pageKey(q.page), [...(byPage.get(pageKey(q.page)) ?? []), q]);
  }
  const striking: DraftItem[] = [];
  for (const [, qs] of byPage) {
    const sorted = [...qs].sort((a, b) => b.impressions - a.impressions);
    const best = sorted[0];
    const imps = qs.reduce((n, q) => n + q.impressions, 0);
    striking.push(
      mk({
        kind: "copy",
        title: `Push ${qs.length === 1 ? `"${best.query}"` : `${qs.length} keywords`} to page 1 on ${pathOf(best.page as string)}`,
        subjectKind: "page",
        subjectValue: best.page,
        priority: "medium",
        reason: `${qs.length} keyword${qs.length === 1 ? "" : "s"} at positions ${STRIKING_FROM}–${STRIKING_TO} with ${imps} impressions: "${best.query}" at ${round1(best.position)} (${best.impressions} impressions)${qs.length > 1 ? `, also ${sorted.slice(1, 3).map((q) => `"${q.query}" at ${round1(q.position)}`).join(", ")}` : ""}.`,
        signal: "striking-distance",
        dedupeKey: `plan:${month}:striking:${slug(pageKey(best.page as string))}`,
        score: imps,
      }),
    );
  }
  for (const q of orphans) {
    striking.push(
      mk({
        kind: "blog",
        title: `Content for "${q.query}" (position ${round1(q.position)})`,
        subjectKind: "keyword",
        subjectValue: q.query,
        priority: "low",
        reason: `"${q.query}" sits at position ${round1(q.position)} with ${q.impressions} impressions and no page is tied to it here.`,
        signal: "striking-distance",
        dedupeKey: `plan:${month}:striking-kw:${slug(q.query)}`,
        score: q.impressions,
      }),
    );
  }
  raw.push(...striking.sort((a, b) => b.score - a.score).slice(0, PER_SIGNAL_MAX));

  // 3. Ranking well, clicking badly.
  const lowCtr: DraftItem[] = [];
  for (const q of input.queriesNow) {
    if (q.branded || !q.page || q.impressions < LOW_CTR_MIN_IMPRESSIONS || q.position > LOW_CTR_MAX_POSITION) continue;
    const typical = TYPICAL_CTR[Math.max(1, Math.round(q.position))];
    const ctr = q.impressions ? (q.clicks / q.impressions) * 100 : 0;
    if (!typical || ctr >= typical / 2) continue;
    lowCtr.push(
      mk({
        kind: "title-meta",
        title: `Rewrite title and description for "${q.query}" on ${pathOf(q.page)}`,
        subjectKind: "page",
        subjectValue: q.page,
        priority: "medium",
        reason: `"${q.query}" averages position ${round1(q.position)} but only ${round1(ctr)}% click (a rough rule of thumb is about ${typical}% at that position): ${q.impressions} impressions, ${q.clicks} clicks.`,
        signal: "low-ctr",
        dedupeKey: `plan:${month}:ctr:${slug(pageKey(q.page))}:${slug(q.query)}`,
        score: Math.round((typical / 100) * q.impressions - q.clicks),
      }),
    );
  }
  raw.push(...lowCtr.sort((a, b) => b.score - a.score).slice(0, PER_SIGNAL_MAX));

  // 4. Open issues no work item is fixing.
  const issues: DraftItem[] = [];
  for (const i of input.issues) {
    if (!(OPEN_ISSUE_STATUSES as readonly string[]).includes(i.status)) continue;
    if (i.linkedWorkItemIds?.length) continue;
    if (i.severity === "low") continue;
    const kind = i.category && WORK_KIND_BY_KEY.has(i.category) ? i.category : "audit";
    issues.push(
      mk({
        kind,
        title: `Fix: ${i.title}`,
        subjectKind: i.url ? "page" : "site",
        subjectValue: i.url,
        priority: i.severity === "critical" || i.severity === "high" ? "high" : "medium",
        reason: `Open ${i.severity} issue with no work item against it${i.url ? ` (${pathOf(i.url)})` : ""}: ${i.title}.`,
        signal: "issue",
        dedupeKey: `plan:${month}:issue:${slug(i.id)}`,
        score: i.severity === "critical" ? 3 : i.severity === "high" ? 2 : 1,
        issueId: i.id,
      }),
    );
  }
  raw.push(...issues.sort((a, b) => b.score - a.score).slice(0, PER_SIGNAL_MAX));

  // 5. Alerts that need a person to look (not "the sync is stale": that isn't SEO work).
  for (const a of (input.alerts ?? []).filter((x) => /drop|lost/.test(x.kind)).slice(0, 3)) {
    raw.push(
      mk({
        kind: "audit",
        title: `Investigate: ${a.title}`,
        subjectKind: "site",
        priority: "high",
        reason: `${a.title}${a.detail ? ` — ${a.detail}` : ""}.`,
        signal: "alert",
        dedupeKey: `plan:${month}:alert:${slug(a.kind + a.title)}`,
        score: 100,
      }),
    );
  }

  // 6. The recurring deliverable most often missed.
  raw.push(
    mk({
      kind: "monthly-report",
      title: `Monthly SEO report for ${month}`,
      subjectKind: "site",
      priority: "medium",
      reason: "A recurring deliverable: the client's monthly report is sent every month.",
      signal: "recurring",
      dedupeKey: `plan:${month}:monthly-report`,
      score: 0,
    }),
  );

  // --- what is already there ----------------------------------------------------------
  const skipped: SkippedDraft[] = [];
  const open = input.work.filter((w) => OPEN_WORK.has(w.status));
  const sameSubject = (a: { subjectKind: string; subjectValue?: string }, b: { subjectKind: string; subjectValue?: string }) => {
    if (a.subjectKind === "site" || b.subjectKind === "site") return a.subjectKind === b.subjectKind;
    if (a.subjectKind !== b.subjectKind) return false;
    return a.subjectKind === "page" ? pageKey(a.subjectValue ?? "") === pageKey(b.subjectValue ?? "") : (a.subjectValue ?? "").toLowerCase() === (b.subjectValue ?? "").toLowerCase();
  };
  const kept: DraftItem[] = [];
  const keys = new Set<string>();
  for (const d of raw) {
    // All diagnostic signals here concern the website; keep the report proposal.
    if (input.clientPackage && d.signal !== "recurring") {
      if (!packageAllowsWebsite(input.clientPackage)) {
        skipped.push({ title: d.title, signal: d.signal, why: "Website work is outside this Maps-only package." });
        continue;
      }
      // The package cap is a quantity, not a list of the owner's selected services.
      // Do not pick a service or imply an out-of-scope task until that selection exists.
      if (input.clientPackage.state === "set" && input.clientPackage.effective?.scope === "maps-website" && input.clientPackage.effective.serviceCap != null) {
        skipped.push({ title: d.title, signal: d.signal, why: "Confirm the package's selected services before proposing service-specific website work." });
        continue;
      }
    }
    if (keys.has(d.dedupeKey)) continue;
    keys.add(d.dedupeKey);
    const already = input.work.find((w) => w.dedupeKey === d.dedupeKey);
    if (already) {
      skipped.push({ title: d.title, signal: d.signal, why: `Already on the plan (${already.status}).` });
      continue;
    }
    const openSame = open.find((w) => w.kind === d.kind && sameSubject(w, d) && (d.signal !== "recurring" || w.plannedFor === month));
    if (openSame) {
      skipped.push({ title: d.title, signal: d.signal, why: `"${openSame.title}" is already ${openSame.status === "doing" ? "being done" : "planned"} for this.` });
      continue;
    }
    const recent = input.work.find((w) => w.status === "done" && w.doneOn && w.kind === d.kind && sameSubject(w, d) && daysBetween(w.doneOn, today) <= RECENTLY_DONE_DAYS);
    if (recent && d.signal !== "recurring") {
      skipped.push({ title: d.title, signal: d.signal, why: `"${recent.title}" was done on ${recent.doneOn}: give it time to show (see work_results).` });
      continue;
    }
    if (d.signal === "recurring" && input.work.some((w) => w.kind === "monthly-report" && w.plannedFor === month && w.status !== "dropped")) {
      skipped.push({ title: d.title, signal: d.signal, why: "This month's report is already on the plan." });
      continue;
    }
    kept.push(d);
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  kept.sort((a, b) => rank[a.priority] - rank[b.priority] || b.score - a.score || a.title.localeCompare(b.title));
  const drafts = kept.slice(0, max);
  for (const d of kept.slice(max)) skipped.push({ title: d.title, signal: d.signal, why: `Over the limit of ${max} items for one month: lower priority.` });

  const notes: string[] = [];
  if (input.linkBudget && input.linkBudget.amount > 0) {
    const left = input.linkBudget.amount - input.linkBudget.committed;
    if (left > 0 && input.linkBudget.committed < input.linkBudget.amount * 0.5) {
      notes.push(`The ${month} link budget is ${input.linkBudget.currency} ${input.linkBudget.amount} with ${input.linkBudget.committed} committed: plan links on the Link Plan (this draft doesn't buy any).`);
    }
  }
  if (!input.pagesNow.length && !input.queriesNow.length) notes.push("No Search Console rows were read for this client: connect it on Imports and let it sync before drafting from data. Only issues, alerts and the monthly report can be drafted without it.");
  if (!drafts.length) notes.push("Nothing to propose from the data: no page lost 25% or more of its clicks, no striking-distance or low-CTR keywords, and no open issue without a work item.");

  return {
    month,
    drafts,
    skipped,
    notes,
    read: { pages: input.pagesNow.length, queries: input.queriesNow.length, openIssues: input.issues.filter((i) => (OPEN_ISSUE_STATUSES as readonly string[]).includes(i.status)).length, alerts: input.alerts?.length ?? 0 },
  };
}
