// ---------------------------------------------------------------------------
// A report made to fit one client (docs/REPORTS-PLAN.md, "Customising a report").
//
// Two layers, both stored on the server beside the report data:
//   preferences   per CLIENT, every month: the order of the sections, which are shown or hidden, the client's requirements as notes ("always lead with AI",
//                 "no link numbers"), and which pictures to draw. Applied each time a draft is built.
//   draft edits   per DRAFT: a section order for this draft, sections hidden or shown again, a note under any section, and custom text blocks (a title and a
//                 short paragraph, placed after a chosen section).
//
// Rules: nothing is deleted (a section is hidden, a block or a note is switched off, its text kept); the honest part is in every report and cannot be hidden;
// every text a client reads passes the same plain-words rules as the rest of the report (no agency name, no "disavow", no em dash, none of the kit's jargon).
// An approved report is never changed: that is the server's rule (reportStore.mjs); this file is the pure part and knows nothing about status.
// ---------------------------------------------------------------------------

import { patchContent, richText, type ContentEdits, type ContentPatch } from "./content.ts";
import { settingsOf, normaliseReportSettings, type ReportSettings } from "./settings.ts";
import { ruleBrokenBy } from "../placement/guards.ts";
import { JARGON, NEVER_TACTICS, plainText } from "./brand/plain.ts";
import { KIT_GROUPS, type BrandSection } from "./brand/skin.ts";
import { esc } from "./brand/parts.ts";
import { defaultsProblem, mergeSelection, normaliseSelection, patchSelection, type Selection } from "./selection.ts";
import { normaliseSearches } from "./reportSearches.ts";
import { normaliseKpi, type KpiSpec } from "./kpi.ts";

/** Every section a monthly report can carry, with its id (the ids are what a tool or a form names). Not every section is in every report: only those with data. */
export const SECTION_IDS = [
  "baselineSetup",
  "overview",
  "platformCards",
  "wins",
  "sources",
  "marketShare",
  "rankings",
  "mapGrid",
  "googleShots",
  "search",
  "analytics",
  "marketChanges",
  "gbp",
  "gbpTable",
  "ai",
  "aiKeywords",
  "honest",
  "didItWork",
  "onpageWork",
  "issues",
  "offpageWork",
  "links",
  "pr",
  "authority",
  "goals",
  "next",
] as const;
export type SectionId = (typeof SECTION_IDS)[number];
/** The first part of every report (the short version): a block can be placed after it, it cannot be moved or hidden. */
export const SHORT = "short";
/** Sections that are part of every report and cannot be hidden (the honest part is the agency's own rule). They can be moved. */
export const PINNED: readonly string[] = ["honest", "baselineSetup"];
/** The group a custom block placed right after the short version belongs to. */
export const CUSTOM_GROUP = { key: "custom", label: "A note for you" } as const;

export const isSectionId = (s: unknown): s is SectionId => typeof s === "string" && (SECTION_IDS as readonly string[]).includes(s);
export const isAnchor = (s: unknown): boolean => s === SHORT || isSectionId(s);

export const MAX_TITLE = 80;
export const MAX_BLOCK_TEXT = 6000;
export const MAX_NOTE = 300;
export const MAX_BLOCKS = 40;
export const MAX_REQUIREMENTS = 12;
export const MAX_REQUIREMENT = 200;

// --- the plain-words check ----------------------------------------------------------------------------------------------------------------------------

const hit = (text: string, terms: readonly string[]) => terms.find((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text)) ?? null;

/**
 * Why a text can't go in a client's report, or null. The rules are the report's own: it can't be empty or too long, can't name the agency or say "disavow",
 * has no em dash, and uses none of the kit's jargon or off-page tactics by name. The message says what to change.
 */
