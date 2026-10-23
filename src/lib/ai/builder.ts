// ---------------------------------------------------------------------------
// The AI prompt builder (docs/ONBOARDING-PLAN.md Part 2 #7): Kalraj's hand-written pattern of 16 prompts, drafted from what RankLens already knows about
// the client, for HIS review, instead of the mechanical 32 that generatePrompts makes.
//
//   6  best / who to hire   (kind "commercial": 3 in the home city, 3 asking who to hire in the other cities served)
//   3  cost                 (kind "question")
//   3  near me              (kind "near-me")
//   2  compare              (service against service, brand against brand)
//   2  brand                (kind "brand": about the client by name; not counted in share of voice)
// and 5 of them starred (run daily): the three "best" questions for the Core services in the home city, the first near-me and the first cost question.
//
// Built from the client's Core services (the 3 it most wants to win), its home city and the other cities it serves, the brands it installs and the
// competitors chosen for it. It also fills the aliases: the names that count as the client (its Google name, legal name, other names) and as each
// competitor (the names the map checks show for its domain). A draft only: nothing is saved here; set_ai_prompts saves what he approves.
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

import { normalizeDomain } from "../projectDomain.ts";
import { norm } from "./identity.ts";
import { MAX_STARRED, type AiAliases, type AiPrompt, type PromptKind } from "./types.ts";
import { MAX_PROMPT_CHARS } from "./types.ts";
import { promptId, promptProblem } from "./prompts.ts";

/** The pattern: how many prompts of each kind. 16 in all. */
export const PATTERN: Record<PromptKind, number> = { commercial: 6, question: 3, "near-me": 3, compare: 2, brand: 2 };
export const PATTERN_TOTAL = 16;

export interface BuilderService {
  name: string;
  core?: boolean;
  mainKeyword?: string;
  /** The brands the client installs for this service (names), for the brand-against-brand question. */
  brands?: string[];
}

export interface BuilderCompetitor {
  /** A bare domain, when known. */
  domain?: string;
  /** The names the competitor goes by (its Google listing's name; whatever RankLens has seen). */
  names?: string[];
}

export interface BuilderInput {
  clientName: string;
  /** "Alpharetta, GA": the home city with its state. */
  homeCity?: string;
  /** The other cities served, "Roswell, GA". */
  cities?: readonly string[];
  services: readonly BuilderService[];
  brands?: readonly string[];
  competitors?: readonly BuilderCompetitor[];
  /** Names that already identify the client in an AI answer (not repeated as aliases). */
  clientNames?: readonly string[];
  /** The aliases saved today (kept, and added to). */
  aliases?: AiAliases | null;
  /** The client's own domain (its stem is not an alias; a different spelling of the name is). */
  domain?: string;
}

export interface DraftPrompt {
  text: string;
  kind: PromptKind;
  starred: boolean;
  /** What it is for, in a few words: "best, Window Tinting, Alpharetta". */
  why: string;
}

export interface PromptDraft {
  prompts: DraftPrompt[];
  mix: Record<PromptKind, number>;
  starred: number;
  /** The aliases as they would be saved (the saved ones kept, the new names added). */
  aliases: AiAliases;
  aliasesAdded: { client: string[]; competitors: Record<string, string[]> };
  /** What the draft was made from, and what was missing. */
  focus: { services: string[]; homeCity: string | null; cities: string[]; brands: string[]; competitors: string[] };
  notes: string[];
}

const lc = (s: string) => s.trim().toLowerCase();
const clean = (s: string) => s.trim().replace(/\s+/g, " ");
const uniq = <T>(xs: readonly T[], key: (x: T) => string = (x) => String(x)): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = lc(key(x));
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
/** "Window Tinting" → "window tinting" (a service reads as a common noun inside a question). */
const serviceWord = (name: string) => clean(name).toLowerCase();

/** The company name without its legal ending ("Precision Auto Styling LLC" → "Precision Auto Styling"). */
const stripLegal = (n: string) => clean(n.replace(/[,.]?\s+(llc|l\.l\.c\.|inc\.?|incorporated|ltd\.?|limited|corp\.?|co\.?|company)\s*$/i, ""));

