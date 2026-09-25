// The v24 upgrade: a browser's database as a v23 build left it — rows in the
// tables v24 adds optional columns to, and changes still waiting to be saved in
// the vault's change log — opens under the new schema with nothing lost, the
// three new stores in place and their indexes answering.
//
// SAFETY: fake-indexeddb, in this process only.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/db_v24_check.ts
import "fake-indexeddb/auto";
import Dexie from "dexie";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}

async function main() {
  // The v23 shape of the stores this checks (the app's database name).
  const old = new Dexie("ranklens");
  old.version(23).stores({
    project: "id, name, updatedAt",
    workItem: "id, projectId, area, status, kind, [projectId+status], [projectId+plannedFor], [projectId+doneOn]",
    trackedKeyword: "id, projectId, status, [projectId+query]",
    gamePlanItem: "id, projectId, kind, status, value",
    annotation: "id, projectId, date",
    playbook: "id, name, updatedAt",
    vaultLog: "id, table, pending, op, seq",
  });
  await old.open();
  const now = Date.now();
  await old.table("project").bulkAdd([
    { id: "p1", name: "Acme", createdAt: now, updatedAt: now, gscProperty: "sc-domain:acme.com" },
    { id: "p2", name: "Beta", createdAt: now, updatedAt: now },
  ]);
  await old.table("workItem").bulkAdd(
    Array.from({ length: 300 }, (_, i) => ({
      id: `w${i}`,
      projectId: i % 2 ? "p1" : "p2",
      area: "onpage",
      kind: "title",
      status: i % 3 ? "planned" : "done",
      plannedFor: "2026-09",
      doneOn: i % 3 ? undefined : "2026-09-10",
      title: `Item ${i}`,
      createdAt: now,
      updatedAt: now,
    })),
  );
  await old.table("trackedKeyword").bulkAdd([{ id: "k1", projectId: "p1", query: "ceramic coating", status: "active", createdAt: now }]);
  await old.table("annotation").bulkAdd([{ id: "a1", projectId: "p1", date: "2026-09-01", note: "Launched new page" }]);
  // Two edits made offline, not yet uploaded: the upgrade must not drop them.
  await old.table("vaultLog").bulkAdd([
    { id: "workItem\u0000w7", table: "workItem", key: "w7", op: "put", pending: 1, seq: 11 },
    { id: "project\u0000p2", table: "project", key: "p2", op: "put", pending: 1, seq: 12 },
  ]);
  old.close();

  const { db } = await import("../src/lib/db");
  await db.open();
  assert(db.verno >= 24, `upgraded to v${db.verno}`);
  assert((await db.project.count()) === 2, "both clients survived");
  assert((await db.workItem.count()) === 300, "all 300 work items survived");
  const done = await db.workItem.where("[projectId+status]").equals(["p2", "done"]).count();
  const doneByScan = (await db.workItem.toArray()).filter((w) => w.projectId === "p2" && w.status === "done").length;
  assert(done > 0 && done === doneByScan, `the existing compound index still answers (${done} = ${doneByScan})`);
  assert((await db.trackedKeyword.get("k1"))?.query === "ceramic coating", "a v23 tracked keyword reads back without the new optional columns");
  assert((await db.annotation.get("a1"))?.note === "Launched new page", "annotations survived");
  const log = await db.table("vaultLog").where("pending").equals(1).toArray();
  assert(log.length === 2, `the ${log.length} unsaved changes are still pending, to be uploaded`);

  // The three stores v24 adds exist, are empty, and their indexes work.
  for (const t of ["issue", "linkPlanItem", "linkBudget"] as const) {
    assert(db.tables.some((x) => x.name === t), `store ${t} exists`);
  }
  assert((await db.table("issue").count()) === 0, "issue starts empty");
  await db.table("issue").bulkAdd([
    { id: "i1", projectId: "p1", status: "open", severity: "high", title: "Missing H1" },
    { id: "i2", projectId: "p2", status: "fixed", severity: "low", title: "Slow LCP" },
  ]);
  assert((await db.table("issue").where("projectId").equals("p1").count()) === 1, "issue by projectId");
  assert((await db.table("issue").where("severity").equals("high").count()) === 1, "issue by severity");
  await db.table("linkPlanItem").bulkAdd([
    { id: "l1", projectId: "p1", month: "2026-09" },
    { id: "l2", projectId: "p1", month: "2026-10" },
  ]);
  assert(
    (await db.table("linkPlanItem").where("[projectId+month]").equals(["p1", "2026-09"]).count()) === 1,
    "linkPlanItem by [projectId+month]",
  );
  await db.table("linkBudget").put({ id: "p1|2026-09", projectId: "p1", month: "2026-09", amount: 500 });
  assert((await db.table("linkBudget").where("projectId").equals("p1").count()) === 1, "linkBudget by projectId");
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    if (failures) {
      console.error(`\n${failures} FAILURE(S)`);
      process.exit(1);
    }
    console.log("\nall v24 upgrade checks passed");
  });
