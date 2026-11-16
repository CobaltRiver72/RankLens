// ---------------------------------------------------------------------------
// FIX 23 part A: which map grids a monthly client report draws ("Selection 1", Kalraj's decision, Nov 2026).
//
//  1. The keywords are the client's SCHEDULED grid keywords (project.mapGrid, gridSchedule). A keyword not on the schedule is never drawn by
//     default, even when it was scanned in the month. (A report's SAVED selection still wins: pickGridPairs applies it.)
//  2. For each scheduled keyword the scan read for the month is that month's SCHEDULED scan, status "done". With none, the newest finished
//     one-off (manual / claude) scan of the month on the SAME size and spacing as the scheduled config. With neither the keyword is left out.
//  3. Partial scans never count. BrightLocal imports never count.
//  4. The FIX 21 rules stay (newerScan's broken-batch exception; hiddenGridsOf in local.ts).
//  5. A grid whose keyword is the shop's own name is never drawn (brandGrid), saved selection or not.
//
// Pure: the server, the MCP and scripts/fix23-brand-grids.mjs load it.
// ---------------------------------------------------------------------------

import { approvedNames, normalizeIdentity, type IdentityInput } from "../identity/classifier.ts";
import { gridSchedule, keywordGridOf, type MapGridSetting } from "../grid/schedule.ts";

/** What a report needs to know about the client to choose grids. */
export interface GridRules {
  /** Every scheduled grid keyword with the size and spacing of its scheduled grid. */
  scheduled: { keyword: string; size: number; spacingMiles: number }[];
  /** The shop's approved names and aliases (approvedNames), normalised. */
  names: string[];
  /** The client's cities (a keyword that is only a city is never the shop's name). */
  cities?: string[];
}

/** Words that name a kind of work or a kind of shop, never a shop on their own ("tint pros", "car care", "auto"). */
const GENERIC = new Set(
  "auto automotive car cars truck trucks detail detailing detailer detailers customs custom window windows tint tinting tints film films ppf wrap wraps vinyl ceramic coating coatings paint protection care wash pros pro shop shops studio studios services service spa and the of llc inc co company collision repair center centre mobile".split(" "),
);

const words = (s: string) => normalizeIdentity(s).split(" ").filter(Boolean);
const hasPhrase = (hay: string[], needle: string[]) => {
  if (!needle.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, j) => hay[i + j] === w)) return true;
  return false;
};

/**
 * Is this grid keyword the shop's OWN name (Precision Auto Styling: "precision auto styling", "precision auto", "precision")?
 * Brand when (a) the keyword contains a whole approved name or alias as whole words, or (b) the whole keyword is a leading word-prefix of an approved name and holds at
 * least one word that is not a generic trade word. A product brand ("xpel", "ceramic pro") or a name's generic / city words alone ("car care near me") is not the shop's name.
 */
export function brandGrid(keyword: string, names: readonly string[], cities: readonly string[] = []): boolean {
  const kw = words(keyword);
  if (!kw.length) return false;
  const cityKeys = new Set(cities.map((c) => normalizeIdentity(c)));
  for (const raw of names) {
    const n = words(raw);
    if (!n.length) continue;
    if (hasPhrase(kw, n)) return true;
    if (kw.length < n.length && kw.every((w, i) => n[i] === w) && kw.some((w) => !GENERIC.has(w)) && !cityKeys.has(kw.join(" "))) return true;
  }
  return false;
}

/** The client's approved names from a project record (the same vocabulary the identity classifier uses). */
export const brandNamesOf = (p: IdentityInput | null | undefined): string[] => approvedNames(p ?? {});

/** The rules for one project record. */
export function gridRulesOf(p: (IdentityInput & { mapGrid?: MapGridSetting | null; cities?: readonly string[] }) | null | undefined): GridRules {
  return {
    scheduled: gridSchedule(p?.mapGrid).map((s) => {
      const g = keywordGridOf(p?.mapGrid, s.keyword);
      return { keyword: s.keyword, size: g.size, spacingMiles: g.spacingMiles };
    }),
    names: brandNamesOf(p),
    cities: [...(p?.cities ?? [])],
  };
}
