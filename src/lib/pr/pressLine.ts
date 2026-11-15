// The plain line a client reads about one press release in "Progress We Made For You", and which outlets lead it. Pure.
//
// "Wrote and sent your press release about <topic>. It went live on <2 or 3 top outlets> and local TV news sites."
// The topic is the release's focus service and city. The outlets are the live placements, best known first (the same order the report's
// "Your press release appeared on" strip uses). No placement count: the report never prints how many.

import { outletDisplayName } from "./outletNames.ts";

const HOSTS_FIRST = ["apnews.com", "usatoday.com", "streetinsider.com"];
const hostOf = (url: string | undefined): string => {
  try {
    return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};
/** A wire service that carries the release, not a place it was published. */
const isDistributor = (p: { url?: string; outlet?: string }) => /(?:^|\.)abnewswire\.com$/.test(hostOf(p.url)) || /\bab\s*newswire\b/i.test(p.outlet ?? "");
const looksLikeTv = (p: { url?: string; outlet?: string }) => /\b(?:abc|cbs|nbc|fox|news|television)\b/i.test(p.outlet ?? "") || /^(?:k|w)[a-z]{3}(?:\.|\d)/i.test(hostOf(p.url));
/** A TV station by its call letters or network ("WBOC", "KTEN", "WFXG FOX 54", "ABC 12"); a word like "news" in a name does not make one. */
const isStation = (p: { url?: string; outlet?: string }) => { const n = outletDisplayName(p.outlet, p.url); return /^[KW][A-Z]{2,3}(?:\b|\d)/.test(n) || /\b(?:ABC|CBS|NBC|FOX|CW)\b/.test(n); };

const rankOf = (p: { url?: string; outlet?: string }): number => {
  const i = HOSTS_FIRST.indexOf(hostOf(p.url));
  return i >= 0 ? i : looksLikeTv(p) ? 3 : 4;
};

/** The names of the leading outlets, at most `max`, each once, best known first (then in the order given). */
export function topOutlets(placements: readonly { url?: string; outlet?: string }[], max = 3): string[] {
  const named = placements.map((p, i) => ({ p, i, name: outletDisplayName(p.outlet, p.url) })).filter((x) => x.name && !isDistributor(x.p));
  named.sort((a, b) => rankOf(a.p) - rankOf(b.p) || a.i - b.i);
  const out: string[] = [];
  for (const x of named) if (!out.some((n) => n.toLowerCase() === x.name.toLowerCase())) out.push(x.name);
  return out.slice(0, max);
}

/** "ceramic coating in Miami", or whichever of the two is known; "your business" when neither is. */
export function pressTopic(rel: { focusService?: string; focusCity?: string }): string {
  const service = (rel.focusService ?? "").replace(/\s+/g, " ").trim();
  const city = (rel.focusCity ?? "").replace(/\s+/g, " ").trim();
  if (service && city) return `${service.toLowerCase()} in ${city}`;
  return service ? service.toLowerCase() : city ? `your shop in ${city}` : "your business";
}

/** Names joined for a sentence: "A", "A and B", "A, B and C". */
const andList = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/** The default client line for a release that is live. "local TV news sites" is said only when two or more TV stations carried it (FIX 17 stage 6). */
export function wentLiveOn(placements: readonly { url?: string; outlet?: string }[]): string {
  const outlets = topOutlets(placements);
  const named = new Set(outlets.map((n) => n.toLowerCase()));
  // FIX 18 R9: the stations are NAMED (never "local TV news sites": a release on one station was called that). Only real stations (call letters or a network) count.
  const tv = [...new Set(placements.filter((p) => !isDistributor(p) && isStation(p)).map((p) => outletDisplayName(p.outlet, p.url)).filter((n) => n && !named.has(n.toLowerCase())))].slice(0, 2);
  return andList([...outlets, ...tv]) || "news websites";
}
export function pressClientLine(rel: { focusService?: string; focusCity?: string }, placements: readonly { url?: string; outlet?: string }[]): string {
  return `Wrote and sent your press release about ${pressTopic(rel)}. It went live on ${wentLiveOn(placements)}.`;
}
