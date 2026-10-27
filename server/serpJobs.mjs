// ---------------------------------------------------------------------------
// Google check jobs for Claude's tools (docs/ONBOARDING-PLAN.md Part 2 #3): run_serp_check and qualify_keywords.
//
// A job is a list of paid Google checks (a keyword, a place, a device, a depth) that runs HERE, in the background, and outlives the request
// that started it and the server process that ran it:
//   - the job is written to a state file BEFORE anything is paid for, and again the moment DataForSEO has taken the tasks: every task id is
//     written down (the state file, and the market store's list-task ledger) at once, so a restart reads the answers by id (free, DataForSEO
//     keeps them 30 days) instead of losing what was bought or buying it again;
//   - each answer is stored the moment it is read: the market store (what positions_table, serp_snapshot and the SERP Tracker read) and the
//     vault's serpCheck table (what SERP Explorer shows), once, under an id made from the job;
//   - an answer that was late (a task still open at the deadline) is picked up by a free sweep later;
//   - one job at a time per client: a repeated call (a tool that timed out and was asked again) gets the running job, never a second purchase;
//   - the spend ceiling is asked before anything is posted; nothing here starts on its own, and nothing is ever deleted.
//
// The browser's own "Check now" keeps its in-flight jobs in the browser (src/lib/serp/serpCheck.ts); this is the same idea on the server for
// the tools, which have no browser to remember them.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { compactSerpItems, serpCheckCost } from "../src/lib/serp/depth.ts";
import { readSerp, mapPackWord } from "../src/lib/rank/serpRead.ts";
import { runScope, withDfsContext } from "./dfsClient.mjs";
import { canonical } from "./paidConfirm.mjs";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Keywords sent to DataForSEO in one call (its task batch), as the scheduler sends them. */
const BATCH = 100;
/** A job waits this long for its answers before the entries still open are left to the late sweep. */
const JOB_DEADLINE_MS = 45 * MINUTE;
/** How long a late answer is asked for (DataForSEO keeps it 30 days; the scheduler gives up on one after three). */
const LATE_FOR_MS = 3 * DAY;
const KEEP_JOBS = 40;
const PATCH_CHUNK_BYTES = 1024 * 1024;
/** Where a job may be run from, for the spend ledger. */
const SOURCES = new Set(["claude-mcp", "person", "schedule"]);

/** The proof fields a vault row keeps, from the provider's `proof`. */
function proofRow(proof) {
  if (!proof) return {};
  return {
    ...(proof.checkUrl ? { checkUrl: proof.checkUrl } : {}),
    ...(proof.sent ? { askedLocation: proof.sent } : {}),
    ...(proof.used ? { usedLocation: proof.used } : {}),
    ...(proof.seDomain ? { seDomain: proof.seDomain } : {}),
    ...(proof.resultsCount != null ? { resultsCount: proof.resultsCount } : {}),
  };
}

const tooLate = (e) => /timed out/i.test(String(e ?? ""));

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ mtimeMs: number, tables: Record<string, any[]> } | null>, patch(ops: object[], baseMtime: number): Promise<{ ok: boolean, status: number, body: any }> },
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   serp: { (items: object[], hooks?: object): Promise<object[]>, poll(tasks: object[], opts: object, onResult: Function): Promise<void>, available?(): boolean },
 *   stateFile: string,
 *   now?: () => number,
 *   log?: Console,
 *   actor?: string,
 * }} o
 */
