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
//
// Nothing is queued for a client whose "Send to LinkMap" switch is off, and a job already queued for a client that is switched
// off is not handed to a worker. The switch is `project.linkmapSync = { on, since }` (a vault field the browser sets).
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { KINDS, subjectKeyOf } from "./lmQueue.mjs";
import { currentHashes, manualJob, plannedJobs } from "./lmEnqueue.mjs";
import { readJsonBody } from "./v1Api.mjs";
import { guardJob, guardResult } from "./lmGuard.mjs";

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
export function createLmApi({ queue, vault, sendJson, now = Date.now }) {
  const SCAN_TABLES = ["project", "linkPlanItem", "placementKit", "placementVersion", "trackedKeyword"];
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
        const subj = kind === "score_page" ? { pageUrl: subject, keyword: url.searchParams.get("keyword") ?? undefined } : { itemId: subject, stage: stage ?? "draft" };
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
        const job = manualJob({ project: pr, tables: snap.tables, kind: b.kind, subject: b.subject, nonce: crypto.randomBytes(4).toString("hex") });
        const made = queue.enqueue({ client: pr.id, ...job });
        return sendJson(res, 200, { ok: true, ...made, job: guardJob(made.job) }), true;
      }
      const m = /^\/api\/linkmap\/jobs\/([^/]+)\/(cancel|retry)$/.exec(p);
      if (req.method === "POST" && m) {
        const pr = await need();
        return sendJson(res, 200, { ok: true, job: guardJob(m[2] === "cancel" ? queue.cancel(m[1], pr.id) : queue.retry(m[1], pr.id)) }), true;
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