/** The aliases: names for the client and for each competitor that the AI answers might use. Saved ones are kept. */
export function buildAliases(o: Pick<BuilderInput, "clientName" | "clientNames" | "competitors" | "aliases">): { aliases: AiAliases; added: PromptDraft["aliasesAdded"] } {
  const have = o.aliases?.client ?? [];
  const wanted = uniq([...(o.clientNames ?? []), stripLegal(o.clientName)].map(clean).filter(Boolean)).filter((n) => lc(n) !== lc(o.clientName));
  const client = uniq([...have, ...wanted.filter((n) => !have.some((h) => lc(h) === lc(n)))]);
  const clientAdded = client.filter((n) => !have.some((h) => lc(h) === lc(n)));

  const competitors: Record<string, string[]> = { ...(o.aliases?.competitors ?? {}) };
  const added: Record<string, string[]> = {};
  for (const c of o.competitors ?? []) {
    const d = normalizeDomain(c.domain);
    if (!d) continue;
    const names = uniq((c.names ?? []).map(clean).filter(Boolean));
    const had = competitors[d] ?? [];
    const fresh = names.filter((n) => !had.some((h) => lc(h) === lc(n)));
    if (!fresh.length) continue;
    competitors[d] = [...had, ...fresh];
    added[d] = fresh;
  }
  return { aliases: { ...(o.aliases ?? {}), client, competitors }, added: { client: clientAdded, competitors: added } };
}

