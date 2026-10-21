// What Local → Profile says about the client's own listing in words: the saved opening hours (as on the Client page) in runs of days, and the
// categories (saved ones first, then what Google showed). Pure: the screen and its test load it.

import { WEEKDAYS, type DayHours } from "../client/types";

const DAYS = WEEKDAYS;
const SHORT = (d: string) => d.slice(0, 3);

/** "09:00" → "9:00 AM": the hours as people say them. */
export function clock12(t: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  if (!m) return t ?? "";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** The saved hours in runs of days with the same hours: "Mon–Fri 9:00 AM–5:00 PM", "Sat Closed". Days not saved are left out; none saved → []. */
export function hoursLines(hours: readonly DayHours[] | null | undefined): string[] {
  const list = Array.isArray(hours) ? hours : [];
  const text = new Map<string, string>();
  for (const d of DAYS) {
    const h = list.find((x) => x?.day === d);
    if (!h) continue;
    text.set(d, h.closed ? "Closed" : h.opens && h.closes ? `${clock12(h.opens)}–${clock12(h.closes)}` : "");
  }
  const lines: string[] = [];
  let i = 0;
  while (i < DAYS.length) {
    const t = text.get(DAYS[i]);
    if (!t) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < DAYS.length && text.get(DAYS[j + 1]) === t) j++;
    lines.push(`${i === j ? SHORT(DAYS[i]) : `${SHORT(DAYS[i])}–${SHORT(DAYS[j])}`} ${t}`);
    i = j + 1;
  }
  return lines;
}

/** The category lists to show: the saved ones from the Client page, else what Google showed (the listing's own primary and additional). */
export function categoryLists(saved: { primary?: string | null; additional?: readonly string[] | null }, google: { primary?: string | null; additional?: readonly string[] | null }) {
  const primary = saved.primary?.trim() || google.primary?.trim() || null;
  const from = saved.primary?.trim() ? "saved" : primary ? "google" : null;
  const seen = new Set<string>(primary ? [primary.toLowerCase()] : []);
  const additional: string[] = [];
  for (const c of [...(saved.additional ?? []), ...(google.additional ?? [])]) {
    const t = String(c ?? "").trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      additional.push(t);
    }
  }
  return { primary, additional, from } as const;
}
