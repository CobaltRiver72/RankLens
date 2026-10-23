// ---------------------------------------------------------------------------
// Backlink module — TanStack column definitions for the Links & Domains tables.
//
// Presentation only. Every user-facing string comes from
// "@/lib/backlinks/copy" via the badge components; classification/tool logic
// never varies by rel (see the SEO correctness rules in the contract).
// ---------------------------------------------------------------------------

import { web2Kind } from "@/lib/backlinks/web2Hosts";
import type * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { BadgeCheck, ExternalLink } from "lucide-react";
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
import { Chip } from "@/components/ui/chip";
import { LooksLikeSpamChip, SpamChip, SuggestionButtons, looksLikeSpamWords } from "./spamView";
import { REASON_LABEL } from "@/lib/backlinks/quarantine";
import { SPAM_REASON_LABEL, SPAM_REASON_SHORT } from "@/lib/spam/engine";
import { fmtInt } from "@/lib/utils";
import { fmtDate } from "@/lib/ui/format";
import { COL_W } from "@/lib/ui/sizes";
import { safeHref } from "@/lib/safeHref";

/** Why a site is spam, in a few words (the full sentence is the hover). */
const SPAM_SHORT = SPAM_REASON_SHORT;

const gte = (row: { getValue: (id: string) => unknown }, id: string, value: unknown) => {
  if (value === "" || value == null) return true;
  return Number(row.getValue(id)) >= Number(value);
};

// Every href in these cells goes through safeHref (@/lib/safeHref): it adds
// https:// to a scheme-less host or key, and refuses javascript:/data: values
// an export can carry — the cell then shows the text without a link.

/**
 * The small mark that says a number came from a paid live check (the words are in the cell's hover text). A row without it keeps the
 * same space, so the numbers of a right-aligned column still line up.
 */
export function LiveMark({ live }: { live: boolean }) {
  return live ? <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-label="Live check" /> : <span className="inline-block h-3.5 w-3.5 shrink-0" aria-hidden />;
}

