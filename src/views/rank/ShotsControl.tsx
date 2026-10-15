// "Report screenshots" in SERP Tracker (docs/LOCAL-AND-AI-PLAN.md, phase R): a picture of what Google showed for the client's most important keywords,
// once a month, kept in the file store for the client report. PAID ($0.004 a picture), per client, OFF until switched on: the switch shows the
// monthly cost and asks a second click (ConfirmCost). Single pictures are taken from a check's detail ("Save a picture of this search").
// `compact`: only "See the price for this month's set", the last set and the pictures, for under the Tracking setup's row (the form there
// switches it on and off and sets "up to N").

import * as React from "react";
import { Camera, Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { listShots, shotsPlan, takeSetNow, type ShotView } from "@/lib/shots/client";
import { monthlyShotsCost, normalizeReportShots } from "@/lib/shots/shots";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtMoney, fmtDateTime } from "@/lib/ui/format";

/** The pictures shown under the control; the rest are kept for the report. */
const SHOWN = 6;

export function ShotsControl({ project, keywords, onChanged, compact = false }: { project: Project; keywords: number; onChanged: () => void; compact?: boolean }) {
  const on = !!project.reportShots?.on;
  const cfg = normalizeReportShots(project.reportShots);
  const cost = monthlyShotsCost({ on: true, max: cfg.max }, keywords);
  const [busy, setBusy] = React.useState(false);
  const [looking, setLooking] = React.useState(false);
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

  const failed = (e: unknown) => `That did not work. Try again in a minute. (${e instanceof Error ? e.message : String(e)})`;

  async function save(next: boolean) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { reportShots: next ? { on: true, max: cfg.max, since: Date.now() } : { on: false, max: cfg.max }, updatedAt: Date.now() });
      onChanged();
    } catch (e) {
      setError(failed(e));
    } finally {
      setBusy(false);
    }
  }
  // The free first click: how many pictures this month's set is, and what they cost.
  async function ask() {
    setError("");
    setMsg("");
    setLooking(true);
    try {
      const r = await takeSetNow(project.id, false);
      if (r.pictures) setSetCost({ pictures: r.pictures, usd: r.costUsd });
      else setMsg("Nothing to take: this month's set has no new pictures.");
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : failed(e));
    } finally {
      setLooking(false);
    }
  }
  // The paid second click.
  async function take() {
    setBusy(true);
    setError("");
    try {
      const r = await takeSetNow(project.id, true);
      setMsg(r.taken ? `Took ${r.taken} picture${r.taken === 1 ? "" : "s"} (${fmtMoney(r.costUsd)}).` : "Nothing new to take.");
      setSetCost(null);
      setTick((n) => n + 1);
    } catch (e) {
      setError(failed(e));
    } finally {
      setBusy(false);
    }
  }

  const takeSet = setCost ? (
    <ConfirmCost size="sm" label={`Take ${setCost.pictures} picture${setCost.pictures === 1 ? "" : "s"}`} cost={`about ${fmtMoney(setCost.usd)}`} busy={busy} onConfirm={take} />
  ) : (
    <Button size="sm" variant="outline" disabled={busy || looking} onClick={() => void ask()} title="Shows how many pictures and the price first. Nothing is spent yet.">
      {looking && <Loader2 className="animate-spin" aria-hidden />}
      See the price for this month's set
    </Button>
  );
  const lastSet = <span className="text-xs text-muted-foreground">{plan?.lastSetAt ? `Last set ${fmtDateTime(plan.lastSetAt)}.` : "No set yet: the first is taken within about 15 minutes of the next check."}</span>;
  const pictures =
    shots.length > 0 ? (
      <div className="space-y-1.5">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Pictures kept">
          {shots.slice(0, SHOWN).map((s) => (
            <li key={s.checkId} className="min-w-0">
              <a href={s.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded-lg border bg-card" title={`${s.keyword} · ${s.location ?? ""} · searched ${fmtDateTime(s.checkedAt)}`}>
                <img src={s.url} alt={`Google results for ${s.keyword}, ${fmtDateTime(s.checkedAt)}`} loading="lazy" className="h-20 w-full object-cover object-top" />
              </a>
              <div className="truncate text-[11px] text-muted-foreground">
                {s.keyword} · {fmtDateTime(s.checkedAt)}
              </div>
            </li>
          ))}
        </ul>
        {shots.length > SHOWN && <p className="text-xs text-muted-foreground">{shots.length - SHOWN} more are kept for the client report.</p>}
      </div>
    ) : null;
  const notes = (
    <>
      {msg && <Note tone="good">{msg}</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </>
  );

  if (compact) {
    return (
      <div className="min-w-0 space-y-2 pl-6" aria-label="Report screenshots: this month's set">
        <div className="flex flex-wrap items-center gap-2">
          {takeSet}
          {lastSet}
        </div>
        {pictures}
        {notes}
      </div>
    );
  }

  return (
    <Card className="space-y-3 p-4 text-sm" aria-label="Report screenshots">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Camera className="h-5 w-5" aria-hidden />
        <span className="text-sm font-semibold">Report screenshots</span>
        <Chip variant={on ? "good" : "neutral"}>{on ? "On" : "Off"}</Chip>
        <span className="text-xs text-muted-foreground">A picture of Google's results for the most important keywords, once a month, for the client report. Paid; off until you switch it on.</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Up to {cost.pictures} keyword{cost.pictures === 1 ? "" : "s"} a month: <strong className="text-foreground">{fmtMoney(cost.usd)} a month</strong> ({fmtMoney(cost.perPicture)} a picture, kept in file storage), plus {fmtMoney(cost.perPicture)} for each new keyword's first picture.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!on ? (
          <ConfirmCost size="sm" label="Switch on" cost={`${fmtMoney(0)} → about ${fmtMoney(cost.usd)} a month`} disabled={busy || keywords === 0} onConfirm={() => save(true)} />
        ) : (
          <>
            {takeSet}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(false)}>
              Switch off
            </Button>
            {lastSet}
          </>
        )}
      </div>
      {pictures}
      {notes}
    </Card>
  );
}
