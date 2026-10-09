// What the Backups card shows, worked out from GET /api/backup/offsite (server/offsiteBackup.mjs, restoreDrill.mjs, sizeWatch.mjs).
// Pure, so the wording and the numbers can be checked without a screen.

export interface BackupAlert {
  kind: string;
  message: string;
  at: string;
}
export interface BackupFileInfo {
  name: string;
  rawBytes: number;
  gzBytes: number;
}
export interface BackupStatus {
  ok?: boolean;
  configured: boolean;
  reason?: string;
  bucket?: string;
  capBytes: number;
  capLimits?: { minBytes: number; maxBytes: number; defaultBytes: number };
  retention?: { daily: number; weekly: number; monthly: number };
  running?: boolean;
  restoreRunning?: boolean;
  lastSetDate: string | null;
  last: ({ ok: true; date: string; at: string; ms: number; rawBytes: number; gzBytes: number; files: BackupFileInfo[]; problems?: string[] } | { ok: false; date: string; at: string; code?: string; message?: string }) | null;
  sets: Array<{ date: string; bytes: number; keptForGood?: string[] }>;
  archives?: Array<{ client: string; date: string; bytes: number }>;
  usedBytes: number | null;
  alerts?: BackupAlert[];
  restoreTest?: { ok: boolean; at: string; setDate: string; ms?: number; files: Array<{ name: string; ok: boolean; rows?: number | null; problems: string[]; notes?: string[] }>; problems: string[] };
  sizeCheck?: { at: string; serverBytes: number; r2UsedBytes: number | null; r2CapBytes: number | null; biggest: Array<{ store: string; table: string; bytes: number; rows?: boolean }>; warnings: string[] };
  filesBucket?: { configured: boolean; usedBytes?: number; files?: number; capBytes?: number } | null;
}

/** What each file in a set is, in the owner's words. */
export const FILE_LABELS: Record<string, string> = {
  "gsc.sqlite": "Search Console history",
  "reports.sqlite": "Client reports",
  "market.sqlite": "Rankings, map scans, Google Business Profiles, competitor links",
  "ai.sqlite": "AI Visibility answers",
  "places.sqlite": "Shops in the area",
  "vault.json": "Clients, keywords, work plans, link plans, notes",
  "activity.jsonl": "What Claude did",
  "clients.json": "Client list",
  "files-keys.json": "List of stored files",
};

export function fmtBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "–";
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 1 : 2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}

/** "9 Oct 2026, 08:12" in the viewer's time, or "never". */
export function fmtWhen(iso: string | number | null | undefined): string {
  if (iso == null || iso === "") return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "never";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The next monthly restore test: the 2nd of this month if it has not been done and is still ahead, else the 2nd of next month. */
export function nextRestoreTest(now: Date, last: { at: string } | undefined): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const thisMonth = last?.at && last.at.slice(0, 7) === now.toISOString().slice(0, 7);
  const second = Date.UTC(y, m, 2);
  if (!thisMonth && now.getUTCDate() <= 2) return new Date(second);
  return new Date(Date.UTC(y, m + 1, 2));
}

/** How full the backups' space is, 0–1. */
export function capShare(s: Pick<BackupStatus, "usedBytes" | "capBytes">): number {
  return s.usedBytes != null && s.capBytes > 0 ? Math.min(1, s.usedBytes / s.capBytes) : 0;
}

/** The sets kept for good, oldest first: "1 Jan 2026 — January 1st 2026". */
export function keptForGood(s: Pick<BackupStatus, "sets">): Array<{ date: string; why: string }> {
  return s.sets.filter((x) => x.keptForGood?.length).map((x) => ({ date: x.date, why: (x.keptForGood ?? []).join("; ") }));
}

/** One line on how the last backup went. */
export function lastBackupLine(s: BackupStatus): { tone: "good" | "bad" | "none"; text: string } {
  if (!s.configured) return { tone: "bad", text: `Off: ${s.reason ?? "not set up"}` };
  const l = s.last;
  if (!l) return { tone: "none", text: "No backup has been made yet." };
  if (!l.ok) return { tone: "bad", text: `The ${l.date} backup was not made: ${l.message ?? l.code ?? "it failed"}` };
  const left = l.problems?.length ? ` Left out: ${l.problems.length} problem${l.problems.length === 1 ? "" : "s"} (see the alert).` : "";
  return { tone: l.problems?.length ? "bad" : "good", text: `${fmtWhen(l.at)}: ${fmtBytes(l.gzBytes)} saved (${fmtBytes(l.rawBytes)} before compressing), ${l.files.length} files, read back and matched.${left}` };
}

/** One line on the restore test. */
export function restoreLine(s: BackupStatus, now = new Date()): { tone: "good" | "bad" | "none"; text: string } {
  const r = s.restoreTest;
  const next = nextRestoreTest(now, r);
  const nextText = `Next one: ${next.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })}.`;
  if (!r) return { tone: "none", text: `Not done yet. ${nextText}` };
  if (!r.ok) return { tone: "bad", text: `${fmtWhen(r.at)}: FAILED on the ${r.setDate} set. ${r.problems.slice(0, 2).join("; ")} ${nextText}` };
  const rows = r.files.reduce((n, f) => n + (f.rows ?? 0), 0);
  return { tone: "good", text: `${fmtWhen(r.at)}: the ${r.setDate} set was brought back, ${r.files.length} files opened, checked and matched (${rows.toLocaleString()} rows). ${nextText}` };
}
