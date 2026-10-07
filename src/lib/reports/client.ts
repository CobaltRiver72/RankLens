// The app's calls to the stored client reports (server/reportService.mjs). docs/REPORTS-PLAN.md §3.

import type { ClientReport } from "@/lib/report/monthly";

export type ReportStatus = "none" | "draft" | "approved";
export interface ReportListRow {
  client: string;
  name: string;
  month: string;
  status: ReportStatus;
  builtAt?: number;
  approvedAt?: number | null;
  headlineEdited?: boolean;
  hasShare?: boolean;
}
export interface StoredReport {
  client: string;
  month: string;
  status: "draft" | "approved";
  builtAt: number;
  builds: number;
  approvedAt: number | null;
  preparedBy: string | null;
  headlineEdited: boolean;
  hasShare: boolean;
  report: (ClientReport & { builtHeadline?: string[] }) | null;
  html: string;
  share: { token: string; path: string } | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/reports${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !out?.ok) throw Object.assign(new Error(out?.message || `Reports: HTTP ${res.status}`), { code: out?.code });
  return out;
}
const q = encodeURIComponent;
export const reportList = (month: string) => call<{ reports: ReportListRow[]; auto: { lastRunAt: number | null; last: { built: number; failed: number } | null; lastError: string | null } }>("GET", `?month=${q(month)}`);
export const reportOne = (client: string, month: string) => call<{ report: StoredReport | null }>("GET", `/one?client=${q(client)}&month=${q(month)}`);
export const reportBuild = (client: string, month: string, preparedBy?: string) => call<{ report: StoredReport }>("POST", `/build?client=${q(client)}&month=${q(month)}`, { preparedBy });
export const reportHeadline = (client: string, month: string, lines: string[]) => call<{ report: StoredReport }>("POST", `/headline?client=${q(client)}&month=${q(month)}`, { lines });
export const reportApprove = (client: string, month: string) => call<{ report: StoredReport }>("POST", `/approve?client=${q(client)}&month=${q(month)}`, { confirm: true });
export const reportShare = (client: string, month: string, action: "new" | "revoke") => call<{ report: StoredReport }>("POST", `/share?client=${q(client)}&month=${q(month)}`, { action });
export const reportBuildAll = () => call<{ run: { month: string; built: number; failed: number; skipped: number } }>("POST", "/build-all");
