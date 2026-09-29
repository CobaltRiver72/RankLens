// Record-level vault reads and writes (server/vaultPatch.mjs + the two routes).
// Run: node test/vault_patch_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { applyPatch, tableSpans, tablesBody, validateOps } from "../server/vaultPatch.mjs";
import { countsOf, createVaultRoutes } from "../server/vaultCore.mjs";

// --- pure -------------------------------------------------------------------

const vault = {
  project: [{ id: "p1", name: "Acme" }, { id: "p2", name: "Gone" }],
  queryRow: [{ id: "q1", query: "a \"quoted\" ] } , thing" }],
  workItem: [{ id: "w1", projectId: "p1", title: "Old", status: "planned" }],
  "~tombstones": [
    { t: "workItem", k: "w-dead", at: 1 },
    { t: "project", k: "p2", at: 1 },
  ],
};
const buf = Buffer.from(JSON.stringify(vault));
const spans = tableSpans(buf);
assert.deepEqual([...spans.spans.keys()], ["project", "queryRow", "workItem", "~tombstones"]);
assert.equal(buf[spans.close], 0x7d);

const body = JSON.parse(tablesBody(buf, ["workItem", "issue"], 123).toString());
assert.deepEqual(body, { ok: true, mtimeMs: 123, tables: { workItem: vault.workItem, issue: [] } });

const op = (o, table, row, keyPath = "id") => ({ op: o, table, keyPath, row });
const out = applyPatch(buf, [
  op("put", "workItem", { id: "w1", projectId: "p1", title: "New", status: "done" }),
  op("insert", "workItem", { id: "w1", projectId: "p1", title: "ignored" }),
  op("insert", "workItem", { id: "w2", projectId: "p1", title: "Added" }),
  op("put", "workItem", { id: "w-dead", projectId: "p1", title: "zombie" }),
  op("put", "workItem", { id: "w3", projectId: "p2", title: "deleted client" }),
  op("insert", "issue", { id: "i1", projectId: "p1", title: "Brand new table" }),
]);
assert.deepEqual(
  out.results.map((r) => r.status),
  ["updated", "exists", "inserted", "refused-deleted", "refused-deleted-project", "inserted"],
);
assert.equal(out.results[1].after.title, "New", "insert on an existing key reports the row as it is");
const next = JSON.parse(out.buf.toString());
assert.deepEqual(next.workItem.map((w) => w.id), ["w1", "w2"]);
assert.equal(next.workItem[0].title, "New");
assert.deepEqual(next.issue, [{ id: "i1", projectId: "p1", title: "Brand new table" }]);
assert.deepEqual(next.queryRow, vault.queryRow);
// The untouched tables are the same bytes, not a re-serialisation.
const s2 = tableSpans(out.buf);
for (const name of ["project", "queryRow", "~tombstones"]) {
  const a = spans.spans.get(name);
  const b = s2.spans.get(name);
  assert.ok(buf.subarray(a.start, a.end).equals(out.buf.subarray(b.start, b.end)), `${name} bytes preserved`);
}
assert.deepEqual(countsOf(out.buf), { project: 2, queryRow: 1, workItem: 2, "~tombstones": 2, issue: 1 });

// Nothing to change: no new file.
const same = applyPatch(buf, [op("put", "workItem", { status: "planned", title: "Old", projectId: "p1", id: "w1" })]);
assert.equal(same.buf, null);
assert.equal(same.results[0].status, "unchanged", "key order does not count as a change");

// An empty vault object gains its first table.
const fromEmpty = applyPatch(Buffer.from("{}"), [op("put", "annotation", { id: "a1", projectId: "p1" })]);
assert.deepEqual(JSON.parse(fromEmpty.buf.toString()), { annotation: [{ id: "a1", projectId: "p1" }] });

