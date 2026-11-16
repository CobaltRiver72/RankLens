// ---------------------------------------------------------------------------
// ONE model for what goes into a report: a per-SECTION selection (the section's data choices) plus text overrides.
//
//   Selection = { <sectionId>: SectionSelection }
//   SectionSelection = {
//     include / exclude / pin / limit   which items (keywords, platforms, work items, ...) are shown, shown first, how many
//     devices                           "desktop" and/or "mobile" (rankings)
//     compare                           the section's comparison: { vs: "previous-month" | "start" | "year-ago" } or { before, after } as days
//     items                             PER ITEM choices, keyed by the item (a keyword): { before, after } days for rankings, { before, after } scan ids for the map grid.
//                                       The section's compare applies to rows with no choice of their own.
//     size                              the map grid pictures' size
//     text                              { intro } replaces the section's built intro; null puts the built one back
//   }
//
// Stored per client (defaults, in the preferences) and per draft (overrides); `mergeSelection` lays the draft's over the client's. Nothing is deleted: an item is
// excluded, an override is cleared. Choices are validated against what exists (`selectionProblems`): a date must be a day a check was made, a map grid before and
// after must be the same grid (size, spacing, source) or it is refused with the reason. Pure; nothing here reads a store or spends.
// ---------------------------------------------------------------------------

import { clientTextProblem, isSectionId, SECTION_IDS, type SectionId } from "./custom.ts";

export type Vs = "previous-month" | "start" | "year-ago";
export type Compare = { vs: Vs } | { before?: string; after?: string };
export interface ItemChoice {
  /** A day (yyyy-mm-dd) for rankings; a scan id for the map grid. */
  before?: string;
  after?: string;
}
export interface SectionSelection {
  include?: string[];
  exclude?: string[];
  pin?: string[];
  limit?: number;
  devices?: ("desktop" | "mobile")[];
  compare?: Compare;
  items?: Record<string, ItemChoice>;
  size?: "small" | "medium" | "large";
  /** FIX 21 item 6 (ai): the day of the AI cycle the report reads for every tool, instead of each tool's newest full cycle of the month. */
  cycle?: string;
  text?: { intro?: string };
  /** Evidence-backed publication URL to approved logo key, or "none". */
  logos?: Record<string,string | null>;
}
export type Selection = Partial<Record<SectionId, SectionSelection>>;

export type SelField = keyof SectionSelection;
/** What each section's selection can hold: anything else is refused with a sentence. */
export const SUPPORTS: Partial<Record<SectionId, readonly SelField[]>> = {
  rankings: ["include", "exclude", "pin", "limit", "devices", "compare", "items", "text"],
  mapGrid: ["include", "exclude", "pin", "limit", "size", "items", "text"],
  ai: ["include", "exclude", "cycle", "text"],
  aiKeywords: ["include", "exclude", "limit", "text"],
  onpageWork: ["include", "exclude", "limit", "text"],
  offpageWork: ["include", "exclude", "limit", "text"],
  links: ["include", "exclude", "limit", "text"],
  googleShots: ["include", "exclude", "limit", "text"],
  marketShare: ["text"],
  search: ["text"],
  analytics: ["text"],
  marketChanges: ["text"],
  gbp: ["text"],
  gbpTable: ["text"],
  honest: [],
  didItWork: ["limit", "text"],
  issues: ["text"],
  pr: ["include", "exclude", "pin", "limit", "logos", "text"],
  authority: ["text"],
  goals: [],
  next: ["limit", "text"],
};
export const MAX_INTRO = 500;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VS: readonly string[] = ["previous-month", "start", "year-ago"];
/** A keyword as the report keys it. */
export const normKey = (s: string) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

