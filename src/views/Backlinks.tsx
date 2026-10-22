// ---------------------------------------------------------------------------
// Backlinks module shell — tabbed reconciliation workspace.
//
// Tabs: Overview / All links / Domains / Spam / Anchors / Links to a page /
// Redirects / Sources / Action queue. Every link from Search Console, Ahrefs,
// Semrush, Mangools and DataForSEO, nothing hidden. See docs/Backlinks-Reconciliation-Plan.md §9.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Link2, Upload, ShieldCheck, FileText, RefreshCw, Loader2 } from "lucide-react";
import { useAppState, useScreenTab } from "@/store/appState";
import { useBacklinkImports } from "@/lib/useBacklinks";
import { latestToolDays } from "@/lib/backlinks/toolDates";
import { loadSampleBacklinks } from "@/lib/backlinks/sampleData";
import { recomputeBacklinks } from "@/lib/backlinks/importer";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { Tabs } from "@/components/ui/tabs";
import { decodePlace, placeFor } from "@/lib/backlinks/nav";
import { CompetitorsGroup } from "@/views/backlinks/competitors/CompetitorsGroup";
import { ToolDaysContext } from "@/views/backlinks/badges";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { ReportModal } from "@/views/backlinks/ReportModal";
import { Overview } from "@/views/backlinks/Overview";
import { AllLinks } from "@/views/backlinks/AllLinks";
import { Domains } from "@/views/backlinks/Domains";
import { Anchors } from "@/views/backlinks/Anchors";
import { Compare } from "@/views/backlinks/Compare";
import { Redirects } from "@/views/backlinks/Redirects";
import { PageLinks } from "@/views/backlinks/PageLinks";
import { Sources } from "@/views/backlinks/Sources";
import { ActionQueue } from "@/views/backlinks/ActionQueue";
import { BrokenLinks } from "@/views/backlinks/BrokenLinks";

type BacklinkTab = "overview" | "all" | "domains" | "spam" | "anchors" | "compare" | "page" | "redirects" | "sources" | "broken" | "queue";

const TABS: { id: BacklinkTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "all", label: "All links" },
  { id: "domains", label: "Domains" },
  // Immediately after Domains: it is the other half of the same list, and the
  // pairing is the point — what you are looking at, and what has been set aside.
  { id: "spam", label: "Spam" },
  // What the links say: the anchor profile, every anchor, and each page's mix.
  { id: "anchors", label: "Anchors" },
  // This client against its competitors (their links from the market store) and the link gap.
  { id: "compare", label: "Compare" },
  // One page's links: paste a URL, see everything that reaches it.
  { id: "page", label: "Links to a page" },
  { id: "redirects", label: "Redirects" },
  { id: "sources", label: "Sources" },
  // Links to pages that now answer 404 or 410, and the live page to redirect each one to (a paid read).
  { id: "broken", label: "Broken links" },
  { id: "queue", label: "Action queue" },
];

// MINIMAL GROUP SWITCH (step 3, 2026-10-22): the real one (Your links / Competitors / Work) is step 4's. Until it lands, the page shows its
// flat tabs ("Your links") or the Competitors group; the screen's tab string is a place (src/lib/backlinks/nav.ts) for the Competitors group.
// A place from an address written by src/lib/navHistory.ts for an old tab ("yours/links?show=sites") is read back as its flat tab.
const FLAT_OF_PLACE: Record<string, BacklinkTab> = {
  "yours/overview": "overview",
  "yours/links": "all",
  "yours/spam": "spam",
  "yours/anchors": "anchors",
  "yours/pages": "page",
  "yours/fix": "redirects",
  "work/citations": "sources",
  "work/queue": "queue",
};
function flatTabOf(raw: string | null): BacklinkTab {
  if (TABS.some((t) => t.id === raw)) return raw as BacklinkTab;
  const place = decodePlace(raw);
  if (!place) return "overview";
  if (place.group === "yours" && place.tab === "links") return place.params.show === "links" || place.params.show === "pages" ? "all" : "domains";
  return FLAT_OF_PLACE[`${place.group}/${place.tab}`] ?? "overview";
}

