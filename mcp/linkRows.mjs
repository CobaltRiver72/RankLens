// ---------------------------------------------------------------------------
// A client's backlink rows, from the server's backlink store (server/backlinkStore.mjs) — not from the vault.
//
// The vault used to carry every client's raw backlink rows, and `splitByProject` (vaultSource.mjs) filled each client's export-shaped object
// with `backlinkRows`. Past ~512 MB that read could not be built as a string at all. The rows now live in their own SQLite store, and the
// vault keeps only each import's small record (`backlinkImports`), so every reader asks for ONE client's rows, only when it needs them.
//
//   await ensureBacklinkRows(exp)            fills exp.backlinkRows with the rows of the client's CURRENT imports (what reconcile reads)
//   await ensureBacklinkRows(exp, {all:true})  … of every import, superseded ones too (triage, the diff between two imports)
//
// An `exp` that already has rows (a downloaded export file, a dev vault, an older server that still holds them in the vault) is left alone.
// Rows are kept for the last few clients read and dropped after (a client's rows are tens of MB parsed), and re-read when the store's
// per-client counter (`rev`) says anything was written since.
//
// Where the rows come from: over HTTP from /api/backlinks/stream (the MCP, NDJSON, never one string), or — inside the RankLens server, where
// a fetch to itself would buffer the whole answer — straight from the store (`setBacklinkRowSource`).
// ---------------------------------------------------------------------------

import { authedFetch } from "./vaultSource.mjs";
import { currentBacklinkSet } from "./engine.mjs";

/** (projectId, importIds, {signal}) → rows[]; the server sets this to read its own store directly. */
let source = null;
/** (projectId) → rev number, for the same reason. */
let revOf = null;
export function setBacklinkRowSource(rowsFn, revFn) {
  source = rowsFn;
  revOf = revFn;
}

const KEEP = 3; // clients whose rows are held at once
const held = new Map(); // `${projectId}|${scope}` → { rev, key, rows, released }

/** Point an export's `backlinkRows` at a held entry. Not enumerable (a copy of the export does not drag the rows along); reading it after the entry was released says so, never an empty list. */
function attach(exp, entry) {
  Object.defineProperty(exp, "backlinkRows", {
    configurable: true,
    enumerable: false,
    get() {
      if (entry.released) throw new Error("That client's backlink rows were released from memory to make room for other clients: run the tool again.");
      return entry.rows;
    },
    set(v) {
      Object.defineProperty(exp, "backlinkRows", { value: v, writable: true, configurable: true, enumerable: true });
      Object.defineProperty(exp, "__rowEntry", { value: null, configurable: true, enumerable: false, writable: true });
    },
  });
  Object.defineProperty(exp, "__rowEntry", { value: entry, configurable: true, enumerable: false, writable: true });
}

function release(entry) {
  entry.released = true;
  entry.rows = null;
}

async function httpRev(projectId) {
  const res = await authedFetch(`/api/backlinks/rev?client=${encodeURIComponent(projectId)}`, {}, { waitOn429: true });
  if (res.status === 503 || res.status === 404) return null; // no store on this server: the vault holds the rows, as it did
  if (!res.ok) throw new Error(`The backlink store did not answer (HTTP ${res.status}).`);
  const j = await res.json();
  return typeof j?.rev === "number" ? j.rev : null;
}

async function httpRows(projectId, importIds) {
  const q = new URLSearchParams({ client: projectId });
  if (importIds) q.set("imports", importIds.join(","));
  const res = await authedFetch(`/api/backlinks/stream?${q}`, { headers: { "accept-encoding": "gzip" } });
  if (!res.ok) throw new Error(`The backlink store did not answer (HTTP ${res.status}).`);
  const rows = [];
  const dec = new TextDecoder();
  let rest = "";
  for await (const chunk of res.body) {
    rest += dec.decode(chunk, { stream: true });
    let i;
    while ((i = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      if (line) rows.push(JSON.parse(line));
    }
  }
  rest += dec.decode();
  if (rest.trim()) rows.push(JSON.parse(rest));
  return rows;
}

/**
 * @param {{ project: { id: string }, backlinkImports?: any[], backlinkRows?: any[] }} exp
 * @param {{ all?: boolean }} [o]
 * @returns the same exp, with backlinkRows filled
 */
export async function ensureBacklinkRows(exp, { all = false } = {}) {
  if (!exp?.project?.id) return exp;
  const own = exp.__rowEntry;
  // Rows already here that did not come from the store (a downloaded export file, a dev vault, an older server): left alone.
  if (!own && Array.isArray(exp.backlinkRows) && exp.backlinkRows.length > 0) return exp;
  const imports = Array.isArray(exp.backlinkImports) ? exp.backlinkImports : [];
  if (!imports.length) return exp;
  const wanted = all ? imports : currentBacklinkSet(imports);
  const ids = wanted.map((i) => i.id).sort();
  const scope = all ? "all" : "cur";
  const hk = `${exp.project.id}|${scope}`;
  const key = ids.join(",");

  const rev = revOf ? revOf(exp.project.id) : await httpRev(exp.project.id);
  if (rev == null) return exp; // no store on this server: the vault holds the rows, as it did
  const hit = held.get(hk);
  if (hit && !hit.released && hit.rev === rev && hit.key === key) {
    held.delete(hk);
    held.set(hk, hit); // most recent last
    attach(exp, hit);
    return exp;
  }
  const rows = source ? await source(exp.project.id, ids) : await httpRows(exp.project.id, ids);
  if (!rows.length && wanted.some((i) => Number(i.rowCount) > 0)) {
    throw new Error(
      `${exp.project.name ?? exp.project.id}'s backlink rows are not in the backlink store (its imports list ${wanted.reduce((n, i) => n + (Number(i.rowCount) || 0), 0)} rows, the store has none). ` +
        "They are moved out of the vault when the server starts (GET /api/backlinks/migrate says where that stands): try again in a few minutes, and say so if it stays this way.",
    );
  }
  if (hit) release(hit);
  const entry = { rev, key, rows, released: false };
  held.set(hk, entry);
  while (held.size > KEEP) {
    const oldest = held.keys().next().value;
    release(held.get(oldest));
    held.delete(oldest);
  }
  attach(exp, entry);
  return exp;
}

/** The store's write counter for a client (null: no store here). Changes whenever an import, row or retirement is written for the client. */
export async function backlinkRev(projectId) {
  return revOf ? revOf(projectId) : httpRev(projectId);
}

/** Forget what is held (a test, or after a write the caller made itself). */
export function clearBacklinkRowCache() {
  for (const e of held.values()) release(e);
  held.clear();
}

/** Which source domains have links, and in which clients — across every client unless `client` names one. { present: Set, clients: Map(domain → [{ projectId, rows, links }]) } */
export async function domainLookup(domains, client = null) {
  const q = new URLSearchParams({ domains: domains.join(",") });
  if (client) q.set("client", client);
  const res = await authedFetch(`/api/backlinks/domain-lookup?${q}`);
  if (res.status === 503 || res.status === 404) return { present: new Set(), clients: new Map(), noStore: true };
  if (!res.ok) throw new Error(`The backlink store did not answer (HTTP ${res.status}).`);
  const j = await res.json();
  return { present: new Set(j.present ?? []), clients: new Map(Object.entries(j.clients ?? {})), noStore: false };
}
