// The app's calls to the Costs routes (server/costApi.mjs). docs/COSTS-PLAN.md §5, §7.

import type { CostReport } from "./report.ts";
import type { CostLine, InvoiceFile, MonthOverride } from "./model.ts";
import type { ComparisonRow } from "./savings.ts";

export interface CostClient {
  id: string;
  name: string;
  excluded: boolean;
}
export interface CostEvent {
  id: number;
  at: number;
  by: string;
  kind: string;
  reason: string | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/costs${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `Costs: HTTP ${res.status}`), { code: out?.code });
  return out;
}
const q = encodeURIComponent;

export const costReport = (month?: string) => call<{ report: CostReport; problems: string[]; clients: CostClient[] }>("GET", `/report${month ? `?month=${q(month)}` : ""}`);
export const costLines = () => call<{ lines: CostLine[]; overrides: MonthOverride[] }>("GET", "/lines");
export const costLineHistory = (id: string) => call<{ line: CostLine; overrides: MonthOverride[]; history: CostEvent[] }>("GET", `/lines?id=${q(id)}`);

export interface NewCost {
  vendor: string;
  category: string;
  amount: number;
  currency?: string;
  recurrence?: "once" | "monthly" | "yearly";
  month?: string;
  endMonth?: string;
  client?: string | null;
  note?: string;
  invoiceRef?: string;
  invoiceFile?: InvoiceFile;
  evidence?: string;
}
export const costAdd = (body: NewCost) => call<{ line: CostLine; deduped: boolean }>("POST", "/lines", { ...body, createdBy: "owner" });

export type CostChange =
  | { correctMonth: { month: string; amount: number; note?: string } }
  | { stopAfter: string | null }
  | { void: { reason: string } }
  | { edit: { vendor?: string; category?: string; client?: string | null; note?: string; invoiceRef?: string; invoiceFile?: InvoiceFile; evidence?: string } };
export const costUpdate = (id: string, change: CostChange) => call<{ line: CostLine }>("POST", `/lines/update?id=${q(id)}`, { ...change, createdBy: "owner" });

export const costComparison = () => call<{ rows: ComparisonRow[] }>("GET", "/comparison");
export const costComparisonSave = (row: Partial<ComparisonRow> & { id?: string }) => call<{ row: ComparisonRow; created: boolean }>("POST", "/comparison", { ...row, createdBy: "owner" });

export const costSettingsSave = (excludedClients: string[]) => call<{ excludedClients: string[] }>("POST", "/settings", { excludedClients });
export const costSettings = () => call<{ excludedClients: string[]; alwaysLeftOut: string; clients: { id: string; name: string; excluded: boolean }[] }>("GET", "/settings");
