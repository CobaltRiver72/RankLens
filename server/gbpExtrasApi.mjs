// ---------------------------------------------------------------------------
// /api/gbpx/* — the Business Profile extras behind Local (server/gbpExtras.mjs). Signed-in only.
//
// GET  /api/gbpx/spam?client=[&titles=0]          fake and spam listings with their evidence, positions and where to report. Free.
// POST /api/gbpx/spam/mark?client=&cid=&state=not_spam|cleared[&name=&note=]   the "Not spam" mark (kept, never deleted). Free.
// GET  /api/gbpx/race?client=[&cids=a,b]          the client against the top 3: reviews a month, rating trend, what customers name, replies. Free.
// GET  /api/gbpx/posts?client=                    posts a month and photos added. Free.
// GET  /api/gbpx/checklist?client=                what the top 3 have that the profile lacks, with the owner's ticks. Free.
// POST /api/gbpx/checklist/tick?client=&key=&ticked=1|0   tick or untick a line. Free.
// GET  /api/gbpx/othersites?client=               the reviews Google shows from other sites, by site. Free.
// GET  /api/gbpx/plan?client=&feature=reviews|posts|other-sites[&cids=]   what a read would be and cost. Spends nothing, writes nothing.
// POST /api/gbpx/pull?client=&feature=[&confirm=1][&cids=]   without confirm=1 the same as plan. With it: SPENDS. A read still going after 25 s
//                                                 answers 202 and continues; GET /api/gbpx/job follows it. One at a time per client and feature.
// GET  /api/gbpx/job?client=&feature=             the running or last read
// GET  /api/gbpx/switches?client=                 the two monthly switches, their cost a month, last reads
// POST /api/gbpx/switch?client=&feature=reviews|posts&on=1|0[&confirm=1]   a monthly switch (OFF until turned on). On needs confirm=1.
// POST /api/gbpx/draft?client=&cid=&review=&state=wanted|drafted   a reply draft (JSON body {"text": "..."} for drafted). Nothing is posted.
// ---------------------------------------------------------------------------

import { fromMcp } from "./paidConfirm.mjs";

const WAIT_MS = 25_000;
const MAX_BODY = 16 * 1024;

async function readBody(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("body is not JSON"), { status: 400 });
  }
}

