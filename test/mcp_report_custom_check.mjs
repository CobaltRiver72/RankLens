// Making a monthly report fit a client through the MCP (mcp/tools/reportCustom.mjs): report_layout, set_report_preferences, edit_report_draft and set_report_goals,
// against a real server on a throwaway state directory with a seeded Share of market (no key, no network, nothing spent). Claude can reorder and hide sections, add a
// custom block and a note, set goals and preferences on a draft; every write takes a dry run first; a text that breaks the plain-words rules is refused with the reason;
// EVERY write on an approved report is refused; nothing is approved or sent by a tool; the standing instructions say how.
// Run: node test/mcp_report_custom_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { openReportStore } from "../server/reportStore.mjs";
import { snapshotOf } from "../src/lib/market/share.ts";
import { SERVER_INSTRUCTIONS } from "../mcp/instructions.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PW = "custom check";
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8"));
const lastMonth = (() => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();
const monthBefore = (m) => (m.slice(5) === "01" ? `${Number(m.slice(0, 4)) - 1}-12` : `${m.slice(0, 4)}-${String(Number(m.slice(5)) - 1).padStart(2, "0")}`);
const monthAfter = (m) => (m.slice(5) === "12" ? `${Number(m.slice(0, 4)) + 1}-01` : `${m.slice(0, 4)}-${String(Number(m.slice(5)) + 1).padStart(2, "0")}`);
const P = { cities:["Naples, FL"], id: "p-cus", name: "Custom Detailer", domain: "custom-detailer.invalid", client: "custom-detailer.invalid", createdAt: 1, updatedAt: 1, reportingClassification: { status: "seo", source: "test" } };

const srv = await startThrowawayServer({
  password: PW,
  // Many edits in one minute (the server allows 30 report writes a minute by default).
  env: { RANKLENS_REPORTS_POST_LIMIT: "500" },
  async beforeStart(stateDir) {
    // The Share of market is stored as final for the report month and the month before: the report reads it, nothing is rebuilt.
    const r = await openReportStore(path.join(stateDir, "reports", "reports.sqlite"));
    assert.ok(r.ok, r.reason);
    const now = snapshotOf({ ...FIX, client: { id: P.id, name: P.name } }, { month: lastMonth, kind: "final" });
    const before = { ...JSON.parse(JSON.stringify(now)), month: monthBefore(lastMonth) };
    r.store.marketShare.save({ client: P.id, month: lastMonth, kind: "final", snapshot: now, now: 1 });
    r.store.marketShare.save({ client: P.id, month: monthBefore(lastMonth), kind: "final", snapshot: before, now: 1 });
    r.store.close();
    const m = await openMarketStore(path.join(stateDir,"market","market.sqlite"));
    for(const kind of ["organic","maps"]) m.store.addCheck({id:`fixture-${kind}`,projectId:P.id,keyword:"ppf naples",locationName:"Naples,Florida,United States",device:"mobile",kind,depth:20,checkedAt:Date.parse(`${lastMonth}-28T12:00:00Z`),items:kind==="organic"?[{type:"organic",domain:P.domain,rankGroup:2},{type:"organic",domain:"rival.invalid",rankGroup:1}]:[{type:"maps",title:P.name,domain:P.domain,cid:"you",rankGroup:2},{type:"maps",title:"Rival",domain:"rival.invalid",cid:"rival",rankGroup:1}]},"test");
    m.store.close();

  },
});

try {
  const empty = { workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkAction: [], trackedKeyword: [], servicePage: [], sitePage: [], reportAgency: [] };
  assert.equal((await srv.putVault({ ...empty, project: [P], trackedKeyword:[{id:"kw",projectId:P.id,query:"ppf naples",location:"Naples, FL",tier:"money",status:"active"}], servicePage:[{id:"svc",projectId:P.id,name:"PPF",core:true,keywords:["ppf naples"]}] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "report-custom-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 900)}`);
    return JSON.parse(text);
  };
  const base = { project: P.id, month: lastMonth };

  // the tools exist, and the instructions name them
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["report_layout", "set_report_preferences", "edit_report_draft", "set_report_goals"]) {
    assert.ok(names.includes(n), n);
    assert.match(SERVER_INSTRUCTIONS, new RegExp(n), `the instructions name ${n}`);
  }
  assert.ok(!names.some((n) => /approve_report|send_report|share_report|delete_report/.test(n)), "no tool approves, shares, sends or deletes a report");
  ok("the four tools are registered and named in the standing instructions; there is no tool to approve, share, send or delete a report");

  // before a draft is built
  const none = await call("report_layout", base);
  assert.deepEqual([none.status, none.sections, none.locked], ["none", [], false]);
  await call("edit_report_draft", { ...base, hide: ["next"] }, true);
  await call("build_client_report", base);

  // Shared report words and dedicated draft fields through the real MCP
  // registry, schema validation, authentication and HTTP routes.
  for (const n of ["report_defaults", "set_report_defaults", "set_report_glossary"]) assert.ok(names.includes(n));
  const shared = await call("report_defaults");
  assert.match(shared.note.text,/A Note Before You Read This Report/);
  await call("set_report_defaults",{note:{text:"Shared note for every shop."},dryRun:true});
  assert.equal((await call("report_defaults")).note.text,shared.note.text);
  await call("set_report_defaults",{note:{text:"Shared note for every shop."}});
  assert.equal((await call("report_layout",base)).note.source,"agency");
  await call("set_report_preferences",{project:P.id,note:{text:"This client's note."}});
  await call("edit_report_draft",{...base,note:{text:"This draft's note."},glossary:{Clicks:"People tapped your shop link."}});
  const wordsDraft=await call("report_layout",base);
  assert.equal(wordsDraft.note.source,"draft");
  assert.equal(wordsDraft.glossary.overrides.clicks,"People tapped your shop link.");
  await call("edit_report_draft",{...base,note:null,glossary:{Clicks:null}});
  assert.equal((await call("report_layout",base)).note.source,"client");
  await call("set_report_preferences",{project:P.id,note:{off:true}});
  assert.equal((await call("report_layout",base)).note.off,true);
  await call("set_report_preferences",{project:P.id,note:null});
  await call("set_report_defaults",{note:null});
  assert.equal((await call("report_defaults")).note.text,shared.note.text);
  await call("set_report_glossary",{entries:[{term:"Clicks",definition:"Taps on your shop link.",forms:["click","clicked"]}]});
  assert.equal((await call("report_defaults")).glossary.find(t=>t.term==="Clicks").definition,"Taps on your shop link.");
  await call("set_report_glossary",{entries:[{term:"Clicks",off:true}]});
  assert.equal((await call("report_defaults")).glossary.find(t=>t.term==="Clicks").off,true);
  await call("set_report_glossary",{entries:[{term:"Clicks",revert:true}]});
  assert.equal((await call("report_defaults")).glossary.find(t=>t.term==="Clicks").definition,shared.glossary.find(t=>t.term==="Clicks").definition);
  await call("set_report_defaults",{note:{text:"SERP results."}},true);
  await call("set_report_glossary",{entries:[{term:"Clicks",definition:"We guarantee results."}]},true);
  ok("shared note/glossary and client/draft edits, off, all reverts and plain-words rejection work through MCP");

  // the layout of the draft
  const lay = await call("report_layout", base);
  assert.equal(lay.status, "draft");
  const ids = lay.sections.map((s) => s.id);
  // Fix 15: a section with no data this month is left out (this draft has no drop to report, so no "honest" section), and the layout lists no section the page does not print.
  assert.ok(ids.includes("marketShare"), ids.join(","));
  assert.ok(!ids.includes("honest"), "no confirmed drop: the honest part is not printed");
  assert.ok(lay.outline.length >= 2 && lay.outline.every((o) => o.heading));
  assert.ok(lay.goals.suggested.overall.target > 0 && lay.goals.suggested.places, "a suggestion, from where the client stands");
  assert.equal(lay.goals.shown, null, "a suggestion is not a goal");
  assert.equal(lay.goals.canChange, true);
  assert.equal(lay.html, undefined);
  assert.match((await call("report_layout", { ...base, includeHtml: true })).html, /Results by service and city/);
  assert.match(lay.how, /Approving stays the owner's click/);
  assert.ok(lay.editable.length > 20, "all copy ids are discoverable through MCP");
  // Fix 15: this draft has no drop, so the honest part is not printed; the edit/hide/revert round trip runs on a section that is.
  const item = lay.editable.find(i => i.id.startsWith("marketShare/") && i.kind === "text" && i.auto.length > 8);
  assert.ok(item, JSON.stringify(lay.editable.filter(i=>i.id.startsWith("marketShare")).map(i=>[i.id,i.kind,i.auto])));
  const content = {[item.id]:{text:"These results help us see what changed."}};
  const preview = await call("edit_report_draft", {...base,content,dryRun:true});
  assert.equal(preview.wrote,false);
  await call("edit_report_draft", {...base,content});
  assert.match((await call("report_layout", {...base,includeHtml:true})).html,/These results help us see what changed/);
  await call("edit_report_draft", {...base,content:{[item.id]:{hidden:true}}});
  assert.doesNotMatch((await call("report_layout", {...base,includeHtml:true})).html,/These results help us see what changed/);
  await call("edit_report_draft", {...base,content:{[item.id]:null}});
  assert.match((await call("report_layout", {...base,includeHtml:true})).html, new RegExp(item.auto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await call("edit_report_draft", {...base,content:{[item.id]:{text:"We promise more customers."}}},true);
  await call("edit_report_draft", {...base,numberStrip:[],resyncNumbers:true});
  await call("edit_report_draft", {...base,numberStrip:null});
  ok("MCP copy catalog, dry-run, edit/hide/revert, promise guard, strip selection and numeric sync");

  ok("report_layout: the sections with ids, headings and the honest part pinned, a text outline, a suggestion for next month's goals that sets nothing, the page on request");

  // goals: dry run, then write
  const goals = { overall: { target: 25, note: "Reach one in four of the places that count." }, places: { ai: { target: 20 } } };
  const gdry = await call("set_report_goals", { ...base, ...goals, dryRun: true });
  assert.equal(gdry.dryRun, true);
  assert.equal(gdry.wrote, false);
  assert.equal(gdry.goalsFor, monthAfter(lastMonth));
  assert.match(gdry.summary, /^Would set the goals/);
  assert.equal((await call("report_layout", base)).goals.forNextMonth, null, "a dry run wrote nothing");
  // a goal over 100 never reaches the server (the tool's own schema refuses it); no goals at all is the server's refusal
  const over = await client.callTool({ name: "set_report_goals", arguments: { ...base, overall: { target: 150 } } });
  assert.ok(over.isError && /Input validation error/.test(over.content[0].text));
  assert.match((await call("set_report_goals", { ...base, places: {} }, true)).error, /at least one goal/);
  const gw = await call("set_report_goals", { ...base, ...goals });
  assert.equal(gw.wrote, true);
  assert.equal(gw.shown.next.rows.length, 2);
  const lay2 = await call("report_layout", base);
  assert.equal(lay2.goals.forNextMonth.goals.overall.target, 25);
  assert.equal(lay2.goals.forNextMonth.updatedBy, "claude");
  const html = (await call("client_report", base)).html;
  assert.match(html, /Our goal for next month/);
  assert.match(html, /Reach one in four of the places that count\./);
  assert.equal((await call("set_report_goals", { ...base, ...goals })).wrote, false, "the same goals again: nothing to change");
  ok("goals: dry run first, a bad number or an unknown place refused, written for the month after, shown on the draft, the same goals twice change nothing");

  // preferences (every month)
  const PREFS = { order: ["goals"], hidden: ["marketShare"], requirements: ["Always lead with the goals", "No link numbers"], charts: { bars: false } };
  const savedBeforeDryRun = (await call("report_layout", base)).preferences.saved;
  const pdry = await call("set_report_preferences", { project: P.id, ...PREFS, dryRun: true });
  assert.equal(pdry.wrote, false);
  assert.match(pdry.summary, /^Would change/);
  assert.equal((await call("report_layout", base)).preferences.saved, savedBeforeDryRun);
  await call("set_report_preferences", { project: P.id, hidden: ["honest"] }, true);
  await call("set_report_preferences", { project: P.id }, true);
  const pw = await call("set_report_preferences", { project: P.id, ...PREFS });
  assert.equal(pw.wrote, true);
  assert.deepEqual(pw.preferences.requirements, PREFS.requirements);
  const lay3 = await call("report_layout", { ...base, includeHtml: true });
  const share = lay3.sections.find((s) => s.id === "marketShare");
  assert.deepEqual([share.shown, share.hiddenBy], [false, "preferences"]);
  assert.ok(!/<h2>Results by service and city<\/h2>/.test(lay3.html), "hidden by the client's preference");
  assert.ok(!lay3.headline.some((l) => /hold about/.test(l)), "...and out of the headline too (the draft was rebuilt)");
  assert.ok(!/Always lead with the goals/.test(lay3.html), "requirements are notes: never printed");
  assert.equal(lay3.outline[0].id, "note", "the fixed note stays first");
  assert.equal(lay3.outline[1].id, "next", "the preferred order leads after the fixed note");
  assert.equal((await call("set_report_preferences", { project: P.id, hidden: ["marketShare"] })).wrote, false, "the same again: nothing to change");
  ok("preferences: dry run first, the honest part and an empty call refused, saved for the client, applied to the draft (order, a hidden section out of the page and the headline), requirements never printed");

  // draft edits: a block, a note, show
  const bad = await call("edit_report_draft", { ...base, blocks: [{ title: "More backlinks", text: "We built many backlinks.", after: "short" }] }, true);
  assert.match(bad.error, /backlink/i);
  const bad2 = await call("edit_report_draft", { ...base, notes: { goals: "Our CTR is up \u2014 a lot." } }, true);
  assert.match(bad2.error, /CTR|long dash/);
  await call("edit_report_draft", { ...base, hide: ["honest"] }, true);
  await call("edit_report_draft", { ...base, hide: ["bogus"] }, true);
  const edit = { blocks: [{ title: "How to read this report", text: "The big number is how much of the market you hold. We lead with the goals, as you asked.", after: "short" }], notes: { goals: "These goals are for the month after this report." }, show: ["marketShare"] };
  const edry = await call("edit_report_draft", { ...base, ...edit, dryRun: true });
  assert.deepEqual([edry.dryRun, edry.wrote], [true, false]);
  assert.equal((await call("report_layout", base)).blocks.length, 0);
  const ew = await call("edit_report_draft", { ...base, ...edit });
  assert.equal(ew.wrote, true);
  assert.ok((await call("report_layout", base)).outline.some((o) => o.kind === "block" && o.heading === "How to read this report"));
  const page = (await call("client_report", base)).html;
  assert.match(page, /How to read this report/);
  assert.match(page, /These goals are for the month after this report\./);
  assert.match(page, /<h2>Results by service and city<\/h2>/, "show on this draft beats the client's preference");
  // 2026-11-12 layout: "Results by service and city" is a table, so the donut / bars pictures preference no longer changes this page.
  assert.ok(page.indexOf("How to read this report") < page.indexOf("Our goal for next month") && page.indexOf("Our goal for next month") < page.indexOf("<h2>Results by service and city</h2>"), "the block, then the goals the client asked to lead with, then the rest");
  // switched off, never deleted
  const off = await call("edit_report_draft", { ...base, blocks: [{ id: "cb1", on: false }], notes: { goals: null } });
  assert.equal(off.wrote, true);
  assert.ok(!/How to read this report/.test((await call("client_report", base)).html));
  const lay4 = await call("report_layout", base);
  assert.deepEqual([lay4.blocks[0].on, lay4.blocks[0].title], [false, "How to read this report"], "the block is kept, switched off");
  assert.equal((await call("edit_report_draft", { ...base, blocks: [{ id: "cb1", on: false }] })).wrote, false);
  const cr = await call("client_report", base);
  assert.ok(cr.report.goals && cr.report.custom, "client_report carries the goals and the customisation (fields added)");
  ok("draft edits: a block and a note on the page, a hidden section shown again for this draft, plain-words refusals with the reason, dry run first, a block switched off and kept, the honest part and an unknown id refused");

  // the selection model through the tools: your own intro text, a chart block from stored data, templates
  const lay5 = await call("report_layout", base);
  const rk = lay5.selections.find((x) => x.section === "rankings");
  assert.deepEqual(rk.supports, ["include", "exclude", "pin", "limit", "devices", "compare", "items", "text"]);
  assert.ok(lay5.selections.find((x) => x.section === "mapGrid").available.scans && rk.available.keywords, "what is available to pick from is listed");
  const intro = { selection: { marketShare: { text: { intro: "This is how much of your local market the shop holds." } } } };
  const idry = await call("edit_report_draft", { ...base, ...intro, dryRun: true });
  assert.equal(idry.wrote, false);
  await call("edit_report_draft", { ...base, selection: { marketShare: { text: { intro: "Our CTR is up" } } } }, true);
  await call("edit_report_draft", { ...base, selection: { marketShare: { limit: 3 } } }, true);
  await call("edit_report_draft", { ...base, selection: { rankings: { items: { "no such search": { before: "2026-08-03" } } } } }, true);
  await call("edit_report_draft", { ...base, ...intro });
  assert.match((await call("client_report", base)).html, /This is how much of your local market the shop holds\./);
  await call("edit_report_draft", { ...base, selection: { marketShare: { text: { intro: null } } } });
  assert.ok(!/This is how much of your local market the shop holds/.test((await call("client_report", base)).html), "back to the built intro");
  const kp = await call("edit_report_draft", { ...base, kpis: [{ metric: "share.overall", after: "marketShare", title: "Our share of the market" }] });
  assert.equal(kp.wrote, true);
  const kpage = (await call("client_report", base)).html;
  assert.match(kpage, /Your overall search visibility: \d+% in /, "a chart block built from the stored Share of market snapshots");
  assert.match(kpage, /<title id="kpi-k1-t">Our share of the market<\/title>/);
  assert.equal((await call("report_layout", base)).kpis[0].metric, "share.overall");
  await call("edit_report_draft", { ...base, kpis: [{ metric: "spend.total", after: "short" }] }, true);
  await call("edit_report_draft", { ...base, kpis: [{ id: "k1", on: false }] });
  assert.ok(!/kpi-k1-t/.test((await call("client_report", base)).html), "switched off, kept");
  // templates
  assert.equal((await call("report_templates", {})).count, 1, "only the built-in Monthly standard v3");
  const tspec = { name: "Short 2-page", about: "Keeps it short.", order: ["goals"], hidden: ["didItWork"], charts: { bars: false }, selection: { rankings: { limit: 5 } }, blocks: [{ title: "Short version", text: "This is the short version of the report.", after: "short" }] };
  const tdry = await call("save_report_template", { ...tspec, dryRun: true });
  assert.deepEqual([tdry.dryRun, tdry.wrote], [true, false]);
  assert.equal((await call("report_templates", {})).count, 1, "only the built-in Monthly standard v3");
  await call("save_report_template", { ...tspec, blocks: [{ title: "x", text: "Our backlinks grew", after: "short" }] }, true);
  const tw = await call("save_report_template", tspec);
  assert.equal(tw.wrote, true);
  await call("save_report_template", { ...tspec }, true);
  const tl = await call("report_templates", {});
  const mine = tl.templates.find((t) => t.name === "Short 2-page");
  assert.deepEqual([tl.count, mine?.name, mine?.updatedBy], [2, "Short 2-page", "claude"]);
  const adry = await call("apply_report_template", { project: P.id, template: "short 2-page", mode: "draft", ...{ month: lastMonth }, dryRun: true });
  assert.deepEqual([adry.dryRun, adry.wrote], [true, false]);
  await call("apply_report_template", { project: P.id, template: "no such", mode: "draft" }, true);
  const aw = await call("apply_report_template", { project: P.id, template: mine.id, mode: "draft", month: lastMonth });
  assert.equal(aw.wrote, true);
  assert.match((await call("client_report", base)).html, /This is the short version of the report\./);
  assert.equal((await call("apply_report_template", { project: P.id, template: mine.id, mode: "draft", month: lastMonth })).wrote, false, "applied again: nothing to change");
  const cw = await call("apply_report_template", { project: P.id, template: "Short 2-page", mode: "client" });
  assert.equal(cw.wrote, true);
  assert.equal((await call("report_layout", base)).preferences.selection.rankings.limit, 5);
  assert.equal((await call("save_report_template", { id: mine.id, ...tspec, archived: true })).wrote, true);
  assert.equal((await call("report_templates", {})).count, 1, "archived, not deleted (the built-in one stays)");
  assert.equal((await call("report_templates", { archived: true })).count, 2, "with archived ones: the built-in and this one");
  assert.equal((await call("save_report_template", { id: mine.id, ...tspec, archived: false })).wrote, true, "and it comes back");
  ok("selection and templates through the tools: your own intro text (put back with null), what does not exist or a section cannot hold refused, a chart block from the stored Share of market, templates saved (dry run first, client text checked), applied to a draft and to a client's defaults, archived and never deleted");

  // approving is the owner's: after it, EVERY write is refused, a dry run too
  const ap = await srv.app("POST", `/api/reports/approve?client=${P.id}&month=${lastMonth}`, { confirm: true });
  assert.equal(ap.status, 200);
  const locked = /approved and locked/;
  for (const [name, args] of [
    ["edit_report_draft", { ...base, hide: ["next"] }],
    ["edit_report_draft", { ...base, hide: ["next"], dryRun: true }],
    ["edit_report_draft", { ...base, blocks: [{ title: "Late block", text: "Added after approval.", after: "short" }] }],
    ["edit_report_draft", { ...base, notes: { goals: "A late note." } }],
    ["set_report_goals", { ...base, overall: { target: 40 } }],
    ["set_report_goals", { ...base, overall: { target: 40 }, dryRun: true }],
    ["set_report_headline", { ...base, lines: ["A late headline."] }],
    ["edit_report_draft", { ...base, selection: { marketShare: { text: { intro: "A late intro." } } } }],
    ["edit_report_draft", { ...base, kpis: [{ metric: "gsc.clicks", after: "short" }] }],
    ["apply_report_template", { project: P.id, template: "Short 2-page", mode: "draft", month: lastMonth }],
  ]) {
    const r = await call(name, args, true);
    assert.match(r.error, locked, `${name}: ${r.error}`);
  }
  const after = await call("report_layout", base);
  assert.equal(after.locked, true);
  assert.equal(after.goals.forNextMonth.goals.overall.target, 25, "the goals are as they were");
  assert.ok(!/Late block|A late note/.test((await call("client_report", base)).html));
  // preferences are the client's, for next month: they are allowed, and do not touch the approved page
  const pageBefore = (await call("client_report", base)).html;
  const late = await call("set_report_preferences", { project: P.id, hidden: ["marketShare", "authority"] });
  assert.equal(late.wrote, true);
  assert.match(late.summary, /Approved reports are untouched/);
  assert.equal((await call("client_report", base)).html, pageBefore, "the approved page is exactly as it was");
  ok("approved: edit_report_draft, set_report_goals and set_report_headline are refused, also as dry runs; the page and the goals stay as they were; a client preference change never touches it; no tool can approve");
} finally {
  await srv.stop();
}
console.log("mcp_report_custom_check: all passed");
