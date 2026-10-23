// ---------------------------------------------------------------------------
// Record-level reads and writes on the vault file, for writers that are not a
// browser (today: the MCP server, i.e. Claude).
//
// The vault is one JSON object of tables, `{ "workItem": [ … ], … }`, and the
// only writer it had was a browser PUTting the whole database. A second kind
// of writer cannot do that safely: it would have to download the whole vault,
// change one row and upload all of it back, and anything it held stale would
// be written over every device's data. So these two operations work on the
// named tables only, and leave every other byte of the file exactly as it was:
//
//   readTables(buf, names)  — the raw bytes of a few tables, never a parse of
//                             the rest (the vault has been 184 MB).
//   applyPatch(buf, ops)    — upsert rows into a few tables and splice the
//                             result back between the untouched bytes.
//
// Deliberately NOT supported: deleting a row. The app retires rows with its own
// soft states (a work item's status "dropped", a playbook's archivedAt), and
// deletes travel between browsers as tombstones this file does not write. A
// row that is tombstoned, or belongs to a deleted client, is refused rather
// than brought back.
//
// Concurrency is the caller's job and is done the same way as a browser PUT:
// the route runs this inside the vault's write lock, after checking the
// caller's X-Vault-Base-Mtime. A browser that saves in between gets 412 on its
// own PUT, pulls (which now includes the patched rows) and saves again, so
// neither side's change is lost.
// ---------------------------------------------------------------------------

/**
 * Tables a patch may write. Everything else — GSC rows, backlink imports, paid
 * Ahrefs results — is written only by the app, which knows its invariants.
 *
 * With each one's primary key. The key is the
 * server's, not the caller's: a put finds the row it replaces by this field,
 * so a put keyed by any other field (a project's `name`, say) would replace
 * whichever row happened to share that value, dropping it — a delete by
 * another name. A patch naming any other keyPath is refused.
 */
import { createHash } from "node:crypto";

export const PRIMARY_KEY = new Map([
  ["project", "id"],
  ["workItem", "id"],
  ["playbook", "id"],
  ["gamePlanItem", "id"],
  // a keyword's or page's tags and its one note (src/lib/notes/itemNote.ts), kept in step by the MCP's Game Plan tools
  ["tag", "id"],
  ["annotation", "id"],
  ["trackedKeyword", "id"],
  ["linkVendor", "id"],
  ["issue", "id"],
  // the client record: services, the profile inventory and the intake answers (src/lib/client/*), for the MCP's client-setup tools
  ["servicePage", "id"],
  ["profileEntry", "id"],
  ["intakeAnswer", "id"],
  ["linkPlanItem", "id"],
  ["linkBudget", "id"],
  ["serpCheck", "id"],
  // round 7 (src/lib/placement/types.ts)
  ["placementKit", "id"],
  ["placementVersion", "id"],
  ["authorProfile", "id"],
  ["prRelease", "id"],
  ["syndication", "id"],
  ["googleUpdate", "id"],
  // the agencies a client report can carry (src/lib/report/brand/brands.ts): global, hidden never deleted
  ["reportAgency", "id"],
  // LinkMap decisions: what the operator did with a suggestion (src/lib/linkmap/decisions.ts)
  ["lmDecision", "id"],
  // MCP session B (backlink triage): the operator's global spam/clean marks on a domain (id = the domain key) and a client's own
  // link/domain verdicts (id = projectId|kind|key). The MCP never deletes either: its undo writes the previous mark back.
  ["domainFlag", "id"],
  // "Looks like spam" answered Not spam (src/lib/backlinks/spamReview.ts): global, id = the domain key. Kept apart from domainFlag.
  ["spamReview", "id"],
  ["linkVerdict", "id"],
  // MCP session B (citations and the Action Queue): follow-up work on a link or site (src/lib/backlinks/actions.ts). Never deleted
  // here: a citation taken off the plan is status "dismissed", which the app's lists leave out.
  ["linkAction", "id"],
  // MCP session B (free checks and the page inventory): the client's sitemap pages with their kinds (src/lib/schema/sitePages.ts) and
  // where a URL redirects to (src/lib/backlinks/redirects.ts; global, keyed by URL).
  ["sitePage", "id"],
  ["redirectResult", "id"],
]);
export const PATCHABLE_TABLES = new Set(PRIMARY_KEY.keys());

