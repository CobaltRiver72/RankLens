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

import fs from "node:fs/promises";
import path from "node:path";

const PREFIX = "/api/companion";

/**
 * Daily spend ceilings, counted on disk so a restart cannot reset the budget.
 *
 * Not optional once provider keys are server-side: POST /v1/jobs accepts an
 * uncapped items[], and Ahrefs `domain-traffic` costs 10 units per domain — one
 * request with 25,000 domains is 250,000 units of the agency's own balance. The
 * existing MAX_DOMAINS_PER_CALL refusal in the companion is the model for this.
 */
export function createSpendGuard(stateDir) {
  const dir = path.join(stateDir, "spend");
  const maxUnits = Number(process.env.MAX_AHREFS_UNITS_PER_DAY || 50000);
  const maxUsd = Number(process.env.MAX_DATAFORSEO_USD_PER_DAY || 25);

  const today = () => new Date().toISOString().slice(0, 10);
  const file = () => path.join(dir, `${today()}.json`);

  async function read() {
    try {
      return JSON.parse(await fs.readFile(file(), "utf8"));
    } catch {
      return { ahrefsUnits: 0, dataforseoUsd: 0 };
    }
  }

  async function write(rec) {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${file()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(rec), "utf8");
    await fs.rename(tmp, file());
  }

  return {
    /** @returns {Promise<{ok:true}|{ok:false,reason:string}>} */
    async check({ ahrefsUnits = 0, dataforseoUsd = 0 }) {
      const rec = await read();
      if (rec.ahrefsUnits + ahrefsUnits > maxUnits) {
        return {
          ok: false,
          reason: `daily Ahrefs ceiling reached (${rec.ahrefsUnits}/${maxUnits} units used; this request needs ${ahrefsUnits})`,
        };
      }
      if (rec.dataforseoUsd + dataforseoUsd > maxUsd) {
        return {
          ok: false,
          reason: `daily DataForSEO ceiling reached ($${rec.dataforseoUsd.toFixed(2)}/$${maxUsd} used; this request needs $${dataforseoUsd.toFixed(2)})`,
        };
      }
      return { ok: true };
    },
    async record({ ahrefsUnits = 0, dataforseoUsd = 0 }) {
      const rec = await read();
      rec.ahrefsUnits += ahrefsUnits;
      rec.dataforseoUsd += dataforseoUsd;
      await write(rec).catch(() => {});
    },
    async status() {
      const rec = await read();
      return { ...rec, maxUnits, maxUsd, day: today() };
    },
  };
}

/** What a job request will cost, from the same numbers the companion bills on. */
export function estimateCost(body) {
  const kind = body?.kind;
  const n = Array.isArray(body?.items) ? body.items.length : 0;
  if (kind === "domain-traffic") return { ahrefsUnits: n * 10 }; // providers/ahrefs.mjs: 10 units per domain
  if (kind === "domain-dr-free") return { ahrefsUnits: 0 }; // the free endpoint
  if (kind === "index-check" || kind === "serp-check") {
    const live = body?.provider?.mode === "live";
    return { dataforseoUsd: n * (live ? 0.002 : 0.0006) };
  }
  return {};
}

export function createCompanionMount({ token, stateDir, sendJson }) {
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

    const rewritten = pathname.slice(PREFIX.length) + (search || "");

    // Spend ceiling, before the request reaches anything that costs money.
    if (req.method === "POST" && rewritten.startsWith("/v1/jobs")) {
      const raw = await readJson(req).catch(() => null);
      if (raw) {
        const cost = estimateCost(raw);
        const verdict = await spend.check(cost);
        if (!verdict.ok) {
          sendJson(res, 429, { error: verdict.reason, code: "spend-ceiling" });
          return true;
        }
        await spend.record(cost);
        // The body was consumed to inspect it, so replay it for the companion.
        replayBody(req, JSON.stringify(raw));
      }
    }

    req.url = rewritten;
    req.headers.authorization = `Bearer ${token}`;
    const h = await getHandle();
    await h(req, res);
    return true;
  }

  return { handle, warm, spend, PREFIX };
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
