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

/** The default client line for a release that is live. */
export function pressClientLine(rel: { focusService?: string; focusCity?: string }, placements: readonly { url?: string; outlet?: string }[]): string {
  const outlets = topOutlets(placements);
  const where = outlets.length ? `${outlets.join(", ")} and local TV news sites` : "local TV news sites";
  return `Wrote and sent your press release about ${pressTopic(rel)}. It went live on ${where}.`;
}
