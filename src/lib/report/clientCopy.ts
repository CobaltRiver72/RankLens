// FIX 17, stage 5: what may be printed as a client's "Next priorities" and in their work list.
//
//  - A priority says what is NEW and still to do. A task done this month is not next month's priority (a sentence that says the same as a line of the work list is left out),
//    and a past-tense line ("We cleaned up your Google listing name") is finished work, never a priority.
//  - Internal wording never reaches a client: the agency, a placeholder like /blog/<slug>/, redirect codes ("301 the 100 dead blog URLs"), schema jargon like "Person schema",
//    "Unassigned", and the shop talked about in the third person ("Confirm Huncho's Friday closing time").
// The owner's own edited lines are never rewritten here: the consistency gate says when one of them has any of this. Pure.

/** Verbs that end in "ed" and are not a past tense. */
const NOT_PAST = new Set(["embed", "need", "speed", "proceed", "feed", "exceed", "succeed", "bleed", "shed", "seed", "indeed", "red", "weed", "reed", "breed", "heed", "freed", "hundred"]);
const IRREGULAR_PAST = new Set(["built", "made", "sent", "got", "put", "set", "wrote", "ran", "did", "gave", "took", "found", "kept", "left", "began", "chose", "fixed", "cleaned"]);
/** True when a sentence is written as finished work ("We cleaned up …", "Updated …", "Built …"): not something still to do. */
export function isFinishedWork(sentence: string): boolean {
  const t = sentence.trim().replace(/^we\s+(?:have\s+|had\s+)?/i, "").replace(/^[“"'‘]+/, "");
  const first = /^[A-Za-z][A-Za-z'-]*/.exec(t)?.[0].toLowerCase();
  if (!first) return false;
  if (/^(?:weekly|monthly|daily|today|tomorrow|next|this|your|the|all|each|every|one|two|three)$/.test(first)) return false;
  if (NOT_PAST.has(first)) return false;
  return IRREGULAR_PAST.has(first) || (/ed$/.test(first) && first.length > 4);
}

const INTERNAL: [RegExp, string][] = [
  [/\bagency\b/i, "the agency"],
  [/<[a-z][^>]*>|\[[A-Z_ ]{3,}\]/, "a placeholder"],
  [/(?:^|\s)\/[a-z0-9][\w-]*\/[\w<>-]*/i, "a site path"],
  [/\b30[1278]\b/, "a redirect code"],
  [/\bPerson schema\b|\bsameAs\b|\bJSON-?LD\b|\bnoindex\b|\bhreflang\b|\brobots\.txt\b|\bwp-admin\b/i, "technical jargon"],
  [/\bdead (?:blog )?URLs?\b/i, "internal wording"],
  [/\bUnassigned\b|\bTODO\b|\bTBD\b/, "an internal marker"],
  // a package name or its allowance is the agency's own terms ("Foundation: 1 per month"), never client copy (FIX 18 batch 9)
  [/(?:^|[\s.])[A-Z][A-Za-z]+: \d+ (?:[a-z]+ )?per (?:month|week|year)\b|\b\d+ per (?:month|week|year)\b|\b(?:Foundation|Clarity|Growth)\s+(?:package|plan|tier)\b|\b(?:Foundation|Clarity|Growth):/, "package terms (a package name or its allowance)"],
];
/** Why a line must not reach a client, or null. */
export function internalWording(text: string): string | null {
  for (const [re, why] of INTERNAL) if (re.test(text)) return why;
  return null;
}
/** The shop talked about in the third person: its whole name, or its first word with "'s" ("Huncho's"). A report speaks to "you" and "your shop". */
export function thirdPerson(text: string, name: string | undefined | null): boolean {
  const n = String(name ?? "").trim();
  if (!n) return false;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`\\b${esc(n)}\\b`, "i").test(text)) return true;
  const first = n.split(/\s+/)[0];
  return first.length >= 4 && new RegExp(`\\b${esc(first)}['’]s\\b`, "i").test(text);
}
/** Why one line of client copy is refused, or null. */
export const clientCopyProblem = (text: string, clientName?: string | null): string | null => {
  const why = internalWording(text);
  if (why) return `it has ${why}`;
  if (thirdPerson(text, clientName)) return "it talks about the shop in the third person";
  return null;
};

// --- the same task, said twice ---
const SYN: Record<string, string> = { benchmark: "compare", benchmarked: "compare", compared: "compare", compare: "compare", comparison: "compare", comparing: "compare", leading: "rival", competing: "rival", competitor: "rival", competitors: "rival", rivals: "rival", rival: "rival", top: "rival", nearby: "rival" };
const STOP = new Set(["your", "you", "the", "and", "for", "with", "against", "near", "real", "that", "this", "from", "into", "onto", "are", "was", "have", "will", "about", "more", "some", "new", "each", "all", "its", "our", "out", "off", "can", "get", "one", "two"]);
const stem = (w: string) => { const s = SYN[w] ?? w; return SYN[w] ? s : s.replace(/(?:ing|ed|es|s)$/, (m) => (s.length - m.length >= 4 ? "" : m)); };
const tokens = (t: string): Set<string> => new Set((t.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map(stem));
/** True when a priority sentence says (nearly) what a line of this month's finished work already says: at least three words of it, and three quarters of them, are in that line. */
export function sameTask(priority: string, done: string): boolean {
  const p = tokens(priority), d = tokens(done);
  if (p.size < 3) return false;
  let hit = 0;
  for (const w of p) if (d.has(w)) hit++;
  return hit >= 3 && hit / p.size >= 0.75;
}

// --- FIX 18 R5/R6: plain owner words for a next priority, and a NEW step, never this month's work said again ---
/** Capitalised verbs a run-on ("Check technical issues before making fixes Prepare an SEO blog") starts a new sentence with. */
const STEP_VERBS = "Prepare|Review|Add|Choose|Check|Compare|Improve|Fix|Publish|Start|Remove|Use|Show|Write|Make|Update|Connect";
/** Whole sentences of stored plan copy that are shop-owner-unfriendly or repeat finished work, and the plain NEW step each one says instead. First match wins; "" drops the sentence. */
const PLAIN_STEPS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^review your google listing against the services you offer\.?$/i, () => "Add the services you offer that are still missing from your Google listing."],
  [/^(?:weekly updates:\s*)?(?:prepare|start|publish)\b[^.]*?\b(?:google )?(?:listing )?posts?\b(?: on your google listing)?(?: about (.+?))?\.?$/i, (m) => `Publish a new post on your Google listing every week${m[1] ? ` about ${m[1]}` : ""}.`],
  [/^(?:compare|review|benchmark) your (?:\w+ )?listing (?:with|against) (?:real |the )?(?:competing|leading|top) (?:shops|businesses)\.?$/i, () => "Use what we found about the top shops to close the gaps on your Google listing."],
  [/^review (?:the )?hidden (?:business|website|service)(?: and (?:business|website|service))? information on (.+?)\.?$/i, (m) => `Add the behind-the-scenes business details Google reads to ${m[1]}.`],
  // FIX 19 item 8 (Mr. Dentless): the plan's "Improve website access and missing-page responses" in owner words
  [/^improve (?:the |your )?(?:website|site) access and (?:missing-page responses?|pages that no longer exist)\.?$/i, () => "Fix pages that no longer open."],
  [/^improve (?:the |your )?(?:website|site) access\.?$/i, () => "Make sure visitors and Google can reach your website."],
  [/^choose fitting new types\.?$/i, () => ""],
  [/^check technical issues before making fixes\.?$/i, () => "Fix the technical problems we found on your website."],
  [/^add suitable hidden website information and fix technical issues for your services\.?$/i, () => "Add the behind-the-scenes details Google reads on your service pages and fix the technical problems we found."],
  [/^prepare (?:an?|\d+) (?:seo )?blog(?: post)?s? and (?:an?|\d+) location pages?(?: for your website)?\.?$/i, () => "Write a new blog post and a page for a nearby area you serve."],
  [/^prepare (?:an?|\d+) (?:seo )?blog(?: post)?s?(?: for your website)?\.?$/i, () => "Write a new blog post for your website."],
  [/^prepare (?:an?|\d+) location pages?(?: for your website)?\.?$/i, () => "Add a page for a nearby area you serve."],
];
/** Inline replacements inside a sentence that stays. */
const PLAIN_WORDS: [RegExp, string][] = [
  [/\bpoint your old blog addresses to the new ones\b/gi, "make sure links to your old blog posts reach the right pages"],
  [/\bmissing-page responses?\b/gi, "pages that no longer exist"],
  [/\bhidden (?:business|website|service)(?: and (?:business|website|service))? information\b/gi, "behind-the-scenes business details"],
  [/\bhidden (business|website|service|address)((?: and (?:business|website|service))?) (details|information)\b/gi, "behind-the-scenes $1$2 $3"],
  [/\b(?:add|adding) suitable schema types\b/gi, "add the right behind-the-scenes details"],
  [/\bschema(?: types| markup)?\b/gi, "behind-the-scenes details"],
  [/\bSEO blogs\b/g, "blog posts"],
  [/\bSEO blog\b/g, "blog post"],
];
/** One sentence of a next priority in plain words: the sentence, a replacement, or "" (left out). */
export function plainStep(sentence: string): string {
  let t = sentence.trim();
  for (const [re, say] of PLAIN_STEPS) { const m = re.exec(t); if (m) return say(m); }
  for (const [re, to] of PLAIN_WORDS) t = t.replace(re, to);
  t = t.replace(/^[a-z]/, (c) => c.toUpperCase());
  return /[.!?]$/.test(t) ? t : `${t}.`;
}
/** A priority card's text with run-on sentences split where a new step begins ("…before making fixes Prepare…"). */
const splitRunOns = (t: string) => t.replace(new RegExp(`([a-z])\\s+(?=(?:${STEP_VERBS})\\b)`, "g"), "$1. ");

