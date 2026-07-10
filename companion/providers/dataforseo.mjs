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
const POLL_ATTEMPTS = 20;
const POLL_DELAY_MS = 3000;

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
  return json || {};
}

function taskPayload(item, location, language) {
  return {
    keyword: "site:" + String(item.pageUrl),
    location_name: location,
    language_code: language,
    depth: 20,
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
    if (!task || (task.status_code && task.status_code >= 40000)) {
      return errResult(it, task?.status_message || "No task result returned");
    }
    return matchResult(it, organicItems(task));
  });
}

async function pollTaskItems(id, auth) {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    const json = await dfsRequest(`/v3/serp/google/organic/task_get/advanced/${id}`, "GET", auth);
    const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
    const code = task?.status_code;
    // 20000 = ok/ready. 20100 = task created, 40602 = task in queue → keep polling.
    if (code === 20000) return organicItems(task);
    if (code && code !== 20100 && code !== 40602) {
      throw new Error(task?.status_message || `task_get status ${code}`);
    }
    await sleep(POLL_DELAY_MS);
  }
  throw new Error("Timed out waiting for DataForSEO task to complete");
}

async function standardBatch(batch, auth, location, language) {
  const body = batch.map((it) => taskPayload(it, location, language));
  const json = await dfsRequest("/v3/serp/google/organic/task_post", "POST", auth, body);
  const tasks = Array.isArray(json.tasks) ? json.tasks : [];
  const out = [];
  for (let i = 0; i < batch.length; i++) {
    const it = batch[i];
    const id = tasks[i]?.id;
    if (!id) {
      out.push(errResult(it, tasks[i]?.status_message || "DataForSEO returned no task id"));
      continue;
    }
    try {
      out.push(matchResult(it, await pollTaskItems(id, auth)));
    } catch (e) {
      out.push(errResult(it, e?.message || e));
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
