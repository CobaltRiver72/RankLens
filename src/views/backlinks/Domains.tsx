// ---------------------------------------------------------------------------
// Backlink module — "Domains" tab. Referring-domain rollups with a read-only
// detail drawer that lists the links under the selected domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { DomainEntity } from "@/lib/backlinks/types";
import { useDomainEntities, useLinkEntities } from "@/lib/useBacklinks";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { domainColumns } from "./columns";
import { DetailSheet } from "./DetailSheet";

export function Domains({ projectId }: { projectId: string }) {
  const { filters, setFilter } = useAppState();
  const saved = (filters.backlinksDomains as { search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [selected, setSelected] = React.useState<DomainEntity | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const domains = useDomainEntities(projectId);
  const links = useLinkEntities(projectId);

  React.useEffect(() => {
    setFilter("backlinksDomains", { search });
  }, [search, setFilter]);

  const domainLinks = React.useMemo(
    () => (selected ? links.filter((l) => l.sourceDomainKey === selected.domainKey) : []),
    [links, selected],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DataTable<DomainEntity>
        data={domains}
        columns={domainColumns}
        getRowId={(d) => d.id}
        searchText={(d) => d.displayHost ?? d.domainKey}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search referring domains…"
        exportName="ranklens-referring-domains"
        totalCount={domains.length}
        onRowClick={(d) => {
          setSelected(d);
          setSheetOpen(true);
        }}
      />
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} domain={selected} domainLinks={domainLinks} />
    </div>
  );
}
