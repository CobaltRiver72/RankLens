// ---------------------------------------------------------------------------
// Which channel a visit came from, from GA4's own session source / medium (and campaign when there is one).
//
// GA4's default channel groups put a Business Profile visit under "Organic search" or "Referral" and bury AI assistants in
// "Referral", and none of that helps a shop owner. These rules read the raw source/medium instead, so the ten channels below
// are RankLens's. Channels are decided on READ (the store keeps source and medium as Google sent them), so a better rule never
// needs a re-fetch.
//
// Pure, erasable TypeScript (no enums, no parameter properties): the app, the server and the MCP all import it.
// ---------------------------------------------------------------------------

export type Channel = "google" | "profile" | "otherSearch" | "ai" | "paid" | "social" | "email" | "referral" | "direct" | "other";

/** Every channel, in the order a table lists them. */
export const CHANNELS: Channel[] = ["google", "profile", "otherSearch", "ai", "paid", "social", "email", "referral", "direct", "other"];

/** The words a shop owner sees. The GA4 term, where it differs, goes in the hover. */
export const CHANNEL_LABELS: Record<Channel, string> = {
  google: "Google search",
  profile: "Business Profile",
  otherSearch: "Other search",
  ai: "AI assistants",
  paid: "Ads",
  social: "Social",
  email: "Email",
  referral: "Other websites",
  direct: "Direct",
  other: "Other",
};

/** utm values a Business Profile's website link is tagged with: GBP, GMB, google business (profile), google my business, maps. */
const PROFILE_TAG = /(?:^|[^a-z])(gbp|gmb|google[-_ +]?my[-_ +]?business|google[-_ +]?business(?:[-_ +]?profile)?|business[-_ +]?profile|google[-_ +]?maps|maps)(?:[^a-z]|$)/i;

/** True when one utm value (a source, medium or campaign) names the Business Profile. */
export function isProfileTag(value: string): boolean {
  return PROFILE_TAG.test(value);
}

/** A Google Business Profile website link: a utm_source/medium/campaign naming the profile. */
export function isBusinessProfileUrl(url: string): boolean {
  const q = url.indexOf("?");
  if (q === -1) return false;
  for (const part of url.slice(q + 1).split("#")[0].split("&")) {
    const [k, v = ""] = part.split("=");
    if (!/^utm_(source|medium|campaign)$/i.test(k)) continue;
    let val = v;
    try {
      val = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      /* keep the raw value */
    }
    if (isProfileTag(val)) return true;
  }
  return false;
}

const AI_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "openai.com",
  "perplexity.ai",
  "gemini.google.com",
  "bard.google.com",
  "copilot.microsoft.com",
  "claude.ai",
  "meta.ai",
  "poe.com",
  "you.com",
  "deepseek.com",
  "chat.deepseek.com",
  "grok.com",
  "x.ai",
  "mistral.ai",
  "chat.mistral.ai",
  "phind.com",
  "kagi.com",
];
// Names GA4 shows when a source arrives as a word, not a host ("bing copilot" is what some Bing referrals are called).
const AI_NAMES = new Set(["chatgpt", "openai", "perplexity", "gemini", "bard", "copilot", "bing copilot", "microsoft copilot", "claude", "anthropic", "meta ai", "deepseek", "grok", "poe"]);

const SEARCH_NAMES = ["bing", "yahoo", "duckduckgo", "ecosia", "brave", "baidu", "yandex", "startpage", "qwant", "aol", "ask", "naver", "seznam", "dogpile", "search.brave", "search.yahoo"];
const SOCIAL_HOSTS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "t.co",
  "twitter.com",
  "x.com",
  "linkedin.com",
  "lnkd.in",
  "youtube.com",
  "youtu.be",
  "pinterest.com",
  "reddit.com",
  "tiktok.com",
  "nextdoor.com",
  "snapchat.com",
  "threads.net",
  "whatsapp.com",
  "quora.com",
  "tumblr.com",
];
const SOCIAL_NAMES = new Set(["facebook", "fb", "instagram", "ig", "twitter", "linkedin", "youtube", "pinterest", "reddit", "tiktok", "nextdoor", "snapchat", "threads", "whatsapp", "tumblr", "quora", "social"]);
const WEBMAIL_HOSTS = ["mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com", "mail.aol.com"];

const clean = (s: unknown): string =>
  String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");

const hostIs = (source: string, host: string): boolean => source === host || source.endsWith(`.${host}`);
const isGoogleHost = (source: string): boolean => /^(?:[a-z]+\.)*google\.[a-z.]+$/.test(source) || source === "google" || source === "com.google.android.googlequicksearchbox" || source === "googlequicksearchbox" || source === "google_search" || source === "google search";

export interface ChannelInput {
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
}

/**
 * The channel of one source / medium (and campaign). First match wins, in this order: direct, Business Profile, ads, AI assistants,
 * email, Google search, other search, social, other websites, other.
 */
export function channelOf(input: ChannelInput): Channel {
  const source = clean(input.source);
  const medium = clean(input.medium);
  const campaign = clean(input.campaign);

  if ((source === "(direct)" || source === "direct" || source === "") && (medium === "(none)" || medium === "(not set)" || medium === "" || medium === "direct")) return "direct";

  // A tagged link wins over where it was clicked: a Business Profile's website link arrives as "google / organic" when untagged and as
  // "GBP / organic" (or utm_medium=gbp) when tagged. Apple Maps and Bing Places are other listings, not the Business Profile.
  if (!/(^|\.)apple\.com$/.test(source) && !/(^|\.)bing\.com$/.test(source) && [source, medium, campaign].some((v) => v && isProfileTag(v))) return "profile";

  if (/^(cpc|ppc|cpm|cpv|display|banner|retargeting|remarketing|paid|paidsearch|paid[-_ ]?social|paid[-_ ]?search)$/.test(medium) || medium.startsWith("paid")) return "paid";

  if (AI_NAMES.has(source) || AI_HOSTS.some((h) => hostIs(source, h))) return "ai";

  if (/^(e-?mail|newsletter)$/.test(medium) || source === "email" || source === "e-mail" || WEBMAIL_HOSTS.some((h) => hostIs(source, h))) return "email";

  if (isGoogleHost(source) && (medium === "organic" || medium === "referral" || medium === "(none)" || medium === "(not set)" || medium === "")) return "google";

  if (SEARCH_NAMES.some((n) => source === n || source.startsWith(`${n}.`) || source === `${n}.com` || hostIs(source, `${n}.com`)) || medium === "organic") return "otherSearch";

  if (/^(social|social-network|social-media|sm|social network|social media)$/.test(medium) || SOCIAL_NAMES.has(source) || SOCIAL_HOSTS.some((h) => hostIs(source, h))) return "social";

  if (medium === "referral" || medium === "link") return "referral";
  return "other";
}

/** The label for a channel id. */
export function channelLabel(channel: Channel): string {
  return CHANNEL_LABELS[channel];
}
