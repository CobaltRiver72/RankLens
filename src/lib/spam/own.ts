// ---------------------------------------------------------------------------
// Your own links and the engine (src/lib/spam/engine.ts): the "Looks like spam" suggestions (docs/BACKLINKS-PLAN.md §3.1, decision 2).
//
// The stricter rules (a template network, an SEO-sales anchor, a throwaway or site-checker name) run on your referring sites too, but
// their answer is only a SUGGESTION: the link stays in every list with a "Looks like spam" chip and the reason, until you
//   - Confirm spam: it becomes your mark (domainFlag spam), hidden like any other spam; or
//   - say Not spam: the site is dismissed (spamReview), never suggested again.
// Suggestions are derived from the rules each time and never written onto a link; what is stored is your answer, apart from the marks.
//
// Pure: the app (useSpamSuggestions), the MCP (mcp/anchors.mjs) and the tests feed it the same way.
// ---------------------------------------------------------------------------

import { buildSpamContext, markReason, spamVerdict, type MarkReason, type SpamDomainInput, type StrictReason } from "./engine.ts";

/** What the feed needs of one link of yours (a LinkEntity has these). */
export interface OwnLinkInput {
  sourceDomainKey: string;
  anchor?: string | null;
  isSpam?: boolean | null;
  /** DataForSEO's 0–1000 domain rank, when a tool gave it (optional; most links have none). */
  rank?: number | null;
}

/** Your referring sites as the engine reads them: one per site, its anchors grouped under YOUR domain (the site it links to). */
export function ownSpamInputs(links: readonly OwnLinkInput[], clientDomain: string): SpamDomainInput[] {
  const by = new Map<string, { anchors: { anchor: string }[]; rank?: number | null }>();
  for (const l of links) {
    const k = l.sourceDomainKey;
    if (!k) continue;
    let e = by.get(k);
    if (!e) by.set(k, (e = { anchors: [], rank: l.rank }));
    if (l.anchor) e.anchors.push({ anchor: l.anchor });
  }
  return [...by.entries()].map(([domain, e]) => ({ domain, rank: e.rank, competitors: [{ domain: clientDomain, anchors: e.anchors }] }));
}

export interface OwnSpamResult {
  /** Your marks and the API's flag (hide): domain key → why. */
  marked: Map<string, MarkReason>;
  /** "Looks like spam" (stay in the lists, waiting for you): domain key → why. Never a site that is already marked, cleared or dismissed. */
  suggested: Map<string, StrictReason>;
}

/**
 * The marks and the suggestions for a client's referring sites.
 * `verdictOf(domainKey)` is the client's verdict on the site (or the link's, as the caller resolves it); `flags` the global spam / not-spam
 * marks; `dismissed` the sites you answered Not spam.
 */
export function ownSpamResult(
  links: readonly (OwnLinkInput & { verdict?: string | null })[],
  o: { clientDomain: string; flags?: ReadonlyMap<string, "spam" | "clean">; dismissed?: Iterable<string>; verdictOf?: (domainKey: string) => string | null | undefined },
): OwnSpamResult {
  const inputs = ownSpamInputs(links, o.clientDomain);
  const spamLinks = new Map<string, number>();
  const verdicts = new Map<string, string>();
  for (const l of links) {
    if (l.isSpam) spamLinks.set(l.sourceDomainKey, (spamLinks.get(l.sourceDomainKey) ?? 0) + 1);
    const v = l.verdict ?? o.verdictOf?.(l.sourceDomainKey);
    // One toxic link verdict is enough to mark the site, as the lists do per link.
    if (v && (!verdicts.has(l.sourceDomainKey) || v === "toxic")) verdicts.set(l.sourceDomainKey, v);
  }
  const toxic = [...verdicts].filter(([, v]) => v === "toxic").map(([k]) => k);
  const ctx = buildSpamContext(inputs, { flags: o.flags, toxic, ahrefsSpam: spamLinks.keys(), dismissed: o.dismissed });
  const marked = new Map<string, MarkReason>();
  const suggested = new Map<string, StrictReason>();
  for (const d of inputs) {
    const key = d.domain;
    const m = markReason({ flag: o.flags?.get(key), verdict: verdicts.get(key), spamLinks: spamLinks.get(key) });
    if (m) {
      marked.set(key, m);
      continue;
    }
    const v = spamVerdict(d, ctx, "own");
    if (v.tier === "suggested" && v.reason) suggested.set(key, v.reason as StrictReason);
  }
  return { marked, suggested };
}
