// DataForSEO — Google Organic SERP Advanced provider.
//
// Two consumers share the same request/poll plumbing against ONE endpoint
// family (`serp/google/organic/{task_post,task_get/advanced,live/advanced}`):
//   • indexCheck — is a page indexed? via a `site:<url>` query, narrowed to a
//     match/no-match verdict (see verify.ts).
//   • serpCheck  — real keyword SERP pull for the SERP Tracker feature. Google
//     Organic Advanced embeds `local_pack` as one of the returned item types
//     automatically whenever Google's real SERP shows one for that keyword+
//     location — no separate Maps/Local Finder endpoint call needed to get a
//     local-pack snapshot alongside organic rank. "Local" vs "state-level" is
//     just which location_code/location_name the caller passes in; there is
//     no different call shape for either.
//
// Two modes, shared by both consumers:
//   • standard — POST a task, poll task_get/advanced until it is ready (cheaper)
//   • live     — POST to live/advanced and read results in the same response
//
// We cannot test against the real API here, so every field access is guarded
// against DataForSEO's envelope shape (status_code / tasks[] / result[] / items[]).
// Request/response handling follows the DataForSEO v3 docs.

import { normalizeUrl } from "../checks.mjs";
import { safeFetch } from "../net.mjs";
import { createLocationBook } from "./locations.mjs";
import { dfsFetch } from "../../server/dfsClient.mjs";

const LIVE_BASE = "https://api.dataforseo.com";
const SANDBOX_BASE = "https://sandbox.dataforseo.com";
/**
 * DATAFORSEO_SANDBOX=1 points EVERY call at DataForSEO's free sandbox (same request and response shape, dummy
 * data): tests and UI checks run on it, never on the paid API. One place, read at call time.
 */
export function sandboxOn(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.DATAFORSEO_SANDBOX ?? "").trim());
}
export function dataforseoBase(env = process.env) {
  // A fake DataForSEO on this machine, for tests and UI checks. Only a local address is accepted, so a stray setting can
  // never send the account's login anywhere else.
  const local = String(env.DATAFORSEO_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/.test(local)) return local;
  return sandboxOn(env) ? SANDBOX_BASE : LIVE_BASE;
}
const DEFAULT_LOCATION = "United States";
const DEFAULT_LANGUAGE = "en";
const POLL_DELAY_MS = 5000;
// Standard-mode turnaround is ~5 min average, guaranteed within 45 — the old
// 60s-per-item budget timed out on virtually every queued task and discarded
// the PAID task ids. One wall-clock deadline covers the whole batch: once the
// queue catches up, later items resolve on their first poll.
// This is the wait for a caller that has someone waiting on the answer (SERP Explorer's "Check now", a job for Claude). The scheduler
// does NOT wait this long: it passes `deadlineMs` (a share of one pass's wait) and reads whatever is still open on a later pass, free.
const BATCH_DEADLINE_MS = 45 * 60 * 1000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeader(login, password) {
  return "Basic " + Buffer.from(`${login}:${password}`).toString("base64");
}

