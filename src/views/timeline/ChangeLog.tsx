// ---------------------------------------------------------------------------
// The Log tab of the Timeline (docs/RANKLENS-BLUEPRINT.md, Timeline): one client's every change and action, newest first, each with the
// date and time in the owner's time zone, who did it, what it was and what changed (before → after), the cost if it was paid, and the result so
// far, with a link that opens the Chart at that moment. Read from GET /api/learn/changelog (server/changeLog.mjs), which merges the vault's activity
// log (Claude's changes and the owner's own edits in the app), the records, the spend ledger, the market store's checks, scans and imports, the
// page watch and the Business Profile reads. It replaces the old Claude-only activity screen. Free; nothing here changes anything.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { History, Loader2, RefreshCw } from "lucide-react";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useOpenRecord, VIEW_FOR_TABLE } from "@/lib/recordNav";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtDateTime, fmtMoney, fmtWhenLines, zoneAbbr } from "@/lib/ui/format";
import { useOwnerZone } from "@/lib/ui/useOwnerZone";
import { fetchChangeLog, type ChangeLogOut } from "@/lib/changelog/client";
import { entryText } from "@/lib/changelog/filters";
import { KIND_LABEL, LOG_KINDS, WHO_LABEL, WHO_LIST, type ChangeEntry, type ChartLink, type LogKind, type Who } from "@/lib/changelog/types";
import { measuresFor } from "@/lib/changelog/result";
import { ChangeLeads } from "@/views/ga4/ChangeLeads";
import { WhatChangedAfterSheet, type Choice } from "@/views/timeline/WhatChangedAfter";
import { cn } from "@/lib/utils";

const PAGE = 100;

/** "Thu 15 Oct, 2:29 PM PDT", or just the date for an entry that only knows its day. */
function whenOf(e: ChangeEntry): string {
  return e.dayOnly ? fmtDate(new Date(e.at).toISOString().slice(0, 10)) : fmtDateTime(e.at);
}
/** The same, in two lines for a table cell: the date, then the time with its zone. */
function whenLines(e: ChangeEntry): [string, string | null] {
  return e.dayOnly ? [fmtDate(new Date(e.at).toISOString().slice(0, 10)), null] : fmtWhenLines(e.at);
}

/** What changed, in a line: the first before → after (and how many more), the items of a group, or the detail. */
function summaryOf(e: ChangeEntry): string {
  const c = e.changes?.[0];
  if (c) return `${c.label}: ${c.from} → ${c.to}${e.changes!.length > 1 ? ` (+${e.changes!.length - 1} more)` : ""}`;
  if (e.items?.length) return `${e.items.join(", ")}${e.count && e.count > e.items.length ? ` and ${e.count - e.items.length} more` : ""}`;
  return e.detail ?? "";
}

const whoChip = (w: Who) => <Chip variant={w === "claude" ? "claude" : w === "linkmap" ? "info" : w === "seen" ? "tag" : "neutral"}>{WHO_LABEL[w]}</Chip>;

const TONE_CLASS: Record<string, string> = { up: "text-good", down: "text-bad" };

/** The entries as the table and the cards print them, with the words worked out once. */
interface Row {
  e: ChangeEntry;
  when: string;
  summary: string;
  searchable: string;
}

