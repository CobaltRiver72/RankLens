// The Analytics columns of the Pages table and the same numbers on its phone cards (docs/GA4-PLAN.md F6): Visits and Leads shown, Stayed and
// Lead rate behind Columns. One request for the whole screen: every page's numbers for the period, joined to Search Console's pages by the
// shared page key. A client without Analytics gets nothing from here (absent, not empty).

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { ReactNode } from "react";
import { ga4, type Ga4ApproxDay, type Ga4PageRow, type Ga4Range } from "@/lib/ga4/client";
import { pageJoinKey } from "@/lib/ga4/pageKey";
import { SAME_PAGE_TIP, pageNumberOwners, sameAsOf, samePageText, type OwnerRow } from "@/lib/ga4/pageOwner";
import type { ColumnMetaRL } from "@/components/DataTable";
import { COL_W } from "@/lib/ui/sizes";
import { GA4_WORDS, approxTip, fmtCount, fmtRate } from "./bits";
import { connectedOnly, useGa4Read } from "./useGa4Read";
import type { Period } from "./api";

export interface PageNumbers {
  /** Analytics is connected and the answer for this client and period has arrived. */
  ready: boolean;
  byKey: ReadonlyMap<string, Ga4PageRow>;
  range: Ga4Range | null;
  approx: readonly Ga4ApproxDay[];
  error: string | null;
  /** Join key → the row URL that carries the numbers when several rows share one page (pageOwner.ts). Absent: every row counts. */
  owners?: ReadonlyMap<string, string>;
}

/** The same numbers with each shared page's numbers on one row only: the rows are the screen's pages as listed. */
export function withPageOwners(n: PageNumbers, rows: Iterable<OwnerRow>): PageNumbers {
  return n.ready ? { ...n, owners: pageNumberOwners(rows) } : n;
}

const NONE: PageNumbers = { ready: false, byKey: new Map(), range: null, approx: [], error: null };

/** Every page's visits and leads from Google for the period, in one request. Not ready for a client without Analytics. */
export function usePageNumbers(projectId: string | null, period: Period | null): PageNumbers {
  const r = useGa4Read(projectId, period ? `pages|${period.start}|${period.end}` : null, () => ga4.pages({ client: projectId as string, start: period!.start, end: period!.end, channel: "google" }, { order: "sessions", limit: 5000 }), !!projectId && !!period);
  const ok = connectedOnly(r.data);
  return React.useMemo(() => {
    if (!ok) return r.error ? { ...NONE, error: r.error } : NONE;
    return { ready: true, byKey: new Map(ok.rows.map((x) => [x.page, x])), range: ok.range, approx: ok.approx, error: null };
  }, [ok, r.error]);
}

const cell = (n: number | undefined, f: (n: number) => string) => (n == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{f(n)}</span>);

/**
 * The numbers of one page (its URL as Search Console writes it). A page Analytics never saw has zeros: it had no visits from Google.
 * `sameAs` is the row that carries them when this URL is the same page as another row (`/?utm_source=GBP` and `/`): then the numbers are
 * zeros here and the row says so instead of repeating them.
 */
export function pageNumbersOf(n: PageNumbers, url: string): Pick<Ga4PageRow, "sessions" | "stayed" | "leads" | "leadRate"> & { sameAs: string | null } {
  const sameAs = sameAsOf(n.owners, url);
  const r = sameAs ? undefined : n.byKey.get(pageJoinKey(url));
  return { sessions: r?.sessions ?? 0, stayed: r?.stayed ?? 0, leads: r?.leads ?? 0, leadRate: r?.leadRate ?? 0, sameAs };
}

const sameCell = (owner: string, first: boolean) => (
  <span className="block truncate text-xs text-muted-foreground" title={`${samePageText(owner)}. ${SAME_PAGE_TIP}`}>
    {first ? samePageText(owner) : "—"}
  </span>
);

/** The four columns, for a table whose rows carry a page URL. Add them before the row's action column. */
export function ga4PageColumns<T>(urlOf: (row: T) => string, n: PageNumbers): ColumnDef<T, unknown>[] {
  const head = (w: { label: string; tip: string }) => () => <span title={n.approx.length ? `${w.tip} ${approxTip(n.approx)}` : w.tip}>{w.label}</span>;
  const col = (id: string, w: { label: string; tip: string }, pick: (x: ReturnType<typeof pageNumbersOf>) => number, f: (n: number) => string, hidden: boolean, first = false): ColumnDef<T, unknown> => ({
    id,
    // A row that is the same page as another has no number of its own: undefined sorts last either way and is left blank in the export.
    accessorFn: (row: T) => {
      const x = pageNumbersOf(n, urlOf(row));
      return x.sameAs ? undefined : pick(x);
    },
    header: head(w),
    size: COL_W.number,
    meta: {
      label: w.label,
      align: "right",
      defaultHidden: hidden,
      exportValue: ((r: T) => {
        const x = pageNumbersOf(n, urlOf(r));
        return x.sameAs ? "" : +pick(x).toFixed(4);
      }) as never,
    } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => {
      const owner = pageNumbersOf(n, urlOf(row.original)).sameAs;
      return owner ? sameCell(owner, first) : cell(getValue() as number, f);
    },
  });
  return [
    col("ga4Visits", GA4_WORDS.visits, (x) => x.sessions, fmtCount, false, true),
    col("ga4Stayed", GA4_WORDS.stayed, (x) => x.stayed, (v) => fmtRate(v), true),
    col("ga4Leads", GA4_WORDS.leads, (x) => x.leads, fmtCount, false),
    col("ga4LeadRate", GA4_WORDS.leadRate, (x) => x.leadRate, fmtRate, true),
  ];
}

/** The same numbers as labelled stats on a phone card. */
export function ga4PageStats(n: PageNumbers, url: string): { label: string; value: ReactNode }[] {
  const x = pageNumbersOf(n, url);
  if (x.sameAs) return [{ label: "Analytics", value: <span className="text-muted-foreground" title={SAME_PAGE_TIP}>{samePageText(x.sameAs)}</span> }];
  return [
    { label: GA4_WORDS.visits.label, value: <span className="tabular-nums" title={GA4_WORDS.visits.tip}>{fmtCount(x.sessions)}</span> },
    { label: GA4_WORDS.leads.label, value: <span className="tabular-nums" title={GA4_WORDS.leads.tip}>{fmtCount(x.leads)}</span> },
    { label: GA4_WORDS.stayed.label, value: <span className="tabular-nums" title={GA4_WORDS.stayed.tip}>{fmtRate(x.stayed)}</span> },
    { label: GA4_WORDS.leadRate.label, value: <span className="tabular-nums" title={GA4_WORDS.leadRate.tip}>{fmtRate(x.leadRate)}</span> },
  ];
}

/** The columns with Analytics inserted before the last (action) column. Reuses the base array when there is nothing to add (same identity). */
export function withGa4Columns<T>(base: ColumnDef<T, unknown>[], urlOf: (row: T) => string, n: PageNumbers): ColumnDef<T, unknown>[] {
  if (!n.ready) return base;
  const at = base.length - 1;
  return [...base.slice(0, at), ...ga4PageColumns(urlOf, n), base[at]];
}
