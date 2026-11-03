// ---------------------------------------------------------------------------
// /api/research/* — competitor research: keyword gap, top pages, authority over time, broken backlinks. Signed-in only.
// docs/COMPETITOR-RESEARCH.md.
//
// GET  /api/research/status                         which APIs have keys, what the store holds, the monthly pass
// GET  /api/research/plan?client=&feature=&source=[&method=&rows=&competitors=a,b]
//                                                   what a read would be and cost. Spends nothing, writes nothing.
// POST /api/research/pull?client=&feature=&source=[&method=&rows=&competitors=][&confirm=1]
//                                                   without confirm=1 the same as plan. With it: SPENDS. A read that is still going after
//                                                   25 s answers 202 and continues; GET /api/research/job follows it. One at a time per client and feature.
// GET  /api/research/job?client=&feature=           the running or last read of that client and feature
// GET  /api/research/gap?client=[&source=]          the stored competitor keywords (with the client's own latest-check positions). Free.
// GET  /api/research/pages?client=[&source=]        the stored top pages, each with its keywords in the gap. Free.
// GET  /api/research/authority?client=              every stored month of the client and its competitors, the monthly switch and its cost. Free.
// POST /api/research/authority/switch?client=&on=1|0[&source=][&confirm=1]   the monthly switch (OFF until turned on). On needs confirm=1.
// GET  /api/research/broken?client=                 the stored broken backlinks, each with the live page to redirect it to. Free.
// ---------------------------------------------------------------------------

import { positionOf } from "../src/lib/rank/competitors.ts";
import { fromMcp, priceOfEstimate } from "./paidConfirm.mjs";

const WAIT_MS = 25_000;

