// ---------------------------------------------------------------------------
// What LinkMap's Planning workspace writes to RankLens (docs/LINKMAP-API-CONTRACT.md §15), in the market store's database (so the daily
// off-server backup carries it, docs/DATA-PLAN.md §3.1) and never the vault:
//
//   serp_request   the searches LinkMap asks the owner to have checked (§15.1): asked → run | declined. Nothing here runs a check.
//   page_patch     a page rewrite LinkMap handed to the web team (§15.4): kept for good; the same patchId twice is stored once.
//   kit_revision   an edited backlink article from LinkMap (§15.3): a NEW row, never written over the owner's article; the owner accepts or
//                  dismisses it, and an accepted one keeps the text it replaced.
//
// Nothing is ever deleted. Text is kept as received; it passes server/lmGuard.mjs when it is shown.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";

export const WORKSPACE_SCHEMA = `
CREATE TABLE IF NOT EXISTS serp_request (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  query TEXT NOT NULL,
  location TEXT,
  device TEXT NOT NULL,
  why TEXT,
  page TEXT,
  state TEXT NOT NULL,
  asked_at INTEGER NOT NULL,
  decided_at INTEGER,
  check_id TEXT
);
CREATE INDEX IF NOT EXISTS serp_request_client ON serp_request (client, state, asked_at);
CREATE TABLE IF NOT EXISTS page_patch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL,
  patch_id TEXT NOT NULL,
  page TEXT NOT NULL,
  page_key TEXT NOT NULL,
  handed_over_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  keyword TEXT,
  version TEXT,
  layer TEXT,
  body TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS page_patch_id ON page_patch (client, patch_id);
CREATE INDEX IF NOT EXISTS page_patch_page ON page_patch (client, page_key, handed_over_at);
CREATE TABLE IF NOT EXISTS kit_revision (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  item_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  title TEXT,
  text TEXT NOT NULL,
  anchor TEXT,
  note TEXT,
  scores TEXT,
  hash TEXT NOT NULL,
  state TEXT NOT NULL,
  decided_at INTEGER,
  replaced_title TEXT,
  replaced_text TEXT
);
CREATE INDEX IF NOT EXISTS kit_revision_item ON kit_revision (client, item_id, received_at);
CREATE UNIQUE INDEX IF NOT EXISTS kit_revision_hash ON kit_revision (client, item_id, hash);
`;

export const PATCH_BYTES = 256 * 1024;
export const REVISION_BYTES = 100 * 1024;
export const REQUESTS_PER_POST = 50;
export const LAYERS = ["core", "inner", "outer"];
/** How much of each table one client may hold (security audit 2026-10-27): nothing here is ever deleted and every read loads a client's rows, so a token that posts without end must meet a wall. */
export const MAX_OPEN_REQUESTS = 500;
export const MAX_PATCHES = 2000;
export const MAX_REVISIONS_PER_ITEM = 500;
export const MAX_OPEN_REVISIONS = 2000;
const full = (what, n) => Object.assign(new Error(`this client already holds ${n} ${what}: no more are kept until some are dealt with`), { status: 409, code: "client-cap" });

const E = (status, message, code = "bad-request") => Object.assign(new Error(message), { status, code });
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const str = (v, name, { min = 0, max }) => {
  if (typeof v !== "string") throw E(400, `${name} must be text`);
  const t = v.trim();
  if (t.length < min) throw E(400, `${name} is required`);
  if (t.length > max) throw E(400, `${name} is over ${max} characters`);
  return t;
};
const optStr = (v, name, max) => (v === undefined || v === null || v === "" ? undefined : str(v, name, { max }));
const num = (v, name) => {
  if (v === null || v === undefined) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw E(400, `${name} must be a number or null`);
  return v;
};
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const kwKey = (k) => String(k ?? "").trim().replace(/\s+/g, " ").toLowerCase();
export const iso = (ms) => (Number.isFinite(ms) && ms ? new Date(ms).toISOString() : null);

/** A date as ms: a full time or yyyy-mm-dd (read as midnight UTC). Throws a plain 400. */
function whenOf(v, name) {
  if (typeof v !== "string" || !v) throw E(400, `${name} is required (a date)`);
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  if (!Number.isFinite(ms)) throw E(400, `${name} must be a date`);
  return ms;
}

