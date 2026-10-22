// ---------------------------------------------------------------------------
// Backlink module — user-facing copy, centralized.
//
// WHY THIS FILE EXISTS: the GSC-sampling nuance appears in ~8 surfaces (tool
// chips, classification badges, the overlap footnote, cap badges, CSV exports,
// the client report). If the wording drifts, the tool starts implying "Google
// doesn't count this link" from mere absence in an export — which is wrong.
//
// TWO HARD RULES (a test scans produced labels for violations):
//   1. The phrase "not indexed" may ONLY describe a verified page-index check.
//      Unverified absence from GSC is always "not in the GSC export".
//   2. Nofollow links DO appear in GSC's Links report — never claim otherwise.
// ---------------------------------------------------------------------------

import type { BacklinkTool, LinkBucket, GscPresence } from "./types";

export const TOOL_LABEL: Record<BacklinkTool, string> = {
  gsc: "Google Search Console",
  ahrefs: "Ahrefs",
  semrush: "Semrush",
  mangools: "Mangools",
  dataforseo: "DataForSEO",
  manual: "Added by hand",
};

export const TOOL_SHORT: Record<BacklinkTool, string> = {
  gsc: "GSC",
  ahrefs: "Ahrefs",
  semrush: "Semrush",
  mangools: "Mangools",
  dataforseo: "DataForSEO",
  manual: "Manual",
};

/** The tool's plain name in a hover or a screen-reader label ("Search Console", not "Google Search Console"). */
export const TOOL_PLAIN: Record<BacklinkTool, string> = {
  gsc: "Search Console",
  ahrefs: "Ahrefs",
  semrush: "Semrush",
  mangools: "Mangools",
  dataforseo: "DataForSEO",
  manual: "Added by hand",
};

/**
 * The hover and the screen-reader label of one G·A·S·M·D chip: "Found by Ahrefs on 3 Oct 2026" or "Not in Ahrefs".
 * `when` is the tool's data day already formatted ("3 Oct 2026"), or empty when it is not known.
 * Search Console's "not in" carries the sampling note (rule 1 at the top of this file): its link reports are samples, so
 * absence there says nothing about Google.
 */
export function toolChipLabel(tool: BacklinkTool, present: boolean, when?: string): string {
  const name = TOOL_PLAIN[tool];
  if (present) return when ? `Found by ${name} on ${when}` : `Found by ${name}`;
  if (tool === "gsc") return "Not in Search Console (it samples its link reports, so this does not mean Google ignores the link)";
  return `Not in ${name}`;
}

/** Single-letter chip in the Tools column. */
export const TOOL_CHIP: Record<BacklinkTool, string> = {
  gsc: "G",
  ahrefs: "A",
  semrush: "S",
  mangools: "M",
  dataforseo: "D",
  // "+" rather than a letter: the other letters name a tool that found the link,
  // and this one means a person put it there.
  manual: "+",
};

/** Short label shown on the classification badge. */
export const BUCKET_LABEL: Record<LinkBucket, string> = {
  confirmed: "Confirmed",
  "gsc-only": "GSC only",
  "crawler-unverified": "Not in GSC export",
  "crawler-indexed": "Indexed · not in GSC export",
  "crawler-not-indexed": "Linking page not indexed",
};

/** Badge variant (maps to ui/badge.tsx cva variants). */
export const BUCKET_VARIANT: Record<LinkBucket, "success" | "default" | "warning" | "danger" | "muted"> = {
  confirmed: "success",
  "gsc-only": "default",
  "crawler-unverified": "warning",
  "crawler-indexed": "default",
  "crawler-not-indexed": "danger",
};

/**
 * Evidence-teaching tooltip for a link's bucket. `gsc` distinguishes url-level
 * vs domain-level confirmation. Never produces "not indexed" outside the two
 * verified buckets.
 */
export function bucketTooltip(bucket: LinkBucket, gsc: GscPresence): string {
  switch (bucket) {
    case "confirmed":
      return gsc === "url"
        ? "Found in the GSC export and in a crawler tool. Google has crawled this page's link."
        : "GSC acknowledged this site (domain-level); the specific page match is inferred. Also found in a crawler tool.";
    case "gsc-only":
      return gsc === "url"
        ? "In the GSC export but not in Ahrefs/Semrush — their crawlers missed it."
        : "GSC acknowledged this site (domain-level) but no crawler tool has the link.";
    case "crawler-indexed":
      return "The linking page is indexed in Google (verified), so Google can see this link. GSC's export is a sample — absence there is normal.";
    case "crawler-not-indexed":
      return "The linking page was not found in Google (verified) — this link is likely invisible to Google. Candidate for the Action Queue.";
    case "crawler-unverified":
    default:
      return "Not in the GSC export — index status unknown. GSC samples its link reports, so absence is not proof. Run verification to find out.";
  }
}

/** Tool-presence chip tooltips. */
export function toolPresentTooltip(tool: BacklinkTool, asOf?: string): string {
  const when = asOf ? ` (as of ${asOf})` : "";
  // DataForSEO arrives by API pull, not a file export.
  if (tool === "dataforseo") return `Found by the ${TOOL_LABEL[tool]} backlinks API${when}.`;
  return `Found in the ${TOOL_LABEL[tool]} export${when}.`;
}

export function toolAbsentTooltip(tool: BacklinkTool): string {
  if (tool === "gsc") {
    return "Not in the GSC Links export. GSC samples and truncates its link reports — this does NOT mean Google ignores the link.";
  }
  if (tool === "dataforseo") return `Not in the ${TOOL_LABEL[tool]} pull — ${TOOL_LABEL[tool]} may not have crawled this page.`;
  return `Not in the ${TOOL_LABEL[tool]} export — ${TOOL_LABEL[tool]} may not have crawled this page.`;
}

/** rel badge tooltips. */
export const REL_TOOLTIP = {
  dofollow: "No rel restrictions — can pass ranking signals.",
  nofollow:
    "rel=nofollow — Google treats it as a hint. Nofollow links can and do appear in GSC's Links report.",
  ugc: "rel=ugc — user-generated content (comments, forum posts, profiles).",
  sponsored: "rel=sponsored — a paid/advertising placement marker.",
  mixed: "Tools reported different rel values for this link — open the row to compare.",
} as const;

/** Cap-badge copy, per report family. */
export function capBadge(reportType: string): { label: string; tooltip: string } | null {
  if (reportType === "gsc_top_linking_sites" || reportType === "gsc_top_target_pages" || reportType === "gsc_top_linking_text") {
    return {
      label: "capped at 1,000 rows",
      tooltip:
        "GSC's table downloads cap at 1,000 rows and are a sample. A link missing here is 'not in the export' — not proof Google ignores it.",
    };
  }
  if (reportType === "gsc_latest_links" || reportType === "gsc_sample_links") {
    return {
      label: "capped at 100,000 rows",
      tooltip:
        "GSC's link exports cap at 100,000 rows and are still a sample. Absence is 'not in the export', not proof Google ignores the link.",
    };
  }
  return null;
}

/** The always-visible footnote under the overlap visual + in the client report. */
export const SAMPLING_FOOTNOTE =
  "GSC's link exports are samples (table downloads cap at 1,000 rows; link exports at 100,000). A link missing from the GSC set is 'not in the export' — it does NOT mean Google ignores it.";

/** Notice shown when only crawler tools are imported (no GSC yet). */
export const NO_GSC_NOTICE =
  "No GSC Links export imported yet — every crawler link shows as 'not in GSC export'. Import your GSC Links exports to reconcile.";
