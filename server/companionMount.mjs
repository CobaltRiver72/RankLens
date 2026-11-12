// ---------------------------------------------------------------------------
// Mount the companion's routes inside the hosted app server.
//
// Hostinger runs ONE process per app, so the companion cannot be a second
// service. It is imported and delegated to: /api/companion/v1/* is rewritten to
// /v1/* and passed to the same handler `node companion/server.mjs` uses, so
// there is one implementation of every provider call, not two.
//
// The bearer token is injected HERE, after the app server's cookie check. The
// browser therefore never sees it, never stores it, and cannot be tricked into
// leaking it — which also means companionClient.ts needs no changes at all.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { serpDepth } from "../companion/providers/dataforseo.mjs";
import { ORGANIC_PER_10 } from "../src/lib/dataforseo/prices.ts";
import { SPEND_RESETS, spendDay } from "./spendDay.mjs";
import { canonical } from "./paidConfirm.mjs";

const PREFIX = "/api/companion";

/**
 * Daily spend ceilings, counted on disk so a restart cannot reset the budget.
 *
 * Not optional once provider keys are server-side: POST /v1/jobs accepts an
 * uncapped items[], and Ahrefs `domain-traffic` costs 10 units per domain — one
 * request with 25,000 domains is 250,000 units of the agency's own balance. The
 * existing MAX_DOMAINS_PER_CALL refusal in the companion is the model for this.
 */
/**
 * A ceiling from the environment. A value that is not a non-negative number
 * falls back to the default, loudly — `Number("50k")` is NaN, and `x > NaN` is
 * false for every x, so a typo in hPanel used to switch the ceiling OFF.
 */
function envCeiling(name, dflt) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return dflt;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return n;
  console.warn(`[ranklens] ${name}=${JSON.stringify(raw)} is not a number — using the default ${dflt}`);
  return dflt;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** The daily limits, in the order Settings → Daily limits lists them. */
const LIMIT_KEYS = ["dataforseoUsd", "ahrefsUnits", "semrushUnits", "mangoolsRows", "aiUsd", "openaiUsd"];
const LIMIT_LABEL = { dataforseoUsd: "DataForSEO", ahrefsUnits: "Ahrefs API", semrushUnits: "Semrush API", mangoolsRows: "Mangools backlink rows", aiUsd: "AI visibility (inside DataForSEO)", openaiUsd: "Slack bot (OpenAI answers)" };
const LIMIT_UNIT = { dataforseoUsd: "usd", ahrefsUnits: "units", semrushUnits: "units", mangoolsRows: "rows", aiUsd: "usd", openaiUsd: "usd" };
/** The most any one day may be set to, so a typo (an extra 0) can't open the gate wide. */
const LIMIT_MAX = { dataforseoUsd: 300, ahrefsUnits: 1_000_000, semrushUnits: 500_000, mangoolsRows: 1_000_000, aiUsd: 100, openaiUsd: 50 };

