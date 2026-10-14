// The Business profiles tab (docs/LOCAL-AND-AI-PLAN.md, phase L1): the client's Google Business Profile next to its main
// competitors', what to fix, and the per-client "GBP tracking" switch (paid, OFF until switched on, cost shown first).
//
// The comparison is FREE: it is built on the server from the map checks already stored (categories, rating, reviews, photos,
// claimed, hours), with their date. Review pace, reply rate and posting need GBP tracking; without it those columns are not
// shown, and the page says what switching it on would add and cost.

import * as React from "react";
import { Building2, Check, Loader2, MapPin, TriangleAlert, X } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { gbpCompare, gbpPlan, gbpRunEstimate, gbpRunNow, type GbpCompareResponse, type GbpPlanResponse } from "@/lib/gbp/client";
import type { ColumnKey, GbpRow } from "@/lib/gbp/compare";
import { REVIEWS_BACKFILL, normalizeTracking } from "@/lib/gbp/tracking";
import { reviewsCost, usd } from "@/lib/dataforseo/prices";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { BusinessDrawer } from "@/views/competitors/BusinessDrawer";
import { GbpGap } from "@/views/competitors/GbpGap";
import { cn } from "@/lib/utils";

const money = (n: number) => (n > 0 && n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pct = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n * 100)}%`);

const TINT = "bg-amber-100/70 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100";

function Cell({ row, col, trails, title, children, className }: { row: GbpRow; col?: ColumnKey; trails: GbpCompareResponse["table"]["trails"]; title?: string; children: React.ReactNode; className?: string }) {
  const tinted = row.isYou && col && trails[col];
  return (
    <td className={cn("px-2 py-1.5 align-top tabular-nums", tinted && TINT, className)} title={(tinted ? "You trail most competitors here. " : "") + (title ?? "")}>
      {children}
    </td>
  );
}

function sourceNote(r: GbpRow): string {
  return r.source === "profile" ? `Daily profile snapshot of ${r.asOf}` : `Map check of ${day(r.checkedAt)}`;
}

function FixBox({ g }: { g: GbpCompareResponse }) {
  if (!g.table.you) return null;
  return (
    <section className="rounded-xl border bg-card p-4 shadow-soft" aria-labelledby="gbp-fix">
      <h3 id="gbp-fix" className="flex items-center gap-1.5 font-semibold leading-tight">
        <TriangleAlert className="h-4 w-4 text-amber-600" aria-hidden /> What to fix
      </h3>
      {g.fixes.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {g.table.competitors.length < 2 ? "Not enough competitors on Google Maps yet to compare with: it needs at least two." : "Nothing stands out: your profile is level with its competitors on everything compared here."}
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {g.fixes.map((f) => (
            <li key={f.id} className="rounded-md border bg-background p-2.5 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", f.severity === "high" ? "bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200" : "bg-muted text-muted-foreground")}>{f.severity === "high" ? "Fix first" : "Worth fixing"}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{f.text}</span>
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {f.evidence.map((e) => (
                  <li key={e} className="[overflow-wrap:anywhere]">{e}</li>
                ))}
                <li>Source: {f.source === "tracking" ? "GBP tracking" : "the map checks"}{g.table.checkedAt && f.source === "maps check" ? `, ${day(g.table.checkedAt)}` : ""}</li>
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Table({ g, onOpen }: { g: GbpCompareResponse; onOpen: (r: GbpRow) => void }) {
  const { table } = g;
  const paid = table.hasPaid;
  return (
    <div className="relative max-w-full overflow-x-auto rounded-md border">
      <table className="w-full min-w-[44rem] text-sm">
        <caption className="sr-only">Business profiles: you and your main competitors</caption>
        <thead className="bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-2 py-1.5 font-medium">Business</th>
            <th scope="col" className="px-2 py-1.5 font-medium">Category</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Rating</th>
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Reviews</th>
            {paid && <th scope="col" className="px-2 py-1.5 text-right font-medium">Last 30 d</th>}
            {paid && <th scope="col" className="px-2 py-1.5 text-right font-medium">Replied</th>}
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Photos</th>
            {paid && <th scope="col" className="px-2 py-1.5 text-right font-medium">Posts 30 d</th>}
            <th scope="col" className="px-2 py-1.5 text-right font-medium">Hours / week</th>
            <th scope="col" className="px-2 py-1.5 text-center font-medium">Claimed</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r) => {
            const src = sourceNote(r);
            return (
              <tr key={r.key} className={cn("border-t", r.isYou && "bg-primary/5 font-medium")}>
                <td className="px-2 py-1.5 align-top">
                  <button type="button" onClick={() => onOpen(r)} className="block max-w-[14rem] rounded text-left [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open ${r.name}'s profile`}>
                    {r.name}
                  </button>
                  <div className="text-[11px] font-normal text-muted-foreground">
                    {r.isYou ? "You" : `${r.mapKeywords} keyword${r.mapKeywords === 1 ? "" : "s"} in the map top 10`}
                  </div>
                </td>
                <Cell row={r} col="categories" trails={table.trails} className="tabular-nums-none max-w-[14rem]" title={[r.primaryCategory, ...r.categories].filter(Boolean).join(", ") + ` · ${src}`}>
                  <span className="[overflow-wrap:anywhere] font-normal">{r.primaryCategory ?? "—"}</span>
                  {r.categories.length > 0 && <span className="text-[11px] text-muted-foreground"> +{r.categories.length}</span>}
                </Cell>
                <Cell row={r} col="rating" trails={table.trails} className="text-right" title={src}>
                  {r.rating != null ? r.rating.toFixed(1) : "—"}
                </Cell>
                <Cell row={r} col="reviews" trails={table.trails} className="text-right" title={src}>
                  {r.reviews != null ? r.reviews.toLocaleString() : "—"}
                </Cell>
                {paid && (
                  <Cell row={r} col="reviews30" trails={table.trails} className="text-right" title={r.reviews30 != null ? `${r.reviews30} in 30 days, ${r.reviews90} in 90, from ${r.reviewsStored} reviews read` : "Not read yet"}>
                    {r.reviews30 ?? "—"}
                  </Cell>
                )}
                {paid && (
                  <Cell row={r} col="replyRate" trails={table.trails} className="text-right" title={r.medianReplyHours != null ? `Median ${r.medianReplyHours} hours to reply` : undefined}>
                    {pct(r.replyRate)}
                  </Cell>
                )}
                <Cell row={r} col="photos" trails={table.trails} className="text-right" title={src}>
                  {r.photos ?? "—"}
                </Cell>
                {paid && (
                  <Cell row={r} col="posts30" trails={table.trails} className="text-right" title={r.lastPostAt ? `Last post ${day(r.lastPostAt)}` : "No post read"}>
                    {r.posts30 ?? "—"}
                  </Cell>
                )}
                <Cell row={r} col="hours" trails={table.trails} className="text-right" title={r.openDays != null ? `Open ${r.openDays} days · ${src}` : src}>
                  {r.hoursPerWeek != null ? r.hoursPerWeek : "—"}
                </Cell>
                <Cell row={r} col="claimed" trails={table.trails} className="text-center" title={src}>
                  {r.claimed == null ? "—" : r.claimed ? <Check className="mx-auto h-4 w-4 text-emerald-600" aria-label="Claimed" /> : <X className="mx-auto h-4 w-4 text-red-600" aria-label="Not claimed" />}
                </Cell>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The "GBP tracking" switch: OFF until switched on, the monthly cost shown, a second click to spend. */