// --- FIX 18: the TASK behind a line, and the stage it is at ---
/** What a line of work is about, whatever its words ("Developed a new services structure for your Google listing" and "Review your Google listing against the services you offer" are one task). */
const TASKS: [string, RegExp][] = [
  ["listing-competitors", /(?:compar|benchmark|top shops|competing|leading shops|rival)/i],
  ["listing-posts", /\bposts?\b/i],
  ["listing-services", /\b(?:services?|categor(?:y|ies))\b/i],
  // FIX 19 item 7: "Review your Google listing for car audio and window tinting" is the listing's services looked over (no word "services" in it): the same task as "Developed a new services structure"
  ["listing-services", /^\s*(?:we (?:will )?)?review (?:your|the) (?:google (?:business )?(?:profile|listing)|listing) (?:for|against)\b/i],
];
const IS_LISTING = /\b(?:google (?:business )?(?:profile|listing)|your (?:\w+ ){0,2}listing)\b/i;
const TASKS_SITE: [string, RegExp][] = [
  ["blog", /\bblog/i],
  ["location-page", /\blocation pages?\b|page for a nearby area/i],
  ["site-technical", /\b(?:technical|schema|behind-the-scenes|redirects?|sitemap|indexing)\b/i],
  ["links", /\b(?:cloud links|directories|citations|backlinks?)\b/i],
  ["press", /\bpress release\b/i],
  ["keywords", /\bsearches your customers use\b|\bkeywords?\b/i],
];
/** The task a line is about, or null. */
export function taskOf(line: string): string | null {
  if (/\bgoogle (?:listing |business profile )?posts?\b|\bposts? on your google\b/i.test(line)) return "listing-posts";
  if (IS_LISTING.test(line)) for (const [id, re] of TASKS) if (re.test(line)) return id;
  for (const [id, re] of TASKS_SITE) if (re.test(line)) return id;
  return null;
}
/** "plan": looking, comparing, mapping, preparing (the thinking before the work); "do": the change itself. */
export function stageOf(line: string): "plan" | "do" {
  const t = line.trim().replace(/^(?:we\s+(?:will\s+)?|weekly updates:\s*|in \w+,? )/i, "");
  return /^(?:review|compar|benchmark|mapp?ed? out|map out|identif|research|audit|check|plan|prepar|develop|analy|select|draft|assess|look)/i.test(t) ? "plan" : "do";
}
/** The NEW step that follows a planning task that is already done this month. */
export const NEXT_STEP_AFTER: Record<string, string> = {
  "listing-competitors": "Use what we found about the top shops to close the gaps on your Google listing.",
  "listing-services": "Add the services you offer that are still missing from your Google listing.",
  "listing-posts": "Publish a new post on your Google listing every week.",
};
/** FIX 20 item 6 (Precision): "Rebuilt the services list on your Google listing, adding new services" is the services work done; a Next step "Add the services you offer that are still missing" then says the opposite, so it becomes a new step. */
export const STILL_MISSING_SERVICES = "Add the services you offer that are still missing from your Google listing.";
export const AFTER_SERVICES_ADDED = "Add a short description to each service on your Google listing.";
export const SERVICES_ADDED = /\b(?:rebuilt|rebuilding|added|adding)\b[^.]*\bservices\b/i;
/** True when a next priority is the same task at the same planning stage as finished work: a repeat, not a next step. */
export function repeatsFinishedWork(next: string, done: readonly string[]): string | null {
  const task = taskOf(next);
  if (!task || stageOf(next) !== "plan") return null;
  return done.find((d) => taskOf(d) === task && stageOf(d) === "plan") ?? null;
}

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
export interface PriorityCardLike { text: string; date?: string }
/**
 * An automatic priority card without the sentences that are not priorities: finished work, internal wording, the shop in the third person, and a task this month's work
 * list already says. A card with nothing left is dropped. `removed` says what went and why (for the Reports screen's notes). Cards the owner wrote are returned as they are.
 */
