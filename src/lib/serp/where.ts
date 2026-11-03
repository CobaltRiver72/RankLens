// Where a list of Google searches was checked, in the words a row uses (SERP Explorer, docs/DESIGN-SYSTEM.md §3.4: show only what differs).
// Pure: the app and the tests load it.

/**
 * What a list of searches has in common, each part on its own: the place every one was checked in (`samePlace`) and the device every one
 * was checked on (`sameDevice`). `place` and `device` are the most common ones. Rows say only the part that VARIES, and then every row
 * says it: in a list of a computer and a phone of the same search, an unlabelled row read as a duplicate of its labelled twin
 * (2026-11-03). `all` is true when both are shared.
 */
export interface CommonSearch {
  place: string;
  device: string;
  all: boolean;
  samePlace: boolean;
  sameDevice: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

const mostCommon = (xs: readonly string[]): string => {
  const n = new Map<string, number>();
  let best = xs[0] ?? "";
  for (const x of xs) {
    const c = (n.get(x) ?? 0) + 1;
    n.set(x, c);
    if (c > (n.get(best) ?? 0)) best = x;
  }
  return best;
};

/** Nothing for a list of one (there is nothing to share). */
export function commonSearch(items: readonly { place: string; device: string }[]): CommonSearch | null {
  if (items.length < 2) return null;
  const samePlace = items.every((it) => norm(it.place) === norm(items[0].place));
  const sameDevice = items.every((it) => it.device === items[0].device);
  return { place: mostCommon(items.map((it) => it.place)), device: mostCommon(items.map((it) => it.device)), all: samePlace && sameDevice, samePlace, sameDevice };
}

/** Which of its place and device a row has to say itself: the parts that vary across the list (all of them when there is no list to share). */
export const rowSays = (c: CommonSearch | null): { place: boolean; device: boolean } => ({ place: !c || !c.samePlace, device: !c || !c.sameDevice });

/** "Fresno,California,United States" as people say it: "Fresno, California" (the country is left off when it is the United States). */
export const placeWords = (place: string): string => {
  const parts = place.split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1 && /^(united states|usa|us)$/i.test(parts[parts.length - 1])) parts.pop();
  return parts.join(", ") || place;
};
