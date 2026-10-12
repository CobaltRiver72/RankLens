// ---------------------------------------------------------------------------
// One keyword's competitors (docs/COMPETITOR-PLAN.md, Phase 1): who holds the
// top 4 in the latest Google check, suggestions to tick (the client's own site
// left out, directories marked), the keyword's own check cadence, and our
// position against each chosen competitor's, check by check, from the server's
// market store. Opened from the Tracked keywords table; writes only the
// keyword's competitor list and cadence (and the client's competitor list).
// ---------------------------------------------------------------------------

import * as React from "react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { competitorPositions, type MarketCheck } from "@/lib/market/client";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { positionOf, suggestCompetitors, topDomains, topOrganicPick, withCompetitors } from "@/lib/rank/competitors";
import { CADENCE_LABEL, type RankCadence } from "@/lib/rank/schedule";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ResultLink } from "@/components/ResultLink";
import { WhatItTakesPanel } from "@/views/rank/WhatItTakes";
import { BacklinkGapPanel } from "@/views/rank/BacklinkGap";
import { PageChangesCard } from "@/components/LinkmapScore";
import { CheckedFromEditor } from "@/views/rank/CheckedFrom";
import { MapCompetitorsSection } from "@/views/rank/MapCompetitors";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const posText = (p: number | null | undefined, depth?: number) => (p == null ? (depth ? `>${depth}` : "—") : `#${p}`);

