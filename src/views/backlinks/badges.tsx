// ---------------------------------------------------------------------------
// Backlink module — presentational badges & cells.
//
// Purely presentational. Every user-facing string comes from
// "@/lib/backlinks/copy" (never hardcode backlink copy here) — the only
// exception is the Phase 3 verification wording below (VERIFY_COPY), which is
// local until the Verify step lands and promotes it into copy.ts.
//
// Hover text is the browser's own `title` (a table of a thousand rows used to mount a Radix tooltip provider per cell).
// Labels are the quiet shared `Chip` (docs/DESIGN-SYSTEM.md §5), one per cell at most.
// ---------------------------------------------------------------------------

import type { BacklinkTool, GscPresence, LinkBucket } from "@/lib/backlinks/types";
import {
  BUCKET_LABEL,
  BUCKET_VARIANT,
  REL_TOOLTIP,
  TOOL_SHORT,
  bucketTooltip,
  toolPresentTooltip,
} from "@/lib/backlinks/copy";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { fmtDate } from "@/lib/ui/format";
import { Tip as BarTip } from "@/components/charts/BarTip";

/**
 * Which tools found it, said in words ("Ahrefs, Semrush"): only the tools that did, not five letters on every row. Hovering
 * says where each one read it and as of when. Fixed order: GSC, Ahrefs, Semrush, Mangools, DataForSEO.
 * inMangools/inDataforseo are optional so older callers (e.g. domain-only surfaces) still compile.
 */
export function ToolChips({
  gsc,
  inAhrefs,
  inSemrush,
  inMangools = false,
  inDataforseo = false,
  gscAsOf,
  ahrefsAsOf,
  semrushAsOf,
  mangoolsAsOf,
  dataforseoAsOf,
}: {
  gsc: GscPresence;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools?: boolean;
  inDataforseo?: boolean;
  gscAsOf?: string;
  ahrefsAsOf?: string;
  semrushAsOf?: string;
  mangoolsAsOf?: string;
  dataforseoAsOf?: string;
}) {
  const found: { tool: BacklinkTool; asOf?: string }[] = [
    { tool: "gsc" as const, present: gsc !== "none", asOf: gscAsOf },
    { tool: "ahrefs" as const, present: inAhrefs, asOf: ahrefsAsOf },
    { tool: "semrush" as const, present: inSemrush, asOf: semrushAsOf },
    { tool: "mangools" as const, present: inMangools, asOf: mangoolsAsOf },
    { tool: "dataforseo" as const, present: inDataforseo, asOf: dataforseoAsOf },
  ]
    .filter((t) => t.present)
    .map(({ tool, asOf }) => ({ tool, asOf }));
  if (found.length === 0) {
    return (
      <span className="text-muted-foreground" title="No tool has this one yet.">
        —
      </span>
    );
  }
  return (
    <span className="block min-w-0 truncate text-sm" title={found.map((f) => toolPresentTooltip(f.tool, f.asOf)).join("\n")}>
      {found.map((f) => TOOL_SHORT[f.tool]).join(", ")}
    </span>
  );
}

/**
 * Link type. Only the exceptions are marked (mixed, sponsored, UGC, nofollow); a normal link that passes ranking signals
 * is quiet text, since nearly every row is one.
 */
export function RelBadge({
  nofollow,
  ugc,
  sponsored,
  mixed,
}: {
  nofollow: boolean;
  ugc: boolean;
  sponsored: boolean;
  mixed?: boolean;
}) {
  if (mixed) return <Chip variant="neutral" title={REL_TOOLTIP.mixed}>Mixed</Chip>;
  if (sponsored) return <Chip variant="warning" title={REL_TOOLTIP.sponsored}>Sponsored</Chip>;
  if (ugc) return <Chip variant="warning" title={REL_TOOLTIP.ugc}>UGC</Chip>;
  if (nofollow) return <Chip variant="neutral" title={REL_TOOLTIP.nofollow}>Nofollow</Chip>;
  return (
    <span className="text-xs text-muted-foreground" title={REL_TOOLTIP.dofollow}>
      Followed
    </span>
  );
}

