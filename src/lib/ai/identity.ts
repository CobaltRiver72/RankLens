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
const GENERIC_TAIL = new Set(["detailing", "detailers", "detailer", "auto", "autos", "automotive", "services", "service", "shop", "studio", "spa", "naples", "fl", "florida"]);

/** Name variants worth matching: as written, without a company suffix, and without generic trailing words ("So Fresh So Clean Detailers" → "so fresh so clean"). */
export function nameVariants(name: string): string[] {
  const base = norm(name).replace(SUFFIXES, " ").replace(/\s+/g, " ").trim();
  if (!base) return [];
  const out = new Set<string>([base]);
  const words = base.split(" ");
  let n = words.length;
  while (n > 2 && GENERIC_TAIL.has(words[n - 1])) {
    n--;
    out.add(words.slice(0, n).join(" "));
  }
  // A name of one short common word would match everything: keep only variants of some substance.
  return [...out].filter((v) => v.replace(/ /g, "").length >= 5);
}

/** The client's identity: its name and variants, its domain, any aliases. */
export function clientIdentity(o: { name: string; domain?: string | null; aliases?: readonly string[] }): Identity {
  const names = new Set<string>();
  for (const n of [o.name, ...(o.aliases ?? [])]) for (const v of nameVariants(n)) names.add(v);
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

const wordRe = (phrase: string) => new RegExp(`(?:^| )${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: |$)`);

/** Where an identity is first named in a normalised text (index into it), or -1. Names match whole words; a domain matches as written. */
function firstMention(text: string, rawText: string, id: Identity): number {
  let best = -1;
  const take = (i: number) => {
    if (i >= 0 && (best < 0 || i < best)) best = i;
  };
  for (const n of id.names) {
    const m = wordRe(n).exec(text);
    if (m) take(m.index + (text[m.index] === " " ? 1 : 0));
  }
  const raw = rawText.toLowerCase();
  for (const d of id.domains) {
    // The text index is only used for ordering, so a position in the raw text is enough.
    take(raw.indexOf(d));
    take(raw.indexOf(`www.${d}`));
  }
  return best;
}

/** Does a named entity (a listed business or brand) match this identity, by name or domain? */
function entityIs(e: Named, id: Identity): boolean {
  const d = normalizeDomain(e.domain ?? e.url ?? undefined);
  if (d && id.domains.some((x) => d === x || d.endsWith(`.${x}`))) return true;
  const n = norm(e.name);
  return !!n && id.names.some((x) => n === x || wordRe(x).test(n));
}

const sourceIs = (s: Source, id: Identity) => {
  const d = normalizeDomain(s.domain || s.url);
  return !!d && id.domains.some((x) => d === x || d.endsWith(`.${x}`));
};

const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();

/** The sentence of the answer that names an identity, markdown dropped (up to 240 characters). */
function snippetFor(text: string, id: Identity): string | null {
  const flat = plain(text);
  const sentences = flat.split(/(?<=[.!?])\s+/);
  for (const s of sentences) {
    const n = norm(s);
    if (id.names.some((x) => wordRe(x).test(n)) || id.domains.some((d) => s.toLowerCase().includes(d))) return s.length > 240 ? `${s.slice(0, 237)}…` : s;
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
  for (const e of a.entities) add(e.name, all.find((id) => entityIs(e, id))?.key ?? null);
  const inText = all
    .map((id) => ({ id, at: firstMention(text, a.text, id) }))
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
    snippet: me.mentioned ? snippetFor(a.text, client) : null,
  };
}