async function dfsRequest(path, method, auth, body, signal) {
  // Through the one wrapper (server/dfsClient.mjs): a paid call is also written to the spend ledger; it behaves as fetch does.
  const res = await dfsFetch(dataforseoBase() + path, {
    method,
    headers: {
      authorization: auth,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* fall through — handled by guards below */
  }
  if (!res.ok) {
    const msg = json?.status_message || `HTTP ${res.status}`;
    throw new Error(`DataForSEO ${path} failed: ${msg}`);
  }
  // DataForSEO returns HTTP 200 for almost everything — account problems
  // (40210 insufficient funds, 40202 rate limit, 40203 cost limit, 40201
  // paused, …) arrive in the TOP-LEVEL envelope. Surface them as real errors
  // instead of the useless "returned no task id".
  const top = json?.status_code;
  if (typeof top === "number" && top >= 40000) {
    throw new Error(`DataForSEO ${path} failed: ${json?.status_message || `status ${top}`}`);
  }
  return json || {};
}

/** Pull the organic items array out of a task object, defensively. */
function organicItems(task) {
  const items = task?.result?.[0]?.items;
  return Array.isArray(items) ? items : [];
}

/**
 * The spot and radius Google was really given, read out of DataForSEO's `check_url` (its `uule` carries a point and a radius in metres), or null
 * (a check_url that names a place instead, or none). This is the one place DataForSEO shows where it ran a coordinate or a city check:
 * the `location_code` it echoes on a coordinate task is the country (2840).
 */
export function uulePoint(checkUrl) {
  try {
    const raw = new URL(String(checkUrl)).searchParams.get("uule");
    const m = raw && /^[a-z]\+(.+)$/i.exec(raw.replace(/ /g, "+"));
    if (!m) return null;
    const text = Buffer.from(m[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const lat = /latitude_e7:\s*(-?\d+)/.exec(text);
    const lng = /longitude_e7:\s*(-?\d+)/.exec(text);
    const rad = /radius:\s*(\d+)/.exec(text);
    if (!lat || !lng) return null;
    return { lat: Number(lat[1]) / 1e7, lng: Number(lng[1]) / 1e7, ...(rad ? { radiusM: Number(rad[1]) } : {}) };
  } catch {
    return null;
  }
}

/**
 * What a task says about how it was run (the proof, kept with every check): where DataForSEO says it ran it, the
 * Google URL with the same settings to open and compare, how many results Google reported, and what was asked, as
 * the task `data` echoes it. Read defensively: every field may be missing (a sandbox answer, an old task).
 */
export function taskProof(task) {
  const r0 = task?.result?.[0] ?? {};
  const data = task?.data && typeof task.data === "object" ? task.data : {};
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const asked = clean({
    locationCode: typeof data.location_code === "number" ? data.location_code : undefined,
    locationName: typeof data.location_name === "string" ? data.location_name : undefined,
    locationCoordinate: typeof data.location_coordinate === "string" ? data.location_coordinate : undefined,
    languageCode: typeof data.language_code === "string" ? data.language_code : undefined,
    device: typeof data.device === "string" ? data.device : undefined,
    seDomain: typeof data.se_domain === "string" ? data.se_domain : undefined,
    depth: typeof data.depth === "number" ? data.depth : undefined,
  });
  const used = clean({
    locationCode: typeof r0.location_code === "number" ? r0.location_code : undefined,
    languageCode: typeof r0.language_code === "string" ? r0.language_code : undefined,
    seDomain: typeof r0.se_domain === "string" ? r0.se_domain : undefined,
    // The spot and radius Google was given (from check_url): what the check really ran from.
    point: typeof r0.check_url === "string" ? (uulePoint(r0.check_url) ?? undefined) : undefined,
  });
  return clean({
    checkUrl: typeof r0.check_url === "string" ? r0.check_url : undefined,
    resultsCount: typeof r0.se_results_count === "number" ? r0.se_results_count : undefined,
    datetime: typeof r0.datetime === "string" ? r0.datetime : undefined,
    seDomain: used.seDomain ?? asked.seDomain,
    asked: Object.keys(asked).length ? asked : undefined,
    used: Object.keys(used).length ? used : undefined,
    // What DataForSEO charged for this task, as it says (a live call's own cost; a task_get answer is free and says 0, so the
    // standard path adds the task_post's cost instead).
    costUsd: typeof task?.cost === "number" && task.cost > 0 ? task.cost : undefined,
  });
}

// --- shared request + poll plumbing -----------------------------------------
//
// Both consumers POST an array of task objects (built by their own
// `payloadFn`) and turn each task's outcome into their own result shape (via
// `resultBuilder(item, items, error)` — exactly one of `items` (an array,
// possibly empty) or `error` (a string) is defined per call).

// A freshly-posted task isn't always immediately queryable via task_get —
// DataForSEO's write (task_post) and read (task_get) paths can lag by a few
// seconds. Polling at t=0 can get back a literal "Task Not Found" that has
// nothing to do with the task being invalid — it just hasn't propagated yet.
// Confirmed live (2026-08-10): a real task_post succeeded (valid id returned)
// and the very first task_get call immediately after threw "Task Not Found."
// Treat that specific message as transient for a grace window, same as the
// documented pending status codes, instead of failing fast on it.
// DataForSEO answers "Task Not Found" for a while after a post when its queue is busy: 2 minutes failed paid checks that were simply slow
// (42 on 2026-11-02, 16 of AO Detail's held back a week after three in a row).
const NOT_FOUND_GRACE_MS = 15 * 60 * 1000;

/** Poll one task until ready or the batch deadline passes. Returns organic
 *  items, [] for "no results", or throws on a real failure/timeout.
 *
 *  `initialDelay` is for the FIRST task of a batch only. Every task used to
 *  wait POLL_DELAY_MS before its first poll, one after another, so a batch of
 *  100 tasks that were all long since ready still took 100 × 5 s = 8+ minutes
 *  — and against one 45-minute deadline per batch, a slow queue timed out the
 *  tail of the batch: tasks already paid for, reported as failures, and (for
 *  serp-check) only recoverable by buying them again. */
async function pollTaskItems(id, auth, deadline, { initialDelay = true, signal, family = "organic" } = {}) {
  // Give DataForSEO a moment to make the task queryable before asking at all
  // — the first real progress rarely happens in under a few seconds anyway,
  // so this costs nothing and avoids the race entirely in the common case.
  if (initialDelay) await sleep(POLL_DELAY_MS);
  let notFoundSince = 0;
  let lastReadError = "";
  // Always asks at least ONCE, even when the deadline has already passed: a caller that has used up its wait still gets an answer that is
  // already there (a pass that ran out of time used to give up on tasks that were long since ready, without looking).
  for (let first = true; first || Date.now() < deadline; first = false) {
    if (signal?.aborted) throw new Error("Cancelled");
    let json;
    try {
      json = await dfsRequest(`/v3/serp/google/${family}/task_get/advanced/${id}`, "GET", auth, undefined, signal);
    } catch (e) {
      // A read that failed (a 5xx, a 429, a dropped connection) says nothing about the task, which is paid for and still there: asked again. It
      // used to throw, was stored as an errored check, and the answer was never read (the ledger entry closed). Only a task still unreadable at
      // the deadline ends as "Timed out", which the late sweeps keep open and read again.
      if (signal?.aborted) throw e;
      lastReadError = String(e?.message || e);
      if (Date.now() >= deadline) break;
      await sleep(POLL_DELAY_MS);
      continue;
    }
    const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
    const code = task?.status_code;
    // 20000 = ok/ready. 40102 = "No Search Results" — a definitive empty
    // answer for the query, not an error.
    if (code === 20000) return { items: organicItems(task), proof: taskProof(task) };
    if (code === 40102) return { items: [], proof: taskProof(task) };
    // Pending states → keep polling: 20100 created, 40601 handed (pre-queue),
    // 40602 in queue.
    const isPending = code === 20100 || code === 40601 || code === 40602;
    const isNotFoundYet = !isPending && /not found/i.test(task?.status_message || "");
    if (isNotFoundYet) {
      notFoundSince ||= Date.now();
      if (Date.now() - notFoundSince > NOT_FOUND_GRACE_MS) {
        throw new Error(`${task.status_message} (persisted past the ${NOT_FOUND_GRACE_MS / 1000}s grace window)`);
      }
    } else if (!isPending && code) {
      throw new Error(task?.status_message || `task_get status ${code}`);
    }
    if (Date.now() >= deadline) break; // no wait left: it was asked once, and it is not ready
    await sleep(POLL_DELAY_MS);
  }
  throw new Error(`Timed out waiting for DataForSEO task ${id} — it stays retrievable (free) for 30 days${lastReadError ? ` (the last read failed: ${lastReadError.slice(0, 120)})` : ""}`);
}

async function liveBatch(batch, auth, payloadFn, resultBuilder, signal, family = "organic") {
  const body = batch.map(payloadFn);
  const json = await dfsRequest(`/v3/serp/google/${family}/live/advanced`, "POST", auth, body, signal);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  return batch.map((it, i) => {
    const task = tasks[i];
    // The task id travels with a result (a screenshot of that very SERP can be asked for within 30 days).
    const withId = (r) => (task?.id ? { ...r, taskId: task.id } : r);
    // 40102 "No Search Results" IS a valid answer (e.g. a site: query on an
    // unindexed page, or a keyword with no results at that location) — record
    // it as an empty result, never an error (an error would be re-billed on
    // every subsequent run).
    if (task?.status_code === 40102) return withId(resultBuilder(it, [], undefined, taskProof(task)));
    if (!task || (task.status_code && task.status_code >= 40000)) {
      return resultBuilder(it, undefined, task?.status_message || "No task result returned");
    }
    return withId(resultBuilder(it, organicItems(task), undefined, taskProof(task)));
  });
}

/**
 * Did DataForSEO take this task? Only 20100 ("Task Created") is a task; any other status is a refusal and is not billed. A reply with no
 * status at all but an id is given the benefit of the doubt (it may have been taken and paid for: losing its id would lose the answer).
 */
const taskAccepted = (t) => (typeof t?.status_code === "number" ? t.status_code === 20100 && !!t.id : !!t?.id);
const notAcceptedMessage = (t) => (t?.id || t?.status_code ? `DataForSEO did not accept the task (${t.status_code ?? "no status"}${t.status_message ? `: ${t.status_message}` : ""})` : t?.status_message || "DataForSEO returned no task id");

async function standardBatch(batch, auth, payloadFn, resultBuilder, signal, family = "organic", hooks = {}) {
  const body = batch.map(payloadFn);
  const json = await dfsRequest(`/v3/serp/google/${family}/task_post`, "POST", auth, body, signal);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  // Paid the moment it is posted: the caller writes each task id down NOW, so a dropped connection, a timeout or a restart while
  // waiting never loses an answer it paid for (it is read later, free, by id). A task DataForSEO REFUSED (a bad field: 40501) is not a
  // task and is not written down: it is an error at once, with DataForSEO's own words (it used to be polled as "Task Not Found" for 15
  // minutes, one task after another, holding every task behind it).
  if (hooks.onPosted) {
    try {
      await hooks.onPosted(batch.map((it, i) => ({ id: it.id, taskId: taskAccepted(tasks[i]) ? tasks[i].id : null })).filter((x) => x.taskId));
    } catch {
      /* writing it down failed: the answers still come back below */
    }
  }
  // `hooks.deadlineMs`: how much longer this caller will wait for the whole batch (the scheduler's share of one pass's wait); the default
  // is the 45 minutes DataForSEO guarantees. 0 = ask each task once and leave the rest for later.
  const wait = typeof hooks.deadlineMs === "number" ? Math.max(0, hooks.deadlineMs) : BATCH_DEADLINE_MS;
  const deadline = Date.now() + wait;
  const out = [];
  let waited = false;
  for (let i = 0; i < batch.length; i++) {
    const it = batch[i];
    const id = taskAccepted(tasks[i]) ? tasks[i].id : null;
    if (!id) {
      out.push(resultBuilder(it, undefined, notAcceptedMessage(tasks[i])));
      // Reported like any other answer (the caller counts and stores it).
      if (hooks.onItem) {
        try {
          await hooks.onItem(out[out.length - 1]);
        } catch {
          /* the caller's trouble: the result is still returned */
        }
      }
      continue;
    }
    // The task id travels with the result, success or not: a task that timed
    // out here is paid for and stays fetchable, free, for 30 days — but only
    // by someone who still knows its id.
    // Posting is what is billed: the task_post answer says what each task cost.
    const postCost = typeof tasks[i]?.cost === "number" && tasks[i].cost > 0 ? tasks[i].cost : undefined;
    try {
      // No wait left: no initial pause either (it would add 5 s per group for nothing).
      const got = await pollTaskItems(id, auth, deadline, { initialDelay: !waited && Date.now() < deadline, signal, family });
      out.push({ ...resultBuilder(it, got.items, undefined, postCost != null ? { ...(got.proof ?? {}), costUsd: postCost } : got.proof), taskId: id });
    } catch (e) {
      out.push({ ...resultBuilder(it, undefined, e?.message || e), taskId: id });
    }
    // Each answer as it arrives (not at the end of the batch of 100): the caller stores it and shows progress.
    if (hooks.onItem) {
      try {
        await hooks.onItem(out[out.length - 1]);
      } catch {
        /* the caller's trouble: the result is still returned */
      }
    }
    waited = true;
  }
  return out;
}

/** `onResult`, if given, fires as each answer is read (queue mode) or as each batch finishes (live mode) — callers use it to stream
 *  progress (job.done/job.results). Every result is reported exactly once. */
async function runBatched(items, auth, mode, payloadFn, resultBuilder, onErrorResult, onResult, signal, family = "organic", hooks = {}) {
  const results = [];
  // Each answer is reported the moment it is read, not when its whole batch is back (2026-10-16: SERP Explorer's bar sat on "0/35"
  // for minutes, then jumped to done). The end-of-batch loop below then reports only what was not reported already.
  const streamed = new Set();
  const itemHooks = {
    ...hooks,
    onItem: async (r) => {
      streamed.add(r);
      onResult?.(r);
      if (hooks.onItem) await hooks.onItem(r);
    },
  };
  for (let i = 0; i < items.length; i += 100) {
    // Between batches is where a cancel stops the spending: each batch is one
    // paid POST, and nothing after an abort should be posted.
    if (signal?.aborted) break;
    const batch = items.slice(i, i + 100);
    let batchResults;
    try {
      batchResults =
        mode === "live"
          ? await liveBatch(batch, auth, payloadFn, resultBuilder, signal, family)
          : await standardBatch(batch, auth, payloadFn, resultBuilder, signal, family, itemHooks);
    } catch (e) {
      // A batch-level failure (auth, network) is reported per item so the job
      // still returns a complete result set rather than aborting outright.
      batchResults = batch.map((it) => onErrorResult(it, e?.message || e));
    }
    for (const r of batchResults) {
      results.push(r);
      if (!streamed.has(r)) onResult?.(r);
    }
  }
  return results;
}

// --- index-check (site: query → indexed/not_found) --------------------------

/** A Blogger blog answers on blogspot.com and on a country twin (blogspot.ca, .co.uk …): one blog, one host key. */
function hostKey(host) {
  return String(host || "").toLowerCase().replace(/^www\./, "").replace(/\.blogspot\.[a-z.]+$/, ".blogspot.com");
}

/** The parts of an address a site: query cares about, or null when it is not a web address. */
function urlParts(raw) {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(raw).trim()) ? String(raw).trim() : "https://" + String(raw).trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const root = (u.pathname === "/" || u.pathname === "") && !u.search;
    return { host: u.hostname.replace(/\.$/, "").toLowerCase(), root };
  } catch {
    return null;
  }
}

/**
 * The Google query that asks whether a URL is indexed. A page: `site:<the address>` as written (the form that has always
 * worked for pages). A site's ROOT address (`https://blog.blogspot.com/`) is asked as `site:<host>`: Google's site: operator
 * does not reliably answer `site:https://host/` (scheme plus trailing slash), and that read an indexed blog as "not indexed"
 * (Precision Auto Styling's Blogger blog, 2026-11-13).
 */
export function indexQuery(pageUrl) {
  const raw = String(pageUrl).trim();
  const p = urlParts(raw);
  // www is dropped: site:host covers the www and non-www spellings, site:www.host only the first.
  return "site:" + (p && p.root ? p.host.replace(/^www\./, "") : raw);
}

export function taskPayload(item, location, language) {
  return {
    keyword: indexQuery(item.pageUrl),
    location_name: location,
    language_code: language,
    // depth 10 (one SERP page) — a site:<exact-url> query returns 0–1 results,
    // and DataForSEO bills per 10 results: depth 20 silently DOUBLED the cost
    // of every check for nothing.
    depth: 10,
  };
}

export function matchResult(item, items) {
  const key = normalizeUrl(item.pageUrl);
  const asked = urlParts(item.pageUrl);
  let matched;
  for (const r of items) {
    const url = r?.url || r?.link;
    if (!url) continue;
    if (key && normalizeUrl(url) === key) {
      matched = url;
      break;
    }
  }
  // A site's root asked as site:<host>: any page of that host in the answer shows the site is in Google.
  if (!matched && asked?.root) {
    for (const r of items) {
      const url = r?.url || r?.link;
      const got = url ? urlParts(url) : null;
      if (got && hostKey(got.host) === hostKey(asked.host)) {
        matched = url;
        break;
      }
    }
  }
  const out = {
    id: item.id,
    pageUrl: item.pageUrl,
    checkedAt: Date.now(),
    status: matched ? "indexed" : "not_found",
    queriesUsed: 1,
  };
  if (matched) out.matchedUrl = matched;
  return out;
}

function errResult(item, error) {
  return {
    id: item.id,
    pageUrl: item.pageUrl,
    checkedAt: Date.now(),
    status: "error",
    queriesUsed: 1,
    error: String(error),
  };
}

function buildIndexResult(item, items, error) {
  return error !== undefined ? errResult(item, error) : matchResult(item, items || []);
}

/**
 * Collect results DataForSEO has already produced — FREE.
 *
 * Per DataForSEO's docs you are "charged only for posting a task" and can
 * "get the results of the task within the next 30 days for free"; tasks_ready
 * lists completed-but-uncollected tasks ("your account is not charged when
 * receiving results") for 3 days after completion.
 *
 * We rebuild each result's identity from its own keyword (`site:<url>`), so
 * this recovers tasks whose ids were never stored locally — e.g. runs that
 * timed out client-side and were billed but discarded. Only index-check tasks
 * match the `site:` prefix this sweep looks for; any serpCheck (real keyword)
 * task sitting in the ready queue is fetched (a free GET) and then skipped —
 * safe, just not recovered by this sweep (see serpCheck's own header comment).
 *
 * @returns {Promise<object[]>} IndexCheckResult[] (pageUrl carries the URL)
 */
export async function collectReady(opts = {}) {
  const { login, password } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const auth = authHeader(login, password);

  const ready = await dfsRequest("/v3/serp/google/organic/tasks_ready", "GET", auth);
  const tasks = Array.isArray(ready.tasks) ? ready.tasks : [];
  const entries = [];
  for (const t of tasks) {
    const items = Array.isArray(t?.result) ? t.result : [];
    for (const r of items) if (r?.id) entries.push(r.id);
  }

  const out = [];
  for (const id of entries) {
    try {
      const json = await dfsRequest(`/v3/serp/google/organic/task_get/advanced/${id}`, "GET", auth);
      const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
      const code = task?.status_code;
      if (code !== 20000 && code !== 40102) continue; // not a finished result
      // The keyword IS the identity: "site:https://example.com/page"
      const kw = String(task?.data?.keyword ?? task?.result?.[0]?.keyword ?? "");
      const m = /^site:(.+)$/i.exec(kw.trim());
      if (!m) continue;
      const pageUrl = m[1].trim();
      const items = code === 40102 ? [] : organicItems(task);
      out.push({ ...matchResult({ id, pageUrl }, items), collected: true });
    } catch {
      // one bad task must not abort the free sweep
    }
  }
  return out;
}

/**
 * @param {{id:string,pageUrl:string}[]} items
 * @param {{login?:string,password?:string,mode?:"standard"|"live",location?:string,language?:string}} opts
 * @param {(r:object)=>void} [onResult] called as each result is produced
 * @returns {Promise<object[]>} IndexCheckResult[]
 */
export async function indexCheck(items, opts = {}, onResult) {
  const { login, password, mode = "standard", location = DEFAULT_LOCATION, language = DEFAULT_LANGUAGE, signal } = opts;
  if (!login || !password) {
    throw new Error("DataForSEO requires login and password.");
  }
  const auth = authHeader(login, password);
  const payloadFn = (it) => taskPayload(it, location, language);
  return runBatched(items, auth, mode, payloadFn, buildIndexResult, (it, e) => errResult(it, e), onResult, signal);
}

// --- serpCheck (real keyword → raw organic + local_pack snapshot) ----------

/** 10–100 in whole pages of 10; one page when not given. */
export function serpDepth(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return 10;
  return Math.min(100, Math.max(10, Math.ceil(n / 10) * 10));
}

/**
 * Where a task is asked to run, as exactly ONE of DataForSEO's mutually exclusive location fields:
 *   1. `locationCoordinate`, a ready string ("lat,lng,200" organic, "lat,lng,14z" maps): the exact point;
 *   2. `locationCode`: the numeric code, never ambiguous;
 *   3. `locationName`: only when nothing better is known.
 * The caller formats the coordinate (src/lib/serp/point.ts), so this file stays free of the app's code.
 */
export function locationFields(item) {
  if (typeof item.locationCoordinate === "string" && item.locationCoordinate) return { location_coordinate: item.locationCoordinate };
  if (item.locationCode != null) return { location_code: item.locationCode };
  return { location_name: item.locationName || DEFAULT_LOCATION };
}

/** Build a Google Organic Advanced task payload for a real keyword search
 *  (not a `site:` query) — this is what the SERP Tracker feature runs. */
function serpTaskPayload(item, language) {
  return {
    keyword: String(item.keyword),
    language_code: language,
    device: item.device === "mobile" ? "mobile" : "desktop",
    // How many results to read, 10–100 in whole pages. DataForSEO bills per 10
    // results, so depth 100 costs ten times depth 10 — the caller chooses (and
    // shows the price first); a caller that does not say gets one page, the
    // old behaviour, so nothing costs more by accident.
    depth: serpDepth(item.depth),
    ...locationFields(item),
    // Ask DataForSEO to wait for Google's late-loading AI Overview and return its text (+$0.0006 a check). Only the scheduler sets it, for a
    // computer check of a keyword that shows a box. No `tag`: that is how the AI pass's own Overview tasks are told apart in the spend ledger.
    ...(item.aiOverview ? { load_async_ai_overview: true } : {}),
  };
}

/**
 * The advertisers inside one Local Services Ads box, as `local_services` items ranked 1, 2, 3 (in the order shown). A box
 * with no readable list is still one item (a box was shown), so the flag never depends on the inner shape.
 */
export function lsaAdvertisers(box) {
  const inner = Array.isArray(box?.items) ? box.items.filter((x) => x && typeof x === "object") : [];
  // A box with no readable list and nothing that names an advertiser is a PLACEHOLDER: ads were shown, who runs them is unknown (never "one competitor").
  // (A box's own `title` is its heading, e.g. "Local Services": it names nobody.)
  const named = (x) => !!(x?.business_name ?? x?.domain ?? x?.url ?? x?.cid);
  if (!inner.length && !named(box)) return [{ type: "local_services", rankGroup: 1, rankAbsolute: box?.rank_absolute, placeholder: true }];
  const list = inner.length ? inner : [box];
  const out = [];
  for (const a of list.slice(0, 12)) {
    const row = { type: "local_services", rankGroup: out.length + 1, rankAbsolute: box.rank_absolute };
    const title = a.title ?? a.name ?? a.business_name;
    if (typeof title === "string" && title) row.title = title.slice(0, 200);
    if (typeof a.url === "string" && a.url) row.url = a.url;
    if (typeof a.domain === "string" && a.domain) row.domain = a.domain;
    if (a.cid) row.cid = String(a.cid);
    if (a.phone) row.phone = String(a.phone);
    const rv = a.rating?.value ?? (typeof a.rating === "number" ? a.rating : undefined);
    const rc = a.rating?.votes_count ?? a.reviews_count ?? a.rating_count;
    if (typeof rv === "number") row.ratingValue = rv;
    if (typeof rc === "number") row.ratingVotes = rc;
    out.push(row);
  }
  return out;
}

/** What is kept of one Google AI Overview (docs/MARKET-PLAN-2.md §2): its text (capped) and the pages it cites (capped), both read defensively. */
export const AI_OVERVIEW_TEXT_MAX = 1200;
export const AI_OVERVIEW_REFS_MAX = 10;
export function aiOverviewItem(it) {
  const parts = Array.isArray(it?.items) ? it.items.filter((x) => x && typeof x === "object") : [];
  const own = typeof it?.markdown === "string" && it.markdown.trim() ? it.markdown : parts.map((p) => (typeof p.markdown === "string" && p.markdown.trim() ? p.markdown : typeof p.text === "string" ? p.text : "")).filter(Boolean).join("\n\n");
  const text = own.replace(/\s+\n/g, "\n").trim().slice(0, AI_OVERVIEW_TEXT_MAX);
  const refs = [];
  const seen = new Set();
  for (const r of [...(Array.isArray(it?.references) ? it.references : []), ...parts.flatMap((p) => (Array.isArray(p.references) ? p.references : []))]) {
    if (!r || typeof r !== "object") continue;
    const url = typeof r.url === "string" ? r.url.slice(0, 300) : "";
    const domain = typeof r.domain === "string" ? r.domain.slice(0, 80) : "";
    if (!url && !domain) continue;
    const key = url || domain;
    if (seen.has(key)) continue;
    seen.add(key);
    // A Google place card ("searchviewer" links) is titled with the business: that title is how the overview's list of businesses is read.
    refs.push({ ...(url ? { url } : {}), ...(domain ? { domain } : {}), ...(typeof r.title === "string" && r.title ? { title: r.title.slice(0, 80) } : {}) });
    if (refs.length >= AI_OVERVIEW_REFS_MAX) break;
  }
  return { text, refs };
}

/** Trim a raw DataForSEO items array to what the SERP Tracker UI needs. Keeps
 *  the full SERP module structure (organic + local_pack + whatever else
 *  Google showed — never collapsed to a single number) but drops SERP-layout
 *  metadata (xpath/rectangle/position/page) nothing here reads. */
function trimSerpItems(rawItems) {
  const out = [];
  for (const it of rawItems) {
    if (!it || typeof it.type !== "string") continue;
    // Local Services Ads (the "Google guaranteed" box): free in every organic answer. One item per advertiser, in the
    // order Google shows them, so "who runs ads here" is a list. The box's own shape varies, so read it defensively.
    if (it.type === "local_services" || it.type === "local_services_pack") {
      out.push(...lsaAdvertisers(it));
      continue;
    }
    const row = {
      type: it.type,
      rankGroup: it.rank_group,
      rankAbsolute: it.rank_absolute,
    };
    // People Also Ask: the questions Google showed (contract §15.1). The box is one item holding the questions, each with its expandable answer, which is not kept.
    if (it.type === "people_also_ask") {
      const qs = (Array.isArray(it.items) ? it.items : [])
        .map((e) => (typeof e?.title === "string" ? e.title.trim().slice(0, 300) : ""))
        .filter(Boolean)
        .slice(0, 12);
      if (qs.length) row.questions = qs;
      out.push(row);
      continue;
    }
    // Google's AI Overview on the keyword (free in the answer): its text and the pages it cites, so "was the client named in it" can be read later.
    // A box with nothing readable is still one item (Google showed it; it loads late and the check did not wait).
    if (it.type === "ai_overview") {
      const { text, refs } = aiOverviewItem(it);
      if (text) row.description = text;
      if (refs.length) row.references = refs;
      out.push(row);
      continue;
    }
    if (it.title) row.title = it.title;
    // A featured snippet's own heading, when the page's title is missing: its url, title and text (description) are kept (contract §15.1).
    else if (it.type === "featured_snippet" && typeof it.featured_title === "string" && it.featured_title) row.title = it.featured_title;
    if (it.url) row.url = it.url;
    if (it.domain) row.domain = it.domain;
    if (it.description) row.description = it.description;
    if (it.phone) row.phone = it.phone;
    if (it.rating && typeof it.rating === "object") {
      if (it.rating.value != null) row.ratingValue = it.rating.value;
      if (it.rating.votes_count != null) row.ratingVotes = it.rating.votes_count;
    }
    if (it.cid) row.cid = it.cid;
    out.push(row);
  }
  return out;
}

/** What was asked, in the one place the proof keeps it (the request as we sent it, not as DataForSEO echoed it). */
function askedOf(item, payload) {
  return {
    ...(payload.location_coordinate ? { locationCoordinate: payload.location_coordinate } : {}),
    ...(payload.location_code != null ? { locationCode: payload.location_code } : {}),
    ...(payload.location_name ? { locationName: payload.location_name } : {}),
    ...(payload.search_places === false ? { searchPlaces: false } : {}),
    // A ZIP check: which ZIP, the name it was sent by when the list gave a code, and whether the list lacked it and the city was asked instead.
    ...(item.zip ? { zip: String(item.zip), ...(!payload.location_name && item.locationName ? { locationName: item.locationName } : {}) } : {}),
    ...(item.placeFallback ? { placeFallback: true } : {}),
  };
}

function serpResult(item, rawItems, proof) {
  const items = trimSerpItems(rawItems || []);
  return {
    id: item.id,
    keyword: item.keyword,
    checkedAt: Date.now(),
    items,
    itemTypes: [...new Set(items.map((it) => it.type))],
    ...(proof ? { proof: { ...proof, sent: askedOf(item, serpTaskPayload(item, DEFAULT_LANGUAGE)) } } : {}),
  };
}

function serpErrResult(item, error) {
  return {
    id: item.id,
    keyword: item.keyword,
    checkedAt: Date.now(),
    items: [],
    itemTypes: [],
    error: String(error),
  };
}

function buildSerpResult(item, items, error, proof) {
  return error !== undefined ? serpErrResult(item, error) : serpResult(item, items, proof);
}

/**
 * Real keyword SERP pull — the SERP Tracker feature (local + state-level).
 * Returns the raw SERP module snapshot (organic + local_pack + anything else
 * Google showed) for each {keyword, location} pair; the caller (browser)
 * decides what "local" vs "state" means by which location_code/location_name
 * it puts in each item — this function and the DataForSEO endpoint behind it
 * treat every call identically regardless of location granularity.
 *
 * NOTE: unlike indexCheck, there is no `collectReady` recovery path for
 * serpCheck tasks (see collectReady's header comment) — same accepted
 * trade-off already made for the Ahrefs domain-check job kinds: the
 * companion's job store is ephemeral, and a client crash mid-poll means that
 * task's result isn't automatically recovered on the next run, even though
 * DataForSEO keeps it retrievable server-side for 30 days.
 *
 * @param {{id:string,keyword:string,locationCode?:number,locationName?:string,device?:"desktop"|"mobile"}[]} items
 * @param {{login?:string,password?:string,mode?:"standard"|"live",language?:string}} opts
 * @param {(r:object)=>void} [onResult] called as each result is produced
 */
export async function serpCheck(items, opts = {}, onResult) {
  const { login, password, mode = "standard", language = DEFAULT_LANGUAGE, signal, locationBook, onPosted, onItem, deadlineMs } = opts;
  if (!login || !password) {
    throw new Error("DataForSEO requires login and password.");
  }
  const auth = authHeader(login, password);
  // A place with no coordinate asks by its numeric code (the free list), not by a typed name.
  if (locationBook) await locationBook.resolveItems(items);
  const payloadFn = (it) => serpTaskPayload(it, language);
  return runBatched(items, auth, mode, payloadFn, buildSerpResult, (it, e) => serpErrResult(it, e), onResult, signal, "organic", { onPosted, onItem, deadlineMs });
}


// --- mapsCheck (Google Maps SERP: the map pack's top 10, and beyond) -------------------------------
//
// The organic SERP only carries Google's 3-result local pack. The Maps endpoint
// (`/v3/serp/google/maps/{task_post,task_get/advanced,live/advanced}`) lists the businesses Google Maps
// shows for the keyword at that place, up to 100 (700 allowed). Billed per SERP of up to 100 results:
// $0.0006 standard queue, $0.0012 priority, $0.002 live (dataforseo.com, checked 2026-10-06).

/**
 * The Maps task for one keyword. Depth in results: 100 by default (one SERP is billed per 100, so 100 costs the same
 * as 20 and finds more competitors). `search_places: false` is for "near me" and service searches, where Google's
 * place search "might interfere with local-intent queries" (research §1); it is sent only when the caller says so.
 */
function mapsTaskPayload(item, language) {
  const payload = {
    keyword: String(item.keyword),
    language_code: language,
    device: item.device === "mobile" ? "mobile" : "desktop",
    depth: Math.min(100, Math.max(10, Math.ceil((Number(item.depth) || 100) / 10) * 10)),
    ...locationFields(item),
  };
  if (item.searchPlaces === false) payload.search_places = false;
  return payload;
}

/** Opening hours, compact: per weekday [[open, close]] in minutes from midnight (close 1440 = midnight). Null when none. */
export function compactHours(wh) {
  const tt = wh?.timetable;
  if (!tt || typeof tt !== "object") return null;
  const days = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };
  const out = {};
  let any = false;
  for (const [long, short] of Object.entries(days)) {
    const list = Array.isArray(tt[long]) ? tt[long] : [];
    const spans = [];
    for (const s of list) {
      const o = s?.open, c = s?.close;
      if (typeof o?.hour !== "number" || typeof c?.hour !== "number") continue;
      const open = o.hour * 60 + (o.minute || 0);
      let close = c.hour * 60 + (c.minute || 0);
      if (close <= open) close += 1440; // past midnight
      spans.push([open, Math.min(close, 1440)]);
    }
    out[short] = spans;
    any = true;
  }
  return any ? out : null;
}

/** Keep the businesses (`maps_search`) in rank order, as the market store holds them. Paid placements are left out. */
function trimMapsItems(rawItems) {
  const out = [];
  for (const it of rawItems) {
    if (!it || it.type !== "maps_search") continue;
    const row = { type: "maps", rankGroup: it.rank_group, rankAbsolute: it.rank_absolute };
    if (it.title) row.title = it.title;
    if (it.url) row.url = it.url;
    if (it.domain) row.domain = it.domain;
    if (it.cid) row.cid = String(it.cid);
    if (it.place_id) row.placeId = String(it.place_id);
    // Where the business is: the shop's pin comes from the client's own listing (src/lib/serp/point.ts).
    if (typeof it.latitude === "number" && typeof it.longitude === "number") {
      row.lat = it.latitude;
      row.lng = it.longitude;
    }
    if (it.address) row.address = it.address;
    if (it.category) row.category = it.category;
    if (it.phone) row.phone = it.phone;
    if (it.rating && typeof it.rating === "object") {
      if (it.rating.value != null) row.ratingValue = it.rating.value;
      if (it.rating.votes_count != null) row.ratingVotes = it.rating.votes_count;
    }
    // The rest of the profile the Maps result already carries (phase L1, free): extra categories, photos, claimed, the
    // rating spread, opening hours, price level.
    const ac = Array.isArray(it.additional_categories) ? it.additional_categories.filter((c) => typeof c === "string" && c).slice(0, 12) : [];
    if (ac.length) row.additionalCategories = ac;
    if (typeof it.total_photos === "number") row.totalPhotos = it.total_photos;
    if (typeof it.is_claimed === "boolean") row.isClaimed = it.is_claimed;
    const dist = it.rating_distribution ?? it.rating?.rating_distribution;
    if (dist && typeof dist === "object") row.ratingDistribution = Object.fromEntries(Object.entries(dist).filter(([, v]) => typeof v === "number"));
    const wh = compactHours(it.work_hours);
    if (wh) row.workHours = wh;
    if (typeof it.price_level === "string" && it.price_level) row.priceLevel = it.price_level;
    out.push(row);
  }
  return out;
}

function buildMapsResult(item, rawItems, error, proof) {
  if (error !== undefined) return { id: item.id, keyword: item.keyword, checkedAt: Date.now(), items: [], itemTypes: [], error: String(error) };
  const items = trimMapsItems(rawItems || []);
  return {
    id: item.id,
    keyword: item.keyword,
    checkedAt: Date.now(),
    items,
    itemTypes: items.length ? ["maps"] : [],
    ...(proof ? { proof: { ...proof, sent: askedOf(item, mapsTaskPayload(item, DEFAULT_LANGUAGE)) } } : {}),
  };
}

/**
 * Google Maps SERP for each {keyword, location, device}: the businesses in Google Maps' order.
 * @param {{id:string,keyword:string,locationCode?:number,locationName?:string,device?:"desktop"|"mobile",depth?:number}[]} items
 * @param {{login?:string,password?:string,mode?:"standard"|"live",language?:string}} opts
 */
export async function mapsCheck(items, opts = {}, onResult) {
  const { login, password, mode = "standard", language = DEFAULT_LANGUAGE, signal, locationBook } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const auth = authHeader(login, password);
  if (locationBook) await locationBook.resolveItems(items);
  const payloadFn = (it) => mapsTaskPayload(it, language);
  return runBatched(items, auth, mode, payloadFn, buildMapsResult, (it, e) => buildMapsResult(it, undefined, e?.message || e), onResult, signal, "maps");
}


// --- durable standard-queue checks: post, REMEMBER the task ids, poll later (also after a restart) ------------------------------------------------
//
// A paid task stays fetchable at DataForSEO, free, for 30 days. The one-call flow (mapsCheck / finderCheck: post then poll in the same await) loses the
// ids if the process restarts in the middle. These two halves let the caller write each task id down the moment it is posted, and poll them again
// from the ids alone (`mapsPost` / `mapsPoll`, `finderPost` / `finderPoll`).

/** POST tasks, up to 100 to a POST (PAID: the caller reserves first). Returns one `{ id, taskId?, error? }` per item, in order. A task is only a task when DataForSEO says 20100. */
async function postDurable(family, items, payloadFn, auth, signal) {
  const out = [];
  for (let i = 0; i < items.length; i += 100) {
    if (signal?.aborted) break;
    const batch = items.slice(i, i + 100);
    let tasks = [];
    let failed = null;
    try {
      const json = await dfsRequest(`/v3/serp/google/${family}/task_post`, "POST", auth, batch.map(payloadFn), signal);
      tasks = Array.isArray(json.tasks) ? json.tasks : [];
    } catch (e) {
      failed = String(e?.message || e);
    }
    batch.forEach((it, n) => {
      const t = tasks[n];
      if (failed) out.push({ id: it.id, error: failed });
      else if (t?.id && t.status_code === 20100) out.push({ id: it.id, taskId: String(t.id) });
      else out.push({ id: it.id, error: t?.id ? `DataForSEO did not accept the task (${t.status_code ?? "no status"}${t.status_message ? `: ${t.status_message}` : ""})` : t?.status_message || "DataForSEO returned no task id" });
    });
  }
  return out;
}

/**
 * Poll posted tasks until each is answered or the deadline passes, calling `onResult` for EACH ONE as it is read (so a caller can save it at once).
 * `tasks`: [{ id, taskId, item }]. A task past the deadline gets an error result that says its answer stays retrievable. Network errors are retried.
 */
async function pollDurable(family, tasks, resultBuilder, auth, { deadline, signal, delayMs = POLL_DELAY_MS, initialDelayMs = POLL_DELAY_MS, concurrency = 6 } = {}, onResult) {
  let pending = tasks.map((t) => ({ ...t, notFoundSince: 0 }));
  if (initialDelayMs) await sleep(initialDelayMs);
  while (pending.length && !signal?.aborted) {
    const next = [];
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const t = pending[cursor++];
        if (!t) return;
        let json = null;
        try {
          json = await dfsRequest(`/v3/serp/google/${family}/task_get/advanced/${t.taskId}`, "GET", auth, undefined, signal);
        } catch {
          next.push(t); // a network blip: try again next round
          continue;
        }
        const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
        const code = task?.status_code;
        if (code === 20000) await onResult({ ...resultBuilder(t.item, organicItems(task), undefined, taskProof(task)), taskId: t.taskId });
        else if (code === 40102) await onResult({ ...resultBuilder(t.item, [], undefined, taskProof(task)), taskId: t.taskId });
        else if (code === 20100 || code === 40601 || code === 40602) next.push(t);
        else if (/not found/i.test(task?.status_message || "")) {
          t.notFoundSince ||= Date.now();
          if (Date.now() - t.notFoundSince > NOT_FOUND_GRACE_MS) await onResult({ ...resultBuilder(t.item, undefined, `${task.status_message} (persisted past the grace window)`), taskId: t.taskId });
          else next.push(t);
        } else await onResult({ ...resultBuilder(t.item, undefined, task?.status_message || `task_get status ${code}`), taskId: t.taskId });
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
    pending = next;
    if (!pending.length) break;
    if (Date.now() >= deadline) {
      for (const t of pending) await onResult({ ...resultBuilder(t.item, undefined, "Timed out waiting for DataForSEO (still not answered). The answer stays retrievable there, free, for 30 days."), taskId: t.taskId });
      break;
    }
    await sleep(delayMs);
  }
}

const authOf = (opts) => {
  if (!opts.login || !opts.password) throw new Error("DataForSEO requires login and password.");
  return authHeader(opts.login, opts.password);
};

/**
 * Read posted organic tasks again by their ids (free): `tasks` [{ id, taskId, item }]. The scheduler uses it for a scheduled check that timed out
 * after it was posted and paid for; a task still not answered at `opts.deadline` comes back as a "timed out" error and can be asked for later.
 */
export function serpPoll(tasks, opts = {}, onResult) {
  return pollDurable("organic", tasks, buildSerpResult, authOf(opts), { deadline: opts.deadline ?? Date.now() + BATCH_DEADLINE_MS, signal: opts.signal, initialDelayMs: opts.initialDelayMs, delayMs: opts.delayMs }, onResult);
}

/**
 * Read posted organic tasks ONCE each, free, and say what DataForSEO answered (FIX 21): `tasks` [{ id, taskId, item }]. pollDurable cannot be used to find out
 * WHY a read failed: with no wait left it turns every status that is not "ready" (a task still in the queue, "Task Not Found", a refusal) into the same
 * "Timed out" error. This keeps the real answer: a ready task gets the usual result; any other gets an error result carrying `statusCode`, `statusMessage`
 * and `pending` (true for the queue states 20100 / 40601 / 40602), or `readError` when the HTTP read itself failed. Nothing is posted.
 */
export async function serpGetOnce(tasks, opts = {}, onResult) {
  const auth = authOf(opts);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const t = tasks[cursor++];
      if (!t) return;
      let json = null;
      try {
        json = await dfsRequest(`/v3/serp/google/organic/task_get/advanced/${encodeURIComponent(t.taskId)}`, "GET", auth, undefined, opts.signal);
      } catch (e) {
        await onResult({ ...buildSerpResult(t.item, undefined, `The read failed: ${String(e?.message || e).slice(0, 200)}`), taskId: t.taskId, readError: String(e?.message || e).slice(0, 200) });
        continue;
      }
      const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
      const code = task?.status_code;
      if (code === 20000) await onResult({ ...buildSerpResult(t.item, organicItems(task), undefined, taskProof(task)), taskId: t.taskId });
      else if (code === 40102) await onResult({ ...buildSerpResult(t.item, [], undefined, taskProof(task)), taskId: t.taskId });
      else await onResult({ ...buildSerpResult(t.item, undefined, `${task?.status_message || "no answer"} (${code ?? "no status"})`), taskId: t.taskId, statusCode: code ?? null, statusMessage: task?.status_message ?? null, pending: code === 20100 || code === 40601 || code === 40602 });
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 6, tasks.length) }, worker));
}

