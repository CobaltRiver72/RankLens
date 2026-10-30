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
await assert.rejects(() => g.setTodayLimit(500), /at most 300/);
console.log("  ✓ today's limit raises the ceiling for today, up to $300");
t = Date.parse("2026-10-30T20:00:00Z");
assert.equal((await g.status()).maxUsd, 25, "the next day is back on the usual ceiling");
assert.equal((await g.reserve({ dataforseoUsd: 26 })).ok, false);
console.log("  ✓ the next day starts on the usual ceiling");

// Settings → Daily limits: every limit has a usual ceiling the owner can change, and a today-only raise.
await g.setUsual("dataforseoUsd", 60);
assert.equal((await g.status()).maxUsd, 60, "the usual ceiling the owner set");
assert.equal((await g.reserve({ dataforseoUsd: 50 })).ok, true);
await g.setToday("ahrefsUnits", 80000);
assert.equal((await g.reserve({ ahrefsUnits: 70000 })).ok, true, "Ahrefs raised for today");
const st = await g.status();
assert.equal(st.limits.find((l) => l.key === "ahrefsUnits").today, 80000);
assert.equal(st.limits.find((l) => l.key === "dataforseoUsd").usual, 60);
t = Date.parse("2026-10-31T20:00:00Z");
assert.equal((await g.status()).maxUnits, 50000, "the Ahrefs raise was for that day only");
assert.equal((await g.status()).maxUsd, 60, "the usual DataForSEO ceiling stays");
await g.setUsual("dataforseoUsd", null);
assert.equal((await g.status()).maxUsd, 25, "reset: back to the server's setting");
await assert.rejects(() => g.setToday("nonsense", 5), /unknown limit/);
console.log("  ✓ usual ceilings and today-only raises for every limit");
await fs.rm(dir, { recursive: true, force: true });
console.log("spend today-limit checks passed");
