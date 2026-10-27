// ---------------------------------------------------------------------------
// /api/backlinks/* — a client's backlink rows, from the backlink store (backlinkStore.mjs), not the vault.
//
// `client` is the client's project id (what every row's projectId is). Rows come back as the app's BacklinkRow, whole.
//
//   GET  /api/backlinks/status                         the store (rows, size), where the rows live, the move's state
//   GET  /api/backlinks/state                          every import of every client with its stored row count (what a browser compares its own copy to)
//   GET  /api/backlinks/imports?client=[&all=1]        a client's live imports: the app's record + storedRows + complete (all=1: retired and unfinished too)
//   GET  /api/backlinks/rev?client=                    { rev, rows }: changes whenever anything is written for the client
//   GET  /api/backlinks/rows?client=[&import=&source_domain=&source_url_key=&target_url_key=&tool=&granularity=&q=&after=&limit=]
//                                                      one page { rows, next } (next: pass it back as after; null on the last page)
//   GET  /api/backlinks/count?client=[&import=&source_domain=&source_url_key=&target_url_key=&tool=]
//   GET  /api/backlinks/domains?client=[&after=&limit=]  rows and distinct URLs per source domain, paged by domain
//   GET  /api/backlinks/domain-lookup?domains=a.com,b.com[&client=]   which of these source domains have rows, and in which clients (rows, distinct URLs)
//   GET  /api/backlinks/stream?client=[&imports=a,b]   every row, one JSON object per line (NDJSON, gzip when accepted): never built as one body.
//                                                      Without imports: the client's live imports. The header x-backlinks-rev says which version it was.
//
//   POST /api/backlinks/import                         body { import }: record (or update) an import — invisible until committed
//   POST /api/backlinks/rows?import=ID                 body { rows: [...] } (up to 10,000; gzip ok): store rows; a row with a stored id replaces it
//   POST /api/backlinks/commit?import=ID               body { rowCount, retire: [ids] }: the import is complete once rowCount rows are stored;
//                                                      the imports it replaces are retired in the same step (rows stay stored, reads skip them)
//   POST /api/backlinks/retire?import=ID               retire an import (nothing is deleted)
//
//   GET  /api/backlinks/migrate                        the move of the vault's rows into this store: status and, with ?plan=1, what the vault holds per table
//   POST /api/backlinks/migrate?confirm=1[&dry=1]      run it (dry=1: copy and compare, leave the vault alone)
//   POST /api/backlinks/migrate/rollback?confirm=1     after restoring the "pre-move" backup: let the vault take rows again
// ---------------------------------------------------------------------------

import zlib from "node:zlib";
import { once } from "node:events";
import { MAX_CHUNK, MAX_PAGE } from "./backlinkStore.mjs";

const MAX_BODY = 24 * 1024 * 1024; // inflated

async function readJson(req) {
  const gz = String(req.headers["content-encoding"] || "").toLowerCase().includes("gzip");
  const chunks = [];
  let n = 0;
  const src = gz ? req.pipe(zlib.createGunzip()) : req;
  if (gz) req.on("error", (e) => src.destroy(e));
  for await (const c of src) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error("body too large: send fewer rows per request"), { status: 413 });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("body is not JSON"), { status: 400 });
  }
}

/**
 * @param {{
 *   store: import("./backlinkStore.mjs").BacklinkStore | null,
 *   migration?: ReturnType<typeof import("./backlinkMigrate.mjs").createBacklinkMigration> | null,
 *   unavailableReason?: string,
 *   sendJson: (res: any, code: number, obj: any) => void,
 * }} deps
 */
