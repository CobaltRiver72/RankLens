// Channel rules (src/lib/ga4/channels.ts): 60+ real source / medium pairs, and the Business Profile word list moved from cannibalisation.ts.
import assert from "node:assert/strict";
import { channelOf, CHANNELS, CHANNEL_LABELS, isBusinessProfileUrl } from "../src/lib/ga4/channels.ts";
import { isBusinessProfileUrl as fromCannibalisation } from "../src/lib/rank/cannibalisation.ts";
import type { Channel } from "../src/lib/ga4/channels.ts";

// [source, medium, campaign | undefined, expected]
const TABLE: Array<[string, string, string | undefined, Channel]> = [
  ["google", "organic", undefined, "google"],
  ["Google", "Organic", undefined, "google"],
  ["google", "(none)", undefined, "google"],
  ["google.com", "referral", undefined, "google"],
  ["www.google.com", "referral", undefined, "google"],
  ["images.google.com", "referral", undefined, "google"],
  ["com.google.android.googlequicksearchbox", "referral", undefined, "google"],
  ["google", "cpc", undefined, "paid"],
  ["google", "ppc", "brand", "paid"],
  ["google", "paid", undefined, "paid"],
  ["bing", "cpc", undefined, "paid"],
  ["facebook", "paid_social", undefined, "paid"],
  ["facebook", "paid", undefined, "paid"],
  ["youtube", "display", undefined, "paid"],
  ["doubleclick", "banner", undefined, "paid"],
  ["(direct)", "(none)", undefined, "direct"],
  ["(direct)", "(not set)", undefined, "direct"],
  ["direct", "(none)", undefined, "direct"],
  ["(not set)", "(not set)", undefined, "other"],
  ["GBP", "organic", undefined, "profile"],
  ["gbp", "click", undefined, "profile"],
  ["google", "organic", "gmb", "profile"],
  ["google", "gbp", undefined, "profile"],
  ["google", "organic", "google_business_profile", "profile"],
  ["Google My Business", "organic", undefined, "profile"],
  ["google-my-business", "referral", undefined, "profile"],
  ["maps.google.com", "referral", undefined, "profile"],
  ["google", "maps", undefined, "profile"],
  ["bing", "organic", undefined, "otherSearch"],
  ["yahoo", "organic", undefined, "otherSearch"],
  ["duckduckgo", "organic", undefined, "otherSearch"],
  ["ecosia.org", "organic", undefined, "otherSearch"],
  ["search.brave.com", "referral", undefined, "otherSearch"],
  ["brave", "organic", undefined, "otherSearch"],
  ["baidu", "organic", undefined, "otherSearch"],
  ["yandex", "organic", undefined, "otherSearch"],
  ["qwant", "organic", undefined, "otherSearch"],
  ["startpage.com", "organic", undefined, "otherSearch"],
  ["aol", "organic", undefined, "otherSearch"],
  ["chatgpt.com", "referral", undefined, "ai"],
  ["chatgpt.com", "(none)", undefined, "ai"],
  ["chat.openai.com", "referral", undefined, "ai"],
  ["perplexity.ai", "referral", undefined, "ai"],
  ["www.perplexity.ai", "referral", undefined, "ai"],
  ["perplexity", "(none)", undefined, "ai"],
  ["gemini.google.com", "referral", undefined, "ai"],
  ["bard.google.com", "referral", undefined, "ai"],
  ["copilot.microsoft.com", "referral", undefined, "ai"],
  ["bing copilot", "(none)", undefined, "ai"],
  ["claude.ai", "referral", undefined, "ai"],
  ["meta.ai", "referral", undefined, "ai"],
  ["poe.com", "referral", undefined, "ai"],
  ["you.com", "referral", undefined, "ai"],
  ["deepseek.com", "referral", undefined, "ai"],
  ["chat.deepseek.com", "referral", undefined, "ai"],
  ["grok.com", "referral", undefined, "ai"],
  ["facebook.com", "referral", undefined, "social"],
  ["l.facebook.com", "referral", undefined, "social"],
  ["m.facebook.com", "referral", undefined, "social"],
  ["instagram", "social", undefined, "social"],
  ["l.instagram.com", "referral", undefined, "social"],
  ["t.co", "referral", undefined, "social"],
  ["twitter", "social", undefined, "social"],
  ["linkedin.com", "referral", undefined, "social"],
  ["youtube.com", "referral", undefined, "social"],
  ["pinterest", "social", undefined, "social"],
  ["reddit.com", "referral", undefined, "social"],
  ["tiktok", "social", undefined, "social"],
  ["nextdoor.com", "referral", undefined, "social"],
  ["newsletter", "email", undefined, "email"],
  ["mailchimp", "email", "october", "email"],
  ["klaviyo", "email", undefined, "email"],
  ["mail.google.com", "referral", undefined, "email"],
  ["outlook.live.com", "referral", undefined, "email"],
  ["yelp.com", "referral", undefined, "referral"],
  ["m.yelp.com", "referral", undefined, "referral"],
  ["carwash-blog.com", "referral", undefined, "referral"],
  ["precisiontintga.com", "referral", undefined, "referral"],
  ["maps.apple.com", "referral", undefined, "referral"],
  ["bing.com", "referral", undefined, "otherSearch"],
  ["affiliatenetwork", "affiliate", undefined, "other"],
  ["podcast", "audio", undefined, "other"],
  ["", "", undefined, "direct"],
];
assert.ok(TABLE.length >= 60, `${TABLE.length} pairs`);
const wrong: string[] = [];
for (const [source, medium, campaign, want] of TABLE) {
  const got = channelOf({ source, medium, campaign });
  if (got !== want) wrong.push(`${source} / ${medium}${campaign ? ` / ${campaign}` : ""}: ${got}, wanted ${want}`);
}
assert.deepEqual(wrong, [], wrong.join("\n"));

// Every channel has a word label and is listed once.
assert.equal(new Set(CHANNELS).size, CHANNELS.length);
for (const c of CHANNELS) assert.ok(CHANNEL_LABELS[c], c);
assert.equal(CHANNEL_LABELS.google, "Google search");
assert.equal(CHANNEL_LABELS.profile, "Business Profile");
assert.equal(CHANNEL_LABELS.ai, "AI assistants");

// The word list moved here and is still exported from cannibalisation.ts: one function, same answers.
assert.equal(fromCannibalisation, isBusinessProfileUrl);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=GBP&utm_medium=Click"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=google&utm_campaign=gmb"), true);
assert.equal(isBusinessProfileUrl("https://x.com/?utm_source=bitmaps"), false);
assert.equal(isBusinessProfileUrl("https://x.com/"), false);

console.log(`ga4_channels_check: ${TABLE.length} source/medium pairs ok`);
