// Reading each platform's DataForSEO result into one shape (a ParsedAnswer). The shapes are from DataForSEO's documentation
// (2026-10-06): the LLM Scraper's `markdown`, `sources`, `items` (chat_gpt_text, chat_gpt_local_businesses ...), `brand_entities`,
// `fan_out_queries`; the SERP API's `ai_overview` item with its `references`; LLM Responses' `items[].sections[]` with
// `annotations`. Every field is read defensively: a provider adding or dropping a field must not break a run, only leave
// that part empty. Pure.

import { normalizeDomain } from "../projectDomain.ts";
import type { Named, ParsedAnswer, Source } from "./identity.ts";
import type { PlatformId } from "./platforms.ts";

type R = Record<string, unknown>;
const rec = (v: unknown): R => (v && typeof v === "object" && !Array.isArray(v) ? (v as R) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function domainOf(url: string, domain?: string): string {
  return normalizeDomain(domain || url) ?? "";
}

/** Sources from any list of `{ url, domain, title }` objects, ranked in the order given, one per URL. */
function sourcesOf(lists: unknown[][]): Source[] {
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const s0 of list) {
      const s = rec(s0);
      const url = str(s.url);
      const domain = domainOf(url, str(s.domain));
      if (!domain) continue;
      const key = url || domain;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ domain, ...(url ? { url } : {}), ...(str(s.title) ? { title: str(s.title) } : {}), rank: out.length + 1 });
    }
  }
  return out;
}

/** The links written in an answer's markdown: what the answer itself points readers to (these, and `sources`, are what "cited" means). */
function linksIn(text: string): unknown[] {
  const out: unknown[] = [];
  for (const m of text.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) out.push({ url: m[2], title: m[1] });
  return out;
}

const queries = (v: unknown): string[] => arr(v).map((x) => (typeof x === "string" ? x : str(rec(x).query) || str(rec(x).text))).filter(Boolean);

/** ChatGPT's scraper result (and Gemini's, which has the same markdown and sources). */
function scraper(result: R, platform: "chatgpt" | "gemini"): ParsedAnswer {
  const items = arr(result.items).map(rec);
  const entities: Named[] = [];
  for (const it of items) {
    if (it.type === "chat_gpt_local_businesses") {
      // The listing's own businesses, in the order ChatGPT showed them.
      const inner = arr(it.items).length ? arr(it.items) : arr(it.businesses).length ? arr(it.businesses) : [it];
      for (const b0 of inner) {
        const b = rec(b0);
        const name = str(b.title) || str(b.name);
        if (name) entities.push({ name, kind: "local", ...(str(b.domain) ? { domain: str(b.domain) } : {}), ...(str(b.url) ? { url: str(b.url) } : {}) });
      }
    }
  }
  const brands = [...arr(result.brand_entities), ...items.flatMap((it) => arr(it.brand_entities))];
  for (const b0 of brands) {
    const b = rec(b0);
    const name = str(b.title) || str(b.name);
    const u = rec(arr(b.urls)[0]);
    if (name) entities.push({ name, kind: "brand", ...(str(u.domain) ? { domain: str(u.domain) } : {}), ...(str(u.url) ? { url: str(u.url) } : {}) });
  }
  const text = str(result.markdown) || items.map((it) => str(it.markdown)).filter(Boolean).join("\n\n");
  return {
    text,
    entities,
    // What the answer cites: its sources and the links in its text. The pages ChatGPT only LOOKED AT (`search_results`) are kept apart: reading a page is not citing it.
    sources: sourcesOf([arr(result.sources), ...items.map((it) => arr(it.sources)), linksIn(text)]),
    searchResults: sourcesOf([arr(result.search_results)]),
    fanOut: queries(result.fan_out_queries),
    ...(str(result.check_url) ? { checkUrl: str(result.check_url) } : {}),
    ...(platform === "chatgpt" && str(result.model) ? { model: str(result.model) } : {}),
  };
}

/** Google AI Overviews, AI Mode and Bing's summary: the `ai_overview` item and its references (on it and on its elements). */
function aiOverview(result: R): ParsedAnswer {
  const items = arr(result.items).map(rec).filter((it) => str(it.type).includes("ai_overview"));
  let text = "";
  const refs: unknown[][] = [];
  for (const it of items) {
    const parts = arr(it.items).map(rec);
    text += `${str(it.markdown) || parts.map((p) => str(p.markdown) || str(p.text)).filter(Boolean).join("\n\n")}\n\n`;
    refs.push(arr(it.references), ...parts.map((p) => arr(p.references)));
  }
  return { text: text.trim(), entities: [], sources: sourcesOf([...refs, linksIn(text)]), fanOut: [], ...(str(result.check_url) ? { checkUrl: str(result.check_url) } : {}) };
}

/** LLM Responses (Claude, Perplexity): message sections' text and their annotations. */
function llmResponse(result: R): ParsedAnswer {
  const sections = arr(result.items).map(rec).filter((it) => str(it.type) === "message").flatMap((it) => arr(it.sections).map(rec));
  const text = sections.map((s) => str(s.text)).filter(Boolean).join("\n\n");
  return {
    text,
    entities: [],
    sources: sourcesOf([...sections.map((s) => arr(s.annotations)), linksIn(text)]),
    fanOut: queries(result.fan_out_queries),
    ...(str(result.model_name) ? { model: str(result.model_name) } : {}),
  };
}

/** One platform's result (a DataForSEO `tasks[0].result[0]`, or an LLM Responses `result[0]`) read into a ParsedAnswer. */
export function parseAiResult(platform: PlatformId, result: unknown): ParsedAnswer {
  const r = rec(result);
  if (platform === "chatgpt" || platform === "gemini") return scraper(r, platform);
  if (platform === "ai_overview" || platform === "ai_mode" || platform === "copilot") return aiOverview(r);
  return llmResponse(r);
}

/** The cost DataForSEO reports for an LLM Responses result: the provider's `money_spent` (tokens and web search), else null. */
export function moneySpent(result: unknown): number | null {
  const v = rec(result).money_spent;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
