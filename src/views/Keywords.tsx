import { Search, Upload } from "lucide-react";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";

export function Keywords() {
  const { activeSnapshotId, setView } = useAppState();
  return (
    <div className="space-y-6">
      <PageHeader title="Keywords" subtitle="Every query in the active snapshot, with computed opportunity signals." />
      {!activeSnapshotId ? (
        <EmptyState
          icon={Search}
          title="No keywords yet"
          description="Import a GSC Queries export to explore, search, and filter your keywords."
          action={
            <Button onClick={() => setView("imports")}>
              <Upload className="h-4 w-4" /> Import data
            </Button>
          }
        />
      ) : (
        <div className="rounded-xl border border-dashed bg-card/50 px-6 py-12 text-center text-sm text-muted-foreground">
          The virtualized keywords table arrives in Phase 3.
        </div>
      )}
    </div>
  );
}