export function createSpendGuard(stateDir, { now = Date.now } = {}) {
  const dir = path.join(stateDir, "spend");
  const maxUnits = envCeiling("MAX_AHREFS_UNITS_PER_DAY", 50000);
  const maxUsd = envCeiling("MAX_DATAFORSEO_USD_PER_DAY", 25);
  // Semrush bills 40 units per line of a backlinks report: 20,000 a day is 500 lines.
  const maxSemrush = envCeiling("MAX_SEMRUSH_UNITS_PER_DAY", 20000);
  // Mangools has no dollars: every link its API returns draws on the plan's monthly Backlink rows (1.2M on the owner's plan). 50,000 a
  // day is 100 pages of 500 and keeps one runaway day from using the month.
  const maxMangools = envCeiling("MAX_MANGOOLS_ROWS_PER_DAY", 50000);
  // AI visibility runs (server/aiScheduler.mjs) count against the DataForSEO total AND against their own daily ceiling, so a big
  // AI cycle can never use up the day's rank checks.
  const maxAi = envCeiling("MAX_AI_USD_PER_DAY", 5);
  // The Slack bot's AI answers (server/slackBot.mjs) draw on their own daily ceiling, in dollars on the OpenAI account. Not part of the
  // DataForSEO total.
  const maxOpenai = envCeiling("MAX_OPENAI_USD_PER_DAY", 3);
  // The ceilings as the server's environment sets them; the owner can change the usual one (Settings → Daily limits, kept in
  // spend/limits.json) or raise it for one day only (kept in that day's file). Today's raise wins, then the usual, then the environment.
  const ENV_LIMITS = { dataforseoUsd: maxUsd, ahrefsUnits: maxUnits, semrushUnits: maxSemrush, mangoolsRows: maxMangools, aiUsd: maxAi, openaiUsd: maxOpenai };
  const usualFile = () => path.join(dir, "limits.json");
  async function readUsual() {
    try {
      const j = JSON.parse(await fs.readFile(usualFile(), "utf8"));
      const out = {};
      for (const k of LIMIT_KEYS) if (typeof j?.[k] === "number" && Number.isFinite(j[k]) && j[k] > 0) out[k] = j[k];
      return out;
    } catch {
      return {};
    }
  }
  /** The ceiling of each limit right now: today's raise, else the usual one the owner set, else the environment's. */
  const limitsFor = (rec, usual) => Object.fromEntries(LIMIT_KEYS.map((k) => [k, rec.today?.[k] ?? usual[k] ?? ENV_LIMITS[k]]));

  // The spend day is a Pacific calendar day (server/spendDay.mjs), not UTC: the total and the ceilings roll over at midnight Pacific.
  const today = () => spendDay(now());
  const file = () => path.join(dir, `${today()}.json`);

  /**
   * Today's totals. Only "no file yet" means nothing has been spent: ANY other failure (a file that will not parse, a
   * permissions or disk error) throws, because answering "0 spent" there reset the ceiling for the day and let every
   * paid call through uncounted — a failure that costs money and says nothing.
   */
  /** The record carries the day it was read for (not listed when saved), so the write after it goes to the SAME day's file even across Pacific midnight. */
  const forDay = (rec, day) => Object.defineProperty(rec, "day", { value: day, enumerable: false });
  async function read() {
    const day = today();
    let raw;
    try {
      raw = await fs.readFile(path.join(dir, `${day}.json`), "utf8");
    } catch (e) {
      if (e?.code === "ENOENT") return forDay({ ahrefsUnits: 0, dataforseoUsd: 0, semrushUnits: 0, mangoolsRows: 0, aiUsd: 0, openaiUsd: 0 }, day);
      throw new Error(`today's spend file cannot be read (${e?.code || e?.message || e})`);
    }
    let rec;
    try {
      rec = JSON.parse(raw);
    } catch {
      throw new Error(`today's spend file is damaged (${file()})`);
    }
    // Coerced: a record missing a field read as undefined + n = NaN, and a
    // NaN total never exceeds anything.
    // `today`: ceilings for THIS day only (setToday), kept in the day's own file so they end at midnight Pacific by themselves.
    // `limitUsd` is the first form of it (DataForSEO only, 2026-10-29).
    const todayLimits = {};
    for (const k of LIMIT_KEYS) {
      const v = rec?.today?.[k] ?? (k === "dataforseoUsd" ? rec?.limitUsd : undefined);
      if (typeof v === "number" && Number.isFinite(v) && v > 0) todayLimits[k] = v;
    }
    return forDay({ ahrefsUnits: num(rec?.ahrefsUnits), dataforseoUsd: num(rec?.dataforseoUsd), semrushUnits: num(rec?.semrushUnits), mangoolsRows: num(rec?.mangoolsRows), aiUsd: num(rec?.aiUsd), openaiUsd: num(rec?.openaiUsd), ...(Object.keys(todayLimits).length ? { today: todayLimits } : {}) }, day);
  }

  /** What a refused call says when the count cannot be trusted: nothing is spent until it can. */
  const cannotCount = (e) => {
    console.error(`[ranklens] spend guard: ${e?.message || e} — paid calls are refused until it can be read and written`);
    return { ok: false, reason: `the daily spend count cannot be read or saved (${e?.message || e}), so paid calls are paused rather than left uncounted` };
  };

  // The daily spend log (server/costStore.mjs): told the day's totals after every write, so each day is kept for good and not only until midnight.
  let dayLog = null;
  const logDay = (day, rec) => {
    try {
      dayLog?.(day, rec);
    } catch {
      /* the log never gets in the way of the spend check */
    }
  };

  async function write(rec) {
    await fs.mkdir(dir, { recursive: true });
    // The day the record was read for: a reserve straddling Pacific midnight used to write day D's totals into D+1's file (and the log), inflating the new day for good.
    const day = rec.day ?? today();
    const target = path.join(dir, `${day}.json`);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(rec), "utf8");
    await fs.rename(tmp, target);
    logDay(day, rec);
  }

  // Check and record are ONE step. As two separate awaits, ten jobs posted
  // together each read the same "0 used", each passed, and each was recorded
  // afterwards — ten times the ceiling, spent in one second.
  let chain = Promise.resolve();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  function verdictFor(rec, lim, ahrefsUnits, dataforseoUsd, semrushUnits = 0, aiUsd = 0, mangoolsRows = 0, openaiUsd = 0) {
    const raised = (k) => (rec.today?.[k] ? ", today's raised limit" : "");
    if (rec.aiUsd + aiUsd > lim.aiUsd) {
      return { ok: false, reason: `daily AI visibility ceiling reached ($${rec.aiUsd.toFixed(2)}/$${lim.aiUsd} used${raised("aiUsd")}; this request needs $${aiUsd.toFixed(2)})` };
    }
    if (rec.openaiUsd + openaiUsd > lim.openaiUsd) {
      return { ok: false, reason: `daily Slack bot (OpenAI) ceiling reached ($${rec.openaiUsd.toFixed(2)}/$${lim.openaiUsd} used${raised("openaiUsd")}; this request needs $${openaiUsd.toFixed(2)})` };
    }
    if (rec.semrushUnits + semrushUnits > lim.semrushUnits) {
      return { ok: false, reason: `daily Semrush ceiling reached (${rec.semrushUnits}/${lim.semrushUnits} units used${raised("semrushUnits")}; this request needs ${semrushUnits})` };
    }
    if (rec.mangoolsRows + mangoolsRows > lim.mangoolsRows) {
      return { ok: false, reason: `daily Mangools ceiling reached (${rec.mangoolsRows}/${lim.mangoolsRows} backlink rows used${raised("mangoolsRows")}; this request needs ${mangoolsRows})` };
    }
    if (rec.ahrefsUnits + ahrefsUnits > lim.ahrefsUnits) {
      return { ok: false, reason: `daily Ahrefs ceiling reached (${rec.ahrefsUnits}/${lim.ahrefsUnits} units used${raised("ahrefsUnits")}; this request needs ${ahrefsUnits})` };
    }
    if (rec.dataforseoUsd + dataforseoUsd > lim.dataforseoUsd) {
      return { ok: false, reason: `daily DataForSEO ceiling reached ($${rec.dataforseoUsd.toFixed(2)}/$${lim.dataforseoUsd} used${raised("dataforseoUsd")}; this request needs $${dataforseoUsd.toFixed(2)})` };
    }
    return { ok: true };
  }

  /** A limit the owner typed: a positive number no bigger than its LIMIT_MAX. */
  function checkedLimit(key, value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > LIMIT_MAX[key]) throw Object.assign(new Error(`${LIMIT_LABEL[key]} must be above 0 and at most ${LIMIT_MAX[key]}`), { status: 400 });
    return n;
  }
  /** Today's use against every limit, the old fields kept (maxUsd, maxUnits…: the ceilings in force now) for the screens that read them. */
  function this_status(rec, usual) {
    const lim = limitsFor(rec, usual);
    const limits = LIMIT_KEYS.map((k) => ({ key: k, label: LIMIT_LABEL[k], unit: LIMIT_UNIT[k], used: rec[k], max: lim[k], usual: usual[k] ?? ENV_LIMITS[k], serverDefault: ENV_LIMITS[k], today: rec.today?.[k] ?? null, hardMax: LIMIT_MAX[k] }));
    return {
      ahrefsUnits: rec.ahrefsUnits, dataforseoUsd: rec.dataforseoUsd, semrushUnits: rec.semrushUnits, mangoolsRows: rec.mangoolsRows, aiUsd: rec.aiUsd, openaiUsd: rec.openaiUsd,
      maxUnits: lim.ahrefsUnits, maxUsd: lim.dataforseoUsd, maxSemrush: lim.semrushUnits, maxMangools: lim.mangoolsRows, maxAi: lim.aiUsd, maxOpenai: lim.openaiUsd,
      ...(rec.today?.dataforseoUsd ? { defaultMaxUsd: usual.dataforseoUsd ?? ENV_LIMITS.dataforseoUsd, todayOnly: true } : {}),
      limits, day: today(), resets: SPEND_RESETS,
    };
  }

  return {
    /** @returns {Promise<{ok:true}|{ok:false,reason:string}>} */
    async check({ ahrefsUnits = 0, dataforseoUsd = 0, semrushUnits = 0, aiUsd = 0, mangoolsRows = 0, openaiUsd = 0 }) {
      return serial(async () => {
        try {
          const rec = await read();
          return verdictFor(rec, limitsFor(rec, await readUsual()), num(ahrefsUnits), num(dataforseoUsd), num(semrushUnits), num(aiUsd), num(mangoolsRows), num(openaiUsd));
        } catch (e) {
          return cannotCount(e);
        }
      });
    },
    async record({ ahrefsUnits = 0, dataforseoUsd = 0, semrushUnits = 0, aiUsd = 0, mangoolsRows = 0, openaiUsd = 0 }) {
      return serial(async () => {
        // Already spent, so there is nothing to refuse: but a count that could not be kept is said out loud.
        try {
          const rec = await read();
          rec.ahrefsUnits += num(ahrefsUnits);
          rec.dataforseoUsd += num(dataforseoUsd);
          rec.semrushUnits += num(semrushUnits);
          rec.mangoolsRows += num(mangoolsRows);
          rec.aiUsd += num(aiUsd);
          rec.openaiUsd += num(openaiUsd);
          await write(rec);
        } catch (e) {
          console.error(`[ranklens] spend guard: a spend could not be recorded (${e?.message || e})`);
        }
      });
    },
    /**
     * The owner raises one limit for THIS Pacific day only (null: back to the usual one). Kept in today's spend file, so tomorrow starts
     * on the usual ceiling with nothing to undo. At most LIMIT_MAX.
     */
    async setToday(key, value) {
      if (!LIMIT_KEYS.includes(key)) throw Object.assign(new Error(`unknown limit "${key}"`), { status: 400 });
      return serial(async () => {
        const rec = await read();
        const t = { ...(rec.today ?? {}) };
        if (value == null) delete t[key];
        else t[key] = checkedLimit(key, value);
        rec.today = t;
        delete rec.limitUsd; // the first form, now carried in `today`
        delete rec.limitSetAt;
        await write(rec);
        return this_status(rec, await readUsual());
      });
    },
    /** The owner changes a limit's usual ceiling, every day from now on (null: back to the server's setting). */
    async setUsual(key, value) {
      if (!LIMIT_KEYS.includes(key)) throw Object.assign(new Error(`unknown limit "${key}"`), { status: 400 });
      return serial(async () => {
        const usual = await readUsual();
        if (value == null) delete usual[key];
        else usual[key] = checkedLimit(key, value);
        await fs.mkdir(dir, { recursive: true });
        const tmp = `${usualFile()}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(usual), "utf8");
        await fs.rename(tmp, usualFile());
        return this_status(await read(), usual);
      });
    },
    /** The first form (DataForSEO today only), kept for the route that uses it. */
    async setTodayLimit(usd) {
      const st = await this.setToday("dataforseoUsd", usd == null ? null : usd);
      const d = st.limits.find((l) => l.key === "dataforseoUsd");
      return { day: st.day, maxUsd: d.max, defaultMaxUsd: d.usual, usedUsd: d.used };
    },
    /** Check and, when allowed, record — atomically. What the mount uses. */
    async reserve({ ahrefsUnits = 0, dataforseoUsd = 0, semrushUnits = 0, aiUsd = 0, mangoolsRows = 0, openaiUsd = 0 }) {
      return serial(async () => {
        try {
          const rec = await read();
          const verdict = verdictFor(rec, limitsFor(rec, await readUsual()), num(ahrefsUnits), num(dataforseoUsd), num(semrushUnits), num(aiUsd), num(mangoolsRows), num(openaiUsd));
          if (!verdict.ok) return verdict;
          rec.ahrefsUnits += num(ahrefsUnits);
          rec.dataforseoUsd += num(dataforseoUsd);
          rec.semrushUnits += num(semrushUnits);
          rec.mangoolsRows += num(mangoolsRows);
          rec.aiUsd += num(aiUsd);
          rec.openaiUsd += num(openaiUsd);
          // Not saved means not reserved: approving a call whose cost was never written down is how a full disk turned the
          // ceiling off.
          await write(rec);
          return verdict;
        } catch (e) {
          return cannotCount(e);
        }
      });
    },
    async status() {
      // The status page must still answer when the count is the thing that is broken: it says so.
      let rec;
      let error;
      try {
        rec = await read();
      } catch (e) {
        rec = { ahrefsUnits: 0, dataforseoUsd: 0, semrushUnits: 0, mangoolsRows: 0, aiUsd: 0, openaiUsd: 0 };
        error = String(e?.message || e);
      }
      return { ...this_status(rec, await readUsual()), ...(error ? { error } : {}) };
    },
    /** Send every day's totals to `fn(day, record)` from now on, starting with today's as they stand. Used by the cost log. */
    attachLog(fn) {
      dayLog = fn;
      return serial(async () => {
        try {
          logDay(today(), await read());
        } catch (e) {
          console.error(`[ranklens] spend guard: today's totals could not be sent to the cost log (${e?.message || e})`);
        }
      });
    },
    /** The folder the guard keeps one file per day in (the cost log reads the earlier days from it once). */
    dir,
  };
}

