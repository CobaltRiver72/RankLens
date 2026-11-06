import { approvedNames, IDENTITY_VERSION } from "../identity/classifier.ts";
// Who is named in an AI answer: the client, and each competitor being tracked. Identity is a set of names plus a domain; an answer is
// read for who it names (in its text, its business list and its brand list), in what order, and whose pages it cites.
// docs/LOCAL-AND-AI-PLAN.md, "Identity matching" and "Metrics".
//
// Pure: the server, the app and the MCP load it.

import { normalizeDomain } from "../projectDomain.ts";

export interface Identity {
  /** "client", or the competitor's domain. */
  key: string;
  label: string;
  names: string[];
  domains: string[];
}

export interface Named {
  name: string;
  domain?: string;
  url?: string;
  kind: "local" | "brand" | "text";
}

export interface Source {
  domain: string;
  url?: string;
  title?: string;
  rank: number;
}

/** What parsing a provider's answer gives, whichever platform it came from. */
export interface ParsedAnswer {
  text: string;
  /** Businesses and brands the answer lists, in its own order (empty when the platform gives none). */
  entities: Named[];
  sources: Source[];
  /** Pages the platform read to build the answer without citing them (ChatGPT's `search_results`): kept, never counted as citations. */
  searchResults?: Source[];
  fanOut: string[];
  checkUrl?: string;
  model?: string;
}

export interface CompetitorRead {
  key: string;
  name: string;
  mentioned: boolean;
  rank: number | null;
  cited: boolean;
}

export interface Analysis {
  mentioned: boolean;
  /** Position among the businesses the answer names (null: not named). */
  rank: number | null;
  cited: boolean;
  citedUrls: string[];
  competitors: CompetitorRead[];
  /** Everyone the answer names, in order, with whom it matched. */
  named: { name: string; who: string | null }[];
  /** The sentence that names the client (markdown dropped), for the answer drawer and the sentiment. */
  snippet: string | null;
}