/**
 * Where is this task? FREE, read only, nothing posted (FIX 21): the same task id asked of every place DataForSEO could be holding it, so "Task Not Found" can be
 * told apart: the wrong endpoint (regular / html / maps / local finder instead of advanced), a task not yet collected (tasks_ready), or another account
 * (the login the key belongs to, against the account number inside the task id: MMDDHHMM-<account>-…). Returns one line per place.
 */
export async function taskProbe(taskId, opts = {}) {
  const auth = authOf(opts);
  const id = encodeURIComponent(taskId);
  const out = { taskId, idAccount: String(taskId).split("-")[1] ?? null, places: [] };
  const ask = async (label, path) => {
    try {
      const json = await dfsRequest(path, "GET", auth, undefined, opts.signal);
      const t = Array.isArray(json.tasks) ? json.tasks[0] : null;
      out.places.push({ label, code: t?.status_code ?? json?.status_code ?? null, message: t?.status_message ?? json?.status_message ?? null, results: Array.isArray(t?.result) ? t.result.length : 0 });
    } catch (e) {
      out.places.push({ label, error: String(e?.message || e).slice(0, 160) });
    }
  };
  for (const [label, path] of [
    ["organic advanced (the one used)", `/v3/serp/google/organic/task_get/advanced/${id}`],
    ["organic regular", `/v3/serp/google/organic/task_get/regular/${id}`],
    ["organic html", `/v3/serp/google/organic/task_get/html/${id}`],
    ["maps advanced", `/v3/serp/google/maps/task_get/advanced/${id}`],
    ["local finder advanced", `/v3/serp/google/local_finder/task_get/advanced/${id}`],
  ]) await ask(label, path);
  try {
    const ready = await dfsRequest("/v3/serp/google/organic/tasks_ready", "GET", auth, undefined, opts.signal);
    const ids = (Array.isArray(ready.tasks) ? ready.tasks : []).flatMap((t) => (Array.isArray(t?.result) ? t.result : []).map((r) => r?.id));
    out.inTasksReady = ids.includes(taskId);
    out.tasksReadyCount = ids.length;
  } catch (e) {
    out.tasksReadyError = String(e?.message || e).slice(0, 160);
  }
  try {
    const u = await dfsRequest("/v3/appendix/user_data", "GET", auth, undefined, opts.signal);
    const r = Array.isArray(u.tasks) ? u.tasks[0]?.result?.[0] : null;
    out.keyLogin = r?.login ?? null;
    out.keyTimezone = r?.timezone ?? null;
  } catch (e) {
    out.userDataError = String(e?.message || e).slice(0, 160);
  }
  return out;
}

