// ---------------------------------------------------------------------------
// What works: the playbook table (docs/DATA-PLAN.md §5.5).
//
// Across every client, each KIND of change (a title rewrite, a content refresh, internal links, schema, a Google Business Profile
// change, a link going live …): how many were measured, how often one was followed by a gain beyond what the untouched keywords did,
// and the typical size of that gain. This is the "what changes rankings and what doesn't" answer, and it grows with every month of
// data. It is always labelled as PATTERNS, not proof.
//
// The measuring is lib/work/outcomes.ts (the daily rank checks, 28/56/90 days, judged against untouched keywords); this only counts.
// Pure and erasable TypeScript, free of the app's database: the server (server/learnData.mjs, server/reportService.mjs's `patterns`),
// the MCP and the app import it. (lib/work/playbook.ts, the recurring-work playbooks, re-exports it.)
// ---------------------------------------------------------------------------

import { pageKey } from "../rank/trackedPositions.ts";
import type { Outcome } from "./outcomes.ts";

/** Fewer measured than this is a pattern that is not yet a finding. */
export const MIN_MEASURED = 5;

/** The plain name of a kind of change. Anything not listed keeps its own key, spaced out. */
const LABELS: Record<string, string> = {
  title: "Title rewrites",
  meta: "Meta description rewrites",
  content: "Content changes and refreshes",
  schema: "Schema markup",
  "internal-links": "Internal links",
  gbp: "Google Business Profile changes",
  gbp_category: "Google Business Profile changes",
  technical: "Technical fixes",
  redirect: "Redirects",
  "link-live": "Links going live",
  several: "Several changes at once",
  other: "Other changes",
  links: "Links going live",
  pr: "Press releases",
  "page-patch": "Page patches handed to the web team",
};
export const kindLabel = (kind: string): string => LABELS[kind] ?? (kind ? kind.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Other changes");

/** A change that has been measured (or could not be): what it was, where, and its outcome. */
export interface Measured {
  id: string;
  projectId: string;
  day: string;
  kind: string;
  source: "logged" | "work" | "page-watch" | "link" | "patch";
  /** The page it was on (any spelling), when it was on one. */
  page?: string;
  /** `controlled`: judged against untouched keywords. Without a control the number includes whatever else moved, so it is not counted. */
  outcome: (Pick<Outcome, "verdict" | "gain" | "basis"> & { controlled?: boolean }) | null;
}

const SOURCE_RANK = { work: 0, logged: 1, patch: 1, link: 2, "page-watch": 3 } as const;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * The same change is often on record twice: someone logs a title rewrite and the page watch sees the new title a few days later. Counting
 * both would count it twice. Changes of one kind on one page within a week are one change; the one a person recorded is kept.
 */
export function dedupeChanges<T extends Measured>(list: readonly T[]): T[] {
  const sorted = [...list].sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  const kept: T[] = [];
  for (const m of sorted) {
    const dup = m.page && kept.some((k) => k.projectId === m.projectId && k.kind === m.kind && !!k.page && pageKey(k.page) === pageKey(m.page) && daysBetween(k.day, m.day) <= 7);
    if (!dup) kept.push(m);
  }
  return kept.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
}

export interface PlaybookRow {
  /** The plain name, e.g. "Title rewrites". */
  label: string;
  kinds: string[];
  /** How many were followed long enough to tell (improved, declined or flat). */
  measured: number;
  /** How many of those were better beyond what the untouched keywords did. */
  gains: number;
  declines: number;
  flat: number;
  /** Not counted above: too soon, too few readings, nothing stored. */
  unreadable: number;
  /** Not counted above either: a result, but with nothing untouched to compare with (it would include whatever else moved). */
  noControl: number;
  /** The median change beyond the control in places (negative is up), over the measured ones. */
  medianGain: number | null;
  /** "6 places up", "2 places down", "no clear size". Null when too few to say. */
  typical: string | null;
  /** Fewer than 5 measured. */
  tooFew: boolean;
  clients: number;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
}

const typicalText = (gain: number | null): string | null => {
  if (gain == null) return null;
  const places = Math.abs(gain);
  if (places < 0.5) return "no clear size";
  const n = places % 1 === 0 ? String(places) : places.toFixed(1);
  return `${n} place${places === 1 ? "" : "s"} ${gain < 0 ? "up" : "down"}`;
};

/** The table: one row per kind of change, most measured first. */
export function tallyPlaybook(changes: readonly Measured[]): PlaybookRow[] {
  const groups = new Map<string, Measured[]>();
  for (const c of dedupeChanges(changes)) {
    const label = kindLabel(c.kind);
    groups.set(label, [...(groups.get(label) ?? []), c]);
  }
  const rows: PlaybookRow[] = [];
  for (const [label, list] of groups) {
    const result = list.filter((c) => c.outcome && (c.outcome.verdict === "improved" || c.outcome.verdict === "declined" || c.outcome.verdict === "flat"));
    // Only a result judged against untouched keywords is "a gain beyond the client's own trend".
    const read = result.filter((c) => c.outcome!.controlled !== false);
    const gains = read.filter((c) => c.outcome!.verdict === "improved").length;
    const declines = read.filter((c) => c.outcome!.verdict === "declined").length;
    const med = median(read.map((c) => c.outcome!.gain).filter((g): g is number => typeof g === "number"));
    const tooFew = read.length < MIN_MEASURED;
    rows.push({
      label,
      kinds: [...new Set(list.map((c) => c.kind))].sort(),
      measured: read.length,
      gains,
      declines,
      flat: read.length - gains - declines,
      unreadable: list.length - result.length,
      noControl: result.length - read.length,
      medianGain: med,
      typical: tooFew ? null : typicalText(med),
      tooFew,
      clients: new Set(read.map((c) => c.projectId)).size,
    });
  }
  return rows.sort((a, b) => b.measured - a.measured || a.label.localeCompare(b.label));
}

/** The shape the reports' provider takes (server/reportService.mjs `patterns`): only rows with enough measured to be a pattern. */
export function patternsFor(rows: readonly PlaybookRow[]): { label: string; measured: number; gains: number; typical: string | null }[] {
  return rows.filter((r) => !r.tooFew).map((r) => ({ label: r.label, measured: r.measured, gains: r.gains, typical: r.typical }));
}

export const PLAYBOOK_NOTE =
  "Patterns, not proof. Each change is followed for 28 days (or 56 or 90) in the daily rank checks and judged against keywords nobody touched in those weeks; a gain beyond theirs counts. Fewer than 5 measured is 'too few to say'. Clients with no daily rank checks are not in it yet.";
