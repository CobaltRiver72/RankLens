// ---------------------------------------------------------------------------
// One keyword's panel (the SERP Tracker's hub, opened from a row): tabs for Overview (positions over time, both sources, one chart),
// Competitors, What it takes, Backlink gap, Page changes and Checks (this keyword's SERP Explorer history, with "Check again").
// It began as the competitors sheet (docs/COMPETITOR-PLAN.md, Phase 1): who holds the
// top 4 in the latest Google check, suggestions to tick (the client's own site
// left out, directories marked), the keyword's own check cadence, and our
// position against each chosen competitor's, check by check, from the server's
// market store. Opened from the Tracked keywords table; writes only the
// keyword's competitor list, cadence, location, device and priority (and the
// client's competitor list). `focus: "location"` opens it on the Location box
// (the Keywords tab's "Review keyword").
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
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
import { KeywordLocationEditor } from "@/views/rank/KeywordLocation";
import { MapCompetitorsSection } from "@/views/rank/MapCompetitors";
import { PositionChart, type ChartPoint, type ScDay } from "@/views/rank/PositionChart";
import { HistoryGroups } from "@/views/serp/HistoryGroups";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";
import type { SerpCheckRow } from "@/views/serp/columns";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import { groupKey } from "@/lib/serp/groups";
import { rosterKey } from "@/lib/rank/types";
import { footprintFor, serviceOfKeyword } from "@/lib/market/competitorMap";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { CompetitorChips } from "@/views/market/Chips";
import { serviceLabel } from "@/views/market/format";
import { useAppState } from "@/store/appState";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-4 py-3 first:border-t-0 sm:px-6">
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const posText = (p: number | null | undefined, depth?: number) => (p == null ? (depth ? `>${depth}` : "—") : `#${p}`);

