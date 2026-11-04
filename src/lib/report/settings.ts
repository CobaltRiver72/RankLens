export type ReportDevice = "mobile" | "desktop" | "both";
export const reportDevice = (settings?: { device?: ReportDevice } | null): ReportDevice => settings?.device ?? "mobile";
export const reportDevices = (settings?: { device?: ReportDevice } | null): ("mobile" | "desktop")[] => reportDevice(settings) === "both" ? ["desktop", "mobile"] : [reportDevice(settings) as "mobile" | "desktop"];
export const primaryDevice = (settings?: { device?: ReportDevice } | null) => reportDevice(settings) === "mobile" ? "mobile" : "desktop";
