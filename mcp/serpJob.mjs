// The tools' side of Google check jobs (server/serpJobs.mjs): plan the checks, start ONE background job on the server, follow it, and turn it
// into the compact table Claude reads. run_serp_check and qualify_keywords both use this, so neither can hang on a long paid check: the job
// runs on the server (it survives a restart and loses no paid answer) and the tool only waits a minute or two for it, then says where it is.
import { rosterKey } from "../src/lib/rank/types.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { toSerpLocation } from "../src/lib/serp/location.ts";
import { LEGACY_SERP_DEPTH, serpCheckCost } from "../src/lib/serp/depth.ts";
import { organicCoordinate, organicPlace, placeFrom, cityNameLabel } from "../src/lib/serp/point.ts";
import { readSerp, mapPackWord } from "../src/lib/rank/serpRead.ts";
import { judgeAll } from "../src/lib/rank/qualify.ts";
import { authedFetch } from "./vaultSource.mjs";
import { QUOTE_HEADERS, confirmHeaders, quoteOf } from "./paidConfirm.mjs";
import { spendSnapshot } from "./tools/health.mjs";

/** A check this recent for the same keyword, location, device and depth is not bought again unless asked. */
export const SERP_FRESH_MS = 12 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Who the client is in a result: its domain, and (for the local pack) its phone and Business Profile name. */
export const whoOf = (p) => ({ domain: projectDomain(p) ?? null, phone: p.business?.telephone ?? null, name: p.business?.gmbName ?? null });

/**
 * The checks a list of keywords needs, from the stored ones. `wanted`: [{ keyword, location?, devices }]. `roster` is the rows used for a
 * keyword's own place and point (a filed keyword has both). A fresh stored check (12 hours, same place and device, at least this deep) is
 * not bought again: it is skipped, or with `reuseFresh` it becomes an entry that carries that check's result.
 * `open`: [{ keyword, location, device }] checks already bought whose answer has not been read yet (a job's late tasks, free to read later): they are
 * skipped, never bought a second time.
 */
export function planChecks({ p, tables, roster, wanted, override, depth, recheck, reuseFresh = false, open = [], checkLocation = null }) {
  const who = whoOf(p);
  const since = Date.now() - SERP_FRESH_MS;
  // Where each keyword is checked from: the client's Check location (city name by default, its ZIP, or the shop pin), or the keyword's own point.
  // With an explicit location (`override`) the keyword is checked by that place, never moved.
  // `checkLocation` ({ mode, zip? }) is a one-run choice that stands in for the client's own setting (a comparison run): nothing is saved.
  const pp = checkLocation ? { ...p, checkLocation } : p;
  const placeFor = (w) => {
    if (override) return null;
    const row = roster.find((k) => rosterKey(k.query) === rosterKey(w.keyword));
    // A keyword that is not on the roster is placed by what it was asked with (its saved or given location), like a tracked one.
    return organicPlace(pp, { ...(row ?? {}), query: w.keyword, location: w.location ?? row?.location });
  };
  const entries = [];
  const skipped = [];
  const groups = new Map();
  const openKeys = new Set(open.map((o) => `${rosterKey(o.keyword)}|${String(o.location ?? "").toLowerCase()}|${o.device}`));
  for (const w of wanted) {
    const loc = override ?? toSerpLocation(w.location);
    if (!loc) {
      skipped.push({ keyword: w.keyword, reason: w.location ? `cannot read the saved location "${w.location}"` : "no location saved: pass location" });
      continue;
    }
    for (const device of w.devices) {
      // Bought already and still on its way (a job that has late answers): asking again would pay for the same check twice, even with `recheck`.
      if (openKeys.has(`${rosterKey(w.keyword)}|${loc.locationName.toLowerCase()}|${device}`)) {
        skipped.push({ keyword: w.keyword, device, reason: `already bought: its answer is still on its way (an earlier job has it open); it is read free when it arrives` });
        continue;
      }
      const fresh = recheck
        ? null
        : (tables.serpCheck || [])
            // A shallower check does not answer a deeper question.
            .filter((c) => c.projectId === p.id && !c.error && c.checkedAt >= since && c.device === device && (c.depth ?? LEGACY_SERP_DEPTH) >= depth && rosterKey(c.keyword) === rosterKey(w.keyword) && (loc.locationCode != null ? c.locationCode === loc.locationCode : (c.locationName || "").toLowerCase() === loc.locationName.toLowerCase()))
            .sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null;
      const place = placeFor(w);
      const pt = place?.point ?? null;
      const from = place ? placeFrom(place) : { kind: "city-name", label: cityNameLabel(loc.locationName) };
      const base = { keyword: w.keyword.trim(), location: loc.locationName, scope: loc.scope, ...(loc.locationCode != null ? { locationCode: loc.locationCode } : {}), device, ...(pt ? { coordinate: organicCoordinate(pt) } : {}), ...(place?.zip ? { zip: place.zip } : {}), from };
      if (fresh) {
        if (reuseFresh) {
          const r = readSerp(fresh.items, who);
          entries.push({ ...base, reuse: { checkId: fresh.id, checkedAt: fresh.checkedAt, result: { position: r.position, page: r.page, depth: r.depth, mapPack: mapPackWord(r.mapPack), inPack: r.mapPack.position != null, packShown: r.mapPack.shown } } });
        } else skipped.push({ keyword: w.keyword, device, reason: `checked here on a ${device === "mobile" ? "phone" : "computer"} to the top ${depth} or deeper in the last 12 hours (pass recheck to buy again)` });
        continue;
      }
      entries.push(base);
      const key = `${loc.locationName}|${device}`;
      if (!groups.has(key)) groups.set(key, { location: loc.locationName, scope: loc.scope, device, keywords: [], checkedFrom: {} });
      const g = groups.get(key);
      g.keywords.push(base.keyword);
      g.checkedFrom[base.keyword] = from.label;
    }
  }
  const count = entries.filter((e) => !e.reuse).length;
  return { entries, skipped, groups: [...groups.values()], count, reused: entries.length - count, costPerCheckUsd: serpCheckCost(depth), estimatedCostUsd: +(count * serpCheckCost(depth)).toFixed(4) };
}

