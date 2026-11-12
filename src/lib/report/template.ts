// ---------------------------------------------------------------------------
// Saved report TEMPLATES: a named set of section order + hidden sections + pictures + the sections' default choices + text blocks and chart blocks, that can be set as a
// client's default (the preferences, every month) or applied to one draft. "Detailing shop monthly", "AI first", "Short 2 page". A template holds no dates of one month (those
// belong to one report), no client requirements and no goals. Archived, never deleted. Pure.
// ---------------------------------------------------------------------------

import { applyPatch, clientTextProblem, EMPTY_EDITS, normalisePrefs, type DraftPatch, type ReportPrefs } from "./custom.ts";

export interface TemplateSpec {
  /** What a client's defaults take: order, hidden, charts, selection. */
  prefs: Partial<Pick<ReportPrefs, "order" | "hidden" | "charts" | "selection" | "settings" | "content" | "numberStrip">>;
  /** What a draft takes besides: text blocks and chart blocks (placed after their section). */
  blocks: { title: string; text: string; after: string }[];
  kpis: { metric: string; after: string; period?: string; compare?: unknown; title?: string; caption?: string }[];
}
export interface Template {
  id: string;
  name: string;
  /** One line about what it is for. */
  about: string;
  spec: TemplateSpec;
  archived: boolean;
  updatedAt: number;
  updatedBy: string | null;
}

export const MAX_TEMPLATE_NAME = 60;
export const MAX_ABOUT = 160;

/** A template from a form or a tool. Throws a sentence a person can act on; every client text in it passes the plain-words check. */
export function normaliseTemplate(raw: unknown): { name: string; about: string; spec: TemplateSpec } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("A template is { name, about?, order?, hidden?, charts?, selection?, blocks?, kpis? }.");
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!["name", "about", "order", "hidden", "charts", "selection", "settings", "content", "numberStrip", "blocks", "kpis"].includes(k)) throw new Error(`Unknown template field "${k}": use name, about, order, hidden, charts, selection, blocks, kpis.`);
  const name = String(r.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) throw new Error("A template needs a name.");
  if (name.length > MAX_TEMPLATE_NAME) throw new Error(`A template name is at most ${MAX_TEMPLATE_NAME} characters.`);
  const about = String(r.about ?? "").replace(/\s+/g, " ").trim();
  if (about.length > MAX_ABOUT) throw new Error(`The description is at most ${MAX_ABOUT} characters.`);
  const prefsIn = Object.fromEntries(["order", "hidden", "charts", "selection", "settings", "content", "numberStrip"].filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
  const prefs = Object.keys(prefsIn).length ? (({ requirements: _q, ...p }) => p)(normalisePrefs(prefsIn, { order: [], hidden: [], requirements: [], charts: { donut: true, bars: true }, selection: {} })) : {};
  // Only the fields that were given are kept (a template that does not mention the order leaves a client's order alone).
  const kept = Object.fromEntries(Object.entries(prefs).filter(([k]) => prefsIn[k] !== undefined)) as TemplateSpec["prefs"];
  const edits = applyPatch(EMPTY_EDITS, { ...(r.blocks !== undefined ? { blocks: r.blocks as never } : {}), ...(r.kpis !== undefined ? { kpis: r.kpis as never } : {}) } as DraftPatch);
  for (const b of edits.blocks) {
    const bad = clientTextProblem(b.text, { label: "A block's text", max: 6000 });
    if (bad) throw new Error(bad);
  }
  return {
    name,
    about,
    spec: {
      prefs: kept,
      blocks: edits.blocks.map(({ title, text, after }) => ({ title, text, after })),
      kpis: edits.kpis.map(({ metric, after, period, compare, title, caption }) => ({ metric, after, ...(period ? { period } : {}), ...(compare ? { compare } : {}), ...(title ? { title } : {}), ...(caption ? { caption } : {}) })),
    },
  };
}

/** What applying a template to a DRAFT sets: the order, the hidden sections, the choices, and the blocks it does not already have (matched by title or metric and section). */
export function draftPatchOf(spec: TemplateSpec, have: { blocks: { title: string; after: string }[]; kpis: { metric: string; after: string }[] }): DraftPatch {
  const p: DraftPatch = {};
  if (spec.prefs.content) p.content = spec.prefs.content;
  if (spec.prefs.numberStrip) p.numberStrip = spec.prefs.numberStrip;
  if (spec.prefs.order) p.order = spec.prefs.order;
  if (spec.prefs.hidden) p.hide = spec.prefs.hidden;
  if (spec.prefs.selection && Object.keys(spec.prefs.selection).length) p.selection = spec.prefs.selection as never;
  const blocks = spec.blocks.filter((b) => !have.blocks.some((x) => x.title === b.title && x.after === b.after));
  if (blocks.length) p.blocks = blocks;
  const kpis = spec.kpis.filter((k) => !have.kpis.some((x) => x.metric === k.metric && x.after === k.after));
  if (kpis.length) p.kpis = kpis as never;
  return p;
}