export function CompetitorsSheet({ open, onOpenChange, project, keyword, check, volume }: { open: boolean; onOpenChange: (v: boolean) => void; project: Project; keyword: TrackedKeyword | null; check: MarketCheck | null; volume?: { volume: number | null; cpc: number | null; area: string; level: string; worth: number | null } | null }) {
  const own = projectDomain(project);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [extra, setExtra] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [points, setPoints] = React.useState<Awaited<ReturnType<typeof competitorPositions>> | null>(null);

  const chosenKey = (keyword?.competitors ?? []).map((c) => c.domain).join(",");
  React.useEffect(() => {
    setPicked(keyword?.competitors?.map((c) => c.domain) ?? []);
    setError(null);
    setExtra("");
  }, [keyword?.id, chosenKey]);

  React.useEffect(() => {
    if (!open || !keyword) return;
    const list = [own, ...(keyword.competitors ?? []).map((c) => c.domain)].filter(Boolean) as string[];
    setPoints(null);
    if (!list.length) return;
    let live = true;
    competitorPositions(project.id, keyword.query, list).then(
      (p) => live && setPoints(p),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [open, keyword?.id, chosenKey, own, project.id]);

  if (!keyword) return null;
  const suggestions = check ? suggestCompetitors(check.items, { clientDomain: own, chosen: keyword.competitors, clientCompetitors: project.competitorDomains, top: 10 }) : [];
  const offered = [...new Set([...suggestions.map((s) => s.domain), ...(project.competitorDomains ?? []), ...picked])];
  const dirty = picked.join(",") !== chosenKey;
  const top5 = topOrganicPick(suggestions, 5);
  const toggle = (d: string) => setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d]));

  async function save() {
    setError(null);
    try {
      const now = Date.now();
      const competitors = withCompetitors(keyword!.competitors, picked, "user", now, own);
      await db.transaction("rw", db.trackedKeyword, db.project, async () => {
        await db.trackedKeyword.update(keyword!.id, { competitors, updatedAt: now });
        const known = project.competitorDomains ?? [];
        const added = competitors.map((c) => c.domain).filter((d) => !known.includes(d));
        if (added.length) await db.project.update(project.id, { competitorDomains: [...known, ...added], updatedAt: now });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function setCadence(v: string) {
    const now = Date.now();
    await db.trackedKeyword.update(keyword!.id, { schedule: v === "client" ? undefined : { cadence: v as RankCadence, ...(v === "custom" ? { everyDays: 3 } : {}) }, updatedAt: now });
  }

  const chosen = keyword.competitors ?? [];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-3xl">
        <div className="border-b px-6 py-4 pr-12">
          <h3 className="truncate text-base font-semibold">{keyword.query}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {check ? `${check.location} · ${check.device} · checked ${new Date(check.checkedAt).toLocaleString()} · top ${check.depth}` : "Not checked on Google yet: switch the schedule on, or run a SERP check."}
          </p>
          {volume?.volume != null && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {volume.volume.toLocaleString()} searches a month in {volume.area}{volume.level !== "city" ? ` (the ${volume.level}'s number: the city had none)` : ""}
              {volume.worth != null ? ` · ranking #1 is worth about $${volume.worth.toLocaleString()} a month (estimate: searches × 28% × the $${volume.cpc?.toFixed(2)} CPC)` : ""}.
            </p>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {check?.setAside && (
            <div className="mx-6 mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
              A newer check ({new Date(check.setAside.checkedAt).toLocaleString()}) looked wrong{check.setAside.suspect ? `: ${check.setAside.suspect}` : ""}. It is kept, flagged, and not used here: this is the last good check.
            </div>
          )}
          <Section title="Checked from">
            <CheckedFromEditor project={project} keyword={keyword} />
          </Section>
          {check && (
            <Section title="Top 4 now">
              <ol className="space-y-1 text-sm">
                {topDomains(check.items, 4).map((t) => (
                  <li key={t.domain} className={cn("flex min-w-0 items-baseline gap-2", t.domain === normalizeDomain(own) && "font-semibold text-emerald-700 dark:text-emerald-300")}>
                    <span className="w-7 shrink-0 tabular-nums text-muted-foreground">#{t.position}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block [overflow-wrap:anywhere]">
                        {t.domain}
                        {t.title ? <span className="text-xs font-normal text-muted-foreground"> — {t.title}</span> : null}
                      </span>
                      <ResultLink url={t.url} domain={t.domain} className="font-normal" />
                    </span>
                  </li>
                ))}
              </ol>
              <p className="mt-1 text-xs text-muted-foreground">You: {posText(own ? positionOf(check.items, own) : null, check.depth)}</p>
            </Section>
          )}

          <Section title="Competitors for this keyword">
            <p className="mb-2 text-xs text-muted-foreground">Tick the ones that matter. Suggestions are the latest top 10 without your own site; directories and social sites are marked.</p>
            {top5.length > 0 && (
              <Button size="sm" variant="outline" className="mb-2" onClick={() => setPicked(top5)} disabled={picked.join(",") === top5.join(",")} title={top5.join(", ")}>
                Use the top {top5.length} organic
              </Button>
            )}
            {offered.length === 0 && <p className="text-xs text-muted-foreground">No suggestions yet. Add a domain below.</p>}
            <ul className="space-y-1">
              {offered.map((d) => {
                const s = suggestions.find((x) => x.domain === d);
                const by = chosen.find((c) => c.domain === d);
                return (
                  <li key={d}>
                    <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 shrink-0" checked={picked.includes(d)} onChange={() => toggle(d)} aria-label={`Competitor: ${d}`} />
                      <span className="min-w-0 truncate">{d}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {s ? `#${s.position}` : "not in top 10"}
                        {s?.directory ? " · directory" : ""}
                        {by ? ` · chosen by ${by.chosenBy === "claude" ? "Claude" : "you"}` : ""}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add a domain, e.g. rival.com" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" aria-label="Add a competitor domain" />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const d = normalizeDomain(extra);
                  if (!d) return setError(`"${extra}" is not a domain`);
                  setPicked((p) => (p.includes(d) ? p : [...p, d]));
                  setExtra("");
                }}
                disabled={!extra.trim()}
              >
                Add
              </Button>
              {dirty && picked.length > 0 && <span className="text-xs text-amber-700">Not saved yet</span>}
              <Button size="sm" onClick={() => void save()} disabled={!dirty}>
                Save competitors
              </Button>
            </div>
            {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
          </Section>

          <Section title="Map pack competitors (business profile)">
            <MapCompetitorsSection project={project} keyword={keyword} open={open} />
          </Section>

          <Section title="What it takes">
            <WhatItTakesPanel project={project} keyword={keyword} check={check} />
          </Section>

          <Section title="Backlink gap">
            <BacklinkGapPanel project={project} keyword={keyword} check={check} />
          </Section>

          {keyword.pageUrl && (
            <Section title="Page changes">
              <PageChangesCard projectId={project.id} pageUrl={keyword.pageUrl} keyword={keyword.query} />
            </Section>
          )}

          <Section title="This keyword's checks">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <select value={keyword.schedule?.cadence ?? "client"} onChange={(e) => void setCadence(e.target.value)} className="h-8 rounded-md border bg-background px-2">
                <option value="client">Same as the client ({CADENCE_LABEL[project.rankSchedule?.cadence ?? "off"]})</option>
                {(["daily", "weekly", "monthly", "off"] as const).map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABEL[c]}
                  </option>
                ))}
              </select>
              {!keyword.location && <span className="text-xs text-amber-700">No location set: it can't be checked on Google.</span>}
            </label>
          </Section>

          <Section title="You vs the chosen competitors">
            {!chosen.length ? (
              <p className="text-xs text-muted-foreground">Choose competitors above to follow their positions here.</p>
            ) : !points ? (
              <p className="text-xs text-muted-foreground">Reading the stored checks…</p>
            ) : !points.length ? (
              <p className="text-xs text-muted-foreground">No stored checks in the last 90 days.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-medium">Checked</th>
                      {[own, ...chosen.map((c) => c.domain)].filter(Boolean).map((d) => (
                        <th key={d} className="max-w-[8rem] truncate px-2 py-1.5 text-right font-medium" title={d}>
                          {d === own ? "You" : d}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...points].reverse().slice(0, 30).map((pt) => (
                      <tr key={pt.checkedAt} className="border-t">
                        <td className="whitespace-nowrap px-2 py-1">{fmtDate(pt.checkedAt)}</td>
                        {[own, ...chosen.map((c) => c.domain)].filter(Boolean).map((d) => (
                          <td key={d} className={cn("px-2 py-1 text-right tabular-nums", d === own && "font-semibold")}>
                            {posText(pt.positions[d as string], pt.depth)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