export function createBacklinkApi({ store, migration = null, unavailableReason = "the backlink store did not open", sendJson }) {
  const num = (v, dflt) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : dflt);

  async function route(req, res, url) {
    const p = url.pathname;
    const q = url.searchParams;
    const method = req.method || "GET";
    if (!store) return sendJson(res, 503, { ok: false, code: "backlink-store-unavailable", message: unavailableReason });
    try {
      const client = q.get("client");

      if (method === "GET" && p === "/api/backlinks/status") {
        return sendJson(res, 200, { ok: true, rows: store.totalRows(), sizeMB: Math.round(store.sizeBytes() / 1e5) / 10, movedAt: store.meta("vault_rows_moved_at"), migration: migration?.status() ?? null });
      }
      if (method === "GET" && p === "/api/backlinks/state") {
        return sendJson(res, 200, { ok: true, imports: store.allImportStates(), movedAt: store.meta("vault_rows_moved_at") });
      }

      if (p === "/api/backlinks/migrate" || p === "/api/backlinks/migrate/rollback") {
        if (!migration) return sendJson(res, 503, { ok: false, code: "migration-unavailable" });
        if (p.endsWith("/rollback")) {
          if (method !== "POST" || q.get("confirm") !== "1") return sendJson(res, 400, { ok: false, code: "confirm-required", message: "POST with ?confirm=1, after restoring the pre-move backup" });
          return sendJson(res, 200, { ok: true, ...migration.rollback() });
        }
        if (method === "GET") return sendJson(res, 200, { ok: true, ...migration.status(), plan: q.get("plan") === "1" ? await migration.plan() : undefined });
        if (method === "POST") {
          const dry = q.get("dry") === "1";
          if (!dry && q.get("confirm") !== "1") return sendJson(res, 400, { ok: false, code: "confirm-required", message: "POST with ?confirm=1 (or ?dry=1 to copy and compare without changing the vault)" });
          // Runs in the background (it takes a minute or two): poll GET /api/backlinks/migrate.
          const started = migration.status().state === "running";
          if (!started) void migration.run({ dryRun: dry }).catch(() => {});
          return sendJson(res, 202, { ok: true, started: !started, ...migration.status() });
        }
      }

      if (method === "POST") {
        if (p === "/api/backlinks/import") {
          const body = await readJson(req);
          store.upsertImport(body?.import, { source: "app" });
          return sendJson(res, 200, { ok: true });
        }
        if (p === "/api/backlinks/rows") {
          const id = q.get("import");
          if (!id) return sendJson(res, 400, { ok: false, code: "import-required" });
          const body = await readJson(req);
          const r = store.addRows(id, body?.rows);
          return sendJson(res, 200, { ok: true, ...r });
        }
        if (p === "/api/backlinks/commit") {
          const id = q.get("import");
          if (!id) return sendJson(res, 400, { ok: false, code: "import-required" });
          const body = await readJson(req);
          const r = store.commitImport(id, { rowCount: body?.rowCount, retire: Array.isArray(body?.retire) ? body.retire.map(String) : [] });
          return sendJson(res, 200, { ok: true, ...r });
        }
        if (p === "/api/backlinks/retire") {
          const id = q.get("import");
          if (!id) return sendJson(res, 400, { ok: false, code: "import-required" });
          return sendJson(res, 200, { ok: true, retired: store.retireImport(id, "removed") });
        }
        return sendJson(res, 404, { ok: false, code: "not-found" });
      }

      if (method !== "GET") return sendJson(res, 405, { ok: false, code: "method" });
      if (p === "/api/backlinks/domain-lookup") {
        // Across every client unless ?client= names one.
        return sendJson(res, 200, { ok: true, ...store.domainLookup((q.get("domains") || "").split(","), { project: client || null }) });
      }
      if (!client) return sendJson(res, 400, { ok: false, code: "client-required", message: "?client=<project id> is required" });

      if (p === "/api/backlinks/imports") return sendJson(res, 200, { ok: true, imports: store.imports(client, { all: q.get("all") === "1" }), rev: store.rev(client) });
      if (p === "/api/backlinks/rev") return sendJson(res, 200, { ok: true, rev: store.rev(client), rows: store.countRows(client) });
      if (p === "/api/backlinks/count") {
        return sendJson(res, 200, { ok: true, count: store.countRows(client, { importId: q.get("import"), sourceDomain: q.get("source_domain"), sourceUrlKey: q.get("source_url_key"), targetUrlKey: q.get("target_url_key"), tool: q.get("tool") }) });
      }
      if (p === "/api/backlinks/domains") return sendJson(res, 200, { ok: true, ...store.domainSummary(client, { after: q.get("after") ?? "", limit: num(q.get("limit"), 500) }) });
      if (p === "/api/backlinks/rows") {
        const page = store.rowsPage(client, {
          importId: q.get("import"),
          sourceDomain: q.get("source_domain"),
          sourceUrlKey: q.get("source_url_key"),
          targetUrlKey: q.get("target_url_key"),
          tool: q.get("tool"),
          granularity: q.get("granularity"),
          q: q.get("q"),
          after: num(q.get("after"), 0),
          limit: Math.min(num(q.get("limit"), 1000), MAX_PAGE),
          includeRetired: q.get("retired") === "1",
        });
        return sendJson(res, 200, { ok: true, ...page, rev: store.rev(client) });
      }
      if (p === "/api/backlinks/stream") {
        const ids = q.get("imports") ? q.get("imports").split(",").filter(Boolean) : null;
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/x-ndjson");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("x-backlinks-rev", String(store.rev(client)));
        const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
        let sink = res;
        let done = Promise.resolve();
        if (gz) {
          res.setHeader("Content-Encoding", "gzip");
          sink = zlib.createGzip();
          sink.pipe(res);
          done = once(res, "finish");
        }
        let n = 0;
        for (const json of store.iterRowJson(client, { importIds: ids })) {
          if (!sink.write(json + "\n")) await once(sink, "drain");
          // Give every other request its turn now and then: a big client is 100,000 rows.
          if (++n % 500 === 0) await new Promise((r) => setImmediate(r));
          if (res.destroyed) return true;
        }
        sink.end();
        await done;
        return true;
      }
      return sendJson(res, 404, { ok: false, code: "not-found" });
    } catch (e) {
      const status = e?.status ?? (e?.code === "no-import" ? 404 : ["bad-import", "bad-rows", "count-mismatch"].includes(e?.code) ? 400 : 500);
      if (status >= 500) console.warn(`[backlinks] ${p}: ${e?.message || e}`);
      return sendJson(res, status, { ok: false, code: e?.code || "error", message: String(e?.message || e), ...(e?.stored !== undefined ? { stored: e.stored, sent: e.sent } : {}) });
    }
  }

  /** Every path under /api/backlinks answers here; true tells the caller the response is done. */
  async function handle(req, res, url) {
    await route(req, res, url);
    return true;
  }

  return { handle, MAX_CHUNK };
}
