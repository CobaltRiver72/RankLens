// Tracking is the owner's switch (2026-10-16): marking a keyword money, or filing it with a page, puts it on the roster NOT tracked;
// only the Track button (trackKeyword without track: false) starts it; a keyword already tracked stays tracked.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/roster_track_check.ts
import "fake-indexeddb/auto";
import { db } from "../src/lib/db";
import { setKeywordTier, trackKeyword, untrackKeyword } from "../src/lib/rank/roster";

let failed = 0;
const assert = (c: unknown, m: string) => {
  console.log(`  ${c ? "ok" : "FAIL"}: ${m}`);
  if (!c) failed++;
};
await db.open();
const now = Date.now();
await db.project.put({ id: "p1", name: "T", client: "t.com", createdAt: now, updatedAt: now } as never);
const row = async (q: string) => (await db.trackedKeyword.where("projectId").equals("p1").toArray()).find((k) => k.query === q);

await setKeywordTier("p1", "ppf near me", "money");
let k = await row("ppf near me");
assert(k?.tier === "money" && k.status === "retired", "Money on a new keyword: on the roster, money, NOT tracked");
await trackKeyword("p1", "ceramic coating", { tier: "money", pageUrl: "https://t.com/cc/" }, { track: false });
k = await row("ceramic coating");
assert(k?.status === "retired" && k.pageUrl === "https://t.com/cc/", "filed with a page, track: false: not tracked");
await trackKeyword("p1", "ceramic coating");
k = await row("ceramic coating");
assert(k?.status === "active" && k.tier === "money" && k.pageUrl === "https://t.com/cc/", "the Track button starts it, keeping its money label and page");
await trackKeyword("p1", "ceramic coating", { tier: "supporting" }, { track: false });
assert((await row("ceramic coating"))?.status === "active", "a keyword the owner tracks stays tracked when it is filed again");
await untrackKeyword("p1", "ceramic coating");
assert((await row("ceramic coating"))?.status === "retired", "Track off: not tracked, row kept");
console.log(failed ? `${failed} failed` : "roster track checks: all passed");
process.exit(failed ? 1 : 0);