export function createResearchApi({ research, store, scheduler = null, sendJson, latestChecks = null, paid = null, now = Date.now, waitMs = WAIT_MS }) {
  /** @type {Map<string, { startedAt: number, done: boolean, result?: object, error?: string }>} */
  const jobs = new Map();
  const list = (v) => (v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : undefined);
  // From Claude's MCP, a paid route's dry run carries a quote and the confirmed call needs the token it gave (server/paidConfirm.mjs). A person in the app is not gated.
  const quoted = (req, body, spec) => (paid && spec ? paid.withQuote(req, body, spec) : body);
  const held = (req, res, spec) => {
    const h = spec ? paid?.gate(req, spec) : null;
    return h ? (sendJson(res, h.status, h.body), true) : false;
  };

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/research/")) return false;
    const q = (k) => url.searchParams.get(k);
    const client = q("client");
    const needClient = () => {
      if (!client) {
        sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" });
        return false;
      }
      return true;
    };
    const opts = () => ({ client, feature: q("feature"), source: q("source"), method: q("method") || undefined, rows: Number(q("rows")) || undefined, competitors: list(q("competitors")), confirm: q("confirm") === "1" });
    try {
      if (req.method === "GET" && p === "/api/research/status") return sendJson(res, 200, { ok: true, sources: research.sources(), store: store.stats(), monthly: scheduler?.status() ?? { on: false, last: null } }), true;
      if (req.method === "GET" && p === "/api/research/plan") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, dryRun: true, wrote: false, ...(await research.plan(opts())) }), true;
      }
      if (req.method === "POST" && p === "/api/research/pull") {
        if (!needClient()) return true;
        const o = opts();
        // The price is the plan's estimate in the source's own unit (dollars, or Ahrefs units); nothing is quoted when there is nothing to read or no key.
        let gate = null;
        if (paid && fromMcp(req)) {
          const pl = await research.plan(o);
          const reads = pl.targets.filter((t) => t.action === "read").length;
          gate = { route: "POST /api/research/pull", params: { client, feature: o.feature, source: o.source, method: o.method ?? null, rows: o.rows ?? null, competitors: o.competitors ? [...o.competitors].sort() : null }, ...(reads && pl.keyOnServer ? priceOfEstimate(pl.estimate) : { priceUsd: 0 }), summary: `${o.feature} for ${reads} site(s) from ${o.source}` };
        }
        if (!o.confirm) return sendJson(res, 200, quoted(req, await research.pull(o), gate)), true;
        if (held(req, res, gate)) return true;
        const key = `${client}|${o.feature}`;
        if (jobs.get(key) && !jobs.get(key).done) return sendJson(res, 409, { ok: false, code: "already-running", message: "A read for this client is still running: wait for it (GET /api/research/job).", job: jobView(jobs.get(key)) }), true;
        const job = { startedAt: now(), done: false };
        jobs.set(key, job);
        const running = research.pull(o).then(
          (result) => Object.assign(job, { done: true, result }),
          (e) => Object.assign(job, { done: true, error: String(e?.message || e), status: e?.status }),
        );
        await Promise.race([running, new Promise((r) => setTimeout(r, waitMs).unref?.())]);
        if (!job.done) return sendJson(res, 202, { ok: true, started: true, job: jobView(job) }), true;
        if (job.error) return sendJson(res, job.status ?? 500, { ok: false, code: "research-error", message: job.error }), true;
        return sendJson(res, job.result.ok === false ? (job.result.code === "no-key" || job.result.code === "no-domain" ? 400 : 429) : 200, job.result), true;
      }
      if (req.method === "GET" && p === "/api/research/job") {
        if (!needClient()) return true;
        const job = jobs.get(`${client}|${q("feature")}`);
        return sendJson(res, 200, { ok: true, job: job ? jobView(job) : null }), true;
      }
      if (req.method === "GET" && p === "/api/research/gap") {
        if (!needClient()) return true;
        const v = await research.gapView(client, { source: q("source") });
        let ownChecks = [];
        if (latestChecks && v.domain) {
          ownChecks = (await latestChecks(client)).map((c) => ({ keyword: c.keyword, position: positionOf(c.items ?? [], v.domain), checkedAt: c.checkedAt ?? null, ...(c.device ? { device: c.device } : {}), ...(c.location ? { location: c.location } : {}) }));
        }
        return sendJson(res, 200, { ok: true, ...v, ownChecks }), true;
      }
      if (req.method === "GET" && p === "/api/research/pages") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, ...(await research.pagesView(client, { source: q("source") })) }), true;
      }
      if (req.method === "GET" && p === "/api/research/authority") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, ...(await research.authorityView(client)) }), true;
      }
      if (req.method === "POST" && p === "/api/research/authority/switch") {
        if (!needClient()) return true;
        const on = q("on") === "1";
        const confirm = q("confirm") === "1";
        // Switching ON lets the monthly pass spend every month: from the MCP it is priced at the month (the dry run's own `monthly` estimate) and needs the quote's token.
        let gate = null;
        if (on && paid && fromMcp(req)) {
          const dry = await research.setAuthoritySwitch({ client, on, source: q("source") || undefined, confirm: false });
          gate = { route: "POST /api/research/authority/switch", params: { client, source: dry.source }, ...(dry.keyOnServer ? priceOfEstimate(dry.monthly) : { priceUsd: 0 }), summary: `${dry.domains} site(s) a month from ${dry.source}` };
          if (!confirm) return sendJson(res, 200, quoted(req, dry, gate)), true;
          if (held(req, res, gate)) return true;
        }
        return sendJson(res, 200, await research.setAuthoritySwitch({ client, on, source: q("source") || undefined, confirm })), true;
      }
      if (req.method === "GET" && p === "/api/research/broken") {
        if (!needClient()) return true;
        return sendJson(res, 200, { ok: true, ...(await research.brokenView(client)) }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: e?.status ? "bad-request" : "research-error", message: String(e?.message || e) }), true;
    }
  };
}

const jobView = (j) => ({ startedAt: j.startedAt, done: j.done, ...(j.result ? { result: j.result } : {}), ...(j.error ? { error: j.error } : {}) });
