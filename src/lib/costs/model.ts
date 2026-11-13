// ---------------------------------------------------------------------------
// Costs (docs/COSTS-PLAN.md): the ledger's shapes and the month arithmetic.
//
// A ledger LINE is one cost somebody entered: a vendor, a category, an amount, and either one month or a recurring run (monthly, or yearly shown as
// 1/12 a month). Nothing is ever deleted: a recurring line is STOPPED, any line is VOIDED with a reason, and one month's amount is CORRECTED without
// touching the others (an override). A MEASURED item is a number RankLens worked out from its own records (the daily spend log, the stores, the Link Plan).
//
// Money is kept per currency and never converted or added across currencies: a total is a map { USD: 12.5, CAD: 40 }.
//
// Pure. The server (costStore, costApi), the MCP and the screens all load this file.
// ---------------------------------------------------------------------------

export type Money = Record<string, number>;

export const CATEGORIES = [
  { key: "data-apis", label: "Data APIs" },
  { key: "seo-tools", label: "SEO tools" },
  { key: "hosting", label: "Hosting & cloud" },
  { key: "ai", label: "AI" },
  { key: "publishing", label: "Publishing platforms" },
  { key: "links", label: "Links" },
  { key: "other", label: "People / other" },
] as const;
export type CategoryKey = (typeof CATEGORIES)[number]["key"];
export const CATEGORY_KEYS: readonly string[] = CATEGORIES.map((c) => c.key);
export const categoryLabel = (k: string): string => CATEGORIES.find((c) => c.key === k)?.label ?? k;
export const isCategory = (k: unknown): k is CategoryKey => typeof k === "string" && CATEGORY_KEYS.includes(k);

export type Recurrence = "once" | "monthly" | "yearly";
export const RECURRENCES: readonly Recurrence[] = ["once", "monthly", "yearly"];

/** The file store's reference to an invoice (placement/types.ts FileRef), kept small. */
export interface InvoiceFile {
  sha256: string;
  name?: string;
  contentType?: string;
  size?: number;
  key?: string;
  createdAt?: number;
}

export interface CostLine {
  id: string;
  vendor: string;
  category: CategoryKey;
  amount: number;
  currency: string;
  recurrence: Recurrence;
  /** yyyy-mm: the month of a one-off cost, or the first month of a recurring one. */
  month: string;
  /** yyyy-mm: the last month a recurring line is charged for; null while it runs on. */
  endMonth: string | null;
  /** A client's project id, or null for a shared cost (split across the active clients). */
  client: string | null;
  note: string;
  invoiceRef: string | null;
  invoiceFile: InvoiceFile | null;
  /** What it is based on (an invoice email, a billing page). */
  evidence: string | null;
  /** What makes a repeat call the same line (a platform grid cell's key says which cell it is). */
  dedupeKey?: string | null;
  createdAt: number;
  createdBy: string;
  voidedAt: number | null;
  voidReason: string | null;
}

/** One month's own amount for a line (a correction): the other months keep the line's amount. */
export interface MonthOverride {
  lineId: string;
  month: string;
  amount: number;
  note: string | null;
  at: number;
}

export interface DailyRow {
  day: string;
  dataforseoUsd: number;
  aiUsd: number;
  ahrefsUnits: number;
  semrushUnits: number;
  /** Mangools Backlink rows used that day (no dollars: the plan's monthly pool). Absent on rows from before it was counted. */
  mangoolsRows?: number;
}

/** A client the costs are split across. */
export interface ClientInfo {
  id: string;
  name: string;
  /** yyyy-mm of the client's start date, when known: before it the client is not counted as active. */
  startedMonth?: string | null;
  /** yyyy-mm the client was put in the trash or deleted: after it the client is not counted as active (before it, it still was). */
  endedMonth?: string | null;
  /** A sample project or one the owner left out (a setting): never given a share. */
  excluded?: boolean;
}

