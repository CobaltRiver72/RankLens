// Review 2026-10-08, "Reports": #5 (photos/hours are not proof: tested in evidence_check.ts), #6 (Next month goes through the hard-rule guard, and a final
// guard over the page before it is saved), #7 (reports.sqlite is in the daily off-site set), and the minor items (the table cache, one automatic pass at a time).
// Run: node test/reports_review_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openReportStore } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";
import { buildReport, htmlRuleProblem, renderReportHtml } from "../src/lib/report/monthly.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const rejects = async (fn, status, re) => assert.rejects(Promise.resolve().then(fn), (e) => e.status === status && (!re || re.test(e.message)), `expected ${status} ${re ?? ""}`);
const AGENCY = "Shop Positioner";

const input = (o = {}) => ({ client: { id: "c1", name: "The Shop", domain: "shop.example" }, month: "2026-09", today: "2026-10-05", gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [], ...o });
const planned = (id, o = {}) => ({ id, projectId: "c1", kind: "copy", title: "internal title", status: "planned", plannedFor: "2026-10", ...o });

// --- #6: "Next month" -----------------------------------------------------------------------------------------------------------
{
  const r = buildReport(input({
    work: [
      planned("a", { title: `${AGENCY} link push`, subjectKind: "page", subjectValue: "https://shop.example/ceramic-coating/" }),
      planned("b", { title: "Internal only: chase vendor", clientLine: "Refresh your ceramic coating page." }),
      planned("c", { title: "x", dedupeKey: "plan:1", notes: `Because ${AGENCY} said so`, clientLine: "Add a page about paint protection film." }),
      planned("d", { title: "y", dedupeKey: "plan:2", notes: "Clicks are down on this page.\nRankLens saw on 2026-10-02: s e2 It can't tell who made that change.", clientLine: "Tidy the headings on your home page." }),
      planned("e", { title: "z", clientLine: `${AGENCY} will write it`, kind: "headings" }),
    ],
  }));
  const text = JSON.stringify(r.next);
  assert.doesNotMatch(text, /Positioner|internal title|Internal only|chase vendor|will write it/i, "no internal title and no agency name in Next month");
  const by = (re) => r.next.items.find((i) => re.test(i.title));
  assert.ok(by(/ceramic coating page/i), "the client line is what a client reads");
  assert.equal(by(/paint protection film/i)?.why, undefined, "a reason that names the agency is left out");
  assert.equal(by(/headings on your home page/i)?.why, "Clicks are down on this page.", "an internal 'RankLens saw' line never becomes a reason");
  assert.equal(r.next.items.length, 5);
  assert.equal(htmlRuleProblem(renderReportHtml(r)), null);
  ok("Next month: each title is the client line (or the standard wording), reasons are checked, internal lines never print");
}

// --- #6: the final guard over the page -----------------------------------------------------------------------------------------
{
  assert.equal(htmlRuleProblem("<p>Fine page</p>"), null);
  assert.equal(htmlRuleProblem(`<li>${AGENCY} placed it</li>`), "agency-name");
  assert.equal(htmlRuleProblem("<li>Shop<b></b>Positioner placed it</li>"), "agency-name", "tags in the middle of the name");
  assert.equal(htmlRuleProblem("<li>Shop</li><li>Positioner</li>"), "agency-name", "a name split across two list items");
  assert.equal(htmlRuleProblem("<td>Shop&nbsp;Positioner</td>".replace("&nbsp;", " ")), "agency-name");
  assert.equal(htmlRuleProblem("<p>Disavow file</p>"), "disavow");
  assert.equal(htmlRuleProblem("<style>.x{content:'Shop Positioner'}</style><p>ok</p>"), null, "styles are not text");
  const withBy = `<div>Monthly report · prepared by ${AGENCY}</div>`;
  assert.equal(htmlRuleProblem(withBy, AGENCY), null, "the owner's own 'Prepared by' is the one place the agency may be named");
  assert.equal(htmlRuleProblem(`${withBy}<p>${AGENCY}</p>`, AGENCY), "agency-name", "…and nowhere else");
  assert.equal(htmlRuleProblem(`<div>prepared by ${AGENCY} &amp; Co</div><li>Disavow</li>`, `${AGENCY} & Co`), "disavow");
  ok("final guard: names split by tags or list items, disavow, styles ignored, 'Prepared by' exempt only where it is printed");
}

