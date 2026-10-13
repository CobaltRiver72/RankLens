// ---------------------------------------------------------------------------
// The LinkMap queue's routes (docs/LINKMAP-API-CONTRACT.md §4, §5, §7).
//
// For LinkMap (bearer token, /api/v1/jobs/*):
//   POST /api/v1/jobs/claim            scope jobs      { kinds?, clients?, max ≤ 10 } → { jobs: [{ id, client, kind, subject, attempts, leaseUntil, lease }] }
//   POST /api/v1/jobs/:id/heartbeat    scope jobs      { lease? } → { leaseUntil }
//   POST /api/v1/jobs/:id/complete     jobs + results  { result, costUsd, linkmapVersion, subjectKey?, lease? } → { ok, resultId }
//   POST /api/v1/jobs/:id/fail         scope jobs      { error, retryable, lease? } → { ok, status }
// For the app (signed in, /api/linkmap/*):
//   GET  /api/linkmap/queue?client=[&status=]          counts and the newest jobs
//   GET  /api/linkmap/results?client=&kind=            the newest result of every subject, and what is queued or running
//   GET  /api/linkmap/result?client=&kind=&subject=    one subject's newest result, a pending job, a newer failure
//   POST /api/linkmap/jobs?client=                     { kind, subject } a job for one record, now (only while the client's switch is on)
//   POST /api/linkmap/jobs/:id/cancel?client=   /retry?client=
//   POST /api/linkmap/scan[?client=]                   read the records and queue what changed (the timer does this every 5 minutes)
//   GET  /api/linkmap/site-plan?client=                the site plan's cards (one per page), RankLens's red check, the redirect list (§10)
//   POST /api/linkmap/site-plan/verify?client=         trace every approved 301 now (free) and keep what each says
// For LinkMap (read scope):
//   GET  /api/v1/clients/:id/site-plan                 the newest plan(s) with each page's state back (§10.4)
//   POST /api/v1/clients/:id/findings                  scope results: a crawl's findings, one group per rule, into the Issues register (§12)
//   GET  /api/v1/clients/:id/findings                  scope read: {ok, schemaVersion, items: [{rule, status, fixedOn, wontFix}], nextCursor} (§12.3)
//   GET  /api/v1/clients/:id/decisions                 scope read: every decision on LinkMap's suggestions and page changes, and where it stands (§13.5)
//   GET  /api/v1/jobs[?status=&kind=&client=]          scope read: the queue across all clients, a summary of each subject, paged (§15.5)
//   GET  /api/v1/schedules                             scope read: RankLens's own scheduled work, per client and kind (§15.5)
//
// Nothing is queued for a client whose "Send to LinkMap" switch is off, and a job already queued for a client that is switched
// off is not handed to a worker. The switch is `project.linkmapSync = { on, since }` (a vault field the browser sets).
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { KINDS, subjectKeyOf } from "./lmQueue.mjs";
import { currentHashes, gbpDecideJobs, manualGbpJob, manualJob, plannedJobs } from "./lmEnqueue.mjs";
import { readJsonBody } from "./v1Api.mjs";
import { guardJob, guardPayload, guardResult } from "./lmGuard.mjs";
import { PlanError, checkSitePlanPayload } from "../src/lib/siteplan/plan.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { decisionsFromResults, stateOf } from "../src/lib/linkmap/decisions.ts";
import { pageOf } from "./v1Paging.mjs";

const MAX_NEW_PER_SCAN = 50;
const bad = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * @param {{
 *   queue: ReturnType<typeof import("./lmQueue.mjs").createLmQueue>,
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null> },
 *   sendJson: (res: any, code: number, body: object) => void,
 *   now?: () => number,
 * }} o
 */
