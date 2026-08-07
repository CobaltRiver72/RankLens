#!/usr/bin/env node
// RankLens companion — a tiny, optional, localhost-only HTTP server that lets
// the RankLens browser app verify backlinks: fetch linking pages (live-check)
// and ask a SERP provider whether a page is indexed (index-check). The app
// works fine without it — verification just stays unavailable until it's running.
//
// Security model (all enforced below):
//   • binds 127.0.0.1 ONLY (never a public interface)
//   • every request must carry Authorization: Bearer <token>, printed on startup
//     (except GET /v1/health, which is unauthenticated but still Host/Origin checked)
//   • Host header must be localhost / 127.0.0.1 (DNS-rebinding defense)
//   • CORS is limited to an Origin allowlist (default the Vite dev server);
//     preflight answers Access-Control-Allow-Private-Network for the PNA spec
//   • request URLs / bodies (which may hold provider keys) are never logged

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

import { runLiveCheck } from "./checks.mjs";
import * as dataforseo from "./providers/dataforseo.mjs";
import * as serper from "./providers/serper.mjs";
import * as ahrefs from "./providers/ahrefs.mjs";
import * as gsc from "./gsc.mjs";

const VERSION = "0.4.0";
const CAPABILITIES = [
  "live-check",
  "serp:dataforseo",
  "serp:serper",
  "collect:dataforseo",
  "domain-metrics:ahrefs",
  "gsc:oauth",
];

// --- CLI args ---------------------------------------------------------------

function parseArgs(argv) {
  let port = 7878;
  const origins = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") port = intOr(argv[++i], port);
    else if (a.startsWith("--port=")) port = intOr(a.slice(7), port);
    else if (a === "--origin") origins.push((argv[++i] || "").trim());
    else if (a.startsWith("--origin=")) origins.push(a.slice(9).trim());
  }
  return { port, origins: origins.filter(Boolean) };
}

function intOr(v, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : dflt;
}

const { port: PORT, origins: EXTRA_ORIGINS } = parseArgs(process.argv);
// Any localhost origin is allowed by default: Vite silently picks another port
// when 5173 is busy (5174, 4173 for `vite preview`, …), and a hardcoded port
// list made the app report "Companion unreachable" while the companion was
// running fine. Non-localhost origins still require an explicit --origin flag.
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const ALLOWED_ORIGINS = new Set(EXTRA_ORIGINS);

function isAllowedOrigin(origin) {
  return LOCAL_ORIGIN_RE.test(origin) || ALLOWED_ORIGINS.has(origin);
}

// --- session token ----------------------------------------------------------

const TOKEN = (randomUUID && randomUUID()) || randomBytes(24).toString("hex");
const TOKEN_BUF = Buffer.from(TOKEN);

// Also drop the current token to a local file (gitignored, loopback-only
// machine) so a Claude Code session running on this same machine can read it
// directly — `cat companion/data/current-token.txt` — instead of needing it
// pasted into chat. Anyone who can read this file already has the same local
// access the companion itself trusts (it only ever binds 127.0.0.1).
try {
  const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "current-token.txt"), TOKEN + "\n");
} catch {
  /* best-effort — the printed token still works either way */
}

function bearerOk(req) {
  const header = req.headers.authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return false;
  const provided = Buffer.from(m[1].trim());
  if (provided.length !== TOKEN_BUF.length) return false;
  try {
    return timingSafeEqual(provided, TOKEN_BUF);
  } catch {
    return false;
  }
}

// --- host / origin guards ----------------------------------------------------