export function clientTextProblem(text: unknown, o: { label: string; max: number }): string | null {
  const t = String(text ?? "").replace(/\*\*/g, "").trim();
  if (!t) return `${o.label} can't be empty.`;
  if (t.length > o.max) return `${o.label} is at most ${o.max} characters (this one is ${t.length}).`;
  if (ruleBrokenBy(t)) return `${o.label} breaks a RankLens rule: the agency's name and the word "disavow" never go in a client's report.`;
  if (/[—]|&mdash;/i.test(t)) return `${o.label} has a long dash. Use a comma or a full stop instead.`;
  if (/\b(guarantee[ds]?|promise[ds]?|will (?:definitely |always )?(?:rank|reach|double|triple|bring|increase|boost))\b/i.test(t)) return `${o.label} promises a result. Say what was measured or what work is planned.`;
  const jargon = hit(t, JARGON);
  if (jargon) return `${o.label} uses "${jargon}", a word a shop owner would not know. Say it in plain words (for example: "${plainText(jargon).toLowerCase()}").`;
  const tactic = hit(t, NEVER_TACTICS);
  if (tactic) return `${o.label} names "${tactic}", a tactic a client report never names. Leave it out.`;
  return null;
}

export const STRIP_IDS = ["visibility", "clicks", "page1", "reviews", "ai", "leads", "links", "impressions", "work"];
function stripIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.some(id => !STRIP_IDS.includes(id))) throw new Error(`numberStrip is a list chosen from ${STRIP_IDS.join(", ")}.`);
  if (raw.length > 4) throw new Error("Pick at most four numbers for the strip.");
  return [...new Set(raw)];
}

export interface WinCard { number: string; title: string; sentence: string }
export interface DropCard { title: string; why: string; whatWeDo: string }
export interface PriorityCard { text: string; date: string }
/** A line this draft adds to "Progress We Made For You": the sentence and its date words (for example "October 2026"). */
export interface ExtraWorkLine { text: string; date: string }
export interface ReportCards { wins?: WinCard[]; drops?: DropCard[]; priorities?: PriorityCard[] }
/** null restores data-derived cards. Each field is independently reversible. */
export function cardField(key: keyof ReportCards | "extraWork", raw: unknown): WinCard[] | DropCard[] | PriorityCard[] | ExtraWorkLine[] | undefined {
  if (raw === null) return undefined;
  const fields = key === "wins" ? ["number", "title", "sentence"] : key === "drops" ? ["title", "why", "whatWeDo"] : ["text", "date"];
  const limit = key === "drops" ? 100 : key === "extraWork" ? 12 : 3;
  if (!Array.isArray(raw) || raw.length > limit || (key === "priorities" && raw.length !== 3)) throw new Error(`${key} needs ${key === "priorities" ? "exactly three" : `at most ${limit}`} cards, or null to revert to auto.`);
  return raw.map(card => {
    if (!card || typeof card !== "object" || Object.keys(card).some(k => !fields.includes(k))) throw new Error(`${key} cards use ${fields.join(", ")}.`);
    return Object.fromEntries(fields.map(field => {
      if (typeof card[field] !== "string") throw new Error(`${key}.${field} is text.`);
      const text = card[field].trim();
      const bad = clientTextProblem(text, {label:`${key}.${field}`, max: field === "number" || field === "date" ? 80 : 400});
      if (bad) throw new Error(bad);
      if (/<[^>]*>/.test(text)) throw new Error(`${key}.${field} needs plain words, not HTML.`);
      if (key !== "extraWork" && text.split(/[.!?](?:\s|$)/).some(line => line.trim().split(/\s+/).length >= 15)) throw new Error(`${key}.${field}: keep each sentence under 15 words.`);
      return [field, text];
    }));
  }) as unknown as WinCard[] | DropCard[] | PriorityCard[] | ExtraWorkLine[];
}

// --- preferences (per client) ---------------------------------------------------------------------------------------------------------------------------