/** What a job request will cost, from the same numbers the companion bills on. */
export function estimateCost(body) {
  const kind = body?.kind;
  const n = Array.isArray(body?.items) ? body.items.length : 0;
  if (kind === "domain-traffic") return { ahrefsUnits: n * 10 }; // providers/ahrefs.mjs: 10 units per domain
  if (kind === "domain-dr-free") return { ahrefsUnits: 0 }; // the free endpoint
  // Only DataForSEO is DataForSEO spend. Serper index checks were being booked
  // against the DataForSEO ceiling, so a big Serper run could lock DataForSEO
  // out for the rest of the day without a cent spent there.
  if ((kind === "index-check" || kind === "serp-check") && body?.provider?.name === "dataforseo") {
    const live = body?.provider?.mode === "live";
    // A SERP check is billed per 10 results it reads: depth 100 is ten SERPs.
    const serps = kind === "serp-check" ? body.items.reduce((sum, it) => sum + serpDepth(it?.depth) / 10, 0) : n;
    return { dataforseoUsd: serps * ORGANIC_PER_10[live ? "live" : "standard"] };
  }
  return {};
}

export function createCompanionMount({ token, stateDir, sendJson, paid = null }) {
  const spend = createSpendGuard(stateDir);
  let handlePromise = null;

  // Imported lazily: the companion pulls in every provider module at load, and
  // a failure there must surface as a 503 on these routes rather than stopping
  // the whole app (including the vault) from booting.
  async function getHandle() {
    if (!handlePromise) handlePromise = import("../companion/server.mjs").then((m) => m.handle);
    return handlePromise;
  }

  /**
   * Start the companion import at boot instead of on the first request.
   *
   * Lazy loading still governs failure — this returns the same promise
   * getHandle() does, so a broken provider surfaces as a 503 on these routes
   * rather than stopping the app booting, which is why it was lazy. What it
   * should not also do is charge the FIRST user for the module load: the browser
   * probes /v1/health with a timeout, and on shared hosting a cold import of
   * every provider overruns it, so the verify bar reports "Companion did not
   * respond" and hides its controls on a companion that is merely still loading.
   *
   * Never throws. A rejection here must not take down the app that called it.
   */
  function warm() {
    try {
      getHandle().catch((err) => {
        console.warn("[ranklens] companion failed to preload:", err?.message ?? err);
      });
    } catch (err) {
      console.warn("[ranklens] companion preload could not start:", err?.message ?? err);
    }
  }

  /** @returns {Promise<boolean>} true when handled. */
  async function handle(req, res, pathname, search) {
    if (!pathname.startsWith(`${PREFIX}/`)) return false;

    // The path is made canonical ONCE, here, and everything below (the spend guard, the companion's own router) sees only that. The companion
    // re-parses req.url with WHATWG URL, where a leading "//" is a host and "/./", "/../" and "\\" are dot segments and slashes: a guard keyed on the raw
    // string ("//x/v1/jobs" does not start with "/v1/jobs") let a paid job through without reserving the daily ceiling (security audit 2026-10-27).
    const canon = canonicalSub(pathname, search);
    if (!canon) {
      sendJson(res, 404, { error: "Not found", code: "not-found" });
      return true;
    }
    const rewritten = canon.path + canon.search;

    // Spend ceiling, before the request reaches anything that costs money.
    if (req.method === "POST" && (canon.path === "/v1/jobs" || canon.path.startsWith("/v1/jobs/"))) {
      let raw;
      try {
        raw = await readJson(req);
      } catch (e) {
        // Answered here. Passing it on meant the companion read a body this
        // function had already consumed, waited for an 'end' that had already
        // fired, and held the socket open until the 5-minute request timeout.
        sendJson(res, e?.message === "body too large" ? 413 : 400, { error: String(e?.message || e), code: "bad-body" });
        return true;
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        sendJson(res, 400, { error: "body must be a JSON object", code: "bad-body" });
        return true;
      }
      const est = estimateCost(raw);
      // From Claude's MCP, a job that costs money needs the confirm token its quote gave (server/paidConfirm.mjs). Free jobs and a person in the app are not gated.
      if (paid) {
        const usd = num(est.dataforseoUsd);
        const held = paid.gate(req, {
          route: "POST /api/companion/v1/jobs",
          params: { kind: raw.kind, provider: raw.provider?.name ?? null, mode: raw.provider?.mode ?? null, items: crypto.createHash("sha256").update(canonical(raw.items ?? [])).digest("base64url") },
          priceUsd: usd > 0 ? usd : num(est.ahrefsUnits),
          unit: usd > 0 ? "usd" : "Ahrefs units",
          summary: `${raw.kind} for ${Array.isArray(raw.items) ? raw.items.length : 0} item(s)`,
        });
        if (held) {
          sendJson(res, held.status, held.body);
          return true;
        }
      }
      const verdict = await spend.reserve(est);
      if (!verdict.ok) {
        sendJson(res, 429, { error: verdict.reason, code: "spend-ceiling" });
        return true;
      }
      // The body was consumed to inspect it, so replay it for the companion.
      replayBody(req, JSON.stringify(raw));
    }

    req.url = rewritten;
    req.headers.authorization = `Bearer ${token}`;
    const h = await getHandle();
    await h(req, res);
    return true;
  }

  return { handle, warm, spend, PREFIX };
}

