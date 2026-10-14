// The app's calls to the DataForSEO spend routes (server/spendApi.mjs, under /api/costs/spend). docs/PROMPT-SPEND-LEDGER.md.

import type { CallStatus, MonthFlag, RunFlags } from "./ledger.ts";

export interface SpendMonthRow {
  month: string;
  /** The month began before the ledger: only the counted "expected" figure exists. */
  beforeLedger?: boolean;
  expectedOnly?: number;
  /** The ledger began during this month. */
  partial?: boolean;
  calls: number;
  expected: number;
  charged: number;
  drop: number;
  unexplained: number;
  topUps: number;
  overExpected: number;
  flaggedCalls: number;
  flags: (MonthFlag & { client?: string })[];
}
export interface SpendSummary {
  ledger: { startedAt: number | null; startedOn: string | null };
  balance: { usd: number | null; at: string; ok: boolean } | null;
  months: SpendMonthRow[];
  note: string;
}

export interface SpendFeatureLine {
  feature: string;
  name: string;
  calls: number;
  expected: number;
  charged: number;
  flagged: number;
  overExpected: number;
}
export interface SpendClientLine {
  client: string;
  name: string;
  calls: number;
  expected: number;
  charged: number;
  flagged: number;
  overExpected: number;
  plan: { usd: number; lines: Record<string, number>; chargedOnPlanLines: number; overPlan: boolean; extra: number } | null;
  features: SpendFeatureLine[];
}
export interface SpendMonth {
  month: string;
  summary: SpendMonthRow;
  clients: SpendClientLine[];
  features: SpendFeatureLine[];
  bySource: { source: string; calls: number; expected: number; charged: number; flagged: number }[];
  sources: { source: string; sourceDetail: string | null; calls: number; expected: number; charged: number; flagged: number }[];
  note: string;
}

export interface SpendCall {
  id: string;
  at: number;
  client: string;
  clientName: string;
  feature: string;
  action: string | null;
  endpoint: string;
  queue: string;
  taskId: string | null;
  what: string;
  depth: number | null;
  source: string;
  sourceDetail: string | null;
  expected: number | null;
  estimate: boolean;
  charged: number;
  status: CallStatus;
  runId: string | null;
}
export interface SpendCalls {
  total: number;
  charged: number;
  expected: number;
  rows: SpendCall[];
}
export interface SpendCallFilter {
  month?: string;
  client?: string;
  feature?: string;
  source?: string;
  sourceDetail?: string;
  status?: string;
  run?: string;
  q?: string;
  flaggedOnly?: boolean;
}

export interface SpendRunRow {
  id: string;
  startedAt: number;
  endedAt: number | null;
  client: string;
  clientName: string;
  feature: string;
  action: string | null;
  source: string;
  sourceDetail: string | null;
  label: string;
  balanceBefore: number | null;
  balanceAfter: number | null;
  shared: boolean;
  calls: number;
  expected: number;
  charged: number;
  flags: RunFlags;
}

export interface SpendUnexplained {
  month: string;
  note: string;
  hours: { key: string; unexplained: number; spent: number; charged: number; topUp: number }[];
  days: { key: string; unexplained: number; spent: number; charged: number; topUp: number }[];
  topUps: { at: number; amount: number }[];
  readings: number;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/costs/spend${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `DataForSEO spend: HTTP ${res.status}`), { code: out?.code });
  return out;
}
const q = encodeURIComponent;
const qs = (f: SpendCallFilter, extra: Record<string, string | number | undefined> = {}) =>
  Object.entries({ ...f, flaggedOnly: f.flaggedOnly ? "1" : undefined, ...extra })
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${q(String(v))}`)
    .join("&");

export const spendSummary = (months = 12) => call<SpendSummary>("GET", `/summary?months=${months}`);
export const spendMonth = (month: string) => call<SpendMonth>("GET", `/month?month=${q(month)}`);
export const spendCalls = (f: SpendCallFilter, offset = 0, limit = 100) => call<SpendCalls>("GET", `/calls?${qs(f, { offset, limit })}`);
export const spendCallsCsvUrl = (f: SpendCallFilter) => `/api/costs/spend/calls?${qs(f, { format: "csv" })}`;
export const spendRuns = (month: string, o: { client?: string; flaggedOnly?: boolean } = {}) => call<{ runs: SpendRunRow[] }>("GET", `/runs?month=${q(month)}${o.client ? `&client=${q(o.client)}` : ""}${o.flaggedOnly ? "&flaggedOnly=1" : ""}&limit=200`);
export const spendUnexplained = (month: string) => call<SpendUnexplained>("GET", `/unexplained?month=${q(month)}`);
export const spendSwitch = () => call<{ linkmapReport: boolean }>("GET", "/switch");
export const spendSwitchSet = (linkmapReport: boolean) => call<{ linkmapReport: boolean }>("POST", "/switch", { linkmapReport });
export const spendAlerts = (project?: string) => call<{ alerts: { kind: string; client?: string; clientName: string | null; text: string; amount: number; month: string }[] }>("GET", `/alerts${project ? `?project=${q(project)}` : ""}`);
