// ---------------------------------------------------------------------------
// DataForSEO, as the AI visibility tracker asks it (docs/DATAFORSEO-RESEARCH-2026-10-06.md §6). One module so the endpoints, the
// request formats and the way a result is read are in one place. Standard queue throughout (the cheap one): a task is POSTed
// (up to 100 at a time), then read with GET task_get (free) when it is ready, so a restart loses nothing.
//
//   ChatGPT        ai_optimization/chat_gpt/llm_scraper    the real app answer, force_web_search, country + the city in the prompt
//   Gemini         ai_optimization/gemini/llm_scraper      the real app answer; takes a coordinate
//   AI Overviews   serp/google/organic (load_async_ai_overview)   the AI box on Google's results
//   AI Mode        serp/google/ai_mode                     Google's AI Mode answer
//   Copilot        serp/bing/organic                       the AI summary on Bing's results (not Copilot chat)
//   Claude, Perplexity   ai_optimization/{claude,perplexity}/llm_responses   an API answer (labelled so); the provider's cost is read back
//
// DATAFORSEO_SANDBOX=1 points every call at https://sandbox.dataforseo.com (free, dummy data in the real shape);
// DATAFORSEO_BASE_URL overrides the host (tests use a fake). The login is read from the environment at call time, so a key saved
// in the app works without a restart. Request formats come from DataForSEO's documentation; one real check confirms each before a
// client is switched on (docs/LOCAL-AND-AI-PLAN.md, principle 8).
// ---------------------------------------------------------------------------

import { mapsCoordinate, organicCoordinate } from "../src/lib/serp/point.ts";
import { platformOf } from "../src/lib/ai/platforms.ts";
import { dfsFetch } from "./dfsClient.mjs";

const DEFAULT_BASE = "https://api.dataforseo.com";
const SANDBOX_BASE = "https://sandbox.dataforseo.com";

