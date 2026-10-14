import { cn } from "@/lib/utils";

/**
 * How far a rank moved since the check before (docs/DESIGN-SYSTEM.md §3.4): "▲3" in the good colour when it went up that many places,
 * "▼2" in the bad colour when it fell. `places` is positive for a better rank (lower number): before − now. Nothing when it did not move.
 * The one marker for every rank move: SERP Tracker, SERP Explorer, Local, Competitors.
 */
export function MoveMark({ places, className }: { places: number | null | undefined; className?: string }) {
  if (!places || !Number.isFinite(places)) return null;
  const up = places > 0;
  return (
    <span
      className={cn("ml-0.5 text-[11px] tabular-nums", up ? "text-good" : "text-bad", className)}
      title={`${up ? "Up" : "Down"} ${Math.abs(places)} place${Math.abs(places) === 1 ? "" : "s"} since the check before`}
    >
      {up ? `▲${places}` : `▼${-places}`}
    </span>
  );
}