/** §15.4: a page patch, checked. Returns the fields RankLens indexes on; the body itself is kept as received. */
export function checkPatch(b) {
  if (!isObj(b)) throw E(400, "the body must be an object");
  if (b.schemaVersion !== 1) throw E(400, "schemaVersion must be 1");
  if (Buffer.byteLength(JSON.stringify(b)) > PATCH_BYTES) throw E(413, "the patch is over 256 KB", "too-large");
  const patchId = str(b.patchId, "patchId", { min: 1, max: 200 });
  const page = str(b.page, "page", { min: 1, max: 2000 });
  if (!/^https?:\/\//i.test(page) || !canonicalUrlKey(page)) throw E(400, "page must be a page address (https://…)");
  const handedOverAt = whenOf(b.handedOverAt, "handedOverAt");
  const summary = str(b.summary, "summary", { min: 1, max: 4000 });
  if (!Array.isArray(b.changes) || b.changes.length > 300) throw E(400, "changes must be a list of at most 300 { type, what }");
  const changes = b.changes.map((c, i) => {
    if (!isObj(c)) throw E(400, `changes[${i}] must be { type, what }`);
    return { type: str(c.type, `changes[${i}].type`, { min: 1, max: 80 }), what: str(c.what, `changes[${i}].what`, { min: 1, max: 2000 }) };
  });
  let scores;
  if (b.scores !== undefined && b.scores !== null) {
    if (!isObj(b.scores)) throw E(400, "scores must be { content: { before, after }, links: { before, after } }");
    scores = {};
    for (const k of ["content", "links"]) {
      const s = b.scores[k];
      if (s === undefined || s === null) continue;
      if (!isObj(s)) throw E(400, `scores.${k} must be { before, after }`);
      scores[k] = { before: num(s.before, `scores.${k}.before`), after: num(s.after, `scores.${k}.after`) };
    }
  }
  const keyword = optStr(b.keyword, "keyword", 200);
  const version = optStr(b.version, "version", 120);
  const layer = b.layer === undefined || b.layer === null || b.layer === "" ? undefined : b.layer;
  if (layer !== undefined && !LAYERS.includes(layer)) throw E(400, `layer must be one of ${LAYERS.join(", ")}`);
  return { patchId, page, pageKey: canonicalUrlKey(page), handedOverAt, summary, changes, scores, keyword, version, layer };
}

/** §15.3: an edited article, checked. */
export function checkRevision(b) {
  if (!isObj(b)) throw E(400, "the body must be an object");
  if (b.schemaVersion !== 1) throw E(400, "schemaVersion must be 1");
  const title = str(b.title ?? "", "title", { max: 300 });
  const text = typeof b.text === "string" ? b.text : (() => { throw E(400, "text must be text"); })();
  if (!text.trim()) throw E(400, "text is required");
  if (Buffer.byteLength(text) > REVISION_BYTES) throw E(413, "the edited article is over 100 KB", "too-large");
  const anchor = optStr(b.anchor, "anchor", 300);
  const note = optStr(b.note, "note", 2000);
  let scores;
  if (b.scores !== undefined && b.scores !== null) {
    if (!isObj(b.scores)) throw E(400, "scores must be { before, after }");
    scores = { before: num(b.scores.before, "scores.before"), after: num(b.scores.after, "scores.after") };
  }
  return { title, text, anchor, note, scores };
}

/** A search as RankLens keys it: the words as Google was asked, the place and the device. */
export function searchKey({ query, location, device }) {
  return `${kwKey(query)}|${String(location ?? "").trim().toLowerCase()}|${device === "mobile" ? "mobile" : "desktop"}`;
}

/** @param {{ db: import("node:sqlite").DatabaseSync, now?: () => number }} o */
export function createWorkspaceStore({ db, now = Date.now }) {
  db.exec(WORKSPACE_SCHEMA);
  const prepared = new Map();
  const prep = (sql) => {
    let s = prepared.get(sql);
    if (!s) prepared.set(sql, (s = db.prepare(sql)));
    return s;
  };

  // --- §15.1 requests -------------------------------------------------------------------------------------------------------------
  const requestOut = (r) => ({
    id: r.id,
    query: r.query,
    location: r.location ?? null,
    device: r.device,
    why: r.why ?? null,
    page: r.page ?? null,
    state: r.state,
    askedAt: iso(r.asked_at),
    decidedAt: iso(r.decided_at),
    checkId: r.check_id ?? null,
  });

  // --- §15.4 patches --------------------------------------------------------------------------------------------------------------
  const patchOut = (r) => {
    const b = JSON.parse(r.body);
    return {
      patchId: r.patch_id,
      page: r.page,
      handedOverAt: iso(r.handed_over_at),
      receivedAt: iso(r.received_at),
      summary: b.summary,
      changes: b.changes ?? [],
      scores: b.scores ?? null,
      keyword: r.keyword ?? null,
      version: r.version ?? null,
      layer: r.layer ?? null,
    };
  };

  // --- §15.3 revisions ------------------------------------------------------------------------------------------------------------
  const revisionOut = (r, { withText = true } = {}) => ({
    id: r.id,
    itemId: r.item_id,
    fromLinkmap: true,
    receivedAt: iso(r.received_at),
    title: r.title ?? "",
    ...(withText ? { text: r.text } : {}),
    wordCount: (r.text.match(/\S+/g) ?? []).length,
    anchor: r.anchor ?? null,
    note: r.note ?? null,
    scores: r.scores ? JSON.parse(r.scores) : null,
    state: r.state,
    decidedAt: iso(r.decided_at),
    ...(r.state === "accepted" ? { replaced: { title: r.replaced_title ?? "", text: r.replaced_text ?? "" } } : {}),
  });

  return {
    // --- requests ---
    /**
     * Keep the searches that are not already open for the client. Returns { kept, skipped }. A search with an `asked` request is not added twice.
     * `fresh(search)` says whether a good check already answers it (then it is skipped, and LinkMap reads that check).
     */
    addRequests(client, searches, { fresh = () => false } = {}) {
      const kept = [];
      const skipped = [];
      const t = now();
      db.exec("BEGIN IMMEDIATE");
      try {
        const open = new Map(prep("SELECT * FROM serp_request WHERE client = ? AND state = 'asked'").all(String(client)).map((r) => [searchKey({ query: r.query, location: r.location, device: r.device }), r]));
        for (const s of searches) {
          const key = searchKey(s);
          const hit = open.get(key);
          if (hit) {
            skipped.push({ query: s.query, reason: "already-asked", id: hit.id });
            continue;
          }
          if (fresh(s)) {
            skipped.push({ query: s.query, reason: "checked-recently" });
            continue;
          }
          if (open.size >= MAX_OPEN_REQUESTS) throw full("open searches", MAX_OPEN_REQUESTS);
          const id = crypto.randomUUID();
          prep("INSERT INTO serp_request (id, client, query, location, device, why, page, state, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'asked', ?)").run(id, String(client), s.query, s.location ?? null, s.device, s.why ?? null, s.page ?? null, t);
          const row = prep("SELECT * FROM serp_request WHERE id = ?").get(id);
          open.set(key, row);
          kept.push(requestOut(row));
        }
        db.exec("COMMIT");
      } catch (e) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* already rolled back */
        }
        throw e;
      }
      return { kept, skipped };
    },
    /** A client's requests, oldest first (a list to work through). */
    requestsOf(client, { state = null } = {}) {
      return prep("SELECT * FROM serp_request WHERE client = ? AND (? IS NULL OR state = ?) ORDER BY asked_at, rowid").all(String(client), state, state).map(requestOut);
    },
    request(client, id) {
      const r = prep("SELECT * FROM serp_request WHERE client = ? AND id = ?").get(String(client), String(id));
      return r ? requestOut(r) : null;
    },
    /** Move an `asked` request to run (with the check that answered it) or declined. Others are left as they are. */
    decideRequest(client, id, state, checkId = null) {
      const r = prep("UPDATE serp_request SET state = ?, decided_at = ?, check_id = ? WHERE client = ? AND id = ? AND state = 'asked'").run(state, now(), checkId, String(client), String(id));
      return Number(r.changes) > 0;
    },

    // --- patches ---
    /** Keep a patch. The same patchId again is not stored a second time: { id, duplicate: true }. */
    addPatch(client, body) {
      const c = checkPatch(body);
      const old = prep("SELECT id FROM page_patch WHERE client = ? AND patch_id = ?").get(String(client), c.patchId);
      if (old) return { id: old.id, duplicate: true };
      if (Number(prep("SELECT COUNT(*) AS n FROM page_patch WHERE client = ?").get(String(client)).n) >= MAX_PATCHES) throw full("page patches", MAX_PATCHES);
      const r = prep("INSERT INTO page_patch (client, patch_id, page, page_key, handed_over_at, received_at, keyword, version, layer, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(String(client), c.patchId, c.page, c.pageKey, c.handedOverAt, now(), c.keyword ?? null, c.version ?? null, c.layer ?? null, JSON.stringify(body));
      return { id: Number(r.lastInsertRowid), duplicate: false, handedOverAt: c.handedOverAt };
    },
    /** A client's patches, oldest hand-over first; with `pageKey`, one page's. */
    patchesOf(client, { pageKey = null } = {}) {
      return prep("SELECT * FROM page_patch WHERE client = ? AND (? IS NULL OR page_key = ?) ORDER BY handed_over_at, id").all(String(client), pageKey, pageKey).map(patchOut);
    },
    patchCount() {
      return Number(prep("SELECT COUNT(*) AS n FROM page_patch").get().n);
    },

    // --- revisions ---
    /** Keep an edited article as a new revision. The same text again for the item is kept once: { id, duplicate: true }. */
    addRevision(client, itemId, body) {
      const c = checkRevision(body);
      const hash = sha(`${c.title}\n${c.text}`);
      const old = prep("SELECT id FROM kit_revision WHERE client = ? AND item_id = ? AND hash = ?").get(String(client), String(itemId), hash);
      if (old) return { id: old.id, duplicate: true };
      if (Number(prep("SELECT COUNT(*) AS n FROM kit_revision WHERE client = ? AND item_id = ?").get(String(client), String(itemId)).n) >= MAX_REVISIONS_PER_ITEM) throw full("revisions of this item", MAX_REVISIONS_PER_ITEM);
      if (Number(prep("SELECT COUNT(*) AS n FROM kit_revision WHERE client = ? AND state = 'open'").get(String(client)).n) >= MAX_OPEN_REVISIONS) throw full("open revisions", MAX_OPEN_REVISIONS);
      const id = crypto.randomUUID();
      prep("INSERT INTO kit_revision (id, client, item_id, received_at, title, text, anchor, note, scores, hash, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')").run(id, String(client), String(itemId), now(), c.title, c.text, c.anchor ?? null, c.note ?? null, c.scores ? JSON.stringify(c.scores) : null, hash);
      return { id, duplicate: false };
    },
    revisionsOf(client, itemId, { withText = true } = {}) {
      return prep("SELECT * FROM kit_revision WHERE client = ? AND item_id = ? ORDER BY received_at DESC, id").all(String(client), String(itemId)).map((r) => revisionOut(r, { withText }));
    },
    /** Every open revision of a client, one line each (the Link Plan's "LinkMap edited this" marker). */
    openRevisions(client) {
      return prep("SELECT * FROM kit_revision WHERE client = ? AND state = 'open' ORDER BY received_at DESC").all(String(client)).map((r) => revisionOut(r, { withText: false }));
    },
    revision(client, id) {
      const r = prep("SELECT * FROM kit_revision WHERE client = ? AND id = ?").get(String(client), String(id));
      return r ? revisionOut(r) : null;
    },
    /** The owner's decision. Accepting keeps the text and title it replaced, for good. Only an open revision can be decided. */
    decideRevision(client, id, state, replaced = null) {
      if (!["accepted", "dismissed"].includes(state)) throw E(400, "state must be accepted or dismissed");
      const r = prep("UPDATE kit_revision SET state = ?, decided_at = ?, replaced_title = ?, replaced_text = ? WHERE client = ? AND id = ? AND state = 'open'").run(state, now(), replaced?.title ?? null, replaced?.text ?? null, String(client), String(id));
      return Number(r.changes) > 0;
    },
  };
}