export const isSandbox = (env = process.env) => /^(1|true|yes|on)$/i.test(String(env.DATAFORSEO_SANDBOX ?? "").trim());
// A fake DataForSEO on this machine, for tests and UI checks. Only a local address is accepted (as in the companion), so a stray
// DATAFORSEO_BASE_URL can never send the account's login to another host.
const LOCAL_BASE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
export const dfsBase = (env = process.env) => {
  const local = String(env.DATAFORSEO_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return LOCAL_BASE.test(local) ? local : isSandbox(env) ? SANDBOX_BASE : DEFAULT_BASE;
};

const LLM = (vendor) => ({ post: `/v3/ai_optimization/${vendor}/llm_responses/task_post`, get: (id) => `/v3/ai_optimization/${vendor}/llm_responses/task_get/${id}`, models: `/v3/ai_optimization/${vendor}/llm_responses/models`, family: "llm_responses" });

export const ENDPOINTS = {
  chatgpt: { post: "/v3/ai_optimization/chat_gpt/llm_scraper/task_post", get: (id) => `/v3/ai_optimization/chat_gpt/llm_scraper/task_get/advanced/${id}`, family: "scraper" },
  gemini: { post: "/v3/ai_optimization/gemini/llm_scraper/task_post", get: (id) => `/v3/ai_optimization/gemini/llm_scraper/task_get/advanced/${id}`, family: "scraper" },
  ai_overview: { post: "/v3/serp/google/organic/task_post", get: (id) => `/v3/serp/google/organic/task_get/advanced/${id}`, family: "serp" },
  ai_mode: { post: "/v3/serp/google/ai_mode/task_post", get: (id) => `/v3/serp/google/ai_mode/task_get/advanced/${id}`, family: "serp" },
  copilot: { post: "/v3/serp/bing/organic/task_post", get: (id) => `/v3/serp/bing/organic/task_get/advanced/${id}`, family: "serp" },
  claude: LLM("claude"),
  perplexity: LLM("perplexity"),
};

/** Default model per API platform, and the web-search settings. (Models come from the free `models` list; these are the plan's choices.) */
export const API_MODELS = { claude: "claude-haiku-4-5", perplexity: "sonar" };

/**
 * One run's request body for its platform. `ctx`: { locationName, point: {lat, lng} | null, languageCode, city }.
 * Only the platforms that take a coordinate are sent one; a prompt of kind "near-me" is never planned for the others.
 */
export function taskFor(platform, run, ctx) {
  const lang = ctx.languageCode || "en";
  const text = String(run.promptText);
  const pt = ctx.point && Number.isFinite(ctx.point.lat) && Number.isFinite(ctx.point.lng) ? ctx.point : null;
  switch (platform) {
    case "chatgpt":
      // The scraper is country-level: the city is in the prompt itself.
      return { body: { keyword: text.slice(0, 2000), location_name: "United States", language_code: lang, force_web_search: true, tag: run.id }, locationMode: "country", askedLocation: "United States" };
    case "gemini":
      return pt
        ? { body: { keyword: text.slice(0, 2000), location_coordinate: organicCoordinate(pt), language_code: lang, tag: run.id }, locationMode: "coordinate", askedLocation: `${pt.lat},${pt.lng}` }
        : { body: { keyword: text.slice(0, 2000), location_name: "United States", language_code: lang, tag: run.id }, locationMode: "country", askedLocation: "United States" };
    case "ai_mode":
      return pt
        ? { body: { keyword: text.slice(0, 700), location_coordinate: mapsCoordinate(pt), language_code: lang, device: "desktop", tag: run.id }, locationMode: "coordinate", askedLocation: `${pt.lat},${pt.lng}` }
        : { body: { keyword: text.slice(0, 700), location_name: ctx.locationName || "United States", language_code: lang, device: "desktop", tag: run.id }, locationMode: ctx.locationName ? "city" : "country", askedLocation: ctx.locationName || "United States" };
    case "ai_overview":
      return pt
        ? { body: { keyword: text.slice(0, 700), location_coordinate: organicCoordinate(pt), language_code: lang, device: "desktop", depth: 10, load_async_ai_overview: true, tag: run.id }, locationMode: "coordinate", askedLocation: `${pt.lat},${pt.lng}` }
        : { body: { keyword: text.slice(0, 700), location_name: ctx.locationName || "United States", language_code: lang, device: "desktop", depth: 10, load_async_ai_overview: true, tag: run.id }, locationMode: ctx.locationName ? "city" : "country", askedLocation: ctx.locationName || "United States" };
    case "copilot":
      return { body: { keyword: text.slice(0, 700), location_name: "United States", language_code: lang, device: "desktop", depth: 10, tag: run.id }, locationMode: "country", askedLocation: "United States" };
    case "claude":
    case "perplexity":
      return {
        body: {
          user_prompt: text.slice(0, 500),
          model_name: API_MODELS[platform],
          max_output_tokens: 1024,
          temperature: 0.3,
          web_search: true,
          ...(platform === "claude" ? { force_web_search: true, ...(ctx.city ? { web_search_country_iso_code: "US", web_search_city: ctx.city } : {}) } : {}),
          tag: run.id,
        },
        locationMode: platform === "claude" && ctx.city ? "city" : "country",
        askedLocation: platform === "claude" && ctx.city ? ctx.city : "United States",
      };
    default:
      throw new Error(`unknown platform ${platform}`);
  }
}

function auth(env) {
  if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw Object.assign(new Error("no DataForSEO key on this server"), { code: "no-key" });
  return "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");
}

