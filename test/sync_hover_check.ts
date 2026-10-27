// The sidebar sync hover (src/components/layout/SyncHoverCard.tsx): its words and numbers.
//
//   1. the pure functions of src/lib/vaultSyncInfo.ts: byte formatting, "+N more" cut-offs, the pending-table summary, every refusal code's
//      wording and "what to do", the idle/saving/pending/offline word, and the last-save / last-refusal transitions;
//   2. src/lib/vault.ts itself against a fake server (fake-indexeddb, no network): that a save records each table's size, a refusal is recorded
//      with its code, the pending count comes from the change log, and a later save resolves the refusal.
//
// SAFETY: fake-indexeddb and an in-process stand-in for the server; nothing touches a host or ~/.ranklens.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/sync_hover_check.ts
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import {
  MAX_TABLES_SHOWN,
  activityOf,
  addPending,
  biggestTables,
  classifyFailure,
  createSyncInfoStore,
  formatBytes,
  formatRows,
  limitList,
  newPendingTally,
  refusalAdvice,
  summarizePending,
  tableLabel,
  type PayloadStat,
  type RefusalStat,
} from "../src/lib/vaultSyncInfo";

let failures = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log("  ok:", name);
  } catch (e) {
    failures++;
    console.error("  FAIL:", name, "\n   ", (e as Error).message);
  }
}

// --- sizes --------------------------------------------------------------------------
await test("formatBytes reads in B / KB / MB / GB and is safe for junk", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(812), "812 B");
  assert.equal(formatBytes(1400), "1.4 KB");
  assert.equal(formatBytes(15_300), "15 KB");
  assert.equal(formatBytes(3_500_000), "3.5 MB");
  assert.equal(formatBytes(192_000_000), "192 MB");
  assert.equal(formatBytes(1_200_000_000), "1.2 GB");
  assert.equal(formatBytes(999_900), "1.0 MB", "rolls over instead of printing 1000 KB");
  assert.equal(formatBytes(null), "unknown size");
  assert.equal(formatBytes(NaN), "unknown size");
  assert.equal(formatBytes(-5), "unknown size");
});
await test("formatRows pluralises and groups thousands", () => {
  assert.equal(formatRows(1), "1 row");
  assert.equal(formatRows(0), "0 rows");
  assert.equal(formatRows(12345), "12,345 rows");
});
await test("limitList cuts at max and counts the rest", () => {
  assert.deepEqual(limitList([1, 2, 3], 8), { shown: [1, 2, 3], more: 0 });
  const ten = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(limitList(ten, 8), { shown: ten.slice(0, 8), more: 2 });
  assert.equal(limitList(ten).shown.length, MAX_TABLES_SHOWN);
  assert.equal(MAX_TABLES_SHOWN, 8);
  assert.deepEqual(limitList(ten, 10), { shown: ten, more: 0 });
});
await test("tableLabel hides the tombstone pseudo-table's raw name", () => {
  assert.equal(tableLabel("~tombstones"), "deletes (tombstones)");
  assert.equal(tableLabel("project"), "project");
});

// --- what is waiting -----------------------------------------------------------------
await test("the pending summary: busiest first, at most 8, '+N more' with the rows left out, the oldest time, the cap flag", () => {
  const t = newPendingTally();
  addPending(t, "project", 500);
  addPending(t, "project", 300);
  addPending(t, "issue", 400);
  for (let i = 0; i < 10; i++) addPending(t, `t${i}`, 600 + i);
  for (let i = 0; i < 4; i++) addPending(t, "gameplan", 700);
  const s = summarizePending(t);
  assert.equal(s.total, 17);
  assert.equal(s.tableCount, 13);
  assert.equal(s.tables.length, 8);
  assert.deepEqual(s.tables.slice(0, 3), [
    { table: "gameplan", rows: 4 },
    { table: "project", rows: 2 },
    { table: "issue", rows: 1 },
  ]);
  assert.equal(s.more, 5);
  assert.equal(s.moreRows, 5, "the five left-out tables hold one row each");
  assert.equal(s.oldest, 300);
  assert.equal(s.capped, false);
  assert.equal(summarizePending({ ...t, capped: true }).capped, true);
});
await test("nothing pending summarises to empty, not an error", () => {
  const s = summarizePending(newPendingTally());
  assert.deepEqual([s.total, s.tableCount, s.tables.length, s.more, s.oldest], [0, 0, 0, 0, null]);
});

