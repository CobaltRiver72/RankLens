// ---------------------------------------------------------------------------
// Backlink module — TanStack column definitions for the Links & Domains tables.
//
// Presentation only. Every user-facing string comes from
// "@/lib/backlinks/copy" via the badge components; classification/tool logic
// never varies by rel (see the SEO correctness rules in the contract).
// ---------------------------------------------------------------------------

import { web2Kind } from "@/lib/backlinks/web2Hosts";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink } from "lucide-react";
import type { LinkEntity, DomainEntity } from "@/lib/backlinks/types";
import type { ColumnMetaRL } from "@/components/DataTable";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { classifyLinkKind, LINK_KIND_LABEL, linkToolCount, relLabel } from "@/lib/backlinks/linkType";
import { ClassificationBadge, DomainRatingCell, RelBadge, ToolChips, VerificationBadge } from "./badges";
import { QueueButton } from "./QueueButton";
import { AddDomainWorkButton } from "@/components/AddDomainWorkButton";
import { VerdictButton } from "@/components/VerdictButton";
import { SpamToggleButton } from "@/components/SpamToggleButton";
import { AddToSourcesButton } from "@/components/AddToSourcesButton";
import { Badge } from "@/components/ui/badge";
import { fmtInt } from "@/lib/utils";
import { safeHref } from "@/lib/safeHref";

const gte = (row: { getValue: (id: string) => unknown }, id: string, value: unknown) => {
  if (value === "" || value == null) return true;
  return Number(row.getValue(id)) >= Number(value);
};

// Every href in these cells goes through safeHref (@/lib/safeHref): it adds
// https:// to a scheme-less host or key, and refuses javascript:/data: values
// an export can carry — the cell then shows the text without a link.

/** Reduce a URL (or canonical key without a scheme) to its path. */
function urlPath(url: string): string {
  try {
    const u = new URL(url.includes("://") ? url : `https://${url}`);
    return (u.pathname + u.search) || "/";
  } catch {
    return url.replace(/^https?:\/\/[^/]+/, "") || url;
  }
}

/** How many tools cover a referring domain (sort key for its Tools column). */
function domainToolCount(e: DomainEntity): number {
  return (
    (e.inGsc ? 1 : 0) + (e.inAhrefs ? 1 : 0) + (e.inSemrush ? 1 : 0) + (e.inMangools ? 1 : 0) + (e.inDataforseo ? 1 : 0)
  );
}

/**
 * Column defs for the Links table. `pageLinkCount` maps sourceUrlKey → how many
 * rows in the CURRENT (filtered) result set share that referring page — i.e.
 * how many different target pages it links to. A page linking to 3 of your
 * pages is 3 correct rows (source→target is the unit of a backlink), but with
 * only one visible per "One per page"/"One per domain" grouping, the count
 * badge is the only signal that the other 2 exist (see the sidebar for them).
 */