// Validation.
const refuses = (b, code) => assert.throws(() => validateOps(b), (e) => e.code === code, code);
refuses({ ops: [op("put", "queryRow", { id: "x" })] }, "table-not-patchable");
refuses({ ops: [op("put", "~tombstones", { id: "x" })] }, "table-not-patchable");
refuses({ ops: [op("delete", "workItem", { id: "x", projectId: "p1" })] }, "bad-op");
refuses({ ops: [op("put", "workItem", { id: "x" })] }, "bad-op"); // no projectId
refuses({ ops: [op("put", "workItem", { id: 5, projectId: "p1" })] }, "bad-op");
refuses({ ops: [] }, "bad-request");
// A put keyed by anything but the table's primary key would replace whichever
// row shared that value: {keyPath:"name", row:{id:"p-other", name:"Acme"}}
// dropped p-acme. The key is the server's; any other is refused.
refuses({ ops: [op("put", "project", { id: "p-other", name: "Acme" }, "name")] }, "bad-key-path");
refuses({ ops: [op("put", "workItem", { id: "x", projectId: "p1", title: "t" }, "title")] }, "bad-key-path");
refuses({ ops: [op("put", "workItem", { id: "x", projectId: "p1" }, null)] }, "bad-key-path");
console.log("vault patch: pure splice, tombstones, validation ok");

