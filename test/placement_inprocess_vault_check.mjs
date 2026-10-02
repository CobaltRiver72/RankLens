// Round 7, Session D re-review: the placement monitor writes the vault IN PROCESS
// (createInProcessVault, commit b83a441). It must go through exactly the gates every
// other writer goes through: the 412 precondition, the round-7 guards, the write lock,
// tombstones, read-only, and the guard cache (what the next write is judged against).
// Run: node test/placement_inprocess_vault_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createVaultRoutes } from "../server/vaultCore.mjs";
import { createInProcessVault } from "../server/placementMonitor.mjs";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rl-inproc-"));
let readOnly = false;
try {
  const routes = createVaultRoutes({
    dataDir: dir,
    gzipBackups: true,
    requirePrecondition: true, // as server/index.mjs configures it
    refuseShrink: true,
    sentinelGate: true,
    readOnly: () => readOnly,
  });
  await fs.writeFile(
    path.join(dir, "ranklens-vault.json"),
    JSON.stringify({
      project: [{ id: "p1", name: "Acme" }],
      linkPlanItem: [{ id: "l1", projectId: "p1", status: "live", liveUrl: "https://pub.example/a" }],
      prRelease: [],
      "~tombstones": [{ t: "linkPlanItem", k: "l-dead", at: 1 }],
    }),
  );
  const vault = createInProcessVault(routes.handle);
  const live = async () => JSON.parse(await fs.readFile(path.join(dir, "ranklens-vault.json"), "utf8"));
  const put = (table, row) => ({ op: "put", table, keyPath: "id", row });

  // --- read: the rows and the mtime of exactly those bytes ----------------------
  const r0 = await vault.read(["linkPlanItem", "prRelease", "~tombstones"]);
  assert.equal(r0.tables.linkPlanItem[0].id, "l1");
  assert.equal(typeof r0.mtimeMs, "number");

  // --- 1. the 412 precondition ---------------------------------------------------
  const stale = await vault.patch([put("linkPlanItem", { id: "l1", projectId: "p1", status: "lost", liveUrl: "https://pub.example/a" })], r0.mtimeMs - 5000);
  assert.equal(stale.status, 412, "a patch computed from an old read is refused");
  assert.equal(stale.ok, false);
  assert.equal((await live()).linkPlanItem[0].status, "live", "and nothing was written");
  const notNumber = await vault.patch([put("linkPlanItem", { id: "l1", projectId: "p1", status: "lost" })], "abc");
  assert.equal(notNumber.status, 412, "a base that is not a number is stale, not absent");

  // --- 2. a fresh base goes through, as `monitor` --------------------------------
  const ok = await vault.patch([put("linkPlanItem", { id: "l1", projectId: "p1", status: "verified", liveUrl: "https://pub.example/a" })], r0.mtimeMs);
  assert.equal(ok.status, 200);
  assert.equal(ok.ok, true);
  assert.equal((await live()).linkPlanItem[0].status, "verified");
  // The route logs the write after answering (it is not awaited), so look for it for a moment.
  let act = "";
  for (let i = 0; i < 40 && !/"monitor"/.test(act); i++) {
    act = await fs.readFile(path.join(dir, "activity.jsonl"), "utf8").catch(() => "");
    if (!/"monitor"/.test(act)) await new Promise((r) => setTimeout(r, 50));
  }
  assert.match(act, /"monitor"/, "the activity log names the monitor as the actor");

  // --- 3. the write lock: two patches on the same base, only one wins ------------
  const r1 = await vault.read(["prRelease"]);
  const rel = (id) => put("prRelease", { id, projectId: "p1", status: "draft", headline: "News", body: "Fine copy" });
  const [a, b] = await Promise.all([vault.patch([rel("pr-a")], r1.mtimeMs), vault.patch([rel("pr-b")], r1.mtimeMs)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 412], "serialised by the lock: one lands, the other is told to re-read");
  assert.equal((await live()).prRelease.length, 1, "exactly one row landed");

  // --- 4. the round-7 hard rules are enforced on this path -----------------------
  const r2 = await vault.read(["prRelease"]);
  const agency = await vault.patch([rel("pr-agency")].map((o) => ({ ...o, row: { ...o.row, body: "Written by Shop&shy;Positioner" } })), r2.mtimeMs);
  assert.equal(agency.status, 409, "the agency name (even hidden in an entity) is refused");
  assert.equal(agency.body.code, "placement-rule");
  assert.ok(!(await live()).prRelease.some((x) => x.id === "pr-agency"));

  // --- 5. the guard cache: judged against what THIS path wrote -------------------
  const r3 = await vault.read(["prRelease"]);
  const approve = await vault.patch([put("prRelease", { id: "pr-lock", projectId: "p1", status: "approved", headline: "H", body: "Locked copy" })], r3.mtimeMs);
  assert.equal(approve.status, 200);
  const r4 = await vault.read(["prRelease"]);
  const edit = await vault.patch([put("prRelease", { id: "pr-lock", projectId: "p1", status: "approved", headline: "H", body: "Edited after approval" })], r4.mtimeMs);
  assert.equal(edit.status, 409, "an approved release's copy can't be changed through the monitor's path either");
  assert.equal(edit.body.violations?.[0]?.code, "pr-locked");

  // --- 6. tombstones: a deleted row is not brought back ---------------------------
  const r5 = await vault.read(["linkPlanItem"]);
  const zombie = await vault.patch([put("linkPlanItem", { id: "l-dead", projectId: "p1", status: "live" })], r5.mtimeMs);
  assert.equal(zombie.status, 200);
  assert.equal(zombie.body.results[0].status, "refused-deleted");
  assert.ok(!(await live()).linkPlanItem.some((x) => x.id === "l-dead"), "the tombstoned row stayed deleted");

  // --- 7. read-only mode refuses ---------------------------------------------------
  readOnly = true;
  const r6 = await vault.read(["linkPlanItem"]);
  const ro = await vault.patch([put("linkPlanItem", { id: "l1", projectId: "p1", status: "lost" })], r6.mtimeMs);
  assert.equal(ro.status, 503);
  assert.equal(ro.ok, false);
  readOnly = false;

  // --- 8. no vault yet: read says null, a patch never creates one ------------------
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "rl-inproc-empty-"));
  try {
    const none = createInProcessVault(createVaultRoutes({ dataDir: empty, requirePrecondition: true }).handle);
    assert.equal(await none.read(["linkPlanItem"]), null);
    const p = await none.patch([put("linkPlanItem", { id: "x", projectId: "p1" })], 1);
    assert.equal(p.ok, false);
    await assert.rejects(fs.stat(path.join(empty, "ranklens-vault.json")), "a patch must not create a vault");
  } finally {
    await fs.rm(empty, { recursive: true, force: true });
  }

  console.log("placement_inprocess_vault_check: ok");
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
