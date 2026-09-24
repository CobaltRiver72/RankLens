// Regression checks for the keyword/page/table audit fixes (K2–K31).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/keywords_fixes_check.ts
//
// Everything here is a function of plain data, or of Dexie over fake-indexeddb —
// no DOM. The UI-only fixes (deep-link resets, draft inputs, the nav guard)
// are not covered here; see the audit report for how each was verified.
import "fake-indexeddb/auto";
import { Worker as NodeWorker } from "node:worker_threads";
import { liveQuery } from "dexie";
import { db, uid, type QueryRow, type Snapshot } from "../src/lib/db";
import { makeBrandMatcher, deriveBrandTerms, coreService, enrichQuery, parseLocation } from "../src/lib/engine/enrich";
import { computeOpp, attachMomentum, lostSince, scoreQueries, totalsFrom, PRESETS } from "../src/lib/engine/opportunities";
import { rankStrings, looksCatastrophic, regexSearch, REGEX_WORKER_SRC } from "../src/lib/engine/search";
import { resolveCompareId, unionSnapshots, trendSnapshots, monthlyFactor } from "../src/lib/useData";
import { rulesFor, reEnrichProject } from "../src/lib/rules";
import { addToGamePlan } from "../src/lib/gameplan";
import { addExcludedPages, addExcludedPattern } from "../src/lib/exclude";
import { fmtPos, positionBand, pageSearchText } from "../src/lib/utils";
import { keywordColumns } from "../src/views/columns";
import type { ColumnMetaRL } from "../src/components/DataTable";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function snap(id: string, start: string, end: string, importedAt = 1): Snapshot {
  return { id, projectId: "p", label: id, rangeStart: start, rangeEnd: end, importedAt, sourceType: "api", tables: { queries: 1, pages: 1, dates: 1, queryPages: 0 } };
}
function q(query: string, clicks: number, position = 5, impressions = clicks * 20 + 100): QueryRow {
  return { id: uid(), snapshotId: "s", projectId: "p", query, clicks, impressions, ctr: clicks / impressions, position, branded: false, intent: "unknown" };
}

