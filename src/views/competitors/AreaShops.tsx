// The All shops nearby tab (docs/LOCAL-AND-AI-PLAN.md, phase L3): every business in the client's categories around the shop, from a
// monthly Business Listings search. PAID, per client, OFF until switched on: the switch shows what a pull costs at most and asks a
// second click. A shop that was not in the first pull and shows up later is flagged NEW (and a change-log event says so).

import * as React from "react";
import { Loader2, MapPin, Store } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { areaPlan, areaPullEstimate, areaPullNow, areaShops, type AreaPlanResponse, type AreaShopsResponse } from "@/lib/area/client";
import { areaCostMax, areaCostPerMonth, newlyInRange, normalizeArea } from "@/lib/area/area";
import { confirmedHome } from "@/lib/serp/point";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const money = (n: number) => (n > 0 && n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function AreaShops({ project }: { project: Project }) {
  const cfg = normalizeArea(project.areaShops);
  const home = confirmedHome(project);
  const [data, setData] = React.useState<AreaShopsResponse | null>(null);
  const [plan, setPlan] = React.useState<AreaPlanResponse | null>(null);
  const [error, setError] = React.useState("");
  const [msg, setMsg] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState<null | "on" | "pull">(null);
  const [pullCost, setPullCost] = React.useState(0);
  const [onlyNew, setOnlyNew] = React.useState(false);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [n, setN] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    areaShops(project.id).then(
      (r) => alive && setData(r),
      (e) => alive && (setData(null), setError(e instanceof Error ? e.message : String(e))),
    );
    areaPlan(project.id).then((p) => alive && setPlan(p), () => {});
    return () => {
      alive = false;
    };
  }, [project.id, n, cfg.on]);

  async function save(next: typeof cfg) {
    setBusy(true);
    setError("");
    try {
      await db.project.update(project.id, { areaShops: next, updatedAt: Date.now() });
      setConfirm(null);
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function askPull() {
    setError("");
    setMsg("");
    try {
      const r = await areaPullEstimate(project.id);
      setPullCost(r.costMaxUsd);
      setConfirm("pull");
    } catch (e) {
      setError(/off for this client/i.test(String(e)) ? "Still syncing the switch to the server: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    }
  }
  async function pull() {
    setBusy(true);
    setError("");
    try {
      const r = await areaPullNow(project.id);
      setMsg(`Found ${r.found} shop${r.found === 1 ? "" : "s"}${r.baseline ? " (the first pull: the starting list; shops that appear later are flagged new)" : `, ${r.new} new`} · ${money(r.costUsd)}.`);
      setConfirm(null);
      setN((x) => x + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function watch(domain: string) {
    const known = project.competitorDomains ?? [];
    if (known.includes(domain)) return;
    await db.project.update(project.id, { competitorDomains: [...known, domain], updatedAt: Date.now() });
    setN((x) => x + 1);
  }

  // A shop that only came into range because the radius was widened is not a new shop (see newlyInRange).
  const all = React.useMemo(() => (data?.shops ?? []).map((s) => (s.isNew && newlyInRange(s, data?.pulls ?? []) ? { ...s, isNew: false } : s)), [data]);
  const shops = all.filter((s) => !onlyNew || s.isNew);
  const newCount = all.filter((s) => s.isNew).length;
  const markers: PinMarker[] = [
    ...(home ? [{ id: "home", lat: home.lat, lng: home.lng, kind: "shop" as const, label: "Your shop" }] : []),
    ...shops
      .filter((s) => s.lat != null && s.lng != null)
      .slice(0, 150)
      .map((s) => ({ id: s.cid, lat: s.lat as number, lng: s.lng as number, kind: "dot" as const, size: s.isNew ? 32 : 28, text: s.isNew ? "new" : s.mapKeywords ? String(s.mapKeywords) : "", color: s.isNew ? "#16a34a" : s.mapKeywords ? "#eab308" : "#94a3b8", label: `${s.title}${s.mapKeywords ? ` · in the map pack for ${s.mapKeywords} keyword${s.mapKeywords === 1 ? "" : "s"}` : ""}` })),
  ];
  const sel = shops.find((s) => s.cid === picked) ?? null;
  const blocked = plan?.blocked;

  return (
    <div className="space-y-4 pb-6">
      <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft" aria-labelledby="area-switch">
        <h3 id="area-switch" className="flex items-center gap-1.5 font-semibold leading-tight">
          <Store className="h-4 w-4" aria-hidden /> All shops nearby
          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", cfg.on ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200" : "bg-muted text-muted-foreground")}>{cfg.on ? "On" : "Off"}</span>
        </h3>
        <p className="text-xs text-muted-foreground">
          Once a month, every business in the searched categories{plan?.categories.names.length ? ` (${plan.categories.names.slice(0, 6).join(", ")})` : ""} within {cfg.radiusKm} km of the shop: how far, how well rated, and which of them already rank in the map pack. A shop that is not in the first list and shows up later is flagged <strong>new</strong>. Paid; off until you switch it on.
        </p>
        <p className="text-sm">
          A pull costs <strong>at most {money(areaCostMax())}</strong> ($0.012 for the search, $0.00036 for each of up to 150 shops), about {money(areaCostPerMonth())} a month.
        </p>
        {!home || blocked?.code === "no-pin" ? <p className="text-sm text-muted-foreground">Needs the shop's pin: confirm it in Client → Location first; the search is centered on it.</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {!cfg.on ? (
            confirm === "on" ? (
              <>
                <Button size="sm" disabled={busy || !home} onClick={() => void save({ ...cfg, on: true, since: Date.now() })}>Yes, spend up to {money(areaCostPerMonth())} a month</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
              </>
            ) : (
              <Button size="sm" disabled={busy || !home} onClick={() => setConfirm("on")}>Switch on · up to {money(areaCostPerMonth())} a month</Button>
            )
          ) : (
            <>
              {confirm === "pull" ? (
                <>
                  <Button size="sm" disabled={busy} onClick={() => void pull()}>
                    {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Yes, pull now (up to {money(pullCost)})
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
                </>
              ) : (
                <Button size="sm" variant="outline" disabled={busy || !home} onClick={() => void askPull()}>Pull now…</Button>
              )}
              <label className="flex items-center gap-1.5 text-sm">
                Radius
                <select value={cfg.radiusKm} disabled={busy} onChange={(e) => void save({ ...cfg, radiusKm: Number(e.target.value) })} className="h-8 rounded-md border bg-background px-2 text-sm">
                  {[...new Set([10, 25, 50, cfg.radiusKm ?? 25])].sort((a, b) => a - b).map((r) => (
                    <option key={r} value={r}>{r} km</option>
                  ))}
                </select>
              </label>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save({ ...cfg, on: false })}>Switch off</Button>
            </>
          )}
        </div>
        {cfg.on && <p className="text-xs text-muted-foreground">{data?.lastPullAt ? `Last pull ${day(data.lastPullAt)}${data.pulls[0] ? `: ${data.pulls[0].found} shops, ${money(data.pulls[0].costUsd)}` : ""}.` : "Not pulled yet: the first pull happens within about 15 minutes, or press Pull now."}</p>}
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </section>

      {!data ? (
        <p className="text-sm text-muted-foreground">{error ? "" : "Reading the shops…"}</p>
      ) : !data.shops.length ? (
        <EmptyState icon={MapPin} title="No shops stored yet" description={cfg.on ? "The switch is on; the first pull fills this in." : `Switch “All shops nearby” on above (about ${money(areaCostPerMonth())} a month at most) to see every competing shop within ${cfg.radiusKm} km of yours.`} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>{data.shops.length} shops within {data.tracking.radiusKm} km</span>
            {newCount > 0 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200">{newCount} new</span>}
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Only new</label>
            <span className="text-xs text-muted-foreground">From the pull of {day(data.lastPullAt ?? Date.now())}{data.firstPullAt && data.firstPullAt !== data.lastPullAt ? `; “new” means not in the first list (${day(data.firstPullAt)})` : ""}.</span>
          </div>
          {home && <PinMap center={home} zoom={11} height={320} fitKey={`${shops.length}|${onlyNew}`} markers={markers} onPick={(id) => setPicked(id === "home" ? null : id)} label="Every shop near yours" />}
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
            <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-red-600" />your shop</li>
            <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-[#16a34a]" />new</li>
            <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-[#eab308]" />in the map pack (the number is how many keywords)</li>
            <li className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full bg-[#94a3b8]" />not in the map pack</li>
          </ul>
          <div className="relative max-w-full overflow-x-auto rounded-md border">
            <table className="w-full min-w-[44rem] text-sm">
              <caption className="sr-only">Shops near yours</caption>
              <thead className="bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">Shop</th>
                  <th scope="col" className="px-2 py-1.5 font-medium">Category</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">Rating</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">Reviews</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">Away</th>
                  <th scope="col" className="px-2 py-1.5 font-medium">Ranks for</th>
                  <th scope="col" className="px-2 py-1.5 font-medium"><span className="sr-only">Watch</span></th>
                </tr>
              </thead>
              <tbody>
                {shops.map((s) => (
                  <tr key={s.cid} className={cn("border-t", (sel?.cid === s.cid) && "bg-primary/5")}>
                    <td className="px-2 py-1.5 align-top">
                      <button type="button" onClick={() => setPicked(s.cid)} className="max-w-[14rem] rounded text-left font-medium [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s.title}</button>
                      {s.isNew && <span className="ml-1.5 rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200">new</span>}
                      {s.claimed === false && <span className="ml-1.5 text-[10px] text-muted-foreground">not claimed</span>}
                      <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{s.domain ?? "no website"}</div>
                    </td>
                    <td className="max-w-[12rem] px-2 py-1.5 align-top text-xs [overflow-wrap:anywhere]">{s.category ?? "—"}</td>
                    <td className="px-2 py-1.5 text-right align-top tabular-nums">{s.rating != null ? s.rating.toFixed(1) : "—"}</td>
                    <td className="px-2 py-1.5 text-right align-top tabular-nums">{s.reviews ?? "—"}</td>
                    <td className="px-2 py-1.5 text-right align-top tabular-nums">{s.km != null ? `${s.km} km` : "—"}</td>
                    <td className="px-2 py-1.5 align-top text-xs">{s.mapKeywords ? `${s.mapKeywords} keyword${s.mapKeywords === 1 ? "" : "s"} in the map pack (best #${s.bestMaps})` : "none"}</td>
                    <td className="px-2 py-1.5 align-top">
                      {s.domain ? (
                        <Button size="sm" variant={s.watched ? "ghost" : "outline"} disabled={s.watched} onClick={() => void watch(s.domain as string)} aria-label={`Watch ${s.title} as a competitor`}>
                          {s.watched ? "Watching" : "Watch"}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground" title="A competitor is a website; this shop has none listed">no website</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sel && <p className="rounded-md border bg-card p-3 text-sm" aria-live="polite">{sel.title}: {[sel.category, sel.address, sel.km != null ? `${sel.km} km from your shop` : null].filter(Boolean).join(" · ")}</p>}
        </>
      )}
    </div>
  );
}
