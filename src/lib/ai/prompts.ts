// Suggested prompts, generated from a client's tracked keywords. NOTHING is sent unseen: these are suggestions the user reviews,
// edits and saves (docs/LOCAL-AND-AI-PLAN.md, "Prompt sets"). Per keyword a "best ... in {city}" prompt and a question; about six
// about the business and against its competitors; "near me" prompts only when a point is known (the platforms that take
// coordinates). Pure.

import { norm } from "./identity.ts";
import { MAX_PROMPT_CHARS, type AiPrompt, type PromptKind } from "./types.ts";

export interface KeywordIn {
  query: string;
  location?: string;
  tier?: "money" | "supporting";
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

/** A prompt's id follows its text, so generating again never makes a second copy of one the user already has. */
export const promptId = (text: string) => `ai|${hash(norm(text))}`;

const STATE = /^(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|florida)$/;

/** The service in a keyword: the query without its city and state words ("ceramic coating naples fl" → "ceramic coating"). */
export function serviceOf(query: string, location?: string): string {
  const drop = new Set(norm(location ?? "").split(" ").filter(Boolean));
  const words = norm(query).split(" ").filter((w) => w && !drop.has(w) && !STATE.test(w) && w !== "near" && w !== "me");
  return words.join(" ").trim();
}

/** "Naples, FL" from a keyword's location, as the user wrote it. */
const cityOf = (location?: string) => (location ?? "").trim();

const kind = (k: PromptKind, text: string, extra: Partial<AiPrompt> = {}): AiPrompt => ({ id: promptId(text), text: text.slice(0, MAX_PROMPT_CHARS), kind: k, starred: false, active: true, createdAt: 0, ...extra });

export interface Generated {
  prompts: AiPrompt[];
  notes: string[];
}

/**
 * Suggested prompts. `existing` ones (by id) are left out. `point`: a map point is known, so "near me" prompts are made.
 */
export function generatePrompts(o: { clientName: string; keywords: readonly KeywordIn[]; competitors: readonly string[]; point?: boolean; existing?: readonly AiPrompt[]; max?: number }): Generated {
  const notes: string[] = [];
  const have = new Set((o.existing ?? []).map((p) => p.id));
  const out: AiPrompt[] = [];
  const push = (p: AiPrompt) => {
    if (have.has(p.id) || out.some((x) => x.id === p.id)) return;
    out.push(p);
  };
  // Money keywords first, then the rest.
  const kws = [...o.keywords].sort((a, b) => Number(b.tier === "money") - Number(a.tier === "money"));
  const city = cityOf(kws.find((k) => k.location)?.location);
  const services: { service: string; city: string; keyword: string }[] = [];
  for (const k of kws) {
    const service = serviceOf(k.query, k.location);
    const c = cityOf(k.location) || city;
    if (!service || services.some((s) => s.service === service && norm(s.city) === norm(c))) continue;
    services.push({ service, city: c, keyword: k.query });
  }
  for (const s of services) {
    const where = s.city ? ` in ${s.city}` : "";
    push(kind("commercial", `Who is the best for ${s.service}${where}?`, { keyword: s.keyword }));
    push(kind("question", `How much does ${s.service}${where} cost, and who does it well?`, { keyword: s.keyword }));
  }
  if (!services.length) notes.push("No tracked keywords with a service in them yet: add some in Rank Tracker, or write prompts by hand.");

  // About the business, and against its competitors.
  const name = o.clientName;
  const top = services[0];
  const where = city ? ` in ${city}` : "";
  if (top) push(kind("brand", `Is ${name} good for ${top.service}${where}?`, { keyword: top.keyword }));
  push(kind("brand", `What do customers say about ${name}${where}?`));
  push(kind("brand", `Is ${name} worth it?`));
  if (services[1]) push(kind("brand", `Does ${name} do ${services[1].service}${where}?`, { keyword: services[1].keyword }));
  for (const c of o.competitors.slice(0, 2)) push(kind("compare", `${name} vs ${c}: which is better${where}?`));
  if (!o.competitors.length) notes.push("No competitors chosen yet, so no 'versus' prompts were made: choose them in Rank Tracker.");

  // "Near me": only where a coordinate is sent.
  if (o.point) for (const s of services.slice(0, 3)) push(kind("near-me", `${s.service} near me`, { keyword: s.keyword }));
  else notes.push("'Near me' prompts need a map point for the business (it is sent as the place being asked from): none were made.");

  const max = o.max ?? 32;
  if (out.length > max) {
    notes.push(`${out.length - max} more prompts were possible; the first ${max} are shown.`);
    out.length = max;
  }
  return { prompts: out, notes };
}

/** A prompt as typed, checked: text 1–500 characters, a known kind. Returns the problem, or null. */
export function promptProblem(p: Pick<AiPrompt, "text" | "kind">): string | null {
  const t = (p.text ?? "").trim();
  if (!t) return "A prompt needs some text.";
  if (t.length > MAX_PROMPT_CHARS) return `A prompt is at most ${MAX_PROMPT_CHARS} characters (this one is ${t.length}).`;
  if (!["commercial", "question", "brand", "compare", "near-me"].includes(p.kind)) return `Unknown kind "${p.kind}".`;
  if (/shop[^\p{L}\p{N}]{0,3}positioner/iu.test(t) || /disavow/i.test(t)) return "That text breaks a RankLens rule.";
  return null;
}

/**
 * The prompts as saved: one whose wording changed gets the id of its new wording (as a new prompt does). Ids are kept per question,
 * and an edited prompt kept its old id, so the next cycle's "lost / gained" compared answers to two different questions.
 */
export function withPromptIds(prompts: readonly AiPrompt[], saved: readonly AiPrompt[]): AiPrompt[] {
  const before = new Map(saved.map((p) => [p.id, p.text]));
  return prompts.map((p) => {
    const was = before.get(p.id);
    const reworded = was === undefined || promptId(was) !== promptId(p.text);
    return reworded && p.id !== promptId(p.text) ? { ...p, id: promptId(p.text) } : p;
  });
}