export function cleanPriorities<T extends PriorityCardLike>(cards: readonly T[], o: { done: readonly string[]; clientName?: string | null; owner?: boolean }): { cards: T[]; removed: { text: string; why: string }[] } {
  if (o.owner) return { cards: [...cards], removed: [] };
  const removed: { text: string; why: string }[] = [];
  const out: T[] = [];
  const said = new Set<string>();
  for (const c of cards) {
    const keep: string[] = [];
    for (const s0 of sentences(splitRunOns(c.text))) {
      const bad0 = internalWording(s0);
      let s = bad0 || thirdPerson(s0, o.clientName) || isFinishedWork(s0) ? s0 : plainStep(s0);
      if (!s) continue;
      // the same planning task as finished work becomes the NEW step that follows it (a repeat of "benchmarked" is "use what we found"), once per card
      const again = repeatsFinishedWork(s, o.done), task = taskOf(s);
      if (again && task && NEXT_STEP_AFTER[task]) { s = NEXT_STEP_AFTER[task]; if (keep.includes(s)) continue; }
      if (s === STILL_MISSING_SERVICES && o.done.some((d) => SERVICES_ADDED.test(d) && IS_LISTING.test(d))) { s = AFTER_SERVICES_ADDED; if (keep.includes(s)) continue; }
      const bad = internalWording(s) ? `it has ${internalWording(s)}` : thirdPerson(s, o.clientName) ? "it talks about the shop in the third person" : isFinishedWork(s) ? "it is written as finished work" : o.done.some((d) => sameTask(s, d)) || repeatsFinishedWork(s, o.done) ? "this month's work list already says it" : null;
      if (bad) removed.push({ text: s, why: bad });
      else keep.push(s);
    }
    // the same step in two cards is said once (the first card keeps it); a card with nothing left is dropped
    const fresh = keep.filter((x) => { const k = x.toLowerCase().replace(/[^a-z0-9]+/g, ""); if (said.has(k)) { removed.push({ text: x, why: "an earlier priority already says it" }); return false; } said.add(k); return true; });
    if (fresh.length) out.push({ ...c, text: fresh.join(" ") });
  }
  return { cards: out, removed };
}