export function buildLinkColumns(pageLinkCount: Map<string, number>): ColumnDef<LinkEntity, unknown>[] {
  return [
  {
    id: "referring",
    accessorFn: (e) => e.displayUrl,
    header: "Referring page",
    size: 360,
    meta: { label: "Referring page", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const url = row.original.displayUrl;
      const href = safeHref(url);
      const count = pageLinkCount.get(row.original.sourceUrlKey) ?? 1;
      return (
        // DataTable's cell wrapper is a fixed-width block (not a flex container),
        // so an inline-flex row here sizes to its full content width and anything
        // past the wrapper's edge is silently clipped, not shrunk. `flex` (block-
        // level, fills the wrapper) + `flex-1 min-w-0` on the link is what actually
        // makes the URL shrink and leaves the badge visible.
        <span className="flex min-w-0 items-center gap-1.5">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={url}
              onClick={(e) => e.stopPropagation()}
              className="flex min-w-0 flex-1 items-center gap-1 text-primary hover:underline"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{url}</span>
            </a>
          ) : (
            <span className="min-w-0 flex-1 truncate" title={url}>
              {url}
            </span>
          )}
          {web2Kind(url) && (
            <span className="shrink-0 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-900 dark:bg-sky-500/20 dark:text-sky-100" title="Web 2.0: a free blog on a hosting platform (acme.blogspot.com). A label only: it isn't flagged as spam and is counted like any other link.">
              Web 2.0
            </span>
          )}
          {count > 1 && (
            <span
              className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground"
              title={`This page links to ${count} different pages on your site — one backlink, open the sidebar to see all ${count}`}
            >
              ×{count}
            </span>
          )}
        </span>
      );
    },
  },
  {
    // A row is one backlink: referring page → YOUR page. Without this column a
    // page that links to six of your pages looks like six duplicate rows.
    id: "target",
    accessorFn: (e) => e.targetUrlKey ?? "",
    header: "Target (your page)",
    size: 260,
    sortUndefined: "last",
    meta: { label: "Target (your page)", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const t = row.original.targetUrlKey;
      if (!t) return <span className="text-muted-foreground">—</span>;
      // Strip the host: every value here is the client's own domain, so the
      // path is the only part that differs between rows.
      const slash = t.indexOf("/");
      const path = slash >= 0 ? t.slice(slash) : "/";
      return (
        <span className="block truncate font-mono text-xs" title={t}>
          {path}
        </span>
      );
    },
  },
  {
    id: "tools",
    accessorFn: (e) =>
      [
        e.gsc !== "none" ? "gsc" : "",
        e.inAhrefs ? "ahrefs" : "",
        e.inSemrush ? "semrush" : "",
        e.inMangools ? "mangools" : "",
        e.inDataforseo ? "dataforseo" : "",
      ]
        .filter(Boolean)
        .join(" "),
    header: "Tools",
    size: 152, // five 20px chips + gaps + cell padding
    sortDescFirst: true, // most tools first
    sortingFn: (a, b) => linkToolCount(a.original) - linkToolCount(b.original),
    meta: { label: "Tools", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ToolChips
        gsc={row.original.gsc}
        inAhrefs={row.original.inAhrefs}
        inSemrush={row.original.inSemrush}
        inMangools={row.original.inMangools}
        inDataforseo={row.original.inDataforseo}
      />
    ),
  },
  {
    id: "rel",
    accessorFn: (e) => relLabel(e),
    header: "Rel",
    size: 110,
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
    id: "linkKind",
    accessorFn: (e) => {
      const { kind, editable } = classifyLinkKind(e);
      // Text used by the column filter: label + an "editable/content" keyword so
      // typing "editable" narrows to the NAP-fixable set.
      return `${LINK_KIND_LABEL[kind]} ${editable ? "editable" : "content"}`;
    },
    header: "Type",
    size: 130,
    sortDescFirst: true, // editable links first
    sortingFn: (a, b) => {
      const ka = classifyLinkKind(a.original);
      const kb = classifyLinkKind(b.original);
      if (ka.editable !== kb.editable) return ka.editable ? 1 : -1;
      return LINK_KIND_LABEL[ka.kind].localeCompare(LINK_KIND_LABEL[kb.kind]);
    },
    meta: { label: "Type (editable?)", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const { kind, editable, why } = classifyLinkKind(row.original);
      return (
        <span
          title={`${editable ? "Editable — you can likely fix NAP here" : "Content — not editable"} · ${why}`}
          className={
            "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium " +
            (editable
              ? "border-emerald-500/30 bg-emerald-50 text-emerald-700"
              : "border-border bg-muted text-muted-foreground")
          }
        >
          {LINK_KIND_LABEL[kind]}
        </span>
      );
    },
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
    sortDescFirst: true,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => (
      // inline-flex, not a bare span: DomainRatingCell renders a block-level
      // number-over-bar stack, so an inline dot after it would wrap to its own line.
      <span className="flex w-full items-center justify-end gap-1" title={liveMetricTitle(row.original.drLive)}>
        <DomainRatingCell value={getValue() as number | undefined} />
        {row.original.drLive != null && <span className="shrink-0 text-[10px] text-emerald-600">●</span>}
      </span>
    ),
  },
  {
    id: "as",
    accessorKey: "pageAscore",
    header: "AS",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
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
    sortDescFirst: true,
    meta: { label: "UR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "trustFlow",
    accessorKey: "trustFlow",
    header: "TF",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "TF (Mangools)", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "citationFlow",
    accessorKey: "citationFlow",
    header: "CF",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "CF (Mangools)", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "domainTraffic",
    accessorKey: "domainTraffic",
    header: "Traffic",
    size: 110,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Domain traffic", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => {
      const v = getValue() as number | undefined;
      if (v == null) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="tabular-nums" title={liveMetricTitle(row.original.trafficLive)}>
          {fmtInt(v)}
          {row.original.trafficLive != null && <span className="ml-1 text-[10px] text-emerald-600">●</span>}
        </span>
      );
    },
  },
  {
    id: "pageTraffic",
    accessorKey: "pageTraffic",
    header: "Page traffic",
    size: 120,
    filterFn: gte,
    sortDescFirst: true,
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
    // "targetPath", not "target": the Links table already has an id "target"
    // (the full target key, ~line 109). TanStack keeps the LAST column for a
    // duplicated id, so two columns sharing one id make columnVisibility,
    // getValue(id) and the React keys all silently ambiguous.
    id: "targetPath",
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
    id: "verdict",
    header: "Checked",
    size: 96,
    enableSorting: false,
    meta: { label: "Your verdict", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <VerdictButton subjectKind="link" subjectKey={row.original.sourceUrlKey} compact />
      </div>
    ),
  },
  {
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
}

