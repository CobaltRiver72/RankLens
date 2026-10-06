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

const BASE = "https://api.dataforseo.com";
const DEFAULT_LOCATION = "United States";
const DEFAULT_LANGUAGE = "en";
const POLL_DELAY_MS = 5000;
// Standard-mode turnaround is ~5 min average, guaranteed within 45 — the old
// 60s-per-item budget timed out on virtually every queued task and discarded
// the PAID task ids. One wall-clock deadline covers the whole batch: once the
// queue catches up, later items resolve on their first poll.
const BATCH_DEADLINE_MS = 45 * 60 * 1000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeader(login, password) {
  return "Basic " + Buffer.from(`${login}:${password}`).toString("base64");
}

async function dfsRequest(path, method, auth, body, signal) {
  const res = await fetch(BASE + path, {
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
const NOT_FOUND_GRACE_MS = 2 * 60 * 1000;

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
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Cancelled");
    const json = await dfsRequest(`/v3/serp/google/${family}/task_get/advanced/${id}`, "GET", auth, undefined, signal);
    const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
    const code = task?.status_code;
    // 20000 = ok/ready. 40102 = "No Search Results" — a definitive empty
    // answer for the query, not an error.
    if (code === 20000) return organicItems(task);
    if (code === 40102) return [];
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
    await sleep(POLL_DELAY_MS);
  }
  throw new Error(`Timed out waiting for DataForSEO task ${id} — it stays retrievable (free) for 30 days`);
}

async function liveBatch(batch, auth, payloadFn, resultBuilder, signal, family = "organic") {
  const body = batch.map(payloadFn);
  const json = await dfsRequest(`/v3/serp/google/${family}/live/advanced`, "POST", auth, body, signal);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  return batch.map((it, i) => {
    const task = tasks[i];
    // 40102 "No Search Results" IS a valid answer (e.g. a site: query on an
    // unindexed page, or a keyword with no results at that location) — record
    // it as an empty result, never an error (an error would be re-billed on
    // every subsequent run).
    if (task?.status_code === 40102) return resultBuilder(it, []);
    if (!task || (task.status_code && task.status_code >= 40000)) {
      return resultBuilder(it, undefined, task?.status_message || "No task result returned");
    }
    return resultBuilder(it, organicItems(task));
  });
}

async function standardBatch(batch, auth, payloadFn, resultBuilder, signal, family = "organic") {
  const body = batch.map(payloadFn);
  const json = await dfsRequest(`/v3/serp/google/${family}/task_post`, "POST", auth, body, signal);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  const deadline = Date.now() + BATCH_DEADLINE_MS;
  const out = [];
  let waited = false;
  for (let i = 0; i < batch.length; i++) {
    const it = batch[i];
    const id = tasks[i]?.id;
    if (!id) {
      out.push(resultBuilder(it, undefined, tasks[i]?.status_message || "DataForSEO returned no task id"));
      continue;
    }
    // The task id travels with the result, success or not: a task that timed
    // out here is paid for and stays fetchable, free, for 30 days — but only
    // by someone who still knows its id.
    try {
      const items = await pollTaskItems(id, auth, deadline, { initialDelay: !waited, signal, family });
      out.push({ ...resultBuilder(it, items), taskId: id });
    } catch (e) {
      out.push({ ...resultBuilder(it, undefined, e?.message || e), taskId: id });
    }
    waited = true;
  }
  return out;
}

/** `onResult`, if given, fires as each BATCH finishes (not at the very end) —
 *  callers use it to stream progress (job.done/job.results) incrementally
 *  across a large multi-batch run, matching the pre-refactor timing exactly. */
async function runBatched(items, auth, mode, payloadFn, resultBuilder, onErrorResult, onResult, signal, family = "organic") {
  const results = [];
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
          : await standardBatch(batch, auth, payloadFn, resultBuilder, signal, family);
    } catch (e) {
      // A batch-level failure (auth, network) is reported per item so the job
      // still returns a complete result set rather than aborting outright.
      batchResults = batch.map((it) => onErrorResult(it, e?.message || e));
    }
    for (const r of batchResults) {
      results.push(r);
      onResult?.(r);
    }
  }
  return results;
}

// --- index-check (site: query → indexed/not_found) --------------------------

function taskPayload(item, location, language) {
  return {
    keyword: "site:" + String(item.pageUrl),
    location_name: location,
    language_code: language,
    // depth 10 (one SERP page) — a site:<exact-url> query returns 0–1 results,
    // and DataForSEO bills per 10 results: depth 20 silently DOUBLED the cost
    // of every check for nothing.
    depth: 10,
  };
}

