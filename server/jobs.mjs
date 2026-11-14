// ---------------------------------------------------------------------------
// Jobs v1 (docs/JOBS.md): ONE job list, in server SQLite, for the long-running work that used to run with nothing tracking it.
//
//   In scope:   report PDFs (Slack's report_pdf, the app's PDF route), report builds (one client, one month) and build-all.
//   Out of scope (left alone): client_document, scans, syncs, LinkMap, every paid provider task.
//
// A job is a row in `jobs`: kind, who asked, where (a Slack channel + thread / the app / a schedule), state (queued, running, done, failed,
// cancelled, timed_out), startedAt, heartbeat, result or error, and an idempotency key = kind + client + month. The same ask (or Slack sending an
// event again during a deploy) JOINS the open job instead of starting a second one: the joiner is added to the job's asks, so the file goes to every
// thread that asked.
//
// ONE runner, in this process (no HTTP to ourselves): a per-kind limit (1 PDF at a time, 1 report build at a time), people go ahead of schedules,
// a heartbeat every 12 s (not every step), a per-kind time limit, and cancel, which takes effect at the next step boundary (ctx.checkpoint()).
//
// A restart: a job left "running" with a stale heartbeat is re-queued ONCE when it is free work and someone is waiting for it, and the asker is told.
// Anything that spends is never re-run by itself (the kind says free:false → it is marked failed and the asker told). A scheduled run is not
// re-queued: the 3-hour wait after a restart (report_runtime) stays the way scheduled builds come back.
//
// This module never calls Slack, never spends, and never reads RankLens data. The kinds' work is registered by their owners (jobKinds.mjs,
// reportService.mjs); Slack only READS job state: the bot subscribes to events and gives the runner a delivery function for Slack asks.
// ---------------------------------------------------------------------------

import { randomUUID } from "node:crypto";

export const OPEN_STATES = ["queued", "running"];
export const STATES = ["queued", "running", "done", "failed", "cancelled", "timed_out"];
const PRIORITY = { person: 0, schedule: 1 };
/** The bot's own bookkeeping (a Slack message being answered): never in the lists, whether or not the bot has registered it yet. */
const INTERNAL_KINDS = ["slack_answer"];

