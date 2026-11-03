// ---------------------------------------------------------------------------
// The month's cost report (docs/COSTS-PLAN.md §2–§5): totals, by category, vendor, feature and client, against last month, the 12-month trend and the
// savings. One function builds it; the Costs screen, the MCP's `cost_report` and the CEO report's "Costs and savings" section all read the same result.
//
// Every figure says where it came from: MEASURED (RankLens counted it from its own records) or ENTERED (typed by the owner, or by Claude from a document
// the owner pointed to). A shared cost (Ahrefs, hosting, a CloudPush platform, the DataForSEO money no feature accounts for) is split evenly across the
// clients that are active that month: a client's cost is its own lines plus its share. Money stays per currency and is never converted.
//
// Pure.
// ---------------------------------------------------------------------------

import {
  CATEGORIES,
  activeClientsIn,
  addMoney,
  enteredItems,
  measuredItems,
  monthOfDay,
  monthsEndingAt,
  prevMonth,
  round2,
  round4,
  sumItems,
  tidyMoney,
  type CategoryKey,
  type ClientInfo,
  type CostItem,
  type CostLine,
  type DailyRow,
  type MeasuredItem,
  type Money,
  type MonthOverride,
} from "./model.ts";
import { computeSavings, type ComparisonRow, type Saved, type SavingsReport } from "./savings.ts";

export interface CostReportInput {
  month: string;
  /** yyyy-mm-dd: today, for "this month so far" and the age of the comparison prices. */
  generatedOn: string;
  lines: readonly CostLine[];
  overrides: readonly MonthOverride[];
  measured: readonly MeasuredItem[];
  daily: readonly DailyRow[];
  clients: readonly ClientInfo[];
  comparison: readonly ComparisonRow[];
  keywordCount?: number | null;
}

export interface Breakdown {
  total: Money;
  measured: Money;
  entered: Money;
}
export interface CategoryRow extends Breakdown {
  category: CategoryKey;
  label: string;
}
export interface VendorRow extends Breakdown {
  vendor: string;
  category: CategoryKey;
}
export interface FeatureRow {
  feature: string;
  label: string;
  vendor: string;
  total: Money;
  how: string;
}
export interface ClientCostRow {
  client: { id: string; name: string };
  /** A sample project or one left out: it has no share and its own costs (if any) are shown for the record. */
  excluded: boolean;
  own: Money;
  share: Money;
  total: Money;
  items: { source: "entered" | "measured"; vendor: string; label: string; amount: number; currency: string }[];
}
export interface TrendPoint extends Breakdown {
  month: string;
}
export interface Change {
  amount: number;
  /** Percent against last month; null when last month was nothing. */
  pct: number | null;
}

export interface CostReport {
  version: 1;
  month: string;
  generatedOn: string;
  /** The month is not over: measured figures are what has been counted so far. */
  partial: boolean;
  totals: Money;
  measured: Money;
  entered: Money;
  byCategory: CategoryRow[];
  byVendor: VendorRow[];
  byFeature: FeatureRow[];
  dataforseo: {
    /** What DataForSEO cost in the month: the daily log's total, or the features' sum where the log does not cover it. */
    total: number;
    itemised: number;
    notItemised: number;
    /** Days of the month the daily spend log has a row for. */
    logDays: number;
  };
  daily: { days: number; firstDay: string | null; dataforseoUsd: number; aiUsd: number; ahrefsUnits: number; semrushUnits: number; mangoolsRows: number };
  perClient: ClientCostRow[];
  activeClients: number;
  /** Shared costs nobody carries because there is no active client that month. */
  sharedUnsplit: Money;
  sharedTotal: Money;
  previous: { month: string; totals: Money; change: Record<string, Change> };
  trend: TrendPoint[];
  items: CostItem[];
  savings: SavingsReport;
  notes: string[];
}

const weight = (m: Money) => Object.values(m).reduce((a, b) => a + b, 0);
const byWeight = <T extends { total: Money }>(a: T, b: T) => weight(b.total) - weight(a.total);

export function itemsForMonth(month: string, i: Pick<CostReportInput, "lines" | "overrides" | "measured" | "daily">): CostItem[] {
  return [...enteredItems(month, i.lines, i.overrides), ...measuredItems(month, i.measured, i.daily)];
}

