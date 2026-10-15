// Filters and paging for the change Log (kind, who, a date range in the owner's zone, words). Pure.

import { startOfDayMs } from "../ui/format.ts";
import type { ChangeEntry, ChangeFilter } from "./types.ts";

const norm = (s: string) => s.toLowerCase();

/** The text a search looks in: the title, the detail, who, and every changed field. */
export function entryText(e: ChangeEntry): string {
  return norm([e.title, e.detail ?? "", e.whoDetail ?? "", ...(e.items ?? []), ...(e.changes ?? []).map((c) => `${c.label} ${c.from} ${c.to}`)].join(" "));
}

/** Entries that pass the filter, order kept. A date range is whole days in the owner's zone: `from` the start of that day, `to` the end of that day. */
export function filterEntries(entries: readonly ChangeEntry[], f: ChangeFilter, tz?: string): ChangeEntry[] {
  const fromMs = f.from ? startOfDayMs(f.from, tz) : null;
  // The end of a day is the start of the next one (a day-only entry is noon UTC of its day).
  const toMs = f.to ? startOfDayMs(nextDay(f.to), tz) : null;
  const words = (f.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (f.kind && f.kind !== "all" && e.kind !== f.kind) return false;
    if (f.who && f.who !== "all" && e.who !== f.who) return false;
    // A day-only entry belongs to its day wherever the zone is.
    const at = e.dayOnly ? dayOnlyMs(e.at, tz) : e.at;
    if (fromMs != null && at < fromMs) return false;
    if (toMs != null && at >= toMs) return false;
    if (words.length) {
      const t = entryText(e);
      if (!words.every((w) => t.includes(w))) return false;
    }
    return true;
  });
}

/** A day-only entry sits at noon UTC of its day; for a range check it counts from the first moment of that day in the zone. */
function dayOnlyMs(at: number, tz?: string): number {
  return startOfDayMs(new Date(at).toISOString().slice(0, 10), tz);
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** How many entries of each kind and who (for the counts beside the filters). */
export function countBy(entries: readonly ChangeEntry[]): { kind: Record<string, number>; who: Record<string, number> } {
  const kind: Record<string, number> = {};
  const who: Record<string, number> = {};
  for (const e of entries) {
    kind[e.kind] = (kind[e.kind] ?? 0) + 1;
    who[e.who] = (who[e.who] ?? 0) + 1;
  }
  return { kind, who };
}

/** The cursor that continues after an entry: "<at>~<id>". */
export const cursorOfEntry = (e: ChangeEntry): string => `${e.at}~${e.id}`;

/** One page, newest first (ties by id), after a cursor from a previous page. `next` is absent on the last page. */
export function pageEntries(entries: readonly ChangeEntry[], o: { limit?: number; cursor?: string | null } = {}): { page: ChangeEntry[]; next?: string; total: number } {
  const limit = Math.min(Math.max(1, Math.floor(o.limit ?? 100)), 500);
  let start = 0;
  if (o.cursor) {
    const i = o.cursor.indexOf("~");
    const at = Number(o.cursor.slice(0, i));
    const id = o.cursor.slice(i + 1);
    if (i > 0 && Number.isFinite(at)) {
      // The first entry strictly after the cursor in (at desc, id asc) order.
      start = entries.findIndex((e) => e.at < at || (e.at === at && e.id > id));
      if (start < 0) start = entries.length;
    }
  }
  const page = entries.slice(start, start + limit);
  return { page, ...(start + limit < entries.length ? { next: cursorOfEntry(page[page.length - 1]) } : {}), total: entries.length };
}
