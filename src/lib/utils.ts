import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Format an integer with thousands separators. */
export function fmtInt(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return Math.round(n).toLocaleString();
}

/** Format a 0..1 ratio as a percentage string. */
export function fmtPct(ratio: number | null | undefined, digits = 1): string {
  if (ratio == null || Number.isNaN(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

/**
 * Format an average position (1-based). Anything below 1 is "no position" —
 * an import coerces an unreadable cell to 0, and Search Console never reports
 * one below 1 — so it prints as a dash, not "0.0".
 */
export function fmtPos(pos: number | null | undefined): string {
  if (pos == null || !Number.isFinite(pos) || pos < 1) return "—";
  return pos.toFixed(1);
}

/** Searchable text for a page URL: drop the origin, turn separators into spaces. */
export function pageSearchText(url: string): string {
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  return `${path} ${path.replace(/[-_/.]+/g, " ")}`.trim();
}

/**
 * Normalize a Pages search query so a pasted FULL URL matches the same way a
 * slug does: strip the scheme + host down to the path. Plain text is unchanged.
 */
export function pageSearchQuery(input: string): string {
  const t = input.trim();
  if (/^https?:\/\//i.test(t)) return pageSearchText(t);
  // bare "host.com/path" (no scheme)
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(t)) return pageSearchText(`https://${t}`);
  return t;
}

/** Position color band: green <=3, blue 4-10, amber 11-20, red 20+. */
export function positionBand(pos: number | null | undefined): "top" | "good" | "mid" | "low" {
  // Below 1 is a missing position (see fmtPos), which used to band as "Top 3".
  if (pos == null || !Number.isFinite(pos) || pos < 1) return "low";
  if (pos <= 3) return "top";
  if (pos <= 10) return "good";
  if (pos <= 20) return "mid";
  return "low";
}

export const POSITION_BAND_CLASSES: Record<
  ReturnType<typeof positionBand>,
  { text: string; bg: string; dot: string; label: string }
> = {
  top: { text: "text-emerald-700", bg: "bg-emerald-50", dot: "bg-emerald-500", label: "Top 3" },
  good: { text: "text-blue-700", bg: "bg-blue-50", dot: "bg-blue-500", label: "Page 1" },
  mid: { text: "text-amber-700", bg: "bg-amber-50", dot: "bg-amber-500", label: "Page 2" },
  low: { text: "text-red-700", bg: "bg-red-50", dot: "bg-red-500", label: "Beyond" },
};
