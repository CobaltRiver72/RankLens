// ---------------------------------------------------------------------------
// The AI platforms RankLens can read, how each is read, what a run costs, and what is NOT offered
// (docs/LOCAL-AND-AI-PLAN.md, Phase AI; research docs/DATAFORSEO-RESEARCH-2026-10-06.md §6).
//
// One catalog for the app, the server and the MCP. Prices are DataForSEO's standard queue (checked 2026-10-06);
// Claude and Perplexity pass the model provider's tokens through, so theirs are ESTIMATES until a 10-call pilot
// has read the real `money_spent` (then `measuredUsd` is filled in from it).
//
// Pure: the app, the server and the MCP load it.
// ---------------------------------------------------------------------------

export type PlatformId = "chatgpt" | "gemini" | "ai_overview" | "ai_mode" | "copilot" | "claude" | "perplexity";

export interface Platform {
  id: PlatformId;
  label: string;
  /** What it is, in plain words. */
  what: string;
  /** The real consumer product (an app scrape) or a model API answer. */
  source: "app" | "search" | "api";
  /** Takes a map coordinate (so "near me" prompts make sense there). */
  coordinates: boolean;
  /** Samples per cycle by default: AI answers change between runs. */
  samples: number;
  /** One run's standard-queue price in USD. */
  usd: number;
  /** True when `usd` is an estimate (tokens pass through from the model provider). */
  estimate: boolean;
  /** Needs the 10-call cost pilot (the user's yes) before it can be switched on. */
  needsPilot: boolean;
  /** Part of the Core tier. */
  core: boolean;
  /** Said beside every answer from this platform. */
  caveat?: string;
}

export const PLATFORMS: readonly Platform[] = [
  { id: "chatgpt", label: "ChatGPT", what: "the answer ChatGPT's app gives, with web search", source: "app", coordinates: false, samples: 3, usd: 0.0012, estimate: false, needsPilot: false, core: true },
  { id: "gemini", label: "Gemini", what: "the answer Gemini's app gives", source: "app", coordinates: true, samples: 3, usd: 0.0012, estimate: false, needsPilot: false, core: true },
  { id: "ai_overview", label: "Google AI Overviews", what: "the AI box at the top of Google's results", source: "search", coordinates: true, samples: 1, usd: 0.0012, estimate: false, needsPilot: false, core: true },
  { id: "ai_mode", label: "Google AI Mode", what: "Google's AI Mode answer", source: "search", coordinates: true, samples: 1, usd: 0.0012, estimate: false, needsPilot: false, core: true },
  { id: "copilot", label: "Bing Copilot search", what: "the AI summary on Bing's results (not Copilot chat)", source: "search", coordinates: false, samples: 1, usd: 0.0006, estimate: false, needsPilot: false, core: true },
  { id: "claude", label: "Claude", what: "a Claude model answering with web search", source: "api", coordinates: false, samples: 1, usd: 0.03, estimate: true, needsPilot: true, core: false, caveat: "API answer: may differ from the app" },
  { id: "perplexity", label: "Perplexity", what: "Perplexity's Sonar model answering with web search", source: "api", coordinates: false, samples: 1, usd: 0.008, estimate: true, needsPilot: true, core: false, caveat: "API answer: may differ from the app" },
];

/** Platforms people ask about that no data provider offers: shown greyed out, never faked. */
export const NOT_OFFERED: readonly { id: string; label: string }[] = [
  { id: "grok", label: "Grok" },
  { id: "meta_ai", label: "Meta AI" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "copilot_chat", label: "Copilot chat" },
];
export const NOT_OFFERED_TEXT = "not offered by our data provider";

export const platformOf = (id: string): Platform | undefined => PLATFORMS.find((p) => p.id === id);
export const isPlatformId = (id: unknown): id is PlatformId => typeof id === "string" && PLATFORMS.some((p) => p.id === id);

/** Platforms whose answers are labelled "API answer: may differ from the app". */
export const isApiAnswer = (id: string) => platformOf(id)?.source === "api";

export type Tier = "core" | "standard" | "full" | "custom";
export const TIER_LABEL: Record<Tier, string> = { core: "Core", standard: "Standard", full: "Full", custom: "Custom" };
export const TIER_TEXT: Record<Tier, string> = {
  core: "ChatGPT and Gemini (3 samples each), Google AI Overviews, AI Mode and Bing Copilot, weekly",
  standard: "Core, plus Claude and Perplexity on the 10 most important prompts (1 sample), weekly",
  full: "Every platform on every prompt, 3 samples on the chatbots, weekly",
  custom: "Your own choice of platforms and samples",
};