/** Tables whose rows belong to a client through `projectId`, so a deleted client's tombstone covers them. */
const PROJECT_SCOPED = new Set(["workItem", "gamePlanItem", "tag", "annotation", "trackedKeyword", "issue", "linkPlanItem", "linkBudget", "serpCheck", "placementKit", "placementVersion", "authorProfile", "prRelease", "syndication", "lmDecision", "linkVerdict", "linkAction", "sitePage", "servicePage", "profileEntry", "intakeAnswer"]);

const NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
export const isTableName = (s) => typeof s === "string" && NAME_RE.test(s);

const QUOTE = 0x22, BSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a;
const LBRACE = 0x7b, RBRACE = 0x7d, LBRACK = 0x5b, RBRACK = 0x5d;

/**
 * Where each top-level value sits in the file, by byte offset, without parsing
 * any of them. Same walk as countsOf() in vaultCore.mjs.
 *
 * @param {Buffer} b
 * @returns {{ spans: Map<string, {start:number, end:number}>, close: number } | null}
 *   `start`..`end` (end exclusive) is the value; `close` is the object's final `}`.
 */
export function tableSpans(b) {
  const n = b.length;
  let i = 0;
  const skipWs = () => {
    while (i < n) {
      const c = b[i];
      if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) return;
      i++;
    }
  };
  const skipString = () => {
    i++;
    while (i < n) {
      const c = b[i++];
      if (c === BSLASH) i++;
      else if (c === QUOTE) return true;
    }
    return false;
  };
  const skipValue = () => {
    const c = b[i];
    if (c === QUOTE) return skipString();
    if (c === LBRACE || c === LBRACK) {
      const stack = [];
      while (i < n) {
        const d = b[i];
        if (d === QUOTE) {
          if (!skipString()) return false;
          continue;
        }
        if (d === LBRACE || d === LBRACK) stack.push(d);
        else if (d === RBRACE || d === RBRACK) {
          if (stack.pop() !== (d === RBRACE ? LBRACE : LBRACK)) return false;
          if (stack.length === 0) {
            i++;
            return true;
          }
        }
        i++;
      }
      return false;
    }
    const start = i;
    while (i < n) {
      const d = b[i];
      if (d === COMMA || d === RBRACE || d === RBRACK || d === 0x20 || d === 0x0a || d === 0x0d || d === 0x09) break;
      i++;
    }
    return i > start;
  };

  const spans = new Map();
  skipWs();
  if (b[i] !== LBRACE) return null;
  i++;
  skipWs();
  if (b[i] === RBRACE) return { spans, close: i };
  for (;;) {
    skipWs();
    if (b[i] !== QUOTE) return null;
    const keyStart = i;
    if (!skipString()) return null;
    let key;
    try {
      key = JSON.parse(b.toString("utf8", keyStart, i));
    } catch {
      return null;
    }
    skipWs();
    if (b[i] !== COLON) return null;
    i++;
    skipWs();
    const start = i;
    if (!skipValue()) return null;
    spans.set(key, { start, end: i });
    skipWs();
    if (b[i] === COMMA) {
      i++;
      continue;
    }
    if (b[i] === RBRACE) return { spans, close: i };
    return null;
  }
}

/**
 * The raw JSON of each named table, as one response body:
 * `{"ok":true,"mtimeMs":…,"tables":{"workItem":[…],"issue":[]}}`.
 * Absent tables come back as `[]`. Nothing is parsed or re-serialised.
 *
 * @param {Buffer} buf  the whole vault file
 * @param {string[]} names
 * @param {number} mtimeMs
 * @returns {Buffer|null} null when the file is not a readable vault
 */