const payload = (n = 10): PayloadStat => ({
  at: 1_000,
  rawBytes: 80_000_000,
  sentBytes: 12_000_000,
  gzipped: true,
  tables: Array.from({ length: n }, (_, i) => ({ table: `table${i}`, rows: i + 1, bytes: (i + 1) * 1000 })).concat([{ table: "empty", rows: 0, bytes: 2 }]),
});
await test("biggestTables: by size, empty tables left out, at most 8, the rest counted with its bytes", () => {
  const b = biggestTables(payload(10));
  assert.equal(b.shown.length, 8);
  assert.equal(b.shown[0].table, "table9");
  assert.ok(!b.shown.some((t) => t.table === "empty"));
  assert.equal(b.more, 2);
  assert.equal(b.moreBytes, 1000 + 2000);
  assert.deepEqual(biggestTables(null), { shown: [], more: 0, moreBytes: 0 });
});

// --- the status word ------------------------------------------------------------------
const refusal = (o: Partial<RefusalStat> = {}): RefusalStat => ({
  at: 1, code: "too-large", status: 413, serverMessage: null, tables: [], sentBytes: null, resolvedAt: null, facts: {}, ...o,
});
await test("activityOf: saving, pending, idle, offline, on hold", () => {
  assert.equal(activityOf("saving", 0, null).kind, "saving");
  assert.equal(activityOf("synced", 0, null).kind, "idle");
  assert.equal(activityOf("synced", null, null).kind, "idle", "still counting reads as idle, never as an alarm");
  const p = activityOf("synced", 3, null);
  assert.equal(p.kind, "pending");
  assert.match(p.text, /3 rows/);
  assert.equal(activityOf("loading", 0, null).kind, "reading");
  assert.equal(activityOf("unavailable", 5, null).kind, "offline");
  assert.equal(activityOf("error", 5, refusal({ code: "network", status: null })).kind, "offline");
  assert.equal(activityOf("error", 5, refusal({ code: "timeout", status: null })).kind, "offline");
  assert.equal(activityOf("error", 5, refusal({ code: "network", status: null, resolvedAt: 9 })).kind, "pending", "a resolved refusal does not mean offline now");
  assert.equal(activityOf("error", 5, refusal({ code: "http-500", status: 500 })).kind, "pending");
  for (const s of ["blocked", "outdated", "signed-out"] as const) assert.equal(activityOf(s, 1, null).kind, "on-hold");
});

