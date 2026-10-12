// ---------------------------------------------------------------------------
// Link Marketplace — table column definitions. Presentation only, mirrors the
// backlinks module's columns.tsx conventions (module-level defs, ColumnMetaRL
// for the Columns toggle menu, sortUndefined:"last" so "—" rows never float
// to the top of a numeric sort).
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Star, ThumbsDown } from "lucide-react";
import type { LinkVendor } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorIsRejected, vendorIsStarred, vendorNeedsData } from "@/lib/marketplace/types";
import type { ColumnMetaRL } from "@/components/DataTable";
import { unicodeHost } from "@/lib/metricsCache";
import { VendorStarButton } from "@/views/marketplace/VendorStar";
import { VendorRejectButton } from "@/views/marketplace/VendorReject";
import { Badge } from "@/components/ui/badge";
import { fmtInt } from "@/lib/utils";

function hrefOf(domain: string): string {
  return `https://${domain}`;
}

function fmtPrice(n: number | undefined, currency?: string) {
  if (n == null || Number.isNaN(n)) return <span className="text-muted-foreground">—</span>;
  // A sheet's € or £ price is shown in its own currency, never as dollars.
  const sign = !currency || currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : `${currency} `;
  return <span className="tabular-nums">{sign}{n.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>;
}

function fmtNum(n: number | undefined) {
  if (n == null || Number.isNaN(n)) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">{fmtInt(n)}</span>;
}

/**
 * The tooltip behind the green live dot.
 *
 * It has to carry the DATE. With a 30-day reuse window and reuse now a
 * first-class path, "Live-checked via Ahrefs" is the same sentence for a number
 * bought this morning and one bought 29 days ago — the dot would read as
 * "fresh" for a value that is about to expire, which is exactly the stale-shown-
 * as-fresh failure the shared cache is supposed to make impossible.
 */
function metricTitle(live: boolean, checkedAt: number | undefined): string {
  if (!live) return "From the last import — not a live Ahrefs check";
  if (checkedAt == null) return "Live-checked via Ahrefs (date not recorded)";
  const days = Math.floor((Date.now() - checkedAt) / 86_400_000);
  const when = days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  const date = new Date(checkedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  return `Live-checked via Ahrefs ${when} (${date})`;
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
    // The thumbs-down twin of the star, and the other half of one-click triage:
    // star keeps it, thumbs-down buries it. Sitting immediately after the star
    // so the keep/kill pair is one place on every row, and neither decision
    // costs a trip to the sidebar.
    id: "reject",
    // Same binary sort-key shape as the star, and exportSkip for the same
    // reason: 0/1 reads backwards in a CSV and Status already says "Rejected"
    // in words.
    accessorFn: (v) => (vendorIsRejected(v) ? 0 : 1),
    header: () => (
      <span title="Rejected — click a row's thumbs-down to rule that vendor out. Rejected vendors leave every other tab and are never priced again.">
        <ThumbsDown className="h-3.5 w-3.5 fill-red-600 text-red-600" aria-hidden="true" />
        <span className="sr-only">Rejected</span>
      </span>
    ),
    size: 56,
    meta: { label: "Rejected", exportSkip: true } satisfies ColumnMetaRL,
    cell: ({ row }) => <VendorRejectButton vendor={row.original} />,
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
            {/* An IDN reads as its name; the link and every key keep the punycode form. */}
            <span className="truncate">{unicodeHost(v.domain)}</span>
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
    cell: ({ row }) => fmtPrice(row.original.minPrice, row.original.priceCurrency),
  },
  {
    id: "avgPrice",
    accessorFn: (v) => v.avgPrice ?? null,
    header: "Avg price",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Avg price", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtPrice(row.original.avgPrice, row.original.priceCurrency),
  },
  {
    id: "medianPrice",
    accessorFn: (v) => v.medianPrice ?? null,
    header: "Median",
    size: 100,
    sortUndefined: "last",
    meta: { label: "Median price", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => fmtPrice(row.original.medianPrice, row.original.priceCurrency),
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
        <span title={metricTitle(live, v.liveDrCheckedAt)}>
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
        <span title={metricTitle(live, v.liveTrafficCheckedAt)}>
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
    // Accessor returns a STRING, not the array. Two things fall out of that for
    // free and would otherwise both need new machinery: the existing rlTextFilter
    // reads row.getValue(columnId) and String()s it, so tag filtering in the
    // Filters row works unchanged; and DataTable's CSV export writes
    // r.getValue(c.id), so the tag lands in the file as readable text rather
    // than "[object Object]".
    //
    // Exported deliberately (no exportSkip): the entire point of tags is
    // re-segmenting 14k vendors, and the operator wants the segment in the
    // sheet they hand to whoever does the outreach. "; " rather than "," so it
    // stays readable in Sheets — the escaper would quote a comma correctly, but
    // a quoted comma-list in a CSV column is nobody's idea of legible.
    id: "tags",
    accessorFn: (v) => (v.tags ?? []).join("; "),
    header: "Tags",
    size: 180,
    meta: { label: "Tags", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const tags = row.original.tags ?? [];
      if (tags.length === 0) return <span className="text-muted-foreground">—</span>;
      // Two chips plus a count: a 44px row can't show five tags, and truncating
      // the last visible one mid-word reads as data loss rather than as "there's
      // more". The full list is in the title for a hover, and in the sidebar.
      //
      // The chips FLEX and the "+N" doesn't, which is the whole trick. Fixed
      // `shrink-0` chips overflowed the 156px content box — "Ceramic Coating" +
      // "Window Tinting" is ~199px — so the second chip was clipped mid-word by
      // the cell's own `overflow:hidden` with no ellipsis (its `max-w` never
      // triggered, so its own `truncate` never fired), and a third tag pushed the
      // "+1" out of the row entirely. That is exactly the "reads as data loss"
      // outcome this comment claims to have designed away.
      const shown = tags.slice(0, 2);
      const extra = tags.length - shown.length;
      return (
        <span className="flex min-w-0 items-center gap-1" title={tags.join(", ")}>
          {shown.map((t) => (
            <span key={t} className="min-w-0 truncate rounded bg-secondary px-1.5 py-0.5 text-[11px]">
              {t}
            </span>
          ))}
          {extra > 0 && <span className="shrink-0 text-[11px] text-muted-foreground">+{extra}</span>}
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
