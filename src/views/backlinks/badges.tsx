// ---------------------------------------------------------------------------
// Backlink module — presentational badges & cells.
//
// Purely presentational. Every user-facing string comes from
// "@/lib/backlinks/copy" (never hardcode backlink copy here) — the only
// exception is the Phase 3 verification wording below (VERIFY_COPY), which is
// local until the Verify step lands and promotes it into copy.ts.
//
// Tooltips use Radix (@radix-ui/react-tooltip) via the local <Tip> wrapper,
// styled like the app's popovers (rounded border, bg-popover, shadow-md).
// ---------------------------------------------------------------------------

import type { ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import type { BacklinkTool, GscPresence, LinkBucket } from "@/lib/backlinks/types";
import {
  BUCKET_LABEL,
  BUCKET_VARIANT,
  REL_TOOLTIP,
  TOOL_CHIP,
  bucketTooltip,
  toolAbsentTooltip,
  toolPresentTooltip,
} from "@/lib/backlinks/copy";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Tip as BarTip } from "@/components/charts/BarTip";

/**
 * Lightweight Radix tooltip wrapper. Wraps a single ref-forwarding child
 * (`asChild`) and renders `content` in a portal styled like our popovers.
 */
function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={4}
            className="z-50 max-w-xs rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
          >
            {content}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

/** Present-chip tint per tool: G=primary, A=blue, S=amber, M=violet, D=cyan. */
const TOOL_PRESENT_CLASS: Record<BacklinkTool, string> = {
  gsc: "border-primary/30 bg-primary/10 text-primary",
  ahrefs: "border-blue-500/30 bg-blue-50 text-blue-700",
  semrush: "border-amber-500/30 bg-amber-50 text-amber-700",
  mangools: "border-violet-500/30 bg-violet-50 text-violet-700",
  dataforseo: "border-cyan-500/30 bg-cyan-50 text-cyan-700",
  // Emerald, and deliberately unlike the tool tints: this chip does not mean
  // "a crawler found it", it means "we put it here" — usually because nothing has
  // indexed it yet.
  manual: "border-emerald-500/30 bg-emerald-50 text-emerald-700",
};

/** A single tool-presence chip (present = filled tint, absent = dashed ghost). */
function ToolChip({ tool, present, asOf }: { tool: BacklinkTool; present: boolean; asOf?: string }) {
  return (
    <Tip content={present ? toolPresentTooltip(tool, asOf) : toolAbsentTooltip(tool)}>
      <span
        className={cn(
          "inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold",
          present
            ? TOOL_PRESENT_CLASS[tool]
            : "border-dashed border-border bg-transparent text-muted-foreground",
        )}
      >
        {TOOL_CHIP[tool]}
      </span>
    </Tip>
  );
}

/** Fixed-order tool chips: G A S M D. inMangools/inDataforseo are optional so older callers
 *  (e.g. domain-only surfaces) still compile; absent → dashed ghost chip. */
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
  return (
    <div className="flex items-center gap-1">
      <ToolChip tool="gsc" present={gsc !== "none"} asOf={gscAsOf} />
      <ToolChip tool="ahrefs" present={inAhrefs} asOf={ahrefsAsOf} />
      <ToolChip tool="semrush" present={inSemrush} asOf={semrushAsOf} />
      <ToolChip tool="mangools" present={inMangools} asOf={mangoolsAsOf} />
      <ToolChip tool="dataforseo" present={inDataforseo} asOf={dataforseoAsOf} />
    </div>
  );
}

