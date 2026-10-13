// The Competitors tab: organic competitors and map competitors, separately, and the ones in both.
// Built from the latest stored check of each keyword (lib/market/competitorsView.ts). Reads only.
// "Choose" adds a competitor to the client's list and to the keywords it ranks on.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, MapPin, Search, Star } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { latestChecks, latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { buildCompetitorView, type CompetitorRow, type KeywordPos } from "@/lib/market/competitorsView";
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

function Row({ row, chosen, onChoose, busy }: { row: CompetitorRow; chosen: boolean; onChoose: () => void; busy: boolean }) {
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

function Section({ title, icon, hint, rows, chosen, onChoose, busy, empty }: { title: string; icon: React.ReactNode; hint: string; rows: CompetitorRow[]; chosen: Set<string>; onChoose: (r: CompetitorRow) => void; busy: boolean; empty: string }) {
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 shadow-soft">
      <div>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          {icon} {title} <span className="font-normal text-muted-foreground">({rows.length})</span>
        </h3>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <Row key={r.key} row={r} chosen={!!r.domain && chosen.has(r.domain)} onChoose={() => onChoose(r)} busy={busy} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function CompetitorList({ project }: { project: Project }) {
  const [checks, setChecks] = React.useState<{ organic: MarketCheck[]; maps: MarketCheck[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const keywords = useLiveQuery(() => db.trackedKeyword.filter((k) => k.projectId === project.id && k.status === "active").toArray(), [project.id]);
  const own = projectDomain(project);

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
    return <p className="text-sm text-muted-foreground">No Google checks are stored for this client yet. Switch the schedule on in SERP Tracker, or run a SERP check.</p>;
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
          The map pack's top 10 isn't tracked for this client. Switch it on in SERP Tracker (the schedule's "Map pack top 10"): {money(mapCost.perCheck)} a check, about {money(mapCost.usd)} over 30 days. Until then only Google's organic results are listed here.
        </p>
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
      />
      <Section title="Organic competitors" icon={<Search className="h-4 w-4" aria-hidden />} hint="In Google's organic top 10 only. Real businesses first, directories last." rows={view.organicOnly} chosen={chosen} onChoose={choose} busy={busy} empty="None." />
      <Section title="Map competitors" icon={<MapPin className="h-4 w-4" aria-hidden />} hint="In the map pack's top 10 only. A business with no website is listed by its name." rows={view.mapsOnly} chosen={chosen} onChoose={choose} busy={busy} empty={view.hasMaps ? "None." : "The map pack top 10 isn't tracked yet."} />
    </div>
  );
}
