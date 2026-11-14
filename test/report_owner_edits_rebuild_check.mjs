// FIX 17 stage 1, item 4: the owner's edits to a draft survive a rebuild. Buffalo Car Care's edited headline and press intro, Rochester's edited priority 2.
// Where they live: the headline in client_report.headline_edit (read again at the end of every build, so one saved while a build ran is not written over); the press
// intro and any other line in report_edits.content; the priorities in report_edits.priorities. None of them is in the built data, so a rebuild cannot replace them.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_owner_edits_rebuild_check.mjs
import assert from "node:assert/strict";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { monthlyInput } from "./lib/brandFixture.ts";
import { buildReport } from "../src/lib/report/monthly.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const { store } = await openReportStore(":memory:");
const p = { id: "edit-shop", name: "Edit Shop", domain: "edit-shop.invalid", reportingClassification: { status: "seo" } };
let tick = 0;
// every build is different data (a note that is part of the fingerprint), so a rebuild really rewrites the draft
const svc = createReportService({ store, vault: { read: async () => ({ tables: { project: [p] } }) }, available: async () => ({ rankings: [], grid: [] }), sendJson() {}, now: () => Date.parse("2026-11-04") + tick, buildFor: async (_p, month) => { const r = buildReport(monthlyInput({ client: p, month })); r.notes = [...(r.notes ?? []), `build ${++tick}`]; return r; }, log: { warn() {} } });
const id = { clientId: p.id, month: "2026-10" };
const get = () => store.get(p.id, id.month, { body: true });

const HEADLINE = ["Google visits recorded 22 lead events in October, compared with 19 in September. These are tracked actions, not confirmed bookings.", "We will review the page titles on your ceramic coating page in November."];
const PRESS_INTRO = "Your press release went to news sites and we check each one for your link.";
const PRIORITY_2 = "Review the links between your pages and your Google listing.";

await svc.build(id);
await svc.editHeadline({ ...id, lines: HEADLINE });
const intro = (await svc.layoutRead(id)).editable.find((i) => i.kind === "text" && /press release/i.test(i.auto));
assert.ok(intro, "the press intro is an editable line");
await svc.editDraft({ ...id, patch: { content: { [intro.id]: { text: PRESS_INTRO } }, priorities: [{ text: "Post about winter ceramic coating offers on your Google Business Profile.", date: "In November 2026" }, { text: PRIORITY_2, date: "In November 2026" }, { text: "Add photos of finished work to your Google listing.", date: "In November 2026" }] } });

const mustStay = (when) => {
  const row = get();
  assert.deepEqual(row.headlineEdit, HEADLINE, `${when}: the headline edit is stored as written`);
  assert.deepEqual(row.report.headline, HEADLINE, `${when}: the report's headline is the owner's lines`);
  assert.ok(row.report.builtHeadline?.length, `${when}: the built headline is kept for "back to the built one"`);
  for (const line of HEADLINE) assert.ok(row.html.includes(line.replace(/'/g, "&#39;")) || row.html.includes(line), `${when}: the headline line is on the page: ${line.slice(0, 40)}`);
  assert.ok(row.html.includes(PRESS_INTRO), `${when}: the press intro the owner wrote is on the page`);
  assert.ok(row.html.includes(PRIORITY_2), `${when}: priority 2 is the owner's`);
  assert.ok(/Post about winter ceramic coating offers/.test(row.html) && /Add photos of finished work/.test(row.html), `${when}: priorities 1 and 3 are the owner's too`);
};
mustStay("before any rebuild");
ok("the edits are on the page before the rebuild");

const builtAt = get().builtAt, fp = get().report.sourceFingerprint;
await svc.build(id); // same data except the note: a real rewrite
assert.notEqual(get().report.sourceFingerprint, fp, "the rebuild really rewrote the draft");
assert.ok(get().builds >= 2);
mustStay("after a rebuild");
await svc.build(id);
mustStay("after a second rebuild");
void builtAt;
ok("Buffalo's headline and press intro and Rochester's priority 2 stay across rebuilds");

// the owner's edits are theirs to take back, and only they do
await svc.editHeadline({ ...id, lines: [] });
assert.equal(get().headlineEdit, null);
assert.ok(get().html.includes(PRESS_INTRO) && get().html.includes(PRIORITY_2), "taking back the headline leaves the other edits");
await svc.build(id);
assert.equal(get().headlineEdit, null, "a rebuild does not bring a headline back");
ok("taking the headline back is the owner's act; a rebuild does not undo it or the other edits");
store.close();
console.log("report owner edits: headline, press intro and priority 2 survive rebuilds");