/** Post Google Maps tasks (PAID). One `{ id, taskId | error }` per item. */
export async function mapsPost(items, opts = {}) {
  const auth = authOf(opts);
  if (opts.locationBook) await opts.locationBook.resolveItems(items);
  return postDurable("maps", items, (it) => mapsTaskPayload(it, opts.language ?? DEFAULT_LANGUAGE), auth, opts.signal);
}
/** Poll posted Maps tasks (free): `tasks` [{ id, taskId, item }]; `opts.deadline` an absolute time (ms). `onResult` gets each answer as it arrives. */
export function mapsPoll(tasks, opts = {}, onResult) {
  return pollDurable("maps", tasks, buildMapsResult, authOf(opts), { deadline: opts.deadline ?? Date.now() + BATCH_DEADLINE_MS, signal: opts.signal, initialDelayMs: opts.initialDelayMs, delayMs: opts.delayMs }, onResult);
}
/** The same for the Local Finder. */
export async function finderPost(items, opts = {}) {
  const auth = authOf(opts);
  if (opts.locationBook) await opts.locationBook.resolveItems(items);
  return postDurable("local_finder", items, (it) => finderTaskPayload(it, opts.language ?? DEFAULT_LANGUAGE), auth, opts.signal);
}
export function finderPoll(tasks, opts = {}, onResult) {
  return pollDurable("local_finder", tasks, buildFinderResult, authOf(opts), { deadline: opts.deadline ?? Date.now() + BATCH_DEADLINE_MS, signal: opts.signal, initialDelayMs: opts.initialDelayMs, delayMs: opts.delayMs }, onResult);
}

