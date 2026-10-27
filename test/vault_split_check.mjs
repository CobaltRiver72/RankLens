// The emergency split (server/vaultSplit.mjs): the big link tables leave the vault file byte for byte, the vault keeps every
// other table untouched, a full copy is kept, and it runs once.
// Run: node test/vault_split_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { splitBigTables } from "../server/vaultSplit.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-split-"));
const vaultFile = path.join(dir, "vault", "ranklens-vault.json");
const outDir = path.join(dir, "vault-split");
await fs.mkdir(path.dirname(vaultFile), { recursive: true });

const row = (i) => ({ id: `r${i}`, projectId: "p1", sourceUrl: `https://site${i}.example/page`, anchor: `anchor ${i}, with "quotes" and [brackets]` });
const data = {
  project: [{ id: "p1", name: "Precision" }],
  backlinkRow: Array.from({ length: 3000 }, (_, i) => row(i)),
  workItem: [{ id: "w1", projectId: "p1", title: "Fix [title]" }],
  linkEntity: Array.from({ length: 2000 }, (_, i) => ({ id: `l${i}`, key: `k${i}` })),
  domainEntity: [{ id: "d1" }],
};
const original = JSON.stringify(data);
await fs.writeFile(vaultFile, original);

const r = await splitBigTables({ vaultFile, outDir, thresholdBytes: 50_000, log: () => {} });
assert.equal(r.done, true);
assert.deepEqual(Object.keys(r.moved).sort(), ["backlinkRow", "linkEntity"], "only the tables over the threshold move");
assert.equal(r.moved.backlinkRow.rows, 3000);

const slim = JSON.parse(await fs.readFile(vaultFile, "utf8"));
assert.deepEqual(slim.backlinkRow, []);
assert.deepEqual(slim.linkEntity, []);
assert.deepEqual(slim.domainEntity, data.domainEntity, "a small table stays");
assert.deepEqual(slim.project, data.project);
assert.deepEqual(slim.workItem, data.workItem);
ok("the big tables are [] in the vault; every other table is untouched");

assert.deepEqual(JSON.parse(await fs.readFile(path.join(outDir, "backlinkRow.json"), "utf8")), data.backlinkRow);
assert.deepEqual(JSON.parse(await fs.readFile(path.join(outDir, "linkEntity.json"), "utf8")), data.linkEntity);
const manifest = JSON.parse(await fs.readFile(path.join(outDir, "manifest.json"), "utf8"));
assert.equal(await fs.readFile(path.join(outDir, manifest.fullCopy), "utf8"), original, "the full original is kept as it was");
ok("each moved table is byte for byte in vault-split/, with the full original copy and a manifest");

const again = await splitBigTables({ vaultFile, outDir, thresholdBytes: 50_000, log: () => {} });
assert.equal(again.done, false);
assert.equal(again.reason, "already split");
ok("it runs once");

await fs.rm(dir, { recursive: true, force: true });
console.log("vault split checks passed");