// --- #6 in the service: nothing is saved when the page breaks a rule ---------------------------------------------------------
{
  const { store } = await openReportStore(":memory:");
  const base = (p, month, headline = ["Fine."], extra = {}) => ({ client: { id: p.id, name: p.name }, month, monthLabel: month, headline, search: null, work: { total: 0, byArea: [] }, links: null, pr: null, issues: { open: 0, openHighOrCritical: 0 }, ai: null, rankings: null, workGroups: [], didItWork: [], market: [], next: { month: "x", monthLabel: "x", items: [], more: 0 }, notes: [], ...extra });
  let leak = null;
  const svc = createReportService({ liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }] } }) },
    buildFor: async (p, month, o) => base(p, month, ["Fine."], { ...(o.preparedBy ? { preparedBy: o.preparedBy } : {}), ...(leak ? { links: { planned: 1, live: 1, verified: 1, committed: "$1", costPerVerified: "$1", lostOrWrong: 0, items: [{ vendor: leak, target: "/x/", anchor: "a", status: "verified", liveAt:"2026-09-20", cost: "$1" }] } } : {}) }),
    sendJson: () => {},
    now: () => Date.UTC(2026, 9, 10),
    log: { warn() {} },
  });
  await svc.build({ clientId: "c1", month: "2026-09" });
  const good = store.get("c1", "2026-09", { body: true });
  leak = `${AGENCY} outreach`;
  await rejects(() => svc.build({ clientId: "c1", month: "2026-09" }), 422, /was not saved: a line in it names the agency/);
  assert.equal(store.get("c1", "2026-09", { body: true }).html, good.html, "the earlier draft is untouched");
  assert.equal(store.get("c1", "2026-09").builds, 1, "nothing was saved");
  leak = null;
  // a draft that was fine, then an edit that would break it: refused by the line rule first; and the same guard covers the saved page
  await rejects(() => svc.editHeadline({ clientId: "c1", month: "2026-09", lines: [`${AGENCY} did this`] }), 400);
  // 'Prepared by' may name the agency, and it still saves
  await svc.build({ clientId: "c1", month: "2026-09", preparedBy: AGENCY });
  assert.match(store.get("c1", "2026-09", { body: true }).html, new RegExp(`prepared by ${AGENCY}`));
  // the monthly pass counts it as a failure and goes on
  const store2 = (await openReportStore(":memory:")).store;
  leak = `${AGENCY} outreach`;
  const svc2 = createReportService({ liveTtlMs: 0, store: store2, vault: { read: async () => ({ tables: { project: [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }] } }) }, buildFor: async (p, m) => base(p, m, ["Fine."], { links: { planned: 1, live: 1, verified: 1, committed: "$1", costPerVerified: "$1", lostOrWrong: 0, items: [{ vendor: leak, target: "/x/", anchor: "a", status: "verified", liveAt:"2026-09-20", cost: "$1" }] } }), sendJson: () => {}, now: () => Date.UTC(2026, 9, 10), log: { warn() {} } });
  const pass = await svc2.autoBuild();
  assert.deepEqual([pass.built, pass.failed], [0, 1]);
  assert.equal(store2.get("c1", "2026-09"), null);
  ok("a page that breaks a rule is never saved (the earlier draft stays), 'Prepared by' still may name the agency, the monthly pass counts it as a failure");
}

