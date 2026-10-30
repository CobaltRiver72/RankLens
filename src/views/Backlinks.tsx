// ---------------------------------------------------------------------------
// Backlinks module shell: three groups under a segmented switch (docs/BACKLINKS-PLAN.md §2).
//
//   Your links   Overview · Links (Show: Sites / Pages / Links) · Anchors · Pages · Fix · Spam
//   Competitors  the group in src/views/backlinks/competitors/ (until it lands: today's Compare)
//   Work         Action queue · Citations · Imports
//
// Every link from Search Console, Ahrefs, Semrush, Mangools and DataForSEO, nothing hidden. Where you are (group, tab and Links' Show) is
// in the address ("&group=yours&tab=links&show=sites"); every pre-regroup address ("&tab=domains") redirects (src/lib/backlinks/nav.ts).
// See docs/Backlinks-Reconciliation-Plan.md §9.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Link2, Upload, FileText, Loader2, Settings as SettingsIcon } from "lucide-react";
import { useAppState } from "@/store/appState";
import { useBacklinkImports } from "@/lib/useBacklinks";
import { latestToolDays } from "@/lib/backlinks/toolDates";
import { loadSampleBacklinks } from "@/lib/backlinks/sampleData";
import { recomputeBacklinks } from "@/lib/backlinks/importer";
import {
  BACKLINK_GROUPS,
  WORK_TABS,
  YOUR_TABS,
  decodePlace,
  encodePlace,
  placeOfStored,
  showOf,
  withParam,
  type BacklinkGroup,
  type BacklinkPlace,
  type LinksShow,
} from "@/lib/backlinks/nav";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { Tabs } from "@/components/ui/tabs";
import { ToolDaysContext } from "@/views/backlinks/badges";
import { ImportBacklinksDialog } from "@/views/backlinks/ImportBacklinksDialog";
import { BacklinkImports } from "@/components/BacklinkImports";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { ReportModal } from "@/views/backlinks/ReportModal";
import { Overview } from "@/views/backlinks/Overview";
import { Links } from "@/views/backlinks/Links";
import { Anchors } from "@/views/backlinks/Anchors";
import { PageLinks } from "@/views/backlinks/PageLinks";
import { Sources } from "@/views/backlinks/Sources";
import { ActionQueue } from "@/views/backlinks/ActionQueue";
import { ImportsTab } from "@/views/backlinks/ImportsTab";
import { SpamTab } from "@/views/backlinks/SpamTab";
import { useSpamSuggestions } from "@/lib/backlinks/useSpamSuggestions";
import { FixTab } from "@/views/backlinks/FixTab";
import { CompetitorsGroup } from "@/views/backlinks/competitors/CompetitorsGroup";

/** The tabs of each group (Competitors': owned by its own folder). */
const GROUP_TABS: Record<"yours" | "work", readonly { id: string; label: string }[]> = {
  yours: YOUR_TABS,
  work: WORK_TABS,
};
/** The Competitors group draws its own tabs (overview, links, gap, spam, imports); the shell only keeps its place. */
const COMPETITORS_FIRST = "overview";
const firstTab = (g: BacklinkGroup) => (g === "competitors" ? COMPETITORS_FIRST : GROUP_TABS[g][0].id);
const DEFAULT_PLACE = encodePlace({ group: "yours", tab: "overview" });

