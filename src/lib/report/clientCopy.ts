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
  for (const c of cards) {
    const keep: string[] = [];
    for (const s of sentences(c.text)) {
      const bad = internalWording(s) ? `it has ${internalWording(s)}` : thirdPerson(s, o.clientName) ? "it talks about the shop in the third person" : isFinishedWork(s) ? "it is written as finished work" : o.done.some((d) => sameTask(s, d)) ? "this month's work list already says it" : null;
      if (bad) removed.push({ text: s, why: bad });
      else keep.push(s);
    }
    if (keep.length) out.push({ ...c, text: keep.join(" ") });
  }
  return { cards: out, removed };
}
