// Browser-pushed caches the companion persists to disk so read routes work
// even when no browser tab is open — the same reasoning as gsc.mjs's stored
// refresh token, applied to two more things the companion has no way to know
// on its own: which clients/projects exist, and what backlinks they have.
//
// Both are opportunistically overwritten whenever the browser has fresh data
// (see src/lib/backlinks/companionSync.ts) and served as-is on read; every
// response includes when it was last pushed so a caller can tell fresh data
// from a stale cache (this project's data rules explicitly forbid an empty or
// stale-looking response reading as "everything is fine" — see clients.json's
// pushedAt / getClients()'s staleness note used by the /v1/health/clients route).
//
// Read/write pattern mirrors gsc.mjs exactly (atomic tmp+rename JSON files
// under companion/data/, gitignored).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// RANKLENS_DATA_DIR because the default lives INSIDE the checkout, and a host
// that replaces the app directory on every deploy would destroy the Google
// refresh token and every cache with it. Local dev keeps the old path.
const DATA_DIR = process.env.RANKLENS_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
const CLIENTS_PATH = path.join(DATA_DIR, "clients.json");
const BACKLINKS_DIR = path.join(DATA_DIR, "backlinks");

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

// Owner-only (client data), and compact: a backlinks cache is tens of MB, and
// two-space indentation made every push write roughly half again as much.
function writeJsonAtomic(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.tmp${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

// --- client registry ---------------------------------------------------------

/**
 * @param {{clientId:string,projectId:string,name:string,domain?:string,gscProperty?:string}[]} clients
 */
export function saveClients(clients) {
  writeJsonAtomic(CLIENTS_PATH, { clients, pushedAt: Date.now() });
}

/** @returns {{clients:object[], pushedAt:number|null}} */
export function getClientsRaw() {
  return readJson(CLIENTS_PATH, { clients: [], pushedAt: null });
}

export function getClients() {
  return getClientsRaw().clients;
}

export function resolveClient(clientId) {
  return getClients().find((c) => c.clientId === clientId) ?? null;
}

// --- backlinks cache (one file per client) -----------------------------------

function backlinksPath(clientId) {
  // clientId is a slug (lowercase, hyphenated) validated by the caller before
  // this is ever reached — see server.mjs's CLIENT_ID_RE guard — but re-check
  // here too since this builds a filesystem path from it.
  return path.join(BACKLINKS_DIR, `${clientId}.json`);
}

/** @param {string} clientId @param {object[]} rows normalized backlink rows */
export function saveBacklinks(clientId, rows) {
  writeJsonAtomic(backlinksPath(clientId), { clientId, rows, pushedAt: Date.now() });
}

/** Remove one client's backlink cache (its project was deleted). @returns {boolean} whether there was one */
export function deleteBacklinks(clientId) {
  try {
    fs.unlinkSync(backlinksPath(clientId));
    return true;
  } catch (e) {
    if (e?.code === "ENOENT") return false;
    throw e;
  }
}

/** @returns {{clientId:string, rows:object[], pushedAt:number}|null} */
export function getBacklinksRaw(clientId) {
  return readJson(backlinksPath(clientId), null);
}

/**
 * Whether a cache exists and when it was written, WITHOUT parsing it. The
 * health route asked this of every client by reading and parsing each whole
 * cache, tens of MB apiece, to report one timestamp. The file is written once
 * per push, so its mtime is that push.
 * @returns {{pushedAt:number}|null}
 */
export function getBacklinksMeta(clientId) {
  try {
    return { pushedAt: fs.statSync(backlinksPath(clientId)).mtimeMs };
  } catch {
    return null;
  }
}
