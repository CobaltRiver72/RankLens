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
import { projectDomain } from "@/lib/projectDomain";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { fmtInt } from "@/lib/utils";
import { fmtAgo, fmtMoney } from "@/lib/ui/format";
import { WhatItTakesPanel } from "@/views/rank/WhatItTakes";
import { BacklinkGapPanel } from "@/views/rank/BacklinkGap";
import { PageChangesCard } from "@/components/LinkmapScore";
import { CHECKED_FROM_NOTE, CheckedFromEditor } from "@/views/rank/CheckedFrom";
import { KeywordLocationEditor } from "@/views/rank/KeywordLocation";
import { MapCompetitorsSection } from "@/views/rank/MapCompetitors";
import { PositionChart, type ChartPoint, type ScDay } from "@/views/rank/PositionChart";
import { PositionsTable } from "@/views/keyword/PositionsTable";
import { GoogleResults } from "@/views/keyword/GoogleResults";
import { CompetitorPicker } from "@/views/keyword/CompetitorPicker";
import { CadenceSelect } from "@/views/keyword/CadenceSelect";
import { HistoryGroups } from "@/views/serp/HistoryGroups";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";
import type { SerpCheckRow } from "@/views/serp/columns";
import { addDays, keywordHistory, useLiveGsc } from "@/lib/gsc/live";
import { matchDomainInItems } from "@/lib/serp/serpCheck";
import { groupKey, otherDeviceChecks } from "@/lib/serp/groups";
import { rosterKey } from "@/lib/rank/types";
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

export function CompetitorsSheet({ open, onOpenChange, project, keyword, check, volume, focus = null, pages = null, pagesRange }: { open: boolean; onOpenChange: (v: boolean) => void; project: Project; keyword: TrackedKeyword | null; check: MarketCheck | null; volume?: { volume: number | null; cpc: number | null; area: string; level: string; worth: number | null } | null; focus?: "location" | "pages" | null; pages?: TrackedSummary | null; pagesRange?: { start: string; end: string } }) {
  const own = projectDomain(project);
  const [error, setError] = React.useState<string | null>(null);
  const [points, setPoints] = React.useState<Awaited<ReturnType<typeof competitorPositions>> | null>(null);

  const chosenKey = (keyword?.competitors ?? []).map((c) => c.domain).join(",");
  React.useEffect(() => setError(null), [keyword?.id, chosenKey]);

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

  // ---- tabs, and what the Overview and Checks tabs read ----
  type PanelTab = "overview" | "competitors" | "ittakes" | "gap" | "changes" | "checks";
  const [tab, setTab] = React.useState<PanelTab>("overview");
  const { setView, openKeyword } = useAppState();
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
  const [snap, setSnap] = React.useState<SerpCheckRow | null>(null);
  const snapLive = snap ? kwRows.find((r) => r.id === snap.id) ?? null : null;
  const snapOther = React.useMemo(() => (snapLive ? otherDeviceChecks(kwRows, snapLive) : []), [kwRows, snapLive]);
  const snapHistory = React.useMemo(() => (snapLive ? kwRows.filter((r) => groupKey(r) === groupKey(snapLive)) : []), [kwRows, snapLive]);

  if (!keyword) return null;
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
          {/* The quick view stays; everything about the keyword on one screen is the Keyword page. */}
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => (onOpenChange(false), openKeyword(keyword.query))}>
            Open the full page
          </Button>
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
                <p className="mt-2 text-xs text-muted-foreground">{CHECKED_FROM_NOTE}</p>
              </SheetPart>
              {check && (
                <SheetPart title="Google's results now">
                  <GoogleResults check={check} own={own} />
                </SheetPart>
              )}
            </>
          )}

          {tab === "competitors" && (
            <>
              <SheetPart title="Competitors for this keyword">
                <CompetitorPicker project={project} keyword={keyword} check={check} open={open} />
              </SheetPart>

              <SheetPart title="Google Maps competitors (business profile)">
                <MapCompetitorsSection project={project} keyword={keyword} open={open} />
              </SheetPart>

              <SheetPart title="You vs the chosen competitors">
                {error ? (
                  <Note tone="bad">{error}</Note>
                ) : !chosen.length ? (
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
                  <CadenceSelect project={project} keyword={keyword} />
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
        <SerpDetailSheet open={!!snapLive} onOpenChange={(v) => !v && setSnap(null)} check={snapLive} projectDomain={own} identity={identity} history={snapHistory} otherDevice={snapOther} onPick={setSnap} />
      </SheetContent>
    </Sheet>
  );
}