/** A date as stored by the tool that exported it, written the app's way; kept as it was if it cannot be read. */
function seenDate(v: string | undefined): React.ReactNode {
  if (!v) return <span className="text-muted-foreground">—</span>;
  const d = fmtDate(v);
  return <span className="tabular-nums">{d === "—" ? v : d}</span>;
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
    size: COL_W.primary,
    meta: { label: "Referring page", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const url = row.original.displayUrl;
      const href = safeHref(url);
      const count = pageLinkCount.get(row.original.sourceUrlKey) ?? 1;
      const target = row.original.targetUrlKey;
      // The page it points at, under the link: a row is one backlink (referring page → YOUR page), and a page that links to
      // several of your pages looks like duplicate rows without it. Only the path: every host here is the client's own.
      const targetPath = target ? (target.indexOf("/") >= 0 ? target.slice(target.indexOf("/")) : "/") : "";
      const targetLine = targetPath ? `→ ${targetPath}${count > 1 ? ` · +${count - 1} more page${count === 2 ? "" : "s"}` : ""}` : "";
      return (
        // DataTable's cell wrapper is a fixed-width block (not a flex container),
        // so an inline-flex row here sizes to its full content width and anything
        // past the wrapper's edge is silently clipped, not shrunk. `flex` (block-
        // level, fills the wrapper) + `flex-1 min-w-0` on the link is what actually
        // makes the URL shrink and leaves the chip visible.
        <span className="flex min-w-0 flex-col">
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
            {row.original.spamReason && <SpamChip reason={row.original.spamReason} />}
            {!row.original.spamReason && row.original.suggestedSpam && <LooksLikeSpamChip reason={row.original.suggestedSpam} />}
            {web2Kind(url) && (
              <Chip variant="neutral" title="Web 2.0: a free blog on a hosting platform (acme.blogspot.com). A label only: it isn't flagged as spam and is counted like any other link.">
                Web 2.0
              </Chip>
            )}
          </span>
          {targetLine && (
            <span
              className="truncate text-xs text-muted-foreground"
              title={count > 1 ? `${target} — this page links to ${count} different pages on your site: one backlink each, open the row to see all ${count}` : target}
            >
              {targetLine}
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "anchor",
    accessorKey: "anchor",
    header: "Anchor",
    size: COL_W.text,
    meta: { label: "Anchor", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const a = (getValue() as string | undefined) ?? "";
      if (!a) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="block truncate" title={a}>
          {a}
        </span>
      );
    },
  },
  {
    // The same path the referring cell shows under its link, for the export and for sorting: off by default.
    id: "target",
    accessorFn: (e) => e.targetUrlKey ?? "",
    header: "Target (your page)",
    size: COL_W.text,
    sortUndefined: "last",
    meta: { label: "Target (your page)", filterType: "text", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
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
    size: COL_W.status, // five 20px chips + gaps + cell padding
    sortDescFirst: true, // most tools first
    sortingFn: (a, b) => linkToolCount(a.original) - linkToolCount(b.original),
    meta: { label: "Tools", filterType: "text" } satisfies ColumnMetaRL, // shown by default (Kalraj: "I want the icons back")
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
    size: COL_W.status,
    meta: { label: "Rel", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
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
    size: COL_W.status,
    sortDescFirst: true, // editable links first
    sortingFn: (a, b) => {
      const ka = classifyLinkKind(a.original);
      const kb = classifyLinkKind(b.original);
      if (ka.editable !== kb.editable) return ka.editable ? 1 : -1;
      return LINK_KIND_LABEL[ka.kind].localeCompare(LINK_KIND_LABEL[kb.kind]);
    },
    meta: { label: "Type (editable?)", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const { kind, editable, why } = classifyLinkKind(row.original);
      const title = `${editable ? "Editable — you can likely fix NAP here" : "Content — not editable"} · ${why}`;
      // Only an editable link stands out; the rest is plain text.
      return editable ? (
        <Chip variant="good" title={title}>
          {LINK_KIND_LABEL[kind]}
        </Chip>
      ) : (
        <span className="truncate text-muted-foreground" title={title}>
          {LINK_KIND_LABEL[kind]}
        </span>
      );
    },
  },
  {
    id: "classification",
    accessorFn: (e) => BUCKET_LABEL[e.bucket],
    header: "Classification",
    size: COL_W.text,
    meta: { label: "Classification", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => <ClassificationBadge bucket={row.original.bucket} gsc={row.original.gsc} />,
  },
  {
    id: "verification",
    header: "Verified",
    size: COL_W.status,
    enableSorting: false,
    meta: { label: "Verified", defaultHidden: true } satisfies ColumnMetaRL,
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
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => (
      // flex, not a bare span: DomainRatingCell renders a block-level
      // number-over-bar stack, so an inline mark after it would wrap to its own line.
      <span className="flex w-full items-center justify-end gap-1" title={liveMetricTitle(row.original.drLive)}>
        <DomainRatingCell value={getValue() as number | undefined} />
        <LiveMark live={row.original.drLive != null} />
      </span>
    ),
  },
  {
    id: "as",
    accessorKey: "pageAscore",
    header: "AS",
    size: COL_W.number,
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
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "UR", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => {
      const v = getValue() as number | undefined;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
  },
  {
    id: "trustFlow",
    accessorKey: "trustFlow",
    header: "TF",
    size: COL_W.number,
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
    size: COL_W.number,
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
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Domain traffic", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => {
      const v = getValue() as number | undefined;
      if (v == null) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="inline-flex items-center gap-1 tabular-nums" title={liveMetricTitle(row.original.trafficLive)}>
          {fmtInt(v)}
          <LiveMark live={row.original.trafficLive != null} />
        </span>
      );
    },
  },
  {
    id: "pageTraffic",
    accessorKey: "pageTraffic",
    header: "Page traffic",
    size: COL_W.number,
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
    size: COL_W.text,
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
    size: COL_W.status,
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
    accessorFn: (e) => (e.spamReason || e.isSpam ? "spam" : e.suggestedSpam ? "looks like spam" : ""),
    header: "Spam",
    size: COL_W.number,
    enableSorting: false,
    meta: { label: "Spam", filterType: "text", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ row }) =>
      row.original.spamReason ? (
        <SpamChip reason={row.original.spamReason} />
      ) : row.original.isSpam ? (
        <Chip variant="bad" title="The API flagged this link as spam">Spam</Chip>
      ) : row.original.suggestedSpam ? (
        <LooksLikeSpamChip reason={row.original.suggestedSpam} />
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "firstSeen",
    accessorKey: "firstSeen",
    header: "First seen",
    size: COL_W.number,
    meta: { label: "First seen", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => seenDate(getValue() as string | undefined),
  },
  {
    id: "lastSeen",
    accessorKey: "lastSeen",
    header: "Last seen",
    size: COL_W.number,
    meta: { label: "Last seen", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => seenDate(getValue() as string | undefined),
  },
  {
    // Always-on trailing column: no meta.label keeps it out of the Columns menu
    // (same idiom as the "plan" column in src/views/columns.tsx).
    id: "verdict",
    header: "Checked",
    size: COL_W.number,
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
    size: COL_W.number,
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
export function liveMetricTitle(checkedAt: number | undefined): string {
  if (checkedAt == null) return "From an imported report — not a live Ahrefs check";
  const days = Math.floor((Date.now() - checkedAt) / 86_400_000);
  const when = days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
  return `Live Ahrefs check ${when} (${fmtDate(checkedAt)})`;
}

/**
 * The Sites columns. The Spam column and its button follow each row (spamReason), not the tab: with Show spam on, spam sites sit
 * among the others and each offers "Not spam".
 */
export function buildDomainColumns(): ColumnDef<DomainEntity, unknown>[] {
  return [
  {
    id: "domain",
    accessorFn: (e) => e.displayHost || e.domainKey,
    header: "Referring domain",
    size: COL_W.primary,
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
      if (!href) return <span className="block truncate font-medium" title={host}>{host}</span>;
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
    size: COL_W.text,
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
    size: COL_W.status, // five 20px chips + gaps + cell padding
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
    size: COL_W.narrow,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Links", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dofollow",
    accessorKey: "followedLinkCount",
    header: "Dofollow",
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Dofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "nofollow",
    accessorKey: "nofollowLinkCount",
    header: "Nofollow",
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Nofollow", align: "right", filterType: "number", defaultHidden: true } satisfies ColumnMetaRL,
    cell: ({ getValue }) => fmtInt(getValue() as number),
  },
  {
    id: "dr",
    accessorKey: "bestDomainRating",
    header: "DR",
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "DR", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    // The check mark says a value came from a PAID Ahrefs check rather than an
    // import — the same mark the Links table uses, so the two read the same way.
    cell: ({ row, getValue }) => (
      // flex, not a bare span: DomainRatingCell renders a block-level
      // number-over-bar stack, so an inline mark after it would wrap to its own line.
      <span className="flex w-full items-center justify-end gap-1" title={liveMetricTitle(row.original.drLive)}>
        <DomainRatingCell value={getValue() as number | undefined} />
        <LiveMark live={row.original.drLive != null} />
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
    size: COL_W.number,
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
    size: COL_W.number,
    filterFn: gte,
    sortDescFirst: true,
    meta: { label: "Domain traffic", align: "right", filterType: "number" } satisfies ColumnMetaRL,
    cell: ({ row, getValue }) => {
      const v = getValue() as number | undefined;
      if (v == null) return <span className="text-muted-foreground">—</span>;
      return (
        <span className="inline-flex items-center gap-1 tabular-nums" title={liveMetricTitle(row.original.trafficLive)}>
          {fmtInt(v)}
          <LiveMark live={row.original.trafficLive != null} />
        </span>
      );
    },
  },
  {
    id: "classification",
    accessorFn: (e) => BUCKET_LABEL[e.bucket],
    header: "Classification",
    size: COL_W.text,
    meta: { label: "Classification", filterType: "text" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <ClassificationBadge bucket={row.original.bucket} gsc={row.original.inGsc ? "domain" : "none"} />
    ),
  },
  {
    /**
     * Quiet unless flagged: spam is rare and it is the eye-catch that matters, so a mostly-empty column makes the few red chips
     * jump out. Shows the count when more than one link is flagged, because "3 of this domain's links" is a different problem from
     * one. The button that moves a domain across the Spam divide is in the Review column, beside the verdict.
     */
    id: "spam",
    header: "Spam",
    accessorFn: (e) => (e.spamReason ? 1 : 0) * 1000 + (e.suggestedSpam ? 500 : 0) + (e.spamLinks ?? 0),
    size: COL_W.text,
    sortDescFirst: true,
    meta: { label: "Spam", exportValue: (e: DomainEntity) => (e.spamReason ? SPAM_SHORT[e.spamReason] : e.suggestedSpam ? `Looks like spam: ${SPAM_SHORT[e.suggestedSpam]}` : "") } satisfies ColumnMetaRL,
    cell: ({ row }) =>
      row.original.spamReason ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <SpamChip reason={row.original.spamReason} />
          <span className="truncate text-xs text-muted-foreground" title={REASON_LABEL[row.original.spamReason]}>
            {SPAM_SHORT[row.original.spamReason]}
            {row.original.spamReason === "ahrefs" && (row.original.spamLinks ?? 0) > 1 ? ` · ${row.original.spamLinks} links` : ""}
          </span>
        </span>
      ) : row.original.suggestedSpam ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <LooksLikeSpamChip reason={row.original.suggestedSpam} />
          <span className="truncate text-xs text-muted-foreground" title={SPAM_REASON_LABEL[row.original.suggestedSpam]}>
            {looksLikeSpamWords(row.original.suggestedSpam)}
          </span>
        </span>
      ) : (row.original.spamLinks ?? 0) > 0 ? (
        <Chip variant="warning" title={`The API flagged ${row.original.spamLinks} link(s) from this domain, but you marked the site not spam`}>
          Cleared
        </Chip>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    // What you decided about the site, and the button that moves it across the Spam divide: the judgement is what decides which
    // action is right, so they sit together.
    id: "verdict",
    header: "Review",
    size: COL_W.text,
    enableSorting: false,
    meta: { label: "Your verdict and spam", align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => (
      <div className="flex items-center justify-end gap-1">
        <VerdictButton subjectKind="domain" subjectKey={row.original.domainKey} compact />
        {!row.original.spamReason && row.original.suggestedSpam ? (
          <SuggestionButtons domainKey={row.original.domainKey} host={row.original.displayHost || row.original.domainKey} reason={row.original.suggestedSpam} />
        ) : (
          <SpamToggleButton
            domainKey={row.original.domainKey}
            host={row.original.displayHost || row.original.domainKey}
            spamLinks={row.original.spamLinks}
            verdict={row.original.verdict}
            mode={row.original.spamReason ? "spam" : "clean"}
          />
        )}
      </div>
    ),
  },
  {
    // The source library and the work plan: always on, no meta.label, so it stays out of the Columns menu (like the links table's
    // "queue" column).
    id: "plan",
    header: "",
    size: COL_W.status,
    enableSorting: false,
    meta: { align: "right" } satisfies ColumnMetaRL,
    cell: ({ row }) => {
      const host = row.original.displayHost || row.original.domainKey;
      return (
        <div className="flex items-center justify-end gap-1">
          <AddToSourcesButton
            domainKey={row.original.domainKey}
            host={host}
            exampleUrl={row.original.bestLinkUrl}
            compact
          />
          <AddDomainWorkButton host={host} compact />
        </div>
      );
    },
  },
  ];
}
