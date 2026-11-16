import { recountAiKeywordsPart } from "./aiSearch.ts";
// The report's choices applied to the data a page is drawn from (src/lib/report/selection.ts): the lists a section shows (platforms, prompts, work items, links, pictures,
// map grid rows) are filtered, pinned and limited. The report's own data is never changed: this makes a copy for the page, so a choice can be taken back. Pure.

import type { ClientReport } from "./monthly.ts";
import { normKey, type SectionSelection, type Selection } from "./selection.ts";
import { listedOf } from "./reportSearches.ts";

/** `include` (when given) keeps only those; `exclude` drops those; `pin` moves those first; `limit` keeps the first N. Matching is on `key(item)` (case and spacing ignored). */
export function pick<T>(items: readonly T[], sel: SectionSelection | undefined, key: (t: T) => string | string[]): T[] {
  if (!sel) return [...items];
  const keys = (t: T) => [key(t)].flat().map(normKey);
  const inc = sel.include?.length ? new Set(sel.include.map(normKey)) : null;
  const exc = new Set((sel.exclude ?? []).map(normKey));
  let out = items.filter((t) => (!inc || keys(t).some((k) => inc.has(k))) && !keys(t).some((k) => exc.has(k)));
  const pin = (sel.pin ?? []).map(normKey);
  if (pin.length) out = out.map((t, i) => ({ t, i })).sort((a, b) => (Math.min(...keys(a.t).map((k) => (pin.includes(k) ? pin.indexOf(k) : 999))) - Math.min(...keys(b.t).map((k) => (pin.includes(k) ? pin.indexOf(k) : 999)))) || a.i - b.i).map((x) => x.t);
  return sel.limit ? out.slice(0, sel.limit) : out;
}

/** A link row's key: who and where ("vendor -> target"). */
export const linkKey = (l: { vendor: string; target: string }) => `${l.vendor} -> ${l.target}`;

/** A copy of the report with the choices applied (the same object when there are none). */
export function applySelection(r: ClientReport): ClientReport {
  const listed = listedOf(r);
  const sel: Selection = r.custom?.selection ?? {};
  if (!Object.keys(sel).length && !listed) return r;
  const out: ClientReport = { ...r };
  if (r.local?.grid && (sel.mapGrid || sel.mapGrid === undefined)) {
    const g = sel.mapGrid;
    out.local = { ...r.local, grid: { ...r.local.grid, rows: pick(r.local.grid.rows, g, (x) => x.keyword), pictures: pick(r.local.grid.pictures, g, (x) => x.keyword), ...(g?.size ? { size: g.size } : {}) } };
  }
  // FIX 24: with report searches set, the Google pictures are those of listed searches only.
  if (r.local?.shots?.length && (sel.googleShots || listed)) out.local = { ...(out.local ?? r.local), shots: pick(r.local.shots, sel.googleShots, (x) => x.keyword).filter((x) => !listed || listed.has(normKey(x.keyword))) };
  if (r.ai && sel.ai) {
    const platforms=pick(r.ai.platforms,sel.ai,x=>[x.label,x.platform]);
    const scope=`Competitor names, cited pages and sources retain the full saved sample of ${r.ai.runs} readable answers across all checked tools. Platform choices change only the tool rows and their summary.`;
    out.ai={...r.ai,platforms,notes:platforms.length!==r.ai.platforms.length?[...new Set([...r.ai.notes,scope])]:r.ai.notes};
  }
  if (r.aiKeywords && sel.aiKeywords) out.aiKeywords = recountAiKeywordsPart({...r.aiKeywords,unavailable:r.aiKeywords.unavailable?pick(r.aiKeywords.unavailable,sel.aiKeywords,x=>x.keyword):undefined},pick(r.aiKeywords.rows,sel.aiKeywords,x=>x.keyword));
  if (r.links && sel.links) out.links = { ...r.links, items: pick(r.links.items, sel.links, linkKey) };
  const side = (s: "onpageWork" | "offpageWork") => {
    const want = sel[s];
    if (!want) return;
    const sides = s === "onpageWork" ? ["site"] : ["off", "other"];
    out.workGroups = (out.workGroups ?? r.workGroups).map((g) => (sides.includes(g.side) ? { ...g, items: pick(g.items, want, (w) => [w.id, w.line]) } : g)).filter((g) => g.items.length);
  };
  side("onpageWork");
  side("offpageWork");
  if (sel.didItWork && r.didItWork?.length) out.didItWork = pick(r.didItWork, sel.didItWork, () => "").slice(0, sel.didItWork.limit ?? 99);
  return out;
}