/** Thrown inside a handler's checkpoint to stop it: the job was cancelled, timed out, or another process took it over. */
export class StopJob extends Error {
  constructor(why) {
    super(`job stopped: ${why}`);
    this.why = why;
  }
}
/** A failure a handler raises on purpose: `message` for the app, `plain` for a person (one line), `note` for the Settings error. */
export class JobFailure extends Error {
  constructor(message, { code = null, status = null, plain = null, note = null, diagnostic = null } = {}) {
    super(message);
    Object.assign(this, { code, status, plain, note, diagnostic });
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  client TEXT NOT NULL,              -- a client id, or '*' for every client
  month TEXT NOT NULL,               -- yyyy-mm
  job_key TEXT NOT NULL,             -- the idempotency key: kind|client|month
  origin TEXT NOT NULL,              -- person | schedule
  priority INTEGER NOT NULL,
  state TEXT NOT NULL,
  asks TEXT NOT NULL,                -- JSON: who asked and where, one entry per asker (a join adds one)
  params TEXT,                       -- JSON: what the kind needs (a label, the preparer, force)
  attempts INTEGER NOT NULL DEFAULT 0,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  cancelled_by TEXT,                 -- JSON { name, slackId }
  owner TEXT,                        -- the process that is running it
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  heartbeat INTEGER,
  finished_at INTEGER,
  result TEXT,                       -- JSON
  error TEXT                         -- JSON { code, status, message, plain, note }
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_open_key ON jobs (job_key) WHERE state IN ('queued','running');
CREATE INDEX IF NOT EXISTS jobs_lane ON jobs (kind, state, priority, created_at);
CREATE INDEX IF NOT EXISTS jobs_recent ON jobs (created_at);
`;

const redact = (m) => String(m ?? "").replace(/xox[a-z]-[A-Za-z0-9-]+|sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+/gi, "[removed]").replace(/\s+/g, " ").trim().slice(0, 400);
const json = (v) => JSON.stringify(v ?? null);
const parse = (s, fallback = null) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};
const askKey = (a) => `${a.type}|${a.channel ?? ""}|${a.threadTs ?? ""}|${a.who?.slackId ?? ""}`;
const isTerminal = (state) => !OPEN_STATES.includes(state);

/**
 * @param {object} o
 * @param {{ exec(sql: string): void, prepare(sql: string): any }} o.db  a node:sqlite database (the report store's, or the Slack store's in tests)
 */
export function createJobs({ db, now = Date.now, log = console, heartbeatMs = 12_000, staleMs = 45_000, instanceId = randomUUID(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  db.exec(SCHEMA);
  const q = (sql) => db.prepare(sql);
  /** kind → { run, limit, free, maxMs, label } */
  const kinds = new Map();
  const deliveries = new Map(); // ask type → async (job, ask, payload)
  const subscribers = [];
  const waiters = new Map(); // job id → [{ resolve }]
  const payloads = new Map(); // job id → what the handler made (the app's PDF bytes), kept briefly for the app's waiter
  const track = new Map(); // job id → { startedAt } for the jobs THIS process is running
  const pendingEvents = new Set();
  let timer = null;

  // ---- reading --------------------------------------------------------------------------------------------------------------
  const rowOut = (r) => {
    if (!r) return null;
    const asks = parse(r.asks, []);
    const first = asks[0] ?? null;
    return {
      id: r.id,
      kind: r.kind,
      client: r.client,
      month: r.month,
      key: r.job_key,
      origin: r.origin,
      priority: r.priority,
      state: r.state,
      asks,
      askedBy: first?.who?.name ?? (first?.type === "schedule" ? "schedule" : first?.type === "app" ? "the app" : null),
      where: first ? { type: first.type, channel: first.channel ?? null, threadTs: first.threadTs ?? null } : null,
      params: parse(r.params, {}),
      attempts: r.attempts,
      cancelRequested: !!r.cancel_requested,
      cancelledBy: parse(r.cancelled_by),
      owner: r.owner,
      mine: r.owner === instanceId,
      createdAt: r.created_at,
      startedAt: r.started_at ?? null,
      heartbeat: r.heartbeat ?? null,
      finishedAt: r.finished_at ?? null,
      result: parse(r.result),
      error: parse(r.error),
    };
  };
  const rowOf = (id) => q("SELECT * FROM jobs WHERE id = ?").get(String(id));
  const get = (id) => rowOut(rowOf(id));

  /** Jobs that must finish before this one starts (0 when it runs now or is next in a free lane). */
  function aheadOf(r) {
    if (r.state !== "queued") return 0;
    const def = kinds.get(r.kind);
    const running = q("SELECT COUNT(*) AS n FROM jobs WHERE kind = ? AND state = 'running'").get(r.kind).n;
    const before = q("SELECT COUNT(*) AS n FROM jobs WHERE kind = ? AND state = 'queued' AND (priority < ? OR (priority = ? AND (created_at < ? OR (created_at = ? AND rowid < (SELECT rowid FROM jobs WHERE id = ?)))))").get(r.kind, r.priority, r.priority, r.created_at, r.created_at, r.id).n;
    return Math.max(0, running + before + 1 - (def?.limit ?? 1));
  }

  // ---- events ---------------------------------------------------------------------------------------------------------------
  function emit(type, data, to = subscribers) {
    for (const sub of to) {
      const p = Promise.resolve()
        .then(() => sub({ type, ...data }))
        .catch((e) => log.warn?.(`[jobs] a subscriber failed: ${redact(e?.message || e)}`));
      pendingEvents.add(p);
      void p.finally(() => pendingEvents.delete(p));
    }
  }
  /** The plain line a person is told when a job did not end well, from the job row alone. */
  function lineOf(job) {
    const def = kinds.get(job.kind);
    const what = job.params?.label || def?.label || "that";
    if (job.state === "timed_out") return `${what} took longer than ${Math.max(1, Math.round((def?.maxMs ?? 0) / 60_000))} minutes, so I stopped it. Please try again.`;
    if (job.state === "cancelled") return `Stopped: ${what}.`;
    return job.error?.plain || "I couldn't finish that. Please try again in a minute; if it keeps happening, tag the owner.";
  }
  /** After a job ends: every Slack ask that got no file (and was not told) gets one plain line. */
  function notices(job, to = subscribers) {
    if (job.state === "done" && !job.asks.some((a) => a.error)) return;
    job.asks.forEach((ask, index) => {
      if (ask.type !== "slack" || ask.delivered || ask.told) return;
      if (job.state === "cancelled" && job.cancelledBy?.slackId && ask.who?.slackId === job.cancelledBy.slackId) return; // already answered when they asked to stop
      emit("notice", { job, ask, index, line: ask.error || lineOf(job) }, to);
    });
  }
  function finished(id) {
    const job = get(id);
    if (!job) return;
    const list = waiters.get(id);
    waiters.delete(id);
    for (const w of list ?? []) w.resolve({ job, payload: payloads.get(id) });
    emit("finished", { job });
    if (job.state !== "done" || job.asks.some((a) => a.error)) notices(job);
  }

  // ---- writing --------------------------------------------------------------------------------------------------------------
  const setAsks = (id, asks) => q("UPDATE jobs SET asks = ? WHERE id = ?").run(json(asks), id);
  function patchAsk(id, index, patch) {
    const r = rowOf(id);
    if (!r) return;
    const asks = parse(r.asks, []);
    if (!asks[index]) return;
    asks[index] = { ...asks[index], ...patch };
    setAsks(id, asks);
  }
  /** Ends a job THIS process is running. A job already ended (timed out, taken over) is left as it is: the late result is dropped. */
  function settle(id, state, { result = null, error = null, payload } = {}) {
    const info = q("UPDATE jobs SET state = ?, finished_at = ?, result = ?, error = ? WHERE id = ? AND state = 'running' AND owner = ?").run(state, now(), result == null ? null : json(result), error ? json(error) : null, id, instanceId);
    if (!Number(info.changes)) return false;
    if (kinds.get(rowOf(id).kind)?.internal) q("UPDATE jobs SET params = NULL WHERE id = ?").run(id);
    if (payload !== undefined && parse(rowOf(id).asks, []).some((a) => a.type === "app")) {
      payloads.set(id, payload);
      setTimeout(() => payloads.delete(id), 120_000).unref?.();
    }
    finished(id);
    return true;
  }
  const errorOf = (e) => ({
    code: e?.code ?? null,
    status: Number.isInteger(e?.status) ? e.status : null,
    message: redact(e?.message || e),
    plain: e?.plain ?? null,
    note: e?.note ? redact(e.note) : null,
    ...(e?.diagnostic ? { diagnostic: e.diagnostic } : {}),
  });

  // ---- the runner -----------------------------------------------------------------------------------------------------------
  function makeCtx(id) {
    const ctx = {
      /** A step boundary: stops the handler when the job was cancelled, timed out, or taken over by another process. */
      checkpoint() {
        const r = q("SELECT state, owner, cancel_requested FROM jobs WHERE id = ?").get(id);
        if (!r || r.owner !== instanceId) throw new StopJob("taken");
        if (r.state !== "running") throw new StopJob(r.state);
        if (r.cancel_requested) throw new StopJob("cancelled");
      },
      /**
       * Gives what was made to every ask that gets a delivery (Slack): the one function the bot registered. Skips asks already delivered (a re-run
       * after a restart), records each failure on the ask, and returns { delivered, failed, firstLine, firstNote }.
       */
      async deliver(payload) {
        const out = { delivered: 0, failed: 0, firstLine: null, firstNote: null };
        for (let i = 0; ; i++) {
          ctx.checkpoint();
          const job = get(id);
          const ask = job.asks[i];
          if (!ask) break;
          if (ask.delivered || ask.type === "app" || ask.type === "schedule") continue;
          let fn = deliveries.get(ask.type);
          // After a restart the bot may not have registered its delivery yet: wait for it a little, never mark the ask delivered without it.
          for (let w = 0; !fn && w < 30; w++) {
            await sleep(1000);
            ctx.checkpoint();
            fn = deliveries.get(ask.type);
          }
          try {
            if (!fn) throw Object.assign(new Error(`No delivery for ${ask.type}`), { plain: "I made it but Slack was not ready to take it. Please ask again in a minute." });
            await fn(job, ask, payload);
            patchAsk(id, i, { delivered: true, error: null });
            out.delivered++;
          } catch (e) {
            if (e instanceof StopJob) throw e;
            const line = e?.plain || "I couldn't send that. Please try again in a minute; if it keeps happening, tag the owner.";
            patchAsk(id, i, { error: line });
            out.failed++;
            out.firstLine ??= line;
            out.firstNote ??= e?.note ?? null;
          }
        }
        return out;
      },
    };
    return ctx;
  }
  async function execute(id) {
    const job = get(id);
    const def = kinds.get(job.kind);
    track.set(id, { startedAt: now() });
    ensureTimer();
    try {
      const out = await def.run(job, makeCtx(id));
      settle(id, "done", { result: out?.result ?? null, payload: out?.payload });
    } catch (e) {
      if (e instanceof StopJob) {
        if (e.why === "cancelled") settle(id, "cancelled");
        // taken over / timed out: the row already says so
      } else {
        const bad = errorOf(e);
        if (!(e instanceof JobFailure)) log.warn?.(`[jobs] ${job.kind} ${job.client} ${job.month}: ${bad.message}`);
        settle(id, "failed", { error: bad });
      }
    } finally {
      track.delete(id);
      pump();
    }
  }
  /** Starts queued jobs while a kind has room: people before schedules, then oldest first. */
  function pump() {
    for (const [kind, def] of kinds) {
      for (;;) {
        const running = q("SELECT COUNT(*) AS n FROM jobs WHERE kind = ? AND state = 'running'").get(kind).n;
        if (running >= def.limit) break;
        const next = q("SELECT id FROM jobs WHERE kind = ? AND state = 'queued' ORDER BY priority, created_at, rowid LIMIT 1").get(kind);
        if (!next) break;
        const claimed = q("UPDATE jobs SET state = 'running', owner = ?, started_at = ?, heartbeat = ? WHERE id = ? AND state = 'queued'").run(instanceId, now(), now(), next.id);
        if (Number(claimed.changes)) void execute(next.id);
      }
    }
  }
  function ensureTimer() {
    if (timer) return;
    timer = setInterval(() => {
      try {
        tick();
      } catch (e) {
        log.warn?.(`[jobs] tick: ${redact(e?.message || e)}`);
      }
    }, heartbeatMs);
    timer.unref?.();
  }
  /** Heartbeat for what this process runs, the time limits, and anything another process left running with a stale heartbeat. */
  function tick() {
    const t = now();
    for (const id of track.keys()) q("UPDATE jobs SET heartbeat = ? WHERE id = ? AND state = 'running' AND owner = ?").run(t, id, instanceId);
    for (const [id, tr] of track) {
      const r = rowOf(id);
      const def = r && kinds.get(r.kind);
      if (!r || r.state !== "running" || !def?.maxMs || t - tr.startedAt <= def.maxMs) continue;
      const info = q("UPDATE jobs SET state = 'timed_out', finished_at = ?, error = ? WHERE id = ? AND state = 'running' AND owner = ?").run(t, json({ code: "timed-out", status: null, message: `Took longer than ${Math.round(def.maxMs / 60_000)} minutes.`, plain: null, note: `A ${def.label} timed out.` }), id, instanceId);
      if (Number(info.changes)) finished(id);
    }
    recoverStale();
    pump();
  }
  /** What a restart left behind: running rows whose heartbeat went stale and that this process is not running. */
  function recoverStale() {
    const rows = q("SELECT * FROM jobs WHERE state = 'running' AND (owner IS NULL OR owner <> ?) AND (heartbeat IS NULL OR heartbeat < ?)").all(instanceId, now() - staleMs);
    for (const r of rows) {
      const def = kinds.get(r.kind);
      // A kind nobody has registered yet (the bot registers its own after the server starts) is left alone: whoever registers it recovers it then.
      if (!def) continue;
      const asks = parse(r.asks, []);
      const waiting = asks.some((a) => a.type === "slack" || a.type === "app") && (r.kind !== "pdf" || asks.some((a) => a.type === "slack"));
      const tooOld = def?.resumeWithinMs != null && now() - r.created_at > def.resumeWithinMs;
      const why = tooOld
        ? def.tooOldLine || "A restart stopped this. Please ask again."
        : !def?.free
        ? "I restarted while this was running. It may have cost money, so I did not run it again by itself. Check it before asking again."
        : r.origin === "schedule" || !waiting
          ? "A restart stopped this. Please ask again."
          : r.attempts >= 1
            ? "A restart stopped this twice, so I gave up. Please ask again."
            : null;
      if (why === null) {
        const info = q("UPDATE jobs SET state = 'queued', owner = NULL, started_at = NULL, heartbeat = NULL, attempts = attempts + 1 WHERE id = ? AND state = 'running' AND heartbeat IS ?").run(r.id, r.heartbeat ?? null);
        if (Number(info.changes)) emit("requeued", { job: get(r.id) });
      } else {
        const info = q("UPDATE jobs SET state = 'failed', finished_at = ?, error = ? WHERE id = ? AND state = 'running' AND heartbeat IS ?").run(now(), json({ code: "interrupted", status: null, message: "Interrupted by a restart.", plain: why, note: null }), r.id, r.heartbeat ?? null);
        if (Number(info.changes)) finished(r.id);
      }
    }
  }

  // ---- the API --------------------------------------------------------------------------------------------------------------
  return {
    instanceId,
    /**
     * Registers what a kind does: run(job, ctx) → { result?, payload? }. free: false means a restart never re-runs it. internal: the kind is the bot's own
     * bookkeeping (a message being answered): it is left out of the lists, "stop that" never sees it, and its params are dropped when it ends.
     * resumeWithinMs: a restart re-queues it only when it is that recent, else it fails with tooOldLine.
     */
    register(kind, run, { limit = 1, free = true, maxMs = 10 * 60_000, label = kind, internal = false, resumeWithinMs = null, tooOldLine = null } = {}) {
      kinds.set(kind, { run, limit, free, maxMs, label, internal, resumeWithinMs, tooOldLine });
      recoverStale();
      pump();
    },
    /** What to do with a finished payload for one kind of ask (the bot registers "slack"): async (job, ask, payload), throws with { plain, note }. */
    setDelivery(type, fn) {
      deliveries.set(type, fn);
    },
    /** async ({ type, job, ... }) for 'finished' (any end), 'notice' (a plain line for one ask: post it, then markTold) and 'requeued'. */
    subscribe(fn) {
      subscribers.push(fn);
      // What happened while nobody was listening is not lost (the server starts the runner before the bot attaches): a job put back in the queue, and
      // a plain line for an ask that was never told (a failure, a time-out, a stop in the last day). The subscriber de-duplicates (claimDelivery).
      for (const r of q("SELECT * FROM jobs WHERE state IN ('queued','running') AND attempts > 0").all()) emit("requeued", { job: rowOut(r) }, [fn]);
      for (const r of q("SELECT * FROM jobs WHERE state NOT IN ('queued','running') AND finished_at > ?").all(now() - 86_400_000)) notices(rowOut(r), [fn]);
      return () => subscribers.splice(subscribers.indexOf(fn), 1);
    },
    markTold(id, index) {
      patchAsk(id, index, { told: true });
    },
    /**
     * Asks for a job. An open job with the same key (kind + client + month) is JOINED: the new asker is added and gets the file too; people go ahead
     * of schedules. Returns { job, joined, alreadyAsked, ahead, stopping }. `stopping`: the open job is being cancelled, nothing was joined.
     */
    enqueue({ kind, client = "*", month = "*", who = null, where = { type: "app" }, origin = "person", params = {} }) {
      if (!kinds.has(kind)) throw new Error(`There is no job kind "${kind}".`);
      const key = `${kind}|${client}|${month}`;
      const ask = { ...where, ...(who ? { who: { name: who.name ?? null, slackId: who.slackId ?? null } } : {}), at: now() };
      const priority = PRIORITY[origin] ?? 0;
      const open = q("SELECT * FROM jobs WHERE job_key = ? AND state IN ('queued','running')").get(key);
      if (open) {
        if (open.cancel_requested) return { job: rowOut(open), joined: false, alreadyAsked: false, ahead: 0, stopping: true };
        const asks = parse(open.asks, []);
        const alreadyAsked = asks.some((a) => askKey(a) === askKey(ask));
        if (!alreadyAsked) asks.push(ask);
        // What the open job already says stays (its label, its preparer); only what it lacks is filled in, and force wins.
        const was = parse(open.params, {});
        const merged = { ...params, ...was, ...(params.force || was.force ? { force: true } : {}) };
        q("UPDATE jobs SET asks = ?, params = ?, priority = ? WHERE id = ?").run(json(asks), json(merged), Math.min(open.priority, priority), open.id);
        const row = rowOf(open.id);
        return { job: rowOut(row), joined: true, alreadyAsked, ahead: aheadOf(row), stopping: false };
      }
      const id = randomUUID();
      q("INSERT INTO jobs (id, kind, client, month, job_key, origin, priority, state, asks, params, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)").run(id, kind, client, month, key, origin, priority, json([ask]), json(params), now());
      const placed = aheadOf(rowOf(id));
      pump();
      return { job: get(id), joined: false, alreadyAsked: false, ahead: placed, stopping: false };
    },
    get,
    /** The newest job for a kind, client and month (open ones first). */
    latestFor(kind, client, month) {
      return rowOut(q("SELECT * FROM jobs WHERE job_key = ? ORDER BY (state IN ('queued','running')) DESC, created_at DESC, rowid DESC LIMIT 1").get(`${kind}|${client}|${month}`));
    },
    /** Open jobs (queued, running) and the most recent finished ones, newest first. For the app and the read-only MCP `jobs`. */
    list({ recent = 20, kind } = {}) {
      const internal = [...new Set([...INTERNAL_KINDS, ...[...kinds].filter(([, d]) => d.internal).map(([k]) => k)])];
      const k = (kind ? " AND kind = ?" : "") + (internal.length ? ` AND kind NOT IN (${internal.map(() => "?").join(",")})` : "");
      const args = [...(kind ? [kind] : []), ...internal];
      const open = q(`SELECT * FROM jobs WHERE state IN ('queued','running')${k} ORDER BY priority, created_at, rowid`).all(...args).map(rowOut);
      const done = q(`SELECT * FROM jobs WHERE state NOT IN ('queued','running')${k} ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(...args, Math.min(Math.max(Number(recent) || 0, 0), 100)).map(rowOut);
      return { open: open.map((j) => ({ ...j, ahead: aheadOf(rowOf(j.id)) })), recent: done };
    },
    /** Open jobs with a Slack ask in this channel + thread (give channel and threadTs), or asked by this person (give slackId): what "stop that" can mean. */
    openForSlack({ channel, threadTs, slackId }) {
      return q("SELECT * FROM jobs WHERE state IN ('queued','running') ORDER BY created_at")
        .all()
        .map(rowOut)
        .filter((j) => !INTERNAL_KINDS.includes(j.kind) && !kinds.get(j.kind)?.internal)
        .filter((j) => j.asks.some((a) => a.type === "slack" && ((channel && a.channel === channel && a.threadTs === threadTs) || (slackId && a.who?.slackId === slackId))));
    },
    aheadOf: (id) => {
      const r = rowOf(id);
      return r ? aheadOf(r) : 0;
    },
    /**
     * Stops a job for someone. The person who asked stops their own ask (the job goes on when someone else is also waiting for it); an owner stops
     * the whole job. A queued job is cancelled at once; a running one at its next step boundary. Returns { ok, effect, job } or { ok: false, reason }.
     */
    cancel(id, by = {}) {
      const r = rowOf(id);
      if (!r || isTerminal(r.state)) return { ok: false, reason: "not-open" };
      const asks = parse(r.asks, []);
      const mine = asks.filter((a) => a.type === "slack" && a.who?.slackId && a.who.slackId === by.slackId);
      if (!by.isOwner && !mine.length) return { ok: false, reason: "not-yours", askedBy: rowOut(r).askedBy };
      const rest = by.isOwner ? [] : asks.filter((a) => !mine.includes(a));
      if (rest.length) {
        setAsks(r.id, rest);
        return { ok: true, effect: "detached", job: get(r.id) };
      }
      const who = json({ name: by.name ?? null, slackId: by.slackId ?? null });
      if (r.state === "queued") {
        const info = q("UPDATE jobs SET state = 'cancelled', finished_at = ?, cancelled_by = ? WHERE id = ? AND state = 'queued'").run(now(), who, r.id);
        if (Number(info.changes)) {
          finished(r.id);
          return { ok: true, effect: "cancelled", job: get(r.id) };
        }
      }
      q("UPDATE jobs SET cancel_requested = 1, cancelled_by = ? WHERE id = ? AND state IN ('queued','running')").run(who, r.id);
      return { ok: true, effect: "stopping", job: get(r.id) };
    },
    /** Resolves { job, payload } when the job ends (this process makes the payload; another process's end is noticed by polling). */
    wait(id, { pollMs = 1000 } = {}) {
      const r = rowOf(id);
      if (!r) return Promise.resolve({ job: null, payload: undefined });
      if (isTerminal(r.state)) return Promise.resolve({ job: rowOut(r), payload: payloads.get(id) });
      return new Promise((resolve) => {
        let poll = null;
        const done = (v) => {
          clearInterval(poll);
          resolve(v);
        };
        waiters.set(id, [...(waiters.get(id) ?? []), { resolve: done }]);
        poll = setInterval(() => {
          const now2 = rowOf(id);
          if (!now2 || isTerminal(now2.state)) {
            waiters.set(id, (waiters.get(id) ?? []).filter((w) => w.resolve !== done));
            done({ job: rowOut(now2), payload: payloads.get(id) });
          }
        }, pollMs);
        poll.unref?.();
      });
    },
    /** Starts the runner: the heartbeat timer, then whatever a restart left behind (stale running rows are re-queued once) and the queue. */
    start() {
      ensureTimer();
      recoverStale();
      pump();
    },
    /** One heartbeat / recovery pass now (tests, and the first pass after a start). */
    tick,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** Everything this process is running or still telling someone has finished (tests). */
    async idle({ timeoutMs = 120_000 } = {}) {
      const until = Date.now() + timeoutMs;
      for (;;) {
        if (!track.size && !pendingEvents.size && !q("SELECT kind FROM jobs WHERE state = 'queued'").all().some((r) => kinds.has(r.kind))) return;
        if (Date.now() > until) throw new Error("jobs did not go idle");
        await new Promise((r) => setTimeout(r, 1));
      }
    },
  };
}

