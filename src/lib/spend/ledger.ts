// ---------------------------------------------------------------------------
// The DataForSEO spend ledger, the parts that need no server (docs/PROMPT-SPEND-LEDGER.md): what a call cost against what RankLens
// expected, the flags, which runs overlapped, a top-up against a drop, what nobody can account for (by the hour and the day), and a
// month's totals per client, feature and source.
//
// RankLens only ever knows the LIST price of a call. DataForSEO says what it really charged on every answer (`cost`), and its balance
// says what really left the account. Three numbers, compared:
//   expected  the list price (src/lib/dataforseo/prices.ts, serp/depth.ts)
//   charged   the `cost` DataForSEO put on the answer
//   drop      what the account balance fell by, read before and after
//
// Pure: the server, the MCP and the Costs screen load it.
// ---------------------------------------------------------------------------

import { escapeCell } from "../export.ts";

/** A call or run where charged is over expected by more than this share AND at least OVER_MIN dollars is red. */
export const OVER_PCT = 0.1;
export const OVER_MIN = 0.0005;
/** A run whose balance drop is over its charged sum by more than this (and that shared the account with no other run) is red. */
export const DROP_OVER = 0.002;
/** A day with more unexplained than this is red. */
export const UNEXPLAINED_DAY = 0.01;
/** A client's month where charged is over its plan (what its switches should cost) by more than this share is red. */
export const PLAN_OVER_PCT = 0.15;
/** Below this a plan overshoot is noise, not a flag. */
export const PLAN_OVER_MIN = 0.01;
/** A balance change smaller than this is rounding. */
export const BALANCE_EPS = 1e-6;

export const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
export const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

// --- who asked --------------------------------------------------------------------------------------------------------------

export type SpendSource = "schedule" | "person" | "claude-mcp" | "linkmap-request" | "linkmap-reported";
export const SPEND_SOURCES: readonly SpendSource[] = ["schedule", "person", "claude-mcp", "linkmap-request", "linkmap-reported"];
export const SOURCE_LABEL: Record<SpendSource, string> = {
  schedule: "Schedule",
  person: "A person (a button in the app)",
  "claude-mcp": "Claude (MCP)",
  "linkmap-request": "LinkMap asked RankLens",
  "linkmap-reported": "LinkMap's own call (reported)",
};
export const isSpendSource = (s: unknown): s is SpendSource => typeof s === "string" && (SPEND_SOURCES as readonly string[]).includes(s);
/** "Claude (MCP) · run_serp_check" or "LinkMap asked RankLens · job 123". */
export function sourceText(source: string, detail?: string | null): string {
  const base = isSpendSource(source) ? SOURCE_LABEL[source] : source || "Unknown";
  return detail ? `${base} · ${source === "linkmap-request" || source === "linkmap-reported" ? "job " : ""}${detail}` : base;
}

// --- what was bought ---------------------------------------------------------------------------------------------------------

export const FEATURE_NAME: Record<string, string> = {
  "google-check": "SERP check",
  "map-pack": "Google Maps rank",
  "local-finder": "More businesses rank",
  "map-grid": "Map grid",
  "ai-questions": "AI · questions",
  "ai-keyword": "AI · keyword",
  "ai-overview": "AI Overview",
  "ai-mentions": "AI · mentions database",
  "ai-sentiment": "AI · sentiment",
  volumes: "Keyword volumes",
  screenshots: "Screenshots",
  "gbp-read": "Business Profile read",
  "backlinks-pull": "Backlinks pull",
  "keyword-difficulty": "Keyword difficulty",
  "competitor-research": "Competitor research",
  "shops-nearby": "Shops nearby",
  "index-check": "Index check",
  other: "Other",
};
export const featureName = (f: string): string => FEATURE_NAME[f] ?? f;