export type ReportNote = { text: string } | { off: true };
export type GlossaryEdits = Record<string, string | false>;
export function normaliseNote(raw: unknown, client = false): ReportNote | undefined {
  if (raw === null) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("note is { text }, { off: true } for a client, or null to revert.");
  const r = raw as Record<string, unknown>;
  if (client && r.off === true && Object.keys(r).length === 1) return { off: true };
  if (typeof r.text !== "string" || Object.keys(r).some(k => k !== "text")) throw new Error("note needs text, or null to revert.");
  const text = r.text.trim();
  const bad = clientTextProblem(text, {label: "The opening note", max: 2000});
  if (bad) throw new Error(bad);
  if (text.length > 2000) throw new Error("The opening note is at most 2000 characters.");
  return {text};
}
export function patchGlossary(base: GlossaryEdits = {}, raw: unknown): GlossaryEdits {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("glossary is { term: definition | null | false }.");
  const out = {...base};
  for (const [term, value] of Object.entries(raw)) {
    const key = term.trim().toLocaleLowerCase();
    if (!key || key.length > 100 || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Use a glossary term from report_layout.");
    if (value === null) { delete out[key]; continue; }
    if (value === false) { out[key] = false; continue; }
    if (typeof value !== "string") throw new Error("A glossary definition is text, null to revert, or false to hide.");
    const bad = clientTextProblem(value, {label: "The glossary definition", max: 600});
    if (bad) throw new Error(bad);
    out[key] = value.trim();
  }
  return out;
}

export interface ReportPrefs {
  note?: ReportNote;
  content?: ContentEdits;
  numberStrip?: string[];
  settings?: ReportSettings;
  /** Section ids that go first, in this order; every other section follows in the usual order. Empty: the usual order. */
  order: string[];
  /** Section ids left out of every report (never "honest"). */
  hidden: string[];
  /** The client's requirements, as notes for whoever builds the report ("always lead with AI"). Never printed. */
  requirements: string[];
  /** Which pictures "Your share of the market" draws. */
  charts: { donut: boolean; bars: boolean };
  /** What each section shows by default for this client (src/lib/report/selection.ts): keywords, platforms, limits, the comparison, text overrides. */
  selection: Selection;
  /** FIX 24: the client's report searches: the one list of searches the report SHOWS (10 to 50 of the tracked ones). Absent: every section picks its own, as before. */
  searches?: string[];
}
export const DEFAULT_PREFS: ReportPrefs = { order: [], hidden: [], requirements: [], charts: { donut: true, bars: true }, selection: {} };

const uniq = <T,>(xs: T[]) => [...new Set(xs)];
function sectionList(raw: unknown, label: string, { allowShort = false, notPinned = false } = {}): string[] {
  if (!Array.isArray(raw)) throw new Error(`${label} is a list of section ids.`);
  const out = uniq(raw.map((x) => String(x ?? "").trim()));
  for (const id of out) {
    if (!isSectionId(id) && !(allowShort && id === SHORT)) throw new Error(`Unknown section "${id}" in ${label}. The ids: ${SECTION_IDS.join(", ")}.`);
    if (notPinned && PINNED.includes(id)) throw new Error(`The honest part is in every report and can't be hidden. It can be moved.`);
  }
  return out;
}

/** A preferences object from a form or a tool (any field left out keeps `base`'s). Throws a sentence a person can act on. */
export function normalisePrefs(raw: unknown, base: ReportPrefs = DEFAULT_PREFS): ReportPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Preferences are an object: { order?, hidden?, requirements?, charts? }.");
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!["order", "hidden", "requirements", "charts", "selection", "settings", "content", "numberStrip", "note", "searches"].includes(k)) throw new Error(`Unknown preference "${k}": use order, hidden, requirements, charts, selection, searches.`);
  const out: ReportPrefs = { ...base, ...(r.settings !== undefined || base.settings ? {settings: normaliseReportSettings(r.settings ?? {}, settingsOf(base))} : {}), charts: { ...base.charts }, selection: { ...(base.selection ?? {}) } };
  if (r.note !== undefined) out.note = normaliseNote(r.note, true);
  if (r.numberStrip !== undefined) out.numberStrip = stripIds(r.numberStrip);
  if (r.content !== undefined) out.content = patchContent(base.content, r.content, clientTextProblem);
  if (r.selection !== undefined) {
    const patch = normaliseSelection(r.selection);
    const bad = defaultsProblem(patch);
    if (bad) throw new Error(bad);
    out.selection = patchSelection(out.selection, patch as never);
  }
  if (r.searches !== undefined) {
    const list = r.searches === null ? [] : normaliseSearches(r.searches);
    if (list.length) out.searches = list;
    else delete out.searches;
  }
  if (r.order !== undefined) out.order = sectionList(r.order, "order");
  if (r.hidden !== undefined) out.hidden = sectionList(r.hidden, "hidden", { notPinned: true });
  if (r.requirements !== undefined) {
    if (!Array.isArray(r.requirements)) throw new Error("requirements is a list of short notes.");
    const reqs = r.requirements.map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
    if (reqs.length > MAX_REQUIREMENTS) throw new Error(`At most ${MAX_REQUIREMENTS} requirements.`);
    for (const t of reqs) if (t.length > MAX_REQUIREMENT) throw new Error(`A requirement is at most ${MAX_REQUIREMENT} characters: "${t.slice(0, 40)}..."`);
    out.requirements = uniq(reqs);
  }
  if (r.charts !== undefined) {
    if (!r.charts || typeof r.charts !== "object" || Array.isArray(r.charts)) throw new Error("charts is { donut?: boolean, bars?: boolean }.");
    const c = r.charts as Record<string, unknown>;
    for (const k of Object.keys(c)) if (k !== "donut" && k !== "bars") throw new Error(`Unknown chart "${k}": use donut and bars.`);
    if (c.donut !== undefined) out.charts.donut = !!c.donut;
    if (c.bars !== undefined) out.charts.bars = !!c.bars;
  }
  // A hidden section isn't also asked to lead.
  out.order = out.order.filter((id) => !out.hidden.includes(id));
  return out;
}

