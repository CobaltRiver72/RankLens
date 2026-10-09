// The app's reads for the timeline and for "what worked" (docs/DATA-PLAN.md §5.3–§5.6). Read-only, in-process, free.
//   GET /api/learn/events?client=[&from=&to=]                          every dated thing on the client, and its start day
//   GET /api/learn/series?client=&metric=&kind=site|page|keyword[&value=&from=&to=]   one metric's daily points
// (Phase 4 adds /outcome, /links and /playbook below.)
import { METRICS } from "./learnData.mjs";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** @returns {(req, res, url: URL) => Promise<boolean>} */
export function createLearnApi({ learn, sendJson, now = Date.now, extra = [] }) {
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
    for (const h of extra) if (await h(req, res, url)) return true;
    return false;
  };
}
