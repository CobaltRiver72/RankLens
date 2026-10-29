// "Raise today's DataForSEO limit": a ceiling for one Pacific day only, kept in that day's spend file, so the next day is back on the usual
// one with nothing to undo (Kalraj, 2026-10-29: $35 for the day). Run: node test/spend_today_limit_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSpendGuard } from "../server/companionMount.mjs";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spend-today-"));
let t = Date.parse("2026-10-29T20:00:00Z");
const g = createSpendGuard(dir, { now: () => t });
assert.equal((await g.reserve({ dataforseoUsd: 24 })).ok, true);
assert.equal((await g.reserve({ dataforseoUsd: 2 })).ok, false, "the usual $25 stops it");
const r = await g.setTodayLimit(35);
assert.equal(r.maxUsd, 35);
assert.equal((await g.reserve({ dataforseoUsd: 2 })).ok, true, "today's $35 lets it through");
assert.equal((await g.status()).maxUsd, 35);
assert.equal((await g.status()).todayOnly, true);
assert.equal((await g.reserve({ dataforseoUsd: 10 })).ok, false, "and still stops at $35");
await assert.rejects(() => g.setTodayLimit(500), /between/);
console.log("  ✓ today's limit raises the ceiling for today, up to $100");
t = Date.parse("2026-10-30T20:00:00Z");
assert.equal((await g.status()).maxUsd, 25, "the next day is back on the usual ceiling");
assert.equal((await g.reserve({ dataforseoUsd: 26 })).ok, false);
console.log("  ✓ the next day starts on the usual ceiling");
await fs.rm(dir, { recursive: true, force: true });
console.log("spend today-limit checks passed");