// --- Local Finder ("More places": the list behind the 3-pack) --------------------------------------------------------
//
// `/v3/serp/google/local_finder/{task_post,task_get/advanced,live/advanced}`: the businesses Google lists when someone taps
// "More places". Its order is not Maps' order, so it is its own check kind ("finder"). A location by coordinate is
// "lat,lng,Nz" (4z–18z), like Maps. Billed $0.0006 per 10 results on the standard queue.

/** The Local Finder task for one keyword: 20 results by default (two pages: the 3-pack's list and the next). */
function finderTaskPayload(item, language) {
  return {
    keyword: String(item.keyword),
    language_code: language,
    device: item.device === "mobile" ? "mobile" : "desktop",
    depth: Math.min(100, Math.max(10, Math.ceil((Number(item.depth) || 20) / 10) * 10)),
    ...locationFields(item),
  };
}

/** The businesses in Local Finder order. Google labels them `local_pack`; they are stored as `finder`, never mixed with the 3-pack. */
export function trimFinderItems(rawItems) {
  const out = [];
  for (const it of Array.isArray(rawItems) ? rawItems : []) {
    if (!it || (it.type !== "local_pack" && it.type !== "local_finder")) continue;
    const row = { type: "finder", rankGroup: it.rank_group, rankAbsolute: it.rank_absolute };
    if (it.title) row.title = it.title;
    if (it.url) row.url = it.url;
    if (it.domain) row.domain = it.domain;
    if (it.cid) row.cid = String(it.cid);
    if (it.place_id) row.placeId = String(it.place_id);
    if (it.phone) row.phone = it.phone;
    if (it.address) row.address = it.address;
    if (it.category) row.category = it.category;
    if (it.rating && typeof it.rating === "object") {
      if (it.rating.value != null) row.ratingValue = it.rating.value;
      if (it.rating.votes_count != null) row.ratingVotes = it.rating.votes_count;
    }
    if (typeof it.latitude === "number" && typeof it.longitude === "number") {
      row.lat = it.latitude;
      row.lng = it.longitude;
    }
    out.push(row);
  }
  return out;
}