// --- draft edits (per draft) ------------------------------------------------------------------------------------------------------------------------------

export interface CustomBlock {
  id: string;
  title: string;
  text: string;
  /** A section id, or "short" (right after the short version). */
  after: string;
  /** Switched off, never deleted. */
  on: boolean;
}
export interface SectionNote {
  text: string;
  on: boolean;
}
export interface DraftEdits extends ReportCards {
  /** Lines this draft adds to "Progress We Made For You" (not a card: it is not in `ReportCards`). */
  extraWork?: ExtraWorkLine[];
  note?: { text: string };
  glossary?: GlossaryEdits;
  content?: ContentEdits;
  numberStrip?: string[];
  /** This draft's own order (replaces the client's preferred order); null: use the client's. */
  order: string[] | null;
  /** Hidden for this draft only. */
  hide: string[];
  /** Shown in this draft although the client's preferences hide it. */
  show: string[];
  blocks: CustomBlock[];
  /** A note under a section: { sectionId: { text, on } }. */
  notes: Record<string, SectionNote>;
  /** This draft's choices, laid over the client's defaults (src/lib/report/selection.ts). */
  selection: Selection;
  /** FIX 24: this draft's own report searches (replaces the client's list; an empty list turns the list off for this draft). Absent: the client's list. */
  searches?: string[];
  /** Chart / KPI blocks (src/lib/report/kpi.ts), placed after a section like a text block; switched off, never deleted. */
  kpis: KpiSpec[];
}
export const EMPTY_EDITS: DraftEdits = { order: null, hide: [], show: [], blocks: [], notes: {}, selection: {}, kpis: [] };

/** What a call changes on a draft. Every part optional. A block without an id is new; with an id it is edited (and can be switched off). A note set to null is switched off. */
export interface DraftPatch {
  wins?: WinCard[] | null;
  drops?: DropCard[] | null;
  priorities?: PriorityCard[] | null;
  /** Lines this draft adds to "Progress We Made For You" (up to 12); null removes them. */
  extraWork?: ExtraWorkLine[] | null;
  note?: { text: string } | null;
  glossary?: Record<string, string | null | false>;
  content?: ContentPatch;
  numberStrip?: string[] | null;
  resyncNumbers?: boolean;
  order?: string[] | null;
  hide?: string[];
  show?: string[];
  blocks?: { id?: string; title?: string; text?: string; after?: string; on?: boolean }[];
  notes?: Record<string, string | null>;
  /** Choices for sections: { sectionId: { include, exclude, pin, limit, devices, compare, items, size, text } }; null clears a section or a field. */
  selection?: Record<string, unknown>;
  /** FIX 24: this draft's own report searches; null goes back to the client's list, [] turns the list off for this draft. */
  searches?: string[] | null;
  /** Chart / KPI blocks: no id adds one, an id edits it (on: false switches it off). */
  kpis?: Record<string, unknown>[];
}

const nextBlockId = (blocks: CustomBlock[]) => `cb${blocks.reduce((n, b) => Math.max(n, Number(/^cb(\d+)$/.exec(b.id)?.[1] ?? 0)), 0) + 1}`;