/** Draft Kalraj's 16 prompts. Returns fewer (with a note) only when there is no service to ask about. */
export function buildAiPrompts(o: BuilderInput): PromptDraft {
  const notes: string[] = [];
  const name = clean(o.clientName);
  const services = uniq(o.services.filter((s) => clean(s.name)), (s) => s.name);
  // Core services first (in the order given), then the rest; the draft asks about the first three.
  const ordered = [...services.filter((s) => s.core), ...services.filter((s) => !s.core)];
  const focus = ordered.slice(0, 3);
  if (!services.some((s) => s.core) && services.length) notes.push("No Core service is picked yet (gate 2), so the first services are used. Pick the Core services and draft again for a better set.");
  const home = o.homeCity ? clean(o.homeCity) : "";
  if (!home) notes.push("No home city is saved for this client (Client → Business), so the questions carry no place.");
  const others = uniq((o.cities ?? []).map(clean).filter((c) => c && lc(c) !== lc(home)));
  if (!others.length) notes.push("No other city is saved, so the questions that ask who to hire in another city repeat the home city in a different wording.");
  const brands = uniq([...(o.brands ?? []), ...services.flatMap((s) => s.brands ?? [])].map(clean));
  const competitors = uniq((o.competitors ?? []).map((c) => clean(c.names?.[0] ?? c.domain ?? "")).filter(Boolean));

  const out: DraftPrompt[] = [];
  const seen = new Set<string>();
  const take = (kind: PromptKind, candidates: { text: string; why: string }[], n: number, starAt: number[] = []) => {
    let got = 0;
    for (const c of candidates) {
      if (got >= n) break;
      const text = clean(c.text).slice(0, MAX_PROMPT_CHARS);
      const id = promptId(text);
      if (seen.has(id) || promptProblem({ text, kind })) continue;
      seen.add(id);
      out.push({ text, kind, starred: starAt.includes(got), why: c.why });
      got++;
    }
    return got;
  };
  const inCity = (c: string) => (c ? ` in ${c}` : "");
  const S = focus.map((s) => ({ s, w: serviceWord(s.name) }));

  // 6 best / who to hire: the home city for each Core service first (these are starred), then who to hire in the other cities.
  const best: { text: string; why: string }[] = [];
  const bestTemplates: ((w: string, city: string) => string)[] = [(w, c) => `Who is the best for ${w}${inCity(c)}?`, (w, c) => `Who should I hire for ${w}${inCity(c)}?`, (w, c) => `Which ${w} shop do you recommend${inCity(c)}?`, (w, c) => `What is the best ${w} shop${inCity(c)}?`, (w, c) => `Who does the best ${w} work${inCity(c)}?`, (w, c) => `What is the top-rated ${w} shop${inCity(c)}?`];
  bestTemplates.forEach((t, ti) =>
    S.forEach(({ s, w }, i) => {
      // Template 0 asks in the home city; the next templates ask in the other cities in turn (the home city again when there are none).
      const city = ti === 0 ? home : others.length ? others[(i + ti - 1) % others.length] : home;
      best.push({ text: t(w, city), why: `best, ${s.name}${city ? `, ${city}` : ""}` });
    }),
  );
  take("commercial", best, PATTERN.commercial, [0, 1, 2]);

  // 3 cost.
  const costT: ((w: string, c: string) => string)[] = [(w, c) => `How much does ${w}${inCity(c)} cost?`, (w, c) => `What is a fair price for ${w}${inCity(c)}?`, (w, c) => `How much should I pay for ${w}${inCity(c)}?`];
  const cost = costT.flatMap((t) => S.map(({ s, w }) => ({ text: t(w, home), why: `cost, ${s.name}` })));
  take("question", cost, PATTERN.question, [0]);

  // 3 near me.
  const near = [(w: string) => `${w} near me`, (w: string) => `best ${w} near me`, (w: string) => `${w} shop open near me`].flatMap((t) => S.map(({ s, w }) => ({ text: t(w), why: `near me, ${s.name}` })));
  take("near-me", near, PATTERN["near-me"], [0]);

  // 2 compare: service against service, then brand against brand (the client against its first competitor when there are fewer than two brands).
  const compare: { text: string; why: string }[] = [];
  if (S.length >= 2) compare.push({ text: `${S[0].w} or ${S[1].w}: which is better for my car${inCity(home)}?`, why: `compare, ${S[0].s.name} and ${S[1].s.name}` });
  if (brands.length >= 2) compare.push({ text: `${brands[0]} vs ${brands[1]}: which is better${S[0] ? ` for ${S[0].w}` : ""}${inCity(home)}?`, why: `compare, ${brands[0]} and ${brands[1]}` });
  else if (competitors.length) compare.push({ text: `${name} vs ${competitors[0]}: which is better${inCity(home)}?`, why: `compare, ${name} and ${competitors[0]}` });
  if (S.length >= 3) compare.push({ text: `${S[0].w} or ${S[2].w}: which is better for my car${inCity(home)}?`, why: `compare, ${S[0].s.name} and ${S[2].s.name}` });
  if (competitors.length >= 2) compare.push({ text: `${name} vs ${competitors[1]}: which is better${inCity(home)}?`, why: `compare, ${name} and ${competitors[1]}` });
  if (take("compare", compare, PATTERN.compare) < PATTERN.compare) notes.push("Fewer than 2 compare prompts could be made: it needs two services or two brands (or a chosen competitor) to compare.");

  // 2 brand (about the client by name: never counted in the share of voice).
  const brandQ = [
    ...(S[0] ? [{ text: `Is ${name} good for ${S[0].w}${inCity(home)}?`, why: `brand, ${S[0].s.name}` }] : []),
    { text: `What do customers say about ${name}${inCity(home)}?`, why: "brand, reviews" },
    { text: `Is ${name} worth it?`, why: "brand, worth it" },
  ];
  take("brand", brandQ, PATTERN.brand);

  if (!focus.length) notes.push("This client has no services saved (Client → Services), so only the brand prompts could be made.");
  if (!competitors.length) notes.push("No competitors are chosen yet (gate 7): the aliases for them are empty.");

  if (out.length && out.length < PATTERN_TOTAL) notes.push(`Only ${out.length} of the 16 could be made without repeating a question: add services (and cities) to the client for a full set.`);
  const mix = { commercial: 0, question: 0, "near-me": 0, compare: 0, brand: 0 } as Record<PromptKind, number>;
  for (const p of out) mix[p.kind]++;
  const starred = out.filter((p) => p.starred).length;
  if (starred > MAX_STARRED) throw new Error("The draft starred more than the daily limit.");
  const { aliases, added } = buildAliases({ clientName: name, clientNames: o.clientNames, competitors: o.competitors, aliases: o.aliases });
  return {
    prompts: out,
    mix,
    starred,
    aliases,
    aliasesAdded: added,
    focus: { services: focus.map((s) => s.name), homeCity: home || null, cities: others, brands, competitors },
    notes,
  };
}

