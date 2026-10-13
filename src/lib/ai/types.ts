// The AI visibility tracker's records: small settings the vault keeps (prompts, switches, aliases) and the shapes the server's
// SQLite store returns. docs/LOCAL-AND-AI-PLAN.md, Phase AI. Pure types and a few constants.

import type { PlatformId, Tier } from "./platforms.ts";

export type PromptKind = "commercial" | "question" | "brand" | "compare" | "near-me";
export const PROMPT_KIND_LABEL: Record<PromptKind, string> = {
  commercial: "Best / who to hire",
  question: "Question",
  brand: "About the business",
  compare: "Compare",
  "near-me": "Near me",
};
export const MAX_PROMPT_CHARS = 500;

/** One prompt the user tracks. Small: the vault keeps the list (about 30 a client). */
export interface AiPrompt {
  id: string;
  text: string;
  kind: PromptKind;
  /** The tracked keyword (its query) it came from, if any. */
  keyword?: string;
  /** Only these platforms; absent: every platform switched on for the client (a near-me prompt: only those that take coordinates). */
  platforms?: PlatformId[];
  /** Run daily (up to 5 a client) as well as in the weekly cycle. */
  starred: boolean;
  active: boolean;
  createdAt: number;
}

export type AiCadence = "weekly" | "monthly";

/** A client's AI tracking switch and settings: OFF until switched on; nothing spends before. */
export interface AiTracking {
  on: boolean;
  /** When it was switched on (ms). */
  since?: number;
  tier: Tier;
  /** Platforms switched on. */
  platforms: PlatformId[];
  /** Samples per cycle by platform, over each platform's default. */
  samples?: Partial<Record<PlatformId, number>>;
  cadence: AiCadence;
  /** Run the starred prompts every day too (1 sample, the Core platforms). */
  starredDaily: boolean;
  /** Claude and Perplexity run only on this many of the most important prompts (starred first). */
  apiPromptLimit: number;
  /** Once a month, ask DataForSEO's LLM Mentions database which AI answers already name or cite the client (OFF by default; its own cost). Independent of `on`. */
  mentions?: boolean;
  /** Read the sentiment of each sentence that names the client, with a small classifier call (OFF by default; its own cost). Needs `on`. */
  sentiment?: boolean;
  /**
   * Also ask each tracked KEYWORD, exactly as typed, of AI Mode and the chat assistants (docs/MARKET-PLAN-2.md §2; src/lib/ai/keywords.ts). OFF by
   * default; its own cost per keyword per platform; independent of `on`. Google's AI Overview on the keyword is read from the Google check for free.
   */
  keywords?: boolean;
  /** Which platforms the keywords go to, when not the default six (AI Mode, ChatGPT, Gemini, Copilot, Claude, Perplexity). */
  keywordPlatforms?: PlatformId[];
}

/** What names the client, and each competitor, in an answer. Edited in Settings. */
export interface AiAliases {
  /** Extra names for the client (the project name, its domain and the chosen competitors are already known). */
  client?: string[];
  /** Extra names by competitor domain. */
  competitors?: Record<string, string[]>;
}

export const MAX_STARRED = 5;
export const MAX_PROMPTS = 60;

export const DEFAULT_TRACKING: AiTracking = {
  on: false,
  tier: "core",
  platforms: ["chatgpt", "gemini", "ai_overview", "ai_mode", "copilot"],
  cadence: "weekly",
  starredDaily: false,
  apiPromptLimit: 10,
  mentions: false,
  sentiment: false,
};

export type RunStatus = "queued" | "posted" | "done" | "error";
