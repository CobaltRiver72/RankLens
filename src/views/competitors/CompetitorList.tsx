// The Competitors tab: organic competitors and map competitors, separately, and the ones in both.
// Built from the latest stored check of each keyword (lib/market/competitorsView.ts). Reads only.
// "Choose" adds a competitor to the client's list and to the keywords it ranks on.
// By service (docs/MARKET-PLAN-2.md §1): each row carries chips for the services it competes in ("PPF · Google #1", "Window tinting · Map 35%",
// red where it beats the client); a service filter narrows the lists; inside each list the biggest threat sorts first. The three lists are the
// place filter (Google, map, both); competitors only AI names are listed after them.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, MapPin, Search, Sparkles, Star } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { latestChecks, latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { buildCompetitorView, type CompetitorRow, type KeywordPos } from "@/lib/market/competitorsView";
import { footprintFor } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import type { CompetitorFootprint, CompetitorMap } from "@/lib/market/types";
import { CompetitorChips } from "@/views/market/Chips";
import { serviceLabel } from "@/views/market/format";
import { projectDomain } from "@/lib/projectDomain";
import { withCompetitors } from "@/lib/rank/competitors";
import { mapsMonthlyCost } from "@/lib/rank/mapsSchedule";
import { rosterKey } from "@/lib/rank/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const pos = (n: number | null, label: string) => (n == null ? null : `${label} #${n}`);
const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);

function WhereBadge({ where }: { where: CompetitorRow["where"] }) {
  const cls = where === "both" ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" : where === "maps" ? "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200" : "bg-muted text-muted-foreground";
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", cls)}>{where === "both" ? "Both: main competitor" : where === "maps" ? "Map pack only" : "Organic only"}</span>;
}

function KeywordLine({ k }: { k: KeywordPos }) {
  const parts = [pos(k.organic, "organic"), pos(k.maps, "maps")].filter(Boolean);
  return (
    <li className="flex min-w-0 flex-wrap gap-x-2">
      <span className="min-w-0 [overflow-wrap:anywhere]">{k.keyword}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">{parts.join(" / ")}</span>
    </li>
  );
}

