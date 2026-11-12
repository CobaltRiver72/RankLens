// The Log tab: the finished work, newest first, with the date it was done, what it was about, whether RankLens saw it done, and what the
// owner wrote about what changed after. A DataTable on a wide screen, phone cards below 1100 px. A row opens the work in a drawer
// (WorkDetail), where the done date, "what changed after", the client's report line and "Did it work?" are.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { ClaudeBadge } from "@/components/Provenance";
import { Chip } from "@/components/ui/chip";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { proofText } from "@/lib/report/evidence";
import { AREA_LABEL, kindLabel, type WorkItem } from "@/lib/work/types";
import { monthLabel } from "@/lib/work/store";
import { TargetCell } from "@/views/workplan/parts";

/** The work and, under it, its area and kind (the kind only when the title does not already say it). */
function WorkCell({ item }: { item: WorkItem }) {
  const second = [AREA_LABEL[item.area], item.title !== kindLabel(item.kind) ? kindLabel(item.kind) : null].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 leading-tight">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-medium" title={item.title}>
          {item.title}
        </span>
        <ClaudeBadge row={item} />
      </div>
      <div className="truncate text-[11px] text-muted-foreground">{second}</div>
    </div>
  );
}

/** "By evidence" when RankLens saw it done (a verified link, a live copy, a tested redirect); nothing otherwise. */
function ProofCell({ item }: { item: WorkItem }) {
  if (!item.proof) return <span className="text-muted-foreground">—</span>;
  return (
    <Chip variant="good" title={`${proofText(item.proof)}${item.proof.before || item.proof.after ? ` (${item.proof.before ? `${item.proof.before} → ` : ""}${item.proof.after ?? ""})` : ""}`}>
      By evidence
    </Chip>
  );
}

const ObservedCell = ({ item }: { item: WorkItem }) => (item.observed ? <span title={item.observed}>{item.observed}</span> : <span className="text-muted-foreground">—</span>);

export function LogTable({
  items,
  onOpen,
  highlightId,
  left,
  search,
  onSearch,
}: {
  /** The finished work, newest first. */
  items: WorkItem[];
  onOpen: (item: WorkItem) => void;
  highlightId?: string | null;
  /** The filters, at the left of the toolbar. */
  left: React.ReactNode;
  search: string;
  onSearch: (v: string) => void;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const columns = React.useMemo<ColumnDef<WorkItem, unknown>[]>(
    () => [
      {
        id: "done",
        header: "Done",
        size: COL_W.number,
        accessorFn: (i) => i.doneOn ?? i.doneMonth ?? "",
        cell: ({ row }) => <span className="tabular-nums">{(row.original.doneOn ? fmtDate(row.original.doneOn) : row.original.doneMonth ? monthLabel(row.original.doneMonth) : "—")}</span>,
        meta: { label: "Date done", align: "right", exportValue: (i: WorkItem) => i.doneOn ?? i.doneMonth ?? undefined } satisfies ColumnMetaRL,
      },
      {
        id: "work",
        header: "Work",
        size: COL_W.primary,
        accessorFn: (i) => i.title,
        cell: ({ row }) => <WorkCell item={row.original} />,
        meta: { label: "Work" } satisfies ColumnMetaRL,
      },
      {
        id: "target",
        header: "Target",
        size: COL_W.text,
        accessorFn: (i) => i.subjectValue ?? "",
        cell: ({ row }) => <TargetCell item={row.original} />,
        meta: { label: "Target" } satisfies ColumnMetaRL,
      },
      {
        id: "proof",
        header: "Proof",
        size: COL_W.status,
        accessorFn: (i) => (i.proof ? "By evidence" : ""),
        cell: ({ row }) => <ProofCell item={row.original} />,
        meta: { label: "Proof", exportValue: (i: WorkItem) => (i.proof ? proofText(i.proof) : undefined) } satisfies ColumnMetaRL,
      },
      {
        id: "observed",
        header: "What changed after",
        size: COL_W.text,
        accessorFn: (i) => i.observed ?? "",
        cell: ({ row }) => <ObservedCell item={row.original} />,
        meta: { label: "What changed after" } satisfies ColumnMetaRL,
      },
    ],
    [],
  );
  if (!wide) {
    return (
      <div className="space-y-3">
        <Toolbar left={left} right={<SearchInput value={search} onChange={onSearch} placeholder="Search the log" />} />
        <PhoneCards<WorkItem>
          rows={items}
          getId={(i) => i.id}
          title={(i) => <WorkCell item={i} />}
          stats={(i) => [
            { label: "Done", value: <span className="tabular-nums">{(i.doneOn ? fmtDate(i.doneOn) : i.doneMonth ? monthLabel(i.doneMonth) : "—")}</span> },
            { label: "Target", value: <TargetCell item={i} /> },
            { label: "Proof", value: <ProofCell item={i} /> },
            { label: "What changed after", value: i.observed ? <span className="[overflow-wrap:anywhere]">{i.observed}</span> : null },
          ]}
          onOpen={onOpen}
          empty="Nothing matches."
        />
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <TableFrame rows={items.length} density="twoLine">
        <DataTable<WorkItem>
          data={items}
          columns={columns}
          getRowId={(i) => i.id}
          searchText={(i) => `${i.title} ${i.subjectValue ?? ""} ${AREA_LABEL[i.area]} ${i.observed ?? ""}`}
          onRowClick={onOpen}
          density="twoLine"
          toolbarLeft={left}
          search={search}
          onSearchChange={onSearch}
          searchPlaceholder="Search the log"
          exportName="ranklens-work-log"
          highlightRowId={highlightId}
        />
      </TableFrame>
      <p className="text-xs text-muted-foreground">Click a row to open it.</p>
    </div>
  );
}