function change(now: Money, before: Money): Record<string, Change> {
  const out: Record<string, Change> = {};
  for (const c of new Set([...Object.keys(now), ...Object.keys(before)])) {
    const a = now[c] ?? 0;
    const b = before[c] ?? 0;
    out[c] = { amount: round4(a - b), pct: b ? round2(((a - b) / b) * 100) : null };
  }
  return out;
}

export function buildCostReport(input: CostReportInput): CostReport {
  const { month } = input;
  const items = itemsForMonth(month, input);
  const sums = sumItems(items);
  const active = activeClientsIn(input.clients, month);

  // by category and vendor
  const byCategory: CategoryRow[] = CATEGORIES.map((c) => ({ category: c.key as CategoryKey, label: c.label, ...sumItems(items.filter((i) => i.category === c.key)) }))
    .filter((r) => Object.keys(r.total).length)
    .sort(byWeight);
  const vendorGroups = new Map<string, CostItem[]>();
  for (const i of items) vendorGroups.set(i.vendor.trim().toLowerCase(), [...(vendorGroups.get(i.vendor.trim().toLowerCase()) ?? []), i]);
  const byVendor: VendorRow[] = [...vendorGroups.values()].map((g) => ({ vendor: g[0].vendor.trim(), category: g[0].category, ...sumItems(g) })).sort(byWeight);

  // measured features
  const featureAcc = new Map<string, { feature: string; label: string; vendor: string; total: Money; how: string }>();
  for (const i of items) {
    if (i.source !== "measured" || !i.feature) continue;
    const k = `${i.feature}|${i.vendor}`;
    const cur = featureAcc.get(k) ?? { feature: i.feature, label: i.label, vendor: i.vendor, total: {}, how: i.how ?? "" };
    addMoney(cur.total, i.currency, i.amount);
    featureAcc.set(k, cur);
  }
  const byFeature: FeatureRow[] = [...featureAcc.values()].map((f) => ({ ...f, total: tidyMoney(f.total) })).sort(byWeight);

  // DataForSEO: the log, the features, and what is left
  const dayRows = input.daily.filter((d) => monthOfDay(d.day) === month);
  const logged = round4(dayRows.reduce((n, d) => n + d.dataforseoUsd, 0));
  const itemised = round4(items.filter((i) => i.vendor === "DataForSEO" && i.source === "measured" && i.feature !== "other-dataforseo" && i.currency === "USD").reduce((n, i) => n + i.amount, 0));
  const ledgered = input.measured.some((m) => m.month === month && m.charged);
  const rest = round4(items.filter((i) => i.feature === "other-dataforseo").reduce((n, i) => n + i.amount, 0));
  const firstDay = input.daily.length ? input.daily.reduce((a, d) => (d.day < a ? d.day : a), input.daily[0].day) : null;

  // per client: own lines, then a share of the shared ones
  const shared = items.filter((i) => !i.client);
  const sharedTotal: Money = {};
  for (const i of shared) addMoney(sharedTotal, i.currency, i.amount);
  const share: Money = {};
  if (active.length) for (const [c, v] of Object.entries(sharedTotal)) share[c] = v / active.length;
  const names = new Map(input.clients.map((c) => [c.id, c]));
  const ownIds = new Set(items.filter((i) => i.client).map((i) => i.client as string));
  const rows: ClientCostRow[] = [];
  for (const c of input.clients) {
    const isActive = active.some((a) => a.id === c.id);
    const mine = items.filter((i) => i.client === c.id);
    if (!isActive && !mine.length) continue;
    rows.push(clientRow(c.id, c.name, !!c.excluded, mine, isActive ? share : {}));
  }
  for (const id of ownIds) {
    if (names.has(id)) continue;
    rows.push(clientRow(id, `Unknown client (${id})`, true, items.filter((i) => i.client === id), {}));
  }
  rows.sort(byWeight);
  const sharedUnsplit: Money = active.length ? {} : tidyMoney(sharedTotal);

  // against last month, and the 12 months
  const prev = prevMonth(month);
  const prevTotals = sumItems(itemsForMonth(prev, input)).total;
  const trend: TrendPoint[] = monthsEndingAt(month, 12).map((m) => ({ month: m, ...sumItems(itemsForMonth(m, input)) }));

  const savings = computeSavings({ month, rows: input.comparison, items, clientCount: active.length, keywordCount: input.keywordCount ?? null, today: input.generatedOn });

  const notes: string[] = [
    "Measured: RankLens counted it from its own records (the daily spend log, its stores, the Link Plan). Entered: typed by you, or by Claude from a document you pointed to.",
  ];
  if (Object.keys(sums.total).length > 1) notes.push("More than one currency: each is shown on its own and none is converted.");
  if (firstDay && firstDay > `${month}-01`) notes.push(`The daily spend log began on ${firstDay}: before that, DataForSEO is only what the features account for.`);
  if (!firstDay) notes.push("The daily spend log has no day recorded yet: DataForSEO is only what the features account for.");
  if (!active.length) notes.push("No client is active this month, so shared costs are not split.");
  if (month === input.generatedOn.slice(0, 7)) notes.push("This month is not over: measured costs are what has been counted so far.");

  return {
    version: 1,
    month,
    generatedOn: input.generatedOn,
    partial: month === input.generatedOn.slice(0, 7),
    totals: sums.total,
    measured: sums.measured,
    entered: sums.entered,
    byCategory,
    byVendor,
    byFeature,
    // In a month the spend ledger covers, the total is what DataForSEO charged call by call: the daily log (what was RESERVED, never given back when a
    // call failed) would make the headline exceed the sum of the lines under it.
    dataforseo: { total: dayRows.length && !ledgered ? Math.max(logged, itemised) : itemised, itemised, notItemised: rest, logDays: dayRows.length },
    daily: {
      days: dayRows.length,
      firstDay,
      dataforseoUsd: logged,
      aiUsd: round4(dayRows.reduce((n, d) => n + d.aiUsd, 0)),
      ahrefsUnits: dayRows.reduce((n, d) => n + d.ahrefsUnits, 0),
      semrushUnits: dayRows.reduce((n, d) => n + d.semrushUnits, 0),
      mangoolsRows: dayRows.reduce((n, d) => n + (d.mangoolsRows ?? 0), 0),
    },
    perClient: rows,
    activeClients: active.length,
    sharedUnsplit,
    sharedTotal: tidyMoney(sharedTotal),
    previous: { month: prev, totals: prevTotals, change: change(sums.total, prevTotals) },
    trend,
    items,
    savings,
    notes,
  };
}