export function createLmApi({ queue, vault, sendJson, sitePlan = null, observations = null, findings = null, gbpGaps = null, schedules = null, now = Date.now }) {
  const SCAN_TABLES = ["project", "linkPlanItem", "placementKit", "placementVersion", "trackedKeyword", "servicePage"];
  const live = (p) => p && !p.trashedAt && !p.deletedAt;
  const switchedOn = (p) => live(p) && !!p.linkmapSync?.on;

  async function projects() {
    const snap = await vault.read(["project"]);
    return snap?.tables.project?.filter(live) ?? [];
  }
  async function projectOf(id) {
    const p = (await projects()).find((x) => x.id === id || x.apiClientId === id);
    if (!p) throw bad(404, "not-found", "No such client.");
    return p;
  }

  /** Read the records and queue the jobs each switched-on client's changes call for. */
  async function scan({ clientId = null } = {}) {
    const snap = await vault.read(SCAN_TABLES);
    if (!snap) return { queued: 0, clients: 0 };
    let queued = 0;
    let deduped = 0;
    let clients = 0;
    for (const p of (snap.tables.project || []).filter((x) => switchedOn(x) && (!clientId || x.id === clientId))) {
      clients++;
      let newJobs = 0;
      for (const j of plannedJobs({ project: p, tables: snap.tables, since: p.linkmapSync.since ?? 0 })) {
        if (newJobs >= MAX_NEW_PER_SCAN) break;
        const r = queue.enqueue({ client: p.id, ...j });
        if (r.created) {
          queued++;
          newJobs++;
        } else deduped++;
      }
      // The business-profile gap of each main keyword, when it changed (§14.3). `gbpGaps` reads the market store; nothing here spends.
      if (gbpGaps) {
        try {
          for (const j of gbpDecideJobs({ project: p, gaps: await gbpGaps(p, snap.tables) })) {
            if (newJobs >= MAX_NEW_PER_SCAN) break;
            const r = queue.enqueue({ client: p.id, ...j });
            if (r.created) {
              queued++;
              newJobs++;
            } else deduped++;
          }
        } catch (e) {
          console.warn(`[ranklens] linkmap scan (gbp gap): ${e?.message || e}`);
        }
      }
    }
    return { queued, deduped, clients };
  }

  // --- for LinkMap ---------------------------------------------------------------------------------------
  // A job belongs to the TOKEN (its id), not its name: two tokens with one name cannot act on each other's jobs.
  const auth = (token, body) => ({ worker: token.id, lease: typeof body?.lease === "string" ? body.lease : undefined });
  const v1Routes = [
    {
      method: "POST",
      path: /^\/api\/v1\/jobs\/claim$/,
      scope: "jobs",
      handler: async ({ req, res, token }) => {
        const b = await readJsonBody(req);
        const kinds = Array.isArray(b.kinds) ? b.kinds.filter((k) => KINDS.includes(k)) : undefined;
        if (Array.isArray(b.kinds) && b.kinds.length && !kinds.length) throw bad(400, "bad-request", `kinds must be among ${KINDS.join(", ")}`);
        // Only clients whose switch is on: a job queued before the user switched a client off is not handed out.
        const on = (await projects()).filter(switchedOn).map((p) => p.id);
        const clients = Array.isArray(b.clients) && b.clients.length ? b.clients.map(String).filter((c) => on.includes(c)) : on;
        if (!clients.length) return sendJson(res, 200, { ok: true, jobs: [] });
        const jobs = queue.claim({ kinds, clients, max: b.max, worker: token.id, workerName: token.name });
        sendJson(res, 200, { ok: true, jobs });
      },
    },
    {
      method: "POST",
      path: /^\/api\/v1\/jobs\/([^/]+)\/heartbeat$/,
      scope: "jobs",
      handler: async ({ req, res, token, params }) => sendJson(res, 200, { ok: true, ...queue.heartbeat(params[0], auth(token, await readJsonBody(req))) }),
    },
    {
      method: "POST",
      path: /^\/api\/v1\/jobs\/([^/]+)\/complete$/,
      scope: "jobs",
      handler: async ({ req, res, token, params }) => {
        if (!token.scopes.includes("results")) return sendJson(res, 403, { ok: false, code: "missing-scope", scope: "results" });
        const b = await readJsonBody(req);
        // A site plan is checked against the client's own site before it is stored (§10.3): 422 with the reason, the job stays leased.
        const held = queue.job(params[0]);
        if (held?.kind === "site_plan" && held.status === "claimed") {
          try {
            checkSitePlanPayload(b.result, { domain: projectDomain(await projectOf(held.client)) });
          } catch (e) {
            if (e instanceof PlanError) return sendJson(res, 422, { ok: false, code: "invalid-plan", message: e.message });
            throw e;
          }
        }
        const out = queue.complete(params[0], auth(token, b), { result: b.result, costUsd: b.costUsd, linkmapVersion: b.linkmapVersion, contentHash: b.contentHash });
        sendJson(res, 200, { ok: true, ...out });
      },
    },
    {
      method: "POST",
      path: /^\/api\/v1\/jobs\/([^/]+)\/fail$/,
      scope: "jobs",
      handler: async ({ req, res, token, params }) => {
        const b = await readJsonBody(req);
        if (typeof b.error !== "string" || !b.error) throw bad(400, "bad-request", "error (plain text) is required");
        sendJson(res, 200, { ok: true, ...queue.fail(params[0], auth(token, b), { error: b.error, retryable: !!b.retryable }) });
      },
    },
  ];

  // The queue across all clients and RankLens's own schedules, for LinkMap's Jobs page (contract §15.5). Read only; the payloads stay out.
  const STATUSES = { queued: "queued", claimed: "claimed", running: "claimed", done: "done", failed: "failed", cancelled: "cancelled" };
  /** What a subject is, in a few plain fields: ids, addresses and counts, never the payload a job carries (a gap, a page set). */
  const subjectSummary = (subject) => {
    const out = {};
    for (const [k, v] of Object.entries(subject ?? {})) {
      if (typeof v === "string") out[k] = v.length > 200 ? `${v.slice(0, 200)}…` : v;
      else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
      else if (Array.isArray(v)) out[`${k}Count`] = v.length;
    }
    return out;
  };
  const isoOrNull = (ms) => (Number.isFinite(ms) && ms ? new Date(ms).toISOString() : null);
  v1Routes.push({
    method: "GET",
    path: /^\/api\/v1\/jobs$/,
    scope: "read",
    handler: async ({ res, url }) => {
      const st = url.searchParams.get("status");
      const kind = url.searchParams.get("kind");
      const client = url.searchParams.get("client");
      if (st && !STATUSES[st]) throw bad(400, "bad-request", `status must be among ${Object.keys(STATUSES).join(", ")}`);
      if (kind && !KINDS.includes(kind)) throw bad(400, "bad-request", `kind must be among ${KINDS.join(", ")}`);
      const { jobs, counts } = queue.listAll({ status: st ? STATUSES[st] : null, kind: kind || null, client: client || null });
      const pg = pageOf(jobs, url);
      const items = pg.items.map((j) => ({
        id: j.id,
        kind: j.kind,
        client: j.client,
        subject: guardPayload(subjectSummary(j.subject)).payload,
        priority: j.priority,
        status: j.status,
        createdAt: isoOrNull(j.createdAt),
        claimedAt: isoOrNull(j.claimedAt),
        finishedAt: isoOrNull(j.finishedAt),
        attempts: j.attempts,
        leaseUntil: j.status === "claimed" ? isoOrNull(j.leaseUntil) : null,
        lastError: guardJob(j).error ?? null,
      }));
      sendJson(res, 200, { ok: true, schemaVersion: 1, asOf: new Date(now()).toISOString(), counts, total: pg.total, items, nextCursor: pg.nextCursor });
    },
  });
  v1Routes.push({
    method: "GET",
    path: /^\/api\/v1\/schedules$/,
    scope: "read",
    handler: async ({ res, url }) => {
      if (!schedules) throw bad(503, "schedules-off", "The schedules read isn't set up on this server.");
      const client = url.searchParams.get("client");
      const what = url.searchParams.get("what");
      let rows = await schedules.rows();
      if (client) rows = rows.filter((r) => r.client === client);
      if (what) rows = rows.filter((r) => r.what === what);
      const pg = pageOf(rows, url);
      sendJson(res, 200, { ok: true, schemaVersion: 1, asOf: new Date(now()).toISOString(), total: pg.total, items: pg.items, nextCursor: pg.nextCursor });
    },
  });

  // The watch list and the crawl's observations (contract §11).
  v1Routes.push(
    {
      method: "GET",
      path: /^\/api\/v1\/clients\/([^/]+)\/watch$/,
      scope: "read",
      handler: async ({ res, params }) => {
        if (!observations) throw bad(503, "watch-off", "The watch list isn't set up on this server.");
        const pr = await projectOf(params[0]);
        const items = switchedOn(pr) ? await observations.watch(pr) : [];
        sendJson(res, 200, { ok: true, schemaVersion: 1, client: { id: pr.id, name: pr.name, domain: projectDomain(pr) ?? null }, asOf: new Date(now()).toISOString(), sendToLinkmap: switchedOn(pr), items: items.map((i) => ({ ...i, approvedAt: new Date(i.approvedAt).toISOString() })) });
      },
    },
    {
      method: "POST",
      path: /^\/api\/v1\/clients\/([^/]+)\/observations$/,
      scope: "results",
      handler: async ({ req, res, params }) => {
        if (!observations) throw bad(503, "watch-off", "Observations aren't set up on this server.");
        const pr = await projectOf(params[0]);
        if (!switchedOn(pr)) throw bad(409, "switch-off", "Send to LinkMap is off for this client: observations aren't taken.");
        const b = await readJsonBody(req, 1_000_000);
        sendJson(res, 200, { ok: true, schemaVersion: 1, ...(await observations.post(pr, b)) });
      },
    },
  );

  // The crawl's findings into the Issues register (contract §12; src/lib/issues/findings.ts, server/findings.mjs).
  v1Routes.push(
    {
      method: "GET",
      path: /^\/api\/v1\/clients\/([^/]+)\/findings$/,
      scope: "read",
      handler: async ({ res, params }) => {
        if (!findings) throw bad(503, "findings-off", "Findings aren't set up on this server.");
        const pr = await projectOf(params[0]);
        sendJson(res, 200, { ok: true, schemaVersion: 1, client: { id: pr.id, name: pr.name, domain: projectDomain(pr) ?? null }, sendToLinkmap: switchedOn(pr), items: await findings.read(pr), nextCursor: null });
      },
    },
    {
      method: "POST",
      path: /^\/api\/v1\/clients\/([^/]+)\/findings$/,
      scope: "results",
      handler: async ({ req, res, params }) => {
        if (!findings) throw bad(503, "findings-off", "Findings aren't set up on this server.");
        const pr = await projectOf(params[0]);
        if (!switchedOn(pr)) throw bad(409, "switch-off", "Send to LinkMap is off for this client: findings aren't taken.");
        const b = await readJsonBody(req, 8_000_000);
        sendJson(res, 200, { schemaVersion: 1, ...(await findings.post(pr, b)) });
      },
    },
  );

  // Every decision RankLens holds on LinkMap's suggestions and page changes, and where each stands (contract §13.5): the same rules as the
  // app's cards and the MCP (src/lib/linkmap/decisions.ts), read from the newest result of each record. LinkMap shows each card's state from it.
  v1Routes.push({
    method: "GET",
    path: /^\/api\/v1\/clients\/([^/]+)\/decisions$/,
    scope: "read",
    handler: async ({ res, url, params }) => {
      const pr = await projectOf(params[0]);
      const tables = (await vault.read([...SCAN_TABLES, "workItem", "lmDecision"]))?.tables ?? {};
      const hashes = currentHashes({ project: pr, tables });
      const results = ["score_placement", "score_page", "gbp_decide"].flatMap((k) => queue.latestResults(pr.id, k, hashes)).map(guardResult);
      const mine = (rows) => (rows || []).filter((r) => r && r.projectId === pr.id);
      const rows = mine(tables.lmDecision);
      const work = mine(tables.workItem);
      const items = new Map(mine(tables.linkPlanItem).map((i) => [i.id, i]));
      const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
      const list = decisionsFromResults(pr.id, results, { domain: projectDomain(pr) ?? undefined }).map((d) => {
        const st = stateOf(d, rows, work);
        const w = st.workItemId ? work.find((x) => x.id === st.workItemId) : null;
        // open: nothing decided yet; stale: nothing decided and the record changed since it was scored (score it again first).
        const state = st.state === "pending" ? (d.stale ? "stale" : "open") : st.state;
        return {
          key: d.key,
          kind: d.kind,
          type: d.changeType ?? null,
          subject: d.subject ?? null,
          page: d.kind === "page-change" ? (d.pageUrl ?? null) : d.kind === "gbp" ? null : (items.get(d.itemId)?.targetPage ?? null),
          ...(d.ownerOnly ? { ownerOnly: true } : {}),
          keyword: d.keyword ?? null,
          ...(d.kind === "suggestion" ? { itemId: d.itemId, stage: d.stage ?? null } : {}),
          what: d.what,
          state,
          decidedAt: iso(st.at ?? w?.createdAt),
          workItemId: st.workItemId ?? null,
          workItemStatus: w?.status ?? null,
          ...(st.coveredBy ? { coveredBy: st.coveredBy } : {}),
          // page-role: the page the owner chose, as the work item names it.
          ...(d.changeType === "page-role" ? { options: d.options ?? [], choice: w?.subjectValue ?? null } : {}),
          ...(d.redirect ? { redirect: d.redirect } : {}),
          hasDraft: !!d.draft,
          scoredAt: iso(d.scoredAt),
        };
      });
      const pg = pageOf(list, url);
      sendJson(res, 200, { ok: true, schemaVersion: 1, client: { id: pr.id, name: pr.name, domain: projectDomain(pr) ?? null }, asOf: new Date(now()).toISOString(), sendToLinkmap: switchedOn(pr), items: pg.items, nextCursor: pg.nextCursor });
    },
  });

  // The newest plan(s) with each page's state, for LinkMap to show (it never asks for approval itself).
  v1Routes.push({
    method: "GET",
    path: /^\/api\/v1\/clients\/([^/]+)\/site-plan$/,
    scope: "read",
    handler: async ({ res, params }) => {
      if (!sitePlan) throw bad(503, "site-plan-off", "The site plan isn't set up on this server.");
      const pr = await projectOf(params[0]);
      const v = await sitePlan.view(pr);
      const newest = [...v.plans].sort((a, b) => b.scoredAt - a.scoredAt)[0] ?? null;
      sendJson(res, 200, {
        ok: true,
        schemaVersion: 1,
        client: { id: pr.id, name: pr.name, domain: projectDomain(pr) ?? null },
        asOf: new Date(now()).toISOString(),
        plan: newest && { scoredAt: new Date(newest.scoredAt).toISOString(), estimate: newest.estimate },
        plans: v.plans.map((x) => ({ scoredAt: new Date(x.scoredAt).toISOString(), pages: x.pages, estimate: x.estimate })),
        pages: v.cards.map((c) => ({ url: c.url, urlKey: c.urlKey, action: c.action, ...(c.target ? { target: c.target } : {}), state: c.state, ...(c.workItemId ? { workItemId: c.workItemId } : {}), ...(c.verification ? { verification: { verdict: c.verification.verdict, checkedAt: new Date(c.verification.checkedAt).toISOString() } } : {}) })),
      });
    },
  });

  // --- for the app ----------------------------------------------------------------------------------------
  async function handleApp(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/linkmap/")) return false;
    try {
      const client = url.searchParams.get("client");
      const need = async () => {
        if (!client) throw bad(400, "client-required", "?client=<project id> is required");
        return projectOf(client);
      };
      if (req.method === "GET" && p === "/api/linkmap/queue") {
        const pr = await need();
        return sendJson(res, 200, { ok: true, on: switchedOn(pr), since: pr.linkmapSync?.since ?? null, ...(({ jobs, counts }) => ({ counts, jobs: jobs.map(guardJob) }))(queue.list({ client: pr.id, status: url.searchParams.get("status") })) }), true;
      }
      if (req.method === "GET" && p === "/api/linkmap/results") {
        const pr = await need();
        const kind = url.searchParams.get("kind");
        if (!KINDS.includes(kind)) throw bad(400, "bad-request", `kind must be among ${KINDS.join(", ")}`);
        const hashes = currentHashes({ project: pr, tables: (await vault.read(SCAN_TABLES)).tables });
        return sendJson(res, 200, { ok: true, on: switchedOn(pr), results: queue.latestResults(pr.id, kind, hashes).map(guardResult), pending: queue.pendingSubjects(pr.id) }), true;
      }
      if (req.method === "GET" && p === "/api/linkmap/result") {
        const pr = await need();
        const kind = url.searchParams.get("kind");
        if (!KINDS.includes(kind)) throw bad(400, "bad-request", `kind must be among ${KINDS.join(", ")}`);
        const subject = url.searchParams.get("subject");
        if (!subject) throw bad(400, "bad-request", "subject is required (e.g. a Link Plan item id, with &stage=, or a page address)");
        const stage = url.searchParams.get("stage");
        const subj = kind === "score_page" ? { pageUrl: subject, keyword: url.searchParams.get("keyword") ?? undefined } : kind === "gbp_decide" ? { keyword: subject } : { itemId: subject, stage: stage ?? "draft" };
        const skey = subjectKeyOf(kind, pr.id, subj);
        const want = currentHashes({ project: pr, tables: (await vault.read(SCAN_TABLES)).tables }).get(skey) ?? null;
        const one = queue.latestResult(pr.id, kind, skey, want);
        return sendJson(res, 200, { ok: true, on: switchedOn(pr), result: guardResult(one.result), pending: guardJob(one.pending), failed: guardJob(one.failed) }), true;
      }
      if (req.method === "POST" && p === "/api/linkmap/jobs") {
        const pr = await need();
        if (!switchedOn(pr)) throw bad(409, "switch-off", "Send to LinkMap is off for this client. Turn it on first; nothing is queued while it's off.");
        const b = await readJsonBody(req, 200_000);
        const snap = await vault.read(SCAN_TABLES);
        if (b.kind === "gbp_decide") {
          // "Ask Jev again" for one main keyword: its current gap, queued now. Needs the keyword's map competitors and the client's own listing.
          const kw = String(b.subject?.keyword ?? "").trim().toLowerCase();
          const gap = gbpGaps && kw ? (await gbpGaps(pr, snap.tables)).find((g) => String(g.keyword).trim().toLowerCase() === kw) : null;
          if (!gap) throw bad(404, "not-found", "That isn't a main keyword with map competitors chosen and the client's own listing in the map checks, so there is no gap to send.");
          const made = queue.enqueue({ client: pr.id, ...manualGbpJob({ project: pr, gap, nonce: crypto.randomBytes(4).toString("hex") }) });
          return sendJson(res, 200, { ok: true, ...made, job: guardJob(made.job) }), true;
        }
        const job = manualJob({ project: pr, tables: snap.tables, kind: b.kind, subject: b.subject, nonce: crypto.randomBytes(4).toString("hex") });
        const made = queue.enqueue({ client: pr.id, ...job });
        return sendJson(res, 200, { ok: true, ...made, job: guardJob(made.job) }), true;
      }
      const m = /^\/api\/linkmap\/jobs\/([^/]+)\/(cancel|retry)$/.exec(p);
      if (req.method === "POST" && m) {
        const pr = await need();
        return sendJson(res, 200, { ok: true, job: guardJob(m[2] === "cancel" ? queue.cancel(m[1], pr.id) : queue.retry(m[1], pr.id)) }), true;
      }
      if (req.method === "GET" && p === "/api/linkmap/site-plan") {
        const pr = await need();
        if (!sitePlan) throw bad(503, "site-plan-off", "The site plan isn't set up on this server.");
        return sendJson(res, 200, { ok: true, on: switchedOn(pr), ...(await sitePlan.view(pr)) }), true;
      }
      if (req.method === "POST" && p === "/api/linkmap/site-plan/verify") {
        const pr = await need();
        if (!sitePlan) throw bad(503, "site-plan-off", "The site plan isn't set up on this server.");
        return sendJson(res, 200, { ok: true, ...(await sitePlan.verify(pr)) }), true;
      }
      if (req.method === "POST" && p === "/api/linkmap/scan") {
        const pr = client ? await projectOf(client) : null;
        return sendJson(res, 200, { ok: true, ...(await scan({ clientId: pr?.id ?? null })) }), true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" }), true;
    } catch (e) {
      const status = Number.isInteger(e?.status) ? e.status : 500;
      sendJson(res, status, { ok: false, code: e?.code ?? "linkmap", message: status === 500 ? "Something went wrong on the server." : String(e?.message || e) });
      return true;
    }
  }

  return { v1Routes, handleApp, scan };
}
