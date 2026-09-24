// The v23 upgrade: an existing browser's database, holding rows, opens under
// the new schema and the [projectId+sourceUrlKey] index answers exactly what
// the old scan-and-filter answered.
//
// SAFETY: fake-indexeddb, in this process only.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/db_index_check.ts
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
  // A database as a v22 build left it, with rows in it.
  const old = new Dexie("ranklens"); // the app's database name (src/lib/db.ts)
  old.version(22).stores({ backlinkRow: "id, importId, projectId, sourceDomainKey", vaultLog: "id, table, pending, op, seq" });
  await old.open();
  await old.table("backlinkRow").bulkAdd(
    Array.from({ length: 5000 }, (_, i) => ({
      id: `r${i}`,
      importId: "i1",
      projectId: i % 2 ? "p1" : "p2",
      sourceDomainKey: "d.example",
      sourceUrlKey: `d.example/u${i % 50}`,
    })),
  );
  old.close();

  const { db } = await import("../src/lib/db");
  await db.open();
  assert(db.verno >= 23, `upgraded to v${db.verno}`);
  assert((await db.backlinkRow.count()) === 5000, "every row survived the upgrade");
  const byIndex = await db.backlinkRow.where("[projectId+sourceUrlKey]").equals(["p1", "d.example/u7"]).toArray();
  const byScan = (await db.backlinkRow.where("projectId").equals("p1").toArray()).filter((r) => r.sourceUrlKey === "d.example/u7");
  assert(byIndex.length > 0 && byIndex.length === byScan.length, `the index answers what the scan did (${byIndex.length} = ${byScan.length})`);
  assert(byIndex.every((r) => r.projectId === "p1" && r.sourceUrlKey === "d.example/u7"), "and only that");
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
    console.log("\nall db index checks passed");
  });