export function ChangeLog({ projectId, onOpenChart }: { projectId: string; onOpenChart: (c: ChartLink) => void }) {
  const zone = useOwnerZone(); // a change of zone re-draws every time
  const wide = useMediaQuery(TABLE_MEDIA);
  const openRecord = useOpenRecord();
  const [kind, setKind] = React.useState<LogKind | "all">("all");
  const [who, setWho] = React.useState<Who | "all">("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [q, setQ] = React.useState("");
  const [nonce, setNonce] = React.useState(0);
  const [data, setData] = React.useState<ChangeLogOut | null>(null);
  const [rows, setRows] = React.useState<ChangeEntry[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  // The list stays on screen while a filter is applied (the toolbar must not be torn down under a typing hand); only the very first read shows the skeleton.
  const [busy, setBusy] = React.useState(true);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [detail, setDetail] = React.useState<Row | null>(null);
  const [after, setAfter] = React.useState<Choice[] | null>(null);

  // The search goes to the server (it reads every entry, not only the ones shown) after a short pause.
  React.useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 350);
    return () => window.clearTimeout(t);
  }, [search]);

  // The first page, again whenever the client, a filter or Refresh changes.
  React.useEffect(() => {
    const ctl = new AbortController();
    setBusy(true);
    setError(null);
    fetchChangeLog(projectId, { kind, who, from: from || undefined, to: to || undefined, q: q || undefined, limit: PAGE }, ctl.signal).then(
      (d) => {
        setData(d);
        setRows(d.entries);
        setBusy(false);
      },
      (e) => {
        if (ctl.signal.aborted) return;
        setError(e instanceof Error ? e.message : "The change Log could not be read. Try again in a minute.");
        setBusy(false);
      },
    );
    return () => ctl.abort();
  }, [projectId, kind, who, from, to, q, nonce]);

  const more = async () => {
    if (!data?.next || loadingMore) return;
    setLoadingMore(true);
    try {
      const d = await fetchChangeLog(projectId, { kind, who, from: from || undefined, to: to || undefined, q: q || undefined, limit: PAGE, cursor: data.next });
      setData({ ...data, next: d.next, total: d.total });
      setRows((r) => [...r, ...d.entries]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "More could not be read. Try again in a minute.");
    } finally {
      setLoadingMore(false);
    }
  };

  const list = React.useMemo<Row[]>(
    () =>
      rows.map((e) => {
        const summary = summaryOf(e);
        // The table's own search reads the same words the server's did, so a row the server returned is never hidden again here.
        return { e, when: whenOf(e), summary, searchable: `${entryText(e)} ${WHO_LABEL[e.who]} ${KIND_LABEL[e.kind]}` };
      }),
    // The zone is read inside whenOf: a new zone is a new string for the same entry.
    [rows, zone],
  );

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        id: "when",
        header: "When",
        size: COL_W.status,
        accessorFn: (r) => r.e.at,
        meta: { label: "When" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const [d, t] = whenLines(row.original.e);
          return (
            <div className="min-w-0 tabular-nums" title={row.original.when}>
              <div className="truncate font-medium">{d}</div>
              <div className="truncate text-[11px] text-muted-foreground">{t ?? "date only"}</div>
            </div>
          );
        },
      },
      {
        id: "what",
        header: "What",
        size: COL_W.primary,
        accessorFn: (r) => r.e.title,
        meta: { label: "What" } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="min-w-0" title={`${r.e.title}${r.summary ? `\n${r.summary}` : ""}`}>
              <div className="truncate font-medium">{r.e.title}</div>
              {r.summary && <div className="truncate text-[11px] text-muted-foreground">{r.summary}</div>}
            </div>
          );
        },
      },
      {
        id: "who",
        header: "Who",
        size: COL_W.status,
        accessorFn: (r) => r.e.who,
        meta: { label: "Who" } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <div className="min-w-0 space-y-0.5">
            {whoChip(row.original.e.who)}
            <div className="truncate text-[11px] text-muted-foreground">{KIND_LABEL[row.original.e.kind]}</div>
          </div>
        ),
      },
      {
        id: "cost",
        header: "Cost",
        size: COL_W.number,
        accessorFn: (r) => r.e.cost?.usd ?? 0,
        meta: { label: "Cost", align: "right" } satisfies ColumnMetaRL,
        cell: ({ row }) => (row.original.e.cost ? <span className="tabular-nums">{fmtMoney(row.original.e.cost.usd)}</span> : <span className="text-muted-foreground">—</span>),
      },
      {
        id: "result",
        header: "Result so far",
        size: COL_W.text,
        enableSorting: false,
        meta: { label: "Result so far", exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => {
          const res = row.original.e.result ?? [];
          if (!res.length) return <span className="text-muted-foreground">—</span>;
          return (
            <div className="min-w-0" title={res.map((x) => x.text).join("\n")}>
              <div className={cn("truncate", TONE_CLASS[res[0].tone] ?? "text-muted-foreground")}>{res[0].text}</div>
              {res[1] && <div className={cn("truncate text-[11px]", TONE_CLASS[res[1].tone] ?? "text-muted-foreground")}>{res[1].text}</div>}
            </div>
          );
        },
      },
      {
        id: "chart",
        header: "",
        // The button and the cell's padding are wider than `narrow` (72): it showed "Chart…".
        size: COL_W.number,
        enableSorting: false,
        meta: { exportSkip: true } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <Button
            size="xs"
            variant="outline"
            title="Open the Chart at this moment"
            onClick={(ev) => {
              ev.stopPropagation();
              onOpenChart(row.original.e.chart!);
            }}
          >
            Chart
          </Button>
        ),
      },
    ],
    [onOpenChart],
  );

  const kindFilter = (
    <Select aria-label="Kind" value={kind} onChange={(ev) => setKind(ev.target.value as LogKind | "all")}>
      <option value="all">All kinds{data ? ` (${LOG_KINDS.reduce((n, k) => n + (data.counts.kind[k] ?? 0), 0)})` : ""}</option>
      {LOG_KINDS.map((k) => (
        <option key={k} value={k}>
          {KIND_LABEL[k]}
          {data ? ` (${data.counts.kind[k] ?? 0})` : ""}
        </option>
      ))}
    </Select>
  );
  const whoFilter = (
    <Select aria-label="Who" value={who} onChange={(ev) => setWho(ev.target.value as Who | "all")}>
      <option value="all">Anyone</option>
      {WHO_LIST.map((w) => (
        <option key={w} value={w}>
          {WHO_LABEL[w]}
          {data ? ` (${data.counts.who[w] ?? 0})` : ""}
        </option>
      ))}
    </Select>
  );
  const dateFilter = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">From</span>
      <Input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(ev) => setFrom(ev.target.value)} className="w-40" />
      <span className="text-xs text-muted-foreground">to</span>
      <Input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(ev) => setTo(ev.target.value)} className="w-40" />
    </div>
  );
  const refresh = (
    <Button variant="ghost" size="icon" aria-label="Refresh the Log" title="Refresh the Log" onClick={() => setNonce((n) => n + 1)} disabled={busy}>
      {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
    </Button>
  );
  const filters = (
    <>
      {kindFilter}
      {whoFilter}
      {dateFilter}
      {refresh}
    </>
  );

  const loading = !data && !error && busy;
  const filtered = kind !== "all" || who !== "all" || !!from || !!to || !!q;
  const empty = {
    icon: History,
    title: filtered ? "Nothing matches these filters" : "Nothing logged yet",
    description: filtered ? "Widen the dates or pick another kind or person." : "Changes, checks, imports and spend for this client appear here as they happen, newest first.",
  };

  return (
    <section aria-label="Change Log" className="space-y-3">
      {error && <Note tone="bad">{error}</Note>}
      {wide ? (
        <TableFrame rows={list.length} density="twoLine" loading={loading} empty={filtered && list.length === 0 ? undefined : empty}>
          <DataTable
            data={list}
            columns={columns}
            density="twoLine"
            getRowId={(r) => r.e.id}
            searchText={(r) => r.searchable}
            searchPlaceholder="Search the Log…"
            search={search}
            onSearchChange={setSearch}
            toolbarLeft={filters}
            exportName="change-log"
            onRowClick={setDetail}
          />
        </TableFrame>
      ) : (
        <div className="space-y-3">
          <Toolbar left={filters} right={<SearchInput value={search} onChange={setSearch} placeholder="Search the Log…" />} />
          {loading ? (
            <TableFrame rows={0} loading>
              {null}
            </TableFrame>
          ) : (
            <PhoneCards
              rows={list}
              getId={(r) => r.e.id}
              title={(r) => (
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {whoChip(r.e.who)}
                    <span className="text-xs text-muted-foreground">{KIND_LABEL[r.e.kind]}</span>
                  </div>
                  <div className="mt-1 text-sm font-medium [overflow-wrap:anywhere]">{r.e.title}</div>
                </div>
              )}
              stats={(r) => [
                { label: "When", value: <span className="tabular-nums">{r.when}</span> },
                { label: "Cost", value: r.e.cost ? <span className="tabular-nums">{fmtMoney(r.e.cost.usd)}</span> : null },
                { label: "What changed", value: r.summary ? <span className="line-clamp-2 [overflow-wrap:anywhere]">{r.summary}</span> : null },
                { label: "Result so far", value: r.e.result?.[0] ? <span className={cn("line-clamp-2", TONE_CLASS[r.e.result[0].tone])}>{r.e.result[0].text}</span> : null },
              ]}
              onOpen={setDetail}
              openLabel="See the details"
              empty={empty.title}
            />
          )}
        </div>
      )}
      {data?.next && (
        <div className="flex items-center gap-3">
          <Button variant="outline" onClick={() => void more()} disabled={loadingMore}>
            {loadingMore && <Loader2 className="animate-spin" />} Show more
          </Button>
          <span className="text-xs text-muted-foreground">
            {list.length} of {data.total} shown
          </span>
        </div>
      )}
      {list.length > 0 && <p className="text-xs text-muted-foreground">Click a row for the details. Times are in your time zone ({zoneAbbr()}); a result is what the numbers did since, not proof the change caused it.</p>}
      <DetailSheet
        projectId={projectId}
        row={detail}
        onClose={() => setDetail(null)}
        onChart={(c) => {
          setDetail(null);
          onOpenChart(c);
        }}
        onOpenRecord={(e) => e.ref && openRecord({ table: e.ref.table, key: e.ref.key, projectId })}
        onWhatChanged={(e) => {
          setDetail(null);
          setAfter([{ event: e.id, label: e.title, day: e.chart?.day ?? new Date(e.at).toISOString().slice(0, 10), scope: e.resultScope ?? e.subject ?? { kind: "site" } }]);
        }}
      />
      <WhatChangedAfterSheet projectId={projectId} open={!!after} onOpenChange={(o) => !o && setAfter(null)} choices={after ?? []} />
    </section>
  );
}