/** The one Chip colour for each old badge variant that copy.ts still names. */
const BUCKET_CHIP: Record<(typeof BUCKET_VARIANT)[LinkBucket], NonNullable<ChipProps["variant"]>> = {
  success: "good",
  default: "info",
  warning: "warning",
  danger: "bad",
  muted: "neutral",
};

/** Classification (presence/verification bucket) chip. */
export function ClassificationBadge({ bucket, gsc }: { bucket: LinkBucket; gsc: GscPresence }) {
  return (
    <Chip variant={BUCKET_CHIP[BUCKET_VARIANT[bucket]]} title={bucketTooltip(bucket, gsc)}>
      {BUCKET_LABEL[bucket]}
    </Chip>
  );
}

/**
 * Phase 3 verification wording, kept local until the Verify step promotes it
 * into copy.ts. "Not indexed" here is a VERIFIED page-index result (allowed by
 * the copy rules), never mere absence from a GSC export.
 */
const VERIFY_COPY = {
  never: "Not checked yet.",
  indexed: "The linking page is indexed in Google (verified).",
  notIndexed: "The linking page was not found in Google (verified).",
  noindex: "The linking page carries a noindex directive (verified).",
  live: "The link was found live on the page at last check.",
  lost: "The link was not found on the page at last check.",
} as const;

/**
 * Verification status. Display-only, fetches nothing. Shows the page-index result plus an optional live/lost chip; the date of
 * the check is in the hover text, not on the row.
 */
export function VerificationBadge({
  pageIndexed,
  pageNoindex,
  linkLive,
  verifiedAt,
}: {
  pageIndexed?: boolean;
  pageNoindex?: boolean;
  linkLive?: "live" | "lost" | "unknown";
  verifiedAt?: number;
}): JSX.Element {
  // Never verified: nothing to show.
  if (verifiedAt == null && pageIndexed == null) {
    return (
      <span className="text-muted-foreground" title={VERIFY_COPY.never}>
        —
      </span>
    );
  }

  const when = verifiedAt == null ? null : fmtDate(verifiedAt);
  const checked = when && when !== "—" ? ` Checked ${when}.` : "";

  // Primary index-status chip (most specific state wins).
  let indexBadge: JSX.Element | null = null;
  if (pageNoindex) {
    indexBadge = (
      <Chip variant="warning" title={VERIFY_COPY.noindex + checked}>
        Noindex
      </Chip>
    );
  } else if (pageIndexed === true) {
    indexBadge = (
      <Chip variant="good" title={VERIFY_COPY.indexed + checked}>
        Indexed
      </Chip>
    );
  } else if (pageIndexed === false) {
    indexBadge = (
      <Chip variant="bad" title={VERIFY_COPY.notIndexed + checked}>
        Not indexed
      </Chip>
    );
  }

  // Optional live/lost chip (unknown renders nothing).
  let liveChip: JSX.Element | null = null;
  if (linkLive === "live") {
    liveChip = (
      <Chip variant="good" title={VERIFY_COPY.live}>
        Live
      </Chip>
    );
  } else if (linkLive === "lost") {
    liveChip = (
      <Chip variant="bad" title={VERIFY_COPY.lost}>
        Lost
      </Chip>
    );
  }

  // Verified but no displayable status (e.g. only an unknown live check).
  if (indexBadge == null && liveChip == null) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {indexBadge}
      {liveChip}
    </span>
  );
}

const DR_SCALE = 100; // DR is 0..100

/** Right-aligned Domain Rating value with a mini band bar. */
export function DomainRatingCell({ value }: { value?: number }) {
  if (value == null || Number.isNaN(value)) return <span className="text-muted-foreground">—</span>;
  const v = Math.round(value);
  return (
    <div className="flex w-full flex-col items-end gap-0.5">
      <span className="font-medium tabular-nums">{v}</span>
      <BarTip
        className="h-1 w-full max-w-[90px] overflow-hidden rounded-full bg-secondary"
        label={`Domain Rating ${v} of ${DR_SCALE}`}
        tip={{ title: "Domain Rating", rows: [{ label: "DR", value: `${v} of ${DR_SCALE}`, swatchClass: "bg-primary", strong: true }] }}
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${Math.min(100, (v / DR_SCALE) * 100)}%` }}
        />
      </BarTip>
    </div>
  );
}