function buildFinderResult(item, rawItems, error, proof) {
  if (error !== undefined) return { id: item.id, keyword: item.keyword, checkedAt: Date.now(), items: [], itemTypes: [], error: String(error) };
  const items = trimFinderItems(rawItems || []);
  return {
    id: item.id,
    keyword: item.keyword,
    checkedAt: Date.now(),
    items,
    itemTypes: items.length ? ["finder"] : [],
    ...(proof ? { proof: { ...proof, sent: askedOf(item, finderTaskPayload(item, DEFAULT_LANGUAGE)) } } : {}),
  };
}

/** Local Finder for each {keyword, location, device}: the businesses in "More places" order. */
export async function finderCheck(items, opts = {}, onResult) {
  const { login, password, mode = "standard", language = DEFAULT_LANGUAGE, signal, locationBook } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const auth = authHeader(login, password);
  if (locationBook) await locationBook.resolveItems(items);
  const payloadFn = (it) => finderTaskPayload(it, language);
  return runBatched(items, auth, mode, payloadFn, buildFinderResult, (it, e) => buildFinderResult(it, undefined, e?.message || e), onResult, signal, "local_finder");
}

// --- SERP screenshot (phase R, $0.004) -----------------------------------------------------------------------------------
//
// `POST /v3/serp/screenshot` with the id of a stored SERP task (kept 30 days) answers with a link to a picture of that results
// page. The link lasts ONE DAY, so the caller copies the bytes straight into the file store (server/shots.mjs).

const MAX_SHOT_BYTES = 10 * 1024 * 1024;

/** The picture link inside a screenshot answer; the shape varies a little, so look in the likely places. */
export function screenshotUrl(task) {
  const r0 = Array.isArray(task?.result) ? task.result[0] : null;
  const first = Array.isArray(r0?.items) ? r0.items[0] : r0;
  for (const k of ["image", "image_url", "url"]) {
    const v = first?.[k] ?? r0?.[k];
    if (typeof v === "string" && /^https?:\/\//i.test(v)) return v;
  }
  return null;
}

/**
 * Ask for the picture of one stored SERP task and download it (at most 10 MB). The link is only followed when it is https (through
 * safeFetch), or on the same host as the API itself (the sandbox and the test fake): nothing else the answer names is fetched.
 * @returns {Promise<{ bytes: Buffer, contentType: string }>}
 */
export async function serpScreenshot(taskId, opts = {}) {
  const { login, password, signal } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  if (!taskId) throw new Error("This check has no DataForSEO task id, so it cannot be photographed.");
  const json = await dfsRequest("/v3/serp/screenshot", "POST", authHeader(login, password), [{ task_id: String(taskId) }], signal);
  const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
  if (!task || (task.status_code && task.status_code >= 40000)) throw new Error(task?.status_message || "DataForSEO returned no screenshot");
  const link = screenshotUrl(task);
  if (!link) throw new Error("DataForSEO's answer had no picture link");
  const u = new URL(link);
  const api = new URL(dataforseoBase());
  if (u.protocol !== "https:" && u.origin !== api.origin) throw new Error("The picture link is not https; it was not followed");
  // Any host but the API's own goes through the guarded fetch: private and local addresses refused on every hop (a redirect
  // included), and the body capped as it is read. `opts.fetchImage` replaces it in tests.
  if (u.origin !== api.origin && !opts.fetchImage) {
    const res = await safeFetch(link, { timeoutMs: 120_000, maxBytes: MAX_SHOT_BYTES });
    if (!res.ok) {
      res.cancel();
      throw new Error(`The picture could not be downloaded (HTTP ${res.status})`);
    }
    let bytes;
    try {
      bytes = await res.buffer();
    } catch (e) {
      if (/cap/.test(String(e?.message))) throw new Error("The picture is larger than 10 MB; it was not stored");
      throw e;
    }
    return { bytes, contentType: res.headers.get("content-type") || "" };
  }
  const res = await (opts.fetchImage ?? fetch)(link, { signal });
  if (!res.ok) throw new Error(`The picture could not be downloaded (HTTP ${res.status})`);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_SHOT_BYTES) throw new Error("The picture is larger than 10 MB; it was not stored");
  // Read to the cap and stop: Content-Length is only the sender's word (a chunked reply has none), and arrayBuffer() would
  // have taken the whole body into memory before the size was ever looked at.
  const chunks = [];
  let got = 0;
  if (res.body) {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (got > MAX_SHOT_BYTES) {
        await res.body.cancel?.().catch?.(() => {});
        throw new Error("The picture is larger than 10 MB; it was not stored");
      }
      chunks.push(chunk);
    }
  }
  return { bytes: Buffer.concat(chunks), contentType: res.headers.get("content-type") || "" };
}

