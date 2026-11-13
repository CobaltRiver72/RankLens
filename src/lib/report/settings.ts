export type ReportDevice = "mobile" | "desktop" | "both";
// Kalraj, 2026-11-13: client reports show PHONE rankings only, labelled just "Google" (never "phone" or "computer"). A saved Computer or Both
// choice is kept in the client's settings but no longer used.
export const reportDevice = (_settings?: { device?: ReportDevice } | null): ReportDevice => "mobile";
export const reportDevices = (settings?: { device?: ReportDevice } | null): ("mobile" | "desktop")[] => reportDevice(settings) === "both" ? ["desktop", "mobile"] : [reportDevice(settings) as "mobile" | "desktop"];
export const primaryDevice = (settings?: { device?: ReportDevice } | null) => reportDevice(settings) === "mobile" ? "mobile" : "desktop";

export const REPORT_SOURCES = ["ranks", "searchConsole", "mapGrid", "businessProfile", "aiAnswers", "aiOverview", "analytics"] as const;
export type ReportSource = typeof REPORT_SOURCES[number];
export interface ReportSettings {
  device: ReportDevice;
  sources: Record<ReportSource, boolean>;
  markets: "core" | "all" | "pick";
  marketIds: string[];
  profiles: boolean;
  fakeListings: boolean;
}
export const DEFAULT_REPORT_SETTINGS: ReportSettings = { device: "mobile", sources: Object.fromEntries(REPORT_SOURCES.map((s) => [s, true])) as Record<ReportSource, boolean>, markets: "core", marketIds: [], profiles: true, fakeListings: false };
export function normaliseReportSettings(raw: unknown, base: ReportSettings = DEFAULT_REPORT_SETTINGS): ReportSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Report settings must be an object.");
  const r = raw as Record<string, any>;
  for (const k of Object.keys(r)) if (!["device", "sources", "markets", "marketIds", "profiles", "fakeListings"].includes(k)) throw new Error(`Unknown report setting: ${k}`);
  if (r.device !== undefined && !["mobile", "desktop", "both"].includes(r.device)) throw new Error("Device must be Phone, Computer or Both.");
  if (r.markets !== undefined && !["core", "all", "pick"].includes(r.markets)) throw new Error("Markets must be core, all or pick.");
  if (r.sources !== undefined && (!r.sources || typeof r.sources !== "object" || Array.isArray(r.sources))) throw new Error("Data sources must be an object.");
  for (const [k, v] of Object.entries(r.sources ?? {})) if (!REPORT_SOURCES.includes(k as ReportSource) || typeof v !== "boolean") throw new Error(`Invalid report source: ${k}`);
  if (r.profiles !== undefined && typeof r.profiles !== "boolean") throw new Error("Profiles must be on or off.");
  if (r.fakeListings !== undefined && typeof r.fakeListings !== "boolean") throw new Error("Fake listings must be on or off.");
  if (r.marketIds !== undefined && (!Array.isArray(r.marketIds) || r.marketIds.some((x: unknown) => typeof x !== "string"))) throw new Error("Pick markets by their ids.");
  return { ...base, ...r, sources: { ...base.sources, ...r.sources }, marketIds: [...new Set<string>(r.marketIds ?? base.marketIds)] };
}
export const settingsOf = (prefs?: { settings?: ReportSettings } | null): ReportSettings => normaliseReportSettings(prefs?.settings ?? {});