export function createGbpExtrasApi({ extras, xstore, sendJson, readProject, paid = null, now = Date.now, waitMs = WAIT_MS }) {
  /** @type {Map<string, { startedAt: number, done: boolean, result?: object, error?: string, status?: number }>} */
  const jobs = new Map();
  const jobView = (j) => ({ startedAt: j.startedAt, done: j.done, ...(j.result ? { result: j.result } : {}), ...(j.error ? { error: j.error } : {}) });
  const list = (v) => (v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : null);
  // From Claude's MCP, a paid route's dry run carries a quote and the confirmed call needs the token it gave (server/paidConfirm.mjs). A person in the app is not gated.
  const quoted = (req, body, spec) => (paid && spec ? paid.withQuote(req, body, spec) : body);
  const held = (req, res, spec) => {
    const h = spec ? paid?.gate(req, spec) : null;
    return h ? (sendJson(res, h.status, h.body), true) : false;
  };
  /** The price spec of a paid read or switch, worked out only for a call from the MCP (the app never needs it). */
  const specFor = async (req, project, feature, route, params, field) => {
    if (!paid || !fromMcp(req)) return null;
    const pl = await extras.plan(project, feature, { cids: params.cids ?? null });
    return { route, params: { ...params, client: project.id, feature }, priceUsd: pl.blocked || !pl.keyOnServer ? 0 : pl[field], summary: `${feature} for ${pl.businesses ?? 0} business(es)${field === "monthlyUsd" ? ", every month" : ""}` };
  };

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/gbpx/")) return false;
    const q = (k) => url.searchParams.get(k);
    const client = q("client");
    try {
      if (req.method === "GET" && p === "/api/gbpx/status") return sendJson(res, 200, { ok: true, store: xstore.stats() }), true;
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" }), true;
      const project = await readProject(client);
      if (!project) return sendJson(res, 404, { ok: false, code: "no-such-client", message: "That client isn't in the vault (yet)." }), true;

      if (req.method === "GET" && p === "/api/gbpx/spam") return sendJson(res, 200, { ok: true, ...(await extras.spamView(project, { titles: q("titles") !== "0" })) }), true;
      if (req.method === "POST" && p === "/api/gbpx/spam/mark") {
        const cid = q("cid");
        const state = q("state");
        if (!cid) return sendJson(res, 400, { ok: false, code: "cid-required", message: "?cid=<the listing's Google cid> is required" }), true;
        const m = xstore.setMark({ client, cid, state, name: q("name"), note: q("note"), by: "person", at: now() });
        return sendJson(res, 200, { ok: true, wrote: true, cid, state, mark: m }), true;
      }
      if (req.method === "GET" && p === "/api/gbpx/race") return sendJson(res, 200, { ok: true, ...(await extras.raceView(project, { cids: list(q("cids")) })) }), true;
      if (req.method === "GET" && p === "/api/gbpx/posts") return sendJson(res, 200, { ok: true, ...(await extras.postsView(project)) }), true;
      if (req.method === "GET" && p === "/api/gbpx/checklist") return sendJson(res, 200, { ok: true, ...(await extras.checklistView(project)) }), true;
      if (req.method === "POST" && p === "/api/gbpx/checklist/tick") {
        const key = q("key");
        if (!key) return sendJson(res, 400, { ok: false, code: "key-required", message: "?key=<the checklist line's key> is required" }), true;
        return sendJson(res, 200, { ok: true, wrote: true, tick: xstore.setTick({ client, key, ticked: q("ticked") !== "0", by: "person", at: now() }) }), true;
      }
      if (req.method === "GET" && p === "/api/gbpx/othersites") return sendJson(res, 200, { ok: true, ...(await extras.otherSitesView(project)) }), true;
      if (req.method === "GET" && p === "/api/gbpx/plan") return sendJson(res, 200, { ok: true, dryRun: true, wrote: false, ...(await extras.plan(project, q("feature"), { cids: list(q("cids")) })) }), true;
      if (req.method === "POST" && p === "/api/gbpx/pull") {
        const feature = q("feature");
        const o = { confirm: q("confirm") === "1", cids: list(q("cids")), trigger: "person" };
        // The price is the plan's: nothing is quoted for a read that cannot run (no key, nothing to compare with).
        const gate = await specFor(req, project, feature, "POST /api/gbpx/pull", { cids: o.cids ? [...o.cids].sort() : null }, "usd");
        if (!o.confirm) return sendJson(res, 200, quoted(req, await extras.pull(project, feature, o), gate)), true;
        if (held(req, res, gate)) return true;
        const key = `${client}|${feature}`;
        if (jobs.get(key) && !jobs.get(key).done) return sendJson(res, 409, { ok: false, code: "already-running", message: "A read for this client is still running: wait for it (GET /api/gbpx/job).", job: jobView(jobs.get(key)) }), true;
        const job = { startedAt: now(), done: false };
        jobs.set(key, job);
        const running = extras.pull(project, feature, o).then(
          (result) => Object.assign(job, { done: true, result }),
          (e) => Object.assign(job, { done: true, error: String(e?.message || e), status: e?.status }),
        );
        await Promise.race([running, new Promise((r) => setTimeout(r, waitMs).unref?.())]);
        if (!job.done) return sendJson(res, 202, { ok: true, started: true, job: jobView(job) }), true;
        if (job.error) return sendJson(res, job.status ?? 500, { ok: false, code: "gbpx-error", message: job.error }), true;
        const code = job.result.code;
        return sendJson(res, job.result.ok === false ? (code === "no-key" || code === "blocked" ? 400 : code === "busy" ? 409 : 429) : 200, job.result), true;
      }
      if (req.method === "GET" && p === "/api/gbpx/job") {
        const job = jobs.get(`${client}|${q("feature")}`);
        return sendJson(res, 200, { ok: true, job: job ? jobView(job) : null }), true;
      }
      if (req.method === "GET" && p === "/api/gbpx/switches") return sendJson(res, 200, { ok: true, ...(await extras.switches(project)) }), true;
      if (req.method === "POST" && p === "/api/gbpx/switch") {
        const on = q("on") === "1";
        const confirm = q("confirm") === "1";
        // Switching ON lets the monthly pass spend every month: from the MCP it is priced at the month and needs the quote's token. Off is free.
        const gate = on ? await specFor(req, project, q("feature"), "POST /api/gbpx/switch", {}, "monthlyUsd") : null;
        if (confirm && held(req, res, gate)) return true;
        const r = await extras.setSwitch(project, q("feature"), { on, confirm });
        return sendJson(res, r.ok === false ? (r.code === "no-key" || r.code === "blocked" ? 400 : 429) : 200, confirm ? r : quoted(req, r, gate)), true;
      }
      if (req.method === "POST" && p === "/api/gbpx/draft") {
        const cid = q("cid");
        const review = q("review");
        if (!cid || !review) return sendJson(res, 400, { ok: false, code: "bad-request", message: "?cid= and ?review= are required" }), true;
        const state = q("state") === "drafted" ? "drafted" : "wanted";
        const body = state === "drafted" ? await readBody(req) : {};
        const d = xstore.setDraft({ client, cid, reviewId: review, state, text: body.text ?? null, by: body.by === "claude" ? "claude" : "person", at: now() });
        return sendJson(res, 200, { ok: true, wrote: true, draft: d, posted: false }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: e?.status ? "bad-request" : "gbpx-error", message: String(e?.message || e) }), true;
    }
  };
}