export function tablesBody(buf, names, mtimeMs, extra = null) {
  const t = buf.length ? tableSpans(buf) : { spans: new Map(), close: 0 };
  if (!t) return null;
  const head = extra ? `{"ok":true,"mtimeMs":${mtimeMs},${JSON.stringify(extra).slice(1, -1)},"tables":{` : `{"ok":true,"mtimeMs":${mtimeMs},"tables":{`;
  const parts = [Buffer.from(head, "utf8")];
  names.forEach((name, idx) => {
    const s = t.spans.get(name);
    parts.push(Buffer.from(`${idx ? "," : ""}${JSON.stringify(name)}:`, "utf8"));
    parts.push(s && buf[s.start] === LBRACK ? buf.subarray(s.start, s.end) : Buffer.from("[]"));
  });
  parts.push(Buffer.from("}}", "utf8"));
  return Buffer.concat(parts);
}

/**
 * A fingerprint of every top-level value in the file (each table, and the
 * tombstones), from its bytes, without parsing anything. Two versions of the
 * vault whose fingerprints agree for a table hold exactly the same bytes for
 * it, so a browser that already has one need not download it again.
 * @param {Buffer} buf
 * @returns {Record<string, string> | null}
 */
export function tableHashes(buf) {
  const t = buf.length ? tableSpans(buf) : { spans: new Map(), close: 0 };
  if (!t) return null;
  const out = {};
  for (const [name, s] of t.spans) out[name] = createHash("sha1").update(buf.subarray(s.start, s.end)).digest("base64url").slice(0, 20);
  return out;
}

/** Parse one table out of the file. [] when absent. */
function parseTable(buf, spans, name) {
  const s = spans.get(name);
  if (!s) return [];
  const v = JSON.parse(buf.toString("utf8", s.start, s.end));
  return Array.isArray(v) ? v : [];
}

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Same comparison the browser merge uses: key order does not make two rows different. */
function sameRow(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  }
  return true;
}

/**
 * Check a patch request's shape. Returns the ops, or throws an Error with
 * `.code` for a 400.
 *
 * An op is `{ op: "put" | "insert", table, keyPath, row }`:
 *   put    — replace the row with this key, or add it.
 *   insert — add it only when no row has this key; otherwise leave the
 *            existing one alone and report it (idempotent creates).
 */
export function validateOps(body) {
  const bad = (code, message) => Object.assign(new Error(message), { code });
  if (!isPlainObject(body) || !Array.isArray(body.ops)) throw bad("bad-request", "body must be {ops:[…]}");
  if (body.ops.length === 0) throw bad("bad-request", "no ops");
  if (body.ops.length > 5000) throw bad("too-many-ops", "at most 5000 ops per patch");
  for (const [i, o] of body.ops.entries()) {
    if (!isPlainObject(o)) throw bad("bad-op", `op ${i} is not an object`);
    if (o.op !== "put" && o.op !== "insert") throw bad("bad-op", `op ${i}: op must be "put" or "insert"`);
    if (!isTableName(o.table) || !PATCHABLE_TABLES.has(o.table)) throw bad("table-not-patchable", `op ${i}: table ${String(o.table)} cannot be patched`);
    if (o.keyPath !== PRIMARY_KEY.get(o.table)) {
      throw bad("bad-key-path", `op ${i}: ${o.table} rows are keyed by "${PRIMARY_KEY.get(o.table)}", not ${JSON.stringify(o.keyPath)}`);
    }
    if (!isPlainObject(o.row)) throw bad("bad-op", `op ${i}: row must be an object`);
    const k = o.row[o.keyPath];
    if (typeof k !== "string" || !k || k.length > 512) throw bad("bad-op", `op ${i}: row.${o.keyPath} must be a non-empty string`);
    if (PROJECT_SCOPED.has(o.table) && (typeof o.row.projectId !== "string" || !o.row.projectId)) {
      throw bad("bad-op", `op ${i}: ${o.table} rows need a projectId`);
    }
  }
  return body.ops;
}