// --- routes -----------------------------------------------------------------

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rl-patch-"));
const routes = createVaultRoutes({ dataDir: dir, requirePrecondition: true, refuseShrink: true, gzipBackups: true });
const srv = http.createServer((req, res) => routes.handle(req, res, req.url));
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (method, p, { body, mtime, headers = {} } = {}) => {
  const res = await fetch(base + p, {
    method,
    headers: { ...headers, ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

try {
  // No vault yet: a patch never seeds one.
  let r = await call("POST", "/__vault/patch", { body: { ops: [op("put", "workItem", { id: "w", projectId: "p1" })] } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "no-vault");
  r = await call("GET", "/__vault/tables?names=workItem");
  assert.equal(r.status, 404);

  // A browser seeds it.
  r = await call("PUT", "/__vault/snapshot", { body: { data: vault } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m0 = r.body.mtimeMs;

  r = await call("GET", "/__vault/tables?names=workItem,issue");
  assert.equal(r.body.mtimeMs, m0);
  assert.deepEqual(r.body.tables.workItem, vault.workItem);
  assert.equal((await call("GET", "/__vault/tables?names=bad-name")).status, 400);

  // A patch on the current base lands.
  r = await call("POST", "/__vault/patch", { mtime: m0, body: { ops: [op("insert", "issue", { id: "i1", projectId: "p1", title: "t" })] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.changed, 1);
  const m1 = r.body.mtimeMs;
  assert.notEqual(m1, m0);
  r = await call("POST", "/__vault/patch", { body: { ops: [op("put", "issue", { id: "i9", projectId: "p1" })] } });
  assert.equal(r.status, 428, "a patch without a base is refused once a vault exists");
  const meta = await call("GET", "/__vault/meta?counts=1");
  assert.equal(meta.body.mtimeMs, m1);
  assert.equal(meta.body.counts.issue, 1, "sidecar counts follow the patch");

  // A patch on a stale base is refused; nothing is written.
  r = await call("POST", "/__vault/patch", { mtime: m0, body: { ops: [op("put", "issue", { id: "i2", projectId: "p1" })] } });
  assert.equal(r.status, 412);
  assert.equal(r.body.code, "stale-base");
  assert.equal((await call("GET", "/__vault/meta")).body.mtimeMs, m1);

  // A browser holding the old base is refused too, and its retry on the new base keeps the patched row only if it carries it.
  r = await call("PUT", "/__vault/snapshot", { mtime: m0, body: { data: vault } });
  assert.equal(r.status, 412, "the browser must pull first");

  // A browser that dumps without the new table is refused (it would erase it).
  r = await call("PUT", "/__vault/snapshot", { mtime: m1, body: { data: vault } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "tables-missing");
  assert.deepEqual(r.body.missing, ["issue"]);

  // A no-op patch writes nothing.
  r = await call("POST", "/__vault/patch", { mtime: m1, body: { ops: [op("put", "issue", { id: "i1", projectId: "p1", title: "t" })] } });
  assert.equal(r.body.changed, 0);
  assert.equal(r.body.mtimeMs, m1);

  // Garbage.
  assert.equal((await call("POST", "/__vault/patch", { mtime: m1, body: "{nope" })).status, 400);
  assert.equal((await call("POST", "/__vault/patch", { mtime: m1, body: { ops: [op("put", "domainMetricsResult", { id: "x" })] } })).body.code, "table-not-patchable");
  const byName = await call("POST", "/__vault/patch", { mtime: m1, body: { ops: [op("put", "project", { id: "p-other", name: "whatever" }, "name")] } });
  assert.equal(byName.status, 400, "a put keyed by a non-primary field is refused");
  assert.equal(byName.body.code, "bad-key-path");

  // The file on disk is still a whole, readable vault.
  const onDisk = JSON.parse(await fs.readFile(path.join(dir, "ranklens-vault.json"), "utf8"));
  assert.deepEqual(Object.keys(onDisk).sort(), ["issue", "project", "queryRow", "workItem", "~tombstones"]);
  console.log("vault patch: routes, precondition, counts, tables-missing ok");
} finally {
  srv.close();
  await fs.rm(dir, { recursive: true, force: true });
}

// Activity log paging: one patch writes all its entries at the same time, so a
// page that ends inside it must continue there, not skip the rest.
{
  const { createActivityLog, cursorOf } = await import("../server/activityLog.mjs");
  const adir = await fs.mkdtemp(path.join(os.tmpdir(), "activity-check-"));
  try {
    const log = createActivityLog(adir);
    const results = (ids) => ids.map((id) => ({ table: "issue", key: id, status: "inserted", before: null, after: { id, projectId: "p1" } }));
    await log.append("claude", results(["a1", "a2", "a3", "a4", "a5"])); // one bulk create
    await new Promise((r) => setTimeout(r, 5));
    await log.append("claude", results(["b1"]));
    const seen = [];
    let before;
    for (let page = 0; page < 10; page++) {
      const entries = await log.read({ limit: 2, before });
      seen.push(...entries.map((e) => e.key));
      if (entries.length < 2) break;
      before = cursorOf(entries[entries.length - 1]);
    }
    assert.deepEqual(seen, ["b1", "a5", "a4", "a3", "a2", "a1"], "every entry once, newest first, across a page break inside one patch");
    const [newest] = await log.read({ limit: 1 });
    assert.equal((await log.read({ before: newest.at })).length, 5, "a bare time still means: everything older than it");
  } finally {
    await fs.rm(adir, { recursive: true, force: true });
  }
  console.log("activity log: (at, n) cursor pages through a bulk patch without skipping");
}

// A deleted project's activity entries are removed; everyone else's stay.
{
  const { createActivityLog } = await import("../server/activityLog.mjs");
  const adir = await fs.mkdtemp(path.join(os.tmpdir(), "activity-purge-"));
  try {
    const log = createActivityLog(adir);
    const res = (pid, ids) => ids.map((id) => ({ table: "issue", key: id, status: "inserted", before: null, after: { id, projectId: pid } }));
    await log.append("claude", res("gone", ["g1", "g2", "g3"]));
    await log.append("claude", res("kept", ["k1", "k2"]));
    await log.append("claude", [{ table: "playbook", key: "pb1", status: "inserted", before: null, after: { id: "pb1" } }]); // belongs to no client
    assert.equal(await log.purgeProject("gone"), 3, "three entries removed");
    const left = await log.read({ limit: 100 });
    assert.deepEqual(left.map((e) => e.key).sort(), ["k1", "k2", "pb1"], "the other client's entries and the shared playbook stay");
    await log.append("claude", res("kept", ["k3"]));
    assert.equal((await log.read({ project: "kept" })).filter((e) => e.projectId === "kept").length, 3, "and the log keeps working after a purge");
  } finally {
    await fs.rm(adir, { recursive: true, force: true });
  }
  console.log("activity log: a deleted project's entries removed, the rest intact");
}
