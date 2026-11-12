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
// The app's own "Check now" / "Check again" / "Check deeper" run here too (source "person", src/lib/serp/serpCheck.ts): the page only starts the job and
// follows it. Before (2026-11-03, 407 Sunset Customs) the page held the task, so a reload, a closed tab or a stopped companion job lost an answer that was
// already paid for. Now closing the page changes nothing: the job, its task ids and its answers live here.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { compactSerpItems, serpCheckCost } from "../src/lib/serp/depth.ts";
import { readSerp, mapPackWord } from "../src/lib/rank/serpRead.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { runScope, withDfsContext } from "./dfsClient.mjs";
import { canonical } from "./paidConfirm.mjs";
import { cityNameLabel } from "../src/lib/serp/point.ts";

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
    ...(proof.costUsd != null ? { costUsd: proof.costUsd } : {}),
  };
}

const tooLate = (e) => /timed out/i.test(String(e ?? ""));
/**
 * "Task Not Found" that went on past the provider's grace window. DataForSEO answers that for a while after a post when its queue is busy
 * (2026-11-02: 42 paid checks written off that way), and the answer is still there, free, for 30 days: so it is kept open like a late task,
 * not finished, until LATE_FOR_MS.
 */
const notFoundYet = (e) => /not found/i.test(String(e ?? ""));
/** One check as the jobs compare them: keyword (the roster's spelling), place and device. */
const openKey = (keyword, location, device) => `${rosterKey(String(keyword ?? ""))}|${String(location ?? "").toLowerCase()}|${device}`;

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
    if (flushing) return flushing;
    if (!vaultQueue.length) return Promise.resolve();
    flushing = (async () => {
      // A first await before anything can end the function: its `finally` would otherwise run before `flushing` is assigned, and leave a finished
      // promise in `flushing` for good (every later flush would return it and write nothing).
      await Promise.resolve();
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
    if (r.error && (tooLate(r.error) || (notFoundYet(r.error) && taskId))) {
      // Posted (paid for) and still open at the deadline (or "not found" for now): kept as it is, read later by the sweep. Not a result, and not "not found".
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
      ...(entry.from ? { checkedFrom: fromOfEntry(entry, r.proof?.sent) } : {}),
      ...(taskId ? { taskId } : {}),
      ...(r.error ? { error: String(r.error) } : {}),
      // A check a person started in the app is theirs: it must not wear Claude's badge.
      ...(job.source === "person" ? {} : { createdBy: actor }),
    };
    try {
      // The market store reads where a check was run from out of `askedLocation.from`; a flat `askedLocation` (the proof) would hide `checkedFrom`, so
      // a pin check was stored as "city center" and the next scheduled pass reported a false change of origin.
      store.addCheck(entry.from ? { ...row, askedLocation: { ...(row.askedLocation ?? {}), from: row.checkedFrom } } : row, job.source === "person" ? "manual" : "claude", job.stoppedReason ? { suspect: job.stoppedReason } : {});
    } catch (e) {
      log.warn?.(`[serp-jobs] a check could not be stored in the market store: ${e?.message || e}`);
    }
    if (job.stoppedReason) row.suspect = job.stoppedReason;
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
  /** A ZIP entry is asked by the ZIP's location; the location list turns it into its code, or back into the city (zipFallback) when it has no such ZIP. */
  const placeOf = (entry) =>
    entry.coordinate
      ? { locationCoordinate: entry.coordinate }
      : entry.zip
        ? { locationName: entry.zip.locationName, zip: entry.zip.zip, zipFallback: entry.locationCode != null ? { locationCode: entry.locationCode, locationName: entry.location } : { locationName: entry.location } }
        : entry.locationCode != null
          ? { locationCode: entry.locationCode }
          : { locationName: entry.location };
  /** The "checked from" note an entry is stored with: a ZIP check the list could not place was asked by the city, and says so. */
  const fromOfEntry = (entry, sent) => (entry.from?.kind === "zip" && sent?.placeFallback ? { kind: "city-name", label: cityNameLabel(entry.location), fellBackFrom: "zip" } : entry.from);
  const requestOf = (entry) => ({
    id: String(entry.n),
    keyword: entry.keyword,
    ...placeOf(entry),
    device: entry.device,
    depth: entry.depth ?? undefined,
  });

  /** What an entry asked, as the ledger keeps it. */
  const askOf = (job, e) => ({ keyword: e.keyword, locationName: e.location, locationScope: e.scope, ...(e.locationCode != null ? { locationCode: e.locationCode } : {}), device: e.device, depth: job.depth, ...(e.from ? { from: e.from } : {}), item: requestOf(e) });

  async function runJob(job) {
    if (job.stoppedReason) return;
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
    if (job.stoppedReason) return;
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
              // `ask`: what was asked, so the answer can still be stored if the job itself has dropped out of the state file (it keeps 40 jobs).
              store.addListTask?.({ taskId: t.taskId, kind: "qualify", project: job.client, postedAt, request: { jobId: job.id, n: e.n, ask: askOf(job, e), ...(job.source === "person" ? { source: "person" } : {}), ...(job.who?.domain ? { domain: job.who.domain } : {}) } });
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
    if (job.stoppedReason) { save(); return; }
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
    const entriesHash = crypto.createHash("sha256").update(canonical(entries.map((e) => [e.keyword, e.location ?? "", e.device ?? "", e.coordinate ?? "", e.zip?.zip ?? "", e.scope ?? "", e.locationCode ?? null, !!e.reuse]))).digest("base64url");
    return { costUsd: +(buying * serpCheckCost(depth)).toFixed(6), buying, params: { client: String(spec.client || ""), kind, depth, entries: entriesHash } };
  }

  /** Start (or, when the client already has a job running, return that one) a job. Nothing is posted before the spend ceiling says yes. */
  async function start(spec) {
    load();
    const client = String(spec.client || "");
    if (!client) throw Object.assign(new Error("client is required"), { status: 400 });
    const kind = spec.kind === "qualify" ? "qualify" : "check";
    const person = spec.source === "person";
    const depth = Math.max(10, Math.min(100, Math.round(Number(spec.depth) / 10) * 10 || 20));
    // A job with late answers is "waiting", not "running": a second call for the same checks used to buy every one of them again while the
    // first job's answers were still on their way (free to read). A waiting job counts as live when the new list asks for one of the checks it
    // still has open; a different list is not held up behind it.
    const openKeys = (j) => new Set(j.entries.filter((x) => x.status === "posted").map((x) => openKey(x.keyword, x.location, x.device)));
    const wanted = (Array.isArray(spec.entries) ? spec.entries : []).filter((e) => !e.reuse).map((e) => openKey(e.keyword, e.location, e.device === "mobile" ? "mobile" : "desktop"));
    // Claude's tools hold one running job per client (a tool that timed out and asks again gets it). A person in the app can have several going (Check
    // again on one keyword while Check deeper waits on another): only a job that already has one of the same checks open, at least as deep, is joined.
    const openNow = (j) => new Set(j.entries.filter((x) => x.status === "posted" || x.status === "queued" || x.status === "posting").map((x) => openKey(x.keyword, x.location, x.device)));
    const live = state.jobs.find((j) => j.client === client && j.status === "running" && j.kind === kind && (!person || (j.depth >= depth && wanted.some((w) => openNow(j).has(w)))));
    if (live) return { job: live, already: true };
    const waiting = state.jobs.find((j) => j.client === client && j.status === "waiting" && j.kind === kind && j.depth >= depth && wanted.some((w) => openKeys(j).has(w)));
    if (waiting) return { job: waiting, already: true };
    const entries = (Array.isArray(spec.entries) ? spec.entries : []).slice(0, 2000).map((e, n) => {
      const base = { n, keyword: String(e.keyword), location: String(e.location ?? ""), scope: e.scope === "state" || e.scope === "national" ? e.scope : "local", ...(e.locationCode != null ? { locationCode: e.locationCode } : {}), device: e.device === "mobile" ? "mobile" : "desktop", ...(e.coordinate ? { coordinate: String(e.coordinate) } : {}), ...(e.zip?.zip && e.zip?.locationName ? { zip: { zip: String(e.zip.zip), locationName: String(e.zip.locationName) } } : {}), ...(e.from ? { from: e.from } : {}) };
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

  /**
   * Answers that are in the market store but never reached the vault (the vault was down, four saves in a row were refused, or the server stopped
   * before the queue was written): the entry says `vaultPending` in the state file, but the queue itself lives in memory and is gone after a restart,
   * so SERP Explorer never showed a check that was paid for. The row is made again from the stored check and queued.
   */
  function requeueVaultRows() {
    const queued = new Set(vaultQueue.map((b) => b.entry));
    let n = 0;
    for (const job of state.jobs) {
      for (const e of job.entries) {
        if (!e.vaultPending || e.inVault || !e.checkId || queued.has(e)) continue;
        const c = store.checkRow?.(e.checkId, 100);
        if (!c) continue;
        const items = c.items ?? [];
        const { from, ...asked } = c.askedLocation ?? {};
        const row = {
          id: e.checkId,
          projectId: job.client,
          keyword: e.keyword,
          locationScope: e.scope,
          ...(e.locationCode != null ? { locationCode: e.locationCode } : {}),
          locationName: e.location,
          device: e.device,
          checkedAt: c.checkedAt,
          items: compactSerpItems(items, job.who?.domain || undefined),
          itemTypes: [...new Set(items.map((i) => i.type))],
          depth: job.depth,
          ...(c.checkUrl ? { checkUrl: c.checkUrl } : {}),
          ...(Object.keys(asked).length ? { askedLocation: asked } : {}),
          ...(c.usedLocation ? { usedLocation: c.usedLocation } : {}),
          ...(c.seDomain ? { seDomain: c.seDomain } : {}),
          ...(c.resultsCount != null ? { resultsCount: c.resultsCount } : {}),
          ...(e.from ? { checkedFrom: fromOfEntry(e, asked) } : {}),
          ...(c.taskId ? { taskId: c.taskId } : {}),
          ...(c.error ? { error: c.error } : {}),
          ...(job.source === "person" ? {} : { createdBy: actor }),
        };
        vaultQueue.push({ row, entry: e });
        n++;
      }
    }
    return n;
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
    const requeued = requeueVaultRows();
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
    // Not awaited: a vault that is down must not hold the server's start. flush() keeps what it cannot write queued for the next one.
    if (requeued) void flush();
    return { resumed: picked, ...(requeued ? { vaultRequeued: requeued } : {}) };
  }

  /** Answers that were late (a task open at the deadline): asked for once, free; whatever is ready is stored. */
  async function sweepLate() {
    load();
    // Answers stored but not yet in the vault (it was down, or four saves in a row were refused): tried again on every sweep, not only when a job
    // or a restart happens to flush. Before, a Check again whose vault write failed left SERP Explorer on the old check until the next deploy.
    requeueVaultRows();
    await flush();
    if (typeof serp.poll !== "function" || serp.available?.() === false || typeof store.pendingListTasks !== "function") return 0;
    const tasks = store.pendingListTasks("qualify");
    if (!tasks.length) return 0;
    const at = now();
    const wanted = [];
    const orphans = [];
    for (const t of tasks) {
      const job = jobOf(t.request?.jobId);
      const entry = job?.entries.find((e) => e.n === t.request?.n);
      if (entry?.status === "answered") {
        store.finishListTask(t.taskId);
        continue;
      }
      // The job has dropped out of the state file (it keeps the last 40): the task is NOT finished, its answer is still there, free, for 30
      // days. It stays pending until the same limit as any late task, and is read from what the ledger kept of the ask.
      if (at - t.postedAt > LATE_FOR_MS) {
        store.finishListTask(t.taskId);
        if (entry) Object.assign(entry, { status: "failed", error: "no answer within 3 days" });
        continue;
      }
      if (!entry) {
        if (t.request?.ask?.item) orphans.push(t);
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
    if (orphans.length) {
      const by = new Map(orphans.map((t) => [t.taskId, t]));
      try {
        await serp.poll(orphans.map((t) => ({ id: String(t.request.n), taskId: t.taskId, item: t.request.ask.item })), { deadline: 0, initialDelayMs: 0 }, (r) => {
          const t = by.get(r.taskId);
          if (!t) return;
          if (r.error && (tooLate(r.error) || notFoundYet(r.error))) return; // not ready yet: asked again next time
          const a = t.request.ask;
          // Stored in the market store under the id the job would have used (once: the same answer twice is a no-op). No vault row: the job's own
          // state, which says which client's SERP Explorer row it was, is gone.
          try {
            store.addCheck({ id: `${t.request.jobId}|${t.request.n}`, projectId: t.project, keyword: a.keyword, locationScope: a.locationScope, ...(a.locationCode != null ? { locationCode: a.locationCode } : {}), locationName: a.locationName, device: a.device, checkedAt: r.checkedAt || t.postedAt, items: r.items ?? [], itemTypes: r.itemTypes ?? [], depth: a.depth, ...(r.proof ? { proof: r.proof } : {}), ...(a.from ? { checkedFrom: a.from } : {}), taskId: t.taskId, ...(r.error ? { error: String(r.error) } : {}) }, t.request?.source === "person" ? "manual" : "claude");
          } catch (e) {
            log.warn?.(`[serp-jobs] an answer for a job no longer kept could not be stored: ${e?.message || e}`);
            return;
          }
          store.finishListTask(t.taskId);
          // And the vault row SERP Explorer reads (it used to be market store only: positions_table showed the check, SERP Explorer never did).
          const items = r.items ?? [];
          vaultQueue.push({
            row: {
              id: `${t.request.jobId}|${t.request.n}`,
              projectId: t.project,
              keyword: a.keyword,
              locationScope: a.locationScope,
              ...(a.locationCode != null ? { locationCode: a.locationCode } : {}),
              locationName: a.locationName,
              device: a.device,
              checkedAt: r.checkedAt || t.postedAt,
              items: compactSerpItems(items, t.request.domain || undefined),
              itemTypes: r.itemTypes ?? [],
              depth: a.depth,
              ...proofRow(r.proof),
              ...(a.from ? { checkedFrom: a.from } : {}),
              taskId: t.taskId,
              ...(r.error ? { error: String(r.error) } : {}),
              ...(t.request?.source === "person" ? {} : { createdBy: actor }),
            },
            entry: {},
          });
          read++;
        });
      } catch (e) {
        log.warn?.(`[serp-jobs] late sweep (jobs no longer kept): ${e?.message || e}`);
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
    setAside(id, reason) {
      load();
      const j = jobOf(id);
      if (!j) return null;
      j.stoppedReason = String(reason).slice(0, 500);
      j.status = "stopped";
      j.stoppedAt = now();
      for (const e of j.entries) if (e.status === "queued") e.status = "cancelled";
      save();
      return j;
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
