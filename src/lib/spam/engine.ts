// ---------------------------------------------------------------------------
// THE spam rule engine (docs/BACKLINKS-PLAN.md §3.1, §4.4): one rule, one set of reasons and words, for your own links and your
// competitors', in the app, on the server and in the MCP. Pure (no database, no DOM): each side feeds it what it knows and calls
// `spamVerdict`. The pieces:
//
//   signals.ts   the text signals (template anchor, SEO-sales anchor, throwaway / site-checker name)
//   engine.ts    this file: the reasons, their words, the rule, the "competitor" feeds
//   own.ts       your own links: the domains' anchors and the "Looks like spam" suggestions
//
// The rule, first match wins:
//
//   1. your global override on the domain: "not spam" (flag clean) beats everything, "spam" (flag spam) is a mark;
//   2. your verdict "toxic" on the domain for this client;
//   3. the API's "Is spam" on any of this client's own links from the domain (Ahrefs, DataForSEO);
//   4. the export / API said spam on the competitor's data (Ahrefs "Is spam", DataForSEO spam score ≥ 50);
//   5. a template network: the same long anchor, with only the target's domain swapped, on 3+ different referring domains;
//   6. an SEO-sales anchor, a throwaway domain name, a site-checker / SEO-tool domain, or DataForSEO rank 0 on a throwaway TLD.
//
// What a match DOES depends on whose links they are (the `side`):
//   - "competitor": every match is spam and hides. Its "Not spam" is the global flag clean.
//   - "own":  1–4 are spam as they always were (marks, verdict, API flag) and hide. 5 and 6 (the stricter rules) only SUGGEST
//     ("Looks like spam"): the link stays in every list until you confirm (it becomes your mark) or say Not spam (dismissed, never
//     suggested again). Decision 2, Kalraj, 2026-10-22.
//
// A filtered VIEW, never a deletion.
// ---------------------------------------------------------------------------

import { THROWAWAY_TLD, looksSeoSales, looksSiteChecker, looksThrowaway, networkDomains } from "./signals.ts";

export { anchorTemplate, looksSeoSales, looksSiteChecker, looksThrowaway, networkDomains } from "./signals.ts";

export type SpamReason = "override" | "verdict" | "ahrefs" | "source" | "network" | "seo-spam";
/** The reasons that are YOURS or the API's: they hide on both sides. The rest are the stricter rules. */
export type MarkReason = "override" | "verdict" | "ahrefs";
export type StrictReason = "source" | "network" | "seo-spam";
/** Kept for the callers that named it for competitors. */
export type CompetitorSpamReason = SpamReason;

/** One set of words, used in every list, chip, sheet and MCP answer. */
export const SPAM_REASON_LABEL: Record<SpamReason, string> = {
  override: "you marked it spam",
  verdict: "you judged it toxic for this client",
  ahrefs: "the API flagged its links to this client",
  source: "the export / API flagged it",
  network: "same template anchor on many sites",
  "seo-spam": "SEO-sales anchor, site-checker or throwaway domain",
};
/** The few words in a chip or a table cell. */
export const SPAM_REASON_SHORT: Record<SpamReason, string> = {
  override: "You marked it spam",
  verdict: "You judged it toxic",
  ahrefs: "Flagged by the API",
  source: "Flagged by the export",
  network: "Template network",
  "seo-spam": "SEO-sales or throwaway",
};
export const isMarkReason = (r: SpamReason | null | undefined): r is MarkReason => r === "override" || r === "verdict" || r === "ahrefs";

/** The shape the market store returns per referring domain (only what this needs); the own-link feed builds the same shape. */
export interface SpamDomainInput {
  domain: string;
  spam?: number | null;
  /** DataForSEO's 0–1000 domain rank, when the data came from it. */
  rank?: number | null;
  /** The sites it links to (a competitor's; for your links, your own site) and the anchors it uses. */
  competitors: { domain: string; anchors: { anchor: string }[] }[];
}

export interface SpamContext {
  /** Global operator flags by domain (the same domainFlag table the client's links use). */
  flags: ReadonlyMap<string, "spam" | "clean">;
  /** Domains this client's verdict calls toxic. */
  toxic: ReadonlySet<string>;
  /** Domains the API flagged "Is spam" among this client's own links. */
  ahrefsSpam: ReadonlySet<string>;
  network: ReadonlySet<string>;
  /** Domains whose "Looks like spam" suggestion was answered "Not spam": never suggested again (own links only). */
  dismissed: ReadonlySet<string>;
}

