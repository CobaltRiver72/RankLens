// FIX 17 stage 8: the seven findings that were left in the October drafts (gate-final).
//  1 the gate's duplicate-idea check read every "Extra category: X: 1 of 3 shops." as the same idea
//  2/3 an owner's priority that repeats this month's work is a NOTE, not a finding
//  4 a sentence that points to a part of the report that is not there is left out
//  5 fewer clicks from search while Analytics counts more visits says both, also for an owner's card
//  6 a published release title that spells the shop differently is a NOTE
//  7 the second cell after a service name is the same line in both service tables (the outside checker's reading)
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_stage8_check.ts
import assert from "node:assert/strict";
import { consistencyFindings, consistencyNotes, consistencyOf } from "../src/lib/report/consistency.ts";
import { dropDeadReferences } from "../src/lib/report/layoutV2.ts";
import { visitsUp } from "../src/lib/report/numericResults.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const sec = (n: number, label: string, body = "") => `<section><div class="ey">${n} · ${label}</div><h2>${label}</h2>${body}</section>`;
const page = (...p: string[]) => `<html><head><title>x</title></head><body>${p.join("")}</body></html>`;
const rep = { headline: [], client: { name: "Test Shop" }, month: "2026-10" } as never;
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));

// --- 1. ideas: several extra categories are several ideas; the same idea twice is still one finding ---
{
  const listing = (...ideas: string[]) => page(sec(9, "Google Business Profile", `<h3>Ideas from the top shops</h3><ul>${ideas.map((i) => `<li>${i}</li>`).join("")}</ul>`));
  const a = "Extra category: Auto glass shop: 1 of 3 shops.", b = "Extra category: Auto repair shop: 1 of 3 shops.", c = "Add a service: Window tinting: 2 of 3 shops.";
  assert.ok(!has(consistencyFindings(rep, listing(a, b, c)), /listed twice/), "three different ideas: none twice");
  assert.ok(has(consistencyFindings(rep, listing(a, b, a)), /The idea "Extra category: Auto glass shop: 1 of 3 shops\." is listed twice/), "the same idea twice is found");
  assert.ok(has(consistencyFindings(rep, listing(a, "Extra category: Auto glass shop: 2 of 3 shops.")), /listed twice/), "the same idea with another count is the same idea");
  ok("gate: different extra categories are not one idea; the same idea twice still is");
}

// --- 2/3/6. notes do not block ---
{
  const work = sec(2, "Our work", `<ul class="check"><li>Reviewed your website for issues that affect how Google reads your pages.<span class="work-date">October 2026</span></li></ul>`);
  const next = sec(3, "Next", `<div class="steps"><div class="step"><div class="n">1</div><p>Your website, easier for Google to read.</p><span class="d">In November 2026</span></div></div>`);
  const html = page(work, next);
  const got = consistencyOf(rep, html);
  assert.deepEqual(got.findings, [], "an owner's repeated priority is not a finding");
  assert.equal(got.notes?.length, 1);
  assert.match(got.notes![0].what, /repeats what this month's work list already says/);
  assert.equal(got.version, 7);
  assert.deepEqual(Object.keys(got.notes![0]).sort(), ["what", "where"], "a stored note has only where and what");
  const clean = consistencyOf(rep, page(work, sec(3, "Next", `<div class="steps"><div class="step"><div class="n">1</div><p>Publish weekly posts.</p><span class="d">In November 2026</span></div></div>`)));
  assert.equal(clean.notes, undefined);
  assert.deepEqual(consistencyNotes(rep, html).map((n) => n.where), ["Next priorities"]);
  ok("notes: an owner's priority that repeats the work list, kept as written, never blocks; a clean page has no notes key");
}

// --- 4. a sentence that points to nothing is left out ---
{
  const p = (t: string) => `<section><p class="panel">${t}</p></section>`;
  const text = "These are your Google results from late October. Your October baseline near the top shows the newest check, so a few searches differ. Your map results are in the map section below.";
  assert.equal(dropDeadReferences(p(text), new Set(["rankings"])), p("These are your Google results from late October."));
  assert.equal(dropDeadReferences(p(text), new Set(["rankings", "mapGrid"])), p("These are your Google results from late October. Your map results are in the map section below."), "the map section is there: its sentence stays");
  assert.equal(dropDeadReferences(`<section><p>Your October baseline near the top shows the newest check.</p><p>Kept.</p></section>`, new Set()), `<section><p>Kept.</p></section>`, "a paragraph with nothing left goes");
  assert.equal(dropDeadReferences(`<h2>Your October baseline</h2><p>Your October baseline near the top shows the newest check.</p>`, new Set()), `<h2>Your October baseline</h2><p>Your October baseline near the top shows the newest check.</p>`, "a baseline above it: stays");
  assert.equal(dropDeadReferences(`<p>OWNERHEADLINE0TOKEN</p>`, new Set()), `<p>OWNERHEADLINE0TOKEN</p>`);
  const cleaned = dropDeadReferences(page(sec(9, "Google results", p(text))), new Set(["rankings"]));
  assert.deepEqual(consistencyFindings(rep, cleaned).filter((f) => /points to/.test(f.what)), [], "the gate finds nothing left that points nowhere");
  ok("page: sentences that point to a map section, baseline or other part the report does not have are left out");
}

// --- 5. fewer clicks from search, more visits in Analytics: both are said ---
{
  const r = (changePct: number | undefined, search?: { c: number; p: number }) => ({ analytics: changePct == null ? undefined : { visits: { changePct } }, search: search ? { totals: { clicks: search.c }, previous: { clicks: search.p } } : undefined }) as never;
  const said = visitsUp(r(94.1), [], ["Fewer people clicked to your site from Google in October."]);
  assert.match(said, /Visits from Google rose 94\.1% in Google Analytics, so this is fewer clicks from Google search, not fewer visits overall\. The two are counted differently\./);
  assert.match(visitsUp(r(94.1), [], ["Clicks from Google: 75, down 20.2%"]), /Visits from Google rose 94\.1%/, "a card about search clicks");
  assert.equal(visitsUp(r(94.1, { c: 40, p: 90 }), ["leads"], ["Leads fell."]), "", "only for a search-side drop, whatever the clicks did");
  assert.equal(visitsUp(r(94.1), [], ["Leads fell."]), "", "a drop that is not about clicks: nothing added");
  assert.equal(visitsUp(r(-5), [], ["Fewer people clicked."]), "", "visits did not rise");
  assert.equal(visitsUp(r(undefined), [], ["Fewer people clicked."]), "");
  ok("honest part: an owner's 'fewer people clicked' card also says visits rose, counted differently");
}
console.log("report_stage8_check: ok");
