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
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

import { runLiveCheck } from "./checks.mjs";
import * as dataforseo from "./providers/dataforseo.mjs";
import * as serper from "./providers/serper.mjs";

const VERSION = "0.2.0";
const CAPABILITIES = ["live-check", "serp:dataforseo", "serp:serper", "collect:dataforseo"];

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
  if (kind === "live-check") return { requests: n, usd: 0 };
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
    if (kind !== "index-check" && kind !== "live-check") {
      return send(res, 400, { error: 'kind must be "index-check" or "live-check"' });
    }
    const items = normalizeItems(body?.items);
    if (items.length === 0) return send(res, 400, { error: "items must be a non-empty array of {id,pageUrl}" });
    if (kind === "index-check" && !body?.provider?.name) {
      return send(res, 400, { error: "index-check requires provider {name,...}" });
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
