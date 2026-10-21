// ---------------------------------------------------------------------------
// What worked (docs/DATA-PLAN.md §5.4, §5.5): across every client — or one — which kinds of change were followed by a gain, and what
// happened to a page's position after links went live. Patterns from the stored daily rank checks, never proof: each change is judged
// against keywords nobody touched in the same weeks, and a group with fewer than 5 pages or changes says "too few to say".
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { LineChart } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented, type SegmentOption } from "@/components/ui/segmented";
import { Select } from "@/components/ui/field";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA, type RowDensity } from "@/lib/ui/sizes";
import { learnLinks, learnPlaybook, type LinksOut, type PlaybookOut } from "@/lib/timeline/client";
import type { GroupRow } from "@/lib/links/dose";
import { HORIZONS, MIN_PAGES } from "@/lib/links/dose";
import { MIN_MEASURED } from "@/lib/work/playbookTable";
import { cn } from "@/lib/utils";
import { ga4, useGa4 } from "@/lib/ga4/client";
import { pageJoinKey } from "@/lib/ga4/pageKey";
import { Ga4Fine, GA4_WORDS, fmtCount } from "@/views/ga4/bits";
import { connectedOnly, useGa4Read } from "@/views/ga4/useGa4Read";

type Tab = "works" | "links";
// The first tab keeps its stored id "works" (a saved tab); it says what it lists.
const TABS: TabItem<Tab>[] = [
  { id: "works", label: "Changes" },
  { id: "links", label: "Links" },
];
const sign = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n}`);
const NOT_ENOUGH = "Not enough yet";

function useStudy<T>(load: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  React.useEffect(() => {
    let off = false;
    // A new read drops the old table: it belonged to the other client (or scope), and a failed read must not leave it on screen.
    setData(null);
    setLoading(true);
    setError(null);
    load().then(
      (d) => !off && setData(d),
      (e) => !off && setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading };
}

export function WhatWorked() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("works", TABS.map((t) => t.id));
  const [scope, setScope] = React.useState<"all" | "one">("all");
  const client = scope === "one" && projectId ? projectId : "all";
  const scopeOptions: SegmentOption<"all" | "one">[] = [{ value: "all", label: "All clients" }];
  if (project) scopeOptions.push({ value: "one", label: "This client", title: `${project.name} only` });
  return (
    <ScrollView>
      <PageHeader
        title="What worked"
        subtitle="Which kinds of change were followed by a gain: patterns from the daily rank checks, not proof."
        actions={
          <Segmented
            size="default"
            label="Read for"
            value={scope}
            onChange={setScope}
            options={scopeOptions}
          />
        }
      />
      <Tabs label="What worked" tabs={TABS} value={tab} onChange={setTab} />
      {tab === "works" ? (
        <Playbook client={client} />
      ) : (
        // Keyed by client: the page picked for one client isn't kept for the next.
        <Links key={client} client={client} />
      )}
    </ScrollView>
  );
}

/** The state of a reading: the skeleton while it loads, one plain line when it failed (the detail is on hover). */
function Reading({ loading, error }: { loading: boolean; error: string | null }) {
  if (error)
    return (
      <Note tone="bad">
        <span title={error}>Couldn't read the stored checks. Reload to try again.</span>
      </Note>
    );
  return loading ? (
    <TableFrame rows={0} loading>
      {null}
    </TableFrame>
  ) : null;
}

/**
 * One table of a study: a DataTable on a wide screen, phone cards below 1100 px (the same columns). An empty one is an EmptyState.
 * The tables are short and fixed, so there is no group heading and no row to open.
 */
function StudyTable<T>({
  rows,
  columns,
  getId,
  searchText,
  density = "compact",
  placeholder,
  exportName,
  empty,
  title,
  stats,
}: {
  rows: T[];
  columns: ColumnDef<T, unknown>[];
  getId: (r: T) => string;
  searchText: (r: T) => string;
  density?: RowDensity;
  placeholder: string;
  exportName: string;
  empty: { title: string; description: string };
  title: (r: T) => React.ReactNode;
  stats: (r: T) => readonly { label: string; value: React.ReactNode | null }[];
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  if (rows.length === 0) return <EmptyState icon={LineChart} compact title={empty.title} description={empty.description} />;
  if (!wide) return <PhoneCards<T> rows={rows} getId={getId} title={title} stats={stats} />;
  return (
    <TableFrame rows={rows.length} density={density}>
      <DataTable<T> data={rows} columns={columns} getRowId={getId} searchText={searchText} density={density} searchPlaceholder={placeholder} exportName={exportName} />
    </TableFrame>
  );
}

type PlaybookRow = PlaybookOut["rows"][number];

const gainText = (r: PlaybookRow) => (r.tooFew ? NOT_ENOUGH : `${r.gains} of ${r.measured}${r.declines ? ` (${r.declines} fell)` : ""}`);
const clientsText = (n: number) => `${n} client${n === 1 ? "" : "s"}`;
const notReadYet = (r: PlaybookRow) => r.unreadable + (r.noControl ?? 0);
const NOT_READ_HINT = (r: PlaybookRow) => (r.noControl ? `${r.noControl} had a result but nothing untouched to compare with, so it would include whatever else moved: not counted` : undefined);

const PLAYBOOK_COLUMNS: ColumnDef<PlaybookRow, unknown>[] = [
  {
    id: "kind",
    header: "Kind of change",
    size: COL_W.primary,
    accessorFn: (r) => r.label,
    cell: ({ row }) => (
      <div className="min-w-0 leading-tight">
        <div className="truncate font-medium" title={row.original.label}>
          {row.original.label}
        </div>
        <div className="text-[11px] text-muted-foreground">{clientsText(row.original.clients)}</div>
      </div>
    ),
    meta: { label: "Kind of change" } satisfies ColumnMetaRL,
  },
  {
    id: "measured",
    header: "Measured",
    size: COL_W.number,
    accessorFn: (r) => r.measured,
    cell: ({ row }) => <span className="tabular-nums">{row.original.measured}</span>,
    meta: { label: "Measured", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "gain",
    header: "Improved after",
    size: COL_W.text,
    accessorFn: (r) => (r.tooFew ? -1 : r.gains / Math.max(r.measured, 1)),
    cell: ({ row }) => <span className={cn("tabular-nums", row.original.tooFew && "text-muted-foreground")}>{gainText(row.original)}</span>,
    meta: { label: "Improved after", align: "right", exportValue: (r: PlaybookRow) => gainText(r) } satisfies ColumnMetaRL,
  },
  {
    id: "typical",
    header: "Typical gain",
    size: COL_W.status,
    accessorFn: (r) => (r.tooFew ? "" : r.typical ?? ""),
    cell: ({ row }) => <span className={cn(row.original.tooFew && "text-muted-foreground")}>{row.original.tooFew ? NOT_ENOUGH : row.original.typical ?? "—"}</span>,
    meta: { label: "Typical size of the gain", align: "right", exportValue: (r: PlaybookRow) => (r.tooFew ? NOT_ENOUGH : r.typical ?? undefined) } satisfies ColumnMetaRL,
  },
  {
    id: "unread",
    header: "Not read yet",
    size: COL_W.status,
    accessorFn: (r) => notReadYet(r),
    cell: ({ row }) => (
      <span className="tabular-nums text-muted-foreground" title={NOT_READ_HINT(row.original)}>
        {notReadYet(row.original)}
      </span>
    ),
    meta: { label: "Not measurable yet", align: "right" } satisfies ColumnMetaRL,
  },
];

function Playbook({ client }: { client: string }) {
  const { data, error, loading } = useStudy<PlaybookOut>(() => learnPlaybook(client), [client]);
  return (
    <div className="space-y-3">
      <Reading loading={loading} error={error} />
      {data && (
        <>
          <StudyTable<PlaybookRow>
            rows={data.rows}
            columns={PLAYBOOK_COLUMNS}
            getId={(r) => r.label}
            searchText={(r) => r.label}
            density="twoLine"
            placeholder="Search kinds of change"
            exportName="ranklens-what-worked"
            empty={{
              title: "Nothing is measurable yet",
              description: "It needs changes on record (work done, logged changes, page changes the watch saw, links live) on pages with daily rank checks, and 28 days after each.",
            }}
            title={(r) => (
              <div className="min-w-0">
                <div className="font-medium">{r.label}</div>
                <div className="text-[11px] text-muted-foreground">{clientsText(r.clients)}</div>
              </div>
            )}
            stats={(r) => [
              { label: "Measured", value: <span className="tabular-nums">{r.measured}</span> },
              { label: "Improved after", value: <span className={cn("tabular-nums", r.tooFew && "text-muted-foreground")}>{gainText(r)}</span> },
              { label: "Typical gain", value: <span className={cn(r.tooFew && "text-muted-foreground")}>{r.tooFew ? NOT_ENOUGH : r.typical ?? "—"}</span> },
              { label: "Not read yet", value: <span className="tabular-nums text-muted-foreground">{notReadYet(r)}</span> },
            ]}
          />
          <p className="text-xs text-muted-foreground">
            Source: the daily Google rank checks and the changes on record, {data.clients} client{data.clients === 1 ? "" : "s"}, {data.changes} changes with a page or keyword, read {data.today}. Fewer than {MIN_MEASURED} measured is "{NOT_ENOUGH.toLowerCase()}". {data.note}
          </p>
        </>
      )}
    </div>
  );
}

const cellText = (g: GroupRow, h: (typeof HORIZONS)[number]) => (g.cells[h].tooFew ? NOT_ENOUGH : sign(g.cells[h].median));

/** The columns of a "links gained" table; the first column is named by the table (by month, by kind, by anchor). */
function doseColumns(title: string): ColumnDef<GroupRow, unknown>[] {
  return [
    {
      id: "label",
      header: title,
      size: COL_W.text,
      accessorFn: (g) => g.label,
      cell: ({ row }) => (
        <span className="font-medium" title={row.original.label}>
          {row.original.label}
        </span>
      ),
      meta: { label: title } satisfies ColumnMetaRL,
    },
    {
      id: "pages",
      header: "Pages",
      size: COL_W.narrow,
      accessorFn: (g) => g.pages,
      cell: ({ row }) => <span className="tabular-nums">{row.original.pages}</span>,
      meta: { label: "Pages", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "units",
      header: "Months read",
      size: COL_W.number,
      accessorFn: (g) => g.units,
      cell: ({ row }) => <span className="tabular-nums">{row.original.units}</span>,
      meta: { label: "Months read (each page counts once for every month)", align: "right" } satisfies ColumnMetaRL,
    },
    ...HORIZONS.map(
      (h): ColumnDef<GroupRow, unknown> => ({
        id: `h${h}`,
        header: `Position ${h} days later`,
        size: COL_W.text,
        accessorFn: (g) => (g.cells[h].tooFew ? null : g.cells[h].median),
        cell: ({ row }) => {
          const g = row.original;
          if (g.cells[h].tooFew) return <span className="text-muted-foreground">{NOT_ENOUGH}</span>;
          return (
            <div className="min-w-0 leading-tight">
              <div className="tabular-nums">{sign(g.cells[h].median)}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {g.cells[h].pages} pages
                {g.beyondNone[h] !== null && g.key !== "0" ? `, ${sign(g.beyondNone[h])} beyond no links` : ""}
              </div>
            </div>
          );
        },
        meta: { label: `Position ${h} days later`, align: "right", exportValue: (g: GroupRow) => cellText(g, h) } satisfies ColumnMetaRL,
      }),
    ),
  ];
}

function DoseTableView({ title, rows, name }: { title: string; rows: GroupRow[]; name: string }) {
  const columns = React.useMemo(() => doseColumns(title), [title]);
  if (!rows.length) return null;
  return (
    <StudyTable<GroupRow>
      rows={rows}
      columns={columns}
      getId={(g) => g.key}
      searchText={(g) => g.label}
      density="twoLine"
      placeholder="Search the groups"
      exportName={`ranklens-links-${name}`}
      empty={{ title: "Nothing to show", description: "" }}
      title={(g) => <span className="font-medium">{g.label}</span>}
      stats={(g) => [
        { label: "Pages", value: <span className="tabular-nums">{g.pages}</span> },
        { label: "Months read", value: <span className="tabular-nums">{g.units}</span> },
        ...HORIZONS.map((h) => ({
          label: `Position ${h} days later`,
          value: g.cells[h].tooFew ? (
            <span className="text-muted-foreground">{NOT_ENOUGH}</span>
          ) : (
            <>
              <span className="tabular-nums">{sign(g.cells[h].median)}</span>
              <div className="text-[11px] text-muted-foreground">
                {g.cells[h].pages} pages
                {g.beyondNone[h] !== null && g.key !== "0" ? `, ${sign(g.beyondNone[h])} beyond no links` : ""}
              </div>
            </>
          ),
        })),
      ]}
    />
  );
}

type PageMonth = NonNullable<LinksOut["page"]>[number];
const reading = (m: PageMonth, h: (typeof HORIZONS)[number]): [number | null | undefined, number | null | undefined] => (h === 30 ? [m.after30, m.change30] : h === 60 ? [m.after60, m.change60] : [m.after90, m.change90]);

/** A position and, in brackets, how far it moved from before: a drop in the number is a rise on Google, so it is the good colour. */
function Moved({ after, change }: { after: number | null | undefined; change: number | null | undefined }) {
  return (
    <span className="tabular-nums">
      {after ?? "—"}{" "}
      {change != null && <span className={cn("text-[11px]", change < 0 ? "text-good" : change > 0 ? "text-bad" : "text-muted-foreground")}>({sign(change)})</span>}
    </span>
  );
}

const PAGE_COLUMNS: ColumnDef<PageMonth, unknown>[] = [
  {
    id: "month",
    header: "Month",
    size: COL_W.number,
    accessorFn: (m) => m.month,
    cell: ({ row }) => <span className="tabular-nums">{row.original.month}</span>,
    meta: { label: "Month" } satisfies ColumnMetaRL,
  },
  {
    id: "links",
    header: "Links live",
    size: COL_W.number,
    accessorFn: (m) => m.links,
    cell: ({ row }) => <span className="tabular-nums">{row.original.links}</span>,
    meta: { label: "Links live", align: "right" } satisfies ColumnMetaRL,
  },
  {
    id: "before",
    header: "Position before",
    size: COL_W.status,
    accessorFn: (m) => m.before ?? null,
    cell: ({ row }) => <span className="tabular-nums">{row.original.before ?? "—"}</span>,
    meta: { label: "Position before", align: "right", exportValue: (m: PageMonth) => m.before ?? undefined } satisfies ColumnMetaRL,
  },
  ...HORIZONS.map(
    (h): ColumnDef<PageMonth, unknown> => ({
      id: `h${h}`,
      header: `${h} days later`,
      size: COL_W.status,
      accessorFn: (m) => reading(m, h)[0] ?? null,
      cell: ({ row }) => <Moved after={reading(row.original, h)[0]} change={reading(row.original, h)[1]} />,
      meta: { label: `${h} days later`, align: "right", exportValue: (m: PageMonth) => reading(m, h)[0] ?? undefined } satisfies ColumnMetaRL,
    }),
  ),
];

/** The last day of a "yyyy-mm" month. */
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * Visits and leads from Google on the page in each of its months (docs/GA4-PLAN.md F11), for a client with Analytics: one request for the page.
 * Not ready (so no columns) for a client without it. A month before Analytics starts is "—", never a zero.
 */
function useMonthNumbers(client: string, pageUrl: string, months: readonly PageMonth[]) {
  const ga = useGa4(client === "all" ? null : client);
  const sorted = months.map((m) => m.month).sort();
  const start = sorted.length ? `${sorted[0]}-01` : null;
  const end = sorted.length ? monthEnd(sorted[sorted.length - 1]) : null;
  const r = useGa4Read(client === "all" ? null : client, pageUrl && start && end ? `months|${pageUrl}|${start}|${end}` : null, () => ga4.series({ client, start: start!, end: end!, channel: "google" }, { by: "month", page: pageJoinKey(pageUrl) }), ga.connected && !!pageUrl && !!start && !!end);
  const a = connectedOnly(r.data);
  return React.useMemo(() => {
    if (!a) return null;
    const by = new Map<string, { sessions: number; leads: number }>(a.rows.map((x) => [x.period, x]));
    const from = a.range.storedFrom;
    const of = (month: string, pick: (x: { sessions: number; leads: number }) => number) => (from && monthEnd(month) < from ? null : pick(by.get(month) ?? { sessions: 0, leads: 0 }));
    return { visits: (m: string) => of(m, (x) => x.sessions), leads: (m: string) => of(m, (x) => x.leads), range: a.range, approx: a.approx };
  }, [a]);
}

function Links({ client }: { client: string }) {
  const [page, setPage] = React.useState("");
  const { data, error, loading } = useStudy<LinksOut>(() => learnLinks(client, client !== "all" ? page || undefined : undefined), [client, page]);
  const gaMonths = useMonthNumbers(client, page, data?.page ?? []);
  const pageColumns = React.useMemo<ColumnDef<PageMonth, unknown>[]>(() => {
    if (!gaMonths) return PAGE_COLUMNS;
    const col = (id: string, w: { label: string; tip: string }, pick: (m: string) => number | null): ColumnDef<PageMonth, unknown> => ({
      id,
      header: () => <span title={w.tip}>{w.label}</span>,
      size: COL_W.number,
      accessorFn: (m) => pick(m.month),
      cell: ({ getValue }) => (getValue() === null ? <span className="text-muted-foreground" title="Before Analytics starts">—</span> : <span className="tabular-nums">{fmtCount(getValue() as number)}</span>),
      meta: { label: w.label, align: "right", exportValue: (m: PageMonth) => pick(m.month) ?? undefined } satisfies ColumnMetaRL,
    });
    return [...PAGE_COLUMNS, col("ga4Visits", GA4_WORDS.visits, gaMonths.visits), col("ga4Leads", GA4_WORDS.leads, gaMonths.leads)];
  }, [gaMonths]);
  const pages = useLiveQuery(async () => (client === "all" ? [] : [...new Set((await db.trackedKeyword.where("projectId").equals(client).toArray()).filter((k) => k.status !== "retired" && k.pageUrl).map((k) => k.pageUrl as string))]), [client]) ?? [];
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Reading loading={loading} error={error} />
        {data && (
          <>
            <p className="text-sm text-muted-foreground">
              Pages grouped by the links that went live in a month, and how their keywords' position changed 30, 60 and 90 days later (a minus means the page moved up). {data.table.pages} pages, {data.table.units} months read, {data.table.clients} client{data.table.clients === 1 ? "" : "s"}.
            </p>
            <DoseTableView title="Links gained in the month" rows={data.table.groups} name="by-month" />
            <DoseTableView title="By kind of link" rows={data.table.byKind} name="by-kind" />
            <DoseTableView title="By anchor type" rows={data.table.byAnchor} name="by-anchor" />
            <p className="text-xs text-muted-foreground">
              Source: the Link Plan (links seen live, with the day) and the daily Google rank checks. Median change in position. Under {MIN_PAGES} pages in a group is "{NOT_ENOUGH.toLowerCase()}". {data.table.note}
            </p>
          </>
        )}
      </div>
      {client !== "all" && (
        <Section
          title="One page, month by month"
          actions={
            <Select value={page} onChange={(e) => setPage(e.target.value)} className="max-w-[18rem]" aria-label="A page">
              <option value="">Pick a page</option>
              {pages.map((p) => (
                <option key={p} value={p}>
                  {p.replace(/^https?:\/\/(www\.)?/, "")}
                </option>
              ))}
            </Select>
          }
        >
          {page && data?.page && (
            <StudyTable<PageMonth>
              rows={data.page}
              columns={pageColumns}
              getId={(m) => m.month}
              searchText={(m) => m.month}
              placeholder="Search the months"
              exportName="ranklens-page-by-month"
              empty={{ title: "No months to show", description: "This page has too few daily rank readings." }}
              title={(m) => <span className="font-medium tabular-nums">{m.month}</span>}
              stats={(m) => [
                { label: "Links live", value: <span className="tabular-nums">{m.links}</span> },
                { label: "Position before", value: <span className="tabular-nums">{m.before ?? "—"}</span> },
                ...HORIZONS.map((h) => ({ label: `${h} days later`, value: <Moved after={reading(m, h)[0]} change={reading(m, h)[1]} /> })),
                ...(gaMonths
                  ? [
                      { label: GA4_WORDS.visits.label, value: <span className="tabular-nums" title={GA4_WORDS.visits.tip}>{gaMonths.visits(m.month) === null ? "—" : fmtCount(gaMonths.visits(m.month) as number)}</span> },
                      { label: GA4_WORDS.leads.label, value: <span className="tabular-nums" title={GA4_WORDS.leads.tip}>{gaMonths.leads(m.month) === null ? "—" : fmtCount(gaMonths.leads(m.month) as number)}</span> },
                    ]
                  : []),
              ]}
            />
          )}
          {page && data?.page && gaMonths && <Ga4Fine range={gaMonths.range} approx={gaMonths.approx} />}
        </Section>
      )}
    </div>
  );
}
