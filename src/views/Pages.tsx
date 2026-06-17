import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileText, Upload } from "lucide-react";
import { db, type PageRow } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { FillView } from "@/components/ViewContainer";
import { pageColumns } from "./columns";

export function Pages() {
  const { activeSnapshotId, setView, consumeNavPayload } = useAppState();
  const [search, setSearch] = React.useState("");

  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.search) setSearch(p.search);
  }, [consumeNavPayload]);

  const rows = useLiveQuery(
    () => (activeSnapshotId ? db.pageRow.where("snapshotId").equals(activeSnapshotId).toArray() : []),
    [activeSnapshotId],
  );

  if (!activeSnapshotId) {
    return (
      <FillView>
        <PageHeader title="Pages" subtitle="Every landing page in the active snapshot." />
        <EmptyState
          icon={FileText}
          title="No pages yet"
          description="Import a GSC Pages export to explore your landing pages."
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
        title="Pages"
        subtitle="Search, regex, multi-sort, and column filters across your landing pages."
      />
      <div className="min-h-0 flex-1">
        <DataTable<PageRow>
          data={rows ?? []}
          columns={pageColumns}
          getRowId={(r) => r.id}
          searchText={(r) => r.page}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search pages…"
          onRowClick={(r) => {
            console.debug("open page", r.page);
          }}
        />
      </div>
    </FillView>
  );
}