/**
 * The draft's edits after a patch. Validates everything (ids, lengths, the plain-words rules) and throws a sentence for the first problem; nothing is applied
 * partially. Pure: the caller saves the result.
 */
export function applyPatch(cur: DraftEdits, raw: unknown): DraftEdits {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("A draft edit is an object: { order?, hide?, show?, blocks?, notes? }.");
  const p = raw as DraftPatch;
  for (const k of Object.keys(p)) if (!["order", "hide", "show", "blocks", "notes", "selection", "searches", "kpis", "content", "resyncNumbers", "numberStrip", "note", "glossary", "wins", "drops", "priorities", "extraWork"].includes(k)) throw new Error(`Unknown edit "${k}": use order, hide, show, blocks, notes, selection, kpis.`);
  const out: DraftEdits = { order: cur.order ? [...cur.order] : null, hide: [...cur.hide], show: [...cur.show], blocks: cur.blocks.map((b) => ({ ...b })), notes: Object.fromEntries(Object.entries(cur.notes).map(([k, v]) => [k, { ...v }])), selection: JSON.parse(JSON.stringify(cur.selection ?? {})), kpis: (cur.kpis ?? []).map((k) => ({ ...k })) };
  for (const key of ["wins", "drops", "priorities", "extraWork"] as const) Object.assign(out, {[key]:p[key] !== undefined ? cardField(key, p[key]) : cur[key]});
  out.note = p.note !== undefined ? normaliseNote(p.note) as {text:string} | undefined : cur.note;
  out.glossary = p.glossary !== undefined ? patchGlossary(cur.glossary, p.glossary) : cur.glossary;
  if (p.numberStrip !== undefined) out.numberStrip = p.numberStrip === null ? undefined : stripIds(p.numberStrip);
  else if (cur.numberStrip) out.numberStrip = [...cur.numberStrip];
  if (p.content !== undefined) out.content = patchContent(cur.content, p.content, clientTextProblem);
  else if (cur.content) out.content = { ...cur.content };
  if (p.selection !== undefined) out.selection = patchSelection(out.selection, normaliseSelection(p.selection) as never);
  if (p.searches !== undefined) {
    if (p.searches === null) delete out.searches;
    else out.searches = normaliseSearches(p.searches);
  } else if (cur.searches) out.searches = [...cur.searches];
  if (p.kpis !== undefined) {
    if (!Array.isArray(p.kpis)) throw new Error("kpis is a list.");
    for (const k of p.kpis) {
      const old = k && typeof k === "object" && (k as { id?: string }).id ? out.kpis.find((x) => x.id === (k as { id: string }).id) : null;
      if (k && (k as { id?: string }).id && !old) throw new Error(`No chart block "${(k as { id: string }).id}" on this draft.`);
      const next = normaliseKpi(k, old ?? null, out.kpis.map((x) => x.id));
      if (old) Object.assign(old, next);
      else {
        if (out.kpis.length >= 8) throw new Error("At most 8 chart blocks on a draft: switch one off instead of adding more.");
        out.kpis.push(next);
      }
    }
  }
  if (p.order !== undefined) out.order = p.order === null ? null : sectionList(p.order, "order");
  if (p.hide !== undefined) {
    const ids = sectionList(p.hide, "hide", { notPinned: true });
    out.hide = uniq([...out.hide, ...ids]);
    out.show = out.show.filter((x) => !ids.includes(x));
  }
  if (p.show !== undefined) {
    const ids = sectionList(p.show, "show");
    out.show = uniq([...out.show, ...ids]);
    out.hide = out.hide.filter((x) => !ids.includes(x));
  }
  if (p.blocks !== undefined) {
    if (!Array.isArray(p.blocks)) throw new Error("blocks is a list.");
    for (const b of p.blocks) {
      if (!b || typeof b !== "object") throw new Error("A block is { title, text, after }.");
      const old = b.id ? out.blocks.find((x) => x.id === b.id) : null;
      if (b.id && !old) throw new Error(`No custom block "${b.id}" on this draft.`);
      const title = b.title !== undefined ? String(b.title).replace(/\s+/g, " ").trim() : old?.title;
      const text = b.text !== undefined ? String(b.text).trim() : old?.text;
      const after = b.after !== undefined ? String(b.after).trim() : old?.after;
      if (title === undefined || text === undefined || after === undefined) throw new Error("A new block needs a title, a text and the section it goes after (or \"short\").");
      const bad = clientTextProblem(title, { label: "The block's title", max: MAX_TITLE }) ?? clientTextProblem(text, { label: "The block's text", max: MAX_BLOCK_TEXT });
      if (bad) throw new Error(bad);
      if (!isAnchor(after)) throw new Error(`"${after}" is not a section to place a block after. Use "short" or one of: ${SECTION_IDS.join(", ")}.`);
      const on = b.on === undefined ? old?.on ?? true : !!b.on;
      if (old) Object.assign(old, { title, text, after, on });
      else {
        if (out.blocks.length >= MAX_BLOCKS) throw new Error(`At most ${MAX_BLOCKS} custom blocks on a draft: switch one off instead of adding more.`);
        out.blocks.push({ id: nextBlockId(out.blocks), title, text, after, on });
      }
    }
  }
  if (p.notes !== undefined) {
    if (!p.notes || typeof p.notes !== "object" || Array.isArray(p.notes)) throw new Error("notes is { sectionId: text }.");
    for (const [id, v] of Object.entries(p.notes)) {
      if (!isSectionId(id)) throw new Error(`Unknown section "${id}" in notes. The ids: ${SECTION_IDS.join(", ")}.`);
      if (v === null || (typeof v === "string" && !v.trim())) {
        if (out.notes[id]) out.notes[id].on = false;
        continue;
      }
      const text = String(v).replace(/\s+/g, " ").trim();
      const bad = clientTextProblem(text, { label: "The note", max: MAX_NOTE });
      if (bad) throw new Error(bad);
      out.notes[id] = { text, on: true };
    }
  }
  // A hidden section isn't also asked to lead.
  if (out.order) out.order = out.order.filter((id) => !out.hide.includes(id));
  return out;
}

