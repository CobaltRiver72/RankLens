// ---------------------------------------------------------------------------
// Link Marketplace — table column definitions. Presentation only, mirrors the
// backlinks module's columns.tsx conventions (module-level defs, ColumnMetaRL
// for the Columns toggle menu, sortUndefined:"last" so "—" rows never float
// to the top of a numeric sort).
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Star } from "lucide-react";
import type { LinkVendor } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorIsStarred, vendorNeedsData } from "@/lib/marketplace/types";
import type { ColumnMetaRL } from "@/components/DataTable";
import { VendorStarButton } from "@/views/marketplace/VendorStar";
import { Badge } from "@/components/ui/badge";
import { fmtInt } from "@/lib/utils";

function hrefOf(domain: string): string {
  return `https://${domain}`;
}

function fmtPrice(n: number | undefined) {
  if (n == null || Number.isNaN(n)) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>;
}

function fmtNum(n: number | undefined) {
  if (n == null || Number.isNaN(n)) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">{fmtInt(n)}</span>;
}

const STATUS_VARIANT: Record<LinkVendor["status"], "outline" | "default" | "warning" | "success" | "danger"> = {
  available: "outline",
  shortlisted: "default",
  contacted: "warning",
  purchased: "success",
  rejected: "danger",
};

export const vendorColumns: ColumnDef<LinkVendor, unknown>[] = [
  {
    // One-click shortlisting straight from the row — the point is to work a
    // traffic-sorted list of thousands without opening the sidebar for each
    // one. Leading position so it's the same target on every row. All of the
    // behaviour (toggle, inert-past-triage, copy) lives in VendorStar.tsx,
    // shared with the detail sheet's header star.
    id: "star",
    // Binary on purpose: an asc sort puts every shortlisted row on top and
    // that's the whole job. Ordering by how far along a vendor is already has
    // a column — this one only ever claims to be about the star.
    //
    // It's a SORT KEY, not data, hence exportSkip below: 0/1 is inverted
    // relative to what any reader of a CSV expects, and Status already spells
    // "Shortlisted" out in words for whoever gets the file.
    accessorFn: (v) => (vendorIsStarred(v) ? 0 : 1),
    // Filled + amber so the header reads as a legend for the column. An
    // unfilled grey star up here looked exactly like an unstarred row cell,
    // i.e. a faint glyph atop a stack of identical faint glyphs.
    header: () => (
      <span title="Shortlisted — click a row's star to shortlist that vendor">
        <Star className="h-3.5 w-3.5 fill-amber-600 text-amber-600" aria-hidden="true" />
        <span className="sr-only">Shortlisted</span>
      </span>
    ),
    // 56, not 48: minus the cell's px-3 that leaves a 32px content box for a
    // 32px button, so the star is a real target instead of a 20px one floating
    // in a 44px row where every near-miss opens the modal detail sheet.
    size: 56,
    // "Shortlisted", not "Star" — every other surface (tab pill, status badge,
    // tooltips) calls the concept Shortlisted, and the Columns menu shouldn't
    // be the one place it has a second name.
    meta: { label: "Shortlisted", exportSkip: true } satisfies ColumnMetaRL,
    cell: ({ row }) => <VendorStarButton vendor={row.original} />,
  },
  {
    id: "domain",
    accessorFn: (v) => v.domain,
    header: "Domain",
    size: 220,
    meta: { label: "Domain", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const v = row.original;
      return (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <a
            href={hrefOf(v.domain)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex min-w-0 items-center gap-1 text-primary hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{v.domain}</span>
          </a>
          {vendorNeedsData(v) && (
            <span
              title="No price on file for this domain — nothing to outreach on yet, even if DR/traffic is known. Flagged at any status: the Needs data tab only holds the ones you haven't triaged yet."
              className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
            >
              needs data
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "status",
    accessorFn: (v) => v.status,
    header: "Status",
    size: 120,
    meta: { label: "Status" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <Badge variant={STATUS_VARIANT[row.original.status]}>{VENDOR_STATUS_LABEL[row.original.status]}</Badge>
    ),
  },
  {
    id: "minPrice",
    accessorFn: (v) => v.minPrice ?? null,
    header: "Min price",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Min price", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtPrice(row.original.minPrice),
  },
  {
    id: "avgPrice",
    accessorFn: (v) => v.avgPrice ?? null,
    header: "Avg price",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Avg price", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtPrice(row.original.avgPrice),
  },
  {
    id: "medianPrice",
    accessorFn: (v) => v.medianPrice ?? null,
    header: "Median",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Median price", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtPrice(row.original.medianPrice),
  },
  {
    // Live check wins when present — it's a fresher, RankLens-verified number;
    // otherwise fall back to whatever the price-sheet import said.
    id: "dr",
    accessorFn: (v) => v.liveDomainRating ?? v.importDomainRating ?? null,
    header: "DR",
    size: 90,
    sortUndefined: "last",
    meta: { label: "DR", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const v = row.original;
      const live = v.liveDomainRating != null;
      const val = v.liveDomainRating ?? v.importDomainRating;
      return (
        <span title={live ? "Live-checked via Ahrefs" : "From the last import"}>
          {fmtNum(val)}
          {live && <span className="ml-1 text-[10px] text-emerald-600">●</span>}
        </span>
      );
    },
  },
  {
    id: "traffic",
    accessorFn: (v) => v.liveTraffic ?? v.importTraffic ?? null,
    header: "Traffic",
    size: 110,
    sortUndefined: "last",
    meta: { label: "Traffic", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const v = row.original;
      const live = v.liveTraffic != null;
      const val = v.liveTraffic ?? v.importTraffic;
      return (
        <span title={live ? "Live-checked via Ahrefs" : "From the last import"}>
          {fmtNum(val)}
          {live && <span className="ml-1 text-[10px] text-emerald-600">●</span>}
        </span>
      );
    },
  },
  {
    id: "refDomains",
    accessorFn: (v) => v.refDomains ?? null,
    header: "Ref domains",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Ref domains", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtNum(row.original.refDomains),
  },
  {
    id: "sellers",
    accessorFn: (v) => v.sellersCount ?? null,
    header: "Sellers",
    size: 90,
    sortUndefined: "last",
    meta: { label: "Sellers", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtNum(row.original.sellersCount),
  },
  {
    id: "contacts",
    accessorFn: (v) => v.contacts.length,
    header: "Contacts",
    size: 90,
    meta: { label: "Contacts", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtNum(row.original.contacts.length),
  },
  {
    // Logged from a filename via "Log backlink scans" — see backlinkScanLog.ts.
    // Independent of pricing/DR/traffic: a vendor can be fully priced and
    // never have had its own backlink profile pulled, or the reverse.
    id: "lastBacklinkScan",
    accessorFn: (v) => v.lastBacklinkScanAt ?? null,
    header: "Last backlink scan",
    size: 140,
    sortUndefined: "last",
    meta: { label: "Last backlink scan", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const ms = row.original.lastBacklinkScanAt;
      if (ms == null) return <span className="text-muted-foreground">—</span>;
      return (
        <span title={row.original.lastBacklinkScanFile} className="tabular-nums">
          {new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
        </span>
      );
    },
  },
  {
    id: "notes",
    accessorFn: (v) => v.notes ?? "",
    header: "Notes",
    size: 220,
    meta: { label: "Notes", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <span className="block truncate text-muted-foreground" title={row.original.notes}>
        {row.original.notes || "—"}
      </span>
    ),
  },
];