/** The Costs report's own feature keys (costMeasured.mjs), so a month's charged figure replaces the counted one under the same name. */
export const COST_FEATURE_OF: Record<string, string> = {
  "google-check": "rankings",
  "map-pack": "rankings-maps",
  "local-finder": "rankings-finder",
  "map-grid": "grid",
  "shops-nearby": "area",
  volumes: "volumes",
  screenshots: "screenshots",
  "gbp-read": "gbp",
  "backlinks-pull": "backlinks",
  "ai-questions": "ai-visibility",
  "ai-keyword": "ai-visibility",
  "ai-overview": "ai-visibility",
  "ai-mentions": "ai-visibility",
  "ai-sentiment": "ai-visibility",
  "index-check": "index-checks",
  other: "other-dataforseo",
};
export const costFeatureOf = (f: string): string => COST_FEATURE_OF[f] ?? "other-dataforseo";

/** The six lines of a client's Tracking setup (rank/trackingCost.ts) and the ledger features each one pays for. */
export const PLAN_LINE_FEATURES: Record<string, string[]> = {
  google: ["google-check"],
  maps: ["map-pack"],
  finder: ["local-finder"],
  grid: ["map-grid"],
  volumes: ["volumes"],
  shots: ["screenshots"],
};
export const PLAN_FEATURES: string[] = Object.values(PLAN_LINE_FEATURES).flat();

export const AGENCY = "agency";

export type CallStatus = "ok" | "failed-charged" | "failed-not-charged" | "retried";
export const STATUS_LABEL: Record<CallStatus, string> = {
  ok: "ok",
  "failed-charged": "failed, but charged",
  "failed-not-charged": "failed, not charged",
  retried: "retried",
};

export interface SpendRow {
  id: string;
  /** ms */
  at: number;
  /** a project id, or "agency" */
  client: string;
  feature: string;
  /** how it was started in words: "Check now", "Check again", "Grid scan", "Scheduled pass" … (optional) */
  action: string | null;
  endpoint: string;
  /** "standard" | "live" | "" */
  queue: string;
  taskId: string | null;
  /** the keyword or what was asked */
  what: string;
  /** results asked for, where the call has such a number */
  depth: number | null;
  source: string;
  sourceDetail: string | null;
  /** RankLens's list price; null when it has none */
  expected: number | null;
  /** True when `expected` is an estimate (an API answer whose tokens pass through), so it is never judged */
  estimate: boolean;
  charged: number;
  status: CallStatus;
  runId: string | null;
}

export interface SpendRun {
  id: string;
  startedAt: number;
  endedAt: number | null;
  client: string;
  feature: string;
  action: string | null;
  source: string;
  sourceDetail: string | null;
  /** In words: what this run was. */
  label: string;
  balanceBefore: number | null;
  balanceAfter: number | null;
  /** Another run (or a call outside any run) was on the account at the same time: the balance comparison is not judged. */
  shared: boolean;
  calls: number;
  expected: number;
  charged: number;
  /** the same two sums over the calls that have a list price of their own (an estimate is left out): what the run is judged on */
  expectedJudged?: number;
  chargedJudged?: number;
  /** when the two balance readings were taken */
  balanceBeforeAt?: number | null;
  balanceAfterAt?: number | null;
}

// --- flags ------------------------------------------------------------------------------------------------------------------

/** Charged over expected: more than OVER_PCT above it and at least OVER_MIN dollars. An estimate is never judged. */
export function overExpected(charged: number, expected: number | null, estimate = false): boolean {
  if (expected == null || estimate || !(expected >= 0)) return false;
  const diff = charged - expected;
  return diff >= OVER_MIN - BALANCE_EPS && diff > expected * OVER_PCT + BALANCE_EPS;
}
export const rowOver = (r: Pick<SpendRow, "charged" | "expected" | "estimate">): boolean => overExpected(r.charged, r.expected, r.estimate);

/** What the balance fell by during a run; null when either reading is missing. A rise is a top-up, never a negative drop. */
export function runDrop(r: Pick<SpendRun, "balanceBefore" | "balanceAfter">): number | null {
  if (r.balanceBefore == null || r.balanceAfter == null) return null;
  return round6(Math.max(0, r.balanceBefore - r.balanceAfter));
}
export const runTopUp = (r: Pick<SpendRun, "balanceBefore" | "balanceAfter">): boolean =>
  r.balanceBefore != null && r.balanceAfter != null && r.balanceAfter - r.balanceBefore > BALANCE_EPS;

