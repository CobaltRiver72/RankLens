// Customising a monthly report on the server (server/reportStore.mjs, server/reportService.mjs): a client's preferences apply every month, a draft's edits and goals are
// stored beside the report and shown on its page, and EVERY write on an approved report is refused (409), also a dry run. Nothing is deleted: a replaced preference or goal is
// kept, a block or a note is switched off with its text. The build is a stub over the real renderer; no network, nothing spent.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_custom_server_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { Readable } from "node:stream";
import { openReportStore, Locked } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { snapshotOf } from "../src/lib/market/share.ts";
import { buildMarketShare } from "../src/lib/report/marketShare.ts";
import { buildReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8"));
const rejects = async (fn, status) => assert.rejects(Promise.resolve().then(fn), (e) => e.status === status, `expected ${status}`);
const visible = (html) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const realFetch = globalThis.fetch;
globalThis.fetch = () => {
  throw new Error("nothing here may touch the network");
};

try {
  // --- the store ---
  {
    const { store } = await openReportStore(":memory:");
    assert.equal(store.custom.prefs("c1"), null);
    store.custom.savePrefs({ client: "c1", prefs: { order: ["ai"] }, by: "owner", now: 1 });
    store.custom.savePrefs({ client: "c1", prefs: { order: ["links"] }, by: "claude", now: 2 });
    assert.deepEqual(store.custom.prefs("c1").prefs, { order: ["links"] });
    assert.deepEqual(store.db.prepare("SELECT history FROM report_prefs").get().history, JSON.stringify([{ prefs: { order: ["ai"] }, at: 1, by: "owner" }]), "the version replaced is kept");
    store.goals.save({ client: "c1", month: "2026-11", goals: { overall: { target: 30 } }, by: "owner", now: 1 });
    store.goals.save({ client: "c1", month: "2026-11", goals: { overall: { target: 35 } }, by: "claude", now: 2 });
    assert.deepEqual([store.goals.get("c1", "2026-11").goals.overall.target, store.goals.get("c1", "2026-11").versions], [35, 2]);
    assert.equal(store.goals.get("c1", "2026-12"), null, "keyed by the month they are for");
    ok("store: preferences per client and goals per client and target month; the version replaced is kept in history");
  }

  // --- the service ---
  const { store } = await openReportStore(":memory:");
  let clock = Date.UTC(2026, 10, 5, 12); // 5 Nov 2026
  const projects = [{ id: "c1", name: "Alpha" }];
  const now = snapshotOf(FIX, { month: "2026-10", kind: "final" });
  const before = { ...JSON.parse(JSON.stringify(now)), month: "2026-09" };
  const part = buildMarketShare(now, before);
  const builds = [];
  const svc = createReportService({
    liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: projects } }) },
    overviewAt: null,
    buildFor: async (p, month, o) => {
      builds.push({ id: p.id, month, hidden: o.hidden });
      // The real report builder over a fixture, with the share part (a hidden one drops out, as in the real build).
      const hidden = o.hidden ?? [];
      return buildReport({ ...monthlyInput({ marketShare: part, hidden }), client: { id: p.id, name: p.name, domain: "alpha.invalid" }, month, preparedBy: o.preparedBy });
    },
    sendJson: () => {},
    now: () => clock,
    log: { warn() {} },
  });
  store.marketShare.save({ client: "c1", month: "2026-10", kind: "final", snapshot: now, now: 1 });
  store.marketShare.save({ client: "c1", month: "2026-09", kind: "final", snapshot: before, now: 1 });

  const MONTH = "2026-10";
  const draft = await svc.build({ clientId: "c1", month: MONTH });
  assert.equal(draft.status, "draft");
  assert.ok(draft.report.marketShare && !draft.report.custom && !draft.report.goals, "a plain report: nothing laid over it");
  const plainHtml = draft.html;

  {
    // layout: the sections with their ids, in the order the page shows them
    const l = await svc.layoutRead({ clientId: "c1", month: MONTH });
    assert.equal(l.status, "draft");
    const ids = l.sections.map((s) => s.id);
    for (const id of ["marketShare", "rankings", "honest", "next"]) assert.ok(ids.includes(id), id);
    assert.ok(l.sections.every((s) => s.shown && s.position > 0 && s.heading));
    assert.equal(l.sections.find((s) => s.id === "honest").pinned, true);
    assert.equal(l.goals.canChange, true);
    assert.equal(l.goals.forNextMonth, null);
    assert.ok(l.goals.suggested?.overall.target > 0, "a suggestion is offered");
    assert.equal(l.goals.shown, null, "…and nothing is set by it");
    assert.deepEqual(l.preferences.order, []);
    assert.deepEqual(l.catalog.includes("marketShare"), true);
    const empty = await svc.layoutRead({ clientId: "c1", month: "2026-08" });
    assert.deepEqual([empty.status, empty.sections, empty.catalog.length > 10], ["none", [], true], "no report: the preferences and the ids a draft can use");
    ok("layout read: the sections with ids, headings, positions and whether they are pinned; a suggestion for goals that sets nothing; a month with no report still gives the ids");
  }

  {
    // goals: for the month after, shown on the draft as next month's goals
    await rejects(() => svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 150 } } }), 400);
    await rejects(() => svc.setGoals({ clientId: "nope", month: MONTH, goals: { overall: { target: 30 } } }), 404);
    const dry = await svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 25, note: "Reach one in four." }, places: { ai: { target: 30 } } }, by: "claude", dryRun: true });
    assert.deepEqual([dry.dryRun, dry.month, dry.before], [true, "2026-11", null]);
    assert.equal(store.goals.get("c1", "2026-11"), null, "a dry run writes nothing");
    await svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 25, note: "Reach one in four." }, places: { ai: { target: 30 } } }, by: "claude" });
    const g = store.goals.get("c1", "2026-11");
    assert.deepEqual([g.updatedBy, g.goals.overall.target], ["claude", 25]);
    const cur = store.get("c1", MONTH, { body: true });
    assert.equal(cur.report.goals.next.month, "2026-11");
    assert.equal(cur.report.goals.lastMonth, null, "no goals were set for October itself");
    assert.match(visible(cur.html), /Our goals for November 2026/);
    assert.match(visible(cur.html), /Reach one in four\./);
    assert.equal(cur.status, "draft");
    assert.equal(cur.builds, draft.builds, "redrawn, not rebuilt: no build was run");
    // October's own goals (set a month ago), against where the client landed, show as last month's goals
    store.goals.save({ client: "c1", month: MONTH, goals: { overall: { target: 5 }, places: { ai: { target: 60 } } }, by: "owner", now: 5 });
    await svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 25, note: "Reach one in four." }, places: { ai: { target: 30 } } } });
    const t = visible(store.get("c1", MONTH, { body: true }).html);
    assert.match(t, /The goals for October 2026/);
    assert.match(t, /Overall share: goal 5%, we reached \d+%: hit\./);
    assert.match(t, /AI answers: goal 60%, we reached \d+%: missed\./);
    ok("goals: set for the month after (dry run first, nothing written), shown on the draft as next month's goals with their note, last month's goals against where the client landed; the draft is redrawn, not rebuilt");
  }

  {
    // preferences apply to the draft and to every rebuild
    const dry = await svc.savePrefs({ clientId: "c1", prefs: { order: ["ai"], hidden: ["links"], requirements: ["Always lead with AI", "No link numbers"] }, by: "claude", dryRun: true });
    assert.deepEqual(dry.drafts, [MONTH]);
    assert.equal(store.custom.prefs("c1"), null, "a dry run writes nothing");
    await rejects(() => svc.savePrefs({ clientId: "c1", prefs: { hidden: ["honest"] } }), 400);
    await rejects(() => svc.savePrefs({ clientId: "c1", prefs: { order: ["wrong"] } }), 400);
    const saved = await svc.savePrefs({ clientId: "c1", prefs: { order: ["ai"], hidden: ["links"], requirements: ["Always lead with AI", "No link numbers"] }, by: "claude" });
    assert.deepEqual(saved.redrawn, [MONTH]);
    let cur = store.get("c1", MONTH, { body: true });
    let t = visible(cur.html);
    assert.deepEqual(cur.report.custom.hidden, ["links"]);
    assert.ok(!/Links to your website/.test(t), "hidden by the client's preference");
    assert.ok(t.indexOf("Showing up in AI search") < t.indexOf("Where you rank on Google"), "AI leads");
    assert.ok(!/Always lead with AI/.test(cur.html), "the requirements are notes for whoever builds it: never printed");
    assert.match(cur.html, /Section 2 &middot; Showing up in AI search/);
    // a rebuild keeps them
    await svc.build({ clientId: "c1", month: MONTH });
    cur = store.get("c1", MONTH, { body: true });
    assert.deepEqual(cur.report.custom.order, ["ai"]);
    assert.ok(!/Links to your website/.test(visible(cur.html)), "a rebuild keeps the preferences");
    assert.ok(cur.report.goals.next, "…and the goals");
    // hiding the share part by preference also leaves it out of the headline: that takes the rebuild's hidden path
    builds.length = 0;
    await svc.savePrefs({ clientId: "c1", prefs: { hidden: ["links", "marketShare"] }, by: "claude" });
    assert.deepEqual(builds.at(-1).hidden, ["marketShare"]);
    cur = store.get("c1", MONTH, { body: true });
    assert.ok(!/Your share of the market/.test(visible(cur.html)) && !cur.report.headline.some((l) => /hold about/.test(l)), "gone from the page and the headline");
    // putting it back for this draft beats the preference
    await svc.setSection({ clientId: "c1", month: MONTH, section: "marketShare", hidden: false });
    assert.match(visible(store.get("c1", MONTH, { body: true }).html), /Your share of the market/);
    // preferences are kept, the replaced version too
    await svc.savePrefs({ clientId: "c1", prefs: { hidden: ["links"] }, by: "owner" });
    assert.ok(JSON.parse(store.db.prepare("SELECT history FROM report_prefs").get().history).length >= 2);
    ok("preferences: apply to the draft at once and to every rebuild, the requirements are never printed, hiding the share part also leaves the headline, putting it back for a draft beats the preference, replaced versions are kept");
  }

  {
    // draft edits: a block, a note, hide, order
    await rejects(() => svc.editDraft({ clientId: "c1", month: "2026-08", patch: { hide: ["pr"] } }), 404);
    await rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { blocks: [{ title: "x", text: "Our backlinks grew", after: "short" }] } }), 400);
    const body = { blocks: [{ title: "About this report", text: "Everything here is in plain words.", after: "short" }], notes: { rankings: "We check these every week." }, hide: ["pr"] };
    const had = JSON.stringify(store.custom.edits("c1", MONTH));
    const dry = await svc.editDraft({ clientId: "c1", month: MONTH, patch: body, by: "claude", dryRun: true });
    assert.deepEqual([dry.dryRun, dry.after.blocks.length], [true, 1]);
    assert.equal(JSON.stringify(store.custom.edits("c1", MONTH)), had, "a dry run writes nothing");
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: body, by: "claude" });
    const cur = store.get("c1", MONTH, { body: true });
    const t = visible(cur.html);
    assert.match(t, /About this report Everything here is in plain words\./);
    assert.match(t, /We check these every week\./);
    assert.ok(cur.html.indexOf("About this report") < cur.html.indexOf("Showing up in AI search"), "the block follows the short version");
    assert.deepEqual(cur.report.custom.blocks.map((b) => b.id), ["cb1"]);
    // switched off, never deleted
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: { blocks: [{ id: "cb1", on: false }], notes: { rankings: null } } });
    const off = store.get("c1", MONTH, { body: true });
    assert.ok(!/About this report|We check these every week/.test(visible(off.html)));
    assert.deepEqual(store.custom.edits("c1", MONTH).edits.blocks[0], { id: "cb1", title: "About this report", text: "Everything here is in plain words.", after: "short", on: false });
    assert.deepEqual(store.custom.edits("c1", MONTH).edits.notes.rankings, { text: "We check these every week.", on: false });
    // the layout read shows hidden sections and why
    const l = await svc.layoutRead({ clientId: "c1", month: MONTH });
    assert.deepEqual(l.sections.filter((s) => !s.shown).map((s) => [s.id, s.hiddenBy]).sort(), [["links", "preferences"], ["pr", "draft"]].filter(([id]) => l.sections.some((s) => s.id === id)).sort());
    assert.equal(l.blocks.length, 1);
    ok("draft edits: a block and a note on the page, a dry run writes nothing, a bad text is refused with the reason, a block or a note is switched off and kept; the layout says what is hidden and why");
  }

  {
    // the HTTP routes
    const calls = [];
    const http = createReportService({ liveTtlMs: 0, store, vault: { read: async () => ({ tables: { project: projects } }) }, buildFor: async () => { throw new Error("no build"); }, sendJson: (res, code, body) => calls.push([code, body]), now: () => clock, log: { warn() {} } });
    const ask = async (method, path, body) => {
      const req = Readable.from([Buffer.from(JSON.stringify(body ?? {}))]);
      req.method = method;
      const u = new URL(`http://x${path}`);
      calls.length = 0;
      assert.equal(await http.handle(req, {}, u), true);
      return calls[0];
    };
    const [c1, b1] = await ask("GET", `/api/reports/layout?client=c1&month=${MONTH}`);
    assert.deepEqual([c1, b1.ok, b1.status], [200, true, "draft"]);
    const [c2, b2] = await ask("POST", `/api/reports/goals?client=c1&month=${MONTH}`, { goals: { overall: { target: 28 } }, by: "claude" });
    assert.deepEqual([c2, b2.ok, b2.month], [200, true, "2026-11"], JSON.stringify(b2));
    assert.equal(store.goals.get("c1", "2026-11").updatedBy, "claude");
    assert.equal((await ask("POST", `/api/reports/goals?client=c1&month=${MONTH}`, { goals: { overall: { target: 200 } } }))[0], 400);
    assert.equal((await ask("POST", `/api/reports/edits?client=c1&month=${MONTH}`, { patch: { notes: { rankings: "Short and plain." } }, by: "stranger" }))[0], 200);
    assert.equal(store.custom.edits("c1", MONTH).updatedBy, "owner", "an unknown writer is recorded as the owner, never as something else");
    assert.equal((await ask("POST", `/api/reports/prefs?client=c1&month=${MONTH}`, { prefs: { charts: { donut: false } }, dryRun: true }))[1].dryRun, true);
    ok("the routes: layout, goals, edits and preferences answer JSON, bad input is 400, the writer is recorded (owner or claude)");
  }

  {
    // the pictures follow the client's preferred set
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: false } }, by: "owner" });
    let h = store.get("c1", MONTH, { body: true }).html;
    assert.ok(!h.includes("share-donut") && h.includes("share-bars"));
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: true, bars: false } }, by: "owner" });
    h = store.get("c1", MONTH, { body: true }).html;
    assert.ok(h.includes("share-donut") && !h.includes("share-bars"));
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: true, bars: true } }, by: "owner" });
    ok("the preferred chart set: the donut, the bars or both");
  }

  {
    // APPROVED: every write is refused, also a dry run; the page never changes
    const frozen = store.approve({ client: "c1", month: MONTH, by: "owner", now: clock });
    assert.equal(frozen.status, "approved");
    const html = frozen.html;
    const snapshot = JSON.stringify(store.get("c1", MONTH, { body: true }).report);
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { hide: ["next"] } }), Locked);
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { hide: ["next"] }, dryRun: true }), Locked);
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { blocks: [{ title: "x", text: "fine words", after: "short" }] } }), Locked);
    await assert.rejects(() => svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 40 } } }), Locked, "the goals for next month are locked with the report that shows them");
    await assert.rejects(() => svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 40 } }, dryRun: true }), Locked);
    await assert.rejects(() => svc.setSection({ clientId: "c1", month: MONTH, section: "marketShare", hidden: true }), Locked);
    await assert.rejects(() => svc.build({ clientId: "c1", month: MONTH }), Locked);
    assert.throws(() => store.custom.saveEdits({ client: "c1", month: MONTH, edits: {} }), Locked, "the store refuses too");
    assert.throws(() => store.goals.save({ client: "c1", month: "2026-11", goals: { overall: { target: 1 } } }), Locked);
    assert.throws(() => store.rerender({ client: "c1", month: MONTH, report: {}, html: "x" }), Locked);
    assert.equal(store.goals.get("c1", "2026-11").goals.overall.target, 28, "the goals are as they were");
    // a preference changed after approval does not touch the approved page
    const p = await svc.savePrefs({ clientId: "c1", prefs: { hidden: ["links", "pr", "authority"] }, by: "owner" });
    assert.deepEqual(p.redrawn, [], "an approved report is not redrawn");
    const after = store.get("c1", MONTH, { body: true });
    assert.equal(after.html, html);
    assert.equal(JSON.stringify(after.report), snapshot);
    assert.equal((await svc.layoutRead({ clientId: "c1", month: MONTH })).locked, true);
    // the goals for the month after that (set while the November report is not approved) can still be set for December
    await svc.setGoals({ clientId: "c1", month: "2026-11", goals: { overall: { target: 33 } } });
    assert.equal(store.goals.get("c1", "2026-12").goals.overall.target, 33);
    ok("approved: every edit, goal, section toggle and rebuild is refused (409), also as a dry run and in the store; the page and the data stay exactly as they were; a preference change never redraws it");
  }
} finally {
  globalThis.fetch = realFetch;
}
console.log("report custom server: all checks passed");