export function buildSpamContext(
  domains: readonly SpamDomainInput[],
  o: { flags?: ReadonlyMap<string, "spam" | "clean">; toxic?: Iterable<string>; ahrefsSpam?: Iterable<string>; dismissed?: Iterable<string> } = {},
): SpamContext {
  return { flags: o.flags ?? new Map(), toxic: new Set(o.toxic ?? []), ahrefsSpam: new Set(o.ahrefsSpam ?? []), network: networkDomains(domains), dismissed: new Set(o.dismissed ?? []) };
}

/** The marks and the API flag on a site, the rule own links have always used (override, then verdict, then the API's flag). */
export function markReason(i: { flag?: "spam" | "clean" | null; verdict?: string | null; spamLinks?: number | null }): MarkReason | null {
  if (i.flag === "clean") return null;
  if (i.flag === "spam") return "override";
  if (i.verdict === "toxic") return "verdict";
  if ((i.spamLinks ?? 0) > 0) return "ahrefs";
  return null;
}

export type SpamSide = "own" | "competitor";
export interface SpamVerdict {
  /** Why, or null. */
  reason: SpamReason | null;
  /** "spam" hides; "suggested" is "Looks like spam" (kept in the list, waiting for you); null is neither. */
  tier: "spam" | "suggested" | null;
}
const NONE: SpamVerdict = { reason: null, tier: null };

/** The stricter rules (5 and 6 and the competitor data's own flag): why this domain looks like spam, or null. */
export function strictReason(d: SpamDomainInput, ctx: Pick<SpamContext, "network">): StrictReason | null {
  const key = d.domain.toLowerCase();
  if ((d.spam ?? 0) >= 50) return "source";
  if (ctx.network.has(d.domain)) return "network";
  if (looksThrowaway(key) || looksSiteChecker(key) || d.competitors.some((c) => c.anchors.some((a) => looksSeoSales(a.anchor)))) return "seo-spam";
  // No authority at all (DataForSEO rank 0) on a throwaway TLD: a parked or generated site.
  if (d.rank === 0 && THROWAWAY_TLD.test(key)) return "seo-spam";
  return null;
}

/** The ONE verdict on a referring domain, for either side. */
export function spamVerdict(d: SpamDomainInput, ctx: SpamContext, side: SpamSide): SpamVerdict {
  const key = d.domain.toLowerCase();
  const flag = ctx.flags.get(key) ?? ctx.flags.get(key.replace(/^www\./, ""));
  const marked = markReason({ flag, verdict: ctx.toxic.has(key) ? "toxic" : undefined, spamLinks: ctx.ahrefsSpam.has(key) ? 1 : 0 });
  if (marked) return { reason: marked, tier: "spam" };
  if (flag === "clean") return NONE;
  const strict = strictReason(d, ctx);
  if (!strict) return NONE;
  if (side === "competitor") return { reason: strict, tier: "spam" };
  // Your own links: only suggested, and not again once you said Not spam.
  if (ctx.dismissed.has(key) || ctx.dismissed.has(key.replace(/^www\./, ""))) return NONE;
  return { reason: strict, tier: "suggested" };
}

/** Why a competitor's referring domain is spam, or null (competitor side: every match hides). */
export function competitorSpamReason(d: SpamDomainInput, ctx: SpamContext): SpamReason | null {
  return spamVerdict(d, ctx, "competitor").reason;
}

/**
 * Why each competitor referring domain is spam, keyed by domain. The one function the app (useCompetitorSpam), the server's links routes
 * (server/competitorSpam.mjs) and the MCP (spamReasons) all call, so they leave out the same sites.
 */
export function competitorSpamReasons(
  domains: readonly SpamDomainInput[],
  o: { flags?: ReadonlyMap<string, "spam" | "clean">; toxic?: Iterable<string>; ahrefsSpam?: Iterable<string> } = {},
): Map<string, SpamReason> {
  const ctx = buildSpamContext(domains, o);
  const out = new Map<string, SpamReason>();
  for (const d of domains) {
    const r = competitorSpamReason(d, ctx);
    if (r) out.set(d.domain, r);
  }
  return out;
}