/**
 * The companion path of a request, canonical: the prefix cut off, then parsed the way the companion's router parses it (dot segments resolved, "\\"
 * read as "/"), runs of "/" collapsed. null when the result is not a path below the prefix.
 */
export function canonicalSub(pathname, search = "") {
  let u;
  try {
    // An absolute URL, so a leading "//" stays part of the path here instead of becoming a host.
    u = new URL(`http://localhost${pathname}${search || ""}`);
  } catch {
    return null;
  }
  const full = u.pathname.replace(/\/{2,}/g, "/");
  if (!full.startsWith(`${PREFIX}/`)) return null;
  return { path: full.slice(PREFIX.length), search: u.search };
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > 32 * 1024 * 1024) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

/**
 * Make an already-consumed request readable again.
 *
 * The spend check has to parse the body to know what the request will cost, but
 * the companion's own handler then reads `req` as a stream. Re-emitting the
 * bytes is what lets both happen without teaching the companion about spend.
 */
function replayBody(req, text) {
  const buf = Buffer.from(text, "utf8");
  req.headers["content-length"] = String(buf.length);
  let sent = false;
  const listeners = { data: [], end: [], error: [] };
  req.on = (ev, fn) => {
    if (listeners[ev]) listeners[ev].push(fn);
    if (ev === "end" && !sent) {
      sent = true;
      queueMicrotask(() => {
        for (const f of listeners.data) f(buf);
        for (const f of listeners.end) f();
      });
    }
    return req;
  };
  req[Symbol.asyncIterator] = async function* () {
    yield buf;
  };
}
