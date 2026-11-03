// ---------------------------------------------------------------------------
// SERP Explorer — the small parts its tables, cards and sheets share: how a check's time is written, the place and device a list says
// once above it (docs/DESIGN-SYSTEM.md §3.4: show only what differs), and a hook that tells a table whether it fits its box.
// ---------------------------------------------------------------------------

import * as React from "react";
import { fmtDateTime, fmtTime as zoneTime } from "@/lib/ui/format";

/** The device in plain words, lower case ("computer", "phone"). */
export const deviceWord = (d: string): string => (d === "mobile" ? "phone" : "computer");

/** "3:42 PM PDT": the time of day of a check in the owner's time zone, with its label (fmtDate gives the day only, and two checks can share a day). */
export const fmtTime = (ms: number): string => zoneTime(ms);

/** "Thu 15 Oct, 3:42 PM PDT". */
export const fmtWhen = (ms: number): string => fmtDateTime(ms);

/** The place and device the most searches of a list were checked in. `all` is true when every one was. */
export interface CommonSearch {
  place: string;
  device: string;
  all: boolean;
}

const searchKey = (a: { place: string; device: string }) => `${a.place.trim().toLowerCase()}|${a.device}`;

/**
 * The place and device most of a list was checked in, to say once above it so a row speaks only when it differs. Nothing for a list of
 * one (there is nothing to share) or when no place and device covers at least half of it.
 */
export function commonSearch(items: readonly { place: string; device: string }[]): CommonSearch | null {
  if (items.length < 2) return null;
  const count = new Map<string, number>();
  let best: { place: string; device: string } | null = null;
  let bestN = 0;
  for (const it of items) {
    const k = searchKey(it);
    const n = (count.get(k) ?? 0) + 1;
    count.set(k, n);
    if (n > bestN) {
      best = it;
      bestN = n;
    }
  }
  if (!best || bestN * 2 < items.length) return null;
  return { place: best.place, device: best.device, all: bestN === items.length };
}

/** Whether a row's own place and device are the ones said above the list (so it need not say them). */
// Only when EVERY row shares it: in a mixed list a row without a label read as a duplicate of its labelled twin ("car wrap fresno" on a phone
// and on a computer, 2026-11-03), so then every row says its own place and device.
export const isCommon = (c: CommonSearch | null, it: { place: string; device: string }): boolean => !!c && c.all && searchKey(c) === searchKey(it);

/** The one line above a list: where most of it was checked. */
export function CommonNote({ common }: { common: CommonSearch | null }) {
  if (!common) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {common.all ? "All" : "Most"} checked in <span className="font-medium text-foreground">{common.place}</span> on a {deviceWord(common.device)}
      {common.all ? "." : "; each line says where and on which device it was checked."}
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
