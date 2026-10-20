// ---------------------------------------------------------------------------
// One keyword's panel (the SERP Tracker's hub, opened from a row): tabs for Overview (positions over time, both sources, one chart),
// Competitors, What it takes, Backlink gap, Page changes and Checks (this keyword's SERP Explorer history, with "Check again").
// It began as the competitors sheet (docs/COMPETITOR-PLAN.md, Phase 1): who holds the
// top 10 in the latest SERP check (all it read on a click), suggestions to tick (the client's own site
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import type { ColumnDef } from "@tanstack/react-table";
import { cn, fmtInt } from "@/lib/utils";
import { fmtAgo, fmtDate, fmtDateTime, fmtMoney, fmtWhenLines } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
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
import { RecommendedForKeyword } from "@/views/rank/RecommendedForKeyword";
import { KeywordDepth } from "@/views/rank/KeywordDepth";
import { ItemNoteField } from "@/components/ItemNoteField";
import { PagesShown } from "@/views/rank/PagesShown";
import type { TrackedSummary } from "@/lib/rank/trackedPositions";
import { useAppState } from "@/store/appState";

/** One titled part of the keyword's panel: the shared section title, with the sheet's side padding and a rule between parts. */
function SheetPart({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-4 py-4 first:border-t-0 sm:px-6">
      <Section title={title}>{children}</Section>
    </div>
  );
}

const posText = (p: number | null | undefined, depth?: number) => (p == null ? (depth ? `>${depth}` : "—") : `#${p}`);

type PosPoint = Awaited<ReturnType<typeof competitorPositions>>[number];

