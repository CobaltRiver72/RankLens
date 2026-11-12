// ---------------------------------------------------------------------------
// Live data source: read the hosted RankLens vault instead of exported files.
//
// The file-based loader needs one manual "Export for MCP" per project. At 35
// clients that is 35 exports every time anything changes, which in practice
// means the data Claude sees is whatever was exported once, months ago.
//
// The hosted app already serves its whole database over two requests, and
// scripts/vault-pull.mjs has been doing exactly this for backups:
//
//     POST {url}/auth/login   password=...        -> session cookie
//     GET  {url}/__vault/snapshot  Cookie: ...    -> the entire database
//
// SHAPE ADAPTER. The two formats are not the same and this is the whole trick.
// An export is per-project with plural named arrays:
//     { format, project: {...}, queryRows: [...], pageRows: [...] }
// The vault is one table-shaped object covering EVERY project:
//     { project: [...], queryRow: [...], pageRow: [...] }
// So the vault is fetched once and split by projectId into export-shaped
// objects. Every one of the server's existing tools then works unchanged —
// this file adds a source, it does not touch the query layer.
//
// Credentials come from the environment and are never written to disk here. The
// password is the operator's own site password; it is sent to their own host
// over HTTPS and used for nothing else.
// ---------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";

/** The name of the MCP tool now running, so every request it makes can say who is asking (the server's spend ledger reads it). */
export const runningTool = new AsyncLocalStorage();

/**
 * Tables carried through to a project's export object.
 *
 * Most of the snapshot is dropped right after the split so a 180 MB payload
 * does not stay resident for the process's life — linkVendor, sourceLibrary,
 * domainMetricsResult and the run checkpoints are large and no per-project
 * tool touches them. (serpCheck is kept now: serp_snapshot and rank_history
 * read it. The write tools read what they change fresh, through
 * /__vault/tables, never from this cache.)
 *
 * But this map MUST agree with exportProjectData, because both produce the
 * same declared shape and the MCP server reads either one. It did not: the
 * downloaded file carried sitePages, linkVerdicts and intakeAnswers and the
 * vault — which vaultConfigured() makes the DEFAULT source — carried none of
 * them, while both announced themselves as "ranklens-export". A tool written
 * against intakeAnswers would have worked against a stale file on disk and
 * silently returned nothing against the live data, which is the opposite of
 * the failure anyone would guess at. All three are small: a client's whole
 * intake is tens of rows and its page inventory is hundreds.
 */
const KEEP = {
  snapshot: "snapshots",
  queryRow: "queryRows",
  pageRow: "pageRows",
  dateRow: "dateRows",
  queryPageRow: "queryPageRows",
  deviceRow: "deviceRows",
  countryRow: "countryRows",
  gamePlanItem: "gamePlan",
  tag: "tags",
  annotation: "annotations",
  backlinkImport: "backlinkImports",
  verificationResult: "verificationResults",
  linkAction: "linkActions",
  workItem: "workItems",
  trackedKeyword: "trackedKeywords",
  profileEntry: "profileEntries",
  servicePage: "servicePages",
  sitePage: "sitePages",
  linkVerdict: "linkVerdicts",
  intakeAnswer: "intakeAnswers",
  serpCheck: "serpChecks",
  domainPrimary: "domainPrimaries",
  issue: "issues",
  linkPlanItem: "linkPlanItems",
  linkBudget: "linkBudgets",
  placementKit: "placementKits",
  placementVersion: "placementVersions",
  authorProfile: "authorProfiles",
  prRelease: "prReleases",
  syndication: "syndications",
  googleUpdate: "googleUpdates",
  reportAgency: "reportAgencies",
  lmDecision: "lmDecisions",
};

// How long the copy is trusted when /meta cannot say whether the vault moved
// (the host is down or rate-limiting /meta). Normally the copy is checked
// against /meta on every read and reused only while the vault has not moved.
const DEFAULT_TTL_MS = 5 * 60 * 1000;

// A burst of tool calls inside this window shares one /meta check.
const BURST_MS = 3000;

// Longest a 429 is waited out before giving up. The server's windows are 60 s,
// so its Retry-After never legitimately exceeds this.
const MAX_RETRY_WAIT_MS = 60 * 1000;

