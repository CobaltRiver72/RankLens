import * as React from "react";
import { ViewErrorBoundary } from "@/components/ViewErrorBoundary";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useAppState, type ViewKey } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { silentlyRefreshGsc, sweepAllProjectsOncePerDay } from "@/lib/gsc/silentRefresh";
import { isRangeId, liveStatus, rangeId, resolveRange, syncClient, useLiveGsc } from "@/lib/gsc/live";
import { pushClientRegistry } from "@/lib/backlinks/companionSync";
import { vaultSettled } from "@/lib/vault";
import { loadOwnerZone, useOwnerZone } from "@/lib/ui/useOwnerZone";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { preloadQuietly } from "@/lib/backgroundPreload";
import { useReadyStamp } from "@/lib/onboarding/useOnboarding";

// Lazy-load views + chart-heavy components so Recharts/SheetJS stay out of the
// initial bundle and load on demand.
const TodaysFocus = React.lazy(() => import("@/views/TodaysFocus").then((m) => ({ default: m.TodaysFocus })));
const Keywords = React.lazy(() => import("@/views/Keywords").then((m) => ({ default: m.Keywords })));
const Pages = React.lazy(() => import("@/views/Pages").then((m) => ({ default: m.Pages })));
const Client = React.lazy(() => import("@/views/Client").then((m) => ({ default: m.Client })));
const Schema = React.lazy(() => import("@/views/Schema").then((m) => ({ default: m.Schema })));
const Locations = React.lazy(() => import("@/views/Locations").then((m) => ({ default: m.Locations })));
const GamePlan = React.lazy(() => import("@/views/GamePlan").then((m) => ({ default: m.GamePlan })));
const Backlinks = React.lazy(() => import("@/views/Backlinks").then((m) => ({ default: m.Backlinks })));
const Imports = React.lazy(() => import("@/views/Imports").then((m) => ({ default: m.Imports })));
const PageKeywords = React.lazy(() => import("@/views/PageKeywords").then((m) => ({ default: m.PageKeywords })));
const KeywordPage = React.lazy(() => import("@/views/keyword/KeywordPage").then((m) => ({ default: m.KeywordPage })));
const LinkMarketplace = React.lazy(() => import("@/views/LinkMarketplace").then((m) => ({ default: m.LinkMarketplace })));
const Market = React.lazy(() => import("@/views/Market").then((m) => ({ default: m.Market })));
const SerpTracker = React.lazy(() => import("@/views/SerpTracker").then((m) => ({ default: m.SerpTracker })));
const RankTracker = React.lazy(() => import("@/views/RankTracker").then((m) => ({ default: m.RankTracker })));
const WhatWorked = React.lazy(() => import("@/views/WhatWorked").then((m) => ({ default: m.WhatWorked })));
const Timeline = React.lazy(() => import("@/views/timeline/Timeline").then((m) => ({ default: m.Timeline })));
const Competitors = React.lazy(() => import("@/views/Competitors").then((m) => ({ default: m.Competitors })));
const AiVisibility = React.lazy(() => import("@/views/AiVisibility").then((m) => ({ default: m.AiVisibility })));
const WorkPlan = React.lazy(() => import("@/views/WorkPlan").then((m) => ({ default: m.WorkPlan })));
const WorkAcross = React.lazy(() => import("@/views/WorkAcross").then((m) => ({ default: m.WorkAcross })));
const Campaigns = React.lazy(() => import("@/views/Campaigns").then((m) => ({ default: m.Campaigns })));
const Cannibalisation = React.lazy(() => import("@/views/Cannibalisation").then((m) => ({ default: m.Cannibalisation })));
const Issues = React.lazy(() => import("@/views/Issues").then((m) => ({ default: m.Issues })));
const FleetIssues = React.lazy(() => import("@/views/Issues").then((m) => ({ default: m.FleetIssues })));
const LinkPlan = React.lazy(() => import("@/views/LinkPlan").then((m) => ({ default: m.LinkPlan })));
const PrReleases = React.lazy(() => import("@/views/PrReleases").then((m) => ({ default: m.PrReleases })));
const Activity = React.lazy(() => import("@/views/Activity").then((m) => ({ default: m.Activity })));
const FleetActivity = React.lazy(() => import("@/views/Activity").then((m) => ({ default: m.FleetActivity })));
const Portfolio = React.lazy(() => import("@/views/Portfolio").then((m) => ({ default: m.Portfolio })));
const LinkSpend = React.lazy(() => import("@/views/LinkSpend").then((m) => ({ default: m.LinkSpend })));
const Costs = React.lazy(() => import("@/views/Costs").then((m) => ({ default: m.Costs })));
const Settings = React.lazy(() => import("@/views/Settings").then((m) => ({ default: m.Settings })));
const Requests = React.lazy(() => import("@/views/Requests").then((m) => ({ default: m.Requests })));
const Reports = React.lazy(() => import("@/views/Reports").then((m) => ({ default: m.Reports })));
/**
 * Every view's code, fetched in the background once the app is up, so a click
 * in the sidebar shows the screen at once instead of waiting on a download
 * (the wait is where a switch used to look stuck). Same modules as the lazy
 * views above; the browser fetches each chunk once either way.
 */