/** Edits as stored (a row written by an older shape, or nothing) made whole. */
export function editsOf(raw: unknown): DraftEdits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<DraftEdits>;
  return { ...Object.fromEntries(["wins", "drops", "priorities", "extraWork"].filter(k => Array.isArray(r[k as keyof DraftEdits])).map(k => [k,r[k as keyof DraftEdits]])), ...(r.note ? {note:r.note} : {}), ...(r.glossary ? {glossary:r.glossary} : {}), ...(r.numberStrip ? {numberStrip:r.numberStrip} : {}), ...(r.content ? {content: r.content} : {}), ...(Array.isArray(r.searches) ? { searches: r.searches.map(String) } : {}), selection: r.selection && typeof r.selection === "object" ? (r.selection as Selection) : {}, kpis: Array.isArray(r.kpis) ? (r.kpis as KpiSpec[]) : [], order: Array.isArray(r.order) ? r.order.map(String) : null, hide: Array.isArray(r.hide) ? r.hide.map(String) : [], show: Array.isArray(r.show) ? r.show.map(String) : [], blocks: Array.isArray(r.blocks) ? r.blocks.map((b) => ({ id: String(b.id), title: String(b.title), text: String(b.text), after: String(b.after), on: b.on !== false })) : [], notes: r.notes && typeof r.notes === "object" ? Object.fromEntries(Object.entries(r.notes).map(([k, v]) => [k, { text: String((v as SectionNote).text ?? ""), on: (v as SectionNote).on !== false }])) : {} };
}
export function prefsOf(raw: unknown): ReportPrefs {
  try {
    return normalisePrefs(raw ?? {}, DEFAULT_PREFS);
  } catch {
    return { ...DEFAULT_PREFS, charts: { ...DEFAULT_PREFS.charts } };
  }
}

// --- what a report carries (resolved from both layers) -------------------------------------------------------------------------------------------------

