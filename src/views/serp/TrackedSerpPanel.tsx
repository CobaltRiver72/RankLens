// ---------------------------------------------------------------------------
// Tracked keywords, as the SERP Tracker's default list to check.
//
// The roster (trackedKeyword) carries a location and device for each keyword
// — set in the app or by Claude — and this is where they are checked: each
// keyword at its own saved place and device, "never checked" until it has
// been, and one action to check the ones selected. The cost guard is the same
// as the free-text panel's: an estimate to confirm first, and anything
// checked at that place and device in the last 12 hours left out unless
// re-checking is asked for.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Search } from "lucide-react";
import { db, type SerpCheck, type SerpDevice, type TrackedKeyword } from "@/lib/db";
import { DepthPicker, useSerpDepth } from "@/views/serp/DepthPicker";
import { estimateSerpRun, freshSerpKeywords, localPackLabel, matchDomainInItems, organicLabel, runSerpChecks, type ListingIdentity } from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH } from "@/lib/serp/depth";
import { toSerpLocation, type SerpLocation } from "@/lib/serp/location";
import { rosterKey } from "@/lib/rank/types";
import { ClaudeBadge } from "@/components/Provenance";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { organicCoordinate, resolveCheckPoint } from "@/lib/serp/point";
import type { SerpCheckedFrom } from "@/lib/serp/types";

interface Planned {
  loc: SerpLocation;
  device: SerpDevice;
  keywords: string[];
  fresh: number;
}

function sameLocation(c: SerpCheck, loc: SerpLocation): boolean {
  return loc.locationCode != null ? c.locationCode === loc.locationCode : (c.locationName || "").toLowerCase() === loc.locationName.toLowerCase();
}