export function Backlinks() {
  const { projectId, filters, setFilter } = useAppState();
  const saved = (filters.backlinks as { tab?: BacklinkTab } | undefined) ?? {};
  const [rawTab, setRawTab] = useScreenTab<string>(saved.tab ?? "overview");
  const place = decodePlace(rawTab);
  const inCompetitors = place?.group === "competitors";
  const tab = flatTabOf(rawTab);
  const setTab = (next: BacklinkTab) => setRawTab(next);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [verifyOpen, setVerifyOpen] = React.useState(false);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [loadingSample, setLoadingSample] = React.useState(false);
  // What went wrong with a header action, said in the place it was clicked (never a browser alert).
  const [failure, setFailure] = React.useState<string | null>(null);

  const imports = useBacklinkImports(projectId);
  // The day each tool's data is as of: the hover on a G·A·S·M·D chip says "Found by Ahrefs on <that day>".
  const toolDays = React.useMemo(() => latestToolDays(imports), [imports]);

  // The tab is kept in the screen's own tab (reload, back button) and, because other screens and tabs open a tab by writing the
  // "backlinks" filter (Links to a page, "See the Domains tab"), in that filter too: the effect below follows it.
  const onTabChange = (next: BacklinkTab) => {
    setTab(next);
    setFilter("backlinks", { tab: next });
  };

  // Child views switch tabs by writing the filter (e.g. All Links' "See the
  // Domains tab" button). Without this sync the click silently did nothing —
  // the filter persisted but local tab state never followed.
  React.useEffect(() => {
    const want = (filters.backlinks as { tab?: BacklinkTab } | undefined)?.tab;
    if (want && want !== tab && TABS.some((t) => t.id === want)) setTab(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.backlinks]);

  // A failure here used to be an unhandled rejection: the spinner stopped and
  // nothing said why (the recompute error is stored, but no screen reads it).
  async function onLoadSample() {
    if (!projectId) return;
    setLoadingSample(true);
    setFailure(null);
    try {
      await loadSampleBacklinks(projectId);
    } catch {
      setFailure("Couldn't load the sample backlinks. Try again.");
    } finally {
      setLoadingSample(false);
    }
  }

  const [rebuilding, setRebuilding] = React.useState(false);
  async function rebuild() {
    if (!projectId) return;
    setRebuilding(true);
    setFailure(null);
    try {
      await recomputeBacklinks(projectId);
    } catch {
      setFailure("Couldn't rebuild the lists. Try again.");
    } finally {
      setRebuilding(false);
    }
  }

  return (
    <FillView>
      <PageHeader
        title="Backlinks"
        subtitle="Every link to this site, from Search Console, Ahrefs, Semrush, Mangools and DataForSEO, in one place."
        actions={
          projectId && (
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <Button
                variant="outline"
                size="icon"
                title="Verification settings"
                aria-label="Verification settings"
                onClick={() => setVerifyOpen(true)}
              >
                <ShieldCheck />
              </Button>
              {/* Rebuild the derived layer from the raw rows already imported.
                  Reconciliation runs on import, verify and manual add, so a fix
                  to HOW rows are matched — the kind that changes what a domain
                  groups with — could otherwise only reach a project by
                  re-importing everything. Reads no API and costs nothing: the
                  raw rows are the record, the entities are just a view of them. */}
              <Button variant="outline" onClick={rebuild} disabled={rebuilding} title="Re-match imported rows into domains and links">
                {rebuilding ? <Loader2 className="animate-spin" /> : <RefreshCw />} Rebuild
              </Button>
              <Button variant="outline" onClick={() => setReportOpen(true)}>
                <FileText /> Report
              </Button>
              <Button onClick={() => setDialogOpen(true)}>
                <Upload /> Import backlinks
              </Button>
            </div>
          )
        }
      />

      {failure && <Note tone="bad">{failure}</Note>}

      {imports.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="No backlinks yet"
          description="Import your Search Console, Ahrefs, Semrush or Mangools exports, or pull DataForSEO, to see every link in one list, each one once."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => setDialogOpen(true)} disabled={!projectId}>
                <Upload /> Import backlinks
              </Button>
              <Button variant="outline" onClick={onLoadSample} disabled={!projectId || loadingSample}>
                {loadingSample && <Loader2 className="animate-spin" aria-hidden />} Load sample backlinks
              </Button>
            </div>
          }
        />
      ) : (
        <>
          <Segmented
            size="default"
            label="Backlinks group"
            options={[
              { value: "yours", label: "Your links" },
              { value: "competitors", label: "Competitors" },
            ]}
            value={inCompetitors ? "competitors" : "yours"}
            onChange={(g) => setRawTab(g === "competitors" ? placeFor("competitors", "overview") : tab)}
          />
          {!inCompetitors && <Tabs label="Backlinks" tabs={TABS} value={tab} onChange={onTabChange} />}

          {projectId && inCompetitors && (
            <ToolDaysContext.Provider value={toolDays}>
              <CompetitorsGroup
                projectId={projectId}
                tab={place.tab}
                competitor={place.params.competitor ?? "all"}
                onPlace={(n) => setRawTab(placeFor("competitors", n.tab, { competitor: n.competitor && n.competitor !== "all" ? n.competitor : undefined }))}
              />
            </ToolDaysContext.Provider>
          )}

          {projectId && !inCompetitors && (
            <ToolDaysContext.Provider value={toolDays}>
              <div className="min-w-0">
                {tab === "overview" && <Overview projectId={projectId} />}
                {tab === "all" && <AllLinks projectId={projectId} />}
                {tab === "domains" && <Domains projectId={projectId} mode="clean" />}
                {/* Same component, other half of the split — so every filter,
                    column and paid check works here too, by construction. */}
                {tab === "spam" && <Domains projectId={projectId} mode="spam" />}
                {tab === "anchors" && <Anchors projectId={projectId} />}
                {tab === "compare" && <Compare projectId={projectId} />}
                {tab === "page" && <PageLinks projectId={projectId} />}
                {tab === "redirects" && <Redirects />}
                {tab === "sources" && <Sources projectId={projectId} />}
                {tab === "broken" && <BrokenLinks projectId={projectId} />}
                {tab === "queue" && <ActionQueue />}
              </div>
            </ToolDaysContext.Provider>
          )}
        </>
      )}

      {projectId && (
        <ImportBacklinksDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          projectId={projectId}
          onDone={() => setDialogOpen(false)}
        />
      )}

      <VerifySettings open={verifyOpen} onOpenChange={setVerifyOpen} />

      {/* Mounted only while open: its hooks load every link and domain entity
          (twice over, with the stats), and a closed modal was doing that on
          every render of this shell. */}
      {projectId && reportOpen && (
        <ReportModal open={reportOpen} onOpenChange={setReportOpen} projectId={projectId} />
      )}
    </FillView>
  );
}
