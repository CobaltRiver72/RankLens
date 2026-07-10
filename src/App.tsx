import * as React from "react";
import { useAppState } from "@/store/appState";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { NewProjectDialog } from "@/components/NewProjectDialog";

// Lazy-load views + chart-heavy components so Recharts/SheetJS stay out of the
// initial bundle and load on demand.
const TodaysFocus = React.lazy(() => import("@/views/TodaysFocus").then((m) => ({ default: m.TodaysFocus })));
const Keywords = React.lazy(() => import("@/views/Keywords").then((m) => ({ default: m.Keywords })));
const Pages = React.lazy(() => import("@/views/Pages").then((m) => ({ default: m.Pages })));
const Locations = React.lazy(() => import("@/views/Locations").then((m) => ({ default: m.Locations })));
const GamePlan = React.lazy(() => import("@/views/GamePlan").then((m) => ({ default: m.GamePlan })));
const Backlinks = React.lazy(() => import("@/views/Backlinks").then((m) => ({ default: m.Backlinks })));
const Imports = React.lazy(() => import("@/views/Imports").then((m) => ({ default: m.Imports })));
const PageKeywords = React.lazy(() => import("@/views/PageKeywords").then((m) => ({ default: m.PageKeywords })));
const DetailDrawer = React.lazy(() => import("@/components/DetailDrawer").then((m) => ({ default: m.DetailDrawer })));
const CommandBar = React.lazy(() => import("@/components/CommandBar").then((m) => ({ default: m.CommandBar })));

function ViewFallback() {
  return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
}

export default function App() {
  const { ready, view } = useAppState();
  const [newProjectOpen, setNewProjectOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);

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

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Loading your workspace…
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar onNewProject={() => setNewProjectOpen(true)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenCommand={() => setCommandOpen(true)} />
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <React.Suspense fallback={<ViewFallback />}>
            {view === "today" && <TodaysFocus />}
            {view === "keywords" && <Keywords />}
            {view === "pages" && <Pages />}
            {view === "local" && <Locations />}
            {view === "backlinks" && <Backlinks />}
            {view === "pagekeywords" && <PageKeywords />}
            {view === "gameplan" && <GamePlan />}
            {view === "imports" && <Imports />}
          </React.Suspense>
        </main>
      </div>
      <NewProjectDialog open={newProjectOpen} onOpenChange={setNewProjectOpen} />
      <React.Suspense fallback={null}>
        <DetailDrawer />
        {commandOpen && <CommandBar open={commandOpen} onOpenChange={setCommandOpen} />}
      </React.Suspense>
    </div>
  );
}