/** A number RankLens worked out itself. `how` says where it comes from, in plain words. */
export interface MeasuredItem {
  month: string;
  vendor: string;
  category: CategoryKey;
  feature: string;
  client: string | null;
  amount: number;
  currency: string;
  how: string;
  /** True when the figure is what DataForSEO CHARGED (the spend ledger), not a count times a list price. */
  charged?: boolean;
}

/** Everything that cost something in a month, typed or measured, one row each. */
export interface CostItem {
  source: "entered" | "measured";
  month: string;
  vendor: string;
  category: CategoryKey;
  /** The note of an entered line, or the feature's name for a measured one. */
  label: string;
  feature: string | null;
  client: string | null;
  amount: number;
  currency: string;
  lineId: string | null;
  recurrence: Recurrence | null;
  how: string | null;
}

/** The features RankLens measures, in plain words. */
export const FEATURE_LABELS: Record<string, string> = {
  rankings: "Rank checks (Google results)",
  "rankings-maps": "Google Maps checks",
  "rankings-finder": "More businesses checks",
  grid: "Map grid scans",
  area: "Shops nearby",
  volumes: "Search volumes",
  screenshots: "Results page pictures",
  "ai-visibility": "AI visibility runs",
  "slack-bot": "Slack bot AI answers and model tests",
  gbp: "Business Profile reads",
  backlinks: "Competitor links pulled",
  "index-checks": "Placement index checks",
  "keyword-difficulty": "Keyword difficulty",
  "competitor-research": "Competitor research",
  linkmap: "LinkMap jobs",
  links: "Links bought",
  "other-dataforseo": "DataForSEO, not itemised",
};
export const featureLabel = (f: string): string => FEATURE_LABELS[f] ?? f;