export function Backlinks() {
  const { projectId, filters, screenTab, setScreenTab } = useAppState();

  // Where we are. A place is "<group>/<tab>?show=…" (nav.ts); an old tab name saved before the regroup is read as the place it moved to.
  // A group with a tab it does not have opens the group's first tab.
  const place: BacklinkPlace = React.useMemo(() => {
    const p = placeOfStored(screenTab) ?? decodePlace(DEFAULT_PLACE)!;
    if (p.group === "competitors") return p;
    return GROUP_TABS[p.group].some((t) => t.id === p.tab) ? p : { ...p, tab: GROUP_TABS[p.group][0].id, params: {} };
  }, [screenTab]);
  const placeString = encodePlace(place);
  // Open on Your links → Overview the first time (a quiet fill of the screen's own step, as every screen with tabs does).
  React.useEffect(() => {
    if (placeString !== screenTab) setScreenTab(placeString, { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeString, screenTab]);
  const go = React.useCallback((to: string) => setScreenTab(to), [setScreenTab]);

  // Another screen that still opens a tab by writing the "backlinks" filter (an older way): follow it, once per change.
  const filterTab = (filters.backlinks as { tab?: string } | undefined)?.tab;
  const seenFilterTab = React.useRef(filterTab);
  React.useEffect(() => {
    if (filterTab === seenFilterTab.current) return;
    seenFilterTab.current = filterTab;
    const p = placeOfStored(filterTab);
    if (p) go(encodePlace(p));
  }, [filterTab, go]);

  // The last tab used in each group, so the group switch comes back to it.
  const lastInGroup = React.useRef<Partial<Record<BacklinkGroup, string>>>({});
  lastInGroup.current[place.group] = placeString;
  const goGroup = (g: BacklinkGroup) => go(lastInGroup.current[g] ?? encodePlace({ group: g, tab: firstTab(g) }));

  const [dialogOpen, setDialogOpen] = React.useState(false);
  // "Get backlinks": the whole Imports → Backlinks card (whose links, what is already in, upload, fetch) in a side panel here,
  // so links are fetched and checked where they are read (Kalraj, 2026-10-29: "these buttons should be on the backlinks page").
  const [getOpen, setGetOpen] = React.useState(false);
  const [verifyOpen, setVerifyOpen] = React.useState(false);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [loadingSample, setLoadingSample] = React.useState(false);
  // What went wrong with a header action, said in the place it was clicked (never a browser alert).
  const [failure, setFailure] = React.useState<string | null>(null);

  const imports = useBacklinkImports(projectId);
  // The day each tool's data is as of: the hover on a G·A·S·M·D chip says "Found by Ahrefs on <that day>".
  const toolDays = React.useMemo(() => latestToolDays(imports), [imports]);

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

  const isYours = place.group === "yours";
  // "Looks like spam" waiting for a decision: a count on the Spam tab.
  const suggestions = useSpamSuggestions(projectId);
  const groupTabs = React.useMemo(
    () => (place.group === "yours" ? GROUP_TABS.yours.map((t) => (t.id === "spam" ? { ...t, count: suggestions.byDomain.size } : t)) : place.group === "work" ? GROUP_TABS.work : []),
    [place.group, suggestions.byDomain.size],
  );

  return (
    <FillView>
      <PageHeader
        title="Backlinks"
        subtitle="Every link to this site, from Search Console, Ahrefs, Semrush, Mangools and DataForSEO, in one place."
        actions={
          projectId && (
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <Button variant="outline" onClick={() => setVerifyOpen(true)}>
                <SettingsIcon /> Settings
              </Button>
              <Button variant="outline" onClick={() => setReportOpen(true)}>
                <FileText /> Report
              </Button>
              <Button onClick={() => setGetOpen(true)}>
                <Upload /> Get backlinks
              </Button>
            </div>
          )
        }
      />

      <Segmented size="default" label="Backlinks group" options={BACKLINK_GROUPS.map((g) => ({ value: g.id, label: g.label }))} value={place.group} onChange={goGroup} />

      {failure && <Note tone="bad">{failure}</Note>}

      {isYours && imports.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="No backlinks yet"
          description="Import your Search Console, Ahrefs, Semrush or Mangools exports, or pull DataForSEO, to see every link in one list, each one once."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => setGetOpen(true)} disabled={!projectId}>
                <Upload /> Get backlinks
              </Button>
              <Button variant="outline" onClick={onLoadSample} disabled={!projectId || loadingSample}>
                {loadingSample && <Loader2 className="animate-spin" aria-hidden />} Load sample backlinks
              </Button>
            </div>
          }
        />
      ) : (
        <>
          {place.group !== "competitors" && (
            <Tabs label={`Backlinks: ${BACKLINK_GROUPS.find((g) => g.id === place.group)?.label}`} tabs={groupTabs} value={place.tab} onChange={(tab) => go(encodePlace({ group: place.group, tab }))} />
          )}

          {projectId && (
            <ToolDaysContext.Provider value={toolDays}>
              <div className="min-w-0">
                {isYours && place.tab === "overview" && <Overview projectId={projectId} />}
                {isYours && place.tab === "links" && <Links projectId={projectId} show={showOf(place)} onShow={(next: LinksShow) => go(withParam(place, "show", next))} />}
                {isYours && place.tab === "anchors" && <Anchors projectId={projectId} />}
                {isYours && place.tab === "pages" && <PageLinks projectId={projectId} />}
                {isYours && place.tab === "fix" && <FixTab projectId={projectId} />}
                {isYours && place.tab === "spam" && <SpamTab projectId={projectId} />}
                {place.group === "competitors" && (
                  <CompetitorsGroup
                    projectId={projectId}
                    tab={place.tab}
                    competitor={place.params.competitor ?? "all"}
                    onPlace={(n) => go(encodePlace({ group: "competitors", tab: n.tab, params: { competitor: n.competitor && n.competitor !== "all" ? n.competitor : undefined } }))}
                  />
                )}
                {place.group === "work" && place.tab === "queue" && <ActionQueue />}
                {place.group === "work" && place.tab === "citations" && <Sources projectId={projectId} />}
                {place.group === "work" && place.tab === "imports" && <ImportsTab projectId={projectId} onImport={() => setDialogOpen(true)} onRebuild={rebuild} rebuilding={rebuilding} />}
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

      {projectId && (
        <Sheet open={getOpen} onOpenChange={setGetOpen}>
          <SheetContent width="max-w-2xl">
            <div className="flex h-full min-h-0 flex-col">
              <div className="border-b p-4 pr-12">
                <DialogPrimitive.Title className="text-base font-semibold">Get backlinks</DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-0.5 text-xs text-muted-foreground">
                  For this client or a competitor: what is already in, upload exports, or fetch through an API.
                </DialogPrimitive.Description>
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-4 scrollbar-thin">
                <BacklinkImports
                  projectId={projectId}
                  bare
                  initialWhose={place.group === "competitors" && place.params.competitor && place.params.competitor !== "all" ? place.params.competitor : "client"}
                />
              </div>
            </div>
          </SheetContent>
        </Sheet>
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
