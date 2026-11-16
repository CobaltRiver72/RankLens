// ---------------------------------------------------------------------------
// The app's side of the Slack bot (docs/SLACK-BOT.md). Signed-in routes only; Slack's own public endpoint is server/slackBot.mjs.
//
//   GET    /api/slack/status                  what is set up (never a key), the AI model, the request URL, the last event, counts of requests
//   PUT    /api/slack/settings                { model?, sendDraftPdfs? }   the AI model the bot answers with (empty: back to the default); whether a DRAFT
//                                             report's PDF may be sent to the team (default on; off: the bot logs a Request for Kalraj to approve it)
//   GET    /api/slack/trace?limit=&channel=&threadTs=&asker=&tool=&days=   READ-ONLY. What the bot did for the last answers (newest first, default 100,
//                                             at most 200; the last 90 days): who asked, the question (first 200 characters), each tool call (name, short
//                                             arguments, outcome, milliseconds, the proof it returned) and the answer (first 200 characters, how it ended).
//                                             Settings → Slack bot shows it; the MCP's slack_trace reads it. There is no way to change or delete a trace.
//   GET    /api/slack/team                    Settings → Team: Slack user id ↔ name ↔ role ↔ does (what they work on)
//   PUT    /api/slack/team                    { slackId, name, role: owner|team, does? }   add or update a person (does left out: kept as it was)
//                                             There is no DELETE: a person is updated, never removed.
//   GET    /api/requests?from=&for=&status=&client=&limit=&offset=     the Requests inbox (newest first) with counts by status
//   GET    /api/requests/one?id=              one request with its history
//   POST   /api/requests/update?id=           { status?: new|accepted|done|declined, note? }  Kalraj's action. Done or declined is posted back in the thread.
//
// A request is never deleted. The change is Kalraj's: made from the app, or by Claude on his say-so (the MCP's update_request).
// ---------------------------------------------------------------------------

import { SLACK_SWITCHES } from "./slackScheduler.mjs";
import { REQUEST_STATUSES } from "./slackStore.mjs";
import { monthContext } from "./slackTools.mjs";

export function createSlackApi({ store, bot, sendJson, log = console }) {
  async function body(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > 20_000) throw Object.assign(new Error("body too large"), { status: 413 });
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
    if (!p.startsWith("/api/slack/") && !p.startsWith("/api/requests")) return false;
    if (["/api/slack/events", "/api/slack/interactivity"].includes(p)) return false; // the public endpoint, handled before sign-in
    const q = (k) => url.searchParams.get(k) ?? undefined;
    try {
      if (!store) return sendJson(res, 503, { ok: false, code: "slack-unavailable", message: "The Slack store did not open on this server." }), true;
      if (p === "/api/slack/status" && req.method === "GET") return sendJson(res, 200, { ok: true, ...bot.status(), team: store.team(), requests: store.counts() }), true;
      if (p === "/api/slack/ai-usage" && req.method === "GET") return sendJson(res,200,{ok:true,...store.aiCostReport({month:q("month")??monthContext().thisMonth,limit:q("limit"),offset:q("offset")})}),true;
      if (p === "/api/slack/trace" && req.method === "GET") return sendJson(res, 200, { ok: true, ...store.traces({ limit: q("limit"), channel: q("channel"), threadTs: q("threadTs"), asker: q("asker"), tool: q("tool"), days: q("days") }) }), true;
      if (p === "/api/slack/models/test" && req.method === "POST") {
        const b = await body(req), model = String(b.model??"").trim();
        if(!/^[A-Za-z0-9._:-]{1,60}$/.test(model))return sendJson(res,400,{ok:false,message:"Choose a model first."}),true;
        const result = await bot.testModel(model);
        return sendJson(res,result.ok?200:400,{...result,message:result.message??result.error}),true;
      }
      if (p === "/api/slack/settings" && req.method === "PUT") {
        const b = await body(req);
        for (const key of SLACK_SWITCHES) if (key in b) {
          if (typeof b[key] !== 'boolean') throw Object.assign(new Error(`${key} must be true or false.`),{status:400});
        }
        if ('alertsChannel' in b && (typeof b.alertsChannel !== 'string' || !/^(#[a-z0-9_-]{1,80}|[CG][A-Z0-9]{5,})$/.test(b.alertsChannel))) throw Object.assign(new Error('Choose a channel like #ranklens-alerts, or its channel id.'),{status:400});
        for (const key of SLACK_SWITCHES) if (key in b) store.setSetting(key,b[key]?'1':'0');
        if ('alertsChannel' in b) store.setSetting('alertsChannel',b.alertsChannel);
        if ("sendDraftPdfs" in b) {
          if (typeof b.sendDraftPdfs !== "boolean") return sendJson(res, 400, { ok: false, code: "sendDraftPdfs", message: "sendDraftPdfs must be true or false." }), true;
          if(b.sendDraftPdfs)return sendJson(res,400,{ok:false,code:"approval-required",message:"Only approved report PDFs can be shared."}),true;
          store.setSetting("sendDraftPdfs", "0");
        }
        if ("model" in b) {
          const m = String(b.model ?? "").trim();
          if (m && !/^[A-Za-z0-9._:-]{1,60}$/.test(m)) return sendJson(res, 400, { ok: false, code: "model", message: "That is not a model name (for example gpt-4.1-mini)." }), true;
          store.setSetting("model", m || null);
        }
        return sendJson(res, 200, { ok: true, ...bot.status() }), true;
      }
      if (p === "/api/slack/team") {
        if (req.method === "GET") return sendJson(res, 200, { ok: true, team: store.team() }), true;
        if (req.method === "PUT") return sendJson(res, 200, { ok: true, team: store.setTeamMember(await body(req)) }), true;
      }
      if (p === "/api/requests" && req.method === "GET") {
        const status = q("status");
        const r = store.listRequests({ from: q("from"), forName: q("for"), status: status && status !== "all" ? status.split(",") : undefined, client: q("client"), limit: q("limit"), offset: q("offset") });
        return sendJson(res, 200, { ok: true, ...r, counts: store.counts(), statuses: REQUEST_STATUSES }), true;
      }
      if (p === "/api/requests/one" && req.method === "GET") {
        const r = store.getRequest(q("id"));
        if (!r) return sendJson(res, 404, { ok: false, code: "not-found", message: `No request #${q("id")}.` }), true;
        return sendJson(res, 200, { ok: true, request: r, history: store.history(r.id) }), true;
      }
      if (p === "/api/requests/update" && req.method === "POST") {
        const b = await body(req);
        const by = req.headers["x-ranklens-source"] === "claude-mcp" ? "Kalraj (through Claude)" : "Kalraj";
        const r = store.updateRequest(q("id"), { status: b.status, note: b.note, by });
        // Done or declined: said in the thread the request came from. A failure is kept for the minute-by-minute retry; the change itself stands.
        let notified = null;
        if (r.notify) notified = await bot.notify(r.request);
        if (notified === false) log.warn?.(`[slack] the notice for #${r.request.id} will be retried`);
        return sendJson(res, 200, { ok: true, request: store.getRequest(r.request.id), changed: r.changed, slackNotified: notified, counts: store.counts() }), true;
      }
      return sendJson(res, 405, { ok: false, code: "method" }), true;
    } catch (e) {
      return sendJson(res, e?.status ?? 500, { ok: false, code: "slack", message: String(e?.message || e) }), true;
    }
  };
}
