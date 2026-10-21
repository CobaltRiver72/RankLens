// One Analytics number per real page (2026-10-21). Search Console lists `x.com/?utm_source=GBP&utm_medium=Organic` and `x.com/` as two rows,
// but Google Analytics counts the page once (pageJoinKey drops the query string), so both rows showed the same 17 visits and a total
// counted them twice. Of the rows that share one join key, ONE carries the numbers: the row whose URL has no query string, else the one
// with the most impressions. The others say "same page as /". Pure: the app and the tests load it.

import { pageJoinKey, pathOfKey } from "./pageKey.ts";

export interface OwnerRow {
  url: string;
  impressions?: number;
}

const hasQuery = (url: string) => url.split("#")[0].includes("?");

/** Join key → the URL (as listed) that carries the numbers. Only keys shared by two or more rows need an owner; a key with one row is its own. */
export function pageNumberOwners(rows: Iterable<OwnerRow>): Map<string, string> {
  const byKey = new Map<string, OwnerRow[]>();
  for (const r of rows) {
    const k = pageJoinKey(r.url);
    if (!k) continue;
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  const owners = new Map<string, string>();
  for (const [k, list] of byKey) {
    if (list.length < 2) continue;
    const clean = list.filter((r) => !hasQuery(r.url));
    const pool = clean.length ? clean : list;
    // Most impressions; the URL itself breaks a tie so the answer does not depend on the order of the rows.
    const best = [...pool].sort((a, b) => (b.impressions ?? 0) - (a.impressions ?? 0) || a.url.localeCompare(b.url))[0];
    owners.set(k, best.url);
  }
  return owners;
}

/** The URL that carries this row's numbers when it is not this row; null when this row carries them (or shares its page with no one). */
export function sameAsOf(owners: ReadonlyMap<string, string> | undefined, url: string): string | null {
  if (!owners?.size) return null;
  const owner = owners.get(pageJoinKey(url));
  return owner && owner !== url ? owner : null;
}

/** "same page as /" or "same page as /ppf": the owner's path. */
export const samePageText = (owner: string): string => `same page as ${pathOfKey(pageJoinKey(owner))}`;

export const SAME_PAGE_TIP = "Google Analytics counts a page once, with or without a ?query on its address. This address is the same page as the row named here, which carries the numbers, so they are not counted twice.";
