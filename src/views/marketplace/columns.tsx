// ---------------------------------------------------------------------------
// Link Marketplace — table column definitions. Presentation only, mirrors the
// backlinks module's columns.tsx conventions (module-level defs, ColumnMetaRL
// for the Columns toggle menu, sortUndefined:"last" so "—" rows never float
// to the top of a numeric sort).
//
// The cells are exported too: below 1100 px the page draws the same columns as
// phone cards (PhoneCards), from the same pieces, so a table and a card never
// disagree about how a price or a live check reads.
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Star, ThumbsDown } from "lucide-react";
import type { LinkVendor } from "@/lib/marketplace/types";
import { VENDOR_STATUS_LABEL, vendorIsRejected, vendorIsStarred, vendorNeedsData } from "@/lib/marketplace/types";
import type { ColumnMetaRL } from "@/components/DataTable";
import { unicodeHost } from "@/lib/metricsCache";
import { VendorStarButton } from "@/views/marketplace/VendorStar";
import { VendorRejectButton } from "@/views/marketplace/VendorReject";
import { PlanCell } from "@/views/marketplace/plannedLinks";
import { Chip } from "@/components/ui/chip";
import { COL_W } from "@/lib/ui/sizes";
import { fmtAgo, fmtDate, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";

function hrefOf(domain: string): string {
  return `https://${domain}`;
}

const dash = <span className="text-muted-foreground">—</span>;

/** A price in the sheet's own currency, never shown as dollars when it is not. The exact amount is in the hover title (the shared money format rounds from $10 up). */
export function Price({ n, currency }: { n: number | undefined; currency?: string }) {
  if (n == null || Number.isNaN(n)) return dash;
  const sign = !currency || currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : `${currency} `;
  return (
    <span className="tabular-nums" title={`${sign}${n}`}>
      {fmtMoney(n).replace("$", sign)}
    </span>
  );
}

export function Num({ n }: { n: number | undefined }) {
  if (n == null || Number.isNaN(n)) return dash;
  return <span className="tabular-nums">{fmtInt(n)}</span>;
}

/**
 * The tooltip behind the green live dot.
 *
 * It has to carry the DATE. With a 30-day reuse window and reuse now a
 * first-class path, "Checked live with Ahrefs" is the same sentence for a number
 * bought this morning and one bought 29 days ago — the dot would read as
 * "fresh" for a value that is about to expire, which is exactly the stale-shown-
 * as-fresh failure the shared cache is supposed to make impossible.
 */
function metricTitle(live: boolean, checkedAt: number | undefined): string {
  if (!live) return "From the last import, not a live Ahrefs check";
  if (checkedAt == null) return "Checked live with Ahrefs (date not recorded)";
  return `Checked live with Ahrefs ${fmtAgo(checkedAt)} (${fmtDateTime(checkedAt)})`;
}

/**
 * A DR or traffic number. A live check shows a small green dot BEFORE the number, in a slot of its own, so the digits of live and
 * imported rows stay lined up on the right. The words are in the hover title and for a screen reader; the page says it once under the table.
 */
export function Metric({ val, live, checkedAt }: { val: number | undefined; live: boolean; checkedAt: number | undefined }) {
  return (
    <span title={metricTitle(live, checkedAt)} className="inline-flex items-center justify-end gap-1.5">
      <span className="w-2 text-[11px] leading-none text-good" aria-hidden>
        {live ? "●" : ""}
      </span>
      <Num n={val} />
      {live && <span className="sr-only">checked live</span>}
    </span>
  );
}

export const drOf = (v: LinkVendor) => ({ val: v.liveDomainRating ?? v.importDomainRating, live: v.liveDomainRating != null, at: v.liveDrCheckedAt });
export const trafficOf = (v: LinkVendor) => ({ val: v.liveTraffic ?? v.importTraffic, live: v.liveTraffic != null, at: v.liveTrafficCheckedAt });

const STATUS_VARIANT: Record<LinkVendor["status"], "neutral" | "info" | "warning" | "good" | "bad"> = {
  available: "neutral",
  shortlisted: "info",
  contacted: "warning",
  purchased: "good",
  rejected: "bad",
};

export function StatusChip({ status }: { status: LinkVendor["status"] }) {
  return <Chip variant={STATUS_VARIANT[status]}>{VENDOR_STATUS_LABEL[status]}</Chip>;
}

/** The domain as a link, with "No price" beside it when there is none (the page leaves it off in the tab where every row has it). */
export function DomainCell({ v, showNoPrice }: { v: LinkVendor; showNoPrice: boolean }) {
  // An IDN reads as its name; the link and every key keep the punycode form.
  const host = unicodeHost(v.domain);
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-2">
      <a
        href={hrefOf(v.domain)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        title={host}
        className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:underline"
      >
        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{host}</span>
      </a>
      {showNoPrice && vendorNeedsData(v) && (
        <Chip variant="warning" title="No price on file yet, so there is nothing to reach out about, even if DR and traffic are known.">
          No price
        </Chip>
      )}
    </span>
  );
}

/** Up to two tags and a count; the full list is in the hover title and in the vendor's sheet. */
export function TagCells({ tags }: { tags: string[] | undefined }) {
  const all = tags ?? [];
  if (all.length === 0) return dash;
  // Two chips plus a count: a row can't show five tags, and cutting the last visible one mid-word reads as data loss rather than as
  // "there's more". The chips shrink (and truncate with an ellipsis) and the "+N" does not, so a long name never pushes the count away.
  const shown = all.slice(0, 2);
  const extra = all.length - shown.length;
  return (
    <span className="flex min-w-0 items-center gap-1" title={all.join(", ")}>
      {shown.map((t) => (
        <Chip key={t} variant="tag" className="min-w-0 shrink">
          {t}
        </Chip>
      ))}
      {extra > 0 && <span className="shrink-0 text-[11px] text-muted-foreground">+{extra}</span>}
    </span>
  );
}

export function ScanDate({ v }: { v: LinkVendor }) {
  const ms = v.lastBacklinkScanAt;
  if (ms == null) return dash;
  return (
    <span title={v.lastBacklinkScanFile} className="tabular-nums">
      {fmtDate(ms)}
    </span>
  );
}

/**
 * The columns. Domain first and wide, kept in view while the table scrolls sideways; then the shortlist and reject buttons; then the
 * numbers. `showStatus` is off in a tab where every row has the same status (the tab says it), `showNoPrice` is off in the Needs data tab,
 * where every row has no price.
 */
export function vendorColumns({ showStatus, showNoPrice, onPlan }: { showStatus: boolean; showNoPrice: boolean; onPlan?: (v: LinkVendor) => void }): ColumnDef<LinkVendor, unknown>[] {
  const cols: ColumnDef<LinkVendor, unknown>[] = [
    {
      id: "domain",
      accessorFn: (v) => v.domain,
      header: "Domain",
      size: COL_W.primary,
      meta: { label: "Domain", filterType: "text", sticky: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <DomainCell v={row.original} showNoPrice={showNoPrice} />,
    },
    {
      // One-click shortlisting straight from the row — the point is to work a
      // traffic-sorted list of thousands without opening the sidebar for each
      // one. All of the behaviour (toggle, inert-past-triage, copy) lives in
      // VendorStar.tsx, shared with the detail sheet's header star.
      id: "star",
      // Binary on purpose: an asc sort puts every shortlisted row on top and
      // that's the whole job. It's a SORT KEY, not data, hence exportSkip below:
      // 0/1 is inverted relative to what any reader of a CSV expects, and Status
      // already spells "Shortlisted" out in words for whoever gets the file.
      accessorFn: (v) => (vendorIsStarred(v) ? 0 : 1),
      header: () => (
        <span title="Shortlisted: click a row's star to shortlist that vendor">
          <Star className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">Shortlisted</span>
        </span>
      ),
      size: COL_W.narrow,
      // "Shortlisted", not "Star": every other surface (tab, status chip,
      // tooltips) calls the concept Shortlisted.
      meta: { label: "Shortlisted", exportSkip: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <VendorStarButton vendor={row.original} />,
    },
    {
      // The thumbs-down twin of the star: star keeps it, thumbs-down buries it.
      // Same binary sort-key shape, and exportSkip for the same reason.
      id: "reject",
      accessorFn: (v) => (vendorIsRejected(v) ? 0 : 1),
      header: () => (
        <span title="Rejected: click a row's thumbs-down to rule that vendor out. Rejected vendors leave every other tab and are never priced again.">
          <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">Rejected</span>
        </span>
      ),
      size: COL_W.narrow,
      meta: { label: "Rejected", exportSkip: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <VendorRejectButton vendor={row.original} />,
    },
  ];
  // Plan a link for a client through this vendor, and what is already planned through it.
  if (onPlan) {
    cols.push({
      id: "linkPlan",
      accessorFn: (v) => v.id,
      header: "Link Plan",
      size: COL_W.text,
      enableSorting: false,
      meta: { label: "Link Plan", exportSkip: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <PlanCell vendor={row.original} onPlan={onPlan} />,
    });
  }
  if (showStatus) {
    cols.push({
      id: "status",
      accessorFn: (v) => v.status,
      header: "Status",
      size: COL_W.status,
      meta: { label: "Status" } satisfies ColumnMetaRL,
      cell: ({ row }) => <StatusChip status={row.original.status} />,
    });
  }
  cols.push(
    {
      id: "minPrice",
      accessorFn: (v) => v.minPrice ?? null,
      header: "Min price",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Min price", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => <Price n={row.original.minPrice} currency={row.original.priceCurrency} />,
    },
    {
      id: "avgPrice",
      accessorFn: (v) => v.avgPrice ?? null,
      header: "Avg price",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Avg price", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => <Price n={row.original.avgPrice} currency={row.original.priceCurrency} />,
    },
    {
      id: "medianPrice",
      accessorFn: (v) => v.medianPrice ?? null,
      header: "Median",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Median price", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <Price n={row.original.medianPrice} currency={row.original.priceCurrency} />,
    },
    {
      // Live check wins when present: it's a fresher, RankLens-verified number;
      // otherwise fall back to whatever the price-sheet import said.
      id: "dr",
      accessorFn: (v) => v.liveDomainRating ?? v.importDomainRating ?? null,
      header: "DR",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "DR", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => {
        const m = drOf(row.original);
        return <Metric val={m.val} live={m.live} checkedAt={m.at} />;
      },
    },
    {
      id: "traffic",
      accessorFn: (v) => v.liveTraffic ?? v.importTraffic ?? null,
      header: "Traffic",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Traffic", align: "right" } satisfies ColumnMetaRL,
      cell: ({ row }) => {
        const m = trafficOf(row.original);
        return <Metric val={m.val} live={m.live} checkedAt={m.at} />;
      },
    },
    {
      id: "refDomains",
      accessorFn: (v) => v.refDomains ?? null,
      header: "Ref domains",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Ref domains", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <Num n={row.original.refDomains} />,
    },
    {
      id: "sellers",
      accessorFn: (v) => v.sellersCount ?? null,
      header: "Sellers",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Sellers", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <Num n={row.original.sellersCount} />,
    },
    {
      id: "contacts",
      accessorFn: (v) => v.contacts.length,
      header: "Contacts",
      size: COL_W.number,
      meta: { label: "Contacts", align: "right" } satisfies ColumnMetaRL,
      // "—" when a vendor has none, never a 0.
      cell: ({ row }) => <Num n={row.original.contacts.length || undefined} />,
    },
    {
      // Logged from a filename via "Log backlink scans" — see backlinkScanLog.ts.
      // Independent of pricing/DR/traffic: a vendor can be fully priced and
      // never have had its own backlink profile pulled, or the reverse. Off by
      // default so the table fits the page; the Columns menu brings it back.
      id: "lastBacklinkScan",
      accessorFn: (v) => v.lastBacklinkScanAt ?? null,
      header: "Last scan",
      size: COL_W.number,
      sortUndefined: "last",
      meta: { label: "Last backlink scan", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => <ScanDate v={row.original} />,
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
      // stays readable in Sheets.
      id: "tags",
      accessorFn: (v) => (v.tags ?? []).join("; "),
      header: "Tags",
      size: COL_W.text,
      meta: { label: "Tags", filterType: "text" } satisfies ColumnMetaRL,
      cell: ({ row }) => <TagCells tags={row.original.tags} />,
    },
    {
      id: "notes",
      accessorFn: (v) => v.notes ?? "",
      header: "Notes",
      size: COL_W.text,
      meta: { label: "Notes", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
      cell: ({ row }) => (
        <span className="block truncate text-muted-foreground" title={row.original.notes}>
          {row.original.notes || "—"}
        </span>
      ),
    },
  );
  return cols;
}
