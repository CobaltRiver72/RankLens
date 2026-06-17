import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search, Upload } from "lucide-react";
import { db, type QueryRow } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { FillView } from "@/components/ViewContainer";
import { keywordColumns } from "./columns";

export function Keywords() {
  const { activeSnapshotId, setView, consumeNavPayload } = useAppState();
  const [search, setSearch] = React.useState("");

  // Accept a deep-link search/preset from the command bar or dashboard cards.
  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.search) setSearch(p.search);
  }, [consumeNavPayload]);

  const rows = useLiveQuery(
    () => (activeSnapshotId ? db.queryRow.where("snapshotId").equals(activeSnapshotId).toArray() : []),
    [activeSnapshotId],
  );

  if (!activeSnapshotId) {
    return (
      <FillView>
        <PageHeader title="Keywords" subtitle="Every query in the active snapshot." />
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
      </FillView>
    );
  }

  return (
    <FillView>
      <PageHeader
        title="Keywords"
        subtitle="Search (exact + close matches), regex, multi-sort, column filters. Click a row for detail."
      />
      <div className="min-h-0 flex-1">
        <DataTable<QueryRow>
          data={rows ?? []}
          columns={keywordColumns}
          getRowId={(r) => r.id}
          searchText={(r) => r.query}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search keywords… (typo-tolerant)"
          onRowClick={(r) => {
            // Detail drawer arrives in Phase 5.
            console.debug("open keyword", r.query);
          }}
        />
      </div>
    </FillView>
  );
}