async function main() {
  console.log("K3 — a brand has to start a word, and [] is a choice");
  const ace = makeBrandMatcher(["ace"]);
  for (const s of ["water heater replacement", "fireplace repair", "surface drain", "crawl space leak"]) {
    assert(!ace(s), `"ace" no longer brands "${s}"`);
  }
  assert(ace("ace plumbing hours") && ace("call ace"), "…but still brands the word itself");
  assert(makeBrandMatcher(["acme"])("acmeplumbing reviews"), "left edge only: 'acme' still finds 'acmeplumbing'");
  assert(makeBrandMatcher(["café"])("le café noir") && !makeBrandMatcher(["afé"])("café"), "unicode letters count as word characters");
  assert(!deriveBrandTerms("Best Auto Detailing").includes("best"), "'Best Auto Detailing' no longer derives 'best'");
  assert(deriveBrandTerms("Best Auto Detailing", "bestautodetailing.com").includes("bestautodetailing"), "the domain root still carries the name");
  assert(rulesFor({ name: "Ace Plumbing", brandTerms: [] }).brandTerms.length === 0, "a saved empty list stays empty");
  assert(rulesFor({ name: "Ace Plumbing" }).brandTerms.includes("ace"), "never-saved still derives");

  console.log("K4 — never compare against an overlapping window");
  // The silent refresh: one trailing 28-day window per day.
  const daily = [snap("jul31-aug27", "2026-07-31", "2026-08-27"), snap("aug27-sep23", "2026-08-27", "2026-09-23"), snap("aug28-sep24", "2026-08-28", "2026-09-24")];
  assert(resolveCompareId(daily, "aug28-sep24", null) === "jul31-aug27", "skips yesterday's window (27 shared days) for the previous period");
  assert(resolveCompareId(daily, "aug28-sep24", "aug28-sep24") === "jul31-aug27", "an explicit pick equal to the active one falls back to auto");
  assert(resolveCompareId(daily, "aug28-sep24", "aug27-sep23") === "jul31-aug27", "an explicit pick that overlaps falls back to auto");
  assert(resolveCompareId(daily, "aug27-sep23", "aug28-sep24") === "jul31-aug27" || resolveCompareId(daily, "aug27-sep23", "aug28-sep24") === null,
    "…from either side");
  const monthly = [snap("jun", "2026-06-01", "2026-06-30"), snap("aug", "2026-08-01", "2026-08-31")];
  assert(resolveCompareId(monthly, "aug", "jun") === "jun", "a non-overlapping explicit pick is honoured");
  const tie = [snap("b", "2026-07-01", "2026-07-28", 5), snap("a", "2026-07-01", "2026-07-28", 5), snap("act", "2026-08-01", "2026-08-28", 9)];
  assert(resolveCompareId(tie, "act", null) === resolveCompareId([...tie].reverse(), "act", null), "ties break the same way whatever order the rows arrive in");

  console.log("K6 / K23 — unions and trends keep to windows like the anchor");
  const mixed = [snap("m28", "2026-08-28", "2026-09-24"), snap("m16", "2025-05-24", "2026-09-24"), snap("m28b", "2026-07-31", "2026-08-27")];
  const union = unionSnapshots(mixed, "m28").map((s) => s.id);
  assert(!union.includes("m16") && union.length === 2, `the 16-month pull stays out of a 28-day union (${union.join(",")})`);
  assert(union[0] === "m28", "newest first");
  assert(unionSnapshots(mixed, null).length === 3, "no anchor: everything, as before");
  const trend = trendSnapshots(daily, "aug28-sep24").map((s) => s.id);
  assert(trend.join(",") === "jul31-aug27,aug28-sep24", `trend points never share days (${trend.join(",")})`);

  console.log("K7 — opportunity is per month, and none when already there");
  const threeMonths = snap("q", "2026-06-01", "2026-08-29"); // 90 days
  assert(Math.abs(monthlyFactor(threeMonths) - 1 / 3) < 1e-9, "a 90-day snapshot scales by 1/3");
  assert(monthlyFactor({ ...threeMonths, rangeStart: undefined }) === 1, "unknown range: unscaled");
  const row = { clicks: 10, impressions: 3000, ctr: 10 / 3000, position: 8 };
  assert(Math.abs(computeOpp(row, 1 / 3).opportunityScore * 3 - computeOpp(row).opportunityScore) < 1e-6, "the factor scales the score");
  assert(computeOpp({ clicks: 1000, impressions: 5000, ctr: 0.2, position: 1 }).opportunityScore === 0, "position 1.0: no '+425/mo if moved to 1'");
  assert(computeOpp({ clicks: 10, impressions: 5000, ctr: 0.002, position: 3.2 }).opportunityScore === 0, "3.2 → target 3 is no move");
  assert(computeOpp({ clicks: 10, impressions: 5000, ctr: 0.002, position: 3.5 }).opportunityScore > 0, "3.5 (striking distance) still scores");

  console.log("K13 — coreService keeps the word after a leading city whole");
  const cities = ["keller", "naples"];
  for (const [query, want] of [
    ["keller window tint", "window tint"],
    ["keller paint correction", "paint correction"],
    ["naples mobile detailing", "mobile detailing"],
    ["keller detailing", "detailing"],
    ["ceramic coating keller, tx", "ceramic coating"],
    ["auto detailing hope mills nc", "auto detailing"],
  ] as const) {
    assert(coreService(query, [...cities]) === want, `"${query}" → "${coreService(query, [...cities])}"`);
  }

  console.log("K14 — a keyword that vanished is decay");
  const prev = [q("ceramic coating keller", 500), q("window tint keller", 40), q("ppf keller", 0)];
  const cur = [q("window tint keller", 30)];
  const lost = lostSince(new Set(cur.map((r) => r.query)), prev, (p) => p.query);
  assert(lost.length === 1 && lost[0].query === "ceramic coating keller", "only the one that had clicks");
  assert(lost[0].deltaClicks === -500 && lost[0].lost === true && PRESETS.decaying.predicate(lost[0]), "…at -500, and Decaying takes it");
  assert(!PRESETS.quickwins.predicate(lost[0]) && !PRESETS.zeroclick.predicate(lost[0]), "…and nothing else does");
  const moved = attachMomentum(scoreQueries([q("x", 10, 0)]), (r) => r.query, [q("x", 12, 7)], (p) => p.query);
  assert(moved[0].deltaPosition === undefined, "no Δ position when one side has no position");

  console.log("K16 — location rules built once per rule set; re-tag is one transaction");
  const many = Array.from({ length: 40 }, (_, i) => `town${i}ville`);
  const services = ["ceramic coating", "window tint", "detailing"];
  const qs = Array.from({ length: 100_000 }, (_, i) => `ceramic coating near keller tx ${i.toString(36)}`.replace(" near", i % 3 ? "" : " near"));
  let t = performance.now();
  for (const s of qs) enrichQuery(s, false, {});
  const bare = performance.now() - t;
  t = performance.now();
  for (const s of qs) enrichQuery(s, false, { cities: many, services });
  const withRules = performance.now() - t;
  assert(withRules < bare * 3, `40 cities cost ${(withRules / bare).toFixed(1)}× no cities (was ~6× when rebuilt per call)`);
  assert(parseLocation("detailing town7ville", many)?.geo === "town7ville", "curated cities still found");

  const projectId = uid();
  await db.project.add({ id: projectId, name: "Acme", createdAt: 1, updatedAt: 1, brandTerms: ["acme"] });
  const sid = uid();
  // 2,100 rows = two 2,000-row chunks. The old separate bulkPuts fired this
  // live query twice (checked against the old code); one transaction fires once.
  const rows: QueryRow[] = Array.from({ length: 2100 }, (_, i) => ({ ...q(`acme ${i}`, 1), snapshotId: sid, projectId }));
  await db.queryRow.bulkAdd(rows);
  let emissions = 0;
  const sub = liveQuery(() => db.queryRow.where("snapshotId").equals(sid).count()).subscribe({ next: () => emissions++ });
  await sleep(200);
  emissions = 0;
  const changed = await reEnrichProject((await db.project.get(projectId))!);
  await sleep(300);
  sub.unsubscribe();
  assert(changed === 2100, `every row changed (branded) and was counted: ${changed}`);
  assert(emissions === 1, `live queries fired ${emissions}× for 2 chunks (one transaction)`);
  assert((await reEnrichProject((await db.project.get(projectId))!)) === 0, "a second run rewrites nothing");

  console.log("K17 / K24 — read-modify-writes and check-then-add in transactions");
  await Promise.all([addExcludedPages(projectId, ["https://x.com/a"]), addExcludedPages(projectId, ["https://x.com/b"])]);
  assert(((await db.project.get(projectId))!.excludedPages ?? []).length === 2, "two excludes at once keep both");
  await Promise.all([addExcludedPattern(projectId, "/spam/"), addExcludedPattern(projectId, "/junk/")]);
  assert(((await db.project.get(projectId))!.excludedPatterns ?? []).length === 2, "two patterns at once keep both");
  await Promise.all([addToGamePlan(projectId, "keyword", "ceramic coating"), addToGamePlan(projectId, "keyword", "ceramic coating")]);
  assert((await db.gamePlanItem.where("projectId").equals(projectId).count()) === 1, "a double-click plans it once");

  console.log("K19 — quoted phrases are exact");
  const kws = ["ceramic coating keller", "ceramic coating dallas", "home seller tips", "best ceramic coating in keller tx", "keller window tint"];
  const hits = (query: string) => rankStrings(query, kws).map((r) => kws[r.index]);
  assert(!hits('"keller"').includes("home seller tips") && hits('"keller"').length === 3, `"keller" → ${hits('"keller"').join(" | ")}`);
  const cell = hits('"ceramic" "coating" "keller"');
  assert(cell.length === 2 && !cell.includes("ceramic coating dallas"), `service × city cell → ${cell.join(" | ")}`);
  assert(hits("keller").includes("home seller tips"), "unquoted search is as loose as before");

  console.log("K22 — a missing position is missing, not #1");
  const zero = computeOpp({ clicks: 10, impressions: 5000, ctr: 0.002, position: 0 });
  assert(zero.opportunityScore === 0 && !PRESETS.lowctr.predicate({ ...q("z", 10, 0, 5000), ...zero }), "no opportunity, not 'Low CTR'");
  assert(fmtPos(0) === "—" && positionBand(0) === "low" && fmtPos(7.25) === "7.3", "prints as a dash, bands as missing");
  const tot = totalsFrom([{ clicks: 5, impressions: 100, ctr: 0.05, position: 10 }, { clicks: 0, impressions: 0, ctr: 0, position: 0 }]);
  assert(tot.position === 10, `a zero-impression day no longer drags the average (${tot.position})`);
  assert(totalsFrom([{ clicks: 0, impressions: 0, ctr: 0, position: 4 }, { clicks: 0, impressions: 0, ctr: 0, position: 6 }]).position === 5,
    "positions without impressions still average");

  console.log("K21 — keyword export columns");
  const meta = (id: string) => keywordColumns.find((c) => c.id === id)?.meta as ColumnMetaRL | undefined;
  assert(meta("plan")?.exportSkip === true, "the Plan button column is not exported");
  const ex = (id: string, r: object) => (meta(id)!.exportValue as (row: object) => unknown)(r);
  assert(ex("ctr", { ctr: 12 / 345 }) === 0.0348, "CTR rounded to 4 places");
  assert(ex("opportunityScore", { opportunityScore: 22.500000000000004 }) === 23, "opportunity rounded");
  assert(ex("position", { position: 0 }) === undefined && ex("position", { position: 7.3333 }) === 7.3, "position: 1 place, blank when missing");

  console.log("K18 — why regex needs the raw URL");
  assert(/\.pdf$/i.test("https://x.com/files/brochure.pdf") && !/\.pdf$/i.test(pageSearchText("https://x.com/files/brochure.pdf")),
    "`\\.pdf$` matches the URL (regexText) but never the fuzzy search text");

  console.log("K2 — regex search off the main thread");
  assert(looksCatastrophic("^(\\w+\\s?)*$") && looksCatastrophic("(a+)+b") && !looksCatastrophic("^best\\s+\\w+$") && !looksCatastrophic("(tint|wrap)s?"),
    "nested repeats are recognised; ordinary patterns are not");
  let out: unknown = null;
  regexSearch("tint", ["window tint", "ppf", "tinting"], (o) => (out = o));
  assert(JSON.stringify(out) === JSON.stringify({ hits: [0, 2] }), "no Worker here: the guarded fallback answers");
  regexSearch("^(\\w+\\s?)*$", ["how much does it cost to tint car windows in keller tx?"], (o) => (out = o));
  assert(!!out && "error" in (out as object), "…and refuses a catastrophic pattern instead of hanging");
  // The real path, with the exact worker program: it must run off-thread and
  // be killable mid-backtrack while the main thread keeps ticking.
  const shim = `const { parentPort } = require("node:worker_threads");
const self = { postMessage: (m) => parentPort.postMessage(m), set onmessage(fn) { parentPort.on("message", (data) => fn({ data })); } };
${REGEX_WORKER_SRC}`;
  const w = new NodeWorker(shim, { eval: true });
  let answered = false;
  let ticks = 0;
  w.on("message", () => (answered = true));
  const tick = setInterval(() => ticks++, 10);
  w.postMessage({ pattern: "^(\\w+\\s?)*$", texts: ["how much does it cost to tint car windows in keller tx?"] });
  await sleep(400);
  await w.terminate();
  clearInterval(tick);
  assert(!answered && ticks >= 20, `a >15 s pattern was killed at 0.4 s; the main thread ticked ${ticks}× meanwhile`);
  const w2 = new NodeWorker(shim, { eval: true });
  const got = await new Promise<number[]>((res) => {
    w2.on("message", res);
    w2.postMessage({ pattern: "keller", texts: kws });
  });
  await w2.terminate();
  assert(JSON.stringify(got) === JSON.stringify([0, 3, 4]), "the worker program returns matching indices");

  console.log(failures === 0 ? "\nAll keyword-fix checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
