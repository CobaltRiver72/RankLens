// DataForSEO index-check provider.
//
// Uses the Google Organic SERP endpoint with a `site:<url>` query: a page is
// "indexed" when an organic result URL normalizes to the page URL. Two modes:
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

async function dfsRequest(path, method, auth, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      authorization: auth,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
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

/** Pull the organic items array out of a task object, defensively. */
function organicItems(task) {
  const items = task?.result?.[0]?.items;
  return Array.isArray(items) ? items : [];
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

async function liveBatch(batch, auth, location, language) {
  const body = batch.map((it) => taskPayload(it, location, language));
  const json = await dfsRequest("/v3/serp/google/organic/live/advanced", "POST", auth, body);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  return batch.map((it, i) => {
    const task = tasks[i];
    // 40102 "No Search Results" IS the answer for a site: query on an unindexed
    // page — record not_found (indexed=false), never an error (an error would
    // be re-billed on every subsequent run).
    if (task?.status_code === 40102) return matchResult(it, []);
    if (!task || (task.status_code && task.status_code >= 40000)) {
      return errResult(it, task?.status_message || "No task result returned");
    }
    return matchResult(it, organicItems(task));
  });
}

/** Poll one task until ready or the batch deadline passes. Returns organic
 *  items, [] for "no results", or throws on a real failure/timeout. */
async function pollTaskItems(id, auth, deadline) {
  while (Date.now() < deadline) {
    const json = await dfsRequest(`/v3/serp/google/organic/task_get/advanced/${id}`, "GET", auth);
    const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
    const code = task?.status_code;
    // 20000 = ok/ready. 40102 = "No Search Results" — a definitive NOT-INDEXED
    // answer for site: queries, not an error.
    if (code === 20000) return organicItems(task);
    if (code === 40102) return [];
    // Pending states → keep polling: 20100 created, 40601 handed (pre-queue),
    // 40602 in queue.
    if (code && code !== 20100 && code !== 40601 && code !== 40602) {
      throw new Error(task?.status_message || `task_get status ${code}`);
    }
    await sleep(POLL_DELAY_MS);
  }
  throw new Error(`Timed out waiting for DataForSEO task ${id} — it stays retrievable (free) for 30 days`);
}

async function standardBatch(batch, auth, location, language) {
  const body = batch.map((it) => taskPayload(it, location, language));
  const json = await dfsRequest("/v3/serp/google/organic/task_post", "POST", auth, body);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  const deadline = Date.now() + BATCH_DEADLINE_MS;
  const out = [];
  for (let i = 0; i < batch.length; i++) {
    const it = batch[i];
    const id = tasks[i]?.id;
    if (!id) {
      out.push(errResult(it, tasks[i]?.status_message || "DataForSEO returned no task id"));
      continue;
    }
    try {
      out.push(matchResult(it, await pollTaskItems(id, auth, deadline)));
    } catch (e) {
      out.push(errResult(it, e?.message || e));
    }
  }
  return out;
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
 * timed out client-side and were billed but discarded.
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
  const { login, password, mode = "standard", location = DEFAULT_LOCATION, language = DEFAULT_LANGUAGE } = opts;
  if (!login || !password) {
    throw new Error("DataForSEO requires login and password.");
  }
  const auth = authHeader(login, password);
  const results = [];
  for (let i = 0; i < items.length; i += 100) {
    const batch = items.slice(i, i + 100);
    let batchResults;
    try {
      batchResults =
        mode === "live"
          ? await liveBatch(batch, auth, location, language)
          : await standardBatch(batch, auth, location, language);
    } catch (e) {
      // A batch-level failure (auth, network) is reported per item so the job
      // still returns a complete result set rather than aborting outright.
      batchResults = batch.map((it) => errResult(it, e?.message || e));
    }
    for (const r of batchResults) {
      results.push(r);
      if (onResult) onResult(r);
    }
  }
  return results;
}
