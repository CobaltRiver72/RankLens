// The app's reads for the timeline and for "what worked" (docs/DATA-PLAN.md §5.3–§5.6). Read-only, in-process, free.
//   GET /api/learn/events?client=[&from=&to=]                          every dated thing on the client, and its start day
//   GET /api/learn/series?client=&metric=&kind=site|page|keyword[&value=&from=&to=]   one metric's daily points
//   GET /api/learn/outcome?client=&kind=&value=&day=[&measures=rank,coverage,ai&event=]   did a change move the ranks, the map grid, AI?
//   GET /api/learn/keyword-outcome?client=&event=<note, change or event id>   "What changed after": one change keyword by keyword (28 days before vs 28/56/90 after)
//   GET /api/learn/keyword-outcome?client=&kind=&value=&day=[&keywords=a|b]   the same for a scope and a day (kind: site, page, keyword, keywords)
//   GET /api/learn/links?client=all|id[&page=]    the link dose table (0 / 1–2 / 3–5 / 6+ links a month, then 30/60/90 days of ranks), per page for one client
//   GET /api/learn/playbook?client=all|id          what works: each kind of change, how many measured, how many gained, the typical size
//   GET /api/learn/changelog?client=[&kind=&who=&from=&to=&q=&limit=&cursor=]   one client's change Log: everything done and seen, newest first (changeLog.mjs)
import { METRICS } from "./learnData.mjs";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** @returns {(req, res, url: URL) => Promise<boolean>} */
export function createLearnApi({ learn, sendJson, now = Date.now, extra = [], changeLog = null }) {
  return async function handle(req, res, url) {
    if (req.method !== "GET" && req.method !== "POST") return false;
    const q = (k) => url.searchParams.get(k);
    const client = q("client");
    const bad = (code, message) => (sendJson(res, 400, { ok: false, code, message }), true);
    if (req.method === "GET" && url.pathname === "/api/learn/events") {
      if (!client) return bad("client-required", "Needs a client.");
      const from = q("from") && DAY_RE.test(q("from")) ? q("from") : "0000-01-01";
      const to = q("to") && DAY_RE.test(q("to")) ? q("to") : "9999-12-31";
      const out = await learn.events(client, { from, to });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      return sendJson(res, 200, { ok: true, ...out }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/changelog") {
      if (!client) return bad("client-required", "Needs a client.");
      if (!changeLog) return sendJson(res, 503, { ok: false, code: "starting", message: "The change Log is starting. Try again in a minute." }), true;
      const KINDS = ["gbp", "site", "links", "checks", "imports", "settings", "spend", "notes"];
      const WHOS = ["you", "claude", "schedule", "linkmap", "seen"];
      const kind = q("kind") || undefined;
      const who = q("who") || undefined;
      if (kind && kind !== "all" && !KINDS.includes(kind)) return bad("bad-kind", `kind is one of ${KINDS.join(", ")}.`);
      if (who && who !== "all" && !WHOS.includes(who)) return bad("bad-who", `who is one of ${WHOS.join(", ")}.`);
      const from = q("from") || undefined;
      const to = q("to") || undefined;
      if ((from && !DAY_RE.test(from)) || (to && !DAY_RE.test(to))) return bad("bad-day", "from and to are yyyy-mm-dd.");
      const limit = Number(q("limit")) || 100;
      const out = await changeLog.read(client, { kind, who, from, to, q: (q("q") || "").slice(0, 200), limit, cursor: q("cursor") || null, results: q("results") !== "0" });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      return sendJson(res, 200, { ok: true, ...out }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/series") {
      if (!client) return bad("client-required", "Needs a client.");
      const metric = q("metric") || "";
      if (!METRICS[metric]) return bad("bad-metric", `metric must be one of ${Object.keys(METRICS).join(", ")}`);
      const kind = q("kind") || "site";
      if (!["site", "page", "keyword"].includes(kind) || (kind !== "site" && !q("value"))) return bad("bad-scope", "kind is site, page or keyword; a page or keyword needs a value.");
      const to = q("to") && DAY_RE.test(q("to")) ? q("to") : dayOf(now());
      const from = q("from") && DAY_RE.test(q("from")) ? q("from") : dayOf(Date.parse(`${to}T00:00:00Z`) - 365 * 86_400_000);
      const out = await learn.series(client, metric, kind === "site" ? { kind } : { kind, value: q("value") }, { from, to });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      return sendJson(res, 200, { ok: true, from, to, ...out }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/outcome") {
      if (!client) return bad("client-required", "Needs a client.");
      const day = q("day") || "";
      if (!DAY_RE.test(day)) return bad("bad-day", "day is yyyy-mm-dd.");
      const kind = q("kind") || "site";
      if (!["site", "page", "keyword"].includes(kind) || (kind !== "site" && !q("value"))) return bad("bad-scope", "kind is site, page or keyword; a page or keyword needs a value.");
      const measures = (q("measures") || "rank,coverage,ai").split(",").map((m) => m.trim()).filter(Boolean);
      const out = await learn.outcome(client, { scope: kind === "site" ? { kind } : { kind, value: q("value") }, day, measures, exceptEventId: q("event") || undefined });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      return sendJson(res, 200, { ok: true, ...out }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/keyword-outcome") {
      if (!client) return bad("client-required", "Needs a client.");
      const event = q("event") || undefined;
      let scope;
      let keywords;
      const day = q("day") || undefined;
      // An event id alone, or a day and a scope (alone, or beside an id that may not be a timeline event: it is then the fallback).
      if (!event || q("kind")) {
        if (!day || !DAY_RE.test(day)) return bad("bad-day", "Give an event id, or a day (yyyy-mm-dd) and a scope.");
        const kind = q("kind") || "site";
        const kws = (q("keywords") || "").split("|").map((x) => x.trim()).filter(Boolean).slice(0, 20);
        if (!["site", "page", "keyword", "keywords"].includes(kind) || (kind === "keyword" && !q("value")) || (kind === "page" && !q("value")) || (kind === "keywords" && !kws.length)) return bad("bad-scope", "kind is site, page, keyword or keywords; a page or keyword needs a value; keywords needs keywords=a|b.");
        scope = kind === "site" ? { kind } : kind === "keywords" ? { kind, values: kws } : { kind, value: q("value") };
        if (kind === "page" && kws.length) keywords = kws;
      }
      const out = await learn.outcomeByKeyword(client, { event, scope, keywords, day });
      if (!out) return sendJson(res, 404, { ok: false, code: "no-such-client" }), true;
      if (out.error) return sendJson(res, 404, { ok: false, code: out.error, message: out.message }), true;
      return sendJson(res, 200, { ok: true, ...out }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/links") {
      const which = client || "all";
      return sendJson(res, 200, { ok: true, ...(await learn.links({ client: which, page: q("page") })) }), true;
    }
    if (req.method === "GET" && url.pathname === "/api/learn/playbook") {
      return sendJson(res, 200, { ok: true, ...(await learn.playbook({ client: client || "all" })) }), true;
    }
    for (const h of extra) if (await h(req, res, url)) return true;
    return false;
  };
}
