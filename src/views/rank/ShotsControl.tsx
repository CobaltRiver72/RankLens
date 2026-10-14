// "Report screenshots" in SERP Tracker (docs/LOCAL-AND-AI-PLAN.md, phase R): a picture of what Google showed for the client's most important keywords,
// once a month, kept in the file store for the client report. PAID ($0.004 a picture), per client, OFF until switched on: the switch shows the
// monthly cost and asks a second click. Single pictures are taken from a check's detail ("Save a picture of this search").
// `compact`: only "Take this month's set now…", the last set and the pictures, for under the Tracking setup's row (the form there
// switches it on and off and sets "up to N").

import * as React from "react";
import { Camera, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { listShots, shotsPlan, takeSetNow, type ShotView } from "@/lib/shots/client";
import { monthlyShotsCost, normalizeReportShots } from "@/lib/shots/shots";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const money = (n: number) => (n > 0 && n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function ShotsControl({ project, keywords, onChanged, compact = false }: { project: Project; keywords: number; onChanged: () => void; compact?: boolean }) {
  const on = !!project.reportShots?.on;
  const cfg = normalizeReportShots(project.reportShots);
  const cost = monthlyShotsCost({ on: true, max: cfg.max }, keywords);
  const [confirm, setConfirm] = React.useState<null | "on" | "set">(null);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [shots, setShots] = React.useState<ShotView[]>([]);
  const [plan, setPlan] = React.useState<Awaited<ReturnType<typeof shotsPlan>> | null>(null);
  const [setCost, setSetCost] = React.useState<{ pictures: number; usd: number } | null>(null);
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    let live = true;
    listShots(project.id).then((s) => live && setShots(s), () => live && setShots([]));
    if (on) shotsPlan(project.id).then((p) => live && setPlan(p), () => live && setPlan(null));
    return () => {
      live = false;
    };
  }, [project.id, on, tick]);

  async function save(next: boolean) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { reportShots: next ? { on: true, max: cfg.max, since: Date.now() } : { on: false, max: cfg.max }, updatedAt: Date.now() });
      setConfirm(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function ask() {
    setError("");
    setMsg("");
    try {
      const r = await takeSetNow(project.id, false);
      setSetCost({ pictures: r.pictures ?? 0, usd: r.costUsd });
      setConfirm("set");
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    }
  }
  async function take() {
    setBusy(true);
    setError("");
    try {
      const r = await takeSetNow(project.id, true);
      setMsg(r.taken ? `Took ${r.taken} picture${r.taken === 1 ? "" : "s"} (${money(r.costUsd)}).` : "Nothing new to take.");
      setConfirm(null);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const takeSet =
    confirm === "set" ? (
      <>
        <Button size="sm" disabled={busy || !setCost?.pictures} onClick={() => void take()}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} {setCost?.pictures ? `Yes, take ${setCost.pictures} for ${money(setCost.usd)}` : "Nothing to take"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
      </>
    ) : (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void ask()}>Take this month's set now…</Button>
    );
  const lastSet = <span className="text-xs text-muted-foreground">{plan?.lastSetAt ? `Last set ${day(plan.lastSetAt)}.` : "No set yet: the first is taken within about 15 minutes of the next check."}</span>;
  const pictures =
    shots.length > 0 ? (
      <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Pictures kept">
        {shots.slice(0, 12).map((s) => (
          <li key={s.checkId} className="w-32 shrink-0">
            <a href={s.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded border bg-background" title={`${s.keyword} · ${s.location ?? ""} · searched ${new Date(s.checkedAt).toLocaleString()}`}>
              <img src={s.url} alt={`Google results for ${s.keyword}, ${day(s.checkedAt)}`} loading="lazy" className="h-20 w-full object-cover object-top" />
            </a>
            <div className="truncate text-[11px] text-muted-foreground">{s.keyword} · {day(s.checkedAt)}</div>
          </li>
        ))}
      </ul>
    ) : null;
  if (compact) {
    return (
      <div className="min-w-0 space-y-1.5 pl-6" aria-label="Report screenshots: this month's set">
        <div className="flex flex-wrap items-center gap-2">
          {takeSet}
          {lastSet}
        </div>
        {pictures}
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-sm" aria-label="Report screenshots">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Camera className="h-4 w-4" aria-hidden />
        <span className="font-medium">Report screenshots</span>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", on ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" : "bg-muted text-muted-foreground")}>{on ? "On" : "Off"}</span>
        <span className="text-xs text-muted-foreground">A picture of Google's results for the most important keywords, once a month, for the client report. Paid; off until you switch it on.</span>
      </div>
      <p className="text-xs">
        Up to {cost.pictures} keyword{cost.pictures === 1 ? "" : "s"} a month: <strong>{money(cost.usd)} a month</strong> ({money(cost.perPicture)} a picture, kept in file storage), plus {money(cost.perPicture)} for each new keyword's first picture.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!on ? (
          confirm === "on" ? (
            <>
              <Button size="sm" disabled={busy} onClick={() => void save(true)}>Yes, spend about {money(cost.usd)} a month</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            </>
          ) : (
            <Button size="sm" disabled={busy || keywords === 0} onClick={() => setConfirm("on")}>Switch on · about {money(cost.usd)} a month</Button>
          )
        ) : (
          <>
            {takeSet}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(false)}>Switch off</Button>
            {lastSet}
          </>
        )}
      </div>
      {pictures}
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