/** One job for a person or the app: age in seconds, no internals. For the MCP `jobs` read. */
export function jobSummary(j, t = Date.now()) {
  const when = j.finishedAt ?? j.startedAt ?? j.createdAt;
  return {
    id: j.id,
    kind: j.kind,
    client: j.client === "*" ? "every client" : (j.params?.clientName ?? j.client),
    clientId: j.client === "*" ? null : j.client,
    month: j.month === "*" ? null : j.month,
    state: j.state,
    askedBy: j.askedBy,
    where: j.where?.type === "slack" ? `Slack ${j.where.channel}/${j.where.threadTs}` : (j.where?.type ?? null),
    askers: j.asks.length,
    ...(j.state === "queued" && j.ahead ? { ahead: j.ahead } : {}),
    ...(j.attempts ? { requeued: j.attempts } : {}),
    ageSeconds: Math.max(0, Math.round((t - j.createdAt) / 1000)),
    ranSeconds: j.startedAt ? Math.max(0, Math.round(((j.finishedAt ?? t) - j.startedAt) / 1000)) : null,
    lastSeenSeconds: j.state === "running" && j.heartbeat ? Math.max(0, Math.round((t - j.heartbeat) / 1000)) : null,
    ...(j.cancelRequested && j.state === "running" ? { stopping: true } : {}),
    ...(j.error ? { error: j.error.plain ?? j.error.message } : {}),
    ...(j.result ? { result: j.result } : {}),
    at: new Date(when).toISOString(),
  };
}