/** Everything one entry says, in a drawer (a row never expands in place). */
function DetailSheet({ projectId, row, onClose, onChart, onOpenRecord, onWhatChanged }: { projectId: string; row: Row | null; onClose: () => void; onChart: (c: ChartLink) => void; onOpenRecord: (e: ChangeEntry) => void; onWhatChanged: (e: ChangeEntry) => void }) {
  const e = row?.e;
  const canOpen = !!e?.ref && !!VIEW_FOR_TABLE[e.ref.table];
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {row && e && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="space-y-1 border-b p-4 pr-12">
              <DialogPrimitive.Title className="break-words text-base font-semibold">{e.title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {whoChip(e.who)}
                <span>{KIND_LABEL[e.kind]}</span>
                <span className="tabular-nums">{row.when}</span>
              </DialogPrimitive.Description>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-sm scrollbar-thin">
              {e.whoDetail && <p className="text-muted-foreground">{e.whoDetail}</p>}
              {e.detail && <p className="[overflow-wrap:anywhere]">{e.detail}</p>}
              {e.items && e.items.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold">{e.count ? `${e.count} in all` : "Includes"}</h3>
                  <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{e.items.join(", ")}</p>
                </div>
              )}
              {e.changes && e.changes.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold">What changed</h3>
                  <dl className="mt-2 grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-3 gap-y-2">
                    {e.changes.map((c) => (
                      <React.Fragment key={c.field}>
                        <dt className="font-medium text-muted-foreground">{c.label}</dt>
                        <dd className="min-w-0 break-words">
                          <span className="text-bad line-through">{c.from}</span>
                          <span className="px-1.5 text-muted-foreground">→</span>
                          <span className="text-good">{c.to}</span>
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                </div>
              )}
              {e.cost && (
                <div>
                  <h3 className="text-sm font-semibold">Cost</h3>
                  <p className="mt-1 tabular-nums">
                    {fmtMoney(e.cost.usd)}
                    {e.cost.balanceBefore != null && e.cost.balanceAfter != null && <span className="text-muted-foreground"> · DataForSEO balance {fmtMoney(e.cost.balanceBefore, { cents: true })} → {fmtMoney(e.cost.balanceAfter, { cents: true })}</span>}
                  </p>
                </div>
              )}
              <div>
                <h3 className="text-sm font-semibold">Result so far</h3>
                {e.result && e.result.length > 0 ? (
                  <ul className="mt-1 space-y-1">
                    {e.result.map((r) => (
                      <li key={r.measure} className={cn(TONE_CLASS[r.tone] ?? "text-muted-foreground")}>
                        {r.text}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-muted-foreground">Nothing to measure on this one: it is a reading, a payment, an import or a setting.</p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">The 28 days before against the days since, as far as the 28, 56 or 90-day window has got: the same reading as "What changed after", which gives it keyword by keyword and against keywords nobody touched.</p>
              </div>
              {/* Visits and leads from Google, for a change on a page or the whole client (not a keyword), when the client has Analytics. */}
              {measuresFor(e).length > 0 && e.subject?.kind !== "keyword" && !e.resultScope && (
                <ChangeLeads projectId={projectId} day={e.chart?.day ?? new Date(e.at).toISOString().slice(0, 10)} pageUrl={e.subject?.kind === "page" ? e.subject.value : undefined} />
              )}
            </div>
            <div className="flex flex-wrap gap-2 border-t p-3">
              {measuresFor(e).length > 0 && (
                <Button variant="outline" className="min-w-0 flex-1" onClick={() => onWhatChanged(e)} title="Each keyword's position, clicks and impressions before and after">
                  What changed after →
                </Button>
              )}
              {e.chart && (
                <Button variant="outline" className="min-w-0 flex-1" onClick={() => onChart(e.chart!)}>
                  See on the Chart →
                </Button>
              )}
              {canOpen && (
                <Button variant="outline" className="min-w-0 flex-1" onClick={() => onOpenRecord(e)}>
                  Open the record →
                </Button>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
