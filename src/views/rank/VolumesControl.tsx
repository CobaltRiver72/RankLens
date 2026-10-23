// "Keyword volumes" in SERP Tracker (docs/LOCAL-AND-AI-PLAN.md, phase D): each tracked keyword's searches a month in its own city and what
// ranking #1 is worth. PAID, per client, OFF until switched on: the switch shows the monthly cost and asks a second click (ConfirmCost).
// A lookup takes 1-3 hours to be answered, so the numbers fill in later. `compact`: only "See the price to refresh" and the status, for
// under the Tracking setup's row (the form there switches it on and off).

import * as React from "react";
import { Loader2, TrendingUp } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { volumesEstimate, volumesPullNow, type VolumesResponse } from "@/lib/volumes/client";
import { volumesCost } from "@/lib/volumes/volumes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtAgo, fmtMoney } from "@/lib/ui/format";

export function VolumesControl({ project, data, onChanged, compact = false }: { project: Project; data: VolumesResponse | null; onChanged: () => void; compact?: boolean }) {
  const on = !!project.keywordVolumes?.on;
  const [pullCost, setPullCost] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [looking, setLooking] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const cost = data?.cost;

  const failed = (e: unknown) => `That did not work. Try again in a minute. (${e instanceof Error ? e.message : String(e)})`;

  async function save(next: boolean) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { keywordVolumes: next ? { on: true, since: Date.now(), ...(project.keywordVolumes?.once ? { once: true } : {}) } : { ...project.keywordVolumes, on: false }, updatedAt: Date.now() });
      onChanged();
    } catch (e) {
      setError(failed(e));
    } finally {
      setBusy(false);
    }
  }
  // The free first click: what a refresh would cost.
  async function ask() {
    setError("");
    setMsg("");
    setLooking(true);
    try {
      const r = await volumesEstimate(project.id);
      setPullCost(r.cost.usd);
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : failed(e));
    } finally {
      setLooking(false);
    }
  }
  // The paid second click.
  async function pull() {
    setBusy(true);
    setError("");
    try {
      const r = await volumesPullNow(project.id);
      const miss = r.unknown?.length ? ` Google Ads' list has no place called ${r.unknown.map((u) => u.split(",")[0]).join(", ")}: its keywords were not asked (check their location).` : "";
      const long = r.tooLong?.length ? ` ${r.tooLong.length} keyword${r.tooLong.length === 1 ? " is" : "s are"} too long for Google Ads (80 characters, 10 words) and show no number.` : "";
      setMsg((r.posted ? `Asked Google Ads for ${r.posted} place${r.posted === 1 ? "" : "s"} (${fmtMoney(r.costUsd)}). The answers come in 1–3 hours.` : "Nothing new to ask: the last lookups are still waiting for their answers.") + miss + long);
      setPullCost(null);
      onChanged();
    } catch (e) {
      setError(failed(e));
    } finally {
      setBusy(false);
    }
  }

  const refresh =
    pullCost != null ? (
      <ConfirmCost size="sm" label="Refresh now" cost={`about ${fmtMoney(pullCost)}`} busy={busy} onConfirm={pull} />
    ) : (
      <Button size="sm" variant="outline" disabled={busy || looking || (data?.pending ?? 0) > 0} onClick={() => void ask()} title="Shows the price first. Nothing is spent yet.">
        {looking && <Loader2 className="animate-spin" aria-hidden />}
        See the price to refresh
      </Button>
    );
  const pending = data?.pending ?? 0;
  const when = <span className="text-xs text-muted-foreground">{pending > 0 ? `${pending} lookup${pending === 1 ? " is" : "s are"} waiting for Google's answer (1–3 hours).` : data?.lastAt ? `Updated ${fmtAgo(data.lastAt)}.` : "Not asked yet: the first lookups are sent within about 15 minutes."}</span>;
  const notes = (
    <>
      {msg && <Note tone="good">{msg}</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </>
  );
  if (compact) {
    return (
      <div className="space-y-2 pl-6" aria-label="Keyword volumes: refresh">
        <div className="flex flex-wrap items-center gap-2">
          {refresh}
          {when}
        </div>
        {data?.noPlace.length ? <p className="text-xs text-muted-foreground">{data.noPlace.length} keyword{data.noPlace.length === 1 ? " has" : "s have"} no location, so no number.</p> : null}
        {notes}
      </div>
    );
  }

  return (
    <Card className="space-y-3 p-4 text-sm" aria-label="Keyword volumes">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <TrendingUp className="h-5 w-5" aria-hidden />
        <span className="text-sm font-semibold">Keyword volumes</span>
        <Chip variant={on ? "good" : "neutral"}>{on ? (project.keywordVolumes?.once ? "On, read once" : "On") : "Off"}</Chip>
        <span className="text-xs text-muted-foreground">Searches a month in each keyword's own city, and what ranking #1 is worth (an estimate). Paid; off until you switch it on.</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {cost ? (
          <>
            {cost.keywords} keyword{cost.keywords === 1 ? "" : "s"} in {cost.places} place{cost.places === 1 ? "" : "s"}: {cost.tasks} lookup{cost.tasks === 1 ? "" : "s"} {data?.once ? "once" : "a month"}, <strong className="text-foreground">{fmtMoney(cost.usd)} {data?.once ? "one time, no monthly refresh" : "a month"}</strong> ({fmtMoney(volumesCost(1))} a lookup; up to {fmtMoney(cost.worstUsd)} if a small city has no number and falls back to its county and state).
          </>
        ) : (
          "Working out the cost…"
        )}
        {data?.noPlace.length ? ` ${data.noPlace.length} keyword${data.noPlace.length === 1 ? " has" : "s have"} no location, so no number.` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!on ? (
          cost ? (
            <ConfirmCost size="sm" label="Switch on" cost={`${fmtMoney(0)} → about ${fmtMoney(cost.usd)} a month`} disabled={busy || cost.tasks === 0} onConfirm={() => save(true)} />
          ) : (
            <Button size="sm" disabled>
              Switch on · working out the cost…
            </Button>
          )
        ) : (
          <>
            {refresh}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(false)}>
              Switch off
            </Button>
          </>
        )}
        {on && when}
      </div>
      {notes}
    </Card>
  );
}