const VIEW_MODULES = [
  () => import("@/views/TodaysFocus"),
  () => import("@/views/Keywords"),
  () => import("@/views/Pages"),
  () => import("@/views/Client"),
  () => import("@/views/Schema"),
  () => import("@/views/Locations"),
  () => import("@/views/GamePlan"),
  () => import("@/views/Backlinks"),
  () => import("@/views/Imports"),
  () => import("@/views/PageKeywords"),
  () => import("@/views/keyword/KeywordPage"),
  () => import("@/views/LinkMarketplace"),
  () => import("@/views/Market"),
  () => import("@/views/SerpTracker"),
  () => import("@/views/RankTracker"),
  () => import("@/views/Competitors"),
  () => import("@/views/timeline/Timeline"),
  () => import("@/views/WhatWorked"),
  () => import("@/views/AiVisibility"),
  () => import("@/views/WorkPlan"),
  () => import("@/views/Campaigns"),
  () => import("@/views/WorkAcross"),
  () => import("@/views/Issues"),
  () => import("@/views/Cannibalisation"),
  () => import("@/views/LinkPlan"),
  () => import("@/views/PrReleases"),
  () => import("@/views/Activity"),
  () => import("@/views/Portfolio"),
  () => import("@/views/LinkSpend"),
  () => import("@/views/Costs"),
  () => import("@/views/Reports"),
];
const DetailDrawer = React.lazy(() => import("@/components/DetailDrawer").then((m) => ({ default: m.DetailDrawer })));
const CommandBar = React.lazy(() => import("@/components/CommandBar").then((m) => ({ default: m.CommandBar })));

function ViewFallback() {
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
}

/** Views that belong to no one client, and so outlive a switch between them. */
const ALL_CLIENT_VIEWS = new Set<ViewKey>(["campaigns", "workacross", "marketplace", "fleetissues", "fleetactivity", "portfolio", "linkspend", "costs", "settings", "requests", "reports", "whatworked"]);

/**
 * The drawer outlives views, so it gets a boundary of its own; a crash in it
 * used to take the whole app down, sidebar included. Reset when it is pointed
 * at something else, and "Close" closes the drawer itself.
 */
function GuardedDrawer() {
  const { target, close } = useDetail();
  return (
    <ViewErrorBoundary compact resetKey={target ? `${target.kind}:${target.value}` : null} onReset={close}>
      <React.Suspense fallback={null}>
        <DetailDrawer />
      </React.Suspense>
    </ViewErrorBoundary>
  );
}

