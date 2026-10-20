// ---------------------------------------------------------------------------
// The change Log's vocabulary (Timeline → Log; the MCP's change_log).
//
// One entry is one thing that was done or seen on one client: when (a moment, or only a day), who, what, what changed (before → after
// where the record has it), what it cost, and the result so far. Pure types and labels: the app, the server and the MCP load this.
// ---------------------------------------------------------------------------

/** What kind of thing it was. */
export type LogKind = "gbp" | "site" | "links" | "checks" | "imports" | "settings" | "spend" | "notes";
export const LOG_KINDS: readonly LogKind[] = ["gbp", "site", "links", "checks", "imports", "settings", "spend", "notes"];
export const KIND_LABEL: Record<LogKind, string> = {
  gbp: "Business Profile",
  site: "Site and pages",
  links: "Backlinks and links",
  checks: "Rankings and checks",
  imports: "Imports",
  settings: "Settings and tracking",
  spend: "Spend",
  notes: "Notes and work",
};

/** Who did it. `seen` is for a change RankLens only noticed (a page that changed, a profile that changed): nobody here did it. */
export type Who = "you" | "claude" | "schedule" | "linkmap" | "seen";
export const WHO_LIST: readonly Who[] = ["you", "claude", "schedule", "linkmap", "seen"];
export const WHO_LABEL: Record<Who, string> = {
  you: "You",
  claude: "Claude",
  schedule: "Schedule",
  linkmap: "LinkMap",
  seen: "Seen by RankLens",
};

export interface FieldDiff {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface ChangeCost {
  usd: number;
  balanceBefore?: number | null;
  balanceAfter?: number | null;
}

export type Measure = "rank" | "clicks" | "coverage";

/** What the numbers did since the entry. `tone`: up = better, down = worse, soon = too early to say, none = no readings. */
export interface ResultLine {
  measure: Measure;
  label: string;
  before: number | null;
  after: number | null;
  /** Days between the entry and the latest reading used. */
  days: number | null;
  text: string;
  tone: "up" | "down" | "flat" | "soon" | "none";
}

export type LogScope = { kind: "site" } | { kind: "page"; value: string } | { kind: "keyword"; value: string };

/** Where the Chart should open for this entry: the line, the scope and the day. */
export interface ChartLink {
  /** yyyy-mm-dd in the owner's zone */
  day: string;
  metric: "position" | "clicks" | "coverage";
  scope: LogScope;
}

export interface ChangeEntry {
  /** Stable across reads. */
  id: string;
  /** ms (UTC). For a day-only entry, noon UTC of that day. */
  at: number;
  /** Only the day is known (a work item marked done, a change logged for a date): show the date, not a time. */
  dayOnly?: boolean;
  /** yyyy-mm-dd: the day the change HAPPENED, when that is not the day it was recorded (a note typed on 20 Oct for 5 Sep). The chart and the result read from it. */
  onDay?: string;
  kind: LogKind;
  who: Who;
  /** "monitor", "Check now" … the finer words behind `who`. */
  whoDetail?: string;
  /** What it was, in a line. */
  title: string;
  detail?: string;
  /** Before → after, where the record has it. */
  changes?: FieldDiff[];
  cost?: ChangeCost;
  /** When many like things were done at once and shown as one: how many. */
  count?: number;
  /** The first few of them, by name. */
  items?: string[];
  subject?: LogScope;
  /** A note naming several keywords (and no page): its result is read for those keywords, not the whole client. */
  resultScope?: { kind: "keywords"; values: string[] };
  /** The record behind it, to open it. */
  ref?: { table: string; key: string };
  /** Which store it came from (for the tests and the "Source" line). */
  source: string;
  result?: ResultLine[];
  chart?: ChartLink;
}

export interface ChangeFilter {
  kind?: LogKind | "all";
  who?: Who | "all";
  /** yyyy-mm-dd, in the owner's zone: from the start of this day */
  from?: string;
  /** yyyy-mm-dd, in the owner's zone: to the end of this day */
  to?: string;
  /** words that must all appear in the title, detail or changes */
  q?: string;
}
