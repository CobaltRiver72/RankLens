// ---------------------------------------------------------------------------
// API keys the user saves in the app (Imports → API connections): DataForSEO,
// Ahrefs, Semrush, Mangools. So a key can be added or changed without editing
// Hostinger's environment and restarting.
//
// Kept on the SERVER only, in STATE_DIR/secrets/api-keys.json (owner-only
// file permissions), never in the vault (which every browser syncs) and never
// sent back to a browser: the app sees "saved, ending …1234", nothing more.
// A saved key is put into process.env at once, so everything that already
// reads the environment (rank checks, index checks, backlink fetches, the
// companion's Ahrefs and DataForSEO jobs) uses it without a restart. Removing
// a saved key restores whatever Hostinger's environment had.
//
// Only the user enters keys: a change must come from the app's own page in a
// browser (signed in, Sec-Fetch-Site: same-origin); scripts and the MCP are
// refused, and no route ever returns a key.
//
// Test connection uses each provider's free endpoint: DataForSEO user_data
// (balance, Backlinks subscription), Ahrefs limits-and-usage (plan, units),
// Semrush countapiunits (units left), Mangools requests (proves the key) then
// limits (Backlink rows left this month).
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";
import { dfsFetch } from "./dfsClient.mjs";
import { mangoolsGet, mangoolsRowsLeft } from "./mangoolsClient.mjs";