/** What `renderReportHtml` reads, stored in the report so a rebuilt-in-another-brand draft and an approved page keep exactly what they were made with. */
export interface ReportCustom extends ReportCards {
  extraWork?: ExtraWorkLine[];
  content?: ContentEdits;
  numberStrip?: string[];
  clientContent?: ContentEdits;
  draftContent?: ContentEdits;
  settings?: ReportSettings;
  order: string[];
  hidden: string[];
  /** Custom blocks that are switched on. */
  blocks: { id: string; title: string; text: string; after: string; /** A chart block's drawn page, made at render time. */ html?: string }[];
  /** Notes under sections that are switched on. */
  notes: Record<string, string>;
  charts: { donut: boolean; bars: boolean };
  /** The client's defaults with this draft's choices laid over them. Absent: every section as built. */
  selection?: Selection;
  /** FIX 24: the report searches the rankings table, core services, results by service and city, wins and Google pictures read (absent: no list, every section as before). */
  reportSearches?: string[];
  /** The chart blocks switched on (their built numbers are in the report's `kpis`). */
  kpis?: KpiSpec[];
}

/** The client's preferences with this draft's edits laid over them. Null when nothing differs from a plain report. */
export function resolveCustom(prefs: ReportPrefs, edits: DraftEdits): ReportCustom | null {
  const hidden = uniq([...prefs.hidden, ...edits.hide]).filter((id) => !edits.show.includes(id) && !PINNED.includes(id));
  const order = (edits.order ?? prefs.order).filter((id) => !hidden.includes(id));
  const blocks = edits.blocks.filter((b) => b.on).map(({ id, title, text, after }) => ({ id, title, text, after }));
  const notes = Object.fromEntries(Object.entries(edits.notes).filter(([, n]) => n.on && n.text).map(([k, n]) => [k, n.text]));
  const selection = mergeSelection(prefs.selection, edits.selection);
  const reportSearches = (edits.searches ?? prefs.searches ?? []).filter(Boolean);
  const kpis = (edits.kpis ?? []).filter((k) => k.on);
  const content = {...prefs.content, ...edits.content};
  const numberStrip = edits.numberStrip ?? prefs.numberStrip;
  const cards = {wins:edits.wins, drops:edits.drops, priorities:edits.priorities, extraWork:edits.extraWork};
  const plain = !Object.values(cards).some(Boolean) && !numberStrip && !Object.keys(content).length && !prefs.settings && !hidden.length && !order.length && !blocks.length && !Object.keys(notes).length && prefs.charts.donut && prefs.charts.bars && !Object.keys(selection).length && !reportSearches.length && !kpis.length;
  return plain ? null : { ...cards, numberStrip, content, clientContent: prefs.content ?? {}, draftContent: edits.content ?? {}, order, hidden, blocks, notes, charts: { ...prefs.charts }, ...(prefs.settings ? { settings: settingsOf(prefs) } : {}), ...(Object.keys(selection).length ? { selection } : {}), ...(reportSearches.length ? { reportSearches } : {}), ...(kpis.length ? { kpis } : {}) };
}

// --- the page: sections in order, minus the hidden, plus notes and blocks ------------------------------------------------------------------------------

export interface IdSection extends BrandSection {
  id: string;
}
export const withId = (id: string, group: string, html: string): IdSection => ({ id, group, html: html.replace(/<section\b/, `<section data-report-scope="${esc(id)}"`) });

/** A section's heading as the client reads it. */
export const headingOf = (html: string): string => (/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1] ?? "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").trim();

const groupIndex = (g: string) => {
  const i = KIT_GROUPS.findIndex((x) => x.key === g);
  return i < 0 ? KIT_GROUPS.length : i;
};
/** The kit's own order: sections grouped as the kit lays them out (stable inside a group). */
const kitOrder = <T extends { group: string }>(xs: T[]) => xs.map((x, i) => ({ x, i })).sort((a, b) => groupIndex(a.x.group) - groupIndex(b.x.group) || a.i - b.i).map((e) => e.x);

const blockHtml = (b: { title: string; text: string; html?: string }) => b.html ??  `<section><h2>${esc(plainText(b.title))}</h2><div>${richText(b.text)}</div></section>`;
/** A section's own intro replaced by the report's choices: the first line under the heading. Revert = the override is cleared and the built intro is drawn. */
function withIntro(html: string, text: string): string {
  const p = `<p class="sub">${esc(plainText(text))}</p>`;
  return html.replace(/(<\/h2>)(\s*<div class="keep">)?(\s*<p class="sub">[\s\S]*?<\/p>)?/, (_m, h: string, keep: string | undefined) => `${h}${keep ?? ""}${p}`);
}
/** A note goes at the end of its section, in the report's own panel. */
function withNote(html: string, text: string): string {
  // A note that says the same words as text already in the section is printed once (the section's own words stay).
  const flat = (x: string) => x.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
  if (flat(html).includes(flat(plainText(text)))) return html;
  const at = html.lastIndexOf("</section>");
  const panel = `<div class="panel"><p>${esc(plainText(text))}</p></div>`;
  return at < 0 ? html + panel : html.slice(0, at) + panel + html.slice(at);
}

