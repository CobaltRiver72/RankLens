import { CLOUD_DEFINITION } from './cloudWords.ts';
// Shared report words. Saved once for the agency; reports freeze their resolved
// settings so approval never changes a page when defaults are edited later.
import { clientTextProblem, normaliseNote, type ReportPrefs, type DraftEdits } from "./custom.ts";
import { copyText } from "./content.ts";
import { esc } from "./brand/parts.ts";

export const CEO_NOTE = `**A Note Before You Read This Report**

Our number one goal is to give you reports that are accurate and honest. That has gotten harder.

Search is changing fast. More people now ask ChatGPT or Google's Gemini to find a shop, instead of typing into Google. The tools we use to count rankings and visits do not always agree with each other. That includes Google's own tools. For about seven years, SEO was reported one way. That way no longer gives a clean picture.

So this report leans on the numbers we trust most. In some places, we will tell you plainly that a number is shaky and why. When our own checks look different from what a tool shows, we will show you both.

We believe Google is working to fix this. Part of our job is to watch for it every week and change how we report as things get better. We will keep watching and do our best to keep these reports accurate.`;
export interface GlossaryTerm { term: string; forms: string[]; definition: string; off?: boolean }
const seed = (term: string, definition: string, forms: string[] = []): GlossaryTerm => ({term, definition, forms});
export const VISIBILITY_DEFINITION = 'A score out of 100 for how well your shop shows up. It is the average of the share of your searches on page 1 of Google, in the top 3 of the Google map, the map spots in the top 3 and the AI answers that name you.';
/** The same sentence for a client whose report shows no AI data. */
export const VISIBILITY_DEFINITION_NO_AI = 'A score out of 100 for how well your shop shows up. It is the average of the share of your searches on page 1 of Google, in the top 3 of the Google map and the map spots in the top 3.';
export const AI_GLOSSARY_TERMS = ["ai search", "google's ai box"];
export const REPORT_GLOSSARY: readonly GlossaryTerm[] = [
  seed("Ranking", "where your shop shows up on Google's list. The top shop appears first.", ["rank", "ranks", "rankings", "position"]),
  seed("Average position", "Google's measured average across the search appearances it recorded. It varies by search, device, place and date."),
  seed("Appearances (impressions)", "how many times your shop showed up on someone's screen.", ["appearances", "appearance", "appeared", "impressions"]),
  seed("Clicks", "how many times someone tapped your link.", ["clicked", "click"]),
  seed("Organic", "free results, not ads."),
  seed("Google Business Profile", "your shop's listing with the map, phone number, and photos.", ["business profile", "GBP"]),
  seed("Cloud links", CLOUD_DEFINITION, ["cloud link"]),
  seed("Links", "other websites that point to yours. Google treats them like votes of trust."),
  seed("Listings", "your shop's name, address, and phone number on sites like Yelp."),
  seed("Schema", "hidden information on your website that tells Google what your business is and what you sell."),
  seed("AI search", "tools like ChatGPT and Gemini that answer questions in a chat instead of a list of links.", ["AI tools", "AI answers", "ChatGPT", "Gemini"]),
  seed("Algorithm", "the rules Google uses to decide who shows up first."),
  seed("Search visibility", VISIBILITY_DEFINITION, ["market share", "share of the market"]),
  seed("Map grid", "a check of the Google map from many spots around your shop. It shows where nearby customers see you near the top.", ["grid"]),
  seed("Google map top three", "the three shops Google shows first on the map, above the regular list.", ["map pack", "top 3 on the map", "map's top 3", "map top 3", "top three on the Google map"]),
  seed("SERP top 3 map", "the share of the searches we track where your shop is one of the first three shops in the Google map box.", ["Google map box"]),
  seed("Leads", "calls, form fills and other ways a customer reached out after visiting from Google."),
  seed("Press release", "a short news story about your business, sent to news and business websites that then publish it."),
  seed("Google's AI box", "the short answer Google writes at the top of some searches.", ["AI Overview", "AI box"]),
  seed("First page", "the first page of Google's regular results.", ["page 1"]),
];
export const termKey = (s: string) => s.trim().toLocaleLowerCase();
export interface EditorialDefaults { note?: {text: string}; glossary?: Record<string, GlossaryTerm | null> }
export interface ReportEditorial {
  note: {text: string; off: boolean; source: "agency" | "client" | "draft"; builtIn: boolean};
  glossary: GlossaryTerm[];
  overrides: Record<string, string | false>;
}
export function glossaryOf(defaults: EditorialDefaults = {}): GlossaryTerm[] {
  const terms = new Map(REPORT_GLOSSARY.map(t => [termKey(t.term), {...t, forms:[...t.forms]}]));
  for (const [key, term] of Object.entries(defaults.glossary ?? {})) if (term) terms.set(key, term);
  return [...terms.values()];
}
export function resolveEditorial(defaults: EditorialDefaults = {}, prefs: ReportPrefs = {} as ReportPrefs, edits: DraftEdits = {} as DraftEdits): ReportEditorial {
  const chosen = edits.note ?? prefs.note ?? defaults.note ?? {text:CEO_NOTE};
  return {
    note: {text: "text" in chosen ? chosen.text : "", off:"off" in chosen, source:edits.note ? "draft" : prefs.note ? "client" : "agency", builtIn:!edits.note && !prefs.note && !defaults.note},
    glossary: glossaryOf(defaults), overrides:edits.glossary ?? {},
  };
}
export function patchEditorial(before: EditorialDefaults, raw: unknown): EditorialDefaults {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Give note or glossary entries.");
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some(k => !["note", "entries"].includes(k))) throw new Error("Use note or entries.");
  const after = structuredClone(before);
  if (r.note !== undefined) after.note = normaliseNote(r.note) as {text:string} | undefined;
  if (r.entries !== undefined) {
    if (!Array.isArray(r.entries) || r.entries.length > 100) throw new Error("entries is a list of at most 100 terms.");
    after.glossary ??= {};
    for (const entry of r.entries) {
      if (!entry || typeof entry !== "object" || Object.keys(entry).some(k => !["term", "forms", "definition", "off", "revert"].includes(k))) throw new Error("Each term uses term, forms, definition, off or revert.");
      if (typeof entry.term !== "string") throw new Error("Give the glossary term as text.");
      if (entry.revert !== undefined && typeof entry.revert !== "boolean") throw new Error("revert must be true or false.");
      const term = entry.term.trim(), key = termKey(term);
      if (!term || term.length > 100 || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Give a term of at most 100 characters.");
      const old = glossaryOf(after).find(t => termKey(t.term) === key);
      if (entry.revert === true) { after.glossary[key] = REPORT_GLOSSARY.some(t => termKey(t.term) === key) ? null : old ? {...old, off:true} : null; continue; }
      if (entry.off !== undefined && typeof entry.off !== "boolean") throw new Error("off must be true or false.");
      const definition = entry.definition ?? old?.definition;
      if (typeof definition !== "string") throw new Error("A new term needs a definition.");
      const why = clientTextProblem(definition, {label:"The glossary definition", max:600});
      if (why) throw new Error(why);
      // Seed labels intentionally explain terms such as impressions. New labels
      // pass the same word check; matching forms are nonprinting phrases.
      if (!REPORT_GLOSSARY.some(t => termKey(t.term) === key)) {
        const bad = clientTextProblem(term, {label:"The glossary term", max:100});
        if (bad) throw new Error(bad);
      }
      const forms = entry.forms ?? old?.forms ?? [];
      if (!Array.isArray(forms) || forms.length > 30 || forms.some(f => typeof f !== "string" || !f.trim() || f.length > 100)) throw new Error("forms is a list of at most 30 short phrases.");
      after.glossary[key] = {term:old?.term ?? term, definition:definition.trim(), forms:forms.map(f => f.trim()), off:entry.off ?? old?.off ?? false};
    }
  }
  return after;
}
export function noteHtml(note: ReportEditorial["note"]): string {
  if (note.off) return "";
  const paras = note.text.split(/\n\s*\n/).filter(p => p.trim());
  return `<section id="note" class="report-note">${paras.map((p, i) => i === 0 && /^\*\*[^\n]+\*\*$/.test(p.trim()) ? `<h2>${esc(p.trim().slice(2,-2))}</h2>` : `<p>${esc(p).replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/\n/g,"<br>")}</p>`).join("")}</section>`;
}
/** Only visible body text counts: no attributes, style, hidden nodes, or prior
 * glossary definitions. Run after section choices and per-item copy edits. */
