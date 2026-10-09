// The Backups card's wording and numbers (src/lib/backups.ts). Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backups_lib_check.ts
import assert from "node:assert/strict";
import { capShare, fmtBytes, keptForGood, lastBackupLine, nextRestoreTest, restoreLine, type BackupStatus } from "../src/lib/backups.ts";

const base: BackupStatus = { configured: true, capBytes: 5e9, lastSetDate: null, last: null, sets: [], usedBytes: null };
let n = 0;
const ok = (m: string) => console.log(`  ✓ ${++n}. ${m}`);

assert.equal(fmtBytes(2_151_715), "2.2 MB");
assert.equal(fmtBytes(1.2e9), "1.20 GB");
assert.equal(fmtBytes(null), "–");
assert.equal(fmtBytes(168), "168 B");
ok("sizes are shown in plain units");

assert.deepEqual(lastBackupLine({ ...base, configured: false, reason: "not set up: X missing" }), { tone: "bad", text: "Off: not set up: X missing" });
assert.equal(lastBackupLine(base).tone, "none");
assert.equal(lastBackupLine({ ...base, last: { ok: false, date: "2026-10-09", at: "x", message: "R2 refused" } }).tone, "bad");
const good = lastBackupLine({ ...base, last: { ok: true, date: "2026-10-09", at: "2026-10-09T08:00:00Z", ms: 1, rawBytes: 4e6, gzBytes: 2e6, files: [{ name: "a", rawBytes: 1, gzBytes: 1 }] } });
assert.equal(good.tone, "good");
assert.match(good.text, /2\.0 MB saved \(4\.0 MB before compressing\), 1 files, read back and matched/);
assert.equal(lastBackupLine({ ...base, last: { ok: true, date: "d", at: "2026-10-09T08:00:00Z", ms: 1, rawBytes: 1, gzBytes: 1, files: [], problems: ["ai.sqlite failed"] } }).tone, "bad", "a set with a problem is not shown as good");
ok("the last backup line says good, bad, none, or incomplete");

// The next restore test is the 2nd: this month's if it is not done and still ahead, else next month's.
assert.equal(nextRestoreTest(new Date("2026-10-01T10:00:00Z"), undefined).toISOString().slice(0, 10), "2026-10-02");
assert.equal(nextRestoreTest(new Date("2026-10-09T10:00:00Z"), { at: "2026-10-02T04:00:00Z" }).toISOString().slice(0, 10), "2026-11-02");
assert.equal(nextRestoreTest(new Date("2026-12-20T10:00:00Z"), { at: "2026-12-02T04:00:00Z" }).toISOString().slice(0, 10), "2027-01-02");
ok("the next restore test is the 2nd of the month");

const r = restoreLine({ ...base, restoreTest: { ok: true, at: "2026-10-02T04:00:00Z", setDate: "2026-10-01", files: [{ name: "a", ok: true, rows: 10, problems: [] }, { name: "b", ok: true, rows: 5, problems: [] }], problems: [] } }, new Date("2026-10-09T10:00:00Z"));
assert.equal(r.tone, "good");
assert.match(r.text, /2026-10-01 set was brought back, 2 files opened, checked and matched \(15 rows\)/);
const bad = restoreLine({ ...base, restoreTest: { ok: false, at: "2026-10-02T04:00:00Z", setDate: "2026-10-01", files: [], problems: ["market.sqlite: table a has 4 rows, the set recorded 5"] } }, new Date("2026-10-09T10:00:00Z"));
assert.equal(bad.tone, "bad");
assert.match(bad.text, /FAILED on the 2026-10-01 set/);
assert.equal(restoreLine(base, new Date("2026-10-09T10:00:00Z")).tone, "none");
ok("the restore test line says what was tested, or that it failed and why");

assert.equal(capShare({ usedBytes: 4e9, capBytes: 5e9 }), 0.8);
assert.equal(capShare({ usedBytes: null, capBytes: 5e9 }), 0);
assert.equal(capShare({ usedBytes: 9e9, capBytes: 5e9 }), 1);
assert.deepEqual(keptForGood({ sets: [{ date: "2026-01-01", bytes: 1, keptForGood: ["January 1st 2026"] }, { date: "2026-02-01", bytes: 1 }] }), [{ date: "2026-01-01", why: "January 1st 2026" }]);
ok("space share and the sets kept for good");
console.log("backups_lib_check: all passed");