/**
 * rel badge. Precedence: mixed → sponsored → ugc → nofollow → dofollow.
 * Dofollow renders as subtle muted text (no strong badge).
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
  if (mixed) {
    return (
      <Tip content={REL_TOOLTIP.mixed}>
        <Badge variant="secondary">Mixed</Badge>
      </Tip>
    );
  }
  if (sponsored) {
    return (
      <Tip content={REL_TOOLTIP.sponsored}>
        <Badge variant="warning">Sponsored</Badge>
      </Tip>
    );
  }
  if (ugc) {
    return (
      <Tip content={REL_TOOLTIP.ugc}>
        <Badge variant="warning">UGC</Badge>
      </Tip>
    );
  }
  if (nofollow) {
    return (
      <Tip content={REL_TOOLTIP.nofollow}>
        <Badge variant="muted">Nofollow</Badge>
      </Tip>
    );
  }
  return (
    <Tip content={REL_TOOLTIP.dofollow}>
      <span className="text-xs text-muted-foreground">Dofollow</span>
    </Tip>
  );
}

/** Classification (presence/verification bucket) badge. */
export function ClassificationBadge({ bucket, gsc }: { bucket: LinkBucket; gsc: GscPresence }) {
  return (
    <Tip content={bucketTooltip(bucket, gsc)}>
      <Badge variant={BUCKET_VARIANT[bucket]}>{BUCKET_LABEL[bucket]}</Badge>
    </Tip>
  );
}

/**
 * Phase 3 verification wording, kept local until the Verify step promotes it
 * into copy.ts. "Not indexed" here is a VERIFIED page-index result (allowed by
 * the copy rules), never mere absence from a GSC export.
 */
const VERIFY_COPY = {
  never: "Verification runs in the Verify step (Phase 3).",
  indexed: "The linking page is indexed in Google (verified).",
  notIndexed: "The linking page was not found in Google (verified).",
  noindex: "The linking page carries a noindex directive (verified).",
  live: "The link was found live on the page at last check.",
  lost: "The link was not found on the page at last check.",
} as const;

/** Format a verification timestamp (epoch ms) as a short local date. */
function formatVerifiedAt(verifiedAt?: number): string | null {
  if (verifiedAt == null) return null;
  const d = new Date(verifiedAt);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Verification status. Forward-compatible for Phase 3: display-only, fetches
 * nothing. Shows the page-index result plus an optional live/lost chip.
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
  // Never verified: nothing to show but the Phase 3 hint.
  if (verifiedAt == null && pageIndexed == null) {
    return (
      <Tip content={VERIFY_COPY.never}>
        <span className="text-muted-foreground">—</span>
      </Tip>
    );
  }

  const when = formatVerifiedAt(verifiedAt);

  // Primary index-status badge (most specific state wins).
  let indexBadge: JSX.Element | null = null;
  if (pageNoindex) {
    indexBadge = (
      <Tip content={VERIFY_COPY.noindex}>
        <Badge variant="warning">Noindex</Badge>
      </Tip>
    );
  } else if (pageIndexed === true) {
    indexBadge = (
      <Tip content={when ? `${VERIFY_COPY.indexed} Checked ${when}.` : VERIFY_COPY.indexed}>
        <Badge variant="success">{when ? `Indexed ✓ · ${when}` : "Indexed ✓"}</Badge>
      </Tip>
    );
  } else if (pageIndexed === false) {
    indexBadge = (
      <Tip content={VERIFY_COPY.notIndexed}>
        <Badge variant="danger">Not indexed</Badge>
      </Tip>
    );
  }

  // Optional live/lost chip (unknown renders nothing).
  let liveChip: JSX.Element | null = null;
  if (linkLive === "live") {
    liveChip = (
      <Tip content={VERIFY_COPY.live}>
        <span className="inline-flex items-center rounded-full border border-transparent bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
          Live
        </span>
      </Tip>
    );
  } else if (linkLive === "lost") {
    liveChip = (
      <Tip content={VERIFY_COPY.lost}>
        <span className="inline-flex items-center rounded-full border border-transparent bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">
          Lost
        </span>
      </Tip>
    );
  }

  // Verified but no displayable status (e.g. only an unknown live check).
  if (indexBadge == null && liveChip == null) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <span className="inline-flex items-center gap-1">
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