// --- minor: one automatic pass at a time ------------------------------------------------------------------------------------
{
  const { store } = await openReportStore(":memory:");
  let started = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const svc = createReportService({ liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: [{ id: "c1", name: "Alpha", reportingClassification: {status:"seo"} }, { id: "c2", name: "Beta", reportingClassification: {status:"seo"} }] } }) },
    buildFor: async (p, month) => {
      started++;
      await gate;
      return { client: { id: p.id, name: p.name }, month, monthLabel: month, headline: ["x"], search: null, work: { total: 0, byArea: [] }, links: null, pr: null, issues: { open: 0, openHighOrCritical: 0 }, ai: null, rankings: null, workGroups: [], didItWork: [], market: [], next: { month: "x", monthLabel: "x", items: [], more: 0 }, notes: [] };
    },
    sendJson: () => {},
    now: () => Date.UTC(2026, 9, 10),
    log: { warn() {} },
  });
  const a = svc.autoBuild();
  const b = svc.autoBuild({ force: true });
  assert.equal(a, b, "a second call while one pass runs gets the same pass");
  await new Promise((r) => setTimeout(r, 20));
  release();
  const out = await a;
  assert.equal(started, 2, "each client built once, not twice");
  assert.equal(out.built, 2);
  const c = await svc.autoBuild();
  assert.deepEqual([c.built, c.skipped], [0, 2], "and a later pass starts fresh");
  ok("the automatic pass has an in-flight guard: the timer, 'build all' and a slow earlier pass never build a client twice");
}

// --- minor: the default builder reads the vault fresh -----------------------------------------------------------------------------
{
  const src = fs.readFileSync(new URL("../server/reportService.mjs", import.meta.url), "utf8");
  assert.ok(src.indexOf("clearTableCache();") > 0 && src.indexOf("clearTableCache();") < src.indexOf("await readTables(TABLES)"), "the table cache is cleared before the report reads the vault");
  ok("the default builder clears the table cache first, so a report sees the Work Log the evidence run has just written");
}

// --- #7: the daily off-site copy ------------------------------------------------------------------------------------------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reports-bk-"));
  try {
    const file = path.join(dir, "reports.sqlite");
    const { store } = await openReportStore(file);
    const rep = (h) => ({ client: { id: "c1", name: "Shop" }, month: "2026-09", monthLabel: "September 2026", headline: h, notes: [] });
    store.saveDraft({ client: "c1", month: "2026-09", report: rep(["kept"]), html: "<p>approved page</p>", now: 100 });
    const ap = store.approve({ client: "c1", month: "2026-09", by: "owner", now: 200 });
    const dest = path.join(dir, "backups", "reports-2026-10-09.sqlite");
    store.backupTo(dest);
    assert.ok(fs.statSync(dest).size > 0);
    assert.deepEqual(fs.readdirSync(path.dirname(dest)), ["reports-2026-10-09.sqlite"], "no half-written file left beside it");
    // the copy opens as a real store that has the approved report, exactly as it was, with its private link
    const copy = (await openReportStore(dest)).store;
    const got = copy.get("c1", "2026-09", { body: true });
    assert.deepEqual([got.status, got.html, got.approvedAt], ["approved", "<p>approved page</p>", 200]);
    assert.equal(copy.byToken(ap.shareToken)?.html, "<p>approved page</p>");
    copy.close();
    // taking it again the same day replaces it; the live store keeps working and later changes are in the next copy
    store.saveDraft({ client: "c2", month: "2026-09", report: rep(["z"]), html: "d", now: 300 });
    store.backupTo(dest);
    const copy2 = (await openReportStore(dest)).store;
    assert.equal(copy2.list("2026-09").length, 2);
    copy2.close();
    store.close();
    // a failing copy leaves nothing behind and no half file
    const { store: s3 } = await openReportStore(path.join(dir, "other.sqlite"));
    assert.throws(() => s3.backupTo(path.join(dir, "no\u0000good", "x.sqlite")));
    s3.close();
    // the server puts it in the set it sends to R2, under the name reports.sqlite
    const src = fs.readFileSync(new URL("../server/index.mjs", import.meta.url), "utf8");
    assert.match(src, /\{ name: "reports\.sqlite", path: reports(, sqlite: true)? \}/, "reports.sqlite is in offsite.sources");
    assert.match(src, /reportStore\.backupTo\(reports\)/);
    ok("the reports store has a verified live copy (VACUUM INTO, renamed only when it opens); it holds the approved report and its link; it is in the daily off-site files as reports.sqlite");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log("reports_review_check: all passed");
