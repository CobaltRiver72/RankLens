// ---------------------------------------------------------------------------
// Link spend — every client's (or every vendor's) link spend on one screen:
// committed, paid, unpaid, links verified now, and cost per verified link
// (all-in: every committed dollar ÷ verified links; verified-only: what the
// verified links cost ÷ their number). lib/placement/costs.ts does the sums;
// money is never added across currencies.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Coins } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import { formatMoney, spendBy, spendSummary, type Money, type SpendRow } from "@/lib/placement/costs";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Segmented } from "@/components/ui/segmented";

type By = "project" | "vendor";
type Range = "month" | "3m" | "12m" | "all";

const RANGE_LABEL: Record<Range, string> = { month: "This month", "3m": "3 months", "12m": "12 months", all: "All" };

function monthsBack(n: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - (n - 1));
  return d.toISOString().slice(0, 7);
}

/** For sorting only: never shown as a total across currencies. */
const sortValue = (m: Money | null) => (m ? Object.values(m).reduce((a, b) => a + b, 0) : -1);

interface Row extends SpendRow {
  name: string;
}

const money = (id: string, header: string, pick: (r: Row) => Money | null, size = 120, hidden = false): ColumnDef<Row, unknown> => ({
  id,
  header,
  size,
  accessorFn: (r) => sortValue(pick(r)),
  cell: ({ row }) => (
    <span className="tabular-nums" title={formatMoney(pick(row.original))}>
      {formatMoney(pick(row.original))}
    </span>
  ),
  meta: { label: header, align: "right", ...(hidden ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
});

function columns(by: By): ColumnDef<Row, unknown>[] {
  return [
    {
      id: "name",
      header: by === "vendor" ? "Vendor" : "Client",
      size: 180,
      accessorFn: (r) => r.name,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.name}>
          {row.original.name}
        </span>
      ),
      meta: { label: by === "vendor" ? "Vendor" : "Client", filterType: "text" } satisfies ColumnMetaRL,
    },
    money("committed", "Committed", (r) => r.committed),
    money("paid", "Paid", (r) => r.paid, 100),
    money("unpaid", "Unpaid", (r) => r.unpaid, 100, true),
    { id: "links", header: "Links", size: 60, accessorFn: (r) => r.items, meta: { label: "Links", align: "right", defaultHidden: true } satisfies ColumnMetaRL },
    { id: "verified", header: "Verified", size: 70, accessorFn: (r) => r.verifiedLinks, meta: { label: "Verified now", align: "right" } satisfies ColumnMetaRL },
    { id: "lost", header: "Lost/wrong", size: 90, accessorFn: (r) => r.lostOrWrong, meta: { label: "Lost or wrong target", align: "right" } satisfies ColumnMetaRL },
    money("cpvAll", "Per verified", (r) => r.costPerVerifiedAllIn, 140),
    { ...money("cpvOnly", "Per verified (only)", (r) => r.costPerVerifiedOnly, 140), meta: { label: "Per verified link, verified links only", align: "right", defaultHidden: true } satisfies ColumnMetaRL },
  ];
}

export function LinkSpend() {
  const { setProjectId, setView } = useAppState();
  const [by, setBy] = React.useState<By>("project");
  const [range, setRange] = React.useState<Range>("3m");
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const items = useLiveQuery(() => db.linkPlanItem.toArray(), []);

  const from = range === "all" ? "0000-00" : monthsBack(range === "month" ? 1 : range === "3m" ? 3 : 12);
  // A range ends with this month: links planned for later months aren't "this month's" (or the last 3 or 12 months') spend.
  const to = range === "all" ? "9999-99" : monthsBack(1);
  const inRange = React.useMemo(() => (items ?? []).filter((i: LinkPlanItem) => i.month >= from && i.month <= to), [items, from, to]);
  const names = React.useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);
  const rows = React.useMemo<Row[]>(() => spendBy(inRange, by).map((r) => ({ ...r, name: by === "vendor" ? r.key : (names.get(r.key) ?? r.key) })), [inRange, by, names]);
  const total = React.useMemo(() => spendSummary(inRange), [inRange]);
  const cols = React.useMemo(() => columns(by), [by]);

  return (
    <FillView>
      <PageHeader
        title="Link spend"
        subtitle="What links cost and what's working now, per client or per vendor. Cost per verified link counts only links whose last check found them live, dofollow, on the planned page."
        actions={
          <div className="flex flex-wrap gap-2">
            <Segmented value={by} onChange={(v) => setBy(v as By)} options={[{ value: "project", label: "By client" }, { value: "vendor", label: "By vendor" }]} />
            <Segmented value={range} onChange={(v) => setRange(v as Range)} options={(Object.keys(RANGE_LABEL) as Range[]).map((k) => ({ value: k, label: RANGE_LABEL[k] }))} />
          </div>
        }
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "Committed", value: formatMoney(total.committed) },
          { label: "Paid", value: formatMoney(total.paid) },
          { label: "Verified links now", value: String(total.verifiedLinks) },
          { label: "Per verified link (all-in)", value: formatMoney(total.costPerVerifiedAllIn) },
        ].map((t) => (
          <div key={t.label} className="rounded-lg border bg-card px-3 py-2">
            <div className="text-xs text-muted-foreground">{t.label}</div>
            <div className="truncate text-lg font-semibold tabular-nums" title={t.value}>
              {t.value}
            </div>
          </div>
        ))}
      </div>
      <div className="h-[calc(100dvh-7rem)] min-h-[24rem] shrink-0">
        {rows.length === 0 ? (
          <EmptyState icon={Coins} title="No committed links in this range" description="Links count once they're ordered (or later) on a client's Link Plan." />
        ) : (
          <DataTable<Row>
            data={rows}
            columns={cols}
            getRowId={(r) => r.key}
            searchText={(r) => r.name}
            onRowClick={
              by === "project"
                ? (r) => {
                    setProjectId(r.key);
                    setView("linkplan");
                  }
                : undefined
            }
            searchPlaceholder={by === "vendor" ? "Search vendors…" : "Search clients…"}
            exportName={`ranklens-link-spend-by-${by}`}
          />
        )}
      </div>
    </FillView>
  );
}