function Row({ row, chosen, onChoose, busy, fp, service }: { row: CompetitorRow; chosen: boolean; onChoose: () => void; busy: boolean; fp: CompetitorFootprint | null; service: string | null }) {
  return (
    <li className="rounded-lg border bg-background p-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-[10rem] flex-1">
          <span className="font-medium [overflow-wrap:anywhere]">{row.name}</span>
          {row.domain && row.domain !== row.name && <span className="ml-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.domain}</span>}
          {row.directory && <span className="ml-1.5 text-xs text-muted-foreground">· directory</span>}
          {row.matchedBy === "name" && <span className="ml-1.5 text-xs text-muted-foreground" title="Its map listing has no website; matched to this domain by name">· matched by name</span>}
        </div>
        <WhereBadge where={row.where} />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {[pos(row.bestOrganic, "organic best"), pos(row.bestMaps, "maps best")].filter(Boolean).join(" · ")} · {row.keywords.length} keyword{row.keywords.length === 1 ? "" : "s"}
        </span>
        {row.domain ? (
          <Button size="sm" variant={chosen ? "ghost" : "outline"} disabled={chosen || busy} onClick={onChoose} aria-label={`Choose ${row.domain} as a competitor`}>
            {chosen ? "Chosen" : "Choose"}
          </Button>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground" title="A competitor is a website; this business has none listed">no website</span>
        )}
      </div>
      {fp && fp.services.length > 0 && (
        <div className="mt-1.5 space-y-0.5">
          <CompetitorChips tags={fp.tags} service={service} />
          {fp.threat > 0 && <p className="text-[11px] text-red-700 dark:text-red-300">Ahead of you in {fp.threat} service × place cell{fp.threat === 1 ? "" : "s"}.</p>}
        </div>
      )}
      {(row.rating != null || row.category || row.address) && (
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          {row.rating != null && (
            <span className="inline-flex items-center gap-0.5">
              <Star className="h-3 w-3" aria-hidden /> {Math.round(row.rating * 10) / 10}
              {row.votes != null ? ` (${row.votes})` : ""}
            </span>
          )}
          {row.category && <span>{row.category}</span>}
          {row.address && <span className="[overflow-wrap:anywhere]">{row.address}</span>}
        </div>
      )}
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Positions per keyword</summary>
        <ul className="mt-1 space-y-0.5 pl-3">
          {row.keywords.map((k) => (
            <KeywordLine key={k.keyword} k={k} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function Section({ title, icon, hint, rows, chosen, onChoose, busy, empty, map, service }: { title: string; icon: React.ReactNode; hint: string; rows: CompetitorRow[]; chosen: Set<string>; onChoose: (r: CompetitorRow) => void; busy: boolean; empty: string; map: CompetitorMap | null; service: string | null }) {
  const fps = React.useMemo(() => new Map(rows.map((r) => [r.key, footprintFor(map, { domain: r.domain, cid: r.cid, name: r.name })])), [rows, map]);
  // A service filter keeps the rows that compete in it; the biggest threat first (the entities' own order is kept for equal threats).
  const shown = React.useMemo(() => {
    const keep = service ? rows.filter((r) => fps.get(r.key)?.services.some((s) => s.service === service)) : rows;
    return map ? keep.map((r, n) => ({ r, n })).sort((a, b) => (fps.get(b.r.key)?.threat ?? 0) - (fps.get(a.r.key)?.threat ?? 0) || a.n - b.n).map((x) => x.r) : keep;
  }, [rows, fps, map, service]);
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <div>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          {icon} {title} <span className="font-normal text-muted-foreground">({rows.length})</span>
        </h3>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {shown.length === 0 ? (
        <p className="text-xs text-muted-foreground">{service && rows.length > 0 ? `None of these compete in ${serviceLabel(service)}.` : empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((r) => (
            <Row key={r.key} row={r} chosen={!!r.domain && chosen.has(r.domain)} onChoose={() => onChoose(r)} busy={busy} fp={fps.get(r.key) ?? null} service={service} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Competitors AI names (the questions, the keyword as typed, the AI Overview) that no Google list above holds. */
function AiOnly({ map, rows, service }: { map: CompetitorMap | null; rows: CompetitorRow[]; service: string | null }) {
  const list = React.useMemo(() => {
    if (!map) return [];
    const seen = new Set(rows.map((r) => footprintFor(map, { domain: r.domain, cid: r.cid, name: r.name })?.entityId).filter(Boolean));
    return map.competitors.filter((c) => !seen.has(c.entityId) && c.tags.some((t) => t.group === "ai") && (!service || c.services.some((s) => s.service === service)));
  }, [map, rows, service]);
  if (list.length === 0) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <div>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Sparkles className="h-4 w-4" aria-hidden /> Named by AI only <span className="font-normal text-muted-foreground">({list.length})</span>
        </h3>
        <p className="text-xs text-muted-foreground">Not in the stored Google or map top 10, but AI answers (to the questions, or to the keyword typed as it is) name them. To track one, add its website on a keyword's Competitors tab.</p>
      </div>
      <ul className="space-y-1.5">
        {list.map((c) => (
          <li key={c.entityId} className="rounded-lg border bg-background p-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium [overflow-wrap:anywhere]">{c.name}</span>
              {c.domains[0] && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.domains[0]}</span>}
              {c.threat > 0 && <span className="text-[11px] text-red-700 dark:text-red-300">ahead of you in {c.threat} cell{c.threat === 1 ? "" : "s"}</span>}
            </div>
            <CompetitorChips tags={c.tags} service={service} className="mt-1" />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CompetitorList({ project }: { project: Project }) {
  const [checks, setChecks] = React.useState<{ organic: MarketCheck[]; maps: MarketCheck[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);
  const own = projectDomain(project);
  const { map } = useCompetitorMap(project.id);
  const [service, setService] = React.useState<string | null>(null);
  React.useEffect(() => setService(null), [project.id]);

  React.useEffect(() => {
    let live = true;
    setChecks(null);
    Promise.all([latestChecks(project.id), latestMapsChecks(project.id)]).then(
      ([organic, maps]) => live && setChecks({ organic, maps }),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id]);

  const view = React.useMemo(() => (checks ? buildCompetitorView({ organic: checks.organic, maps: checks.maps, ownDomain: own, ownNames: [project.name] }) : null), [checks, own, project.name]);
  const chosen = React.useMemo(() => new Set(project.competitorDomains ?? []), [project.competitorDomains]);

  async function choose(row: CompetitorRow) {
    if (!row.domain || !keywords) return;
    setBusy(true);
    setError(null);
    try {
      const now = Date.now();
      const rowKeys = new Set(row.keywords.map((k) => k.keyword));
      await db.transaction("rw", db.trackedKeyword, db.project, async () => {
        for (const k of keywords.filter((x) => rowKeys.has(rosterKey(x.query)))) {
          const have = (k.competitors ?? []).map((c) => c.domain);
          if (have.includes(row.domain!) || have.length >= 10) continue;
          await db.trackedKeyword.update(k.id, { competitors: withCompetitors(k.competitors, [...have, row.domain!], "user", now, own), updatedAt: now });
        }
        const known = project.competitorDomains ?? [];
        if (!known.includes(row.domain!)) await db.project.update(project.id, { competitorDomains: [...known, row.domain!], updatedAt: now });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (error && !view) return <p className="text-sm text-rose-600">{error}</p>;
  if (!view) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the stored checks…</p>;
  if (!view.hasOrganic && !view.hasMaps) {
    return <p className="text-sm text-muted-foreground">No Google checks are stored for this client yet. Switch the Google checks on in SERP Tracker → Tracking setup, or run a SERP check.</p>;
  }
  const mapCost = mapsMonthlyCost({ rankSchedule: project.rankSchedule, mapsSchedule: { on: true } }, keywords ?? []);

  return (
    <div className="h-full space-y-4 overflow-auto pb-6 scrollbar-thin">
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <section className="rounded-xl border bg-card p-4 shadow-soft">
        <h3 className="text-sm font-semibold">You</h3>
        <p className="text-xs text-muted-foreground">Your own organic and map pack positions on every checked keyword (top 10).</p>
        <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-xs sm:grid-cols-2">
          {view.own.map((k) => (
            <li key={k.keyword} className="flex min-w-0 flex-wrap gap-x-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">{k.keyword}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                organic {k.organic ? `#${k.organic}` : "not in the top 10"} / maps {view.hasMaps ? (k.maps ? `#${k.maps}` : "not in the top 10") : "not tracked"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {!view.hasMaps && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          The map pack's top 10 isn't tracked for this client. Switch it on in SERP Tracker → Tracking setup ("Map pack top 10"): {money(mapCost.perCheck)} a check, about {money(mapCost.usd)} over 30 days. Until then only Google's organic results are listed here.
        </p>
      )}
      {map && map.services.some((g) => g.competitors.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by service">
          <span className="text-xs text-muted-foreground">Service:</span>
          {[{ service: null as string | null, label: "All services" }, ...map.services.filter((g) => g.competitors.length > 0).map((g) => ({ service: g.service as string | null, label: `${serviceLabel(g.service)} (${g.competitors.length})` }))].map((o) => (
            <button
              key={o.label}
              type="button"
              aria-pressed={service === o.service}
              onClick={() => setService(o.service)}
              className={cn("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors", service === o.service ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground")}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      <Section
        title="Main competitors: in both"
        icon={<Star className="h-4 w-4 text-amber-600" aria-hidden />}
        hint="Ranking in the organic top 10 AND the map top 10. These are the ones to track and beat."
        rows={view.both}
        chosen={chosen}
        onChoose={choose}
        busy={busy}
        empty={view.hasMaps ? "Nobody ranks in both lists on these keywords." : "Needs the map pack top 10 to compare."}
        map={map}
        service={service}
      />
      <Section title="Organic competitors" icon={<Search className="h-4 w-4" aria-hidden />} hint="In Google's organic top 10 only. Real businesses first, directories last." rows={view.organicOnly} chosen={chosen} onChoose={choose} busy={busy} empty="None." map={map} service={service} />
      <Section title="Map competitors" icon={<MapPin className="h-4 w-4" aria-hidden />} hint="In the map pack's top 10 only. A business with no website is listed by its name." rows={view.mapsOnly} chosen={chosen} onChoose={choose} busy={busy} empty={view.hasMaps ? "None." : "The map pack top 10 isn't tracked yet."} map={map} service={service} />
      <AiOnly map={map} rows={[...view.both, ...view.organicOnly, ...view.mapsOnly]} service={service} />
    </div>
  );
}
