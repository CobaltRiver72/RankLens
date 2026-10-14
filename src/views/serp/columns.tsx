// ---------------------------------------------------------------------------
// SERP Explorer — table column definitions. Mirrors marketplace/columns.tsx's
// conventions (module-level defs, ColumnMetaRL, sortUndefined:"last").
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import type { SerpCheck, SerpLocationScope } from "@/lib/db";
import { localPackLabel, organicLabel, type DomainMatch } from "@/lib/serp/serpCheck";
import type { ColumnMetaRL } from "@/components/DataTable";
import { Badge } from "@/components/ui/badge";
import { checkCost, fmtUsd } from "@/lib/serp/balance";

/** A SerpCheck row with the project-domain match pre-computed (see SerpTracker.tsx) — kept out of the stored row itself since it's derived, not raw data. */
export type SerpCheckRow = SerpCheck & { domainMatch: DomainMatch };

const SCOPE_LABEL: Record<SerpLocationScope, string> = { local: "At a place", state: "Across a state", national: "Across the country" };

/**
 * A check that failed — a bad location name, a timeout, an empty DataForSEO
 * balance — has no answer about ranking at all. Rendering it as "—" and "Not
 * shown" made a failed, paid check read as a real negative result.
 */
function CheckFailed({ error }: { error: string }) {
  return (
    <span className="text-amber-700" title={error}>
      Check failed
    </span>
  );
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const serpCheckColumns: ColumnDef<SerpCheckRow, unknown>[] = [
  {
    id: "keyword",
    accessorFn: (r) => r.keyword,
    header: "Keyword",
    size: 220,
    meta: { label: "Keyword", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => <span className="truncate font-medium">{row.original.keyword}</span>,
  },
  {
    id: "scope",
    accessorFn: (r) => r.locationScope,
    header: "Where",
    size: 130,
    meta: { label: "Where (a place, or a whole state)" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <Badge variant={row.original.locationScope === "state" ? "default" : "outline"}>
        {SCOPE_LABEL[row.original.locationScope]}
      </Badge>
    ),
  },
  {
    id: "location",
    accessorFn: (r) => r.locationName,
    header: "Location",
    size: 220,
    meta: { label: "Location", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => <span className="truncate text-muted-foreground">{row.original.locationName}</span>,
  },
  {
    id: "device",
    accessorFn: (r) => r.device,
    header: "Device",
    size: 90,
    meta: { label: "Device" } satisfies ColumnMetaRL,
    cell: ({ row }) => <span className="capitalize text-muted-foreground">{row.original.device}</span>,
  },
  {
    id: "organic",
    // undefined, never null, for "no position": sortUndefined only recognises
    // undefined, and a null sorted as 0 — above #1. A featured snippet sorts as
    // position zero, which is what it is.
    accessorFn: (r) =>
      r.error ? undefined : r.domainMatch.featuredSnippet ? 0 : r.domainMatch.organicPosition,
    header: "Google #",
    size: 130,
    sortUndefined: "last",
    meta: { label: "Google position", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      if (row.original.error) return <CheckFailed error={row.original.error} />;
      const { organicPosition: pos, featuredSnippet } = row.original.domainMatch;
      if (featuredSnippet) {
        return (
          <span className="tabular-nums font-medium text-emerald-700" title="This site holds the featured snippet">
            Snippet{pos != null ? ` · #${pos}` : ""}
          </span>
        );
      }
      return pos != null ? (
        <span className="tabular-nums font-medium text-emerald-700">#{pos}</span>
      ) : (
        <span className="text-amber-700" title="The check ran and this site was not among the Google results it returned">
          {organicLabel(row.original.items, undefined)}
        </span>
      );
    },
  },
  {
    id: "localPack",
    // Sorts: your position first, then "shown but not you" (99), then "not
    // shown" and failed checks (undefined, always last).
    accessorFn: (r) =>
      r.error ? undefined : r.domainMatch.localPackPosition ?? (r.itemTypes.includes("local_pack") ? 99 : undefined),
    header: "Map pack",
    size: 140,
    sortUndefined: "last",
    meta: {
      label: "Map pack",
      // The 99 above is a sort key for "shown, not you", not a position: the CSV says what it means.
      exportValue: (r: SerpCheckRow) => (r.error ? "check failed" : r.domainMatch.localPackPosition ?? (r.itemTypes.includes("local_pack") ? "not in pack" : "no pack shown")),
    } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      if (row.original.error) return <CheckFailed error={row.original.error} />;
      const mine = row.original.domainMatch.localPackPosition;
      const present = row.original.itemTypes.includes("local_pack");
      if (mine != null) return <span className="tabular-nums font-medium text-emerald-700">#{mine} in pack</span>;
      if (present) return <span className="text-amber-700" title="Google showed a map pack; this client was not in it">{localPackLabel(row.original.items, undefined)}</span>;
      return <span className="text-muted-foreground" title="Google showed no map pack for this search">No pack shown</span>;
    },
  },
  {
    id: "checkedAt",
    accessorFn: (r) => r.checkedAt,
    header: "Checked",
    size: 150,
    meta: { label: "Checked" } satisfies ColumnMetaRL,
    cell: ({ row }) => <span className="text-muted-foreground">{fmtDate(row.original.checkedAt)}</span>,
  },
  {
    id: "cost",
    accessorFn: (r) => checkCost(r).usd,
    header: "Cost",
    size: 90,
    meta: { label: "Cost", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    // DataForSEO's own price when it said one; otherwise the list price for the check's depth, marked "~".
    cell: ({ row }) => {
      const c = checkCost(row.original);
      return (
        <span className="tabular-nums text-muted-foreground" title={c.exact ? "What DataForSEO charged for this check" : "Estimate: the list price for this depth (DataForSEO's own price is kept for checks from 13 Oct 2026)"}>
          {c.exact ? "" : "~"}
          {fmtUsd(c.usd)}
        </span>
      );
    },
  },
  {
    id: "status",
    accessorFn: (r) => (r.error ? "error" : "ok"),
    header: "Status",
    size: 90,
    // Visible by default: hidden, a failed check was indistinguishable from a
    // real "not ranking" result unless you knew to go looking for it.
    meta: { label: "Status" } satisfies ColumnMetaRL,
    cell: ({ row }) =>
      row.original.error ? (
        <span className="text-amber-700" title={row.original.error}>
          Error
        </span>
      ) : (
        <span className="text-emerald-700">OK</span>
      ),
  },
];