function clientRow(id: string, name: string, excluded: boolean, mine: CostItem[], share: Money): ClientCostRow {
  const own: Money = {};
  for (const i of mine) addMoney(own, i.currency, i.amount);
  const total: Money = { ...own };
  for (const [c, v] of Object.entries(share)) total[c] = (total[c] ?? 0) + v;
  return {
    client: { id, name },
    excluded,
    own: tidyMoney(own),
    share: tidyMoney({ ...share }),
    total: tidyMoney(total),
    items: mine.map((i) => ({ source: i.source, vendor: i.vendor, label: i.label, amount: round4(i.amount), currency: i.currency })),
  };
}

// --- the CEO report's section --------------------------------------------------------

export interface CostsSection {
  month: string;
  previousMonth: string;
  partial: boolean;
  totals: Money;
  previousTotals: Money;
  change: Record<string, Change>;
  measured: Money;
  entered: Money;
  byCategory: { label: string; total: Money }[];
  perClient: { name: string; own: Money; share: Money; total: Money }[];
  activeClients: number;
  sharedTotal: Money;
  saved: Record<string, Saved>;
  savedText: string;
  wouldCost: Record<string, Saved>;
  spentOnMatching: Money;
  oldestCheckDays: number | null;
  trend: { month: string; total: Money }[];
  notes: string[];
}

/** What the CEO report shows of a month's costs. Internal: it names vendors and clients and is never in a client's report. */
export function costsSection(r: CostReport): CostsSection {
  return {
    month: r.month,
    previousMonth: r.previous.month,
    partial: r.partial,
    totals: r.totals,
    previousTotals: r.previous.totals,
    change: r.previous.change,
    measured: r.measured,
    entered: r.entered,
    byCategory: r.byCategory.map((c) => ({ label: c.label, total: c.total })),
    perClient: r.perClient.filter((c) => !c.excluded).map((c) => ({ name: c.client.name, own: c.own, share: c.share, total: c.total })),
    activeClients: r.activeClients,
    sharedTotal: r.sharedTotal,
    saved: r.savings.saved,
    savedText: r.savings.text,
    wouldCost: r.savings.wouldCost,
    spentOnMatching: r.savings.spent,
    oldestCheckDays: r.savings.oldestCheckDays,
    trend: r.trend.map((t) => ({ month: t.month, total: t.total })),
    notes: r.notes,
  };
}

