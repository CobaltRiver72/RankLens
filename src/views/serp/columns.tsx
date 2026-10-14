// ---------------------------------------------------------------------------
// SERP Explorer — table column definitions for "Show every check" (one row per stored check). Mirrors marketplace/columns.tsx's
// conventions (module-level defs, ColumnMetaRL, sortUndefined:"last"). Place, device and where are said once above the table when the
// checks share them (docs/DESIGN-SYSTEM.md §3.4), so those columns are off by default and a row names its place only when it differs.
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import type { SerpCheck, SerpLocationScope } from "@/lib/db";
import { localPackLabel, organicLabel, type DomainMatch } from "@/lib/serp/serpCheck";
import type { ColumnMetaRL } from "@/components/DataTable";
import { Chip } from "@/components/ui/chip";
import { checkCost } from "@/lib/serp/balance";
import { COL_W } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { deviceWord, fmtTime, isCommon, type CommonSearch } from "@/views/serp/shared";

/** A SerpCheck row with the project-domain match pre-computed (see SerpTracker.tsx) — kept out of the stored row itself since it's derived, not raw data. */
export type SerpCheckRow = SerpCheck & { domainMatch: DomainMatch };

const SCOPE_LABEL: Record<SerpLocationScope, string> = { local: "At a place", state: "Across a state", national: "Across the country" };

/** The place and device of a check, for the line under its keyword and for the list that says it once. */
export const searchOf = (r: Pick<SerpCheck, "locationName" | "device">): { place: string; device: string } => ({ place: r.locationName, device: r.device });

/**
 * A check that failed — a bad location name, a timeout, an empty DataForSEO balance — has no answer about ranking at all. It is said
 * once, in the Status column; here it is a dash, so a failed, paid check never reads as a real negative result.
 */
const FAILED = <span className="text-muted-foreground">—</span>;

/** The Google result of one check: "#3", "Snippet", or "Not in top 20" in words. A failed check is a dash (its Status says so). */
export function GoogleResult({ row }: { row: SerpCheckRow }) {
  if (row.error) return FAILED;
  const { organicPosition: pos, featuredSnippet } = row.domainMatch;
  if (featuredSnippet) {
    return (
      <span className="font-medium tabular-nums text-good" title="This site holds the featured snippet">
        Snippet{pos != null ? ` · #${pos}` : ""}
      </span>
    );
  }
  return pos != null ? (
    <span className="font-medium tabular-nums text-good">#{pos}</span>
  ) : (
    <span className="text-warning" title="The check ran and this site was not among the Google results it returned">
      {organicLabel(row.items, undefined)}
    </span>
  );
}

/** The 3-pack of one check: "#2 in pack", "Not in pack", or "No pack shown". A failed check is a dash. */
export function PackResult({ row }: { row: SerpCheckRow }) {
  if (row.error) return FAILED;
  const mine = row.domainMatch.localPackPosition;
  const present = row.itemTypes.includes("local_pack");
  if (mine != null) return <span className="font-medium tabular-nums text-good">#{mine} in pack</span>;
  if (present) {
    return (
      <span className="text-warning" title="Google showed a 3-pack; this client was not in it">
        {localPackLabel(row.items, undefined)}
      </span>
    );
  }
  return (
    <span className="text-muted-foreground" title="Google showed no 3-pack for this search">
      No pack shown
    </span>
  );
}

/** What one check cost: DataForSEO's own price, or the list price for its depth marked "~". */
export function CheckCostText({ row }: { row: SerpCheckRow }) {
  const c = checkCost(row);
  return (
    <span className="tabular-nums text-muted-foreground" title={c.exact ? "What DataForSEO charged for this check" : "Estimate: the list price for this depth (DataForSEO's own price is kept for checks from 13 Oct 2026)"}>
      {c.exact ? "" : "~"}
      {fmtMoney(c.usd)}
    </span>
  );
}

/** Failed in words, once; "OK" when it worked. */
export function CheckStatus({ row }: { row: SerpCheckRow }) {
  return row.error ? (
    <Chip variant="bad" title={row.error}>
      Failed
    </Chip>
  ) : (
    <span className="text-muted-foreground">OK</span>
  );
}