export function createSerpJobs({ vault, store, spend, serp, stateFile, now = Date.now, log = console, actor = "claude", adaptDepths = null }) {
  /** @type {{ version: 1, jobs: any[] }} */
  let state = { version: 1, jobs: [] };
  let loaded = false;
  const running = new Map(); // job id -> promise

  function load() {
    if (loaded) return;
    loaded = true;
    try {
      const s = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      if (s?.version === 1 && Array.isArray(s.jobs)) state = s;
    } catch {
      /* first run */
    }
  }
  /** Written whole and renamed into place, so a crash leaves the old file or the new one, never half of one. Small, so it is synchronous: a task id is on disk before anything else happens. */
  function save() {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      const tmp = `${stateFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ ...state, jobs: state.jobs.slice(0, KEEP_JOBS) }), "utf8");
      fs.renameSync(tmp, stateFile);
    } catch (e) {
      log.warn?.(`[serp-jobs] state not saved: ${e?.message || e}`);
    }
  }
  const jobOf = (id) => state.jobs.find((j) => j.id === id) ?? null;

  // ---- vault rows -----------------------------------------------------------------------------------------------
  const vaultQueue = [];
  let flushing = null;

  async function putRows(rows) {
    let snap = await vault.read(["project"]);
    if (!snap) throw new Error("no vault");
    const ops = rows.map((row) => ({ op: "put", table: "serpCheck", keyPath: "id", row }));
    const pieces = [];
    let cur = [];
    let bytes = 0;
    for (const o of ops) {
      const n = JSON.stringify(o).length;
      if (cur.length && bytes + n > PATCH_CHUNK_BYTES) {
        pieces.push(cur);
        cur = [];
        bytes = 0;
      }
      cur.push(o);
      bytes += n;
    }
    if (cur.length) pieces.push(cur);
    for (const piece of pieces) {
      let res;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await vault.patch(piece, snap.mtimeMs);
        if (res.status !== 412) break;
        snap = (await vault.read(["project"])) ?? snap; // someone saved in between: the rows are whole, so put them again
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}${res.body?.code ? ` (${res.body.code})` : ""}`);
      snap = { ...snap, mtimeMs: res.body?.mtimeMs ?? snap.mtimeMs };
    }
  }

  /** Put the queued rows in the vault, one pass at a time. A failure keeps the rows queued for the next pass: they are already in the store. */
  function flush() {
    flushing ??= (async () => {
      try {
        while (vaultQueue.length) {
          const batch = vaultQueue.splice(0, vaultQueue.length);
          try {
            await putRows(batch.map((b) => b.row));
            for (const b of batch) {
              b.entry.inVault = true;
              b.entry.vaultPending = undefined;
            }
            save();
          } catch (e) {
            vaultQueue.unshift(...batch);
            log.warn?.(`[serp-jobs] the answers are stored, but not yet in the vault: ${e?.message || e}`);
            return;
          }
        }
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  // ---- one answer -----------------------------------------------------------------------------------------------
  /** Store an answer for an entry: the check, then what it says about the client. Idempotent: an answered entry is left alone. */
  function take(job, entry, r) {
    if (entry.status === "answered" || entry.status === "reused") return;
    const taskId = r.taskId ?? entry.taskId;
    if (r.error && tooLate(r.error)) {
      // Posted (paid for) and still open at the deadline: kept as it is, read later by the sweep. Not a result, and not "not found".
      entry.status = "posted";
      entry.late = true;
      return;
    }
    const checkedAt = r.checkedAt || now();
    const row = {
      id: `${job.id}|${entry.n}`,
      projectId: job.client,
      keyword: entry.keyword,
      locationScope: entry.scope,
      ...(entry.locationCode != null ? { locationCode: entry.locationCode } : {}),
      locationName: entry.location,
      device: entry.device,
      checkedAt,
      items: compactSerpItems(r.items ?? [], job.who?.domain || undefined),
      itemTypes: r.itemTypes ?? [],
      depth: job.depth,
      ...proofRow(r.proof),
      ...(entry.from ? { checkedFrom: entry.from } : {}),
      ...(taskId ? { taskId } : {}),
      ...(r.error ? { error: String(r.error) } : {}),
      createdBy: actor,
    };
    try {
      store.addCheck(row, "claude");
    } catch (e) {
      log.warn?.(`[serp-jobs] a check could not be stored in the market store: ${e?.message || e}`);
    }
    if (taskId) store.finishListTask?.(taskId);
    entry.checkId = row.id;
    entry.answeredAt = checkedAt;
    if (r.error) {
      entry.status = "failed";
      entry.error = String(r.error).slice(0, 300);
    } else {
      const read = readSerp(r.items ?? [], job.who ?? {});
      entry.status = "answered";
      entry.result = { position: read.position, page: read.page, depth: read.depth, mapPack: mapPackWord(read.mapPack), inPack: read.mapPack.position != null, packShown: read.mapPack.shown };
    }
    entry.late = undefined;
    entry.inVault = false;
    entry.vaultPending = true;
    vaultQueue.push({ row, entry });
  }

  // ---- running a job ----------------------------------------------------------------------------------------------
  const requestOf = (entry) => ({
    id: String(entry.n),
    keyword: entry.keyword,
    ...(entry.coordinate ? { locationCoordinate: entry.coordinate } : entry.locationCode != null ? { locationCode: entry.locationCode } : { locationName: entry.location }),
    device: entry.device,
    depth: entry.depth ?? undefined,
  });

  async function runJob(job) {
    // Batches of up to BATCH keywords per device (each item carries its own place), all posted at once: Google's standard queue answers every
    // task in minutes, and a slow batch must not hold the next one back.
    const byDevice = new Map();
    for (const e of job.entries.filter((x) => x.status === "queued")) {
      if (!byDevice.has(e.device)) byDevice.set(e.device, []);
      byDevice.get(e.device).push(e);
    }
    const chunks = [];
    for (const list of byDevice.values()) for (let i = 0; i < list.length; i += BATCH) chunks.push(list.slice(i, i + BATCH));
    for (const chunk of chunks) for (const e of chunk) e.status = "posting";
    save(); // written down BEFORE anything is paid for: a restart that finds "posting" knows the call may have been made
    await Promise.all(chunks.map((chunk) => runChunk(job, chunk)));
    await flush();
    finish(job);
  }

  async function runChunk(job, chunk) {
    const req = chunk.map((e) => ({ ...requestOf(e), depth: job.depth }));
    const byId = new Map(chunk.map((e) => [String(e.n), e]));
    const postedAt = now();
    let failure = null;
    try {
      await withDfsContext({ tasks: chunk.map((e) => ({ client: job.client, what: e.keyword })) }, () =>
        serp(req, {
          onPosted: (posted) => {
            for (const t of posted) {
              const e = byId.get(String(t.id));
              if (!e || !t.taskId) continue;
              e.status = "posted";
              e.taskId = t.taskId;
              e.postedAt = postedAt;
              e.item = req.find((q) => q.id === String(t.id));
              store.addListTask?.({ taskId: t.taskId, kind: "qualify", project: job.client, postedAt, request: { jobId: job.id, n: e.n } });
            }
            save(); // every task id on disk at once
          },
          onItem: (r) => {
            const e = byId.get(String(r?.id));
            if (e) take(job, e, r);
          },
        }),
      ).then((results) => {
        // The provider returns every result too: anything the hooks did not hand over is taken now.
        for (const r of results || []) {
          const e = byId.get(String(r?.id));
          if (e) take(job, e, r);
        }
      });
    } catch (e) {
      failure = String(e?.message || e);
      job.error = failure;
    }
    // Still "posting": DataForSEO never took the task (or the call failed before it did): nothing was paid for it.
    for (const e of chunk) {
      if (e.status === "posting") {
        e.status = "failed";
        e.error = failure ? `not posted: ${failure}`.slice(0, 300) : "DataForSEO returned no task for this keyword";
      }
    }
    save();
    await flush();
  }

  function finish(job) {
    const open = job.entries.filter((e) => e.status === "posted" || e.status === "queued" || e.status === "posting");
    job.status = open.length ? "waiting" : "done";
    if (!open.length) job.finishedAt = now();
    save();
    // The answers are stored: each keyword's depth follows its ranking (server/depthAdapter.mjs). Never holds the job up.
    void adaptDepths?.run().catch?.(() => {});
  }

  /**
   * What `start(spec)` would buy and what it would cost, without starting anything: the price the confirm token (paidConfirm.mjs) is bound to, and the
   * parameters it covers (the client, the kind, the depth and a fingerprint of the entries, so a token for one list is no good for another).
   */
  function quote(spec) {
    const kind = spec.kind === "qualify" ? "qualify" : "check";
    const depth = Math.max(10, Math.min(100, Math.round(Number(spec.depth) / 10) * 10 || 20));
    const entries = Array.isArray(spec.entries) ? spec.entries.slice(0, 2000) : [];
    const buying = entries.filter((e) => !e.reuse).length;
    const entriesHash = crypto.createHash("sha256").update(canonical(entries.map((e) => [e.keyword, e.location ?? "", e.device ?? "", e.coordinate ?? "", e.scope ?? "", e.locationCode ?? null, !!e.reuse]))).digest("base64url");
    return { costUsd: +(buying * serpCheckCost(depth)).toFixed(6), buying, params: { client: String(spec.client || ""), kind, depth, entries: entriesHash } };
  }

  /** Start (or, when the client already has a job running, return that one) a job. Nothing is posted before the spend ceiling says yes. */
  async function start(spec) {
    load();
    const client = String(spec.client || "");
    if (!client) throw Object.assign(new Error("client is required"), { status: 400 });
    const kind = spec.kind === "qualify" ? "qualify" : "check";
    const live = state.jobs.find((j) => j.client === client && j.status === "running" && j.kind === kind);
    if (live) return { job: live, already: true };
    const depth = Math.max(10, Math.min(100, Math.round(Number(spec.depth) / 10) * 10 || 20));
    const entries = (Array.isArray(spec.entries) ? spec.entries : []).slice(0, 2000).map((e, n) => {
      const base = { n, keyword: String(e.keyword), location: String(e.location ?? ""), scope: e.scope === "state" ? "state" : "local", ...(e.locationCode != null ? { locationCode: e.locationCode } : {}), device: e.device === "mobile" ? "mobile" : "desktop", ...(e.coordinate ? { coordinate: String(e.coordinate) } : {}), ...(e.from ? { from: e.from } : {}) };
      return e.reuse ? { ...base, status: "reused", result: e.reuse.result, checkId: e.reuse.checkId, answeredAt: e.reuse.checkedAt } : { ...base, status: "queued" };
    });
    const buying = entries.filter((e) => e.status === "queued");
    if (!entries.length) throw Object.assign(new Error("no checks to run"), { status: 400, code: "nothing-to-run" });
    const costUsd = +(buying.length * serpCheckCost(depth)).toFixed(6);
    // Every answer already stored (reused): nothing is bought, so there is nothing to reserve and nothing to run.
    if (buying.length) {
      const verdict = await spend.reserve({ dataforseoUsd: costUsd });
      if (!verdict.ok) throw Object.assign(new Error(verdict.reason || "the daily DataForSEO spend ceiling"), { status: 429, code: "spend-ceiling" });
    }
    const source = SOURCES.has(spec.source) ? spec.source : "claude-mcp";
    const job = {
      id: `job_${now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      client,
      kind,
      action: String(spec.action || "Claude: run_serp_check").slice(0, 80),
      label: String(spec.label || "Google checks").slice(0, 120),
      depth,
      rule: spec.rule ?? null,
      who: { domain: spec.who?.domain ?? null, phone: spec.who?.phone ?? null, name: spec.who?.name ?? null },
      source,
      startedAt: now(),
      status: "running",
      costUsd,
      checksBought: buying.length,
      entries,
    };
    state.jobs.unshift(job);
    if (!buying.length) {
      job.status = "done";
      job.finishedAt = now();
    }
    save();
    if (buying.length) launch(job);
    return { job, already: false };
  }

  function launch(job) {
    if (running.has(job.id)) return running.get(job.id);
    const p = runScope({ fresh: true, client: job.client, action: job.action, label: job.label, source: job.source }, () => runJob(job))
      .catch((e) => {
        job.error = String(e?.message || e);
        log.warn?.(`[serp-jobs] ${job.id}: ${job.error}`);
        for (const e2 of job.entries) if (e2.status === "posting") Object.assign(e2, { status: "failed", error: `not posted: ${job.error}`.slice(0, 300) });
        finish(job);
      })
      .finally(() => running.delete(job.id));
    running.set(job.id, p);
    return p;
  }

  // ---- after a restart, and the late sweep ----------------------------------------------------------------------
  /**
   * Called when the server starts. A job that was running is picked up where it stopped: tasks already posted are read again by id (free;
   * nothing is bought twice), tasks that were never sent are sent, and a task that was being sent when the process died is NOT sent again (it
   * may have been taken and paid for: it is marked failed and the spend ledger shows the charge).
   */
  async function resume() {
    load();
    let picked = 0;
    for (const job of state.jobs) {
      if (job.status !== "running" && job.status !== "waiting") continue;
      if (running.has(job.id)) continue;
      for (const e of job.entries) if (e.status === "posting") Object.assign(e, { status: "failed", error: "interrupted while it was being sent to DataForSEO (a restart). If DataForSEO took it, the spend ledger shows the charge and the answer stays there 30 days; it was not sent again." });
      picked++;
      const open = job.entries.filter((e) => e.status === "posted" && e.taskId);
      const p = (async () => {
        if (open.length && typeof serp.poll === "function" && serp.available?.() !== false) {
          const by = new Map(open.map((e) => [e.taskId, e]));
          try {
            await serp.poll(open.map((e) => ({ id: String(e.n), taskId: e.taskId, item: e.item ?? requestOf(e) })), { deadline: Math.min(...open.map((e) => e.postedAt || now())) + JOB_DEADLINE_MS, initialDelayMs: 0 }, (r) => {
              const e = by.get(r.taskId);
              if (e) take(job, e, r);
            });
          } catch (err) {
            log.warn?.(`[serp-jobs] resuming ${job.id}: ${err?.message || err}`); // stays posted: read again by the sweep
          }
          await flush();
        }
        if (job.entries.some((e) => e.status === "queued")) await runJob(job);
        else finish(job);
      })();
      const tracked = p.catch((e) => log.warn?.(`[serp-jobs] ${job.id}: ${e?.message || e}`)).finally(() => running.delete(job.id));
      running.set(job.id, tracked);
    }
    save();
    return { resumed: picked };
  }

  /** Answers that were late (a task open at the deadline): asked for once, free; whatever is ready is stored. */
  async function sweepLate() {
    load();
    if (typeof serp.poll !== "function" || serp.available?.() === false || typeof store.pendingListTasks !== "function") return 0;
    const tasks = store.pendingListTasks("qualify");
    if (!tasks.length) return 0;
    const at = now();
    const wanted = [];
    for (const t of tasks) {
      const job = jobOf(t.request?.jobId);
      const entry = job?.entries.find((e) => e.n === t.request?.n);
      if (!entry || entry.status === "answered") {
        store.finishListTask(t.taskId);
        continue;
      }
      if (at - t.postedAt > LATE_FOR_MS) {
        store.finishListTask(t.taskId);
        Object.assign(entry, { status: "failed", error: "no answer within 3 days" });
        continue;
      }
      wanted.push({ t, job, entry });
    }
    let read = 0;
    if (wanted.length) {
      const by = new Map(wanted.map((w) => [w.t.taskId, w]));
      try {
        await serp.poll(wanted.map((w) => ({ id: String(w.entry.n), taskId: w.t.taskId, item: w.entry.item ?? requestOf(w.entry) })), { deadline: 0, initialDelayMs: 0 }, (r) => {
          const w = by.get(r.taskId);
          if (!w) return;
          if (r.error && tooLate(r.error)) return; // not ready yet: asked again next time
          take(w.job, w.entry, r);
          read++;
        });
      } catch (e) {
        log.warn?.(`[serp-jobs] late sweep: ${e?.message || e}`);
      }
    }
    for (const j of state.jobs) if (j.status === "waiting") finish(j);
    await flush();
    save();
    return read;
  }

  let timer = null;
  return {
    start,
    quote,
    resume,
    sweepLate,
    flush,
    /** One job as it is now. */
    get(id) {
      load();
      return jobOf(id);
    },
    /** A client's jobs, newest first. */
    list(client) {
      load();
      return state.jobs.filter((j) => !client || j.client === client);
    },
    /** The job that is running or waiting for this client and kind, if any. */
    active(client, kind) {
      load();
      return state.jobs.find((j) => j.client === client && (!kind || j.kind === kind) && (j.status === "running" || j.status === "waiting")) ?? null;
    },
    /** Note which keywords of a qualify job were tracked from it (what was applied, and when), so a second apply reads as done. */
    markApplied(id, applied) {
      const j = jobOf(id);
      if (!j) return null;
      j.applied = [...(j.applied ?? []), { at: now(), ...applied }];
      save();
      return j;
    },
    /** Resolves when the job's background run has ended (tests). */
    idle: (id) => running.get(id) ?? Promise.resolve(),
    /** Every 10 minutes: late answers are read. */
    startSweep({ firstAfterMs = 2 * MINUTE, everyMs = 10 * MINUTE } = {}) {
      setTimeout(() => void sweepLate().catch(() => {}), firstAfterMs).unref?.();
      timer = setInterval(() => void sweepLate().catch(() => {}), everyMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