// ---- the job on the server ----------------------------------------------------------------------------------------

async function call(method, pathAndQuery, body, headers = {}) {
  const res = await authedFetch(pathAndQuery, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const out = await res.json().catch(() => null);
  if (!res.ok || out?.ok === false) {
    const e = new Error(out?.message || out?.reason || out?.error || `HTTP ${res.status}${out?.code ? ` (${out.code})` : ""}`);
    e.code = out?.code;
    e.status = res.status;
    throw e;
  }
  return out;
}

/** Start a job on the server. A client that already has one running gets that one back (`already`), never a second purchase. */
export async function startSerpJob(spec, { confirmToken } = {}) {
  const r = await call("POST", `/api/market/serp-jobs/start?client=${encodeURIComponent(spec.client)}`, spec, confirmHeaders(confirmToken));
  return { job: r.job, already: !!r.alreadyRunning };
}
/** The server's signed quote for starting this job (it starts nothing): `{ confirmToken, expiresAt, priceUsd }`, or null. Same spec as startSerpJob. */
export async function quoteSerpJob(spec) {
  return quoteOf(await call("POST", `/api/market/serp-jobs/start?client=${encodeURIComponent(spec.client)}`, spec, QUOTE_HEADERS).catch(() => null));
}
export async function readSerpJob(id) {
  return (await call("GET", `/api/market/serp-jobs?job=${encodeURIComponent(id)}`)).job;
}
/** The checks a client's waiting jobs have bought and not had answered yet, for planChecks (`open`). Never throws: no list is no skip. */
export async function openChecksOf(client) {
  try {
    return (await listSerpJobs(client))
      .filter((j) => j.status === "waiting" || j.status === "running")
      .flatMap((j) => (j.entries ?? []).filter((e) => e.status === "posted").map((e) => ({ keyword: e.keyword, location: e.location, device: e.device })));
  } catch {
    return [];
  }
}
export async function listSerpJobs(client) {
  return (await call("GET", `/api/market/serp-jobs?client=${encodeURIComponent(client)}`)).jobs;
}
export async function markJobApplied(job, keywords, by = "claude") {
  return (await call("POST", "/api/market/serp-jobs/applied", { job, keywords, by })).job;
}

/** How far a job is: the checks bought, answered, failed, and still waiting. Reused answers cost nothing and are not counted as bought. */
export function progressOf(job) {
  const e = job.entries ?? [];
  const n = (s) => e.filter((x) => x.status === s).length;
  const bought = e.filter((x) => x.status !== "reused").length;
  const answered = n("answered");
  const failed = n("failed");
  return { bought, answered, failed, reused: n("reused"), open: bought - answered - failed, posted: n("posted"), queued: n("queued") + n("posting") };
}
/** Settled: every check is answered or failed. (A job "waiting" on late answers is not settled: they are collected later, free.) */
export const settled = (job) => progressOf(job).open === 0;

/** Poll the job until it settles or `waitMs` passes. Never throws for a slow job: the caller says where it is. */
export async function waitForJob(id, waitMs, { every = 2500 } = {}) {
  const until = Date.now() + waitMs;
  let job = await readSerpJob(id);
  while (!settled(job) && Date.now() < until) {
    await sleep(Math.min(every, Math.max(200, until - Date.now())));
    job = await readSerpJob(id);
  }
  return job;
}

// ---- the tables Claude reads --------------------------------------------------------------------------------------

/** Every entry of a job as a qualify cell (keyword, place, device, what came back). */
export function cellsOf(job) {
  return (job.entries ?? []).map((e) => ({
    keyword: e.keyword,
    location: e.location,
    device: e.device,
    status: e.status === "answered" || e.status === "reused" ? e.status : e.status === "failed" ? "failed" : "pending",
    ...(e.result ? { position: e.result.position, page: e.result.page, mapPack: e.result.mapPack, inPack: !!e.result.inPack, depth: e.result.depth } : {}),
    ...(e.error ? { error: e.error } : {}),
  }));
}

const pathOf = (u) => {
  if (!u) return null;
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};

/** The compact result table of a job: one row per keyword and device, in plain columns. Pages are paths (the domain is the client's). */
export function resultTable(job, { rule } = {}) {
  const cells = cellsOf(job);
  const verdicts = rule ? new Map(judgeAll(cells, rule).map((v) => [`${v.keyword.toLowerCase()}|${v.location.toLowerCase()}`, v])) : null;
  const rows = cells.map((c) => {
    const v = verdicts?.get(`${c.keyword.toLowerCase()}|${c.location.toLowerCase()}`);
    const where = c.status === "failed" ? "failed" : c.status === "pending" ? "pending" : c.position != null ? c.position : `not in top ${job.depth}`;
    return [c.keyword, c.device === "mobile" ? "phone" : "computer", where, pathOf(c.page), c.mapPack ?? null, ...(v ? [v.pass === true ? "pass" : v.pass === false ? "fail" : "open"] : [])];
  });
  return { columns: ["keyword", "device", "position", "page", "mapPack", ...(rule ? ["verdict"] : [])], rows };
}

// ---- what a paid run says before and after --------------------------------------------------------------------------

const usd = (n) => `$${(+n || 0).toFixed(4).replace(/0{1,2}$/, "")}`;

/** Refuse a run the server could not make: no DataForSEO key, or more than today's ceiling has left. Reads only. */
export async function assertCanSpend(costUsd) {
  const spend = await spendSnapshot();
  const d = spend.dataforseo;
  if (!d.keySet) throw new Error("There is no DataForSEO key on the server (the user saves it in the app), so nothing can run.");
  if (costUsd > d.leftUsd) throw new Error(`This would cost about ${usd(costUsd)} and only ${usd(d.leftUsd)} is left of today's ${usd(d.ceilingUsd)} DataForSEO ceiling. Nothing was run.`);
  return d;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** run_serp_check's answer for a job: where it is, and the checks that are in, as the tool always listed them. */
export function serpJobReport(job, p) {
  const pr = progressOf(job);
  const results = (job.entries ?? [])
    .filter((e) => e.status === "answered" || e.status === "failed")
    .map((e) => ({
      keyword: e.keyword,
      location: e.location,
      device: e.device,
      ...(e.status === "failed" ? { error: e.error } : { position: e.result.position, url: e.result.page, ...(e.result.position == null ? { organic: e.result.depth ? `not in top ${e.result.depth}` : "no organic results" } : {}), localPack: e.result.mapPack }),
    }));
  const done = settled(job);
  return {
    jobId: job.id,
    status: done ? "done" : "running",
    progress: { checks: pr.bought, answered: pr.answered, failed: pr.failed, waiting: pr.open },
    summary: done
      ? `Ran ${plural(pr.answered + pr.failed, "SERP check", "SERP checks")}${pr.failed ? `; ${pr.failed} failed` : ""}. Saved to SERP Explorer.`
      : `Still running on the server: ${pr.answered} of ${pr.bought} answered (Google's standard queue usually answers in 1-5 minutes). Every task is paid for and written down, so nothing is lost if this stops waiting or the server restarts: read it again with run_serp_check { project, jobId: "${job.id}" }.`,
    dryRun: false,
    wrote: pr.answered + pr.failed > 0,
    results,
    ...(job.error ? { errors: [job.error] } : {}),
  };
}
