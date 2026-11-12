// ---------------------------------------------------------------------------
// The Map grid's keyword list, grouped by where each keyword stands, so the owner sees at a glance which keywords are scanned on a
// schedule, which were scanned by hand, which only have another tool's scan, and which were never scanned (2026-10-15: "how will I
// know which keywords I checked or set the tracking for? I have to check each one").
//
// Pure: the app and the tests load it.
// ---------------------------------------------------------------------------

import { GRID_CADENCE_LABEL, GRID_MAX_FAILS_IN_A_ROW, type GridScheduled } from "./schedule.ts";
import { sourceName } from "./import.ts";

export interface KeywordScanState {
  keyword: string;
  lastScanAt: number | null;
  scans: number;
  lastImportedAt: number | null;
  running: boolean;
  /** The schedule gave up on this keyword (two failed scans in a row: it would be buying the same broken scan again). */
  gaveUp?: boolean;
  /** The last failed scan's error, when the server has it. */
  gaveUpError?: string | null;
  /** The newest answer is "Google Maps lists no businesses for this keyword" (the day of that scan): a kept answer, not "not scanned". */
  lastNoResultsAt?: number | null;
}

/** "Gave up after 2 failed scans: <error>. Scan by hand to start again." for a keyword whose scheduled scans stopped; null otherwise. */
export function gaveUpText(s: Pick<KeywordScanState, "gaveUp" | "gaveUpError"> | null | undefined): string | null {
  if (!s?.gaveUp) return null;
  const why = String(s.gaveUpError ?? "").trim().replace(/[.\s]+$/, "");
  return `Gave up after ${GRID_MAX_FAILS_IN_A_ROW} failed scans${why ? `: ${why}` : ""}. Scan by hand to start again.`;
}

export type KeywordGroup = "scheduled" | "scanned" | "imported" | "never";
export const KEYWORD_GROUP_LABEL: Record<KeywordGroup, string> = {
  scheduled: "On a schedule",
  scanned: "Scanned by hand",
  imported: "BrightLocal scans only",
  never: "Not scanned yet",
};
const ORDER: KeywordGroup[] = ["scheduled", "scanned", "imported", "never"];

export interface KeywordOption {
  query: string;
  group: KeywordGroup;
  /** "ppf near me · weekly · last 15 Oct" — what the option says. */
  label: string;
  /** The same without the keyword: "weekly · last 15 Oct (3 scans)" ("" when there is nothing to say). */
  detail: string;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The keywords in groups, in the order given inside each group. `fmtDay` writes a date ("15 Oct"). A running scan says "scanning now".
 */
export function keywordOptions(
  keywords: readonly { query: string }[],
  states: readonly KeywordScanState[],
  schedule: readonly GridScheduled[],
  fmtDay: (ms: number) => string,
  importedName = sourceName("brightlocal"),
  /** The grid a scheduled keyword scans on, the client's or its own ("9×9, 2 mi"), or null. */
  ownGrid: (keyword: string) => string | null = () => null,
): { group: KeywordGroup; label: string; options: KeywordOption[] }[] {
  const st = new Map(states.map((s) => [key(s.keyword), s]));
  const cad = new Map(schedule.map((x) => [key(x.keyword), x.cadence]));
  const opts = keywords.map((k): KeywordOption => {
    const s = st.get(key(k.query));
    const c = cad.get(key(k.query));
    const group: KeywordGroup = c ? "scheduled" : s?.lastScanAt || s?.lastNoResultsAt ? "scanned" : s?.lastImportedAt ? "imported" : "never";
    const bits = [k.query];
    if (c) bits.push(GRID_CADENCE_LABEL[c].toLowerCase());
    const own = ownGrid(k.query);
    if (own) bits.push(own);
    if (s?.running) bits.push("scanning now");
    if (s?.gaveUp) bits.push(`gave up after ${GRID_MAX_FAILS_IN_A_ROW} failed scans`);
    if (s?.lastScanAt) bits.push(`last ${fmtDay(s.lastScanAt)}${s.scans > 1 ? ` (${s.scans} scans)` : ""}`);
    else if (s?.lastNoResultsAt) bits.push(`no businesses on Maps (${fmtDay(s.lastNoResultsAt)})`);
    else if (c) bits.push("not scanned yet");
    if (!s?.lastScanAt && s?.lastImportedAt) bits.push(`${importedName} ${fmtDay(s.lastImportedAt)}`);
    return { query: k.query, group, label: bits.join(" · "), detail: bits.slice(1).join(" · ") };
  });
  return ORDER.map((g) => ({ group: g, label: KEYWORD_GROUP_LABEL[g], options: opts.filter((o) => o.group === g) })).filter((g) => g.options.length);
}
