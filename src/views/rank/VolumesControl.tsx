// "Keyword volumes" in SERP Tracker (docs/LOCAL-AND-AI-PLAN.md, phase D): each tracked keyword's searches a month in its own city and what
// ranking #1 is worth. PAID, per client, OFF until switched on: the switch shows the monthly cost and asks a second click. A task takes 1-3 hours
// to be answered, so the numbers fill in later. `compact`: only "Refresh now…" and the status, for under the Tracking setup's row (the
// form there switches it on and off).

import * as React from "react";
import { Loader2, TrendingUp } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { volumesEstimate, volumesPullNow, type VolumesResponse } from "@/lib/volumes/client";
import { volumesCost } from "@/lib/volumes/volumes";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const money = (n: number) => (n > 0 && n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export function VolumesControl({ project, data, onChanged, compact = false }: { project: Project; data: VolumesResponse | null; onChanged: () => void; compact?: boolean }) {
  const on = !!project.keywordVolumes?.on;
  const [confirm, setConfirm] = React.useState<null | "on" | "pull">(null);
  const [pullCost, setPullCost] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const cost = data?.cost;

  async function save(next: boolean) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { keywordVolumes: next ? { on: true, since: Date.now() } : { on: false }, updatedAt: Date.now() });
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
      const r = await volumesEstimate(project.id);
      setPullCost(r.cost.usd);
      setConfirm("pull");
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    }
  }
  async function pull() {
    setBusy(true);
    setError("");
    try {
      const r = await volumesPullNow(project.id);
      const miss = r.unknown?.length ? ` Google Ads' list has no place called ${r.unknown.map((u) => u.split(",")[0]).join(", ")}: its keywords were not asked (check their location).` : "";
      const long = r.tooLong?.length ? ` ${r.tooLong.length} keyword${r.tooLong.length === 1 ? " is" : "s are"} too long for Google Ads (80 characters, 10 words) and show no number.` : "";
      setMsg((r.posted ? `Asked Google Ads for ${r.posted} place${r.posted === 1 ? "" : "s"} (${money(r.costUsd)}). The answers come in 1–3 hours.` : "Nothing new to ask: the last tasks are still waiting for their answers.") + miss + long);
      setConfirm(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const refresh =
    confirm === "pull" ? (
      <>
        <Button size="sm" disabled={busy} onClick={() => void pull()}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Yes, ask now for {money(pullCost)}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
      </>
    ) : (
      <Button size="sm" variant="outline" disabled={busy || (data?.pending ?? 0) > 0} onClick={() => void ask()}>Refresh now…</Button>
    );
  const when = <span className="text-xs text-muted-foreground">{(data?.pending ?? 0) > 0 ? `${data!.pending} task${data!.pending === 1 ? " is" : "s are"} waiting for Google's answer (1–3 hours).` : data?.lastAt ? `Updated ${ago(data.lastAt)}.` : "Not asked yet: the first tasks are posted within about 15 minutes."}</span>;
  if (compact) {
    return (
      <div className="space-y-1 pl-6" aria-label="Keyword volumes: refresh">
        <div className="flex flex-wrap items-center gap-2">
          {refresh}
          {when}
        </div>
        {data?.noPlace.length ? <p className="text-xs text-muted-foreground">{data.noPlace.length} keyword{data.noPlace.length === 1 ? " has" : "s have"} no location, so no number.</p> : null}
        {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-sm" aria-label="Keyword volumes">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <TrendingUp className="h-4 w-4" aria-hidden />
        <span className="font-medium">Keyword volumes</span>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", on ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" : "bg-muted text-muted-foreground")}>{on ? "On" : "Off"}</span>
        <span className="text-xs text-muted-foreground">Searches a month in each keyword's own city, and what ranking #1 is worth (an estimate). Paid; off until you switch it on.</span>
      </div>
      <p className="text-xs">
        {cost ? (
          <>
            {cost.keywords} keyword{cost.keywords === 1 ? "" : "s"} in {cost.places} place{cost.places === 1 ? "" : "s"}: {cost.tasks} task{cost.tasks === 1 ? "" : "s"} a month, <strong>{money(cost.usd)} a month</strong> ({money(volumesCost(1))} a task; up to {money(cost.worstUsd)} if a small city has no number and falls back to its county and state).
          </>
        ) : (
          "Working out the cost…"
        )}
        {data?.noPlace.length ? ` ${data.noPlace.length} keyword${data.noPlace.length === 1 ? " has" : "s have"} no location, so no number.` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {!on ? (
          confirm === "on" ? (
            <>
              <Button size="sm" disabled={busy} onClick={() => void save(true)}>Yes, spend about {cost ? money(cost.usd) : "…"} a month</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            </>
          ) : (
            <Button size="sm" disabled={busy || !cost || cost.tasks === 0} onClick={() => setConfirm("on")}>Switch on{cost ? ` · about ${money(cost.usd)} a month` : ""}</Button>
          )
        ) : (
          <>
            {refresh}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(false)}>Switch off</Button>
          </>
        )}
        {on && when}
      </div>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