export default function App() {
  const { ready, view, projectId, activeSnapshotId, setActiveSnapshotId } = useAppState();
  const [newProjectOpen, setNewProjectOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  // The owner's time zone (Imports → Keys and tokens → Time zone), read once from the server; a change re-draws the screen under it so every time shows in the new zone.
  const zone = useOwnerZone();
  React.useEffect(() => void loadOwnerZone(), []);
  // Below the md breakpoint the sidebar is a drawer, opened from the top bar.
  const [navOpen, setNavOpen] = React.useState(false);
  React.useEffect(() => setNavOpen(false), [view, projectId]);
  React.useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setNavOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [navOpen]);

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Silent daily GSC refresh — "opening RankLens" IS the trigger the user
  // asked for; no button, no popup. See silentRefresh.ts for why this is safe
  // to call on every project switch (it no-ops once today's data is fresh).
  const activeProject = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  // Tracking first: the open client's readiness (kept warm for every screen), stamped on its record when it first reads as ready.
  useReadyStamp(projectId);
  const live = useLiveGsc(projectId);
  React.useEffect(() => {
    if (!activeProject || live.mode === "loading") return;
    if (live.mode === "live") {
      // The server keeps synced clients current on its own; opening one only
      // nudges it when it has not checked in the last hour. Never opts a
      // client in — that stays a deliberate Sync — and never stores anything.
      const c = live.client;
      if (c?.tracked && Date.now() - (c.stored?.lastFetchAt ?? 0) > 60 * 60_000) {
        void syncClient(activeProject.id).catch((e) => console.warn("[gsc] background refresh skipped:", e?.message ?? e));
      }
      return;
    }
    void silentlyRefreshGsc(activeProject);
    // Only re-run when the project or its selected property actually changes —
    // useLiveQuery hands back a new object reference on every unrelated field
    // update too (e.g. updatedAt from other writes), which would otherwise
    // re-fire this on every keystroke elsewhere in the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, activeProject?.gscProperty, live.mode]);

  // A live client always shows a date range, never an old stored snapshot:
  // open on the last 28 days unless a range for this client is already chosen.
  React.useEffect(() => {
    if (live.mode !== "live" || !projectId) return;
    const r = isRangeId(activeSnapshotId) ? resolveRange(activeSnapshotId) : null;
    if (r?.projectId !== projectId) setActiveSnapshotId(rangeId(projectId, { kind: "last", days: 28 }));
  }, [live.mode, projectId, activeSnapshotId, setActiveSnapshotId]);

  // …and once a day, sweep EVERY client, not just the open one. Without this,
  // keeping thirteen clients current means visiting all thirteen. Deferred well
  // past first paint: the sweep paginates real API responses and must never
  // compete with the initial render or the vault hydrate.
  React.useEffect(() => {
    if (!ready) return;
    // Only without the server's lifetime store: the sweep turns each client's
    // last 28 days into a stored snapshot, which is the copying the store
    // replaced. With the store, the server does this job itself.
    const t = setTimeout(() => void liveStatus().then((s) => (s.available ? null : sweepAllProjectsOncePerDay())), 8000);
    return () => clearTimeout(t);
  }, [ready]);

  // Warm every view's code after first paint. A failed fetch is ignored and
  // never reloads the page (lib/backgroundPreload.ts): opening that view
  // reports it, with the Reload offer, as it always did.
  React.useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => void preloadQuietly(VIEW_MODULES), 4000);
    return () => clearTimeout(t);
  }, [ready]);

  // Push the client roster to the companion whenever ANY project's identity
  // changes — this is what lets its data-access API (/v1/gsc/performance,
  // /v1/backlinks, /v1/changes) resolve a `client` id with no browser tab
  // open at all. Reactive to the whole table, not just the active project.
  const allProjects = useLiveQuery(() => db.project.toArray(), []);
  const projectFingerprint = allProjects
    ?.map(
      (p) =>
        // domain too: it is the registry's domain first (domainFor), and a
        // change to it alone (a backfill of project domains) went unsent for a day.
        `${p.id}:${p.name}:${p.domain ?? ""}:${p.client ?? ""}:${p.gscProperty ?? ""}:${p.apiClientId ?? ""}:` +
        JSON.stringify([p.brandTerms, p.cities, p.serviceTerms, p.excludedPages, p.excludedPatterns]),
    )
    .join("|");
  React.useEffect(() => {
    if (!allProjects) return;
    let live = true;
    // Only once this browser holds the workspace. Before the vault's first pull
    // the project list can be short (a fresh browser has none, or a default),
    // and the server's registry is REPLACED by what is pushed: every other
    // client would briefly vanish for the MCP and the server's store.
    void vaultSettled(60_000).then((v) => {
      if (live && (v === "hydrated" || v === "seeded" || v === "off")) void pushClientRegistry(allProjects);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectFingerprint]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Loading your workspace…
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* A fixed column from md up. Below that it took 240 of a phone's 375px
          and left every page 135px wide, so there it is a drawer instead. */}
      <div className="hidden md:flex">
        <Sidebar onNewProject={() => setNewProjectOpen(true)} />
      </div>
      {navOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/40" onClick={() => setNavOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex bg-card shadow-xl">
            <Sidebar
              onNewProject={() => {
                setNavOpen(false);
                setNewProjectOpen(true);
              }}
              onNavigate={() => setNavOpen(false)}
            />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenCommand={() => setCommandOpen(true)} onOpenNav={() => setNavOpen(true)} />
        <main key={zone} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Keyed on the client as well as the view: switching client
              remounts the view, so nothing held in one client's view —
              the Client form's unsaved draft above all — can be shown,
              or saved, under another.
              The key is on the Suspense boundary, not just inside it: one
              boundary shared by every view keeps the OLD view mounted (only
              hidden) while the new view's code loads, and that is how Link
              Marketplace stayed on screen after Issues was clicked. A fresh
              boundary per view drops the old view in the same commit. */}
          <React.Suspense key={ALL_CLIENT_VIEWS.has(view) ? view : `${view}:${projectId ?? ""}`} fallback={<ViewFallback />}>
            <ViewErrorBoundary>
              {view === "today" && <TodaysFocus />}
              {view === "keywords" && <Keywords />}
              {view === "pages" && <Pages />}
              {view === "cannibal" && <Cannibalisation />}
              {view === "client" && <Client />}
              {view === "schema" && <Schema />}
              {view === "local" && <Locations />}
              {view === "backlinks" && <Backlinks />}
              {view === "market" && <Market />}
              {view === "serp" && <SerpTracker />}
              {view === "ranktracker" && <RankTracker />}
              {view === "competitors" && <Competitors />}
              {view === "timeline" && <Timeline />}
              {view === "whatworked" && <WhatWorked />}
              {view === "ai" && <AiVisibility />}
              {view === "workplan" && <WorkPlan />}
              {view === "campaigns" && <Campaigns />}
              {view === "workacross" && <WorkAcross />}
              {view === "issues" && <Issues />}
              {view === "fleetissues" && <FleetIssues />}
              {view === "linkplan" && <LinkPlan />}
              {view === "pr" && <PrReleases />}
              {view === "activity" && <Activity />}
              {view === "fleetactivity" && <FleetActivity />}
              {view === "portfolio" && <Portfolio />}
              {view === "linkspend" && <LinkSpend />}
              {view === "costs" && <Costs />}
              {view === "settings" && <Settings />}
              {view === "requests" && <Requests />}
              {view === "reports" && <Reports />}
              {view === "pagekeywords" && <PageKeywords />}
              {view === "keyword" && <KeywordPage />}
              {view === "gameplan" && <GamePlan />}
              {view === "imports" && <Imports />}
              {view === "marketplace" && <LinkMarketplace />}
            </ViewErrorBoundary>
          </React.Suspense>
        </main>
      </div>
      <NewProjectDialog open={newProjectOpen} onOpenChange={setNewProjectOpen} />
      <GuardedDrawer />
      {commandOpen && (
        <ViewErrorBoundary compact onReset={() => setCommandOpen(false)}>
          <React.Suspense fallback={null}>
            <CommandBar open={commandOpen} onOpenChange={setCommandOpen} />
          </React.Suspense>
        </ViewErrorBoundary>
      )}
    </div>
  );
}