function Tracking({ project, g, onChanged }: { project: Project; g: GbpCompareResponse; onChanged: () => void }) {
  const live = normalizeTracking(project.gbpTracking);
  const [opts, setOpts] = React.useState({ reviews: live.reviews !== false, posts: live.posts !== false, backfill: !!live.backfill });
  const [plan, setPlan] = React.useState<GbpPlanResponse | null>(null);
  const [confirm, setConfirm] = React.useState<null | "on" | "run" | "more">(null);
  const [runCost, setRunCost] = React.useState<{ costUsd: number; businesses: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    gbpPlan(project.id, opts).then(
      (p) => alive && setPlan(p),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [project.id, opts.reviews, opts.posts, opts.backfill, g.asOf]);

  async function save(next: typeof live) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { gbpTracking: next, updatedAt: Date.now() });
      setConfirm(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function askRun() {
    setError("");
    setMsg("");
    try {
      const r = await gbpRunEstimate(project.id);
      setRunCost({ costUsd: r.costUsd, businesses: r.businesses });
      setConfirm("run");
      if (r.costUsd === 0) setMsg("Nothing is due right now: profiles are read daily, reviews and posts weekly.");
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    }
  }
  async function run() {
    setBusy(true);
    setError("");
    try {
      const r = await gbpRunNow(project.id);
      setMsg(r.run ? `Read ${r.run.profile ?? 0} profiles, ${r.run.reviews ?? 0} review sets, ${r.run.posts ?? 0} post sets · ${money(Number(r.run.costUsd ?? 0))}.` : "Nothing was read.");
      setConfirm(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const cost = plan?.cost;
  const lastRead = Math.max(0, ...Object.values(g.runs).map((r) => r.okAt ?? 0));
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft" aria-labelledby="gbp-tracking">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id="gbp-tracking" className="flex items-center gap-1.5 font-semibold leading-tight">
            <Building2 className="h-4 w-4" aria-hidden /> GBP tracking
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", live.on ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" : "bg-muted text-muted-foreground")}>{live.on ? "On" : "Off"}</span>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Reads each competitor's Google profile every day (what changed, and when), their newest reviews and replies, and their posts, so you can see review pace, who answers reviews, and who posts. Paid; off until you switch it on.
          </p>
        </div>
      </div>

      {!g.hasMaps ? (
        <p className="text-sm text-muted-foreground">Needs the Google Maps checks first: switch on “Google Maps rank” in SERP Tracker → Tracking setup (about $0.0006 a check). They say which businesses to read.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={opts.reviews} disabled={busy} onChange={(e) => (setOpts((o) => ({ ...o, reviews: e.target.checked, backfill: e.target.checked && o.backfill })), setConfirm(null))} /> Reviews (weekly)</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={opts.posts} disabled={busy} onChange={(e) => (setOpts((o) => ({ ...o, posts: e.target.checked })), setConfirm(null))} /> Posts (weekly)</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={opts.backfill && opts.reviews} disabled={busy || !opts.reviews} onChange={(e) => (setOpts((o) => ({ ...o, backfill: e.target.checked })), setConfirm(null))} /> Also read the last {REVIEWS_BACKFILL} reviews once{plan && opts.reviews ? ` (about ${money(usd(plan.businesses.length * reviewsCost(REVIEWS_BACKFILL)))} once)` : ""}</label>
          </div>
          <p className="text-sm" aria-live="polite">
            {plan && cost ? (
              <>
                Would read <strong>{plan.businesses.length} business{plan.businesses.length === 1 ? "" : "es"}</strong> ({plan.businesses.slice(0, 4).map((b) => b.name).join(", ")}
                {plan.businesses.length > 4 ? `, +${plan.businesses.length - 4}` : ""}){plan.chosen ? `, ${plan.chosen} of them map competitors you chose for main keywords (read first)` : ""}: about <strong>{money(cost.usd)} a month</strong> (profiles {money(cost.profilesUsd)}
                {opts.reviews ? `, reviews ${money(cost.reviewsUsd)}` : ""}
                {opts.posts ? `, posts ${money(cost.postsUsd)}` : ""}). Inside the server's daily DataForSEO limit.
              </>
            ) : (
              "Working out the cost…"
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {live.on ? (
              <>
                {confirm === "run" && runCost ? (
                  <>
                    {runCost.costUsd > 0 && (
                      <Button size="sm" disabled={busy} onClick={() => void run()}>
                        {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Yes, read now for {money(runCost.costUsd)}
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void askRun()}>Read now…</Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ ...live, on: false })}>Switch off</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ ...live, ...opts })}>Save options</Button>
              </>
            ) : confirm === "on" ? (
              <>
                <Button size="sm" disabled={busy || !plan || plan.businesses.length === 0} onClick={() => void save({ on: true, ...opts, since: Date.now(), businesses: plan?.businesses.length })}>
                  Yes, spend about {cost ? money(cost.usd) : "…"} a month
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
              </>
            ) : (
              <Button size="sm" disabled={busy || !plan || plan.businesses.length === 0} onClick={() => setConfirm("on")}>
                Switch on{cost ? ` · about ${money(cost.usd)} a month` : ""}
              </Button>
            )}
          </div>
          {live.on && g.wouldRead && g.wouldRead.businesses > g.trackedBusinesses.length && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100" role="status">
              <p>
                You chose map competitors, so reading all of them is <strong>{g.wouldRead.businesses} businesses</strong>, about <strong>{money(g.wouldRead.cost.usd)} a month</strong> (now {g.trackedBusinesses.length}, {money(g.cost.usd)}). It reads {g.trackedBusinesses.length} until you agree.
              </p>
              {confirm === "more" ? (
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void save({ ...live, ...opts, businesses: g.wouldRead!.businesses })}>
                    Yes, read {g.wouldRead.businesses} businesses · about {money(g.wouldRead.cost.usd)} a month
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Not now</Button>
                </div>
              ) : (
                <Button size="sm" variant="outline" className="mt-1.5" disabled={busy} onClick={() => setConfirm("more")}>Read all {g.wouldRead.businesses}…</Button>
              )}
            </div>
          )}
          {live.on && <p className="text-xs text-muted-foreground">{lastRead ? `Last read ${new Date(lastRead).toLocaleString()}.` : "Not read yet: the first read happens within about 15 minutes, or press Read now."}</p>}
        </>
      )}
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}

