import {usePackageFleet} from '@/lib/packages/client';
import {packageBudget} from '@/lib/packages/model';
import {Card} from '@/components/ui/card';
import {Note} from '@/components/ui/note';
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
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { fmtMoney } from "@/lib/ui/format";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";

type By = "project" | "vendor";
type Range = "month" | "3m" | "12m" | "all";

const RANGE_LABEL: Record<Range, string> = { month: "This month", "3m": "3 months", "12m": "12 months", all: "All" };

function monthsBack(n: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - (n - 1));
  return d.toISOString().slice(0, 7);
}

/** Money as words: one dollar amount reads like every other price in the app; anything else (another currency, or several) keeps its own sum per currency. */
const showMoney = (m: Money | null) => {
  const keys = m ? Object.keys(m) : [];
  return m && keys.length === 1 && keys[0] === "USD" ? fmtMoney(m.USD) : formatMoney(m);
};

/** For sorting only: never shown as a total across currencies. */
const sortValue = (m: Money | null) => (m ? Object.values(m).reduce((a, b) => a + b, 0) : -1);

interface Row extends SpendRow {
  name: string;
}

const money = (id: string, header: string, pick: (r: Row) => Money | null, size: number = COL_W.number, hidden = false): ColumnDef<Row, unknown> => ({
  id,
  header,
  size,
  accessorFn: (r) => sortValue(pick(r)),
  cell: ({ row }) => (
    <span className="block truncate tabular-nums" title={showMoney(pick(row.original))}>
      {showMoney(pick(row.original))}
    </span>
  ),
  meta: { label: header, align: "right", ...(hidden ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
});

const count = (id: string, header: string, pick: (r: Row) => number, label: string, hidden = false): ColumnDef<Row, unknown> => ({
  id,
  header,
  size: COL_W.number,
  accessorFn: pick,
  cell: ({ row }) => <span className="tabular-nums">{fmtInt(pick(row.original))}</span>,
  meta: { label, align: "right", ...(hidden ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
});

function columns(by: By): ColumnDef<Row, unknown>[] {
  return [
    {
      id: "name",
      header: by === "vendor" ? "Vendor" : "Client",
      size: COL_W.primary,
      accessorFn: (r) => r.name,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.name}>
          {row.original.name}
        </span>
      ),
      meta: { label: by === "vendor" ? "Vendor" : "Client", filterType: "text" } satisfies ColumnMetaRL,
    },
    money("committed", "Committed", (r) => r.committed),
    money("paid", "Paid", (r) => r.paid),
    money("unpaid", "Unpaid", (r) => r.unpaid, COL_W.number, true),
    count("links", "Links", (r) => r.items, "Links", true),
    count("verified", "Verified", (r) => r.verifiedLinks, "Verified now"),
    count("lost", "Lost or wrong", (r) => r.lostOrWrong, "Lost or wrong target"),
    // A cost per link can carry two currencies, so these two are a little wider than a plain number.
    money("cpvAll", "Per verified", (r) => r.costPerVerifiedAllIn, COL_W.status),
    { ...money("cpvOnly", "Per verified (only)", (r) => r.costPerVerifiedOnly, COL_W.status), meta: { label: "Per verified link, verified links only", align: "right", defaultHidden: true } satisfies ColumnMetaRL },
  ];
}

export function LinkSpend() {
  const { setProjectId, setView } = useAppState();
  const packageFleet=usePackageFleet();
  const [by, setBy] = React.useState<By>("project");
  const [range, setRange] = React.useState<Range>("3m");
  const [cardSearch, setCardSearch] = React.useState("");
  const wide = useMediaQuery(TABLE_MEDIA);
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
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
  }, [rows, cardSearch]);

  // The row opens that client's Link Plan: switch the client only once the screen has really changed (an unsaved-form guard can keep it).
  const open = by === "project" ? (r: Row) => void (setView("linkplan") && setProjectId(r.key)) : undefined;
  const empty = { icon: Coins, title: "No committed links in this range", description: "Links count once they're ordered (or later) on a client's Link Plan." };

  return (
    <ScrollView>
      <PageHeader
        title="Link spend"
        subtitle="What links cost and what's working now, per client or per vendor."
        actions={
          <>
            <Segmented size="default" label="Group by" value={by} onChange={(v) => setBy(v as By)} options={[{ value: "project", label: "By client" }, { value: "vendor", label: "By vendor" }]} />
            <Segmented size="default" label="Range" value={range} onChange={(v) => setRange(v as Range)} options={(Object.keys(RANGE_LABEL) as Range[]).map((k) => ({ value: k, label: RANGE_LABEL[k] }))} />
          </>
        }
      />
      <Card className="space-y-2 p-4"><h2 className="font-semibold">Package link budgets this month</h2>{packageFleet.error&&<Note tone="warning">{packageFleet.error}</Note>}<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Client</th><th>Package</th><th>Planned total</th><th>Monthly budget</th><th>Hard cap</th></tr></thead><tbody>{packageFleet.clients.map(p=>{const b=packageBudget(p,(items??[]).filter(i=>i.month===monthsBack(1)));return <tr key={p.client}><td className="py-2">{p.name}</td><td>{p.packageName}</td><td>${b.total.toFixed(2)}</td><td>{b.monthlyBudget==null?'Not set':'$'+b.monthlyBudget.toFixed(2)}</td><td>{b.hardCap==null?'Not set':'$'+b.hardCap.toFixed(2)}{b.hardBlocked?' · Over cap':b.overBudget?' · Over budget':''}</td></tr>;})}</tbody></table></div></Card>
      <StatGrid cols={4}>
        <StatCard label="Committed" value={showMoney(total.committed)} title={showMoney(total.committed)} meta="Ordered or later" />
        <StatCard label="Paid" value={showMoney(total.paid)} title={showMoney(total.paid)} />
        <StatCard label="Verified links now" value={fmtInt(total.verifiedLinks)} meta="Live, dofollow, right page" />
        <StatCard label="Per verified link" value={showMoney(total.costPerVerifiedAllIn)} title={showMoney(total.costPerVerifiedAllIn)} meta="Committed ÷ verified" />
      </StatGrid>
      <div className="space-y-3">
        {!items || !projects || rows.length === 0 ? (
          // Loading and empty look the same on a table and on phone cards, so TableFrame draws both here.
          <TableFrame rows={rows.length} density="compact" loading={!items || !projects} empty={empty}>
            {null}
          </TableFrame>
        ) : wide ? (
          <TableFrame rows={rows.length} density="compact">
            <DataTable<Row>
              data={rows}
              columns={cols}
              getRowId={(r) => r.key}
              searchText={(r) => r.name}
              onRowClick={open}
              density="compact"
              searchPlaceholder={by === "vendor" ? "Search vendors…" : "Search clients…"}
              exportName={`ranklens-link-spend-by-${by}`}
            />
          </TableFrame>
        ) : (
          <div className="space-y-3">
            <SearchInput value={cardSearch} onChange={setCardSearch} placeholder={by === "vendor" ? "Search vendors…" : "Search clients…"} className="sm:max-w-none" />
            <PhoneCards
              rows={cardRows}
              getId={(r) => r.key}
              title={(r) => (
                <span className="block truncate text-sm font-medium" title={r.name}>
                  {r.name}
                </span>
              )}
              stats={(r) => [
                { label: "Committed", value: showMoney(r.committed) },
                { label: "Paid", value: showMoney(r.paid) },
                { label: "Unpaid", value: showMoney(r.unpaid) },
                { label: "Links", value: fmtInt(r.items) },
                { label: "Verified now", value: fmtInt(r.verifiedLinks) },
                { label: "Lost or wrong", value: fmtInt(r.lostOrWrong) },
                { label: "Per verified", value: showMoney(r.costPerVerifiedAllIn) },
              ]}
              onOpen={open}
              openLabel="Open Link Plan"
              empty={`No ${by === "vendor" ? "vendor" : "client"} matches “${cardSearch}”.`}
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Cost per verified link counts only links whose last check found them live, dofollow, on the planned page.
          {by === "project" ? " Click a row to open its Link Plan." : ""}
        </p>
      </div>
    </ScrollView>
  );
}