function matchResult(item, items) {
  const key = normalizeUrl(item.pageUrl);
  let matched;
  for (const r of items) {
    const url = r?.url || r?.link;
    if (!url) continue;
    if (key && normalizeUrl(url) === key) {
      matched = url;
      break;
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

/** Build a Google Organic Advanced task payload for a real keyword search
 *  (not a `site:` query) — this is what the SERP Tracker feature runs. */
function serpTaskPayload(item, language) {
  const payload = {
    keyword: String(item.keyword),
    language_code: language,
    device: item.device === "mobile" ? "mobile" : "desktop",
    // How many results to read, 10–100 in whole pages. DataForSEO bills per 10
    // results, so depth 100 costs ten times depth 10 — the caller chooses (and
    // shows the price first); a caller that does not say gets one page, the
    // old behaviour, so nothing costs more by accident.
    depth: serpDepth(item.depth),
  };
  // location_code and location_name are mutually exclusive per DataForSEO's
  // docs — prefer the numeric code (exact, no ambiguity) when the caller has
  // one (e.g. a US state picked from a verified list); fall back to the free-
  // text name for arbitrary "local" city/place entries.
  if (item.locationCode != null) payload.location_code = item.locationCode;
  else payload.location_name = item.locationName || DEFAULT_LOCATION;
  return payload;
}

/** Trim a raw DataForSEO items array to what the SERP Tracker UI needs. Keeps
 *  the full SERP module structure (organic + local_pack + whatever else
 *  Google showed — never collapsed to a single number) but drops SERP-layout
 *  metadata (xpath/rectangle/position/page) nothing here reads. */
function trimSerpItems(rawItems) {
  const out = [];
  for (const it of rawItems) {
    if (!it || typeof it.type !== "string") continue;
    const row = {
      type: it.type,
      rankGroup: it.rank_group,
      rankAbsolute: it.rank_absolute,
    };
    if (it.title) row.title = it.title;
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

function serpResult(item, rawItems) {
  const items = trimSerpItems(rawItems || []);
  return {
    id: item.id,
    keyword: item.keyword,
    checkedAt: Date.now(),
    items,
    itemTypes: [...new Set(items.map((it) => it.type))],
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

function buildSerpResult(item, items, error) {
  return error !== undefined ? serpErrResult(item, error) : serpResult(item, items);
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
  const { login, password, mode = "standard", language = DEFAULT_LANGUAGE, signal } = opts;
  if (!login || !password) {
    throw new Error("DataForSEO requires login and password.");
  }
  const auth = authHeader(login, password);
  const payloadFn = (it) => serpTaskPayload(it, language);
  return runBatched(items, auth, mode, payloadFn, buildSerpResult, (it, e) => serpErrResult(it, e), onResult, signal);
}


// --- mapsCheck (Google Maps SERP: the map pack's top 10, and beyond) -------------------------------
//
// The organic SERP only carries Google's 3-result local pack. The Maps endpoint
// (`/v3/serp/google/maps/{task_post,task_get/advanced,live/advanced}`) lists the businesses Google Maps
// shows for the keyword at that place, up to 100 (700 allowed). Billed per SERP of up to 100 results:
// $0.0006 standard queue, $0.0012 priority, $0.002 live (dataforseo.com, checked 2026-10-06).

/** The Maps task for one keyword: depth in results (default 20: Google Maps lists 20 a page; one SERP is billed up to 100). */
function mapsTaskPayload(item, language) {
  const payload = {
    keyword: String(item.keyword),
    language_code: language,
    device: item.device === "mobile" ? "mobile" : "desktop",
    depth: Math.min(100, Math.max(10, Math.ceil((Number(item.depth) || 20) / 10) * 10)),
  };
  if (item.locationCode != null) payload.location_code = item.locationCode;
  else payload.location_name = item.locationName || DEFAULT_LOCATION;
  return payload;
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
    if (it.address) row.address = it.address;
    if (it.category) row.category = it.category;
    if (it.phone) row.phone = it.phone;
    if (it.rating && typeof it.rating === "object") {
      if (it.rating.value != null) row.ratingValue = it.rating.value;
      if (it.rating.votes_count != null) row.ratingVotes = it.rating.votes_count;
    }
    out.push(row);
  }
  return out;
}

function buildMapsResult(item, rawItems, error) {
  if (error !== undefined) return { id: item.id, keyword: item.keyword, checkedAt: Date.now(), items: [], itemTypes: [], error: String(error) };
  const items = trimMapsItems(rawItems || []);
  return { id: item.id, keyword: item.keyword, checkedAt: Date.now(), items, itemTypes: items.length ? ["maps"] : [] };
}

/**
 * Google Maps SERP for each {keyword, location, device}: the businesses in Google Maps' order.
 * @param {{id:string,keyword:string,locationCode?:number,locationName?:string,device?:"desktop"|"mobile",depth?:number}[]} items
 * @param {{login?:string,password?:string,mode?:"standard"|"live",language?:string}} opts
 */
export async function mapsCheck(items, opts = {}, onResult) {
  const { login, password, mode = "standard", language = DEFAULT_LANGUAGE, signal } = opts;
  if (!login || !password) throw new Error("DataForSEO requires login and password.");
  const auth = authHeader(login, password);
  const payloadFn = (it) => mapsTaskPayload(it, language);
  return runBatched(items, auth, mode, payloadFn, buildMapsResult, (it, e) => buildMapsResult(it, undefined, e?.message || e), onResult, signal, "maps");
}