export function BusinessProfiles({ project }: { project: Project }) {
  const [g, setG] = React.useState<(GbpCompareResponse & { ok: true }) | null>(null);
  const [error, setError] = React.useState("");
  const [open, setOpen] = React.useState<GbpRow | null>(null);
  const [n, setN] = React.useState(0);
  const [view, setView] = React.useState<"compare" | "gap">("compare");

  React.useEffect(() => {
    let alive = true;
    setError("");
    gbpCompare(project.id).then(
      (r) => alive && setG(r),
      (e) => alive && (setG(null), setError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      alive = false;
    };
  }, [project.id, n]);

  if (error) return <EmptyState icon={Building2} title="Business profiles couldn't be read" description={error} />;
  if (!g) return <p className="text-sm text-muted-foreground">Reading the stored map checks…</p>;
  if (!g.hasMaps || !g.table.rows.length) {
    return (
      <div className="space-y-4">
        <EmptyState icon={MapPin} title="No Google Maps checks stored yet" description="This tab compares your Google Business Profile with your competitors' using the Google Maps checks. Switch on “Google Maps rank” in SERP Tracker → Tracking setup (about $0.0006 a check, $0.07 a month for 4 keywords) and it fills in after the first check." />
        <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      </div>
    );
  }
  const you = g.table.you;
  const tabs = (
    <div role="tablist" aria-label="Business profiles view" className="inline-flex rounded-md border bg-muted p-0.5 text-sm">
      {(["compare", "gap"] as const).map((v) => (
        <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cn("rounded px-3 py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", view === v ? "bg-background shadow-sm" : "text-muted-foreground")}>
          {v === "compare" ? "Compare" : "Gap by keyword"}
        </button>
      ))}
    </div>
  );
  if (view === "gap") {
    return (
      <div className="space-y-4 pb-6">
        {tabs}
        <GbpGap project={project} />
        <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      </div>
    );
  }
  return (
    <div className="space-y-4 pb-6">
      {tabs}
      <p className="text-xs text-muted-foreground">
        {g.table.rows.length - (you ? 1 : 0)} competitor{g.table.rows.length - (you ? 1 : 0) === 1 ? "" : "s"}: the businesses in both the organic and the map top 10, then Google Maps' busiest. Numbers are from the map checks of {g.table.checkedAt ? day(g.table.checkedAt) : "—"}
        {g.table.hasPaid ? ", with daily profile snapshots and weekly reviews and posts where GBP tracking has read them" : ""}. Hover a number for its source.
      </p>
      {!you && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">Your own listing isn't in the stored map checks yet (it has to rank in the map pack's top 20 for one of the keywords). Confirm the shop's pin under Client → Location, or wait for a check where you appear.</p>}
      <FixBox g={g} />
      <Table g={g} onOpen={setOpen} />
      {!g.table.hasPaid && <p className="text-xs text-muted-foreground">Review pace, reply rate and posting come with GBP tracking, which is off.</p>}
      <Tracking project={project} g={g} onChanged={() => setN((x) => x + 1)} />
      <BusinessDrawer project={project} row={open} you={you} tracking={g.tracking} onClose={() => setOpen(null)} />
    </div>
  );
}