/** The competitors of this keyword's service, the biggest threat first, with their chips; a click ticks one for this keyword (saved with "Save competitors"). */
function ServiceCompetitors({ group, map, picked, onAdd }: { group: NonNullable<ReturnType<typeof serviceOfKeyword>>; map: NonNullable<ReturnType<typeof useCompetitorMap>["map"]>; picked: string[]; onAdd: (domain: string) => void }) {
  const byId = new Map(map.competitors.map((c) => [c.entityId, c]));
  const rows = group.competitors.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c).slice(0, 8);
  if (rows.length === 0) return null;
  return (
    <div className="mb-3 rounded-md border bg-muted/20 p-2">
      <p className="text-xs font-medium">Who competes in {serviceLabel(group.service)} (the biggest threat first)</p>
      <ul className="mt-1.5 space-y-1.5">
        {rows.map((c) => {
          const domain = c.domains[0];
          const taken = c.domains.some((d) => picked.includes(d));
          return (
            <li key={c.entityId} className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{c.name}</span>
                {taken ? <span className="text-xs text-muted-foreground">· chosen for this keyword</span> : c.chosen ? <span className="text-xs text-muted-foreground">· chosen for the client</span> : null}
                {domain && !taken && (
                  <button type="button" className="text-xs text-primary hover:underline" onClick={() => onAdd(domain)} aria-label={`Choose ${domain} for this keyword`}>
                    Choose
                  </button>
                )}
              </div>
              <CompetitorChips tags={c.tags} service={group.service} className="mt-0.5" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CompetitorsSheet({ open, onOpenChange, project, keyword, check, volume, focus = null }: { open: boolean; onOpenChange: (v: boolean) => void; project: Project; keyword: TrackedKeyword | null; check: MarketCheck | null; volume?: { volume: number | null; cpc: number | null; area: string; level: string; worth: number | null } | null; focus?: "location" | null }) {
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

  // Competitors by service (docs/MARKET-PLAN-2.md §1): who competes for this keyword's service, with chips for where they beat the client.
  const { map } = useCompetitorMap(project.id, open);
  const serviceGroup = React.useMemo(() => (keyword ? serviceOfKeyword(map, keyword.query, rosterKey) : null), [map, keyword]);

  // ---- tabs, and what the Overview and Checks tabs read ----
  type PanelTab = "overview" | "competitors" | "ittakes" | "gap" | "changes" | "checks";
  const [tab, setTab] = React.useState<PanelTab>("overview");
  const { setView } = useAppState();
  const { client: gscClient } = useLiveGsc(project.id);
  const [sc, setSc] = React.useState<ScDay[] | null>(null);
  React.useEffect(() => {
    setTab("overview");
  }, [keyword?.id, focus]);
  React.useEffect(() => {
    setSc(null);
    if (!open || !keyword || !gscClient?.gscProperty) return;
    let live = true;
    const end = gscClient.stored?.lastDay ?? addDays(new Date().toISOString().slice(0, 10), -3);
    keywordHistory(gscClient, rosterKey(keyword.query), addDays(end, -89), end).then(
      (h) => live && setSc(h.series.map((d) => ({ date: d.date, position: d.position, clicks: d.clicks, impressions: d.impressions }))),
      () => live && setSc([]),
    );
    return () => {
      live = false;
    };
  }, [open, keyword?.id, gscClient?.clientId, gscClient?.gscProperty, gscClient?.stored?.lastDay]);
  // This keyword's stored checks (this browser's copy), with the client's match worked out, for the Checks tab.
  const storedChecks = useLiveQuery(() => (open ? db.serpCheck.where("projectId").equals(project.id).toArray() : []), [open, project.id]);
  const identity = React.useMemo(() => (project.business?.telephone || project.business?.gmbName ? { phone: project.business?.telephone, name: project.business?.gmbName } : undefined), [project.business?.telephone, project.business?.gmbName]);
  const kwRows: SerpCheckRow[] = React.useMemo(
    () => (keyword ? (storedChecks ?? []).filter((c) => rosterKey(c.keyword) === rosterKey(keyword.query)).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, own, identity) })) : []),
    [storedChecks, keyword, own, identity],
  );
  const [snap, setSnap] = React.useState<SerpCheckRow | null>(null);
  const snapLive = snap ? kwRows.find((r) => r.id === snap.id) ?? null : null;
  const snapHistory = React.useMemo(() => (snapLive ? kwRows.filter((r) => groupKey(r) === groupKey(snapLive)) : []), [kwRows, snapLive]);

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
  const googlePoints: ChartPoint[] = (points ?? []).flatMap((pt) => {
    const position = own ? pt.positions[own] : undefined;
    return typeof position === "number" ? [{ at: pt.checkedAt, position, location: pt.location, device: pt.device === "mobile" ? "phone" : pt.device === "desktop" ? "computer" : pt.device }] : [];
  });
  // A Google check point opens that check: its snapshot here when this browser holds it, else SERP Explorer on the keyword.
  const openCheck = (p: ChartPoint) => {
    const row = kwRows.filter((r) => Math.abs(r.checkedAt - p.at) < 5 * 60_000).sort((a, b) => Math.abs(a.checkedAt - p.at) - Math.abs(b.checkedAt - p.at))[0];
    if (row) setSnap(row);
    else {
      onOpenChange(false);
      setView("serp", { search: keyword.query });
    }
  };
  const tabs: { id: PanelTab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "competitors", label: "Competitors" },
    { id: "ittakes", label: "What it takes" },
    { id: "gap", label: "Backlink gap" },
    ...(keyword.pageUrl ? [{ id: "changes" as const, label: "Page changes" }] : []),
    { id: "checks", label: "Checks" },
  ];
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-3xl">
        <div className="border-b px-4 py-4 pr-12 sm:px-6">
          <h3 className="truncate text-base font-semibold">{keyword.query}</h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {check ? `${check.location} · ${check.device === "mobile" ? "phone" : "computer"} · checked ${new Date(check.checkedAt).toLocaleString()} · top ${check.depth}` : "Not checked on Google yet: switch the schedule on, or check it in SERP Explorer."}
          </p>
          {volume?.volume != null && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {volume.volume.toLocaleString()} searches a month in {volume.area}{volume.level !== "city" ? ` (the ${volume.level}'s number: the city had none)` : ""}
              {volume.worth != null ? ` · ranking #1 is worth about $${volume.worth.toLocaleString()} a month (estimate: searches × 28% × the $${volume.cpc?.toFixed(2)} CPC)` : ""}.
            </p>
          )}
          <div className={cn(tabsListClass, "mt-3")} role="tablist" aria-label="This keyword">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-state={tab === t.id ? "active" : "inactive"} onClick={() => setTab(t.id)} className={cn(tabsTriggerClass, "px-2.5")}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {check?.setAside && (
            <div className="mx-4 mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 sm:mx-6">
              A newer check ({new Date(check.setAside.checkedAt).toLocaleString()}) looked wrong{check.setAside.suspect ? `: ${check.setAside.suspect}` : ""}. It is kept, flagged, and not used here: this is the last good check.
            </div>
          )}

          {tab === "overview" && (
            <>
              <Section title="Position over time">
                {sc === null && gscClient?.gscProperty ? <p className="text-xs text-muted-foreground">Reading Search Console…</p> : <PositionChart searchConsole={sc ?? []} google={googlePoints} onGoogleClick={openCheck} chartId="keyword-position-over-time" />}
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  The two lines answer different questions. Search Console's number is an average over every search that showed this keyword's page. A Google check is where the client stood in one search, at one place, on one device.
                </p>
              </Section>
              <Section title="Location">
                <KeywordLocationEditor project={project} keyword={keyword} autoFocus={open && focus === "location"} />
              </Section>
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
            </>
          )}

          {tab === "competitors" && (
            <>
              <Section title="Competitors for this keyword">
                <p className="mb-2 text-xs text-muted-foreground">Tick the ones that matter. Suggestions are the latest top 10 without your own site; directories and social sites are marked.</p>
                {top5.length > 0 && (
                  <Button size="sm" variant="outline" className="mb-2" onClick={() => setPicked(top5)} disabled={picked.join(",") === top5.join(",")} title={top5.join(", ")}>
                    Use the top {top5.length} Google results
                  </Button>
                )}
                {serviceGroup && map && (
                  <ServiceCompetitors group={serviceGroup} map={map} picked={picked} onAdd={(d) => setPicked((p) => (p.includes(d) ? p : [...p, d]))} />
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
                        <CompetitorChips tags={footprintFor(map, { domain: d })?.tags} service={serviceGroup?.service} className="ml-6 mt-0.5" />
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

              <Section title="Google Maps competitors (business profile)">
                <MapCompetitorsSection project={project} keyword={keyword} open={open} />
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
            </>
          )}

          {tab === "ittakes" && (
            <Section title="What it takes">
              <WhatItTakesPanel project={project} keyword={keyword} check={check} />
            </Section>
          )}

          {tab === "gap" && (
            <Section title="Backlink gap">
              <BacklinkGapPanel project={project} keyword={keyword} check={check} />
            </Section>
          )}

          {tab === "changes" && keyword.pageUrl && (
            <Section title="Page changes">
              <PageChangesCard projectId={project.id} pageUrl={keyword.pageUrl} keyword={keyword.query} />
            </Section>
          )}

          {tab === "checks" && (
            <>
              <Section title="How often this keyword is checked">
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <select value={keyword.schedule?.cadence ?? "client"} onChange={(e) => void setCadence(e.target.value)} className="h-8 rounded-md border bg-background px-2" aria-label="How often this keyword is checked">
                    <option value="client">Same as the client ({CADENCE_LABEL[project.rankSchedule?.cadence ?? "off"]})</option>
                    {(["daily", "weekly", "biweekly", "monthly", "off"] as const).map((c) => (
                      <option key={c} value={c}>
                        {CADENCE_LABEL[c]}
                      </option>
                    ))}
                  </select>
                  {!keyword.location && (
                    <button type="button" className="text-xs text-amber-700 underline" onClick={() => setTab("overview")}>
                      No location set: it can't be checked on Google. Set one on Overview.
                    </button>
                  )}
                </label>
              </Section>
              <Section title="This keyword's Google checks">
                {kwRows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No check of this keyword is stored in this browser yet. Run one from SERP Explorer → Check now.</p>
                ) : (
                  <HistoryGroups rows={kwRows} search="" onOpenCheck={setSnap} onRan={() => {}} />
                )}
                <button type="button" className="mt-2 text-xs underline" onClick={() => { onOpenChange(false); setView("serp"); }}>
                  Open SERP Explorer
                </button>
              </Section>
            </>
          )}
        </div>
        <SerpDetailSheet open={!!snapLive} onOpenChange={(v) => !v && setSnap(null)} check={snapLive} projectDomain={own} identity={identity} history={snapHistory} onPick={setSnap} />
      </SheetContent>
    </Sheet>
  );
}