function hostOk(req) {
  const h = req.headers.host;
  if (!h) return false;
  const host = h.replace(/:\d+$/, "").toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

function originAllowed(origin) {
  if (!origin) return true;
  const ok = isAllowedOrigin(origin);
  if (!ok) {
    // Make the failure diagnosable from the companion's terminal instead of a
    // silent browser-side CORS block that reads as "Companion unreachable".
    console.error(
      `[companion] rejected Origin ${origin} — restart with: node companion/server.mjs --origin ${origin}`,
    );
  }
  return ok;
}

function applyCors(res, origin) {
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

// --- responses ---------------------------------------------------------------

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
}

/** The tab Google's redirect lands in after consent — closeable, no app chrome needed. */
function gscCallbackPage(ok, message) {
  const title = ok ? "Connected" : "Connection failed";
  const cleanMessage = (message || "unknown error").trim().replace(/\.+$/, "");
  const body = ok
    ? "Google Search Console is connected. You can close this tab and go back to RankLens."
    : `Something went wrong: ${escapeHtml(cleanMessage)}. Close this tab and try again from RankLens.`;
  const color = ok ? "#059669" : "#b91c1c";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} — RankLens</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f8fafc">
<div style="max-width:28rem;padding:2rem;text-align:center">
<h1 style="color:${color};font-size:1.25rem;margin:0 0 0.5rem">${title}</h1>
<p style="color:#475569;font-size:0.95rem;line-height:1.5">${body}</p>
</div></body></html>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function readBody(req, limitBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

// --- job store ---------------------------------------------------------------

/** jobId -> { kind, items, provider, settings, status, done, total, results, error } */
const jobs = new Map();

const COST_PER_QUERY = {
  "dataforseo:standard": 0.0006,
  "dataforseo:live": 0.002,
  serper: 0.001,
};

function estimate(kind, items, provider) {
  const n = items.length;
  if (kind === "live-check" || kind === "domain-dr-free") return { requests: n, usd: 0, units: 0 };
  if (kind === "domain-traffic") return { requests: n, usd: 0, units: n * ahrefs.UNITS_PER_TRAFFIC_CALL };
  let per = 0;
  if (provider?.name === "dataforseo") {
    per = provider.mode === "live" ? COST_PER_QUERY["dataforseo:live"] : COST_PER_QUERY["dataforseo:standard"];
  } else if (provider?.name === "serper") {
    per = COST_PER_QUERY.serper;
  }
  const requests = n; // one query per item
  return { requests, usd: +(requests * per).toFixed(4) };
}

async function processJob(job) {
  job.status = "running";
  const onResult = (r) => {
    job.results.push(r);
    job.done = job.results.length;
  };
  try {
    if (job.kind === "live-check") {
      await runLiveCheck(job.items, job.settings, onResult);
    } else if (job.kind === "index-check") {
      const p = job.provider;
      if (!p || !p.name) throw new Error("index-check requires a provider {name,...}");
      const opts = { ...p, location: job.settings.location, language: job.settings.language };
      if (p.name === "dataforseo") await dataforseo.indexCheck(job.items, opts, onResult);
      else if (p.name === "serper") await serper.indexCheck(job.items, opts, onResult);
      else throw new Error(`Unknown provider: ${p.name}`);
    } else if (job.kind === "domain-dr-free" || job.kind === "domain-traffic") {
      const apiKey = job.provider?.apiKey;
      if (!apiKey) throw new Error(`${job.kind} requires provider {apiKey}`);
      if (job.kind === "domain-dr-free") await ahrefs.domainRatingFree(job.items, apiKey, onResult);
      else await ahrefs.domainTraffic(job.items, apiKey, onResult);
    } else {
      throw new Error(`Unknown job kind: ${job.kind}`);
    }
    job.status = "done";
  } catch (e) {
    job.status = "error";
    job.error = String(e?.message || e);
  }
}

// --- request handling --------------------------------------------------------

const PAGE_JOB_KINDS = new Set(["index-check", "live-check"]);
const DOMAIN_JOB_KINDS = new Set(["domain-dr-free", "domain-traffic"]);

function normalizeItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.pageUrl !== "string") continue;
    const item = { id: it.id, pageUrl: it.pageUrl };
    if (Array.isArray(it.targetUrls)) item.targetUrls = it.targetUrls.filter((u) => typeof u === "string");
    out.push(item);
  }
  return out;
}

function normalizeDomainItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const it of raw) {
    if (!it || typeof it.id !== "string" || typeof it.domain !== "string") continue;
    out.push({ id: it.id, domain: it.domain });
  }
  return out;
}

