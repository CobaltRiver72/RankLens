// A keyword's ONE note (src/lib/notes/itemNote.ts): written in the Search Console drawer it shows on the Game Plan, and the other way
// round (2026-10-16: a note on "car ppf cost" showed in one and not the other). Run:
// TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/item_note_check.ts
import "fake-indexeddb/auto";
import { db } from "../src/lib/db";
import { itemNoteOf, saveItemNote } from "../src/lib/notes/itemNote";

let failed = 0;
const assert = (c: unknown, m: string) => {
  console.log(`  ${c ? "ok" : "FAIL"}: ${m}`);
  if (!c) failed++;
};

assert(itemNoteOf({ note: "drawer" }, [{ notes: "plan" }]) === "drawer", "the tag record's note wins");
assert(itemNoteOf({ note: "" }, [{ notes: "plan" }]) === "plan", "a note written only on the Game Plan before still shows");
assert(itemNoteOf(undefined, [{ notes: "old", archivedAt: 1 }, { notes: "live" }]) === "live", "a live item's note before an archived one's");
assert(itemNoteOf(null, []) === "", "no note: empty");

await db.open();
const now = Date.now();
await db.gamePlanItem.put({ id: "g1", projectId: "p1", kind: "keyword", value: "car ppf cost", priority: "medium", status: "todo", createdAt: now, updatedAt: now } as never);

// Written in the Search Console drawer → on the Game Plan item too.
await saveItemNote("p1", "keyword", "car ppf cost", "The GMB ranks; check the website");
const tag = await db.tag.where("[projectId+kind+value]").equals(["p1", "keyword", "car ppf cost"]).first();
assert(tag?.note === "The GMB ranks; check the website" && tag.id === "p1|keyword|car ppf cost", "saved on the tag record, created with the app's id");
assert((await db.gamePlanItem.get("g1"))?.notes === "The GMB ranks; check the website", "and on the Game Plan item");

// Changed from the Game Plan → the drawer reads the same.
await saveItemNote("p1", "keyword", "car ppf cost", "Website now #9");
const t2 = await db.tag.get("p1|keyword|car ppf cost");
assert(t2?.note === "Website now #9" && (await db.gamePlanItem.get("g1"))?.notes === "Website now #9", "one note, the same in both");
assert((await db.tag.count()) === 1, "no second tag record");

// Cleared: cleared everywhere; another keyword untouched.
await saveItemNote("p1", "keyword", "other", "x");
await saveItemNote("p1", "keyword", "car ppf cost", "");
assert(!(await db.tag.get("p1|keyword|car ppf cost"))?.note && !(await db.gamePlanItem.get("g1"))?.notes, "cleared in both");
assert((await db.tag.get("p1|keyword|other"))?.note === "x", "another keyword's note kept");
// A page is its own: a keyword and a page with the same text do not share.
await saveItemNote("p1", "page", "car ppf cost", "page note");
assert(!(await db.tag.get("p1|keyword|car ppf cost"))?.note, "a page's note is not the keyword's");

console.log(failed ? `${failed} failed` : "item note checks: all passed");
process.exit(failed ? 1 : 0);