/** "You against the chosen competitors", check by check: a table from 1100 px, cards below (a matrix of dates by sites). */
function PositionsTable({ own, domains, points }: { own: string | null | undefined; domains: string[]; points: PosPoint[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  // Checks on both a computer and a phone are told apart under their time ("10:02 AM, phone"); one device keeps the plain time.
  const mixed = new Set(points.map((p) => p.device)).size > 1;
  const withDevice = (t: string | null | undefined, device: string) => (mixed ? [t, device === "mobile" ? "phone" : "computer"].filter(Boolean).join(" · ") : t);
  const rows = React.useMemo(() => [...points].reverse().slice(0, 30), [points]);
  const domainKey = domains.join("|");
  const columns = React.useMemo<ColumnDef<PosPoint, unknown>[]>(
    () => [
      {
        id: "checked",
        header: "Checked",
        size: COL_W.number,
        accessorFn: (pt) => pt.checkedAt,
        cell: ({ row }) => {
          const [d, t0] = fmtWhenLines(row.original.checkedAt);
          const t = withDevice(t0, row.original.device);
          return (
            <div className="min-w-0" title={`${d}${t ? `, ${t}` : ""}`}>
              <div className="truncate">{d}</div>
              {t && <div className="truncate text-[11px] text-muted-foreground">{t}</div>}
            </div>
          );
        },
        meta: { label: "Checked", sticky: true } satisfies ColumnMetaRL,
      },
      ...domains.map(
        (d): ColumnDef<PosPoint, unknown> => ({
          id: `site:${d}`,
          header: () => (
            <span className="block max-w-[5.25rem] truncate" title={d}>
              {d === own ? "You" : d}
            </span>
          ),
          size: COL_W.number,
          accessorFn: (pt) => pt.positions[d] ?? 999,
          cell: ({ row }) => <span className={cn(d === own && "font-medium")}>{posText(row.original.positions[d], row.original.depth)}</span>,
          meta: { label: d === own ? "You" : d, align: "right" } satisfies ColumnMetaRL,
        }),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [domainKey, own, mixed],
  );
  if (!wide) {
    const shown = rows.slice(0, 10);
    return (
      <div className="space-y-2">
        <PhoneCards
          rows={shown}
          getId={(pt) => `${pt.checkedAt}|${pt.device}`}
          title={(pt) => <span className="font-medium">{fmtDateTime(pt.checkedAt)}{mixed ? ` · ${pt.device === "mobile" ? "phone" : "computer"}` : ""}</span>}
          stats={(pt) => domains.map((d) => ({ label: d === own ? "You" : d, value: posText(pt.positions[d], pt.depth) }))}
        />
        {rows.length > shown.length && <p className="text-xs text-muted-foreground">Showing the latest {shown.length} of {rows.length} checks.</p>}
      </div>
    );
  }
  return (
    <TableFrame rows={rows.length} density="twoLine">
      <DataTable<PosPoint>
        data={rows}
        columns={columns}
        density="twoLine"
        getRowId={(pt) => `${pt.checkedAt}|${pt.device}`}
        searchText={(pt) => fmtDate(pt.checkedAt)}
        searchPlaceholder="Filter checks…"
        exportName="ranklens-competitor-positions"
      />
    </TableFrame>
  );
}

export function CompetitorsSheet({ open, onOpenChange, project, keyword, check, volume, focus = null, pages = null, pagesRange }: { open: boolean; onOpenChange: (v: boolean) => void; project: Project; keyword: TrackedKeyword | null; check: MarketCheck | null; volume?: { volume: number | null; cpc: number | null; area: string; level: string; worth: number | null } | null; focus?: "location" | "pages" | null; pages?: TrackedSummary | null; pagesRange?: { start: string; end: string } }) {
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
      () => live && setError("Couldn't read the stored checks. Reload to try again."),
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
  const pagesRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open || focus !== "pages") return;
    const t = window.setTimeout(() => pagesRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 250);
    return () => window.clearTimeout(t);
  }, [open, focus, keyword?.id]);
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
  // Overview → Google's results now: the top 10, or every result the check read.
  const [showAllResults, setShowAllResults] = React.useState(false);
  React.useEffect(() => setShowAllResults(false), [check?.id]);
  const allResults = React.useMemo(() => (check ? topDomains(check.items, 100) : []), [check]);
  const shownResults = showAllResults ? allResults : allResults.slice(0, TOP_SHOWN);
  const ownDomain = own ? normalizeDomain(own) : null;
  const ownBelow = !showAllResults && ownDomain ? allResults.slice(TOP_SHOWN).find((t) => t.domain === ownDomain) ?? null : null;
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
    } catch {
      setError("Couldn't save the competitors. Try again.");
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
  // A SERP check point opens that check: its snapshot here when this browser holds it, else SERP Explorer on the keyword.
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
            {check ? `${check.location} · ${check.device === "mobile" ? "phone" : "computer"} · checked ${fmtAgo(check.checkedAt)} · top ${check.depth}` : "Not checked on Google yet: switch the schedule on, or check it in SERP Explorer."}
          </p>
          {volume?.volume != null && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {fmtInt(volume.volume)} searches a month in {volume.area}{volume.level !== "city" ? ` (the ${volume.level}'s number: the city had none)` : ""}
              {volume.worth != null ? ` · ranking #1 is worth about ${fmtMoney(volume.worth)} a month (estimate: searches × 28% × ${fmtMoney(volume.cpc)} a click)` : ""}.
            </p>
          )}
          <Tabs label="This keyword" tabs={tabs} value={tab} onChange={setTab} className="mt-3" />
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {check?.setAside && (
            <div className="mx-4 mt-3 sm:mx-6">
              <Note tone="warning">
                A newer check ({fmtAgo(check.setAside.checkedAt)}) looked wrong{check.setAside.suspect ? `: ${check.setAside.suspect}` : ""}. It is kept, flagged, and not used here: this is the last good check.
              </Note>
            </div>
          )}

          {tab === "overview" && (
            <>
              <SheetPart title="Position over time">
                {sc === null && gscClient?.gscProperty ? <p className="text-xs text-muted-foreground">Reading Search Console…</p> : <PositionChart searchConsole={sc ?? []} google={googlePoints} onGoogleClick={openCheck} chartId="keyword-position-over-time" keyword={keyword?.query} />}
                <p className="mt-1.5 text-xs text-muted-foreground">
                  The two lines answer different questions. Search Console's number is an average over every search that showed this keyword's page. A SERP check is where the client stood in one search, at one place, on one device.
                </p>
              </SheetPart>
              {pagesRange && (
                // What the table's "Wrong page" and "URL swaps" chips count; a click on either opens the sheet here.
                <div ref={pagesRef}>
                  <SheetPart title="Which page Google shows">
                    <PagesShown s={pages} target={keyword.pageUrl} range={pagesRange} />
                  </SheetPart>
                </div>
              )}
              <SheetPart title="Note">
                <ItemNoteField projectId={project.id} kind="keyword" value={keyword.query} />
              </SheetPart>
              <SheetPart title="Location">
                <KeywordLocationEditor project={project} keyword={keyword} autoFocus={open && focus === "location"} />
              </SheetPart>
              <SheetPart title="Checked from">
                <CheckedFromEditor project={project} keyword={keyword} />
              </SheetPart>
              {check && (
                <SheetPart title={showAllResults ? `Google's results now (${allResults.length})` : `Google's top ${Math.min(TOP_SHOWN, allResults.length)} now`}>
                  {/* The top 10 by default (it was a fixed top 4, which hid even the client at #6), all the results the check read on a
                      click. The client's own row always shows, in place or under the list when it ranks below what is shown. */}
                  <ol className="space-y-1 text-sm">
                    {shownResults.map((t) => (
                      <ResultRow key={t.domain} t={t} mine={t.domain === normalizeDomain(own)} />
                    ))}
                    {ownBelow && (
                      <>
                        <li className="pl-9 text-xs text-muted-foreground" aria-hidden>
                          …
                        </li>
                        <ResultRow t={ownBelow} mine />
                      </>
                    )}
                  </ol>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>You: {posText(own ? positionOf(check.items, own) : null, check.depth)}</span>
                    {allResults.length > TOP_SHOWN && (
                      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setShowAllResults((v) => !v)}>
                        {showAllResults ? `Show the top ${TOP_SHOWN}` : `Show all ${allResults.length} results`}
                      </Button>
                    )}
                  </div>
                </SheetPart>
              )}
            </>
          )}

          {tab === "competitors" && (
            <>
              <SheetPart title="Competitors for this keyword">
                <p className="mb-2 text-xs text-muted-foreground">Tick the ones that matter. Suggestions are the latest top 10 without your own site; directories and social sites are marked.</p>
                {top5.length > 0 && (
                  <Button size="sm" variant="outline" className="mb-2" onClick={() => setPicked(top5)} disabled={picked.join(",") === top5.join(",")} title={top5.join(", ")}>
                    Use the top {top5.length} Google results
                  </Button>
                )}
                <RecommendedForKeyword project={project} keyword={keyword} open={open} picked={picked} onAdd={(d) => setPicked((p) => (p.includes(d) ? p : [...p, d]))} />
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
                  <Input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Add a domain, e.g. rival.com" className="min-w-[12rem] flex-1" aria-label="Add a competitor domain" />
                  <Button
                    variant="outline"
                    onClick={() => {
                      const d = normalizeDomain(extra);
                      if (!d) return setError(`"${extra}" isn't a website address. Type one like rival.com.`);
                      setPicked((p) => (p.includes(d) ? p : [...p, d]));
                      setExtra("");
                    }}
                    disabled={!extra.trim()}
                  >
                    Add
                  </Button>
                  {dirty && picked.length > 0 && <span className="text-xs text-warning">Not saved yet</span>}
                  <Button onClick={() => void save()} disabled={!dirty}>
                    Save competitors
                  </Button>
                </div>
                {error && (
                  <Note tone="bad" className="mt-2">
                    {error}
                  </Note>
                )}
              </SheetPart>

              <SheetPart title="Google Maps competitors (business profile)">
                <MapCompetitorsSection project={project} keyword={keyword} open={open} />
              </SheetPart>

              <SheetPart title="You vs the chosen competitors">
                {!chosen.length ? (
                  <p className="text-xs text-muted-foreground">Choose competitors above to follow their positions here.</p>
                ) : !points ? (
                  <p className="text-xs text-muted-foreground">Reading the stored checks…</p>
                ) : !points.length ? (
                  <p className="text-xs text-muted-foreground">No stored checks in the last 90 days.</p>
                ) : (
                  <PositionsTable own={own} domains={[own, ...chosen.map((c) => c.domain)].filter(Boolean) as string[]} points={points} />
                )}
              </SheetPart>
            </>
          )}

          {tab === "ittakes" && (
            <SheetPart title="What it takes">
              <WhatItTakesPanel project={project} keyword={keyword} check={check} />
            </SheetPart>
          )}

          {tab === "gap" && (
            <SheetPart title="Backlink gap">
              <BacklinkGapPanel project={project} keyword={keyword} check={check} />
            </SheetPart>
          )}

          {tab === "changes" && keyword.pageUrl && (
            <SheetPart title="Page changes">
              <PageChangesCard projectId={project.id} pageUrl={keyword.pageUrl} keyword={keyword.query} />
            </SheetPart>
          )}

          {tab === "checks" && (
            <>
              <SheetPart title="How often this keyword is checked">
                <div className="flex flex-wrap items-center gap-2">
                  <Select size="sm" value={keyword.schedule?.cadence ?? "client"} onChange={(e) => void setCadence(e.target.value)} aria-label="How often this keyword is checked">
                    <option value="client">Same as the client ({CADENCE_LABEL[project.rankSchedule?.cadence ?? "off"]})</option>
                    {(["daily", "weekly", "biweekly", "monthly", "off"] as const).map((c) => (
                      <option key={c} value={c}>
                        {CADENCE_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                </div>
                {!keyword.location && (
                  <Note
                    tone="warning"
                    actions={
                      <Button size="sm" variant="outline" onClick={() => setTab("overview")}>
                        Set a location
                      </Button>
                    }
                  >
                    No location set: it can't be checked on Google.
                  </Note>
                )}
              </SheetPart>
              <SheetPart title="How many Google results its checks read">
                <KeywordDepth project={project} keyword={keyword} rows={kwRows} />
              </SheetPart>
              <SheetPart title="This keyword's SERP checks">
                {kwRows.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No check of this keyword is stored in this browser yet. Run one from SERP Explorer → Check now.</p>
                ) : (
                  <HistoryGroups rows={kwRows} search="" onOpenCheck={setSnap} onRan={() => {}} />
                )}
                <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => { onOpenChange(false); setView("serp"); }}>
                  Open SERP Explorer
                </Button>
              </SheetPart>
            </>
          )}
        </div>
        <SerpDetailSheet open={!!snapLive} onOpenChange={(v) => !v && setSnap(null)} check={snapLive} projectDomain={own} identity={identity} history={snapHistory} onPick={setSnap} />
      </SheetContent>
    </Sheet>
  );
}

/** How many results the keyword sheet's Overview lists before "Show all". */
const TOP_SHOWN = 10;

function ResultRow({ t, mine }: { t: { domain: string; position: number; url?: string; title?: string }; mine: boolean }) {
  return (
    <li className={cn("flex min-w-0 items-baseline gap-2", mine && "font-semibold text-good")}>
      <span className="w-7 shrink-0 tabular-nums text-muted-foreground">#{t.position}</span>
      <span className="min-w-0 flex-1">
        <span className="block [overflow-wrap:anywhere]">
          {t.domain}
          {t.title ? <span className="text-xs font-normal text-muted-foreground"> — {t.title}</span> : null}
        </span>
        <ResultLink url={t.url} domain={t.domain} className="font-normal" />
      </span>
    </li>
  );
}