/** Every secret a provider error could echo back (a key, a password): never the DataForSEO login, which is an email. */
const SECRET_ENV = ["DATAFORSEO_PASSWORD", "AHREFS_API_KEY", "SEMRUSH_API_KEY", "MANGOOLS_API_KEY", "SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "OPENAI_API_KEY"];
/**
 * A provider's message with every key in it masked to its last 4 characters. Semrush answers a bad key with the key itself in the text
 * ("invalid api key: semrtkn-pat-…"), and that text was shown on Keys and tokens whole (2026-10-29), on a page that promises a key is
 * never shown again. Anything that looks like a token is masked too, in case the key in the text is not the saved one.
 */
export function redactSecrets(text, env = process.env) {
  let out = String(text ?? "");
  for (const k of SECRET_ENV) {
    const v = env?.[k];
    if (typeof v === "string" && v.length >= 8) out = out.split(v).join(`…${v.slice(-4)}`);
  }
  return out.replace(/\b(semrtkn-[A-Za-z0-9_-]+|[A-Za-z0-9_-]{24,})\b/g, (m) => `…${m.slice(-4)}`);
}

export const PROVIDERS = {
  dataforseo: { label: "DataForSEO", env: ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"], fields: ["login", "password"] },
  ahrefs: { label: "Ahrefs", env: ["AHREFS_API_KEY"], fields: ["key"] },
  semrush: { label: "Semrush", env: ["SEMRUSH_API_KEY"], fields: ["key"] },
  mangools: { label: "Mangools", env: ["MANGOOLS_API_KEY"], fields: ["key"] },
  // The Slack bot (server/slackBot.mjs): the bot token and the signing secret from the Slack app, and the OpenAI key its answers use.
  slack: { label: "Slack (the RankLens bot)", env: ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET"], fields: ["botToken", "signingSecret"], hintField: "botToken" },
  openai: { label: "OpenAI (the AI behind the Slack bot)", env: ["OPENAI_API_KEY"], fields: ["key"] },
};

const tail = (s) => (s ? `…${String(s).slice(-4)}` : null);

export function createApiKeys({ dir, env = process.env, fetchImpl = globalThis.fetch, now = Date.now }) {
  const file = path.join(dir, "api-keys.json");
  /** What Hostinger's environment had at boot, to restore when a saved key is removed. */
  const original = Object.fromEntries(Object.values(PROVIDERS).flatMap((p) => p.env.map((k) => [k, env[k]])));
  let saved = {};

  function apply() {
    for (const [id, p] of Object.entries(PROVIDERS)) {
      const s = saved[id];
      p.env.forEach((k, i) => {
        const v = s ? s[p.fields[i]] : original[k];
        if (v) env[k] = v;
        else delete env[k];
      });
    }
  }

  async function write() {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(saved), { mode: 0o600 });
    await fs.rename(tmp, file);
    await fs.chmod(file, 0o600).catch(() => {});
  }

  return {
    async load() {
      try {
        saved = JSON.parse(await fs.readFile(file, "utf8")) || {};
      } catch {
        saved = {};
      }
      apply();
    },
    /** Per provider: whether a key is in use, where from, and its last 4 characters. Never the key. */
    status() {
      return Object.fromEntries(
        Object.entries(PROVIDERS).map(([id, p]) => {
          const s = saved[id];
          const inEnv = p.env.every((k) => original[k]);
          const hi = p.hintField ? p.fields.indexOf(p.hintField) : p.fields.length - 1;
          const last = s ? s[p.fields[hi]] : inEnv ? original[p.env[hi]] : null;
          return [id, { label: p.label, configured: !!s || inEnv, from: s ? "saved in the app" : inEnv ? "server environment" : null, hint: tail(last), ...(id === "dataforseo" && (s?.login || original.DATAFORSEO_LOGIN) ? { login: s?.login || original.DATAFORSEO_LOGIN } : {}), savedAt: s?.savedAt ?? null }];
        }),
      );
    },
    async save(id, values) {
      const p = PROVIDERS[id];
      if (!p) throw Object.assign(new Error("unknown provider"), { status: 400 });
      const clean = {};
      for (const f of p.fields) {
        const v = String(values?.[f] ?? "").trim();
        if (!v || v.length > 500 || /\s/.test(v)) throw Object.assign(new Error(`${p.label}: ${f} is required (no spaces)`), { status: 400 });
        clean[f] = v;
      }
      saved = { ...saved, [id]: { ...clean, savedAt: now() } };
      await write();
      apply();
    },
    async remove(id) {
      if (!PROVIDERS[id]) throw Object.assign(new Error("unknown provider"), { status: 400 });
      const { [id]: _gone, ...rest } = saved;
      saved = rest;
      await write();
      apply();
    },
    /** A free call that proves the key works and says what it can do. Spends nothing. Its message never carries a key (redactSecrets). */
    async test(id) {
      const r = await testRaw(id);
      return { ...r, message: redactSecrets(r.message, env) };
    },
  };
  async function testRaw(id) {
    {
      if (!PROVIDERS[id]) throw Object.assign(new Error("unknown provider"), { status: 400 });
      if (!PROVIDERS[id].env.every((k) => env[k])) return { ok: false, message: "No key saved." };
      try {
        if (id === "dataforseo") {
          const auth = "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");
          // The free balance read: through the one wrapper, which does not record it as spend.
          const res = await dfsFetch("https://api.dataforseo.com/v3/appendix/user_data", { headers: { authorization: auth } }, { fetchImpl });
          const j = await res.json().catch(() => null);
          const t = j?.tasks?.[0];
          if (!res.ok || !t || t.status_code !== 20000) return { ok: false, message: t?.status_message || j?.status_message || `HTTP ${res.status}` };
          const r = t.result?.[0] ?? {};
          const exp = r.backlinks_subscription_expiry_date ?? null;
          const backlinksActive = !!exp && Date.parse(exp) > now();
          return {
            ok: true,
            message: `Connected as ${r.login ?? env.DATAFORSEO_LOGIN}. Balance $${Number(r.money?.balance ?? 0).toFixed(2)}. Backlinks API: ${backlinksActive ? `active until ${String(exp).slice(0, 10)}` : exp ? `expired ${String(exp).slice(0, 10)}` : "not active on this account"}.`,
            details: { balance: r.money?.balance ?? null, backlinksSubscriptionUntil: exp, backlinksActive },
          };
        }
        if (id === "ahrefs") {
          const res = await fetchImpl("https://api.ahrefs.com/v3/subscription-info/limits-and-usage", { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
          const j = await res.json().catch(() => null);
          if (!res.ok) return { ok: false, message: j?.error?.message || j?.error || `HTTP ${res.status}` };
          const u = j?.limits_and_usage ?? {};
          const limit = u.units_limit_api_key ?? u.units_limit_workspace;
          const used = u.units_usage_api_key ?? u.units_usage_workspace;
          return {
            ok: true,
            message: `Connected. Plan: ${u.subscription ?? "unknown"}. Units ${used != null ? used.toLocaleString("en-US") : "?"} used of ${limit != null ? limit.toLocaleString("en-US") : "?"}${u.usage_reset_date ? `, resets ${String(u.usage_reset_date).slice(0, 10)}` : ""}.`,
            details: { subscription: u.subscription ?? null, unitsLimit: limit ?? null, unitsUsed: used ?? null, resetDate: u.usage_reset_date ?? null },
          };
        }
        if (id === "mangools") {
          // /kwfinder/limits answers 200 with nothing left for ANY key (or none), so it can't prove the key works:
          // the free lookup history, which needs a real key, does. Then the limits say what is left.
          const opts = { env, fetchImpl };
          await mangoolsGet("/kwfinder/requests", opts);
          const { rowsLeft, rowsLimit, resetsInSeconds } = await mangoolsRowsLeft(opts);
          const days = resetsInSeconds != null ? Math.max(1, Math.ceil(resetsInSeconds / 86400)) : null;
          return {
            ok: true,
            message: `Connected. ${rowsLeft.toLocaleString("en-US")} backlink rows left this month${rowsLimit != null ? ` (of ${rowsLimit.toLocaleString("en-US")})` : ""}${days != null ? `, resets in ${days} day${days === 1 ? "" : "s"}` : ""}.`,
            details: { backlinkRowsLeft: rowsLeft, backlinkRowsLimit: rowsLimit, resetsInSeconds },
          };
        }
        if (id === "slack") {
          // auth.test: free, spends nothing, proves the bot token and says which workspace and bot user it is.
          const res = await fetchImpl("https://slack.com/api/auth.test", { method: "POST", headers: { authorization: `Bearer ${env.SLACK_BOT_TOKEN}` } });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j?.ok) return { ok: false, message: j?.error ? `Slack says: ${j.error}` : `HTTP ${res.status}` };
          return { ok: true, message: `Connected to ${j.team ?? "the workspace"} as ${j.user ?? "the bot"}. The signing secret can only be proved by Slack's first message to it (Event Subscriptions → Retry).`, details: { team: j.team ?? null, botUser: j.user ?? null, botUserId: j.user_id ?? null } };
        }
        if (id === "openai") {
          // The model list: free, proves the key.
          const res = await fetchImpl("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` } });
          const j = await res.json().catch(() => null);
          if (!res.ok) return { ok: false, message: j?.error?.message || `HTTP ${res.status}` };
          const available = new Set((j?.data ?? []).map((m) => m.id));
          const slackModels = ["gpt-4.1", "gpt-6-luna", "gpt-5-nano"].map((id) => ({ id, available: available.has(id) }));
          return { ok: true, message: "Connected. The AI can answer in Slack (each answer is counted against the daily Slack bot limit).", details: { slackModels } };
        }
        const res = await fetchImpl(`https://www.semrush.com/users/countapiunits.html?key=${encodeURIComponent(env.SEMRUSH_API_KEY)}`);
        const text = (await res.text()).trim();
        if (!res.ok || !/^\d+$/.test(text)) return { ok: false, message: text.slice(0, 160) || `HTTP ${res.status}` };
        return { ok: true, message: `Connected. ${Number(text).toLocaleString("en-US")} API units left.`, details: { unitsLeft: Number(text) } };
      } catch (e) {
        return { ok: false, message: String(e?.message || e) };
      }
    }
  }
}

/**
 * GET    /api/settings/api-keys                 status (never the keys)
 * PUT    /api/settings/api-keys?provider=       body { login, password } | { key }
 * DELETE /api/settings/api-keys?provider=
 * POST   /api/settings/api-keys/test?provider=  a free call to the provider
 */
export function createApiKeysApi({ keys, sendJson }) {
  async function body(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > 10_000) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw Object.assign(new Error("body is not JSON"), { status: 400 });
    }
  }
  return async function handle(req, res, url) {
    const p = url.pathname;
    if (p !== "/api/settings/api-keys" && p !== "/api/settings/api-keys/test") return false;
    const provider = url.searchParams.get("provider");
    try {
      if (p === "/api/settings/api-keys/test" && req.method === "POST") return sendJson(res, 200, { ok: true, provider, result: await keys.test(provider) }), true;
      if (req.method === "GET") return sendJson(res, 200, { ok: true, providers: keys.status() }), true;
      // Keys are typed by a person in the app: a change must come from a browser page of this site
      // (Sec-Fetch-Site: same-origin), not from a script or the MCP.
      if ((req.method === "PUT" || req.method === "DELETE") && req.headers["sec-fetch-site"] !== "same-origin") {
        return sendJson(res, 403, { ok: false, code: "browser-only", message: "API keys are entered in RankLens itself (Imports → API connections)." }), true;
      }
      if (req.method === "PUT") {
        await keys.save(provider, await body(req));
        return sendJson(res, 200, { ok: true, providers: keys.status() }), true;
      }
      if (req.method === "DELETE") {
        await keys.remove(provider);
        return sendJson(res, 200, { ok: true, providers: keys.status() }), true;
      }
      return sendJson(res, 405, { ok: false, code: "method" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: "api-keys", message: String(e?.message || e) }), true;
    }
  };
}