/** The columns, with `common` the place and device said above the table (a row names them only when it differs; null names them on every row). */
export function serpCheckColumnsFor(common: CommonSearch | null): ColumnDef<SerpCheckRow, unknown>[] {
  return [
    {
      id: "keyword",
      accessorFn: (r) => r.keyword,
      header: "Keyword",
      size: COL_W.primary,
      meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
      cell: ({ row }) => {
        const r = row.original;
        const where = `${r.locationName} · ${deviceWord(r.device)}`;
        return (
          <div className="min-w-0">
            <div className="truncate font-medium" title={r.keyword}>
              {r.keyword}
            </div>
            {!isCommon(common, searchOf(r)) && (
              <div className="truncate text-[11px] text-muted-foreground" title={where}>
                {where}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: "scope",
      accessorFn: (r) => r.locationScope,
      header: "Where",
      size: COL_W.status,
      meta: { label: "Where (a place, or a whole state)", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <span className="text-muted-foreground">{SCOPE_LABEL[row.original.locationScope]}</span>,
    },
    {
      id: "location",
      accessorFn: (r) => r.locationName,
      header: "Location",
      size: COL_W.text,
      meta: { label: "Location", filterType: "text", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground" title={row.original.locationName}>
          {row.original.locationName}
        </span>
      ),
    },
    {
      id: "device",
      accessorFn: (r) => r.device,
      header: "Device",
      size: COL_W.number,
      meta: { label: "Device", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <span className="capitalize text-muted-foreground">{row.original.device}</span>,
    },
    {
      id: "organic",
      // undefined, never null, for "no position": sortUndefined only recognises
      // undefined, and a null sorted as 0 — above #1. A featured snippet sorts as
      // position zero, which is what it is.
      accessorFn: (r) => (r.error ? undefined : r.domainMatch.featuredSnippet ? 0 : r.domainMatch.organicPosition),
      header: "Google #",
      size: COL_W.status,
      sortUndefined: "last",
      meta: { label: "Google position", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => <GoogleResult row={row.original} />,
    },
    {
      id: "localPack",
      // Sorts: your position first, then "shown but not you" (99), then "not
      // shown" and failed checks (undefined, always last).
      accessorFn: (r) => (r.error ? undefined : r.domainMatch.localPackPosition ?? (r.itemTypes.includes("local_pack") ? 99 : undefined)),
      header: "3-pack",
      size: COL_W.status,
      sortUndefined: "last",
      meta: {
        label: "3-pack",
        align: "right",
        // The 99 above is a sort key for "shown, not you", not a position: the CSV says what it means.
        exportValue: (r: SerpCheckRow) => (r.error ? "check failed" : r.domainMatch.localPackPosition ?? (r.itemTypes.includes("local_pack") ? "not in pack" : "no pack shown")),
      } satisfies ColumnMetaRL,
      cell: ({ row }) => <PackResult row={row.original} />,
    },
    {
      id: "checkedAt",
      accessorFn: (r) => r.checkedAt,
      header: "Checked",
      size: COL_W.number,
      meta: { label: "Checked" } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <div className="min-w-0">
          <div className="truncate">{fmtDate(row.original.checkedAt)}</div>
          <div className="truncate text-[11px] text-muted-foreground">{fmtTime(row.original.checkedAt)}</div>
        </div>
      ),
    },
    {
      id: "cost",
      accessorFn: (r) => checkCost(r).usd,
      header: "Cost",
      size: COL_W.number,
      meta: { label: "Cost", align: "right", filterType: "number" } satisfies ColumnMetaRL,
      // DataForSEO's own price when it said one; otherwise the list price for the check's depth, marked "~".
      cell: ({ row }) => <CheckCostText row={row.original} />,
    },
    {
      id: "status",
      accessorFn: (r) => (r.error ? "error" : "ok"),
      header: "Status",
      size: COL_W.number,
      // Visible by default: hidden, a failed check was indistinguishable from a
      // real "not ranking" result unless you knew to go looking for it.
      meta: { label: "Status" } satisfies ColumnMetaRL,
      cell: ({ row }) => <CheckStatus row={row.original} />,
    },
  ];
}

/** The columns with the place and device on every row (a list that has no shared place to say). */
export const serpCheckColumns: ColumnDef<SerpCheckRow, unknown>[] = serpCheckColumnsFor(null);
