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
import { formOf, patchFromForm } from "../src/lib/report/selectionForm.ts";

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
  const projects = [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }];
  const now = snapshotOf(FIX, { month: "2026-10", kind: "final" });
  const before = { ...JSON.parse(JSON.stringify(now)), month: "2026-09" };
  const part = buildMarketShare(now, before);
  const builds = [];
  const GRID = (id, keyword, day, size = 5, source = "schedule") => ({ id, keyword, day, size, spacingMiles: 1, source, status: "done", shareTop3: 30, points: size * size });
  const AVAIL = {
    rankings: [{ keyword: "ceramic coating naples", location: null, days: [{ day: "2026-10-28", google: 6, phone: null, map: 2 }, { day: "2026-10-02", google: 14, phone: null, map: 5 }, { day: "2026-08-03", google: 31, phone: null, map: null }] }],
    grid: [GRID("g1", "ceramic coating naples", "2026-08-03"), GRID("g2", "ceramic coating naples", "2026-10-28"), GRID("g3", "ceramic coating naples", "2026-09-10", 7)],
  };
  const svc = createReportService({
    available: async () => AVAIL,
    liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: projects } }) },
    overviewAt: null,
    buildFor: async (p, month, o) => {
      builds.push({ id: p.id, month, hidden: o.hidden, selection: o.selection, kpis: o.kpis });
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
    store.goals.save({ client: "c1", month: MONTH, goals: { measurementBasis:{calculationVersion:draft.report.setup.version,cohort:draft.report.setup.cohort}, overall: { target: 5 }, places: { ai: { target: 60 } } }, by: "owner", now: 5 });
    await svc.setGoals({ clientId: "c1", month: MONTH, goals: { overall: { target: 25, note: "Reach one in four." }, places: { ai: { target: 30 } } } });
    const t = visible(store.get("c1", MONTH, { body: true }).html);
    assert.match(t, /The goals for October 2026/);
    assert.match(t, /Where\s+Goal\s+We reached\s+Result\s+Search visibility\s+5 out of 100\s+\d+ out of 100\s+Hit\b/, "the goals table: goal 5, reached more, hit");
    assert.match(t, /AI answers\s+60%\s+\d+%\s+Missed\b/, "the goals table: goal 60%, reached less, missed");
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
    assert.ok(t.indexOf("Do AI tools name your shop?") < t.indexOf("Where you show up on Google"), "AI leads");
    assert.ok(!/Always lead with AI/.test(cur.html), "the requirements are notes for whoever builds it: never printed");
    assert.match(cur.html, /Part 2 · The details/);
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
    assert.ok(!/Results by service and city/.test(visible(cur.html)) && !cur.report.headline.some((l) => /hold about/.test(l)), "gone from the page and the headline");
    // putting it back for this draft beats the preference
    await svc.setSection({ clientId: "c1", month: MONTH, section: "marketShare", hidden: false });
    assert.match(visible(store.get("c1", MONTH, { body: true }).html), /Results by service and city/);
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
    assert.ok(cur.html.indexOf("About this report") < cur.html.indexOf("Do AI tools name your shop?"), "the block follows the short version");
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
    // The client's chart-set preference is still accepted and stored, but the page no longer draws a donut or bars: the share part is a table on purpose (layout V2, "Results by service and city").
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: false } }, by: "owner" });
    let h = store.get("c1", MONTH, { body: true }).html;
    assert.deepEqual(store.custom.prefs("c1").prefs.charts, { donut: false, bars: true });
    assert.ok(!h.includes("share-donut") && !h.includes("share-bars") && /Results by service and city/.test(visible(h)));
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: true, bars: false } }, by: "owner" });
    h = store.get("c1", MONTH, { body: true }).html;
    assert.deepEqual(store.custom.prefs("c1").prefs.charts, { donut: true, bars: false });
    assert.ok(!h.includes("share-donut") && !h.includes("share-bars"));
    await svc.savePrefs({ clientId: "c1", prefs: { charts: { donut: true, bars: true } }, by: "owner" });
    ok("the chart-set preference is stored; the share part stays a table (no donut, no bars) on purpose");
  }

  {
    // the selection model: per-item dates and scans, checked against what exists; what is read rebuilds the draft; the rest is redrawn
    const l0 = await svc.layoutRead({ clientId: "c1", month: MONTH });
    const sel = (id) => l0.selections.find((x) => x.section === id);
    assert.deepEqual(sel("rankings").supports, ["include", "exclude", "pin", "limit", "devices", "compare", "items", "text"]);
    assert.deepEqual(sel("rankings").available.keywords[0].days.map((d) => d.day), ["2026-10-28", "2026-10-02", "2026-08-03"], "the days a check exists, with where the client stood");
    assert.deepEqual(sel("mapGrid").available.scans.map((x) => [x.id, x.size]), [["g1", 5], ["g2", 5], ["g3", 7]], "the scans with their dates and sizes");
    assert.ok(sel("honest").supports.length === 0 && sel("honest").effective === null);
    const mkItem = (kw, items) => ({ selection: { [kw]: { items } } });
    await rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: mkItem("rankings", { "ceramic coating naples": { before: "2026-09-09", after: "2026-10-28" } }) }), 400);
    await rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: mkItem("mapGrid", { "ceramic coating naples": { before: "g3", after: "g2" } }) }), 400);
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: mkItem("mapGrid", { "ceramic coating naples": { before: "g3", after: "g2" } }) }), /not the same grid: one is 7 × 7 spots/, "different grid sizes are refused, with the reason");
    await rejects(() => svc.savePrefs({ clientId: "c1", prefs: { selection: { rankings: { items: { a: { before: "2026-08-03" } } } } } }), 400);
    const before = builds.length;
    const dry = await svc.editDraft({ clientId: "c1", month: MONTH, patch: { selection: { rankings: { items: { "ceramic coating naples": { before: "2026-08-03", after: "2026-10-28" } } } } }, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(builds.length, before, "a dry run builds nothing");
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: { selection: { rankings: { items: { "ceramic coating naples": { before: "2026-08-03", after: "2026-10-28" } }, limit: 5 }, mapGrid: { items: { "ceramic coating naples": { before: "g1", after: "g2" } }, size: "large" } } } });
    assert.equal(builds.length, before + 1, "what is read changed: the draft was rebuilt");
    assert.deepEqual(builds.at(-1).selection.rankings.items, { "ceramic coating naples": { before: "2026-08-03", after: "2026-10-28" } }, "the builder is handed the effective choices");
    assert.equal(builds.at(-1).selection.mapGrid.size, "large");
    const cur = store.get("c1", MONTH, { body: true });
    assert.deepEqual(cur.report.builtWith.mapGrid.items["ceramic coating naples"], { before: "g1", after: "g2" });
    // a text override only redraws: no rebuild, the intro is Claude's own, and it goes back when cleared
    const n = builds.length;
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: { selection: { marketShare: { text: { intro: "This is how much of the local market your shop holds." } } } } });
    assert.equal(builds.length, n, "a text override is a redraw");
    assert.match(visible(store.get("c1", MONTH, { body: true }).html), /This is how much of the local market your shop holds\./);
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: { selection: { marketShare: { text: { intro: null } } } } });
    assert.ok(!/This is how much of the local market/.test(store.get("c1", MONTH, { body: true }).html), "back to the built intro");
    // a chart block is read at build time and drawn after its section
    await svc.editDraft({ clientId: "c1", month: MONTH, patch: { kpis: [{ metric: "share.overall", after: "marketShare", title: "Our share of the market" }] } });
    assert.deepEqual(builds.at(-1).kpis.map((k) => k.metric), ["share.overall"]);
    // the layout reads back what was chosen
    const l1 = await svc.layoutRead({ clientId: "c1", month: MONTH });
    assert.equal(l1.selections.find((x) => x.section === "rankings").draft.limit, 5);
    assert.equal(l1.kpis[0].metric, "share.overall");
    ok("selection on the server: dates and scans are checked against what exists (a day with no check, a scan of another grid size, a client default with dates: all refused with the reason), what is read rebuilds the draft and a text override only redraws, the builder gets the effective choices, the layout lists every section's choices and what is available");
  }

  {
    // templates: saved, applied to a client's defaults or to one draft; archived, never deleted
    assert.throws(() => svc.saveTemplate({ template: { name: "Bad", blocks: [{ title: "x", text: "Our CTR rose", after: "short" }] }, dryRun: true }), (e) => e.status === 400 && /CTR/.test(e.message));
    assert.throws(() => svc.saveTemplate({ template: { name: "" } }), /needs a name/);
    const spec = { name: "AI first", about: "Leads with the AI sections.", order: ["ai", "aiKeywords"], hidden: ["links"], charts: { bars: false }, selection: { rankings: { limit: 6 } }, blocks: [{ title: "About this report", text: "We lead with how you show up in AI answers.", after: "short" }], kpis: [{ metric: "share.overall", after: "marketShare" }] };
    const existingTemplates=store.templates.list().length;
    const dry = svc.saveTemplate({ template: spec, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(store.templates.list().length, existingTemplates, "a dry run saves nothing; the shared policy template is retained");
    const t = svc.saveTemplate({ template: spec, by: "claude" }).template;
    assert.deepEqual([t.name, t.spec.prefs.order, t.spec.blocks.length, t.spec.kpis.length, t.updatedBy], ["AI first", ["ai", "aiKeywords"], 1, 1, "claude"]);
    assert.throws(() => svc.saveTemplate({ template: { ...spec, name: "ai FIRST" } }), (e) => e.status === 409, "names are unique");
    // apply to the draft: its order, hidden, choices and blocks
    const dd = await svc.applyTemplate({ id: t.id, clientId: "c1", month: MONTH, mode: "draft", dryRun: true });
    assert.equal(dd.dryRun, true);
    await svc.applyTemplate({ id: t.id, clientId: "c1", month: MONTH, mode: "draft", by: "claude" });
    let e = store.custom.edits("c1", MONTH).edits;
    assert.deepEqual([e.order, e.hide.includes("links"), e.blocks.map((b) => b.title), e.kpis.map((k) => k.metric)], [["ai", "aiKeywords"], true, ["About this report"], ["share.overall"]]);
    const again = await svc.applyTemplate({ id: t.id, clientId: "c1", month: MONTH, mode: "draft" });
    e = store.custom.edits("c1", MONTH).edits;
    assert.deepEqual([e.blocks.length, e.kpis.length], [1, 1], "applying twice adds no second copy of a block");
    void again;
    // apply to the client's defaults
    const c = await svc.applyTemplate({ id: t.id, clientId: "c1", mode: "client", by: "claude" });
    assert.deepEqual(c.after.order, ["ai", "aiKeywords"]);
    assert.equal(c.after.selection.rankings.limit, 6);
    assert.equal(store.custom.prefs("c1").updatedBy, "claude");
    // archived, never deleted
    const arch = svc.saveTemplate({ id: t.id, template: spec, archived: true }).template;
    assert.equal(arch.archived, true);
    assert.equal(store.templates.list().length,existingTemplates);
    assert.equal(store.templates.list({ archived: true }).length,existingTemplates+1);
    await rejects(() => svc.applyTemplate({ id: t.id, clientId: "c1", mode: "client" }), 409);
    assert.throws(() => store.db.exec("DELETE FROM report_template"), /archived, never deleted/);
    assert.equal(store.templates.get(t.id).versions, 2, "the version replaced is kept");
    store.templates.save({ id: t.id, name: "AI first", spec: t.spec, archived: false });
    ok("templates: saved (dry run first, names unique, client text checked), applied to a draft (order, hidden, choices, blocks; twice adds nothing) or to a client's defaults, archived and never deleted, the version replaced is kept");
  }

  {
    // the app editor's save path: its form becomes a patch, posted to the same route, read back by the layout
    const calls = [];
    const http = createReportService({ liveTtlMs: 0, available: async () => AVAIL, store, vault: { read: async () => ({ tables: { project: projects } }) }, buildFor: async (p, month, o) => buildReport({ ...monthlyInput({ marketShare: part, hidden: o.hidden ?? [] }), client: { id: p.id, name: p.name, domain: "alpha.invalid" }, month }), sendJson: (res, code, body) => calls.push([code, body]), now: () => clock, log: { warn() {} } });
    const post = async (path, body) => {
      const req = Readable.from([Buffer.from(JSON.stringify(body))]);
      req.method = "POST";
      calls.length = 0;
      await http.handle(req, {}, new URL(`http://x${path}`));
      return calls[0];
    };
    const KW = "ceramic coating naples";
    const cur = () => store.custom.edits("c1", MONTH).edits.selection.rankings ?? null;
    const form = { ...formOf(cur()), items: { [KW]: { before: "2026-10-02", after: "2026-10-28" } }, limit: "3" };
    const patch = patchFromForm(cur(), form);
    const [c1, b1] = await post(`/api/reports/edits?client=c1&month=${MONTH}`, { patch: { selection: { rankings: patch } } });
    assert.deepEqual([c1, b1.ok], [200, true]);
    assert.deepEqual(cur().items[KW], { before: "2026-10-02", after: "2026-10-28" });
    assert.equal(cur().limit, 3);
    assert.deepEqual(b1.layout.selections.find((x) => x.section === "rankings").draft.items[KW], { before: "2026-10-02", after: "2026-10-28" }, "the layout the editor reloads shows what was saved");
    assert.equal(patchFromForm(cur(), formOf(cur())), null, "the form re-read from the server sends nothing");
    // a day with no check is refused, with the reason the editor shows
    const [c2, b2] = await post(`/api/reports/edits?client=c1&month=${MONTH}`, { patch: { selection: { rankings: patchFromForm(cur(), { ...formOf(cur()), items: { [KW]: { before: "2026-09-09", after: "2026-10-28" } } }) } } });
    assert.equal(c2, 400);
    assert.match(b2.message, /has no check on 2026-09-09\. Days with a check: 2026-10-28, 2026-10-02, 2026-08-03/);
    // a grid before and after of different sizes is refused the same way
    const [c3, b3] = await post(`/api/reports/edits?client=c1&month=${MONTH}`, { patch: { selection: { mapGrid: patchFromForm(null, { ...formOf(null), items: { [KW]: { before: "g3", after: "g2" } } }) } } });
    assert.deepEqual([c3, /not the same grid/.test(b3.message)], [400, true]);
    // emptying the row clears it
    await post(`/api/reports/edits?client=c1&month=${MONTH}`, { patch: { selection: { rankings: patchFromForm(cur(), { ...formOf(cur()), items: { [KW]: { before: "", after: "" } } }) } } });
    assert.equal(cur().items, undefined);
    // templates through the routes
    const [c4, b4] = await post("/api/reports/templates", { template: { name: "From the editor", order: ["goals"], selection: { rankings: { limit: 4 } } } });
    assert.deepEqual([c4, b4.template.name], [200, "From the editor"]);
    const [c5, b5] = await post(`/api/reports/templates/apply?client=c1&month=${MONTH}`, { id: b4.template.id, mode: "draft" });
    assert.deepEqual([c5, b5.layout.selections.find((x) => x.section === "rankings").draft.limit], [200, 4]);
    ok("the app editor's save path: its form is posted to the same routes as the tools, read back by the layout, a day with no check and a grid of another size are refused with the reason it shows, emptied rows clear, templates save and apply through the routes");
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
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { selection: { rankings: { limit: 3 } } } }), Locked, "a choice");
    await assert.rejects(() => svc.editDraft({ clientId: "c1", month: MONTH, patch: { kpis: [{ metric: "gsc.clicks", after: "short" }] } }), Locked, "a chart block");
    const tpl = store.templates.list()[0];
    await assert.rejects(() => svc.applyTemplate({ id: tpl.id, clientId: "c1", month: MONTH, mode: "draft" }), Locked, "a template on the approved draft");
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