export function TrackedSerpPanel({ projectId, projectDomain, identity }: { projectId: string; projectDomain?: string; identity?: ListingIdentity }) {
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const checks = useLiveQuery(() => db.serpCheck.where("projectId").equals(projectId).toArray(), [projectId]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [recheck, setRecheck] = React.useState(false);
  const [plan, setPlan] = React.useState<{ groups: Planned[]; count: number; depth: number; usd: number } | null>(null);
  const [depth, setDepth] = useSerpDepth();
  const [running, setRunning] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string>("");

  const rows = React.useMemo(() => {
    return (tracked ?? [])
      .map((k) => {
        const loc = toSerpLocation(k.location);
        const device: SerpDevice = k.device ?? "desktop";
        const mine = (checks ?? [])
          .filter((c) => !c.error && rosterKey(c.keyword) === rosterKey(k.query) && c.device === device && (!loc || sameLocation(c, loc)))
          .sort((a, b) => b.checkedAt - a.checkedAt);
        const last = mine[0];
        return { k, loc, device, last, match: last ? matchDomainInItems(last.items, projectDomain, identity) : undefined };
      })
      .sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || a.k.query.localeCompare(b.k.query));
  }, [tracked, checks, projectDomain, identity]);

  // Start with the never-checked, checkable keywords selected.
  const seeded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!tracked || seeded.current === projectId) return;
    seeded.current = projectId;
    setSelected(new Set(rows.filter((r) => !r.last && r.loc).map((r) => r.k.id)));
  }, [tracked, rows, projectId]);

  if (!tracked || tracked.length === 0) return null;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function estimate() {
    setMessage("");
    const groups = new Map<string, Planned>();
    for (const r of rows) {
      if (!selected.has(r.k.id) || !r.loc) continue;
      const key = `${r.loc.locationName}|${r.device}`;
      if (!groups.has(key)) groups.set(key, { loc: r.loc, device: r.device, keywords: [], fresh: 0 });
      groups.get(key)!.keywords.push(r.k.query);
    }
    for (const g of groups.values()) {
      if (recheck) continue;
      const fresh = await freshSerpKeywords(projectId, { locationScope: g.loc.scope, locationCode: g.loc.locationCode, locationName: g.loc.locationName, device: g.device, depth });
      const due = g.keywords.filter((k) => !fresh.has(k.toLowerCase()));
      g.fresh = g.keywords.length - due.length;
      g.keywords = due;
    }
    const list = [...groups.values()];
    const count = list.reduce((n, g) => n + g.keywords.length, 0);
    setPlan({ groups: list, count, depth, usd: estimateSerpRun(count, depth).estUsd });
  }

  async function run() {
    if (!plan) return;
    let checked = 0;
    let errors = 0;
    try {
      // A keyword with a confirmed shop pin (or a point of its own) is checked from that exact spot, not the city.
      const project = await db.project.get(projectId);
      const pointOf = new Map<string, { coordinate: string; from: SerpCheckedFrom }>();
      for (const r of rows) {
        const pt = resolveCheckPoint(project, r.k);
        if (pt) pointOf.set(r.k.query, { coordinate: organicCoordinate(pt), from: { kind: pt.kind, label: pt.label, lat: pt.lat, lng: pt.lng } });
      }
      for (const g of plan.groups.filter((x) => x.keywords.length)) {
        setRunning(`${g.loc.locationName} · ${g.device}`);
        const points = Object.fromEntries(g.keywords.filter((k) => pointOf.has(k)).map((k) => [k, pointOf.get(k)!]));
        const res = await runSerpChecks(
          { projectId, keywords: g.keywords, locationScope: g.loc.scope, locationCode: g.loc.locationCode, locationName: g.loc.locationName, device: g.device, depth: plan.depth, points },
          (_p, m) => setRunning(`${g.loc.locationName} · ${g.device}: ${m}`),
        );
        checked += res.checked;
        errors += res.errors;
      }
      setMessage(`Checked ${checked} keyword${checked === 1 ? "" : "s"}${errors ? ` · ${errors} error${errors === 1 ? "" : "s"}` : ""}.`);
    } catch (e) {
      setMessage(`${checked ? `Checked ${checked}, then: ` : ""}${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(null);
      setPlan(null);
    }
  }

  const checkable = rows.filter((r) => r.loc);
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold leading-tight">Tracked keywords</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Each checked at its own saved location and device. {rows.filter((r) => !r.last).length} never checked.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(checkable.map((r) => r.k.id)))}>
            Select all
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            None
          </Button>
        </div>
      </div>
      <div className="max-h-64 overflow-auto rounded-md border scrollbar-thin">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-8 px-2 py-1.5" />
              <th className="px-2 py-1.5 font-medium">Keyword</th>
              <th className="px-2 py-1.5 font-medium">Location</th>
              <th className="px-2 py-1.5 font-medium">Device</th>
              <th className="px-2 py-1.5 font-medium">Last check</th>
              <th className="px-2 py-1.5 text-right font-medium">Organic</th>
              <th className="px-2 py-1.5 text-right font-medium">Local pack</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k.id} className="border-t">
                <td className="px-2 py-1.5">
                  <input
                    type="checkbox"
                    disabled={!r.loc || !!running}
                    checked={selected.has(r.k.id)}
                    onChange={() => toggle(r.k.id)}
                    aria-label={`Check ${r.k.query}`}
                    className="h-3.5 w-3.5"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    {r.k.query}
                    <ClaudeBadge row={r.k as TrackedKeyword} />
                  </span>
                </td>
                <td className={cn("px-2 py-1.5 text-xs", !r.loc && "text-amber-700")} title={r.loc?.locationName}>
                  {r.loc ? r.k.location : r.k.location ? `can't read "${r.k.location}"` : "no location saved"}
                </td>
                <td className="px-2 py-1.5 text-xs">{r.device}</td>
                <td className="px-2 py-1.5 text-xs">
                  {r.last ? (
                    <span>
                      {new Date(r.last.checkedAt).toLocaleDateString()}
                      {/* The depth THAT check actually ran at — picking a shallower depth above does nothing to a
                          keyword whose displayed numbers still come from an older, deeper check (see the
                          "fresh, skipped" note below the table): this is the one place that stays honest about it. */}
                      <span className="text-muted-foreground"> · top {r.last.depth ?? LEGACY_SERP_DEPTH}</span>
                    </span>
                  ) : (
                    <span className="font-medium text-amber-700">never checked</span>
                  )}
                </td>
                {/* The same words as the history table: "Not in top N" / "Not in pack" when the client was
                    looked for and not found, so "not ranking" never reads as "no data". */}
                <td className={cn("px-2 py-1.5 text-right text-xs tabular-nums", r.last && r.match?.organicPosition == null && "text-amber-700")}>
                  {r.last ? organicLabel(r.last.items, r.match?.organicPosition) : ""}
                </td>
                <td className={cn("px-2 py-1.5 text-right text-xs", r.last && r.match?.localPackPosition == null && r.last.items.some((it) => it.type === "local_pack") && "text-amber-700")}>
                  {r.last ? localPackLabel(r.last.items, r.match?.localPackPosition) : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!plan && !running && (
          <Button onClick={() => void estimate()} disabled={selected.size === 0}>
            <Search className="h-4 w-4" /> {selected.size ? `Check ${selected.size} selected` : "Select keywords to check"}
          </Button>
        )}
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={recheck} onChange={(e) => setRecheck(e.target.checked)} disabled={!!running} className="h-3.5 w-3.5" />
          Re-check keywords already checked in the last 12 hours
        </label>
        <DepthPicker value={depth} onChange={setDepth} disabled={!!running || !!plan} />
        {running && (
          <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {running}
          </span>
        )}
        {message && !running && <span className="text-xs text-emerald-700">{message}</span>}
      </div>
      {plan && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <span className="min-w-0">
            {plan.count === 0
              ? `Nothing to check: every selected keyword already has a check from the last 12 hours at least as deep as top ${plan.depth} — picking a shallower depth doesn't force a new one. Tick "Re-check" to run them anyway.`
              : `${plan.groups
                  .filter((g) => g.keywords.length || g.fresh)
                  .map(
                    (g) =>
                      `${g.loc.locationName} · ${g.device}: ${g.keywords.length}${g.fresh ? ` (${g.fresh} already at least top ${plan.depth} in the last 12h, skipped)` : ""}`,
                  )
                  .join(" · ")} = ${plan.count} check${plan.count === 1 ? "" : "s"} of the top ${plan.depth} · est. $${plan.usd.toFixed(4)}`}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPlan(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void run()} disabled={plan.count === 0}>
              <Search className="h-4 w-4" /> Run check
            </Button>
          </span>
        </div>
      )}
    </section>
  );
}