const list = (v: unknown, label: string): string[] => {
  if (!Array.isArray(v)) throw new Error(`${label} is a list.`);
  return [...new Set(v.map((x) => String(x ?? "").trim()).filter(Boolean))];
};
const day = (v: unknown, label: string): string => {
  const s = String(v ?? "").trim();
  if (!DAY_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new Error(`${label} must be a day, yyyy-mm-dd.`);
  return s;
};

/** One section's choices from a form or a tool, checked against what that section can hold. A field set to null is cleared (so `merge` can take it back). */
export function normaliseSection(id: string, raw: unknown): SectionSelection | null {
  if (raw === null) return null;
  if (!isSectionId(id)) throw new Error(`Unknown section "${id}". The ids: ${SECTION_IDS.join(", ")}.`);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`The choices for ${id} are an object.`);
  const r = raw as Record<string, unknown>;
  const supports = SUPPORTS[id] ?? [];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (!supports.includes(k as SelField)) throw new Error(`${id} has no "${k}" choice. It can hold: ${supports.length ? supports.join(", ") : "nothing (it is the same in every report)"}.`);
    if (v === null) {
      out[k] = null;
      continue;
    }
    switch (k) {
      case "include":
      case "exclude":
      case "pin":
        out[k] = list(v, `${id} ${k}`);
        break;
      case "limit": {
        const n = Number(v);
        if (!Number.isSafeInteger(n) || n < (id === "pr" ? 0 : 1) || (id !== "pr" && n > 60)) throw new Error(id === "pr" ? "pr limit is a positive whole number, or 0 for unlimited." : `${id} limit is a whole number from 1 to 60.`);
        out[k] = n;
        break;
      }
      case "devices": {
        const d = list(v, `${id} devices`);
        if (!d.length || d.some((x) => x !== "desktop" && x !== "mobile")) throw new Error(`${id} devices: use desktop and/or mobile.`);
        out[k] = d;
        break;
      }
      case "cycle":
        out[k] = day(v, `${id} cycle`);
        break;
      case "size":
        if (v !== "small" && v !== "medium" && v !== "large") throw new Error(`${id} size: use small, medium or large.`);
        out[k] = v;
        break;
      case "compare": {
        const c = v as Record<string, unknown>;
        if (!c || typeof c !== "object") throw new Error(`${id} compare is { vs } or { before, after }.`);
        if (c.vs !== undefined) {
          if (!VS.includes(String(c.vs))) throw new Error(`${id} compare.vs: use ${VS.join(", ")}.`);
          out[k] = { vs: c.vs };
        } else {
          const cmp: { before?: string; after?: string } = {};
          if (c.before != null) cmp.before = day(c.before, `${id} compare.before`);
          if (c.after != null) cmp.after = day(c.after, `${id} compare.after`);
          if (!cmp.before && !cmp.after) throw new Error(`${id} compare needs vs, or a before and/or after day.`);
          if (cmp.before && cmp.after && cmp.before >= cmp.after) throw new Error(`${id} compare: the before day must be earlier than the after day.`);
          out[k] = cmp;
        }
        break;
      }
      case "logos": {
        if(id!=="pr" || !v || typeof v!=="object" || Array.isArray(v))throw new Error("pr logos is { publication URL: logo key | null }.");
        const logos:Record<string,string|null>={};for(const [url,name] of Object.entries(v)){if(typeof name!=="string" && name!==null)throw new Error("Each logo is a library key or null.");logos[url]=name as string|null;}out[k]=logos;break;
      }
      case "items": {
        if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${id} items is { keyword: { before, after } }.`);
        const items: Record<string, ItemChoice | null> = {};
        for (const [key, c] of Object.entries(v as Record<string, unknown>)) {
          if (c === null) {
            items[normKey(key)] = null;
            continue;
          }
          if (!c || typeof c !== "object") throw new Error(`${id} items["${key}"] is { before?, after? }.`);
          const x = c as Record<string, unknown>;
          const one: ItemChoice = {};
          for (const side of ["before", "after"] as const) if (x[side] != null && String(x[side]).trim()) one[side] = id === "mapGrid" ? String(x[side]).trim() : day(x[side], `${id} items["${key}"].${side}`);
          if (!one.before && !one.after) throw new Error(`${id} items["${key}"] needs a before and/or an after.`);
          if (id !== "mapGrid" && one.before && one.after && one.before >= one.after) throw new Error(`"${key}": the before day must be earlier than the after day.`);
          items[normKey(key)] = one;
        }
        out[k] = items;
        break;
      }
      case "text": {
        const t = v as Record<string, unknown>;
        if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`${id} text is { intro }.`);
        const text: Record<string, string | null> = {};
        for (const [tk, tv] of Object.entries(t)) {
          if (tk !== "intro") throw new Error(`${id} text can replace the intro only.`);
          if (tv === null) {
            text[tk] = null;
            continue;
          }
          const bad = clientTextProblem(tv, { label: `The ${id} intro`, max: MAX_INTRO });
          if (bad) throw new Error(bad);
          text[tk] = String(tv).replace(/\s+/g, " ").trim();
        }
        out[k] = text;
        break;
      }
    }
  }
  return out as SectionSelection;
}

/** A whole selection (many sections) checked; a section set to null is cleared. */
export function normaliseSelection(raw: unknown): Partial<Record<SectionId, SectionSelection | null>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("A selection is { sectionId: { choices } }.");
  const out: Partial<Record<SectionId, SectionSelection | null>> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) out[id as SectionId] = normaliseSection(id, v);
  return out;
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length))) as T;

/** `base` with `patch` laid over it, section by section and field by field: a field in the patch replaces the base's; null clears it; items and text merge by key. */
export function patchSelection(base: Selection, patch: Partial<Record<SectionId, SectionSelection | null>>): Selection {
  const out: Selection = { ...base };
  for (const [id, p] of Object.entries(patch) as [SectionId, SectionSelection | null][]) {
    if (p === null) {
      delete out[id];
      continue;
    }
    const cur = { ...(out[id] ?? {}) } as Record<string, unknown>;
    for (const [k, v] of Object.entries(p) as [string, unknown][]) {
      if (v === null) delete cur[k];
      else if ((k === "items" || k === "text" || k === "logos") && v && typeof v === "object") {
        const merged = { ...((cur[k] as Record<string, unknown>) ?? {}) };
        for (const [ik, iv] of Object.entries(v as Record<string, unknown>)) {
          if (iv === null) delete merged[ik];
          else merged[ik] = iv;
        }
        cur[k] = merged;
      } else cur[k] = v;
    }
    const c = clean(cur) as SectionSelection;
    if (Object.keys(c).length) out[id] = c;
    else delete out[id];
  }
  return out;
}

/** The client's defaults with this draft's choices laid over them. */
export const mergeSelection = (client: Selection | undefined, draft: Selection | undefined): Selection => patchSelection(client ?? {}, (draft ?? {}) as Partial<Record<SectionId, SectionSelection>>);

/** Choices a client's defaults can hold: not dates of one month (days and per-item dates belong to a draft). */
export function defaultsProblem(sel: Partial<Record<SectionId, SectionSelection | null>>): string | null {
  for (const [id, s] of Object.entries(sel)) {
    if (!s) continue;
    if (s.items && Object.keys(s.items).length) return `${id}: dates and scans for one keyword belong to one report. Set them on a draft (edit_report_draft); a client's defaults can hold include, exclude, pin, limit, devices, compare.vs, size and text.`;
    if (s.compare && !("vs" in s.compare)) return `${id}: a comparison between two days belongs to one report. A client's default can use compare.vs (previous-month, start, year-ago).`;
  }
  return null;
}

// --- what exists, and whether a choice is possible -----------------------------------------------------------------------------------------------------------

/** One stored check day of a keyword, with where the client stood. */
export interface CheckDay {
  day: string;
  google: number | null;
  phone: number | null;
  map: number | null;
}
export interface RankOption {
  keyword: string;
  location: string | null;
  days: CheckDay[];
}
export interface GridOption {
  id: string;
  keyword: string;
  day: string;
  size: number;
  spacingMiles: number;
  source: string;
  status: string;
  shareTop3: number | null;
  points: number;
}
/** What exists for a client and a month (from the stored checks and scans). */
export interface Available {
  rankings: RankOption[];
  grid: GridOption[];
}

/** "3 × 3, 0.5 miles apart, our own scan" / "BrightLocal import": how a scan's grid is described, and what two scans must share to be compared. */
export const gridLayoutWords = (g: Pick<GridOption, "size" | "spacingMiles" | "source">) => `${g.size} × ${g.size} spots, ${g.spacingMiles} mile${g.spacingMiles === 1 ? "" : "s"} apart${isOwnSource(g.source) ? "" : `, imported from ${g.source}`}`;
export const isOwnSource = (s: string | undefined) => !s || s === "manual" || s === "schedule" || s === "claude";
const sourceKey = (s: string | undefined) => (isOwnSource(s) ? "own" : String(s));
/** Why two scans can't be a before and an after (different grid size, spacing or source), or null. */
export function gridMismatch(a: Pick<GridOption, "size" | "spacingMiles" | "source">, b: Pick<GridOption, "size" | "spacingMiles" | "source">): string | null {
  if (a.size === b.size && a.spacingMiles === b.spacingMiles && sourceKey(a.source) === sourceKey(b.source)) return null;
  return `They are not the same grid: one is ${gridLayoutWords(a)}, the other ${gridLayoutWords(b)}. A before and an after must be the same grid (size, spacing and source), so the spots line up. Pick two scans of the same layout.`;
}

/**
 * Whether the choices in `sel` are possible against what exists. Returns the first problem as a sentence, or null. Dates must be days a check was made for that keyword;
 * scans must exist, be finished, belong to the keyword, be the same grid as each other and the before must be older.
 */
export function selectionProblems(sel: Partial<Record<SectionId, SectionSelection | null>>, avail: Available): string | null {
  const rk = sel.rankings?.items ?? {};
  for (const [key, c] of Object.entries(rk)) {
    if (!c) continue;
    const opt = avail.rankings.find((o) => normKey(o.keyword) === key);
    if (!opt) return `rankings: no stored check for "${key}". report_layout lists the searches that have checks.`;
    const days = new Set(opt.days.map((d) => d.day));
    for (const side of ["before", "after"] as const) if (c[side] && !days.has(c[side]!)) return `rankings: "${opt.keyword}" has no check on ${c[side]}. Days with a check: ${opt.days.slice(0, 12).map((d) => d.day).join(", ")}${opt.days.length > 12 ? ", ..." : ""}.`;
  }
  const gi = sel.mapGrid?.items ?? {};
  for (const [key, c] of Object.entries(gi)) {
    if (!c) continue;
    const find = (id: string, side: string) => {
      const g = avail.grid.find((x) => x.id === id);
      if (!g) throw new Error(`mapGrid: no scan "${id}" (${side} for "${key}"). report_layout lists the scans.`);
      if (normKey(g.keyword) !== key) throw new Error(`mapGrid: scan ${id} is for "${g.keyword}", not "${key}".`);
      if ((g.status !== "done" && g.status !== "partial") || g.points < 1) throw new Error(`mapGrid: scan ${id} is not a finished scan with spots.`);
      return g;
    };
    try {
      const b = c.before ? find(c.before, "before") : null;
      const a = c.after ? find(c.after, "after") : null;
      if (b && a) {
        const why = gridMismatch(b, a);
        if (why) return `mapGrid "${key}": ${why}`;
        if (b.day >= a.day) return `mapGrid "${key}": the before scan (${b.day}) must be older than the after scan (${a.day}).`;
      }
    } catch (e) {
      return String((e as Error).message);
    }
  }
  return null;
}