// --- refusals, in words ----------------------------------------------------------------
const advise = (f: Parameters<typeof classifyFailure>[0], sentBytes: number | null = null) => {
  const c = classifyFailure(f);
  return { c, a: refusalAdvice({ ...c, sentBytes }) };
};
await test("too-large (413): says too large, the size, and to tell Claude/Kalraj with the table sizes", () => {
  const { c, a } = advise({ status: 413, code: "too-large", detail: { ok: false, code: "too-large" } }, 205_000_000);
  assert.equal(c.code, "too-large");
  assert.equal(c.status, 413);
  assert.match(a.headline, /too large/i);
  assert.match(a.what, /205 MB/);
  assert.match(a.todo, /Reload/);
  assert.match(a.todo, /Claude or Kalraj/);
  assert.match(a.todo, /table sizes/);
});
await test("412 stale-base and 428 precondition-required: another device saved first, catching up, will retry", () => {
  for (const [status, code] of [[412, "stale-base"], [428, "precondition-required"]] as const) {
    const { a } = advise({ status, code });
    assert.match(a.headline, /Another device saved first/);
    assert.match(a.what, /catching up/);
    assert.match(a.what, /retry/);
  }
});
await test("tables-missing names the tables and says to reload", () => {
  const { c, a } = advise({ status: 409, code: "tables-missing", detail: { missing: ["gbpReview", "workItem"], counts: {} } });
  assert.deepEqual(c.tables, ["gbpReview", "workItem"]);
  assert.match(a.what, /gbpReview, workItem/);
  assert.match(a.todo, /Reload/);
});
await test("shrink-refused names the tables and the rows it would remove, and points at Review", () => {
  const { c, a } = advise({ status: 409, code: "shrink-refused", detail: { prevTotal: 120000, nextTotal: 9000, wiped: ["issue", "workItem"] } });
  assert.deepEqual(c.tables, ["issue", "workItem"]);
  assert.deepEqual([c.facts.prevTotal, c.facts.nextTotal], [120000, 9000]);
  assert.match(a.what, /111,000 of 120,000 rows/);
  assert.match(a.what, /issue, workItem/);
  assert.match(a.todo, /Review/);
  assert.match(a.todo, /on purpose/);
});
await test("shrink-refused with no numbers still reads", () => {
  const { a } = advise({ status: 409, code: "shrink-refused", detail: null });
  assert.match(a.what, /a large number of rows/);
});
await test("backlinks-not-moved: the server is moving the backlink rows, saves resume in a few minutes", () => {
  const { a } = advise({ status: 409, code: "backlinks-not-moved", detail: { table: "backlinkRow", rows: 300000, running: true } });
  assert.match(a.what, /moving the backlink rows into their own store/);
  assert.match(a.todo, /few minutes/);
});
await test("backlinks-moved: this tab is an older version, reload, unsaved changes are kept", () => {
  const { a } = advise({ status: 409, code: "backlinks-moved", detail: { table: "backlinkRow", rows: 5 } });
  assert.match(a.headline, /older version/);
  assert.match(a.todo, /Reload/);
  assert.match(a.todo, /unsaved changes are kept/);
});
await test("readonly (503): maintenance, saves by itself later", () => {
  const { a } = advise({ status: 503, code: "readonly" });
  assert.match(a.headline, /read-only/);
  assert.match(a.todo, /Nothing to do/);
});
await test("counts-mismatch and unparseable (400): the upload was damaged; retries; tell Claude if it persists", () => {
  const a1 = advise({ status: 400, code: "counts-mismatch", detail: { table: "issue", claimed: 5, actual: 4 } });
  assert.deepEqual(a1.c.tables, ["issue"]);
  assert.match(a1.a.what, /issue/);
  assert.match(a1.a.todo, /tell Claude/);
  const a2 = advise({ status: 400, code: "unparseable" });
  assert.match(a2.a.what, /damaged|cut off/);
});
await test("placement-rule uses the server's own message", () => {
  const { a } = advise({ status: 409, code: "placement-rule", detail: { message: "The agency's name is in link 12." } });
  assert.match(a.what, /link 12/);
});
await test("network errors and timeouts have no HTTP status", () => {
  const n = advise({ name: "TypeError" });
  assert.equal(n.c.code, "network");
  assert.equal(n.c.status, null);
  assert.match(n.a.headline, /Could not reach/);
  const t = advise({ name: "AbortError" });
  assert.equal(t.c.code, "timeout");
  assert.match(t.a.headline, /too long/);
});
await test("auth, a non-JSON answer, a 5xx and an unknown code each read sensibly", () => {
  assert.match(advise({ status: 401 }).a.headline, /Signed out/);
  assert.match(advise({ status: 403, code: "forbidden" }).a.headline, /Signed out|refused/);
  assert.match(advise({ status: 200, code: "non-json" }).a.headline, /did not answer like the vault/);
  const e5 = advise({ status: 502 });
  assert.equal(e5.c.code, "http-502");
  assert.match(e5.a.headline, /server had an error/);
  const u = advise({ status: 418, code: "teapot" });
  assert.match(u.a.what, /teapot/);
  assert.match(u.a.todo, /tell Claude/);
});
await test("every code has a non-empty headline, what and todo", () => {
  const codes = ["too-large", "precondition-required", "stale-base", "tables-missing", "shrink-refused", "backlinks-not-moved", "backlinks-moved", "readonly", "placement-rule", "counts-mismatch", "unparseable", "timeout", "network", "non-json", "weird"];
  for (const code of codes) {
    const a = refusalAdvice({ code, status: 409, serverMessage: null, tables: [], sentBytes: null, facts: {} });
    assert.ok(a.headline && a.what && a.todo, code);
  }
});