/**
 * The copy: the tables splitByProject reads, the vault version (mtime) they are, that version's per-table fingerprints when
 * the server gave them (null: the next change is a full fetch), and the split result the tools read.
 * @type {null | { at: number, checkedAt: number, mtimeMs: number|undefined, hashes: Record<string,string>|null, tables: Record<string, any>, projects: object[] }}
 */
let cache = null;
let inflight = null; // Promise<object[]> while a check or fetch is running
let jar = null; // session cookie, reused until the server says 401

function base() {
  return (process.env.RANKLENS_URL || "").replace(/\/+$/, "");
}

/**
 * An in-process way to reach the server's own routes, for code that runs INSIDE the RankLens server (the /api/v1 read
 * API reuses these tools' functions rather than forking them). Called as transport(pathAndQuery, init) → a fetch
 * Response. Unset (the MCP's normal case), requests go over HTTPS with the operator's password as before.
 */
let transport = null;
export function setTransport(fn) {
  transport = fn;
}

export function vaultConfigured() {
  return !!transport || (!!base() && !!process.env.RANKLENS_PASSWORD);
}

async function signIn() {
  const res = await fetch(`${base()}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: process.env.RANKLENS_PASSWORD || "" }),
    redirect: "manual",
  });
  const setCookie = res.headers?.get?.("set-cookie");
  if (!setCookie) {
    throw new Error(
      `RankLens sign-in failed (HTTP ${res.status}). Check RANKLENS_PASSWORD, and that RANKLENS_URL is the site root.`,
    );
  }
  // Only the name=value pair travels back; the attributes are for browsers.
  return setCookie.split(";")[0];
}

/**
 * Split the table-shaped vault into per-project export-shaped objects.
 *
 * Rows are bucketed by projectId in ONE pass per table rather than filtering
 * per project — at 35 projects and ~600k rows the naive nested filter is 21
 * million comparisons per refresh.
 */
function splitByProject(snapshot) {
  const projects = Array.isArray(snapshot.project) ? snapshot.project : [];
  const out = new Map();
  for (const p of projects) {
    // The version exportProjectData writes. Two producers of one shape
    // announcing different versions is how a consumer comes to trust the
    // wrong one.
    out.set(p.id, { format: "ranklens-export", version: 9, source: "hosted-vault", project: p });
  }

  for (const [table, key] of Object.entries(KEEP)) {
    // Every bucket gets every array, even for a table the vault does not have
    // yet: the tools read p.snapshots.length and friends unguarded, so a
    // missing key was a TypeError on every call instead of an empty answer.
    for (const bucket of out.values()) bucket[key] = [];
    const rows = snapshot[table];
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      const b = out.get(r.projectId);
      if (b) b[key].push(r);
    }
  }

  // The raw backlink rows are NOT in the vault any more (server/backlinkStore.mjs): every client starts with none, and the tools that read them ask
  // the store for ONE client's rows when they need them (mcp/linkRows.mjs). Fetching the table here is what grew past what a string can hold.
  for (const bucket of out.values()) bucket.backlinkRows = [];

  // playbook is global rather than project-scoped, so every project gets the
  // whole set — a workItem's playbookId must resolve for the campaign tools.
  const playbooks = Array.isArray(snapshot.playbook) ? snapshot.playbook : [];
  for (const bucket of out.values()) bucket.playbooks = playbooks;

  // backlinkMeta is keyed by projectId in its `id` field, not a projectId column.
  const metas = Array.isArray(snapshot.backlinkMeta) ? snapshot.backlinkMeta : [];
  for (const m of metas) {
    const b = out.get(m.id);
    if (b) b.backlinkMeta = m;
  }

  return [...out.values()];
}

/**
 * Fetch + split, reusing the copy only while the vault has not moved.
 *
 * THE COPY USED TO LIVE FOR 5 MINUTES, WHATEVER HAPPENED. The owner would fix
 * something in the app, ask Claude to check, and Claude read the copy from
 * before the fix and said it was still not done, for up to 5 minutes (and the
 * same after Claude's own writes). Now every read asks /meta (a stat, ~0.1 s)
 * for the vault's version and reuses the copy only when it is the same; a
 * change saved in the app or by a write tool is seen on the very next read.
 * Calls within BURST_MS of a check share it, so a burst is still one /meta.
 *
 * The cache alone did not make a burst one request. A client fires several tool
 * calls at once, and with the cache cold (first call, or straight after
 * refresh_data) every one of them missed it, signed in, and downloaded the
 * whole database in parallel — six calls, six logins, six copies of a payload
 * that is 80+ MB on the real vault, and the host's 10-per-minute snapshot
 * ceiling gone in one turn. Concurrent callers now share the one fetch in
 * flight.
 */
export async function loadFromVault() {
  if (cache && Date.now() - cache.checkedAt < BURST_MS) return cache.projects;
  if (!inflight) inflight = (cache ? catchUp(cache) : fetchVault()).finally(() => (inflight = null));
  return inflight;
}

/** The tables splitByProject reads: everything else in the snapshot is dropped. */
const SPLIT_TABLES = new Set([...Object.keys(KEEP), "project", "playbook", "backlinkMeta"]);
const pickSplitTables = (snapshot) => Object.fromEntries([...SPLIT_TABLES].filter((t) => t in snapshot).map((t) => [t, snapshot[t]]));

/**
 * Bring the copy up to the vault's version. Same version: reuse it. Moved: fetch only the tables whose fingerprint changed
 * (as the browser does, vault.ts pullChanged), and the whole snapshot only when that cannot be done safely.
 */
async function catchUp(held) {
  const meta = await authedFetch("/__vault/meta?tables=1", {}, { waitOn429: false }).catch(() => null);
  const m = meta?.ok ? await meta.json().catch(() => null) : null;
  if (typeof m?.mtimeMs !== "number") {
    // /meta could not answer: trust the copy for the TTL, as before.
    const ttl = Number(process.env.RANKLENS_CACHE_MS || DEFAULT_TTL_MS);
    if (Date.now() - held.at < ttl) return held.projects;
    return fetchVault();
  }
  if (m.mtimeMs === held.mtimeMs) {
    held.checkedAt = Date.now();
    return held.projects;
  }
  const now = m.tableHashes;
  const base = held.hashes;
  if (!now || !base || [...SPLIT_TABLES].some((t) => t in base && !(t in now))) return fetchVault();
  const changed = [...SPLIT_TABLES].filter((t) => base[t] !== now[t]);
  if (changed.length === 0) {
    // Only tables no tool reads changed (vendor directory, run checkpoints...).
    Object.assign(held, { mtimeMs: m.mtimeMs, hashes: now, checkedAt: Date.now() });
    return held.projects;
  }
  if (changed.length > 32) return fetchVault();
  const res = await authedFetch(`/__vault/tables?names=${encodeURIComponent(changed.join(","))}&hashes=1`, { headers: { "accept-encoding": "gzip" } }, { waitOn429: false }).catch(() => null);
  const r = res?.ok ? await res.json().catch(() => null) : null;
  const got = r?.tableHashes;
  if (!r?.tables || !got || typeof r.mtimeMs !== "number") return fetchVault();
  // A table not fetched moved again between the two reads: its rows are not in hand.
  if ([...SPLIT_TABLES].some((t) => !changed.includes(t) && got[t] !== base[t])) return fetchVault();
  const tables = { ...held.tables };
  for (const t of changed) tables[t] = r.tables[t] ?? [];
  const at = Date.now();
  cache = { at, checkedAt: at, mtimeMs: r.mtimeMs, hashes: got, tables, projects: splitByProject(tables) };
  return cache.projects;
}

/**
 * A signed-in request to the hosted site: signs in only when there is no
 * session or it was refused, and waits out one 429 for as long as the server's
 * Retry-After asks (unless waitOn429 is false: the caller has a way round it).
 * Shared by the vault read and the per-client GSC API.
 * @param {string} pathAndQuery e.g. "/api/gsc/summary?client=acme"
 */
export async function authedFetch(pathAndQuery, init = {}, { waitOn429 = true, retryAuth = true } = {}) {
  // Who is asking, for the server's spend ledger: every request made while one of Claude's tools runs says which tool it was (server/index.mjs reads it).
  const tool = runningTool.getStore();
  if (tool) init = { ...init, headers: { ...init.headers, "x-ranklens-source": "claude-mcp", "x-ranklens-tool": tool } };
  if (transport) return transport(pathAndQuery, init);
  const get = async () => {
    jar ??= await signIn();
    return fetch(`${base()}${pathAndQuery}`, { ...init, headers: { ...init.headers, Cookie: jar } });
  };
  let res = await get();
  if (res.status === 401 && retryAuth) {
    // Session expired or the site's session epoch was bumped: sign in afresh.
    jar = null;
    res = await get();
  }
  if (res.status === 429 && waitOn429) {
    const waitMs = Math.min(MAX_RETRY_WAIT_MS, 1000 * (Number(res.headers.get("retry-after")) || 30));
    console.error(`[ranklens] hosted site rate-limited; retrying in ${Math.round(waitMs / 1000)}s`);
    await new Promise((r) => setTimeout(r, waitMs));
    res = await get();
  }
  return res;
}

const getSnapshot = (opts) => authedFetch("/__vault/snapshot", { headers: { "accept-encoding": "gzip" } }, opts);

async function fetchVault() {
  // With a copy in hand, a rate-limited snapshot is not worth a minute's wait:
  // answer from the copy (the old behaviour for 5 minutes anyway) and say so in the log.
  const res = await getSnapshot({ waitOn429: !cache });
  if (res.status === 429 && cache) {
    console.error(`[ranklens] snapshot rate-limited; answering from the copy fetched ${Math.round((Date.now() - cache.at) / 1000)} s ago`);
    return cache.projects;
  }
  if (res.status === 429) {
    const retryAfterS = Number(res.headers.get("retry-after")) || 60;
    throw Object.assign(
      new Error(
        `Rate-limited by the hosted RankLens site (HTTP 429): retry after ${retryAfterS} s. It still was after waiting out one Retry-After, ` +
          "so something else on this network is reading the vault heavily — another MCP process, or a script looping on /__vault/snapshot.",
      ),
      { retryAfterS },
    );
  }
  // 404 is the vault saying "nothing has ever been saved here", which is a
  // different thing from a broken request and deserves different words.
  if (res.status === 404) {
    throw new Error(
      "The hosted vault is empty — nothing has been saved to it yet. Open RankLens in a browser and let it sync, then try again.",
    );
  }
  if (!res.ok) throw new Error(`Vault snapshot failed: HTTP ${res.status}`);

  const body = await res.json();
  // THE TABLES ARE NESTED UNDER `data`. The endpoint answers
  // {ok, mtimeMs, data:{project:[…], …}} — vaultCore.mjs builds that envelope
  // literally, as the string `{"ok":true,"mtimeMs":…,"data":` wrapped around
  // the stored object, so it can stream megabytes without a parse round trip.
  //
  // This read took `project` off the top level and so had never once worked
  // against the real server. Nobody noticed because RANKLENS_PASSWORD was
  // still the placeholder shipped in the setup notes: every call failed at
  // sign-in, and the 401 hid the second bug standing behind it. The first
  // thing that happened when the password was filled in was this.
  //
  // The unwrap is tolerant of a flat body too — the local dev vault file is
  // stored unwrapped, and a reader that works on both is one less thing to
  // get wrong when someone points this at a file instead of a host.
  const snapshot = body && typeof body === "object" && body.data && typeof body.data === "object" ? body.data : body;
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.project)) {
    throw new Error(
      "Vault snapshot was not the expected shape (no project table). The site answered, so this is a payload problem rather than a sign-in one.",
    );
  }
  const projects = splitByProject(snapshot);
  const mtimeMs = typeof body.mtimeMs === "number" ? body.mtimeMs : undefined;
  // This version's fingerprints, so the next change fetches only the tables it touched. The server computes them once per
  // version (every open tab asks too); if the vault already moved on they describe other bytes, and the next change is a full fetch.
  const meta = await authedFetch("/__vault/meta?tables=1", {}, { waitOn429: false }).catch(() => null);
  const m = meta?.ok ? await meta.json().catch(() => null) : null;
  const hashes = m?.tableHashes && m.mtimeMs === mtimeMs ? m.tableHashes : null;
  const at = Date.now();
  cache = { at, checkedAt: at, mtimeMs, hashes, tables: pickSplitTables(snapshot), projects };
  return projects;
}

/** Drop the cache so the next call refetches — used by the refresh tool. */
export function invalidateVaultCache() {
  cache = null;
}

export function vaultCacheAge() {
  return cache ? Date.now() - cache.at : null;
}

export { splitByProject as __splitByProject };