/** Lower case, accents off, every run of non-letters-or-digits one space: how names and text are compared. */
export function norm(s: string): string {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SUFFIXES = /\b(llc|inc|co|corp|ltd|the)\b/g;
/** Words of what a business IS (stripped from the end of a name to make a shorter variant): "So Fresh So Clean Detailers" → "so fresh so clean". Never a place. */
const BUSINESS_TAIL = new Set(["detailing", "detailers", "detailer", "detail", "auto", "autos", "automotive", "services", "service", "shop", "studio", "spa", "wash", "mobile"]);
/** Words that say nothing about WHICH business: its trade, a place, a connective. A variant made only of these matches everyone ("auto detailing"). */
const GENERIC = new Set([
  ...BUSINESS_TAIL,
  ...["car", "cars", "truck", "trucks", "boat", "boats", "marine", "tint", "tinting", "window", "windows", "ppf", "paint", "protection", "film", "coating", "coatings", "ceramic", "wrap", "wraps", "and", "of", "in", "at", "for", "best", "top", "pro", "pros"],
  ...["naples", "fl", "florida", "marco", "island", "bonita", "springs", "estero", "fort", "myers", "miami", "tampa", "orlando", "usa", "us", "america", "american", "national", "local"],
]);
const substantive = (v: string) => v.split(" ").some((w) => w && !GENERIC.has(w) && !/^\d+$/.test(w));

/**
 * Name variants worth matching: the full name always (without a company suffix), plus shorter ones made by dropping a trailing word that
 * only says what the business is ("So Fresh So Clean Detailers" → "so fresh so clean"). A shorter variant must keep a word that names the
 * business (not a trade, a place or a connective), must keep at least two words and five letters, and never drops a place: "Ceramic Pro
 * Naples" stays "ceramic pro naples", never the national brand "ceramic pro"; "Auto Detailing Naples FL" gets no variant at all.
 */
export function nameVariants(name: string): string[] {
  const base = norm(name).replace(SUFFIXES, " ").replace(/\s+/g, " ").trim();
  if (!base) return [];
  const out = new Set<string>([base]);
  const words = base.split(" ");
  let n = words.length;
  while (n > 2 && BUSINESS_TAIL.has(words[n - 1])) {
    n--;
    const v = words.slice(0, n).join(" ");
    if (v.replace(/ /g, "").length >= 5 && substantive(v)) out.add(v);
  }
  // A name of one short common word would match everything: the full name is kept only if it has some substance (five letters).
  return [...out].filter((v) => v.replace(/ /g, "").length >= 5);
}

/** The client's identity: its name and variants, its domain, any aliases. */
export function clientIdentity(o: { name: string; domain?: string | null; aliases?: readonly string[] }): Identity {
  const names = new Set<string>();
  for (const n of approvedNames({name:o.name,aiAliases:{client:o.aliases}})) names.add(n);
  const d = normalizeDomain(o.domain ?? undefined);
  return { key: "client", label: o.name, names: [...names], domains: d ? [d] : [] };
}

/** A competitor's identity: its domain (always), the business names known for it (the map listing's title ...), any aliases. */
export function competitorIdentity(o: { domain: string; names?: readonly string[]; aliases?: readonly string[] }): Identity {
  const d = normalizeDomain(o.domain) ?? o.domain;
  const names = new Set<string>();
  for (const n of [...(o.names ?? []), ...(o.aliases ?? [])]) for (const v of nameVariants(n)) names.add(v);
  return { key: d, label: (o.names ?? [])[0] ?? d, names: [...names], domains: [d] };
}

/**
 * The version of the rules below. Bump it whenever matching changes: the server re-reads the answers it has stored with the new rules
 * (server/aiScheduler.mjs), so old numbers don't keep an old mistake.
 *   2 (2026-10-08): "So Fresh & So Clean" is "So Fresh So Clean" (an "and" between the words of a name is optional).
 *   3 (2026-10-08): the re-read keeps whose website each listed business was (v2's re-read dropped it and undercounted competitors).
 *   4 (2026-10-09): Google's place cards (an AI Overview's "searchviewer" links, titled with the business) are the answer's list of
 *      businesses, in order; a listed business whose name spells a competitor's website ("Naples Ceramic Coatings" =
 *      naplesceramiccoatings.com) is that competitor. v3 had SFSC "#1" in an AI Overview that listed it third, after two competitors
 *      RankLens knew only by website, and listed "Detailers of Naples, LLC" and detailersofnaples.com as two businesses.
 */
export const ANALYSIS_VERSION = 5;
export const IDENTITY_CLASSIFIER_VERSION = IDENTITY_VERSION;

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * A phrase as whole words in a normalised text (letters, digits and spaces only). An "and" between two of its words is optional, so
 * "so fresh so clean" also matches "so fresh and so clean" ("&" is normalised to "and"): businesses are written both ways.
 */
const wordRe = (phrase: string, flags = "") => new RegExp(`(?<![a-z0-9_])${phrase.split(" ").map(esc).join(" (?:and )?")}(?![a-z0-9_])`, flags);
/** A normalised name without its "and"s: the same business written with or without one. */
const loose = (s: string) => s.replace(/\band\b/g, " ").replace(/\s+/g, " ").trim();
/** A domain as written in a text, on its own boundaries: "sfsc.com" is in "see sfsc.com/x" and "www.sfsc.com", not in "notsfsc.com" or "sfsc.com.au". */
export const domainRe = (d: string, flags = "i") => new RegExp(`(?<![a-z0-9.-])(?:www\\.)?${esc(d.toLowerCase())}(?![a-z0-9-]|\\.[a-z])`, flags);

/**
 * A brand check: a prompt about the business ("brand"), or one whose text names the client (its name, an alias or its website). Of course
 * the AIs name and cite the client there, so it says nothing about being found: its answers are shown on their own and never counted in
 * the visibility numbers, share of voice, sources or reports (2026-10-07: SFSC's 29–38% came almost all from two prompts naming it).
 */
export function isBrandPrompt(pr: { text: string; kind?: string }, client: Identity): boolean {
  if (pr.kind === "brand") return true;
  const t = norm(pr.text);
  return client.names.some((n) => wordRe(n).test(t)) || client.domains.some((d) => domainRe(d).test(pr.text));
}

/**
 * Where each identity is first named in an answer's text (index; the ordering only needs a rank), by name and by domain. Names are
 * matched LONGEST FIRST and what a longer name matched is blanked out before the shorter ones are looked for, so the client "Detail Pros"
 * is not credited with a mention of the competitor "Naples Detail Pros".
 */
function firstMentions(text: string, rawText: string, ids: readonly Identity[]): Map<string, number> {
  const at = new Map<string, number>();
  const take = (key: string, i: number) => {
    if (i >= 0 && (!at.has(key) || i < (at.get(key) as number))) at.set(key, i);
  };
  const pairs = ids.flatMap((id) => id.names.map((n) => ({ id, n }))).sort((x, y) => y.n.length - x.n.length);
  let work = text;
  for (const { id, n } of pairs) {
    const re = wordRe(n, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(work))) {
      take(id.key, m.index);
      const len = m[0].length; // longer than the name when the text has an "and" the name doesn't
      work = `${work.slice(0, m.index)}${"_".repeat(len)}${work.slice(m.index + len)}`;
      re.lastIndex = m.index + len;
    }
  }
  for (const id of ids) for (const d of id.domains) take(id.key, rawText.search(domainRe(d)));
  return at;
}

/** A website's name part, letters and digits only: "naplesceramiccoatings.com" → "naplesceramiccoatings", "ceramic-pro.co.uk" → "ceramicpro". */
const domainStem = (d: string) => d.split(".")[0].replace(/[^a-z0-9]/g, "");
/** A business name with its spaces (and any "and", "the" or company suffix) taken out, to compare with a website's name part. */
const squash = (name: string) => norm(name).replace(SUFFIXES, " ").replace(/\band\b/g, " ").replace(/\s+/g, "");

