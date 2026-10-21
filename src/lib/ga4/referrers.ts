// ---------------------------------------------------------------------------
// Matching a visit's source host (GA4's sessionSource, a referral's site) to a backlink's linking domain, and naming AI assistants for
// display. Pure, erasable TypeScript: the app, the server and the MCP all import it.
//
// Classification stays in channels.ts (channelOf): nothing here decides WHICH channel a visit is in. This file only normalises a host so
// "www.x.com", "m.x.com" and "x.com" are one site, and gives an assistant a name a shop owner reads.
// ---------------------------------------------------------------------------

/** Mobile and link-shim prefixes GA4 shows in front of the same site ("m.facebook.com", "l.facebook.com"). */
const SHIM = /^(?:www|m|mobile|l|lm|out|amp)\./;

/** A GA4 source as a bare host: lowercase, no scheme, port, path, "www."/"m."-style prefix. "" when it is not a host ("google", "(direct)"). */
export function referrerHost(source: string | null | undefined): string {
  let s = String(source ?? "").trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  while (SHIM.test(s)) s = s.replace(SHIM, "");
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(s) ? s : "";
}

/** A backlink's linking domain in the same form ("https://www.Blog.x.com/a" → "blog.x.com"). */
export function linkDomainKey(domain: string | null | undefined): string {
  return referrerHost(domain);
}

/**
 * Does a visit from `source` come from the site that links to us at `linkDomain`? True for the same host and for one of its subdomains
 * ("x.com" also matches a visit from "blog.x.com"), never for a different site that merely ends with the same letters.
 */
export function sourceMatchesDomain(source: string | null | undefined, linkDomain: string | null | undefined): boolean {
  const h = referrerHost(source);
  const d = linkDomainKey(linkDomain);
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}

const ASSISTANT_NAMES: Array<[RegExp, string]> = [
  [/(^|\.)(chatgpt\.com|openai\.com)$|^chatgpt$|^openai$/, "ChatGPT"],
  [/(^|\.)perplexity\.ai$|^perplexity$/, "Perplexity"],
  [/(^|\.)(gemini|bard)\.google\.com$|^gemini$|^bard$/, "Gemini"],
  [/(^|\.)copilot\.microsoft\.com$|^(bing |microsoft )?copilot$/, "Copilot"],
  [/(^|\.)claude\.ai$|^claude$|^anthropic$/, "Claude"],
  [/(^|\.)meta\.ai$|^meta ai$/, "Meta AI"],
  [/(^|\.)deepseek\.com$|^deepseek$/, "DeepSeek"],
  [/(^|\.)grok\.com$|(^|\.)x\.ai$|^grok$/, "Grok"],
  [/(^|\.)poe\.com$|^poe$/, "Poe"],
  [/(^|\.)you\.com$/, "You.com"],
  [/(^|\.)mistral\.ai$/, "Mistral"],
  [/(^|\.)phind\.com$/, "Phind"],
  [/(^|\.)kagi\.com$/, "Kagi"],
];

/** The name an AI assistant is shown under ("chatgpt.com" and "chat.openai.com" are both ChatGPT); the source itself when none is known. Display only. */
export function assistantName(source: string | null | undefined): string {
  const raw = String(source ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  for (const [re, name] of ASSISTANT_NAMES) if (re.test(raw)) return name;
  return raw || "Unknown";
}