// --- months ----------------------------------------------------------------------

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isMonth = (s: unknown): s is string => typeof s === "string" && MONTH_RE.test(s);

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${String(Math.floor(t / 12)).padStart(4, "0")}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export const prevMonth = (m: string): string => addMonths(m, -1);
/** The `n` months ending at `end`, oldest first. */
export function monthsEndingAt(end: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addMonths(end, i - (n - 1)));
}
export const monthOfDay = (day: string): string => day.slice(0, 7);
export const monthOfMs = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthName(m: string): string {
  if (!isMonth(m)) return m;
  return `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
}

// --- money -----------------------------------------------------------------------

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
/** Money is kept to a hundredth of a cent: a month of rank checks costs fractions of a cent each, and rounding every one to cents would lose them. */
export const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
export const upperCurrency = (c: unknown): string => (typeof c === "string" && /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : "USD");

export function addMoney(m: Money, currency: string, n: number): void {
  if (!n || !Number.isFinite(n)) return;
  const c = upperCurrency(currency);
  m[c] = (m[c] ?? 0) + n;
}
/** Round every figure to a hundredth of a cent and drop the zero ones. */
export function tidyMoney(m: Money): Money {
  const out: Money = {};
  for (const c of Object.keys(m).sort()) {
    const v = round4(m[c]);
    if (v !== 0) out[c] = v;
  }
  return out;
}
export const moneyIsEmpty = (m: Money): boolean => Object.keys(m).length === 0;

export function formatMoney(m: Money | null | undefined): string {
  if (!m || !Object.keys(m).length) return "—";
  return Object.entries(m)
    .map(([c, v]) => `${v < 0 ? "-" : ""}${c === "USD" ? "$" : `${c} `}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: v % 1 === 0 ? 0 : 2, maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 })}`)
    .join(" + ");
}

// --- a line's amount in a month --------------------------------------------------

/** The key a month's correction is looked up by. */
export const overrideKey = (lineId: string, month: string): string => `${lineId}|${month}`;
export const overrideMap = (overrides: readonly MonthOverride[]): Map<string, number> => new Map(overrides.map((o) => [overrideKey(o.lineId, o.month), o.amount]));

/**
 * What a line costs in a month, or null when it does not apply then. A voided line costs nothing, ever. A yearly line is charged 1/12 a month from
 * its first month until it is stopped. A correction for the month wins over the line's own amount.
 */
export function lineMonthAmount(line: CostLine, month: string, overrides: ReadonlyMap<string, number>): number | null {
  if (line.voidedAt != null) return null;
  const active = line.recurrence === "once" ? month === line.month : month >= line.month && (!line.endMonth || month <= line.endMonth);
  if (!active) return null;
  const fixed = overrides.get(overrideKey(line.id, month));
  if (fixed !== undefined) return fixed;
  return line.recurrence === "yearly" ? line.amount / 12 : line.amount;
}

/** Every line that applies in a month, as ledger items. */
export function enteredItems(month: string, lines: readonly CostLine[], overrides: readonly MonthOverride[]): CostItem[] {
  const ov = overrideMap(overrides);
  const out: CostItem[] = [];
  for (const line of lines) {
    const amount = lineMonthAmount(line, month, ov);
    if (amount === null) continue;
    out.push({
      source: "entered",
      month,
      vendor: line.vendor,
      category: line.category,
      label: line.note || line.vendor,
      feature: null,
      client: line.client,
      amount,
      currency: upperCurrency(line.currency),
      lineId: line.id,
      recurrence: line.recurrence,
      how: null,
    });
  }
  return out;
}

/**
 * A month's measured items plus the one RankLens can only infer: DataForSEO money the daily spend log counted that no feature accounts for (Business
 * Profile reads, index checks, backlink pulls). It is shown as its own line, never spread over clients, and never negative: where the features add up to
 * more than the log (a month the log did not cover), the features stand alone.
 */
export function measuredItems(month: string, measured: readonly MeasuredItem[], daily: readonly DailyRow[]): CostItem[] {
  const out: CostItem[] = measured
    .filter((m) => m.month === month)
    .map((m) => ({
      source: "measured" as const,
      month,
      vendor: m.vendor,
      category: m.category,
      label: featureLabel(m.feature),
      feature: m.feature,
      client: m.client,
      amount: m.amount,
      currency: upperCurrency(m.currency),
      lineId: null,
      recurrence: null,
      how: m.how,
    }));
  const logged = daily.filter((d) => monthOfDay(d.day) === month).reduce((n, d) => n + d.dataforseoUsd, 0);
  const itemised = out.filter((i) => i.vendor === "DataForSEO" && i.currency === "USD").reduce((n, i) => n + i.amount, 0);
  const rest = round4(logged - itemised);
  // From the day the spend ledger began, a month holds what DataForSEO charged call by call: the daily log (what was reserved) has nothing left to add to it.
  const ledgered = measured.some((m) => m.month === month && m.charged);
  if (rest >= 0.001 && !ledgered) {
    out.push({
      source: "measured",
      month,
      vendor: "DataForSEO",
      category: "data-apis",
      label: featureLabel("other-dataforseo"),
      feature: "other-dataforseo",
      client: null,
      amount: rest,
      currency: "USD",
      lineId: null,
      recurrence: null,
      how: "The daily spend log's total for the month, minus the features above (Business Profile reads, index checks, backlink pulls and the like are not itemised).",
    });
  }
  return out;
}

export interface Sums {
  total: Money;
  measured: Money;
  entered: Money;
}
export function sumItems(items: readonly CostItem[]): Sums {
  const total: Money = {};
  const measured: Money = {};
  const entered: Money = {};
  for (const i of items) {
    addMoney(total, i.currency, i.amount);
    addMoney(i.source === "measured" ? measured : entered, i.currency, i.amount);
  }
  return { total: tidyMoney(total), measured: tidyMoney(measured), entered: tidyMoney(entered) };
}

/** Clients that carry a share of the shared costs in a month. */
export function activeClientsIn(clients: readonly ClientInfo[], month: string): ClientInfo[] {
  return clients.filter((c) => !c.excluded && (!c.startedMonth || c.startedMonth <= month) && (!c.endedMonth || month <= c.endedMonth));
}