/**
 * Apply upserts to the named tables and return the new file.
 *
 * The untouched tables are copied byte for byte. A touched table is parsed,
 * changed and re-serialised; a table the file does not have yet is appended.
 * When nothing actually changes, `buf` is null and the caller writes nothing.
 *
 * @param {Buffer} buf  the whole vault file
 * @param {Array<{op:"put"|"insert", table:string, keyPath:string, row:object}>} ops  already validated
 * @returns {{ buf: Buffer|null, results: Array<{table:string, key:string, status:string, before:object|null, after:object|null}> }}
 */
export function applyPatch(buf, ops) {
  const t = tableSpans(buf);
  if (!t) throw Object.assign(new Error("the vault file is not readable"), { code: "vault-unreadable" });

  // Tombstones: the rows every browser has been told are gone.
  const dead = new Set();
  const deadProjects = new Set();
  for (const tb of parseTable(buf, t.spans, "~tombstones")) {
    if (!isPlainObject(tb) || typeof tb.t !== "string" || tb.k == null) continue;
    dead.add(`${tb.t}\u0000${tb.k}`);
    if (tb.t === "project") deadProjects.add(String(tb.k));
  }

  const touched = new Map(); // table -> { rows, index: Map<key, position>, changed }
  const open = (name, keyPath) => {
    let e = touched.get(name);
    if (!e) {
      const rows = parseTable(buf, t.spans, name);
      e = { rows, keyPath, index: new Map(), changed: false };
      rows.forEach((r, i) => {
        if (isPlainObject(r) && r[keyPath] != null) e.index.set(String(r[keyPath]), i);
      });
      touched.set(name, e);
    }
    return e;
  };

  const results = [];
  for (const o of ops) {
    const key = o.row[o.keyPath];
    if (dead.has(`${o.table}\u0000${key}`)) {
      results.push({ table: o.table, key, status: "refused-deleted", before: null, after: null });
      continue;
    }
    if (PROJECT_SCOPED.has(o.table) && deadProjects.has(o.row.projectId)) {
      results.push({ table: o.table, key, status: "refused-deleted-project", before: null, after: null });
      continue;
    }
    const e = open(o.table, o.keyPath);
    const at = e.index.get(key);
    const before = at === undefined ? null : e.rows[at];
    if (before && o.op === "insert") {
      results.push({ table: o.table, key, status: "exists", before, after: before });
      continue;
    }
    if (before && sameRow(before, o.row)) {
      results.push({ table: o.table, key, status: "unchanged", before, after: before });
      continue;
    }
    if (at === undefined) {
      e.index.set(key, e.rows.length);
      e.rows.push(o.row);
    } else {
      e.rows[at] = o.row;
    }
    e.changed = true;
    results.push({ table: o.table, key, status: before ? "updated" : "inserted", before, after: o.row });
  }

  const changed = [...touched.entries()].filter(([, e]) => e.changed);
  if (!changed.length) return { buf: null, results };

  // Splice: existing tables in file order, then new tables before the final `}`.
  const replaced = changed
    .filter(([name]) => t.spans.has(name))
    .map(([name, e]) => ({ ...t.spans.get(name), bytes: Buffer.from(JSON.stringify(e.rows), "utf8") }))
    .sort((a, b) => a.start - b.start);
  const appended = changed.filter(([name]) => !t.spans.has(name));
  const parts = [];
  let cursor = 0;
  for (const r of replaced) {
    parts.push(buf.subarray(cursor, r.start), r.bytes);
    cursor = r.end;
  }
  parts.push(buf.subarray(cursor, t.close));
  let hasMembers = t.spans.size > 0;
  for (const [name, e] of appended) {
    parts.push(Buffer.from(`${hasMembers ? "," : ""}${JSON.stringify(name)}:${JSON.stringify(e.rows)}`, "utf8"));
    hasMembers = true;
  }
  parts.push(buf.subarray(t.close));
  return { buf: Buffer.concat(parts), results };
}
