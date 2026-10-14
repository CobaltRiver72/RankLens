// ---------------------------------------------------------------------------
// Imports → Backups: the off-server copy of everything RankLens keeps (server/offsiteBackup.mjs, docs/DATA-PLAN.md §3). The last set and
// its size, what it holds, what is kept and for how long, the last restore test, the space used against the cap, and any alert.
// Every number is from the server's own backup record (GET /api/backup/offsite), with its time.
// ---------------------------------------------------------------------------

import * as React from "react";
import { AlertTriangle, CheckCircle2, DatabaseBackup, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FILE_LABELS, capShare, fmtBytes, fmtWhen, keptForGood, lastBackupLine, restoreLine, type BackupStatus } from "@/lib/backups";
import { Tip } from "@/components/charts/BarTip";

async function call(method: "GET" | "POST", path: string): Promise<any> {
  const res = await fetch(`/api/backup/offsite${path}`, { method, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok && res.status !== 202) throw new Error(out?.message || out?.code || `HTTP ${res.status}`);
  return out;
}

const TONE: Record<string, string> = { good: "text-emerald-700 dark:text-emerald-300", bad: "text-rose-700 dark:text-rose-300", none: "text-muted-foreground" };

export function BackupsCard() {
  const [s, setS] = React.useState<BackupStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [cap, setCap] = React.useState("");
  const [showCap, setShowCap] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const out = await call("GET", "");
      setS(out as BackupStatus);
      setError(null);
      return out as BackupStatus;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, []);
  React.useEffect(() => {
    void load();
  }, [load]);

  // While something runs on the server, look again every few seconds.
  const running = !!s?.running || !!s?.restoreRunning;
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [running, load]);

  async function start(what: string, path: string, method: "POST" = "POST") {
    setBusy(what);
    setError(null);
    try {
      await call(method, path);
      await new Promise((r) => setTimeout(r, 500));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  async function saveCap() {
    const gb = Number(cap);
    if (!Number.isFinite(gb)) return;
    if (gb > 10 && !window.confirm(`R2 is free up to 10 GB across both RankLens buckets (backups + stored files). ${gb} GB for backups can cost money once the total passes 10 GB. Set it?`)) return;
    await start("cap", `/cap?gb=${encodeURIComponent(String(gb))}&confirm=cap`);
    setShowCap(false);
  }

  const last = s ? lastBackupLine(s) : null;
  const rest = s ? restoreLine(s) : null;
  const share = s ? capShare(s) : 0;
  const forGood = s ? keptForGood(s) : [];
  const filesUse = s?.filesBucket?.configured ? (s.filesBucket.usedBytes ?? 0) : 0;

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Backups">
      <div className="flex items-start gap-2">
        <DatabaseBackup className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Backups</h2>
          <p className="text-xs text-muted-foreground">
            Every night RankLens copies everything it keeps (Search Console history, rankings, map scans, AI answers, reports, the clients' work) to Cloudflare R2, away from the server's own disk, and checks each copy after it lands.
          </p>
        </div>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}
      {!s && !error && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Reading the backup record…
        </p>
      )}

      {s && (s.alerts?.length ?? 0) > 0 && (
        <ul className="space-y-1.5" aria-label="Backup alerts">
          {s.alerts!.map((a) => (
            <li key={a.kind} className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-2.5 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {a.message} <span className="opacity-70">({fmtWhen(a.at)})</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {s && last && rest && (
        <dl className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="font-medium">Last backup</dt>
          <dd className={cn("min-w-0 [overflow-wrap:anywhere]", TONE[last.tone])}>
            {last.tone === "good" && <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 align-text-bottom" aria-hidden />}
            {last.text}
            {s.running && <span className="ml-1 text-muted-foreground">(one is running now)</span>}
          </dd>

          {s.last?.ok && (
            <>
              <dt className="font-medium">What is in it</dt>
              <dd className="min-w-0 text-muted-foreground">
                <ul className="space-y-0.5">
                  {s.last.files.map((f) => (
                    <li key={f.name} className="flex flex-wrap gap-x-2">
                      <span className="text-foreground">{FILE_LABELS[f.name] ?? f.name}</span>
                      <span>{fmtBytes(f.gzBytes)}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          )}

          <dt className="font-medium">What is kept</dt>
          <dd className="min-w-0 text-muted-foreground">
            <p>
              The last {s.retention?.daily ?? 7} days, {s.retention?.weekly ?? 5} Sundays and {s.retention?.monthly ?? 13} months, plus every January 1st and the day each client's work started, for good. {s.sets.length} {s.sets.length === 1 ? "backup is" : "backups are"} in R2 now
              {s.sets.length ? `, from ${s.sets[0].date} to ${s.sets[s.sets.length - 1].date}` : ""}.
            </p>
            {forGood.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {forGood.map((g) => (
                  <li key={g.date} className="[overflow-wrap:anywhere]">
                    <span className="text-foreground">{g.date}</span> kept for good: {g.why}
                  </li>
                ))}
              </ul>
            )}
            {(s.archives?.length ?? 0) > 0 && (
              <p className="mt-1">
                Saved before a client was deleted (kept 13 months): {s.archives!.map((a) => `${a.client}, ${a.date}, ${fmtBytes(a.bytes)}`).join("; ")}.
              </p>
            )}
          </dd>

          <dt className="font-medium">Last restore test</dt>
          <dd className={cn("min-w-0 [overflow-wrap:anywhere]", TONE[rest.tone])}>
            {rest.tone === "good" && <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 align-text-bottom" aria-hidden />}
            {rest.text}
            {s.restoreRunning && <span className="ml-1 text-muted-foreground">(running now)</span>}
          </dd>

          <dt className="font-medium">Space in R2</dt>
          <dd className="min-w-0 space-y-1.5 text-muted-foreground">
            <Tip
              className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-muted"
              label={`Backups use ${Math.round(share * 100)}% of the cap`}
              tip={{
                title: "Space in R2",
                rows: [
                  { label: "Backups", value: `${fmtBytes(s.usedBytes)} of ${fmtBytes(s.capBytes)} · ${Math.round(share * 100)}%`, swatchClass: share >= 0.8 ? "bg-rose-500" : "bg-emerald-500", strong: true },
                  ...(s.filesBucket?.configured ? [{ label: "Stored files", value: `${fmtBytes(filesUse)} of ${fmtBytes(s.filesBucket.capBytes)}` }] : []),
                ],
                footer: "R2 is free up to 10 GB across both.",
              }}
            >
              <div className={cn("h-full", share >= 0.8 ? "bg-rose-500" : "bg-emerald-500")} style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
            </Tip>
            <p>
              Backups {fmtBytes(s.usedBytes)} of {fmtBytes(s.capBytes)} ({Math.round(share * 100)}%)
              {s.filesBucket?.configured ? `, stored files ${fmtBytes(filesUse)} of ${fmtBytes(s.filesBucket.capBytes)}` : ""}. R2 is free up to 10 GB across both.
            </p>
            {!showCap ? (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => (setCap(String(+(s.capBytes / 1e9).toFixed(1))), setShowCap(true))}>
                Change the cap
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5">
                  Cap
                  <input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" className="h-8 w-20 rounded-md border bg-background px-2 text-foreground" aria-label="Cap in GB" /> GB
                </label>
                <Button size="sm" disabled={busy === "cap"} onClick={() => void saveCap()}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowCap(false)}>
                  Cancel
                </Button>
              </div>
            )}
          </dd>

          {s.sizeCheck && (
            <>
              <dt className="font-medium">Size on the server</dt>
              <dd className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                {fmtBytes(s.sizeCheck.serverBytes)} of data (checked {fmtWhen(s.sizeCheck.at)}; the warning is at 50 GB). Biggest: {s.sizeCheck.biggest.slice(0, 3).map((b) => `${b.store} ${b.table} ${b.rows ? `${b.bytes.toLocaleString()} rows` : fmtBytes(b.bytes)}`).join(", ") || "–"}.
              </dd>
            </>
          )}
        </dl>
      )}

      {s?.configured && (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button size="sm" variant="outline" disabled={!!busy || s.running} onClick={() => void start("run", "/run?confirm=run")}>
            {(busy === "run" || s.running) && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}Back up now
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy || s.restoreRunning} onClick={() => void start("restore", "/restore-test?confirm=run")}>
            {(busy === "restore" || s.restoreRunning) && <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden />}Run the restore test now
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void start("size", "/size-check?confirm=run")}>
            Check sizes now
          </Button>
        </div>
      )}
      {s && !s.configured && <p className="text-xs text-rose-600">Off: {s.reason}</p>}
      <p className="text-[11px] text-muted-foreground">Source: the server's backup record{s?.last ? `, last written ${fmtWhen(s.last.at)}` : ""}. A backup counts only after it is read back from R2 and matches.</p>
    </section>
  );
}
