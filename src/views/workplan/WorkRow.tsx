// The Work Plan's list of work, shared by the one-client Work Plan and the all-clients Work screen: a DataTable on a wide screen (task,
// target, why, priority, due, status; the headings are the groups), phone cards below 1100 px. A row opens the work in a drawer
// (WorkDetail); nothing expands in place. With `client` on the rows it is the all-clients table (the client is the task's second line,
// and a row opens that client's Work Plan).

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
import { cn } from "@/lib/utils";
import { whyLine } from "@/lib/work/board";
import { AREA_LABEL, STATUS_LABEL, kindLabel, type WorkItem, type WorkPriority, type WorkStatus } from "@/lib/work/types";
import { DueCell, PRIORITY_LABEL, PriorityControl, StatusControl, TargetCell, WhyCell } from "@/views/workplan/parts";

export interface WorkTableRow {
  item: WorkItem;
  /** The heading it sits under ("Overdue", "This month · October 2026"). */
  group: string;
  tone?: "overdue";
  late: boolean;
  /** The client's name: set on the all-clients screen. */
  client?: string;
  /** One of the few to do next (the all-clients screen marks them in place). */
  next?: boolean;
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

/** The task and, under it, who and what it is: client (all-clients only), area, and the kind when the title does not already say it. */
function TaskCell({ r }: { r: WorkTableRow }) {
  const { item } = r;
  const dim = item.status === "done" || item.status === "dropped";
  const second = [r.client, AREA_LABEL[item.area], item.title !== kindLabel(item.kind) ? kindLabel(item.kind) : null].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 leading-tight">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={cn("truncate font-medium", dim && "text-muted-foreground", item.status === "dropped" && "line-through")} title={item.title}>
          {item.title}
        </span>
        <ClaudeBadge row={item} />
        {r.next && <Chip variant="info">Next up</Chip>}
      </div>
      <div className="truncate text-[11px] text-muted-foreground" title={second}>
        {second}
      </div>
    </div>
  );
}

export function WorkTable({
  rows,
  readOnly,
  onOpen,
  onPriority,
  onStatus,
  highlightId,
  left,
  search,
  onSearch,
  exportName,
}: {
  rows: WorkTableRow[];
  /** All-clients screen: the menus are not editable, and a row opens that client's Work Plan (onOpen). */
  readOnly?: boolean;
  onOpen: (item: WorkItem) => void;
  onPriority?: (item: WorkItem, p: WorkPriority) => void;
  onStatus?: (item: WorkItem, s: WorkStatus) => void;
  highlightId?: string | null;
  /** The filters, at the left of the toolbar. */
  left: React.ReactNode;
  search: string;
  onSearch: (v: string) => void;
  exportName: string;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const columns = React.useMemo<ColumnDef<WorkTableRow, unknown>[]>(
    () => [
      {
        id: "task",
        header: "Task",
        size: COL_W.primary,
        accessorFn: (r) => r.item.title,
        cell: ({ row }) => <TaskCell r={row.original} />,
        meta: { label: "Task" } satisfies ColumnMetaRL,
      },
      {
        id: "target",
        header: "Target",
        size: COL_W.text,
        accessorFn: (r) => r.item.subjectValue ?? "",
        cell: ({ row }) => <TargetCell item={row.original.item} />,
        meta: { label: "Target" } satisfies ColumnMetaRL,
      },
      {
        id: "why",
        header: "Why",
        size: COL_W.text,
        accessorFn: (r) => whyLine(r.item).text,
        cell: ({ row }) => <WhyCell item={row.original.item} />,
        meta: { label: "Why and evidence" } satisfies ColumnMetaRL,
      },
      {
        id: "priority",
        header: "Priority",
        size: COL_W.number,
        accessorFn: (r) => PRIORITY_RANK[r.item.priority],
        cell: ({ row }) => <PriorityControl item={row.original.item} readOnly={readOnly} onChange={onPriority && ((p) => onPriority(row.original.item, p))} />,
        meta: { label: "Priority", exportValue: (r: WorkTableRow) => PRIORITY_LABEL[r.item.priority] } satisfies ColumnMetaRL,
      },
      {
        id: "due",
        header: "Due",
        size: COL_W.number,
        accessorFn: (r) => r.item.dueOn ?? r.item.plannedFor ?? "",
        cell: ({ row }) => <DueCell item={row.original.item} late={row.original.late} />,
        meta: { label: "Due", align: "right", exportValue: (r: WorkTableRow) => r.item.dueOn ?? r.item.plannedFor ?? undefined } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        size: COL_W.status,
        accessorFn: (r) => STATUS_LABEL[r.item.status],
        cell: ({ row }) => <StatusControl item={row.original.item} readOnly={readOnly} late={row.original.late} onChange={onStatus && ((s) => onStatus(row.original.item, s))} />,
        meta: { label: "Status" } satisfies ColumnMetaRL,
      },
    ],
    [readOnly, onPriority, onStatus],
  );
  const counts = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.group, (m.get(r.group) ?? 0) + 1);
    return m;
  }, [rows]);

  if (!wide) {
    return (
      <div className="space-y-3">
        <Toolbar left={left} right={<SearchInput value={search} onChange={onSearch} placeholder="Search the work" />} />
        <PhoneCards<WorkTableRow>
          rows={rows}
          getId={(r) => r.item.id}
          title={(r) => <TaskCell r={r} />}
          groupOf={(r) => `${r.group} · ${counts.get(r.group) ?? 0}`}
          stats={(r) => [
            { label: "Target", value: <TargetCell item={r.item} /> },
            { label: "Why", value: <WhyCell item={r.item} /> },
            { label: "Priority", value: <PriorityControl item={r.item} readOnly={readOnly} onChange={onPriority && ((p) => onPriority(r.item, p))} /> },
            { label: "Due", value: <DueCell item={r.item} late={r.late} /> },
            { label: "Status", value: <StatusControl item={r.item} readOnly={readOnly} late={r.late} onChange={onStatus && ((s) => onStatus(r.item, s))} /> },
          ]}
          onOpen={(r) => onOpen(r.item)}
          openLabel={readOnly ? "Open in the Work Plan" : "Open"}
          empty="Nothing matches."
        />
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <TableFrame rows={rows.length} density="twoLine" groups={counts.size}>
        <DataTable<WorkTableRow>
          data={rows}
          columns={columns}
          getRowId={(r) => r.item.id}
          searchText={(r) => `${r.item.title} ${r.client ?? ""} ${r.item.subjectValue ?? ""} ${AREA_LABEL[r.item.area]} ${whyLine(r.item).text}`}
          onRowClick={(r) => onOpen(r.item)}
          density="twoLine"
          toolbarLeft={left}
          search={search}
          onSearchChange={onSearch}
          searchPlaceholder="Search the work"
          exportName={exportName}
          highlightRowId={highlightId}
          groupBy={{
            key: (r) => r.group,
            heading: (name, rs) => <span className={rs[0]?.tone === "overdue" ? "text-bad" : undefined}>{`${name} · ${rs.length}`}</span>,
          }}
        />
      </TableFrame>
      <p className="text-xs text-muted-foreground">{readOnly ? "Click a row to open it in that client's Work Plan." : "Click a row to open it."}</p>
    </div>
  );
}