// --- the store: last save / last refusal transitions -----------------------------------
await test("store: a built save is the payload; saved() turns it into the last save; no refusal yet", () => {
  const s = createSyncInfoStore();
  const seen: unknown[] = [];
  s.subscribe((i) => seen.push(i));
  assert.deepEqual(s.get(), { lastPayload: null, lastSave: null, lastRefusal: null });
  s.built(payload(3));
  assert.equal(s.get().lastPayload?.sentBytes, 12_000_000);
  assert.equal(s.get().lastSave, null, "building is not saving");
  s.saved(5_000);
  assert.deepEqual(s.get().lastSave, { at: 5_000, bytes: 12_000_000, rawBytes: 80_000_000, rows: 1 + 2 + 3 + 0, tables: 4, gzipped: true });
  assert.equal(seen.length, 2);
});
await test("store: a refusal stays until a later save works, then is kept and marked resolved; a newer one replaces it", () => {
  const s = createSyncInfoStore();
  s.built(payload(2));
  s.failed({ status: 413, code: "too-large" }, 100);
  let r = s.get().lastRefusal!;
  assert.deepEqual([r.code, r.status, r.at, r.resolvedAt, r.sentBytes], ["too-large", 413, 100, null, 12_000_000]);
  s.failed({ name: "TypeError" }, 200);
  r = s.get().lastRefusal!;
  assert.deepEqual([r.code, r.resolvedAt], ["network", null], "the newest refusal replaces the old one");
  assert.equal(s.get().lastSave, null, "a refusal is not a save");
  s.built(payload(2));
  s.saved(300);
  r = s.get().lastRefusal!;
  assert.equal(r.code, "network");
  assert.equal(r.resolvedAt, 300);
  s.saved(400);
  assert.equal(s.get().lastRefusal!.resolvedAt, 300, "a second save does not move the resolved time");
  assert.equal(s.get().lastSave!.at, 400);
  s.failed({ status: 503, code: "readonly" }, 500);
  assert.equal(s.get().lastRefusal!.resolvedAt, null, "a new refusal is open again");
  assert.equal(s.get().lastSave!.at, 400, "and the last good save is still there");
});
await test("store: unsubscribe stops notifications", () => {
  const s = createSyncInfoStore();
  let n = 0;
  const off = s.subscribe(() => n++);
  s.built(payload(1));
  off();
  s.built(payload(1));
  assert.equal(n, 1);
});

