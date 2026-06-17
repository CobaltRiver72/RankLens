import { LayoutDashboard, Upload } from "lucide-react";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { ScrollView } from "@/components/ViewContainer";

export function TodaysFocus() {
  const { activeSnapshotId, setView } = useAppState();

  return (
    <ScrollView>
      <PageHeader
        title="Today's Focus"
        subtitle="The shortlist of what to work on — prioritized, not a wall of rows."
      />
      {!activeSnapshotId ? (
        <EmptyState
          icon={LayoutDashboard}
          title="No data yet"
          description="Import a Google Search Console export (or load the sample) to see your KPIs and prioritized opportunities."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      ) : (
        <div className="rounded-xl border border-dashed bg-card/50 px-6 py-12 text-center text-sm text-muted-foreground">
          Dashboard cards arrive in Phase 4 (opportunity engine).
        </div>
      )}
    </ScrollView>
  );
}