/**
 * Which identity a listed business or brand is: by domain first; then by a name that spells the website ("Naples Ceramic Coatings" is
 * naplesceramiccoatings.com: an exact spelling of at least 8 letters, never a part of it, so "Ceramic Pro Naples" is not ceramicpro.com);
 * then by name: an exact name beats a name found inside, and the longest wins.
 */
function entityOwner(e: Named, ids: readonly Identity[]): string | null {
  const d = normalizeDomain(e.domain ?? e.url ?? undefined);
  if (d) {
    const hit = ids.find((id) => id.domains.some((x) => d === x || d.endsWith(`.${x}`)));
    if (hit) return hit.key;
  }
  const n = norm(e.name);
  if (!n) return null;
  const sq = squash(e.name);
  if (sq.length >= 8) {
    const hit = ids.find((id) => id.domains.some((x) => domainStem(x) === sq));
    if (hit) return hit.key;
  }
  let best: { key: string; score: number } | null = null;
  for (const id of ids) {
    for (const x of id.names) {
      const score = n === x || loose(n) === loose(x) ? 1_000_000 + x.length : wordRe(x).test(n) ? x.length : 0;
      if (score && (!best || score > best.score)) best = { key: id.key, score };
    }
  }
  return best?.key ?? null;
}

const sourceIs = (s: Source, id: Identity) => {
  const d = normalizeDomain(s.domain || s.url);
  return !!d && id.domains.some((x) => d === x || d.endsWith(`.${x}`));
};

/**
 * Google's place cards among the sources: links to a business's card on Google (an AI Overview's "searchviewer" links, a Maps place),
 * titled with the business's name, in the answer's order. They are the answer's list of businesses, like ChatGPT's local list.
 */
function placeCards(sources: readonly Source[]): Named[] {
  const out: Named[] = [];
  for (const s of sources) {
    const title = (s.title ?? "").trim();
    if (!title || !s.url) continue;
    let u: URL;
    try {
      u = new URL(s.url);
    } catch {
      continue;
    }
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && /^\/(searchviewer\/|maps\/place\/)/.test(u.pathname)) out.push({ name: title, kind: "local" });
  }
  return out;
}

const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();

/** The sentence of the answer that names an identity, markdown dropped (up to 240 characters). */
function snippetFor(text: string, id: Identity, others: readonly Identity[] = []): string | null {
  const flat = plain(text);
  const sentences = flat.split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    // The same rule as the mention itself: a sentence naming a longer competitor name that contains the client's is not the client's.
    if (firstMentions(norm(s), s, [id, ...others]).has(id.key)) return s.length > 240 ? `${s.slice(0, 237)}…` : s;
  }
  return null;
}

/**
 * Read one answer: who it names (client and competitors), the order, and whose pages it cites.
 * The order is the answer's own list of businesses when it gives one (a local business list, then its brand list), then anyone
 * tracked who is named only in the text, by where they first appear.
 */
export function analyzeAnswer(a: ParsedAnswer, client: Identity, competitors: readonly Identity[]): Analysis {
  const all = [client, ...competitors];
  const text = norm(a.text);
  const named: { name: string; who: string | null }[] = [];
  const seen = new Set<string>();
  const add = (name: string, who: string | null) => {
    const k = who ?? `n:${norm(name)}`;
    if (seen.has(k) || !norm(name)) return;
    seen.add(k);
    named.push({ name, who });
  };
  // Google's place cards first (they ARE the answer's list), then the businesses the provider listed.
  for (const e of [...placeCards(a.sources), ...a.entities]) add(e.name, entityOwner(e, all));
  const found = firstMentions(text, a.text, all);
  const inText = all
    .map((id) => ({ id, at: found.get(id.key) ?? -1 }))
    .filter((x) => x.at >= 0 && !seen.has(x.id.key))
    .sort((x, y) => x.at - y.at);
  for (const x of inText) add(x.id.label, x.id.key);

  const read = (id: Identity) => {
    const i = named.findIndex((x) => x.who === id.key);
    const cites = a.sources.filter((s) => sourceIs(s, id));
    return { mentioned: i >= 0, rank: i >= 0 ? i + 1 : null, cited: cites.length > 0, citedUrls: [...new Set(cites.map((s) => s.url).filter((u): u is string => !!u))] };
  };
  const me = read(client);
  return {
    ...me,
    competitors: competitors.map((c) => ({ key: c.key, name: c.label, ...(({ mentioned, rank, cited }) => ({ mentioned, rank, cited }))(read(c)) })),
    named,
    snippet: me.mentioned ? snippetFor(a.text, client, competitors) : null,
  };
}