// --- vault.ts against a fake server ----------------------------------------------------
await test("vault.ts records table sizes, the pending tables, a refusal and its resolution", async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  let mode: "ok" | "too-large" | "down" = "ok";
  let mtime = 1000;
  let existsOnServer = false;
  let puts = 0;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  (globalThis as any).fetch = async (url: string, init: RequestInit = {}) => {
    if (url.includes("/__vault/meta")) return json(200, { ok: true, exists: existsOnServer, mtimeMs: existsOnServer ? mtime : null });
    if (url.includes("/__vault/snapshot") && init.method === "PUT") {
      puts++;
      if (mode === "too-large") return json(413, { ok: false, code: "too-large" });
      if (mode === "down") throw new TypeError("fetch failed");
      existsOnServer = true;
      mtime += 1000;
      return json(200, { ok: true, mtimeMs: mtime });
    }
    return json(404, { ok: false });
  };
  const { db } = await import("../src/lib/db");
  const vault = await import("../src/lib/vault");

  assert.equal(vault.getSyncInfo().lastPayload, null);
  await vault.initVault(); // empty vault: seeds it, which is a save
  const first = vault.getSyncInfo();
  assert.ok(first.lastSave, "the seed save was recorded");
  assert.ok(first.lastPayload && first.lastPayload.tables.some((t) => t.table === "project"), "the payload lists the synced tables");
  assert.ok(first.lastPayload!.tables.some((t) => t.table === "~tombstones"));
  assert.ok(first.lastPayload!.tables.every((t) => !["backlinkRow", "rankFact", "viewState", "vaultLog"].includes(t.table)), "tables the vault never uploads are not listed");
  assert.ok(first.lastPayload!.sentBytes > 0 && first.lastPayload!.rawBytes > 0);
  assert.equal(first.lastRefusal, null);
  assert.equal((await vault.getPendingSummary()).total, 0);

  // Hold the save, write, and the pending tables show it.
  const release = vault.suspendSync();
  await db.project.add({ id: "p1", name: "A", updatedAt: 1 } as never);
  await db.project.add({ id: "p2", name: "B", updatedAt: 1 } as never);
  const pending = await vault.getPendingSummary();
  assert.equal(pending.total, 2);
  assert.deepEqual(pending.tables, [{ table: "project", rows: 2 }]);
  assert.ok(pending.oldest && pending.oldest <= Date.now());

  // The server refuses it as too large.
  mode = "too-large";
  release();
  await vault.flushSync();
  const refused = vault.getSyncInfo();
  assert.equal(refused.lastRefusal?.code, "too-large");
  assert.equal(refused.lastRefusal?.status, 413);
  assert.equal(refused.lastRefusal?.resolvedAt, null);
  assert.equal(refused.lastRefusal?.sentBytes, refused.lastPayload?.sentBytes);
  assert.equal(refused.lastSave?.at, first.lastSave?.at, "the last good save did not move");
  assert.equal((await vault.getPendingSummary()).total, 2, "the changes are still waiting");
  const p = refused.lastPayload!.tables.find((t) => t.table === "project")!;
  assert.equal(p.rows, 2);
  assert.ok(p.bytes > 0);

  // It goes through on a later attempt: the refusal is kept and marked resolved.
  mode = "ok";
  assert.equal(await vault.flushSync(), false, "inside the backoff a flush does not re-send the snapshot");
  assert.equal(await vault.retrySyncNow(), true, "the owner's own retry goes through");
  const done = vault.getSyncInfo();
  assert.ok(done.lastSave!.at >= first.lastSave!.at);
  assert.equal(done.lastRefusal?.code, "too-large");
  assert.ok(done.lastRefusal!.resolvedAt && done.lastRefusal!.resolvedAt >= done.lastRefusal!.at);
  assert.equal((await vault.getPendingSummary()).total, 0);

  // A network failure records no HTTP status.
  mode = "down";
  const release2 = vault.suspendSync();
  await db.project.add({ id: "p3", name: "C", updatedAt: 1 } as never);
  release2();
  await vault.flushSync();
  assert.equal(vault.getSyncInfo().lastRefusal?.code, "network");
  assert.equal(vault.getSyncInfo().lastRefusal?.status, null);
  assert.equal(vault.getSyncInfo().lastRefusal?.resolvedAt, null);
  assert.ok(puts >= 3);
});

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nsync hover: all checks passed");
process.exit(0); // the vault's poll timer would keep the process open