/**
 * Tooltip for a metric cell, carrying the DATE when the value came from a paid
 * check. With a 30-day reuse window, "live-checked" alone reads the same for a
 * number bought this morning and one about to expire.
 */
function liveMetricTitle(checkedAt: number | undefined): string {
  if (checkedAt == null) return "From an imported report — not a live Ahrefs check";
  const days = Math.floor((Date.now() - checkedAt) / 86_400_000);
  const when = days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  return `Live Ahrefs check ${when} (${new Date(checkedAt).toLocaleDateString()})`;
}

/**
 * Built per mode rather than a constant: the Spam column's action is the inverse
 * on each tab, and threading `mode` through is cheaper than two column lists
 * that would drift apart.
 */
export function buildDomainColumns(mode: "clean" | "spam" = "clean"): ColumnDef<DomainEntity, unknown>[] {
  return [
  {
    id: "domain",
    accessorFn: (e) => e.displayHost || e.domainKey,
    header: "Referring domain",
    size: 260,
    meta: { label: "Referring domain", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const e = row.original;
      const host = e.displayHost || e.domainKey;
      // Open the actual backlink, not the domain root — checking whether a link
      // is alive is the whole job, and the root tells you nothing about it. The
      // root remains the fallback when no link URL is known, where it is still
      // the only sensible destination. Text stays the host: the column is
      // filtered and scanned by domain, and a full URL per row would wreck both.
      // A link URL safeHref refuses falls back to the domain root, as a missing one does.
      const linkHref = safeHref(e.bestLinkUrl);
      const href = linkHref ?? safeHref(e.domainKey);
      if (!href) return <span className="truncate font-medium">{host}</span>;
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={linkHref ? `Opens ${e.bestLinkUrl}` : `No link URL on file — opens ${host}`}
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
    /**
     * The actual backlink URL, for the exported file.
     *
     * The row's domain LINKS to this, but a link is not data: exporting the
     * Domains tab produced a column of bare hostnames, and you cannot check a
     * backlink you cannot open. Blank means no URL is on file for that domain —
     * a GSC top-linking-sites or refdomains import reports the site, never the
     * page — and a blank is the honest answer there. Filling it with the
     * homepage would put a URL in the column that is not the backlink, which is
     * the one thing a link-checking file must not do.
     *
     * Hidden in the table: at 360px per URL it would bury the domains this view
     * exists to scan. exportAlways carries it into the CSV regardless.
     */
    id: "backlinkUrl",
    accessorFn: (e) => e.bestLinkUrl ?? "",
    header: "Backlink URL",
    size: 320,
    enableSorting: false,
    meta: {
      label: "Backlink URL",
      filterType: "text",
      defaultHidden: true,
      exportAlways: true,
    } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const url = getValue() as string;
      if (!url) return <span className="text-muted-foreground">—</span>;
      const href = safeHref(url);
      if (!href) {
        return (
          <span className="block truncate" title={url}>
            {url}
          </span>
        );
      }
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={url}
          onClick={(ev) => ev.stopPropagation()}
          className="block truncate text-primary hover:underline"
        >
          {url}
        </a>
      );
    },
  },
  {
    id: "tools",
    accessorFn: (e) =>
      [
        e.inGsc ? "gsc" : "",
        e.inAhrefs ? "ahrefs" : "",
        e.inSemrush ? "semrush" : "",
        e.inMangools ? "mangools" : "",
        e.inDataforseo ? "dataforseo" : "",
      ]
        .filter(Boolean)
        .join(" "),
    header: "Tools",
    size: 152, // five 20px chips + gaps + cell padding
    sortDescFirst: true, // most tools first
    sortingFn: (a, b) => domainToolCount(a.original) - domainToolCount(b.original),
    meta: { label: "Tools", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ToolChips
        gsc={row.original.inGsc ? "domain" : "none"}
        inAhrefs={row.original.inAhrefs}
        inSemrush={row.original.inSemrush}
        inMangools={row.original.inMangools}
        inDataforseo={row.original.inDataforseo}
      />
    ),
  },
  {
    id: "links",
    accessorKey: "linkCount",
    header: "Links",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Links", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dofollow",
    accessorKey: "followedLinkCount",
    header: "Dofollow",
    size: 100,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Dofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "nofollow",
    accessorKey: "nofollowLinkCount",
    header: "Nofollow",
    size: 100,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Nofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dr",
    accessorKey: "bestDomainRating",
    header: "DR",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    // The dot marks a value that came from a PAID Ahrefs check rather than an
    // import — same green-dot vocabulary the Marketplace table already uses for
    // live-vs-import, so the two modules read the same way.
    cell: ({ row, getValue }) => (
      // inline-flex, not a bare span: DomainRatingCell renders a block-level
      // number-over-bar stack, so an inline dot after it would wrap to its own line.
      <span className="flex w-full items-center justify-end gap-1" title={liveMetricTitle(row.original.drLive)}>
        <DomainRatingCell value={getValue() as number | undefined} />
        {row.original.drLive != null && <span className="shrink-0 text-[10px] text-emerald-600">●</span>}
      </span>
    ),
  },
  {
    /**
     * Semrush's Authority Score, beside Ahrefs' DR.
     *
     * DR is fillable only from an Ahrefs export or a live Ahrefs check, so a
     * project imported from Semrush + GSC showed an entirely blank strength
     * column while its Authority Scores sat in the database, visible only by
     * opening each domain's drawer one at a time. Not hidden by default for the
     * same reason: on those projects it is the ONLY strength signal there is.
     */
    id: "as",
    accessorKey: "bestAscore",
    header: "AS",
    size: 90,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "AS (Semrush)", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "domainTraffic",
    accessorKey: "domainTraffic",
    header: "Traffic",
    size: 110,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Domain traffic", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => {
      const v = getValue() as number | undefined;
      if (v == null) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="tabular-nums" title={liveMetricTitle(row.original.trafficLive)}>
          {fmtInt(v)}
          {row.original.trafficLive != null && <span className="ml-1 text-[10px] text-emerald-600">●</span>}
        </span>
      );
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
  {
    /**
     * Blank unless flagged, on purpose.
     *
     * Spam is rare and it is the eye-catch that matters: a column of "no" cells
     * trains you to stop reading it, while a mostly-empty column makes the few
     * red chips jump out. Shows the count when more than one link is flagged,
     * because "3 of this domain's links" is a different problem from one.
     */
    id: "spam",
    header: "Spam",
    accessorFn: (e) => e.spamLinks ?? 0,
    size: 76,
    sortDescFirst: true,
    meta: { label: "Ahrefs spam flag", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex items-center justify-end gap-1">
        {(row.original.spamLinks ?? 0) > 0 && (
          <span
            title={`Ahrefs flagged ${row.original.spamLinks} link(s) from this domain as spam`}
            className="rounded-md border border-red-300 bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            Spam{(row.original.spamLinks ?? 0) > 1 ? ` ${row.original.spamLinks}` : ""}
          </span>
        )}
        <SpamToggleButton
          domainKey={row.original.domainKey}
          host={row.original.displayHost || row.original.domainKey}
          spamLinks={row.original.spamLinks}
          verdict={row.original.verdict}
          mode={mode}
        />
      </div>
    ),
  },
  {
    // Manual verdict sits immediately left of the action, because the judgement
    // is what decides which action is right.
    id: "verdict",
    header: "Checked",
    size: 96,
    enableSorting: false,
    meta: { label: "Your verdict", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <VerdictButton subjectKind="domain" subjectKey={row.original.domainKey} compact />
      </div>
    ),
  },
  {
    id: "source",
    header: "Source",
    size: 112,
    enableSorting: false,
    meta: { label: "In source library", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <AddToSourcesButton
          domainKey={row.original.domainKey}
          host={row.original.displayHost || row.original.domainKey}
          exampleUrl={row.original.bestLinkUrl}
          compact
        />
      </div>
    ),
  },
  {
    // Always-on trailing column, mirroring the links table's "queue" column —
    // no meta.label so it stays out of the Columns menu.
    id: "plan",
    header: "",
    size: 76,
    enableSorting: false,
    meta: { align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <AddDomainWorkButton host={row.original.displayHost || row.original.domainKey} compact />
      </div>
    ),
  },
  ];
}