async function request(method, p, env, fetchImpl, body) {
  // Through the one wrapper (server/dfsClient.mjs): a paid call is also written to the spend ledger.
  const res = await dfsFetch(dfsBase(env) + p, { method, headers: { authorization: auth(env), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, { fetchImpl });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok) throw new Error(`DataForSEO ${p} failed: ${json?.status_message || `HTTP ${res.status}`}`);
  const top = json?.status_code;
  if (typeof top === "number" && top >= 40000) throw new Error(`DataForSEO ${p} failed: ${json?.status_message || `status ${top}`}`);
  return json ?? {};
}

/**
 * POST up to 100 runs of one platform. Returns, in order, { taskId, costUsd } for each created task or { error }.
 * @param {string} platform
 * @param {{ id: string, promptText: string }[]} runs
 * @param {(run: object) => object} ctxFor the request context for a run
 */
export async function postTasks(platform, runs, ctxFor, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const ep = ENDPOINTS[platform];
  if (!ep) throw new Error(`unknown platform ${platform}`);
  const built = runs.map((r) => taskFor(platform, r, ctxFor(r)));
  const json = await request("POST", ep.post, env, fetchImpl, built.map((b) => b.body));
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  return runs.map((r, i) => {
    const t = tasks[i];
    if (!t?.id || (typeof t.status_code === "number" && t.status_code >= 40000)) return { error: t?.status_message || "DataForSEO returned no task id", locationMode: built[i].locationMode, askedLocation: built[i].askedLocation };
    return { taskId: t.id, costUsd: typeof t.cost === "number" ? t.cost : (platformOf(platform)?.usd ?? 0), endpoint: ep.post, locationMode: built[i].locationMode, askedLocation: built[i].askedLocation, model: built[i].body.model_name ?? null };
  });
}

/**
 * Read one task. { state: "pending" } while it is queued or running; { state: "ready", result, costUsd } when done (a task with no
 * results at all is ready with an empty result: a valid answer); { state: "error", message } when DataForSEO says it failed.
 */
export async function readTask(platform, taskId, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const ep = ENDPOINTS[platform];
  const json = await request("GET", ep.get(taskId), env, fetchImpl);
  const t = Array.isArray(json.tasks) ? json.tasks[0] : null;
  const code = t?.status_code;
  if (code === 20000) return { state: "ready", result: Array.isArray(t.result) ? (t.result[0] ?? null) : null, costUsd: typeof t.cost === "number" ? t.cost : null };
  if (code === 40102) return { state: "ready", result: null, costUsd: typeof t?.cost === "number" ? t.cost : null };
  if (code === 20100 || code === 40601 || code === 40602 || /not found/i.test(t?.status_message ?? "")) return { state: "pending" };
  if (!t) return { state: "pending" };
  return { state: "error", message: t.status_message || `task_get status ${code}` };
}

// --- LLM Mentions (a database of Google AI Overview and ChatGPT answers, US / English, monthly history) --------------------------
// Pay-as-you-go: $0.1 a request + $0.001 a row (DataForSEO, 2026-07-01). The request and result field names below are read defensively;
// they are the documented ones as of 2026-10-06 and are UNCONFIRMED until the first real pull (like AI Mode's coordinate).

export const MENTIONS_ENDPOINTS = { search: "/v3/ai_optimization/llm_mentions/search/live", topDomains: "/v3/ai_optimization/llm_mentions/top_domains/live" };

const rec = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);
const text = (v, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");
const domainOfUrl = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * Answers in the database that name or cite a domain, on one platform ("google" for AI Overviews, "chat_gpt").
 * @returns {Promise<{ total: number, rows: { question: string, cited: boolean, named: boolean, sources: string[] }[], costUsd: number | null }>}
 */
export async function searchMentions({ domain, platform, limit = 30, locationName = "United States", languageCode = "en" }, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const body = [{ target: [{ domain, search_filter: "include", search_scope: ["answer", "sources"] }], platform, location_name: locationName, language_code: languageCode, limit }];
  const json = await request("POST", MENTIONS_ENDPOINTS.search, env, fetchImpl, body);
  const t = rec(arr(json.tasks)[0]);
  if (typeof t.status_code === "number" && t.status_code >= 40000) throw new Error(`LLM Mentions: ${t.status_message || t.status_code}`);
  const r = rec(arr(t.result)[0]);
  const want = String(domain).toLowerCase().replace(/^www\./, "");
  const rows = arr(r.items).map((it0) => {
    const it = rec(it0);
    const sources = arr(it.sources).map((s) => domainOfUrl(text(rec(s).url, 500)) || text(rec(s).domain, 120).toLowerCase()).filter(Boolean);
    const answer = text(it.answer, 20_000).toLowerCase();
    return { question: text(it.question, 300), cited: sources.some((d) => d === want || d.endsWith(`.${want}`)), named: answer.includes(want.split(".")[0]), sources: [...new Set(sources)].slice(0, 8) };
  });
  return { total: Number.isFinite(Number(r.total_count)) ? Number(r.total_count) : rows.length, rows, costUsd: typeof t.cost === "number" ? t.cost : null };
}

/**
 * The domains the AIs cite most when the question is about a topic (a keyword), on one platform.
 * @returns {Promise<{ rows: { domain: string, mentions: number }[], costUsd: number | null }>}
 */
export async function topMentionedDomains({ keyword, platform, limit = 20, locationName = "United States", languageCode = "en" }, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const body = [{ target: [{ keyword, search_filter: "include", search_scope: ["question"] }], platform, location_name: locationName, language_code: languageCode, items_list_limit: limit }];
  const json = await request("POST", MENTIONS_ENDPOINTS.topDomains, env, fetchImpl, body);
  const t = rec(arr(json.tasks)[0]);
  if (typeof t.status_code === "number" && t.status_code >= 40000) throw new Error(`LLM Mentions: ${t.status_message || t.status_code}`);
  const r = rec(arr(t.result)[0]);
  const rows = arr(r.items)
    .map((it0) => {
      const it = rec(it0);
      const domain = (text(it.key, 120) || text(it.domain, 120)).toLowerCase().replace(/^www\./, "");
      const m = rec(it.mentions);
      const mentions = Number(it.mentions_count ?? it.count ?? it.total_count ?? (typeof it.mentions === "number" ? it.mentions : m.count ?? m.total));
      return { domain, mentions: Number.isFinite(mentions) ? mentions : 0 };
    })
    .filter((x) => x.domain);
  return { rows, costUsd: typeof t.cost === "number" ? t.cost : null };
}

// --- sentiment: one tiny LLM Responses call per sentence that names the client ---------------------------------------------------

export const SENTIMENTS = ["positive", "neutral", "negative"];

/**
 * The sentiment of a sentence toward a business: "positive", "neutral" or "negative"; null when the model's reply is none of them (never guessed).
 * The live LLM Responses endpoint of the cheapest model, no web search, a few tokens out.
 */
export async function classifySentiment({ sentence, business }, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const user_prompt = `Does this sentence speak well or badly of the business "${String(business).slice(0, 80)}"? Reply with one word: positive, neutral or negative.\n\nSentence: ${String(sentence).slice(0, 400)}`;
  const json = await request("POST", ENDPOINTS.claude.post.replace("task_post", "live"), env, fetchImpl, [{ user_prompt, model_name: API_MODELS.claude, max_output_tokens: 8, temperature: 0, web_search: false }]);
  const t = rec(arr(json.tasks)[0]);
  if (typeof t.status_code === "number" && t.status_code >= 40000) throw new Error(`sentiment: ${t.status_message || t.status_code}`);
  const r = rec(arr(t.result)[0]);
  const reply = arr(r.items)
    .map(rec)
    .filter((it) => text(it.type) === "message")
    .flatMap((it) => arr(it.sections).map(rec))
    .map((s) => text(s.text, 50))
    .join(" ")
    .trim()
    .toLowerCase();
  // Exactly one of the three words: "neutral to positive" is not "positive" (it is unclear, and stored as such).
  const found = SENTIMENTS.filter((w) => new RegExp(`\\b${w}\\b`).test(reply));
  const word = found.length === 1 ? found[0] : null;
  const spent = Number(r.money_spent);
  return { sentiment: word, costUsd: Number.isFinite(spent) ? spent : typeof t.cost === "number" ? t.cost : null };
}
