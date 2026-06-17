import * as React from "react";
import { useAppState } from "@/store/appState";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { DetailDrawer } from "@/components/DetailDrawer";
import { CommandBar } from "@/components/CommandBar";
import { TodaysFocus } from "@/views/TodaysFocus";
import { Keywords } from "@/views/Keywords";
import { Pages } from "@/views/Pages";
import { Locations } from "@/views/Locations";
import { GamePlan } from "@/views/GamePlan";
import { Imports } from "@/views/Imports";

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
          {view === "today" && <TodaysFocus />}
          {view === "keywords" && <Keywords />}
          {view === "pages" && <Pages />}
          {view === "local" && <Locations />}
          {view === "gameplan" && <GamePlan />}
          {view === "imports" && <Imports />}
        </main>
      </div>
      <NewProjectDialog open={newProjectOpen} onOpenChange={setNewProjectOpen} />
      <DetailDrawer />
      <CommandBar open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  );
}
