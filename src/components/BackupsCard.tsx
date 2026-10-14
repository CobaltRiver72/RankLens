// ---------------------------------------------------------------------------
// Imports → Backups: the off-server copy of everything RankLens keeps (server/offsiteBackup.mjs, docs/DATA-PLAN.md §3). The last set and
// its size, what it holds, what is kept and for how long, the last restore test, the space used against the cap, and any alert.
// Every number is from the server's own backup record (GET /api/backup/offsite), with its time.
// ---------------------------------------------------------------------------

import * as React from "react";
import { AlertTriangle, CheckCircle2, DatabaseBackup, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { fmtDate } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { cn, fmtInt } from "@/lib/utils";
import { FILE_LABELS, capShare, fmtBytes, fmtWhen, keptForGood, lastBackupLine, restoreLine, type BackupStatus } from "@/lib/backups";
import { Tip } from "@/components/charts/BarTip";

async function call(method: "GET" | "POST", path: string): Promise<any> {
  const res = await fetch(`/api/backup/offsite${path}`, { method, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok && res.status !== 202) throw new Error(out?.message || out?.code || `HTTP ${res.status}`);
  return out;
}

const TONE: Record<string, string> = { good: "text-good", bad: "text-bad", none: "text-muted-foreground" };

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
  // A cap past 10 GB can cost money (R2 is free up to 10 GB across both buckets), so Save then asks once more with that on the button.
  const capGb = Number(cap);
  const capValid = cap.trim() !== "" && Number.isFinite(capGb);
  const capCostsMoney = capValid && capGb > 10;
  async function saveCap() {
    if (!capValid) return;
    await start("cap", `/cap?gb=${encodeURIComponent(String(capGb))}&confirm=cap`);
    setShowCap(false);
  }

  const last = s ? lastBackupLine(s) : null;
  const rest = s ? restoreLine(s) : null;
  const share = s ? capShare(s) : 0;
  const forGood = s ? keptForGood(s) : [];
  const filesUse = s?.filesBucket?.configured ? (s.filesBucket.usedBytes ?? 0) : 0;

  return (
    <Card className="space-y-3 p-4" aria-label="Backups">
      <div className="flex items-start gap-2">
        <DatabaseBackup className={cn("mt-0.5 shrink-0 text-muted-foreground", ICON.card)} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Backups</h3>
          <p className="text-xs text-muted-foreground">
            Every night RankLens copies everything it keeps (Search Console history, rankings, map scans, AI answers, reports, the clients' work) to Cloudflare R2, away from the server's own disk, and checks each copy after it lands.
          </p>
        </div>
      </div>

      {error && <Note tone="bad">{error}</Note>}
      {!s && !error && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className={cn(ICON.chip, "animate-spin")} aria-hidden /> Reading the backup record…
        </p>
      )}

      {s && (s.alerts?.length ?? 0) > 0 && (
        <ul className="space-y-2" aria-label="Backup alerts">
          {s.alerts!.map((a) => (
            <li key={a.kind}>
              <Note tone="bad">
                <span className="flex items-start gap-2">
                  <AlertTriangle className={cn(ICON.inline, "mt-0.5 shrink-0")} aria-hidden />
                  <span className="min-w-0">
                    {a.message} <span className="opacity-70">({fmtWhen(a.at)})</span>
                  </span>
                </span>
              </Note>
            </li>
          ))}
        </ul>
      )}

      {s && last && rest && (
        <dl className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="font-medium">Last backup</dt>
          <dd className={cn("min-w-0 [overflow-wrap:anywhere]", TONE[last.tone])}>
            {last.tone === "good" && <CheckCircle2 className={cn("mr-1 inline align-text-bottom", ICON.inline)} aria-hidden />}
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
              {s.sets.length ? `, from ${fmtDate(s.sets[0].date)} to ${fmtDate(s.sets[s.sets.length - 1].date)}` : ""}.
            </p>
            {forGood.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {forGood.map((g) => (
                  <li key={g.date} className="[overflow-wrap:anywhere]">
                    <span className="text-foreground">{fmtDate(g.date)}</span> kept for good: {g.why}
                  </li>
                ))}
              </ul>
            )}
            {(s.archives?.length ?? 0) > 0 && (
              <p className="mt-1">
                Saved before a client was deleted (kept 13 months): {s.archives!.map((a) => `${a.client}, ${fmtDate(a.date)}, ${fmtBytes(a.bytes)}`).join("; ")}.
              </p>
            )}
          </dd>

          <dt className="font-medium">Last restore test</dt>
          <dd className={cn("min-w-0 [overflow-wrap:anywhere]", TONE[rest.tone])}>
            {rest.tone === "good" && <CheckCircle2 className={cn("mr-1 inline align-text-bottom", ICON.inline)} aria-hidden />}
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
                  { label: "Backups", value: `${fmtBytes(s.usedBytes)} of ${fmtBytes(s.capBytes)} · ${Math.round(share * 100)}%`, swatchClass: share >= 0.8 ? "bg-bad" : "bg-good", strong: true },
                  ...(s.filesBucket?.configured ? [{ label: "Stored files", value: `${fmtBytes(filesUse)} of ${fmtBytes(s.filesBucket.capBytes)}` }] : []),
                ],
                footer: "R2 is free up to 10 GB across both.",
              }}
            >
              <div className={cn("h-full", share >= 0.8 ? "bg-bad" : "bg-good")} style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
            </Tip>
            <p>
              Backups {fmtBytes(s.usedBytes)} of {fmtBytes(s.capBytes)} ({Math.round(share * 100)}%)
              {s.filesBucket?.configured ? `, stored files ${fmtBytes(filesUse)} of ${fmtBytes(s.filesBucket.capBytes)}` : ""}. R2 is free up to 10 GB across both.
            </p>
            {!showCap ? (
              <Button size="sm" variant="ghost" onClick={() => (setCap(String(+(s.capBytes / 1e9).toFixed(1))), setShowCap(true))}>
                Change the cap
              </Button>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Cap in GB" className="w-32">
                    <Input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" />
                  </Field>
                  {capCostsMoney ? (
                    <ConfirmCost label="Save cap" cost="can cost money past 10 GB in all" busy={busy === "cap"} onConfirm={saveCap} />
                  ) : (
                    <Button disabled={busy === "cap" || !capValid} onClick={() => void saveCap()}>
                      Save
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => setShowCap(false)}>
                    Cancel
                  </Button>
                </div>
                {capCostsMoney && (
                  <Note tone="warning">
                    R2 is free up to 10 GB across both RankLens buckets (backups and stored files). {fmtInt(capGb)} GB for backups can cost money once the total passes 10 GB.
                  </Note>
                )}
              </div>
            )}
          </dd>

          {s.sizeCheck && (
            <>
              <dt className="font-medium">Size on the server</dt>
              <dd className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                {fmtBytes(s.sizeCheck.serverBytes)} of data (checked {fmtWhen(s.sizeCheck.at)}; the warning is at 50 GB). Biggest: {s.sizeCheck.biggest.slice(0, 3).map((b) => `${b.store} ${b.table} ${b.rows ? `${fmtInt(b.bytes)} rows` : fmtBytes(b.bytes)}`).join(", ") || "–"}.
              </dd>
            </>
          )}
        </dl>
      )}

      {s?.configured && (
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button size="sm" variant="outline" disabled={!!busy || s.running} onClick={() => void start("run", "/run?confirm=run")}>
            {(busy === "run" || s.running) && <Loader2 className="animate-spin" aria-hidden />}Back up now
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy || s.restoreRunning} onClick={() => void start("restore", "/restore-test?confirm=run")}>
            {(busy === "restore" || s.restoreRunning) && <Loader2 className="animate-spin" aria-hidden />}Run the restore test now
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void start("size", "/size-check?confirm=run")}>
            Check sizes now
          </Button>
        </div>
      )}
      {s && !s.configured && <Note tone="bad">Backups are off: {s.reason}</Note>}
      <p className="text-xs text-muted-foreground">Source: the server's backup record{s?.last ? `, last written ${fmtWhen(s.last.at)}` : ""}. A backup counts only after it is read back from R2 and matches.</p>
    </Card>
  );
}