/** A draft as the prompts a client saves (set_ai_prompts / the AI Settings list): ids follow the text, all active, the starred ones starred. */
export function draftAsPrompts(d: PromptDraft, now: number): AiPrompt[] {
  return d.prompts.map((p) => ({ id: promptId(p.text), text: p.text, kind: p.kind, starred: p.starred, active: true, createdAt: now }));
}

// --- gathering the inputs from a client's records ------------------------------------------------------------------------------------------

export interface BuilderSources {
  project: {
    name: string;
    business?: { gmbName?: string; legalName?: string; alternateNames?: string[]; addressLocality?: string; addressRegion?: string } | null;
    cities?: string[];
    localPlaces?: { name: string; region?: string }[];
    competitorDomains?: string[];
    competitorNames?: string[];
    aiAliases?: AiAliases | null;
    domain?: string;
    client?: string;
    gscProperty?: string;
  };
  services: readonly { name: string; core?: boolean; mainKeyword?: string; brands?: string[] }[];
  /** brand id → name (the Brand table). */
  brandNames?: ReadonlyMap<string, string> | Record<string, string>;
  /** The client's keyword rows: their chosen competitors and map competitors (names and domains). */
  keywords?: readonly { status?: string; competitors?: { domain: string }[]; mapCompetitors?: { name?: string; domain?: string }[] }[];
}

/** The builder's input from a client's records: the home city and its state, the cities, brands by name, competitors with the names seen for them. */
export function promptInputsOf(src: BuilderSources): BuilderInput {
  const p = src.project;
  const b = p.business ?? {};
  const region = clean(b.addressRegion ?? "");
  const withRegion = (c: string) => (/,/.test(c) || !region ? clean(c) : `${clean(c)}, ${region}`);
  const home = b.addressLocality ? withRegion(b.addressLocality) : "";
  const cities = uniq([...(p.localPlaces ?? []).map((x) => (x.region ? `${clean(x.name)}, ${x.region}` : withRegion(x.name))), ...(p.cities ?? []).map(withRegion)].filter(Boolean));
  const nameOf = (id: string) => (src.brandNames instanceof Map ? src.brandNames.get(id) : (src.brandNames as Record<string, string> | undefined)?.[id]) ?? id;
  const services = src.services.map((s) => ({ name: s.name, ...(s.core ? { core: true } : {}), ...(s.mainKeyword ? { mainKeyword: s.mainKeyword } : {}), brands: (s.brands ?? []).map(nameOf) }));

  // Competitors: every domain chosen for the client or any of its active keywords, with the names the map checks show for it.
  const byDomain = new Map<string, Set<string>>();
  const add = (d: string | undefined, n?: string) => {
    const dom = normalizeDomain(d);
    if (!dom) return;
    const set = byDomain.get(dom) ?? new Set<string>();
    if (n && clean(n)) set.add(clean(n));
    byDomain.set(dom, set);
  };
  for (const d of p.competitorDomains ?? []) add(d);
  for (const k of src.keywords ?? []) {
    if (k.status === "retired") continue;
    for (const c of k.competitors ?? []) add(c.domain);
    for (const m of k.mapCompetitors ?? []) add(m.domain, m.name);
  }
  const competitors = [...byDomain.entries()].map(([domain, names]) => ({ domain, names: [...names] }));
  const own = normalizeDomain(p.domain) ?? normalizeDomain(p.client) ?? normalizeDomain(p.gscProperty);
  const clientNames = uniq([b.gmbName, b.legalName, ...(b.alternateNames ?? [])].filter((x): x is string => !!x && !!clean(x)).map(clean));
  return {
    clientName: p.name,
    ...(home ? { homeCity: home } : {}),
    cities: cities.filter((c) => lc(c) !== lc(home)),
    services,
    competitors,
    clientNames,
    aliases: p.aiAliases ?? null,
    ...(own ? { domain: own } : {}),
  };
}

/** Is a draft's prompt already saved (by text, as saving compares)? Used to mark what "Use these" adds. */
export const sameText = (a: string, b: string) => norm(a) === norm(b);
