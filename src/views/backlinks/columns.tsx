// ---------------------------------------------------------------------------
// Backlink module — TanStack column definitions for the Links & Domains tables.
//
// Presentation only. Every user-facing string comes from
// "@/lib/backlinks/copy" via the badge components; classification/tool logic
// never varies by rel (see the SEO correctness rules in the contract).
// ---------------------------------------------------------------------------

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink } from "lucide-react";
import type { LinkEntity, DomainEntity } from "@/lib/backlinks/types";
import type { ColumnMetaRL } from "@/components/DataTable";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { ClassificationBadge, DomainRatingCell, RelBadge, ToolChips, VerificationBadge } from "./badges";
import { QueueButton } from "./QueueButton";
import { Badge } from "@/components/ui/badge";
import { fmtInt } from "@/lib/utils";

const gte = (row: { getValue: (id: string) => unknown }, id: string, value: unknown) => {
  if (value === "" || value == null) return true;
  return Number(row.getValue(id)) >= Number(value);
};

/** Ensure a URL/host is clickable (prefix https:// when the scheme is missing). */
function hrefOf(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

/** Reduce a URL (or canonical key without a scheme) to its path. */
function urlPath(url: string): string {
  try {
    const u = new URL(url.includes("://") ? url : `https://${url}`);
    return (u.pathname + u.search) || "/";
  } catch {
    return url.replace(/^https?:\/\/[^/]+/, "") || url;
  }
}

/** rel search token / display selector (mixed → sponsored → ugc → nofollow → dofollow). */
function relOf(e: LinkEntity): string {
  if (e.relDisagreement) return "mixed";
  if (e.sponsored) return "sponsored";
  if (e.ugc) return "ugc";
  if (e.nofollow) return "nofollow";
  return "dofollow";
}

export const linkColumns: ColumnDef<LinkEntity, unknown>[] = [
  {
    id: "referring",
    accessorFn: (e) => e.displayUrl,
    header: "Referring page",
    size: 360,
    meta: { label: "Referring page", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const url = row.original.displayUrl;
      return (
        <a
          href={hrefOf(url)}
          target="_blank"
          rel="noopener noreferrer"
          title={url}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex min-w-0 items-center gap-1 text-primary hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{url}</span>
        </a>
      );
    },
  },
  {
    id: "tools",
    accessorFn: (e) =>
      [e.gsc !== "none" ? "gsc" : "", e.inAhrefs ? "ahrefs" : "", e.inSemrush ? "semrush" : ""]
        .filter(Boolean)
        .join(" "),
    header: "Tools",
    size: 110,
    enableSorting: false,
    meta: { label: "Tools", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ToolChips gsc={row.original.gsc} inAhrefs={row.original.inAhrefs} inSemrush={row.original.inSemrush} />
    ),
  },
  {
    id: "rel",
    accessorFn: (e) => relOf(e),
    header: "Rel",
    size: 110,
    enableSorting: false,
    meta: { label: "Rel", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <RelBadge
        nofollow={row.original.nofollow}
        ugc={row.original.ugc}
        sponsored={row.original.sponsored}
        mixed={row.original.relDisagreement}
      />
    ),
  },
  {
    id: "classification",
    accessorFn: (e) => BUCKET_LABEL[e.bucket],
    header: "Classification",
    size: 190,
    meta: { label: "Classification", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => <ClassificationBadge bucket={row.original.bucket} gsc={row.original.gsc} />,
  },
  {
    id: "verification",
    header: "Verified",
    size: 90,
    enableSorting: false,
    meta: { label: "Verified" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const e = row.original;
      return (
        <VerificationBadge
          pageIndexed={e.pageIndexed}
          pageNoindex={e.pageNoindex}
          linkLive={e.linkLive}
          verifiedAt={e.verifiedAt}
        />
      );
    },
  },
  {
    id: "dr",
    accessorKey: "domainRating",
    header: "DR",
    size: 90,
    filterFn: gte,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <DomainRatingCell value={getValue() as number | undefined} />,
  },
  {
    id: "as",
    accessorKey: "pageAscore",
    header: "AS",
    size: 90,
    filterFn: gte,
    meta: { label: "AS", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "ur",
    accessorKey: "urlRating",
    header: "UR",
    size: 90,
    filterFn: gte,
    meta: { label: "UR", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "domainTraffic",
    accessorKey: "domainTraffic",
    header: "Domain traffic",
    size: 130,
    filterFn: gte,
    meta: { label: "Domain traffic", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{fmtInt(v)}</span>;
    },
  },
  {
    id: "pageTraffic",
    accessorKey: "pageTraffic",
    header: "Page traffic",
    size: 120,
    filterFn: gte,
    meta: { label: "Page traffic", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{fmtInt(v)}</span>;
    },
  },
  {
    id: "referringTitle",
    accessorKey: "referringTitle",
    header: "Referring title",
    size: 240,
    meta: { label: "Referring title", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const t = (getValue() as string | undefined) ?? "";
      return t ? (
        <span className="truncate" title={t}>
          {t}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
  },
  {
    id: "platform",
    accessorKey: "platform",
    header: "Platform",
    size: 140,
    meta: { label: "Platform", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const p = (getValue() as string | undefined) ?? "";
      return p ? (
        <span className="truncate" title={p}>
          {p}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
  },
  {
    id: "spam",
    accessorFn: (e) => (e.isSpam ? "spam" : ""),
    header: "Spam",
    size: 90,
    enableSorting: false,
    meta: { label: "Spam", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) =>
      row.original.isSpam ? (
        <Badge variant="danger">Spam</Badge>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "target",
    accessorFn: (e) => (e.targetUrlKey ? urlPath(e.targetUrlKey) : ""),
    header: "Target",
    size: 220,
    meta: { label: "Target", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const p = getValue() as string;
      return p ? (
        <span className="truncate text-muted-foreground" title={p}>
          {p}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
  },
  {
    id: "anchor",
    accessorKey: "anchor",
    header: "Anchor",
    size: 200,
    meta: { label: "Anchor", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const a = (getValue() as string | undefined) ?? "";
      if (!a) return <span className="text-muted-foreground">(none)</span>;
      return (
        <span className="truncate" title={a}>
          {a.length > 30 ? `${a.slice(0, 30)}…` : a}
        </span>
      );
    },
  },
  {
    id: "firstSeen",
    accessorKey: "firstSeen",
    header: "First seen",
    size: 120,
    meta: { label: "First seen", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as string | undefined;
      return v ? <span className="tabular-nums">{v}</span> : <span className="text-muted-foreground">—</span>;
    },
  },
  {
    id: "lastSeen",
    accessorKey: "lastSeen",
    header: "Last seen",
    size: 120,
    meta: { label: "Last seen", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as string | undefined;
      return v ? <span className="tabular-nums">{v}</span> : <span className="text-muted-foreground">—</span>;
    },
  },
  {
    // Always-on trailing column: no meta.label keeps it out of the Columns menu
    // (same idiom as the "plan" column in src/views/columns.tsx).
    id: "queue",
    header: "",
    size: 64,
    enableSorting: false,
    meta: { align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <QueueButton entity={row.original} />
      </div>
    ),
  },
];

export const domainColumns: ColumnDef<DomainEntity, unknown>[] = [
  {
    id: "domain",
    accessorFn: (e) => e.displayHost || e.domainKey,
    header: "Referring domain",
    size: 260,
    meta: { label: "Referring domain", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const e = row.original;
      const host = e.displayHost || e.domainKey;
      return (
        <a
          href={hrefOf(e.domainKey)}
          target="_blank"
          rel="noopener noreferrer"
          title={host}
          onClick={(ev) => ev.stopPropagation()}
          className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:underline"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{host}</span>
        </a>
      );
    },
  },
  {
    id: "tools",
    accessorFn: (e) =>
      [e.inGsc ? "gsc" : "", e.inAhrefs ? "ahrefs" : "", e.inSemrush ? "semrush" : ""].filter(Boolean).join(" "),
    header: "Tools",
    size: 110,
    enableSorting: false,
    meta: { label: "Tools", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ToolChips
        gsc={row.original.inGsc ? "domain" : "none"}
        inAhrefs={row.original.inAhrefs}
        inSemrush={row.original.inSemrush}
      />
    ),
  },
  {
    id: "links",
    accessorKey: "linkCount",
    header: "Links",
    size: 90,
    filterFn: gte,
    meta: { label: "Links", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dofollow",
    accessorKey: "followedLinkCount",
    header: "Dofollow",
    size: 100,
    filterFn: gte,
    meta: { label: "Dofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "nofollow",
    accessorKey: "nofollowLinkCount",
    header: "Nofollow",
    size: 100,
    filterFn: gte,
    meta: { label: "Nofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dr",
    accessorKey: "bestDomainRating",
    header: "DR",
    size: 90,
    filterFn: gte,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => <DomainRatingCell value={getValue() as number | undefined} />,
  },
  {
    id: "domainTraffic",
    accessorKey: "domainTraffic",
    header: "Domain traffic",
    size: 130,
    filterFn: gte,
    meta: { label: "Domain traffic", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{fmtInt(v)}</span>;
    },
  },
  {
    id: "classification",
    accessorFn: (e) => BUCKET_LABEL[e.bucket],
    header: "Classification",
    size: 190,
    meta: { label: "Classification", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ClassificationBadge bucket={row.original.bucket} gsc={row.original.inGsc ? "domain" : "none"} />
    ),
  },
];
