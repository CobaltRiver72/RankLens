// Shared bits of the channel cards (Business Profile, AI assistants, cities, phone vs computer): the period switch, "▲ 12% on the
// 28 days before", the "Analytics from …" and "approx." notes, and the small visits / leads list. Plain words: Visits, Stayed, Leads.
import * as React from "react";
import { Note } from "@/components/ui/note";
import { Segmented } from "@/components/ui/segmented";
import { fmtDate } from "@/lib/ui/format";
import { cn, fmtInt, fmtPct } from "@/lib/utils";
import type { Ga4Envelope } from "@/lib/ga4/client";

export type Days = 28 | 90;
export const PERIODS = [
  { value: "28", label: "28 days" },
  { value: "90", label: "90 days" },
] as const;

export function PeriodSwitch({ days, onChange }: { days: Days; onChange: (d: Days) => void }) {
  return <Segmented<"28" | "90"> value={String(days) as "28" | "90"} onChange={(v) => onChange(Number(v) as Days)} options={PERIODS} label="Period" />;
}

/** "▲ 12%" in green, "▼ 8%" in red, "no change", or "—" when there is nothing to compare. */
export function Change({ ratio, className }: { ratio: number | null | undefined; className?: string }) {
  if (ratio == null) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const pct = Math.round(Math.abs(ratio) * 100);
  if (pct === 0) return <span className={cn("text-muted-foreground", className)}>no change</span>;
  return (
    <span className={cn("tabular-nums", ratio > 0 ? "text-good" : "text-bad", className)}>
      {ratio > 0 ? "▲" : "▼"} {pct}%
    </span>
  );
}

/** What to say under a card when the period starts before Analytics does, or some days are approximate. */
export function PeriodNotes({ d }: { d: Ga4Envelope }) {
  const approx = d.approx.length;
  return (
    <>
      {d.range.startsLater && <p className="text-xs text-muted-foreground">Analytics from {fmtDate(d.range.startsLater)}: the days before it are not zero, they are not recorded.</p>}
      {approx > 0 && (
        <p className="text-xs text-muted-foreground" title={d.approx.slice(0, 8).map((a) => `${a.day}: ${a.reasons.join(", ")}`).join("\n")}>
          approx.: {approx} day{approx === 1 ? "" : "s"} in this period are approximate (Google folded, sampled or withheld some rows).
        </p>
      )}
    </>
  );
}

export function leadsWord(d: Ga4Envelope): string {
  return d.leadEvents.length ? `Leads are ${d.leadEvents.slice(0, 3).join(", ")}${d.leadEvents.length > 3 ? ", …" : ""}` : "No event counts as a lead yet (Imports → Analytics → What counts as a lead)";
}

/** One figure with its name, for a card's header row. */
export function Figure({ label, value, meta, title }: { label: string; value: React.ReactNode; meta?: React.ReactNode; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-xl font-semibold tabular-nums">{value}</div>
      {meta && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
    </div>
  );
}

/** A small list of rows: a name, then visits and leads. */
export function MiniList({ rows, nameTitle, empty }: { rows: Array<{ key: string; name: string; sub?: string; visits: number; leads: number }>; nameTitle?: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm">
      <li className="flex items-center gap-3 py-1 text-xs font-medium text-muted-foreground" aria-hidden>
        <span className="min-w-0 flex-1" title={nameTitle}>
          &nbsp;
        </span>
        <span className="w-16 shrink-0 text-right">Visits</span>
        <span className="w-16 shrink-0 text-right">Leads</span>
      </li>
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-3 py-1.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate" title={r.name}>
              {r.name}
            </span>
            {r.sub && <span className="block truncate text-xs text-muted-foreground">{r.sub}</span>}
          </span>
          <span className="w-16 shrink-0 text-right tabular-nums">{fmtInt(r.visits)}</span>
          <span className="w-16 shrink-0 text-right tabular-nums">{fmtInt(r.leads)}</span>
        </li>
      ))}
    </ul>
  );
}

export const pctText = (x: number | null | undefined) => fmtPct(x ?? null, 0);

export function ReadFailed({ message }: { message: string }) {
  return <Note tone="warning">Analytics numbers could not be read. {message}</Note>;
}

/** The card's loading state: the same grey pulse the tables use. */
export function Loading() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading Analytics numbers">
      <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
      <div className="h-3 w-1/5 animate-pulse rounded bg-muted" />
      <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
    </div>
  );
}
