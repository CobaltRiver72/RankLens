// The report editor's save path (src/views/reports/Customise.tsx): the form the app shows for one section's choices, turned into the PATCH the server takes
// (`selection: { sectionId: { ... } }`, the same model the MCP tools write). Only what changed is sent; a field the form emptied is sent as null (cleared); an item whose
// dates were cleared is sent as null. Pure.

import { normKey, type SectionSelection, type Vs } from "./selection.ts";

export interface SectionForm {
  /** Per item (a keyword): the chosen before and after (a day, or a scan id for the map grid); "" = not chosen. */
  items: Record<string, { before: string; after: string }>;
  /** Items left out (keywords, platform names, ids). */
  exclude: string[];
  /** Items shown first. */
  pin: string[];
  limit: string;
  compareVs: "" | Vs;
  devices: ("desktop" | "mobile")[];
  size: "" | "small" | "medium" | "large";
  /** The section's own intro text; "" = the built one. */
  intro: string;
}
export const emptyForm = (): SectionForm => ({ items: {}, exclude: [], pin: [], limit: "", compareVs: "", devices: [], size: "", intro: "" });

/** The form that shows `sel` (the draft's own choices for the section). */
export function formOf(sel: SectionSelection | null | undefined): SectionForm {
  const f = emptyForm();
  if (!sel) return f;
  for (const [k, v] of Object.entries(sel.items ?? {})) f.items[k] = { before: v.before ?? "", after: v.after ?? "" };
  f.exclude = [...(sel.exclude ?? [])];
  f.pin = [...(sel.pin ?? [])];
  f.limit = sel.limit ? String(sel.limit) : "";
  f.compareVs = sel.compare && "vs" in sel.compare ? sel.compare.vs : "";
  f.devices = [...(sel.devices ?? [])];
  f.size = sel.size ?? "";
  f.intro = sel.text?.intro ?? "";
  return f;
}

/** The choices the form stands for. */
export function selectionOf(f: SectionForm): SectionSelection {
  const out: SectionSelection = {};
  const items = Object.fromEntries(Object.entries(f.items).filter(([, v]) => v.before || v.after).map(([k, v]) => [normKey(k), { ...(v.before ? { before: v.before } : {}), ...(v.after ? { after: v.after } : {}) }]));
  if (Object.keys(items).length) out.items = items;
  if (f.exclude.length) out.exclude = f.exclude;
  if (f.pin.length) out.pin = f.pin;
  if (f.limit.trim()) out.limit = Number(f.limit);
  if (f.compareVs) out.compare = { vs: f.compareVs };
  if (f.devices.length) out.devices = f.devices;
  if (f.size) out.size = f.size;
  if (f.intro.trim()) out.text = { intro: f.intro.trim() };
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What to send to change `current` into what the form stands for: the changed fields only, null for a field the form emptied. Returns null when nothing changed.
 * (Compare with explicit days, set by the MCP, is not touched by the form: it only sets or clears `vs`.)
 */
export function patchFromForm(current: SectionSelection | null | undefined, f: SectionForm): SectionSelection | null {
  const want = selectionOf(f);
  const cur: SectionSelection = { ...(current ?? {}) };
  // A compare of two days is the MCP's; the form leaves it as it is unless it sets vs.
  if (cur.compare && !("vs" in cur.compare) && !want.compare) want.compare = cur.compare;
  const patch: Record<string, unknown> = {};
  for (const k of ["exclude", "pin", "limit", "devices", "size", "compare"] as const) {
    if (same(cur[k], want[k])) continue;
    patch[k] = want[k] === undefined ? null : want[k];
  }
  const items: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(cur.items ?? {}), ...Object.keys(want.items ?? {})])) {
    if (same(cur.items?.[key], want.items?.[key])) continue;
    items[key] = want.items?.[key] ?? null;
  }
  if (Object.keys(items).length) patch.items = items;
  if (!same(cur.text?.intro, want.text?.intro)) patch.text = { intro: want.text?.intro ?? null };
  return Object.keys(patch).length ? (patch as SectionSelection) : null;
}
