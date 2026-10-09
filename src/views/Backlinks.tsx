// ---------------------------------------------------------------------------
// Backlinks module shell — tabbed reconciliation workspace.
//
// Tabs: Overview / All Links / Domains / Spam / Anchors / Links to a page /
// Redirects / Sources / Action Queue. Reconcile GSC, Ahrefs &
// Semrush exports — every row from every tool, nothing hidden. See
// docs/Backlinks-Reconciliation-Plan.md §9.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Link2, Upload, ShieldCheck, FileText, RefreshCw, Loader2 } from "lucide-react";
import { useAppState, useScreenTab } from "@/store/appState";
import { useBacklinkImports } from "@/lib/useBacklinks";
import { loadSampleBacklinks } from "@/lib/backlinks/sampleData";
import { recomputeBacklinks } from "@/lib/backlinks/importer";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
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
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";

type BacklinkTab = "overview" | "all" | "domains" | "spam" | "anchors" | "compare" | "page" | "redirects" | "sources" | "queue";

const TABS: { key: BacklinkTab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "all", label: "All Links" },
  { key: "domains", label: "Domains" },
  // Immediately after Domains: it is the other half of the same list, and the
  // pairing is the point — what you are looking at, and what has been set aside.
  { key: "spam", label: "Spam" },
  // What the links say: the anchor profile, every anchor, and each page's mix.
  { key: "anchors", label: "Anchors" },
  // This client against its competitors (their links from the market store) and the link gap.
  { key: "compare", label: "Compare" },
  // One page's links: paste a URL, see everything that reaches it.
  { key: "page", label: "Links to a page" },
  { key: "redirects", label: "Redirects" },
  { key: "sources", label: "Sources" },
  { key: "queue", label: "Action Queue" },
];

export function Backlinks() {
  const { projectId, filters, setFilter } = useAppState();
  const saved = (filters.backlinks as { tab?: BacklinkTab } | undefined) ?? {};
  const [tab, setTab] = useScreenTab<BacklinkTab>(saved.tab ?? "overview", TABS.map((t) => t.key));
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [verifyOpen, setVerifyOpen] = React.useState(false);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [loadingSample, setLoadingSample] = React.useState(false);

  const imports = useBacklinkImports(projectId);

  const onTabChange = (v: string) => {
    const next = v as BacklinkTab;
    setTab(next);
    setFilter("backlinks", { tab: next });
  };

  // Child views switch tabs by writing the filter (e.g. All Links' "See the
  // Domains tab" button). Without this sync the click silently did nothing —
  // the filter persisted but local tab state never followed.
  React.useEffect(() => {
    const want = (filters.backlinks as { tab?: BacklinkTab } | undefined)?.tab;
    if (want && want !== tab) setTab(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.backlinks]);

  // A failure here used to be an unhandled rejection: the spinner stopped and
  // nothing said why (the recompute error is stored, but no screen reads it).
  async function onLoadSample() {
    if (!projectId) return;
    setLoadingSample(true);
    try {
      await loadSampleBacklinks(projectId);
    } catch (e) {
      window.alert(`Could not load the sample backlinks: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoadingSample(false);
    }
  }

  const [rebuilding, setRebuilding] = React.useState(false);
  async function rebuild() {
    if (!projectId) return;
    setRebuilding(true);
    try {
      await recomputeBacklinks(projectId);
    } catch (e) {
      window.alert(`Rebuild failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRebuilding(false);
    }
  }

  return (
    <FillView>
      <PageHeader
        title="Backlinks"
        subtitle="Reconcile GSC, Ahrefs & Semrush — every row from every tool, nothing hidden."
        actions={
          projectId && (
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <Button
                variant="outline"
                size="icon"
                title="Verify settings"
                aria-label="Verify settings"
                onClick={() => setVerifyOpen(true)}
              >
                <ShieldCheck className="h-4 w-4" />
              </Button>
              {/* Rebuild the derived layer from the raw rows already imported.
                  Reconciliation runs on import, verify and manual add, so a fix
                  to HOW rows are matched — the kind that changes what a domain
                  groups with — could otherwise only reach a project by
                  re-importing everything. Reads no API and costs nothing: the
                  raw rows are the record, the entities are just a view of them. */}
              <Button variant="outline" onClick={rebuild} disabled={rebuilding} title="Re-match imported rows into domains and links">
                {rebuilding ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Rebuild
              </Button>
              <Button variant="outline" onClick={() => setReportOpen(true)}>
                <FileText className="h-4 w-4" /> Report
              </Button>
              <Button onClick={() => setDialogOpen(true)}>
                <Upload className="h-4 w-4" /> Import backlinks
              </Button>
            </div>
          )
        }
      />

      {imports.length === 0 ? (
        <EmptyState
          icon={Link2}
          title="Import backlink exports"
          description="Reconcile GSC, Ahrefs & Semrush exports into one deduplicated view — every row from every tool, nothing hidden."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => setDialogOpen(true)} disabled={!projectId}>
                <Upload className="h-4 w-4" /> Import backlinks
              </Button>
              <Button variant="outline" onClick={onLoadSample} disabled={!projectId || loadingSample}>
                {loadingSample ? "Loading…" : "Load sample backlinks"}
              </Button>
            </div>
          }
        />
      ) : (
        <Tabs.Root value={tab} onValueChange={onTabChange} className="flex min-h-0 flex-1 flex-col gap-4">
          <Tabs.List className={tabsListClass}>
            {TABS.map((t) => (
              <Tabs.Trigger key={t.key} value={t.key} className={tabsTriggerClass}>
                {t.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          {projectId && (
            <>
              <Tabs.Content value="overview" className="min-h-0 flex-1 outline-none">
                <Overview projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="all" className="min-h-0 flex-1 outline-none">
                <AllLinks projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="domains" className="min-h-0 flex-1 outline-none">
                <Domains projectId={projectId} mode="clean" />
              </Tabs.Content>
              <Tabs.Content value="spam" className="min-h-0 flex-1 outline-none">
                {/* Same component, other half of the split — so every filter,
                    column and paid check works here too, by construction. */}
                <Domains projectId={projectId} mode="spam" />
              </Tabs.Content>
              <Tabs.Content value="anchors" className="min-h-0 flex-1 outline-none">
                <Anchors projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="compare" className="min-h-0 flex-1 outline-none">
                <Compare projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="page" className="min-h-0 flex-1 outline-none">
                <PageLinks projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="redirects" className="min-h-0 flex-1 outline-none">
                <Redirects />
              </Tabs.Content>
              <Tabs.Content value="sources" className="min-h-0 flex-1 outline-none">
                <Sources projectId={projectId} />
              </Tabs.Content>
              <Tabs.Content value="queue" className="min-h-0 flex-1 outline-none">
                <ActionQueue />
              </Tabs.Content>
            </>
          )}
        </Tabs.Root>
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