export interface RunFlags {
  overExpected: boolean;
  dropOverCharged: boolean;
  /** why, in one line, for each flag that is on */
  reasons: string[];
}
const usdText = (n: number) => `$${Math.abs(n) < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;

export function runFlags(r: SpendRun): RunFlags {
  const reasons: string[] = [];
  const over = overExpected(r.chargedJudged ?? r.charged, (r.expectedJudged ?? r.expected) || null);
  if (over) reasons.push(`DataForSEO charged ${usdText(r.chargedJudged ?? r.charged)} against ${usdText(r.expectedJudged ?? r.expected)} expected`);
  const drop = runDrop(r);
  // A shared run or a top-up is not judged; so is a run still open.
  const judged = !r.shared && r.endedAt != null && drop != null && !runTopUp(r);
  const dropOver = judged && drop! - r.charged > DROP_OVER + BALANCE_EPS;
  if (dropOver) reasons.push(`the balance fell ${usdText(drop!)} but the calls add up to ${usdText(r.charged)}`);
  return { overExpected: over, dropOverCharged: dropOver, reasons };
}

/**
 * Did anything else charge DataForSEO while this run's balance window was open? A run's balance drop (before → after) holds every
 * charge made in between, its own or not: when another run's call (or a call that belongs to no run) landed inside the window, the
 * comparison is "shared" and is not judged. `window` is when the two balance readings were taken.
 */
/**
 * How long after a call DataForSEO may take to take its charge off the balance. Seen live on the first run (2026-10-14): a run
 * charged $0.0162 and the balance had fallen $0.0108 a minute later, the rest landing after. A charge is "owed" for this long.
 */
export const DEDUCT_LAG_MS = 10 * 60_000;

export function isShared(runId: string, window: { from: number; to: number }, charges: readonly { at: number; runId: string | null; charged: number }[]): boolean {
  // Another run's charge inside the window, or shortly before it (its deduction can land inside), makes the drop not this run's alone.
  return charges.some((c) => c.runId !== runId && c.charged > 0 && c.at >= window.from - DEDUCT_LAG_MS && c.at <= window.to);
}
/** The runs (with the time of their two readings) that shared the account with another run's charges. */
export function sharedRunIds(
  runs: readonly { id: string; before: number | null; after: number | null }[],
  charges: readonly { at: number; runId: string | null; charged: number }[],
): Set<string> {
  const out = new Set<string>();
  for (const r of runs) if (r.before != null && r.after != null && isShared(r.id, { from: r.before, to: r.after }, charges)) out.add(r.id);
  return out;
}

// --- the balance: top-ups, drops and what nobody can account for ----------------------------------------------------------------

export interface BalancePoint {
  at: number;
  balance: number;
}
export interface BalanceInterval {
  from: number;
  to: number;
  /** balance(to) − balance(from) */
  change: number;
  /** RankLens's own charged rows landing in (from, to] */
  charged: number;
  /** what left the account in the interval (0 when it rose) */
  spent: number;
  /** a rise, plus what RankLens charged in the same interval (the money that went in) */
  topUp: number;
  /** what left the account that no recorded call accounts for */
  unexplained: number;
}

/**
 * Between each pair of consecutive balance readings: a fall is spending, a rise is a top-up (never negative spend). What fell beyond
 * what RankLens charged in the same stretch is unexplained: another tool on the same DataForSEO login, or a call that went around the
 * RankLens server.
 */
export function balanceIntervals(points: readonly BalancePoint[], charges: readonly { at: number; charged: number }[]): BalanceInterval[] {
  const pts = [...points].filter((p) => Number.isFinite(p.at) && Number.isFinite(p.balance)).sort((a, b) => a.at - b.at);
  const ch = [...charges].sort((a, b) => a.at - b.at);
  const out: BalanceInterval[] = [];
  let k = 0;
  // skip charges at or before the first reading
  while (k < ch.length && pts.length && ch[k].at <= pts[0].at) k++;
  // Charges DataForSEO has not taken off the balance yet (it can lag a few minutes): a later drop pays them first, so a late
  // deduction is never "unexplained". One that is still owed after DEDUCT_LAG_MS is let go (it was never deducted).
  let owed: { at: number; left: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    let g = 0;
    while (k < ch.length && ch[k].at <= p1.at) {
      g += ch[k].charged;
      if (ch[k].charged > 0) owed.push({ at: ch[k].at, left: ch[k].charged });
      k++;
    }
    g = round6(g);
    const change = round6(p1.balance - p0.balance);
    if (change > BALANCE_EPS) out.push({ from: p0.at, to: p1.at, change, charged: g, spent: 0, topUp: round6(change + g), unexplained: 0 });
    else {
      const spent = round6(Math.max(0, -change));
      let rest = spent;
      // Only a charge whose lag reaches into this stretch can have been taken off in it.
      owed = owed.filter((o) => o.left > 1e-9 && o.at + DEDUCT_LAG_MS > p0.at);
      for (const o of owed) {
        if (rest <= 0) break;
        const take = Math.min(o.left, rest);
        o.left -= take;
        rest -= take;
      }
      out.push({ from: p0.at, to: p1.at, change, charged: g, spent, topUp: 0, unexplained: round6(Math.max(0, rest)) });
    }
    owed = owed.filter((o) => o.left > 1e-9 && p1.at - o.at < DEDUCT_LAG_MS);
  }
  return out;
}

export const hourOf = (ms: number): string => new Date(ms).toISOString().slice(0, 13); // yyyy-mm-ddThh
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

export interface UnexplainedBucket {
  /** yyyy-mm-ddThh or yyyy-mm-dd */
  key: string;
  unexplained: number;
  spent: number;
  charged: number;
  topUp: number;
}
function bucketBy(intervals: readonly BalanceInterval[], keyOf: (ms: number) => string): UnexplainedBucket[] {
  const m = new Map<string, UnexplainedBucket>();
  for (const iv of intervals) {
    const key = keyOf(iv.to);
    const b = m.get(key) ?? { key, unexplained: 0, spent: 0, charged: 0, topUp: 0 };
    b.unexplained = round6(b.unexplained + iv.unexplained);
    b.spent = round6(b.spent + iv.spent);
    b.charged = round6(b.charged + iv.charged);
    b.topUp = round6(b.topUp + iv.topUp);
    m.set(key, b);
  }
  return [...m.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}
export const unexplainedByHour = (iv: readonly BalanceInterval[]): UnexplainedBucket[] => bucketBy(iv, hourOf);
export const unexplainedByDay = (iv: readonly BalanceInterval[]): UnexplainedBucket[] => bucketBy(iv, dayOf);
/** Days (yyyy-mm-dd) with more unexplained than the threshold. */
export const unexplainedDays = (iv: readonly BalanceInterval[]): UnexplainedBucket[] => unexplainedByDay(iv).filter((d) => d.unexplained > UNEXPLAINED_DAY + BALANCE_EPS);

/** The note that sits beside every Unexplained figure. */
export const UNEXPLAINED_NOTE = "Calls made around RankLens (another tool, a script or a Claude session using the same DataForSEO login) land here. The hour points to when.";

// --- totals ---------------------------------------------------------------------------------------------------------------------

export interface Group {
  key: string;
  calls: number;
  expected: number;
  charged: number;
  /** calls over expected */
  flagged: number;
  /** charged − expected where expected is known */
  over: number;
}
export function groupRows(rows: readonly SpendRow[], keyOf: (r: SpendRow) => string): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const key = keyOf(r);
    const g = m.get(key) ?? { key, calls: 0, expected: 0, charged: 0, flagged: 0, over: 0 };
    g.calls++;
    g.expected = round6(g.expected + (r.expected ?? 0));
    g.charged = round6(g.charged + r.charged);
    if (rowOver(r)) {
      g.flagged++;
      g.over = round6(g.over + (r.charged - (r.expected ?? 0)));
    }
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => b.charged - a.charged || (a.key < b.key ? -1 : 1));
}
export const byClient = (rows: readonly SpendRow[]) => groupRows(rows, (r) => r.client);
export const byFeature = (rows: readonly SpendRow[]) => groupRows(rows, (r) => r.feature);
export const bySource = (rows: readonly SpendRow[]) => groupRows(rows, (r) => r.source);

export interface MonthPlan {
  /** client id → the dollars its switches should cost a month, by Tracking setup line */
  [client: string]: { usd: number; lines: Record<string, number> };
}

export interface MonthFlag {
  kind: "over-expected" | "drop-over-charged" | "unexplained" | "over-plan";
  /** a project id for the client-level ones */
  client?: string;
  /** one line, in words */
  text: string;
  amount: number;
}

export interface MonthSummary {
  month: string;
  calls: number;
  expected: number;
  charged: number;
  /** what the balance fell by: the sum of the intervals ending in this month */
  drop: number;
  unexplained: number;
  topUps: number;
  /** the dollars charged over expected on the calls that were flagged */
  overExpected: number;
  flaggedCalls: number;
  flags: MonthFlag[];
}

/** What a month's rows add up to, per client (the store sums them in SQL; `aggregateRows` does it for a list). */
export interface ClientAgg {
  calls: number;
  expected: number;
  charged: number;
  flagged: number;
  /** charged − expected on the flagged calls */
  over: number;
  /** charged on the features a client's plan covers */
  planned: number;
  /** of `planned`, what the Keyword volumes feature charged (a read-once switch has no monthly line: see plannedAgainst) */
  volumes?: number;
}
export type MonthAgg = Record<string, ClientAgg>;

export function aggregateRows(rows: readonly SpendRow[]): MonthAgg {
  const out: MonthAgg = {};
  for (const r of rows) {
    const a = (out[r.client] ??= { calls: 0, expected: 0, charged: 0, flagged: 0, over: 0, planned: 0 });
    a.calls++;
    a.expected = round6(a.expected + (r.expected ?? 0));
    a.charged = round6(a.charged + r.charged);
    if (rowOver(r)) {
      a.flagged++;
      a.over = round6(a.over + (r.charged - (r.expected ?? 0)));
    }
    if (PLAN_FEATURES.includes(r.feature)) a.planned = round6(a.planned + r.charged);
    if (r.feature === "volumes") a.volumes = round6((a.volumes ?? 0) + r.charged);
  }
  return out;
}

/**
 * What a client was charged on the lines its plan covers, to set against the plan. A Keyword volumes switch that reads ONCE has no monthly
 * line (plan 0: its one-time cost is volumesOneTimeCost), so its reads are not counted against the plan: they read as "over plan" otherwise
 * (2026-11: 20 clients, Eco Wash Hawaii $1.03 against $0.50 of which $0.60 was the one-time volume read).
 */
export function plannedAgainst(a: ClientAgg, p: { usd: number; lines: Record<string, number> } | null | undefined): number {
  if (p && !(p.lines?.volumes > 0)) return round6(Math.max(0, a.planned - (a.volumes ?? 0)));
  return a.planned;
}

/** What a client's month looks like against its plan: only the lines the plan covers are compared. */
export function planCheck(charged: number, planUsd: number): { over: boolean; extra: number } {
  const extra = round6(charged - planUsd);
  return { over: extra > PLAN_OVER_MIN + BALANCE_EPS && charged > planUsd * (1 + PLAN_OVER_PCT) + BALANCE_EPS, extra };
}

/**
 * One month's numbers. `agg` is the month's calls per client; `runs` are the month's closed runs; `intervals` the balance intervals
 * ending in it. `clientName` is how a flag names a client; `plan` is each client's monthly plan (from its switches), when known.
 */
export function monthSummary(
  month: string,
  agg: MonthAgg,
  runs: readonly SpendRun[],
  intervals: readonly BalanceInterval[],
  { clientName = (c: string) => c, plan = {} as MonthPlan }: { clientName?: (client: string) => string; plan?: MonthPlan } = {},
): MonthSummary {
  const iv = intervals.filter((i) => monthOf(i.to) === month);
  const flags: MonthFlag[] = [];
  let calls = 0;
  let expected = 0;
  let charged = 0;
  let over = 0;
  let flagged = 0;
  for (const [client, a] of Object.entries(agg)) {
    calls += a.calls;
    expected += a.expected;
    charged += a.charged;
    flagged += a.flagged;
    over += a.over;
    if (a.flagged) flags.push({ kind: "over-expected", client, amount: round6(a.over), text: `DataForSEO charged ${usdText(a.over)} more than expected for ${clientName(client)} in ${monthLongText(month)}` });
  }
  for (const r of runs.filter((x) => monthOf(x.startedAt) === month)) {
    const f = runFlags(r);
    if (f.dropOverCharged) {
      const drop = runDrop(r) ?? 0;
      flags.push({ kind: "drop-over-charged", client: r.client, amount: round6(drop - r.charged), text: `${r.label}: ${f.reasons[f.reasons.length - 1]}` });
    }
  }
  for (const d of unexplainedDays(iv)) flags.push({ kind: "unexplained", amount: d.unexplained, text: `${usdText(d.unexplained)} unexplained on ${d.key}` });
  for (const [client, a] of Object.entries(agg)) {
    const p = plan[client];
    const planned = plannedAgainst(a, p);
    if (!p || !planned) continue;
    const c = planCheck(planned, p.usd);
    if (c.over) flags.push({ kind: "over-plan", client, amount: round6(c.extra), text: `${clientName(client)}: ${usdText(planned)} charged on tracking against ${usdText(p.usd)} a month from its switches` });
  }
  return {
    month,
    calls,
    expected: round6(expected),
    charged: round6(charged),
    drop: round6(iv.reduce((n, i) => n + i.spent, 0)),
    unexplained: round6(iv.reduce((n, i) => n + i.unexplained, 0)),
    topUps: round6(iv.reduce((n, i) => n + i.topUp, 0)),
    overExpected: round6(over),
    flaggedCalls: flagged,
    flags,
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLongText = (m: string): string => {
  const [y, mm] = m.split("-").map(Number);
  return `${MONTHS[(mm || 1) - 1] ?? m} ${y}`;
};

/** Is this month before the ledger began? (Then only the counted "expected" figure exists.) `startMs` is the first moment the ledger was on. */
export function beforeLedger(month: string, startMs: number | null): boolean {
  if (startMs == null) return true;
  return month < monthOf(startMs);
}

// --- reading a call's answer ---------------------------------------------------------------------------------------------------

/** The status of one task of a DataForSEO answer: did it work, and was it charged? */
export function callStatus(opts: { ok: boolean; charged: number; retried?: boolean }): CallStatus {
  if (opts.ok) return opts.retried ? "retried" : "ok";
  return opts.charged > 0 ? "failed-charged" : "failed-not-charged";
}

/** A month's flagged-calls text for Today's Focus and the MCP alerts. */
export function alertsFrom(summary: MonthSummary): { kind: MonthFlag["kind"]; client?: string; text: string; amount: number }[] {
  return summary.flags.map((f) => ({ kind: f.kind, ...(f.client ? { client: f.client } : {}), text: f.text, amount: f.amount }));
}

/** CSV for a list of calls (the Costs page's export). */
export function callsCsv(rows: readonly SpendRow[], clientName: (c: string) => string = (c) => c): string {
  // escapeCell (src/lib/export.ts): quotes, and a leading = + - @ tab or CR gets a quote in front so a spreadsheet does not run it as a formula. The
  // "what", the client and the endpoint can carry text an integration token or a keyword supplied (security audit 2026-10-27).
  const esc = escapeCell;
  const head = ["time", "client", "feature", "what", "depth", "source", "expected", "charged", "over expected", "status", "task id", "run", "endpoint"];
  const lines = rows.map((r) => [new Date(r.at).toISOString(), clientName(r.client), featureName(r.feature), r.what, r.depth ?? "", sourceText(r.source, r.sourceDetail), r.expected ?? "", r.charged, rowOver(r) ? "yes" : "", STATUS_LABEL[r.status], r.taskId ?? "", r.runId ?? "", r.endpoint].map(esc).join(","));
  return [head.join(","), ...lines].join("\n") + "\n";
}