export interface Laid {
  /** In the order the page shows them, hidden ones removed, notes and blocks in. */
  sections: BrandSection[];
  /** True when the order is not the kit's own (the page then numbers a section each time its group changes). */
  inOrder: boolean;
}

/**
 * The sections as the page shows them. Default: the kit's order. With a custom order, the listed sections come first, in that order, and every other section
 * follows in the kit's order. A hidden section is removed (a custom block placed after it stays, in its place). A block goes right after its section; if
 * that section is not in this report it goes after the last section of the same part, else at the end.
 */
export function layOut(sections: IdSection[], custom: ReportCustom | null | undefined): Laid {
  const base = sections.some(s => s.group === "part1") ? sections : kitOrder(sections);
  if (!custom) return { sections: base, inOrder: false };
  const parents:Record<string,string> = sections.some(s=>s.group==="part1") ? {goals:"next",links:"pr",aiKeywords:"ai",offpageWork:"onpageWork",issues:"onpageWork",didItWork:"onpageWork",marketChanges:"rankings",googleShots:"mapGrid",gbpTable:"gbp"} : {};
  const listed = [...new Set(custom.order.flatMap((id) => base.filter((s) => s.id === (base.some(s=>s.id===id)?id:parents[id]??id))))];
  const seq = custom.order.length ? [...listed, ...base.filter((s) => !listed.includes(s))] : base;
  const present = new Set(seq.map((s) => s.id));
  const catalogGroup = (id: string) => sections.find((s) => s.id === id)?.group ?? null;
  // Where each block goes: right after its section; or after the last section of the same part; or the end.
  const anchorOf = (b: ReportCustom["blocks"][number]): string | null => {
    if (b.after === SHORT || present.has(b.after)) return b.after;
    return null;
  };
  const out: IdSection[] = [];
  const placed = new Set<string>();
  const pushBlocks = (after: string, group: string) => {
    for (const b of custom.blocks.filter((x) => anchorOf(x) === after && !placed.has(x.id))) {
      placed.add(b.id);
      out.push(withId(b.id, group, blockHtml(b)));
    }
  };
  pushBlocks(SHORT, CUSTOM_GROUP.key);
  for (const s of seq) {
    if (!custom.hidden.includes(s.id)) {
      const intro = custom.selection?.[s.id as SectionId]?.text?.intro;
      let html = intro ? withIntro(s.html, intro) : s.html;
      if (custom.notes[s.id]) html = withNote(html, custom.notes[s.id]);
      out.push(html === s.html ? s : { ...s, html });
    }
    pushBlocks(s.id, s.group);
  }
  // A block whose section isn't in this report: after the last section of its part (when the part is there), else at the end.
  for (const b of custom.blocks.filter((x) => !placed.has(x.id))) {
    const g = catalogGroup(b.after) ?? null;
    const last = g ? [...out].map((s, i) => ({ s, i })).filter((e) => e.s.group === g).pop() : null;
    const item = withId(b.id, g ?? CUSTOM_GROUP.key, blockHtml(b));
    if (last) out.splice(last.i + 1, 0, item);
    else out.push(item);
  }
  return { sections: out, inOrder: true };
}

/** The sections as a plain outline: what a person (or Claude) reads to see the page without its HTML. */
export function outlineOf(sections: IdSection[], custom: ReportCustom | null | undefined): { position: number; id: string; heading: string; kind: "section" | "block"; note?: string }[] {
  const laid = layOut(sections, custom).sections as IdSection[];
  return laid.map((s, i) => {
    const block = custom?.blocks.some((b) => b.id === s.id);
    return { position: i + 1, id: s.id, heading: headingOf(s.html), kind: block ? ("block" as const) : ("section" as const), ...(custom?.notes[s.id] ? { note: custom.notes[s.id] } : {}) };
  });
}
