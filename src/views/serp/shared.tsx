// ---------------------------------------------------------------------------
// SERP Explorer — the small parts its tables, cards and sheets share: how a check's time is written, the place and device a list says
// once above it (docs/DESIGN-SYSTEM.md §3.4: show only what differs), and a hook that tells a table whether it fits its box.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Monitor, Smartphone } from "lucide-react";
import { cn } from "@/lib/utils";
import { ICON } from "@/lib/ui/sizes";
import { fmtDateTime, fmtTime as zoneTime } from "@/lib/ui/format";

/** The device in plain words, lower case ("computer", "phone"). */
export const deviceWord = (d: string): string => (d === "mobile" ? "phone" : "computer");

/** "3:42 PM PDT": the time of day of a check in the owner's time zone, with its label (fmtDate gives the day only, and two checks can share a day). */
export const fmtTime = (ms: number): string => zoneTime(ms);

/** "Thu 15 Oct, 3:42 PM PDT". */
export const fmtWhen = (ms: number): string => fmtDateTime(ms);

export { commonSearch, placeWords, rowSays, type CommonSearch } from "@/lib/serp/where";
import { placeWords, rowSays, type CommonSearch } from "@/lib/serp/where";

/** "Computer" / "Phone", with its icon: the part of a row's second line that tells a search from its twin on the other device. */
export function DeviceMark({ device, className }: { device: string; className?: string }) {
  const Icon = device === "mobile" ? Smartphone : Monitor;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium leading-tight text-foreground/80", className)}>
      <Icon className={ICON.chip} aria-hidden />
      {device === "mobile" ? "Phone" : "Computer"}
    </span>
  );
}

/**
 * The second line of a search's cell: its device (always first, never cut off) and its place, each only when it varies across the list.
 * Nothing at all when the list shares both (the note above the list says them once).
 */
export function WhereLine({ search, common, className }: { search: { place: string; device: string }; common: CommonSearch | null; className?: string }) {
  const says = rowSays(common);
  if (!says.place && !says.device) return null;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground", className)} title={`${placeWords(search.place)} · ${deviceWord(search.device)}`}>
      {says.device && <DeviceMark device={search.device} />}
      {says.place && <span className="min-w-0 truncate">{placeWords(search.place)}</span>}
    </div>
  );
}

/** The one line above a list: the place and device every search shares; the rest say it themselves. */
export function CommonNote({ common }: { common: CommonSearch | null }) {
  if (!common || (!common.samePlace && !common.sameDevice)) return null;
  const place = <span className="font-medium text-foreground">{placeWords(common.place)}</span>;
  return (
    <p className="text-xs text-muted-foreground">
      {common.samePlace && common.sameDevice ? (
        <>All checked in {place} on a {deviceWord(common.device)}.</>
      ) : common.samePlace ? (
        <>All checked in {place}; each line says its device.</>
      ) : (
        <>All checked on a {deviceWord(common.device)}; each line says its place.</>
      )}
    </p>
  );
}

/**
 * Whether the box it is put on is at least `needPx` wide, kept current. A table that would scroll sideways in its box is drawn as
 * cards instead (§3.6), whether the box is a page or a side sheet. `null` until the box has been measured.
 *
 *   const [boxRef, fits] = useFits(920);
 *   <div ref={boxRef}>{fits === null ? null : fits ? <table/> : <cards/>}</div>
 */
export function useFits(needPx: number): [(el: HTMLElement | null) => void, boolean | null] {
  const [el, setEl] = React.useState<HTMLElement | null>(null);
  const [width, setWidth] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w != null) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width == null ? null : width >= needPx];
}
