// Small shared pieces for the screens that show Analytics numbers: the words, the notes under a table or card, and the number formats.
// Plain words (docs/GA4-PLAN.md §9): Visits, Stayed, Leads, Lead rate; the GA4 term goes in the hover.

import * as React from "react";
import type { Ga4ApproxDay, Ga4Range } from "@/lib/ga4/client";
import { fmtDate } from "@/lib/ui/format";
import { fmtInt, fmtPct } from "@/lib/utils";

export const GA4_WORDS = {
  visits: { label: "Visits", tip: "Visits from Google search (sessions in Google Analytics)." },
  stayed: { label: "Stayed", tip: "Share of visits that stayed and looked around (engaged sessions in Google Analytics)." },
  leads: { label: "Leads", tip: "Calls, forms, quotes and bookings from Google visits (the events chosen as leads in Imports; key events in Google Analytics). A visit that calls and sends a form is two." },
  leadRate: { label: "Lead rate", tip: "Leads per visit from Google." },
} as const;

const REASON: Record<string, string> = { "other-row": "Google folded some rare rows into “other”", sampled: "Google sampled the data", thresholded: "Google withheld small counts" };

/** "approx." with the reasons on hover, for a number built on days Google flagged. */
export function approxTip(days: readonly Ga4ApproxDay[]): string {
  const reasons = [...new Set(days.flatMap((d) => d.reasons))].map((r) => REASON[r] ?? r);
  return `${days.length} day${days.length === 1 ? "" : "s"} in this period are approximate: ${reasons.join("; ")}.`;
}

/** One line under a table or card: where Analytics starts inside the period, and the approximate days. Null when there is nothing to say. */
export function Ga4Fine({ range, approx, className }: { range?: Ga4Range | null; approx?: readonly Ga4ApproxDay[]; className?: string }) {
  const bits: React.ReactNode[] = [];
  if (range?.startsLater) bits.push(<span key="from">Analytics from {fmtDate(range.startsLater)}: visits and leads count from that day.</span>);
  if (range?.endsEarlier) bits.push(<span key="to">Analytics numbers end {fmtDate(range.endsEarlier)}.</span>);
  if (approx?.length)
    bits.push(
      <span key="approx" title={approxTip(approx)}>
        Some days are approx.
      </span>,
    );
  if (!bits.length) return null;
  return (
    <p className={className ?? "text-xs text-muted-foreground"}>
      {bits.map((b, i) => (
        <React.Fragment key={i}>
          {i > 0 ? " " : null}
          {b}
        </React.Fragment>
      ))}
    </p>
  );
}

/** A lead rate: one decimal under 10%, none above ("4.2%", "12%"). */
export function fmtRate(r: number | null | undefined): string {
  if (r == null || !Number.isFinite(r)) return "—";
  return r >= 0.1 ? fmtPct(r, 0) : fmtPct(r, 1);
}

/** Visits, leads: whole numbers with thousands separators. */
export const fmtCount = fmtInt;