export function renderedText(html: string): string {
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  // The contents list at the top names sections; it is not a place a word is "used" (Fix 15: a term that no longer appears in the body leaves Words used).
  return copyText(body.replace(/<!--sp:toc-->[\s\S]*?<!--\/sp:toc-->/g," ").replace(/<(script|style|title|desc)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<!--[\s\S]*?-->/g," "));
}
function normalized(s: string): string { return s.toLocaleLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g," "); }
function firstForm(text: string, term: GlossaryTerm): number {
  let first = Infinity;
  for (const form of [term.term, ...term.forms]) {
    const f = normalized(form).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    // Singular/plural forms, with whole-word boundaries: 'organic' never
    // matches 'inorganic'. Multiword forms can span line and tag boundaries.
    const stem = f.endsWith("s") && !f.endsWith("ss") ? f.slice(0,-1)+"s?" : f+"s?";
    const match = new RegExp(`\\b${stem}\\b`,"i").exec(text);
    if (match) first = Math.min(first, match.index);
  }
  return first;
}
export function glossaryEntries(html: string, editorial: ReportEditorial, o: {ai?: boolean} = {}): (GlossaryTerm & {source:"agency"|"draft"; first:number})[] {
  const visibility = o.ai === false ? VISIBILITY_DEFINITION_NO_AI : VISIBILITY_DEFINITION;
  const text = normalized(renderedText(html));
  const terms=editorial.glossary.filter(t=>!["cloud links","search visibility"].includes(termKey(t.term)));
  terms.push(seed("Cloud links",CLOUD_DEFINITION,["cloud link"]),seed("Search visibility",visibility,["market share","share of the market"]));
  return terms.flatMap(term => {
    const key = termKey(term.term).replace(/’/g,"'"), override = editorial.overrides[termKey(term.term)];
    // A client whose report shows no AI data never reads the AI words, whatever the opening note says.
    if (o.ai === false && AI_GLOSSARY_TERMS.includes(key)) return [];
    if (!["cloud links","search visibility"].includes(key) && (term.off || override === false)) return [];
    const first = firstForm(text, term);
    return Number.isFinite(first) ? [{...term, definition:key==="cloud links"?CLOUD_DEFINITION:key==="search visibility"?visibility:typeof override === "string" ? override : term.definition, source:!["cloud links","search visibility"].includes(key) && typeof override === "string" ? "draft" as const : "agency" as const, first}] : [];
  }).sort((a,b) => a.first-b.first);
}
export function glossaryHtml(entries: ReturnType<typeof glossaryEntries>): string {
  return `<section id="glossary"><h2>Words Used in This Report</h2>${entries.map(t => `<p><strong>${esc(t.term)}:</strong> ${esc(t.definition)}</p>`).join("")}</section>`;
}