async function handle(req, res) {
  const origin = req.headers.origin;
  const url = new URL(req.url || "/", "http://localhost");
  const path = url.pathname;
  const method = req.method || "GET";

  // DNS-rebinding defense: reject anything not addressed to localhost.
  if (!hostOk(req)) return send(res, 403, { error: "Forbidden host" });

  // CORS preflight (unauthenticated by spec — real request still enforces auth).
  if (method === "OPTIONS") {
    // Must use the SAME predicate as the real request — checking the raw
    // ALLOWED_ORIGINS set here (extras only) rejected every localhost preflight
    // and surfaced as a bare "Failed to fetch" in the app.
    if (origin && !isAllowedOrigin(origin)) {
      console.error(
        `[companion] rejected preflight Origin ${origin} — restart with: node companion/server.mjs --origin ${origin}`,
      );
      res.statusCode = 403;
      return res.end();
    }
    applyCors(res, origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Access-Control-Max-Age", "600");
    res.statusCode = 204;
    return res.end();
  }

  // Reject cross-origin requests from origins outside the allowlist.
  if (!originAllowed(origin)) return send(res, 403, { error: "Origin not allowed" });
  applyCors(res, origin);

  // GET /v1/health — unauthenticated (still host/origin checked above), so the
  // app can detect a running companion before a token is configured. When the
  // caller DOES send an Authorization header, report whether it matches, so
  // "Test connection" can validate the token instead of just reachability.
  if (method === "GET" && path === "/v1/health") {
    const payload = { app: "ranklens-companion", version: VERSION, capabilities: CAPABILITIES };
    if (req.headers.authorization) payload.tokenValid = bearerOk(req);
    return send(res, 200, payload);
  }

  // GET /v1/gsc/callback — Google's OAuth redirect lands here with NO
  // Authorization header (it's a browser navigation Google controls, not a
  // RankLens fetch()), so this must be reachable without the bearer token.
  // Still gated by hostOk() above (loopback only) and by its own random
  // `state` value (set when the connect link was issued, checked here) —
  // together those are the actual security boundary for this one route.
  if (method === "GET" && path === "/v1/gsc/callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const err = url.searchParams.get("error");
    const redirectUri = `http://127.0.0.1:${PORT}/v1/gsc/callback`;
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (err) {
      res.statusCode = 200;
      return res.end(gscCallbackPage(false, `Google reported: ${err}`));
    }
    try {
      await gsc.handleCallback(code, state, redirectUri);
      res.statusCode = 200;
      return res.end(gscCallbackPage(true));
    } catch (e) {
      res.statusCode = 200;
      return res.end(gscCallbackPage(false, String(e?.message || e)));
    }
  }

  // Everything else requires the session token.
  if (!bearerOk(req)) return send(res, 401, { error: "Unauthorized" });

  // POST /v1/jobs
  if (method === "POST" && path === "/v1/jobs") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const kind = body?.kind;
    if (!PAGE_JOB_KINDS.has(kind) && !DOMAIN_JOB_KINDS.has(kind)) {
      return send(res, 400, {
        error: 'kind must be one of "index-check", "live-check", "domain-dr-free", "domain-traffic"',
      });
    }
    const isDomainKind = DOMAIN_JOB_KINDS.has(kind);
    const items = isDomainKind ? normalizeDomainItems(body?.items) : normalizeItems(body?.items);
    if (items.length === 0) {
      return send(res, 400, {
        error: isDomainKind ? "items must be a non-empty array of {id,domain}" : "items must be a non-empty array of {id,pageUrl}",
      });
    }
    if (kind === "index-check" && !body?.provider?.name) {
      return send(res, 400, { error: "index-check requires provider {name,...}" });
    }
    if (isDomainKind && !body?.provider?.apiKey) {
      return send(res, 400, { error: `${kind} requires provider {apiKey}` });
    }

    const jobId = randomUUID();
    const job = {
      kind,
      items,
      provider: body.provider || null,
      settings: body.settings || {},
      status: "running",
      done: 0,
      total: items.length,
      results: [],
      error: undefined,
    };
    jobs.set(jobId, job);
    // Run in the background; POST returns immediately.
    processJob(job);

    return send(res, 200, { jobId, estimated: estimate(kind, items, body.provider) });
  }

  // POST /v1/collect — retrieve results the provider has ALREADY produced and
  // billed for, at zero additional cost. See collectReady() for the doc refs.
  // This is what makes a lost connection / page refresh / client-side timeout
  // recoverable instead of a wasted charge.
  if (method === "POST" && path === "/v1/collect") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const p = body?.provider;
    if (p?.name !== "dataforseo") {
      return send(res, 400, { error: "collect currently supports provider dataforseo only" });
    }
    const jobId = randomUUID();
    const job = {
      kind: "collect",
      items: [],
      provider: p,
      settings: {},
      status: "running",
      done: 0,
      total: 0,
      results: [],
      error: undefined,
    };
    jobs.set(jobId, job);
    (async () => {
      try {
        const results = await dataforseo.collectReady(p);
        job.results = results;
        job.done = results.length;
        job.total = results.length;
        job.status = "done";
      } catch (e) {
        job.status = "error";
        job.error = String(e?.message || e);
      }
    })();
    return send(res, 200, { jobId, estimated: { requests: 0, usd: 0 } });
  }

  // POST /v1/ahrefs/usage — pass-through to Ahrefs' free subscription-info
  // endpoint, so the app can show real remaining-budget numbers before a paid
  // domain-traffic check runs. Synchronous (no job queue): it's a single fast
  // free call, not something that needs progress polling.
  if (method === "POST" && path === "/v1/ahrefs/usage") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    const apiKey = body?.apiKey;
    if (!apiKey) return send(res, 400, { error: "apiKey is required" });
    try {
      const usage = await ahrefs.usageInfo(apiKey);
      return send(res, 200, usage);
    } catch (e) {
      return send(res, 502, { error: String(e?.message || e) });
    }
  }

  // GET /v1/gsc/status — {configured, connected}, so the app knows whether to
  // show "paste your Client ID + Secret" or "Connect" or "Connected".
  if (method === "GET" && path === "/v1/gsc/status") {
    return send(res, 200, gsc.status());
  }

  // POST /v1/gsc/setup — one-time: paste the Desktop-app OAuth Client ID +
  // Secret. Persisted to disk by gsc.mjs (companion/data/, gitignored).
  if (method === "POST" && path === "/v1/gsc/setup") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    try {
      gsc.saveConfig({ clientId: body?.clientId, clientSecret: body?.clientSecret });
      return send(res, 200, gsc.status());
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
  }

  // GET /v1/gsc/connect-url — the consent URL to open in a new tab. The
  // browser opens it; Google redirects back to /v1/gsc/callback above.
  if (method === "GET" && path === "/v1/gsc/connect-url") {
    try {
      const redirectUri = `http://127.0.0.1:${PORT}/v1/gsc/callback`;
      return send(res, 200, { url: gsc.buildAuthUrl(redirectUri) });
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
  }

  // POST /v1/gsc/disconnect — clear the stored refresh token (e.g. to switch
  // which Google account is connected).
  if (method === "POST" && path === "/v1/gsc/disconnect") {
    gsc.disconnect();
    return send(res, 200, gsc.status());
  }

  // GET /v1/gsc/sites — proxies Search Console's sites.list using the stored
  // refresh token. Works with no browser tab open at all.
  if (method === "GET" && path === "/v1/gsc/sites") {
    try {
      return send(res, 200, { sites: await gsc.listSites() });
    } catch (e) {
      return send(res, 502, { error: String(e?.message || e) });
    }
  }

  // POST /v1/gsc/query — proxies searchAnalytics.query for one site. Same
  // request/response shape as the GSC API itself (siteUrl + the query body).
  if (method === "POST" && path === "/v1/gsc/query") {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return send(res, 400, { error: String(e?.message || e) });
    }
    if (!body?.siteUrl) return send(res, 400, { error: "siteUrl is required" });
    try {
      const rows = await gsc.searchAnalyticsQuery(body.siteUrl, body);
      return send(res, 200, { rows });
    } catch (e) {
      return send(res, 502, { error: String(e?.message || e) });
    }
  }

  // GET|DELETE /v1/jobs/:id
  const jobMatch = /^\/v1\/jobs\/([^/]+)$/.exec(path);
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1]);
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: "Job not found" });

    if (method === "GET") {
      const out = { status: job.status, done: job.done, total: job.total, results: job.results };
      if (job.error) out.error = job.error;
      return send(res, 200, out);
    }
    if (method === "DELETE") {
      jobs.delete(id);
      return send(res, 200, { deleted: true });
    }
  }

  return send(res, 404, { error: "Not found" });
}

// --- server ------------------------------------------------------------------

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) send(res, 500, { error: String(e?.message || e) });
  });
});

// Bind to loopback ONLY — the companion is never reachable off-machine.
server.listen(PORT, "127.0.0.1", () => {
  const base = `http://127.0.0.1:${PORT}`;
  // Intentional: the token line is the ONE secret we print, for the paste flow.
  process.stdout.write(`RankLens companion running on ${base} — paste this token into RankLens: ${TOKEN}\n`);
  if (EXTRA_ORIGINS.length) {
    process.stdout.write(`Extra allowed origins: ${EXTRA_ORIGINS.join(", ")}\n`);
  }
});

server.on("error", (e) => {
  if (e && e.code === "EADDRINUSE") {
    process.stderr.write(`Port ${PORT} is already in use. Pass --port <n> to pick another.\n`);
  } else {
    process.stderr.write(`Server error: ${e?.message || e}\n`);
  }
  process.exit(1);
});
