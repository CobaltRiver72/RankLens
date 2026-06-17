import * as React from "react";
import { useAppState } from "@/store/appState";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { TodaysFocus } from "@/views/TodaysFocus";
import { Keywords } from "@/views/Keywords";
import { Pages } from "@/views/Pages";
import { GamePlan } from "@/views/GamePlan";
import { Imports } from "@/views/Imports";

export default function App() {
  const { ready, view } = useAppState();
  const [newProjectOpen, setNewProjectOpen] = React.useState(false);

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
        <Topbar onOpenCommand={() => { /* command bar: Phase 7 */ }} />
        <main className="flex-1 overflow-auto scrollbar-thin">
          <div className="mx-auto max-w-7xl p-6">
            {view === "today" && <TodaysFocus />}
            {view === "keywords" && <Keywords />}
            {view === "pages" && <Pages />}
            {view === "gameplan" && <GamePlan />}
            {view === "imports" && <Imports />}
          </div>
        </main>
      </div>
      <NewProjectDialog open={newProjectOpen} onOpenChange={setNewProjectOpen} />
    </div>
  );
}
