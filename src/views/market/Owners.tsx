// 3. Who owns what: ONE row per competitor across every place (the domain on Google, the cid on the map, the name in AI answers are one
// business), with where it wins, how often AI names and cites it, and what makes it strong. Under it: the chosen-competitor check, which
// flags chosen competitors that don't rank where they were chosen for, and suggests the ones that do.

import * as React from "react";
import { Check } from "lucide-react";
import type { Project } from "@/lib/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Competitor, CoveragePlace, MarketOverview, Place } from "@/lib/market/types";
import { chooseCompetitorForMarket } from "./choose";
import { PLACE_LABEL, coverageRow, marketById, marketTitle } from "./format";
import type { MarketNav } from "./nav";

const COLS = "lg:grid lg:grid-cols-[minmax(10rem,1.3fr)_repeat(3,minmax(0,1fr))_minmax(10rem,1.4fr)] lg:gap-3";

/** What a place says about one competitor: a reading, "not ranking", or "not measured" (the place is off for the whole client). */
function placeText(data: MarketOverview, c: Competitor, place: "organic" | "mapPack" | "grid"): { text: string; muted: boolean } {
  const cover = coverageRow(data, place as CoveragePlace);
  const p = c.places[place];
  if (place === "grid") {
    const g = c.places.grid;
    if (g?.shareTop3 != null) return { text: `top 3 at ${Math.round(g.shareTop3 * 100)}% of points`, muted: false };
    return cover?.state === "off" ? { text: "Not measured", muted: true } : { text: "Not seen", muted: true };
  }
  const v = p as { markets: number; best: number | null } | null;
  if (v && v.best != null) return { text: `best #${v.best} · in ${v.markets} market${v.markets === 1 ? "" : "s"}`, muted: false };
  if (cover?.state === "off") return { text: "Not measured", muted: true };
  return { text: c.ranks[place as Place] ? "Ranks" : "Not ranking", muted: true };
}

function strengthText(c: Competitor): string[] {
  const s = c.strengths;
  const out: string[] = [];
  if (s.refDomains != null) out.push(`${s.refDomains} sites link to it${s.linkWeight != null ? `, link weight ${s.linkWeight}` : ""}`);
  if (s.gbpReviews != null) out.push(`${s.gbpReviews} reviews${s.gbpRating != null ? ` at ${s.gbpRating}` : ""}`);
  if (s.gbpCategories.length > 0) out.push(s.gbpCategories.join(", "));
  return out;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 text-xs">
      <p className="mb-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:hidden">{label}</p>
      {children}
    </div>
  );
}

function CompetitorRow({ c, data }: { c: Competitor; data: MarketOverview }) {
  const org = placeText(data, c, "organic");
  const map = placeText(data, c, "mapPack");
  const grid = placeText(data, c, "grid");
  const ai = c.places.ai;
  const strengths = strengthText(c);
  return (
    <div className={cn("space-y-3 border-b p-4 last:border-b-0 lg:items-start lg:space-y-0", COLS)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold">{c.name}</h3>
          {c.chosen && <Badge variant="default">Chosen</Badge>}
        </div>
        <p className="break-words text-xs text-muted-foreground">{[...c.domains, ...(c.cids.length ? ["on the map"] : [])].join(" · ")}</p>
      </div>
      <Field label={PLACE_LABEL.organic}>
        <p className={cn(org.muted && "text-muted-foreground")}>{org.text}</p>
      </Field>
      <Field label={`${PLACE_LABEL.mapPack} and grid`}>
        <p className={cn(map.muted && "text-muted-foreground")}>{map.text}</p>
        <p className={cn(grid.muted && "text-muted-foreground")}>{grid.text}</p>
      </Field>
      <Field label={PLACE_LABEL.ai}>
        {ai ? (
          <>
            <p>named in {ai.named} of {ai.of} answers</p>
            <p className="text-muted-foreground">{c.aiCited ? `its pages cited in ${c.aiCited.hits} of ${c.aiCited.of}` : "citations not counted"}</p>
          </>
        ) : (
          <p className="text-muted-foreground">{coverageRow(data, "ai")?.state === "off" ? "Not measured" : "Never named"}</p>
        )}
      </Field>
      <Field label="What makes it strong">
        {strengths.length > 0 ? (
          <ul className="space-y-0.5">
            {strengths.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Nothing read yet (links and Business Profile not pulled)</p>
        )}
      </Field>
    </div>
  );
}

function ChosenCheck({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);
  // A competitor chosen on ANY keyword counts as chosen: a suggestion is dropped when the competitor list already says it is chosen.
  const chosenDomains = new Set(data.competitors.filter((c) => c.chosen).flatMap((c) => c.domains));
  const rows = data.chosenCheck
    .map((r) => ({ ...r, suggested: r.suggested.filter((d) => !chosenDomains.has(d)) }))
    .filter((r) => r.notRanking.length > 0 || r.suggested.length > 0);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Every chosen competitor ranks where it was chosen, and no one else is missing.</p>;

  async function choose(marketId: string, domain: string) {
    const m = marketById(data, marketId);
    if (!project || !m || sample) return;
    const key = `${marketId}|${domain}`;
    setBusy(key);
    setError(null);
    try {
      await chooseCompetitorForMarket(project, m.keywords, domain);
      setDone((d) => new Set(d).add(key));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {sample && <p className="text-xs text-muted-foreground">This is sample data, so Choose is switched off.</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}
      <ul className="space-y-3">
        {rows.map((r) => {
          const m = marketById(data, r.market);
          return (
            <li key={r.market} className="space-y-1.5 rounded-lg border p-3">
              <p className="text-sm font-medium">{m ? marketTitle(m) : r.market}</p>
              {r.notRanking.map((d) => (
                <p key={d} className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{d}</span> is a chosen competitor but is not in this market's results. It may still matter in another place (see its row above).{" "}
                  <button type="button" className="text-primary hover:underline" onClick={() => nav.toCompetitors()}>Review on Competitors</button>
                </p>
              ))}
              {r.suggested.map((d) => {
                const key = `${r.market}|${d}`;
                const taken = done.has(key);
                return (
                  <div key={d} className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{d}</span> ranks here and is not chosen yet.
                    </p>
                    <Button size="sm" variant="outline" disabled={sample || !project || taken || busy === key} onClick={() => void choose(r.market, d)} aria-label={`Choose ${d} as a competitor`}>
                      {taken ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Chosen
                        </>
                      ) : (
                        "Choose"
                      )}
                    </Button>
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Owners({ data, project, sample, nav }: { data: MarketOverview; project: Project | null; sample: boolean; nav: MarketNav }) {
  return (
    <section aria-labelledby="mk-owners" className="space-y-3">
      <div>
        <h2 id="mk-owners" className="text-base font-semibold">Who owns what</h2>
        <p className="text-sm text-muted-foreground">One row per competitor across every place. A chosen competitor may win in AI and not on Google, so it is read per place.</p>
      </div>
      {data.competitors.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No competitors seen yet.</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className={cn("hidden border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground", COLS)}>
            <span>Competitor</span>
            <span>{PLACE_LABEL.organic}</span>
            <span>Map pack and grid</span>
            <span>{PLACE_LABEL.ai}</span>
            <span>What makes it strong</span>
          </div>
          {data.competitors.map((c) => (
            <CompetitorRow key={c.entityId} c={c} data={data} />
          ))}
        </Card>
      )}
      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold">Chosen-competitor check</h3>
        <ChosenCheck data={data} project={project} sample={sample} nav={nav} />
      </Card>
    </section>
  );
}