// --- the free Google locations list ----------------------------------------------------------------

/** DataForSEO's Google locations for the US (a free endpoint): [{ location_code, location_name, … }]. */
export async function fetchLocationRows({ login, password, signal } = {}) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const json = await dfsRequest("/v3/serp/google/locations/us", "GET", authHeader(login, password), undefined, signal);
  const rows = json?.tasks?.[0]?.result;
  return Array.isArray(rows) ? rows : [];
}

/** A cached book of the US locations (refreshed weekly; the list costs nothing). */
export function makeLocationBook({ login, password, cacheFile }) {
  return createLocationBook({ cacheFile, fetchRows: () => fetchLocationRows({ login, password }) });
}

// --- Business Data API: Google Business Profile (phase L1, PAID, per client switch "GBP tracking") -----------------
//
// Four task families, each `task_post` then `task_get/<id>` (no "/advanced"): my_business_info (a profile snapshot),
// reviews (newest first, with the owner's reply), my_business_updates (posts) and extended_reviews (the reviews Google shows from other sites). A business is addressed by its Google
// cid ("cid:<id>"), which the Maps checks give us. Prices: src/lib/dataforseo/prices.ts (BUSINESS_DATA).

/** "2026-10-01 12:00:00 +00:00" → ms, or null. */
export function parseDfsTime(v) {
  if (typeof v !== "string" || !v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*([+-]\d{2}):?(\d{2}))?/.exec(v.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3] ? `${m[3]}:${m[4] ?? "00"}` : "Z"}`);
  return Number.isFinite(ms) ? ms : null;
}

/** A `google_business_info` item reduced to the profile fields RankLens compares and diffs. */
export function parseBusinessInfo(it) {
  if (!it || typeof it !== "object") return null;
  const dist = it.rating_distribution ?? it.rating?.rating_distribution;
  const topics = it.place_topics && typeof it.place_topics === "object" ? Object.entries(it.place_topics).filter(([, n]) => typeof n === "number" && n > 0).map(([topic, count]) => ({ topic, count })).sort((a, b) => b.count - a.count).slice(0, 30) : [];
  const flat = (o) => (o && typeof o === "object" ? Object.values(o).flat().filter((x) => typeof x === "string") : []);
  const out = { cid: it.cid != null ? String(it.cid) : undefined };
  if (typeof it.title === "string") out.title = it.title;
  if (typeof it.description === "string" && it.description) out.description = it.description.slice(0, 1500);
  if (typeof it.category === "string") out.category = it.category;
  if (Array.isArray(it.additional_categories)) out.additionalCategories = it.additional_categories.filter((c) => typeof c === "string").slice(0, 12);
  if (typeof it.rating?.value === "number") out.rating = it.rating.value;
  if (typeof it.rating?.votes_count === "number") out.reviews = it.rating.votes_count;
  if (dist && typeof dist === "object") out.ratingDistribution = Object.fromEntries(Object.entries(dist).filter(([, v]) => typeof v === "number"));
  if (typeof it.total_photos === "number") out.totalPhotos = it.total_photos;
  if (typeof it.is_claimed === "boolean") out.isClaimed = it.is_claimed;
  const wh = compactHours(it.work_time?.work_hours ?? it.work_hours);
  if (wh) out.workHours = wh;
  if (typeof it.phone === "string") out.phone = it.phone;
  if (typeof it.url === "string") out.website = it.url;
  if (typeof it.address === "string") out.address = it.address;
  if (topics.length) out.topics = topics;
  const av = flat(it.attributes?.available_attributes), un = flat(it.attributes?.unavailable_attributes);
  if (av.length || un.length) out.attributes = { available: av.slice(0, 60), unavailable: un.slice(0, 60) };
  // The services the profile lists (`services[]`: category, title, snippet, price in DataForSEO's field list; not yet seen on a real
  // response: the tracker has not read a real business). Titles only, each once; a profile with none leaves the field out.
  if (Array.isArray(it.services)) {
    const titles = [...new Set(it.services.map((x) => (typeof x === "string" ? x : x?.title)).filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim().slice(0, 120)))];
    if (titles.length) out.services = titles.slice(0, 60);
  }
  return out;
}

/** `google_reviews_search` items → [{ reviewId, rating, text, at, reviewer, ownerAnswer, ownerAt, highlights }]. */
export function parseReviews(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const id = it?.review_id ?? it?.reviews_id;
    if (!id) continue;
    const hl = Array.isArray(it.review_highlights) ? it.review_highlights.map((h) => (typeof h === "string" ? h : h?.highlight ?? h?.text)).filter((h) => typeof h === "string").slice(0, 8) : [];
    out.push({
      reviewId: String(id),
      rating: typeof it.rating?.value === "number" ? it.rating.value : null,
      text: typeof (it.review_text ?? it.original_review_text) === "string" ? String(it.review_text ?? it.original_review_text).slice(0, 4000) : null,
      at: parseDfsTime(it.timestamp),
      reviewer: typeof it.profile_name === "string" ? it.profile_name.slice(0, 120) : null,
      ownerAnswer: typeof it.owner_answer === "string" && it.owner_answer ? it.owner_answer.slice(0, 4000) : null,
      ownerAt: parseDfsTime(it.owner_timestamp),
      ...(hl.length ? { highlights: hl } : {}),
    });
  }
  return out;
}

/** `google_business_update` items → [{ postId, text, at, url }]. */
export function parsePosts(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== "object") continue;
    const text = [it.post_title, it.post_text ?? it.snippet ?? it.description].filter((x) => typeof x === "string" && x).join(" — ");
    const at = parseDfsTime(it.timestamp ?? it.post_date);
    const id = it.post_id ?? it.url ?? (text || at ? `${at ?? ""}|${text.slice(0, 60)}` : null);
    if (!id) continue;
    out.push({ postId: String(id).slice(0, 300), text: text ? text.slice(0, 3000) : null, at, url: typeof it.url === "string" ? it.url : null });
  }
  return out;
}

/**
 * `google_extended_reviews_search` items (the reviews Google shows on a profile, from Google and from other sites: Yelp, Facebook, Tripadvisor…)
 * → [{ reviewId, site, domain, rating, text, at, reviewer, hasReply }]. `site` is the source's title as Google shows it ("Google" for its own).
 */
export function parseExtendedReviews(items) {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== "object") continue;
    const src = it.source && typeof it.source === "object" ? it.source : {};
    const site = typeof src.title === "string" && src.title ? src.title : typeof src.domain === "string" && src.domain ? src.domain.replace(/^www\./, "").split(".")[0] : "";
    const at = parseDfsTime(it.timestamp);
    const text = typeof (it.review_text ?? it.original_review_text) === "string" ? String(it.review_text ?? it.original_review_text).slice(0, 600) : null;
    const reviewer = typeof it.profile_name === "string" ? it.profile_name.slice(0, 120) : null;
    const id = it.review_id ?? it.review_url ?? `${site}|${at ?? ""}|${reviewer ?? ""}|${(text ?? "").slice(0, 40)}`;
    out.push({
      reviewId: String(id).slice(0, 300),
      site: site || "Unknown site",
      domain: typeof src.domain === "string" && src.domain ? src.domain.replace(/^www\./, "").toLowerCase() : null,
      rating: typeof it.rating?.value === "number" ? it.rating.value : null,
      text,
      at,
      reviewer,
      hasReply: typeof it.owner_answer === "string" && !!it.owner_answer,
    });
  }
  return out;
}

const BIZ_PARSE = { my_business_info: (items) => parseBusinessInfo(items?.[0]), reviews: parseReviews, my_business_updates: parsePosts, extended_reviews: parseExtendedReviews };

async function pollBusinessTask(family, id, auth, deadline, { initialDelay, signal }) {
  if (initialDelay) await sleep(POLL_DELAY_MS);
  let notFoundSince = 0;
  for (let first = true; first || Date.now() < deadline; first = false) {
    if (signal?.aborted) throw new Error("Cancelled");
    const json = await dfsRequest(`/v3/business_data/google/${family}/task_get/${id}`, "GET", auth, undefined, signal);
    const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
    const code = task?.status_code;
    if (code === 20000) return { items: Array.isArray(task?.result?.[0]?.items) ? task.result[0].items : [], proof: taskProof(task) };
    if (code === 40102) return { items: [], proof: taskProof(task) }; // nothing found: an answer, not an error
    const pending = code === 20100 || code === 40601 || code === 40602;
    if (!pending && /not found/i.test(task?.status_message || "")) {
      notFoundSince ||= Date.now();
      if (Date.now() - notFoundSince > NOT_FOUND_GRACE_MS) throw new Error(`${task.status_message} (persisted past the grace window)`);
    } else if (!pending && code) {
      throw new Error(task?.status_message || `task_get status ${code}`);
    }
    await sleep(POLL_DELAY_MS);
  }
  throw new Error(`Timed out waiting for DataForSEO task ${id}: it stays retrievable (free) for 30 days`);
}

/**
 * One Business Data family for many businesses, 100 tasks to a POST, the standard queue.
 * @param {"my_business_info"|"reviews"|"my_business_updates"|"extended_reviews"} family
 * @param {{id:string,cid:string,depth?:number,locationCode?:number}[]} items
 * @returns {Promise<{id:string,cid:string,ok:boolean,error?:string,data?:any,taskId?:string,proof?:object}[]>}
 */
async function businessCheck(family, items, opts = {}) {
  const { login, password, language = DEFAULT_LANGUAGE, signal } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const auth = authHeader(login, password);
  const parse = BIZ_PARSE[family];
  const results = [];
  for (let i = 0; i < items.length; i += 100) {
    if (signal?.aborted) break;
    const batch = items.slice(i, i + 100);
    const body = batch.map((it) => ({
      // extended_reviews takes the business by `cid` (twice the keyword price, DataForSEO's own rule); the others by "cid:<id>".
      ...(family === "extended_reviews" ? { cid: String(it.cid) } : { keyword: `cid:${it.cid}` }),
      location_code: it.locationCode ?? 2840,
      language_code: language,
      ...(family === "reviews" ? { depth: Math.min(4490, Math.max(10, Math.ceil((it.depth ?? 20) / 10) * 10)), sort_by: "newest" } : {}),
      ...(family === "my_business_updates" ? { depth: Math.min(200, Math.max(10, Math.ceil((it.depth ?? 10) / 10) * 10)) } : {}),
      ...(family === "extended_reviews" ? { depth: Math.min(1000, Math.max(20, Math.ceil((it.depth ?? 20) / 20) * 20)) } : {}),
    }));
    let tasks;
    try {
      const json = await dfsRequest(`/v3/business_data/google/${family}/task_post`, "POST", auth, body, signal);
      tasks = Array.isArray(json.tasks) ? json.tasks : [];
    } catch (e) {
      for (const it of batch) results.push({ id: it.id, cid: it.cid, ok: false, error: String(e?.message || e) });
      continue;
    }
    const deadline = Date.now() + BATCH_DEADLINE_MS;
    let waited = false;
    for (let k = 0; k < batch.length; k++) {
      const it = batch[k];
      // A task DataForSEO refused is an error at once (it used to be polled as "Task Not Found" for 15 minutes, holding the tasks behind it).
      const tid = taskAccepted(tasks[k]) ? tasks[k].id : null;
      if (!tid) {
        results.push({ id: it.id, cid: it.cid, ok: false, error: notAcceptedMessage(tasks[k]) });
        continue;
      }
      try {
        const got = await pollBusinessTask(family, tid, auth, deadline, { initialDelay: !waited, signal });
        // `costUsd`: what DataForSEO says the task_post charged (the task_get answer is free), so a caller can total each response's own cost.
        results.push({ id: it.id, cid: it.cid, ok: true, data: parse(got.items), taskId: tid, proof: got.proof, ...(typeof tasks[k]?.cost === "number" ? { costUsd: tasks[k].cost } : {}) });
      } catch (e) {
        results.push({ id: it.id, cid: it.cid, ok: false, error: String(e?.message || e), taskId: tid });
      }
      waited = true;
    }
  }
  return results;
}

export const businessInfo = (items, opts) => businessCheck("my_business_info", items, opts);
export const businessReviews = (items, opts) => businessCheck("reviews", items, opts);
export const businessUpdates = (items, opts) => businessCheck("my_business_updates", items, opts);
export const businessExtendedReviews = (items, opts) => businessCheck("extended_reviews", items, opts);

// --- Business Listings: every shop in an area (phase L3, PAID, per client switch "All shops nearby") -------------------
//
// A database of Google businesses, searched live: $0.012 a call plus $0.00036 for each business returned
// (src/lib/dataforseo/prices.ts). The category list is free.

/** DataForSEO's category list ({ id: name }) as [{ id, name }]. FREE. */
export async function listingsCategories({ login, password, signal } = {}) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const json = await dfsRequest("/v3/business_data/business_listings/categories", "GET", authHeader(login, password), undefined, signal);
  const r = json?.tasks?.[0]?.result;
  const cats = Array.isArray(r) ? r[0]?.categories ?? r : r?.categories ?? r;
  if (Array.isArray(cats)) return cats.map((c) => ({ id: String(c.category_id ?? c.id ?? ""), name: String(c.category_name ?? c.name ?? "") })).filter((c) => c.id && c.name);
  if (cats && typeof cats === "object") return Object.entries(cats).filter(([, n]) => typeof n === "string").map(([id, name]) => ({ id, name }));
  return [];
}

/** A `business_listing` item reduced to what the area view keeps. */
export function parseListing(it) {
  if (!it || typeof it !== "object" || !it.cid) return null;
  return {
    cid: String(it.cid),
    title: String(it.title ?? ""),
    ...(it.category ? { category: String(it.category) } : {}),
    categories: Array.isArray(it.additional_categories) ? it.additional_categories.filter((c) => typeof c === "string").slice(0, 10) : [],
    ...(typeof it.rating?.value === "number" ? { rating: it.rating.value } : {}),
    ...(typeof it.rating?.votes_count === "number" ? { reviews: it.rating.votes_count } : {}),
    ...(typeof it.is_claimed === "boolean" ? { claimed: it.is_claimed } : {}),
    domain: typeof it.domain === "string" && it.domain ? it.domain.toLowerCase().replace(/^www\./, "") : null,
    ...(typeof it.phone === "string" && it.phone ? { phone: it.phone } : {}),
    ...(typeof it.address === "string" && it.address ? { address: it.address.slice(0, 300) } : {}),
    ...(typeof it.latitude === "number" && typeof it.longitude === "number" ? { lat: it.latitude, lng: it.longitude } : {}),
    listedSince: typeof it.first_seen === "string" ? it.first_seen.slice(0, 10) : null,
  };
}

/**
 * Search the listings database for businesses in these categories within `radiusKm` of a point: the busiest (most reviews) first, at most `limit`.
 * LIVE and PAID: the caller reserves the cost first (the call plus `limit` businesses is the most it can be).
 * @returns {Promise<{ total: number, shops: object[], checkUrl?: string }>}
 */
export async function listingsSearch({ login, password, categories, lat, lng, radiusKm = 25, limit = 150, signal }) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  if (!Array.isArray(categories) || !categories.length) throw new Error("categories are required");
  const body = [{ categories: categories.slice(0, 10), location_coordinate: `${lat},${lng},${radiusKm}`, limit: Math.min(1000, Math.max(1, Math.floor(limit))), order_by: ["rating.votes_count,desc"] }];
  const json = await dfsRequest("/v3/business_data/business_listings/search/live", "POST", authHeader(login, password), body, signal);
  const task = json?.tasks?.[0];
  if (task?.status_code && task.status_code >= 40000 && task.status_code !== 40102) throw new Error(task.status_message || `status ${task.status_code}`);
  const r = task?.result?.[0] ?? {};
  const shops = (Array.isArray(r.items) ? r.items : []).map(parseListing).filter(Boolean);
  return { total: typeof r.total_count === "number" ? r.total_count : shops.length, shops };
}

// --- Keywords Data: Google Ads search volume per city (phase D, PAID, per client switch "Keyword volumes") ---------------
//
// $0.06 a TASK of up to 1,000 keywords (src/lib/dataforseo/prices.ts), standard queue: the answer arrives in 1-3 hours, so a task is
// posted, its id kept, and collected later (collecting is free). The location list is free.

/** Google Ads' US locations: [{ location_code, location_name, location_code_parent, location_type }]. FREE. */
export async function adsLocations({ login, password, signal } = {}) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const json = await dfsRequest("/v3/keywords_data/google_ads/locations/us", "GET", authHeader(login, password), undefined, signal);
  const rows = json?.tasks?.[0]?.result;
  return Array.isArray(rows) ? rows : [];
}

/** One keyword row of a search_volume result. */
export function parseVolumeItem(it) {
  if (!it || typeof it.keyword !== "string") return null;
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    keyword: it.keyword,
    volume: n(it.search_volume),
    cpc: n(it.cpc),
    competition: typeof it.competition === "string" ? it.competition : null,
    lowBid: n(it.low_top_of_page_bid),
    highBid: n(it.high_top_of_page_bid),
    monthly: Array.isArray(it.monthly_searches) ? it.monthly_searches.slice(0, 12).map((m) => ({ year: m.year, month: m.month, volume: n(m.search_volume) })) : [],
  };
}

/** Post ONE search-volume task (up to 1,000 keywords) for a location code. PAID ($0.06): the caller reserves first. Returns the task id. */
export async function volumesPost({ login, password, keywords, locationCode, signal }) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  if (!Array.isArray(keywords) || !keywords.length) throw new Error("keywords are required");
  if (typeof locationCode !== "number") throw new Error("a location code is required");
  // Google Ads' limits: a keyword over 80 characters or 10 words is left out (never cut short: it would not match the tracked one, and a long phrase can fail the whole task).
  const fit = keywords.filter((k) => String(k).length <= 80 && String(k).trim().split(/\s+/).length <= 10).slice(0, 1000);
  if (!fit.length) throw new Error("every keyword is longer than Google Ads allows (80 characters, 10 words)");
  const body = [{ keywords: fit.map(String), location_code: locationCode, language_code: "en" }];
  const json = await dfsRequest("/v3/keywords_data/google_ads/search_volume/task_post", "POST", authHeader(login, password), body, signal);
  const t = json?.tasks?.[0];
  // A task that was created is 20100. Anything else carries an id sometimes (a rejected task), and is not a task to wait for.
  if (!t?.id || t.status_code !== 20100) throw new Error(t?.status_message || `DataForSEO did not create the task (status ${t?.status_code ?? "none"})`);
  return String(t.id);
}

/** Read a posted task (FREE). { status: "ready" | "pending" | "failed", items?, error? }. */
export async function volumesGet({ login, password, id, signal }) {
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const json = await dfsRequest(`/v3/keywords_data/google_ads/search_volume/task_get/${encodeURIComponent(id)}`, "GET", authHeader(login, password), undefined, signal);
  const t = Array.isArray(json.tasks) ? json.tasks[0] : null;
  const code = t?.status_code;
  if (code === 20000) {
    const r = t.result;
    const rows = Array.isArray(r) ? (r[0]?.items ?? r) : [];
    return { status: "ready", items: rows.map(parseVolumeItem).filter(Boolean) };
  }
  if (code === 20100 || code === 40601 || code === 40602 || /not found|in queue/i.test(t?.status_message || "")) return { status: "pending" };
  return { status: "failed", error: t?.status_message || `status ${code}` };
}
