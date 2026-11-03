// Regression checks for the work plan, campaigns, rank tracker and SERP
// tracker fixes — against an in-memory IndexedDB and a stub companion.
//
// SAFETY: IndexedDB is fake-indexeddb, browser storage is an in-memory
// stand-in, and the companion is a stub installed over fetch. Nothing leaves
// this process and no provider is ever called; every client, keyword and
// domain below is invented.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/work_fixes_check.ts
import "fake-indexeddb/auto";
import { createTable, getCoreRowModel, getSortedRowModel, type ColumnDef } from "@tanstack/table-core";
import { db } from "@/lib/db";
import type { SerpCheck, SerpResultItem } from "@/lib/serp/types";

// --- browser stand-ins, installed before anything reads them ----------------

class MemoryStorage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  clear(): void {
    this.m.clear();
  }
}
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = new MemoryStorage();
g.sessionStorage = new MemoryStorage();

// Poll and backoff delays collapse to nothing; their order is kept.
const realSetTimeout = globalThis.setTimeout;
g.setTimeout = ((fn: () => void, _ms?: number) => realSetTimeout(fn, 0)) as unknown;

/** The stub companion: every request is recorded, and `route` decides the answer. */
type Answer = { status: number; json?: unknown } | "network";
let route: (method: string, path: string, body: unknown) => Answer = () => ({ status: 404, json: { error: "no route" } });
const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
g.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const path = String(input).replace(/^.*?\/v1\//, "/v1/");
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
  // The server's own Google check jobs (server/serpJobs.mjs) are not part of these checks: this stub is "a server with no such route", so the
  // companion path below is the one exercised. The server path is test/checknow_durable.ts.
  if (path.startsWith("/api/market/serp-jobs")) return new Response(JSON.stringify({ error: "no route" }), { status: 404 });
  calls.push({ method, path, body });
  // A poll that never ends would hang the run with delays collapsed to zero.
  // Answering "gone" instead turns that into a failed assertion.
  if (calls.length > 2000) {
    return new Response(JSON.stringify({ error: "stub: runaway polling" }), { status: 404 });
  }
  const a = route(method, path, body);
  if (a === "network") throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify(a.json ?? {}), { status: a.status, headers: { "content-type": "application/json" } });
}) as unknown;

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

async function fresh(): Promise<void> {
  await db.delete();
  await db.open();
  calls.length = 0;
}

function serpResult(id: string, keyword: string, items: SerpResultItem[] = [], error?: string) {
  return { id, keyword, checkedAt: Date.now(), items, itemTypes: [...new Set(items.map((i) => i.type))], ...(error ? { error } : {}) };
}

async function main(): Promise<void> {
  const { setProviderCaps } = await import("@/lib/backlinks/verifyConfig");
  const serp = await import("@/lib/serp/serpCheck");
  const { serpCheckColumns } = await import("@/views/serp/columns");
  const { rankColumns } = await import("@/views/rank/columns");
  const { trackKeyword, untrackKeyword, setKeywordTier } = await import("@/lib/rank/roster");
  const { rosterKey } = await import("@/lib/rank/types");
  const { buildComparison, windowDays } = await import("@/lib/rank/series");
  const { coverageFor } = await import("@/lib/rank/backfill");
  const { addWork, updateWork, doneLog } = await import("@/lib/work/store");
  const pb = await import("@/lib/work/playbook");

  const clearInflight = () => {
    for (const j of serp.inflightSerpJobs()) serp.forgetSerpJob(j.jobId);
  };
  const STATE = { locationScope: "state" as const, locationCode: 21171, locationName: "Pennsylvania,United States", device: "desktop" as const };

  console.log("SERP: server-held DataForSEO credentials are not demanded from the browser (F5)");
  await fresh();
  localStorage.setItem("ranklens:verify", JSON.stringify({ provider: "none" }));
  setProviderCaps({ dataforseo: true });
  route = (m, p) =>
    m === "POST" && p === "/v1/jobs"
      ? { status: 200, json: { jobId: "j-hosted" } }
      : { status: 200, json: { status: "done", done: 1, total: 1, results: [serpResult("0", "tint riverton")] } };
  {
    const out = await serp.runSerpChecks({ projectId: "p1", keywords: ["tint riverton"], ...STATE });
    const posted = calls.find((c) => c.method === "POST")?.body?.provider as Record<string, unknown> | undefined;
    assert(out.checked === 1, "the run goes ahead with no credentials in this browser");
    assert(posted?.login === "" && posted?.password === "", "and sends none — the server fills them in");
    assert(!JSON.stringify(posted).includes("__server__"), "never the server-held placeholder as if it were a login");
  }
  setProviderCaps({});
  {
    let msg = "";
    try {
      await serp.runSerpChecks({ projectId: "p1", keywords: ["tint riverton"], ...STATE });
    } catch (e) {
      msg = (e as Error).message;
    }
    assert(/needs a DataForSEO login/.test(msg), "without server credentials it still asks for them");
  }
  localStorage.setItem("ranklens:verify", JSON.stringify({ provider: "dataforseo", dataforseoLogin: "l", dataforseoPassword: "p" }));

  console.log("\nSERP: a paid job is written down until its rows are stored, and rows are per job (F3)");
  await fresh();
  clearInflight();
  {
    let seenWhilePolling: string[] = [];
    route = (m) => {
      if (m === "POST") return { status: 200, json: { jobId: "j-a" } };
      seenWhilePolling = serp.inflightSerpJobs().map((j) => j.jobId);
      return { status: 200, json: { status: "done", done: 2, total: 2, results: [serpResult("0", "a"), serpResult("1", "b")] } };
    };
    await serp.runSerpChecks({ projectId: "p1", keywords: ["a", "b"], ...STATE });
    const rows = await db.serpCheck.toArray();
    assert(seenWhilePolling.includes("j-a"), "the job is remembered while it is being polled");
    assert(serp.inflightSerpJobs().length === 0, "and crossed off once its rows are stored");
    assert(rows.length === 2 && rows.every((r) => r.id.startsWith("j-a|")), "rows carry ids derived from the job");
  }

  console.log("\nSERP: a failed poll is retried, not treated as the end of a paid run (F3)");
  await fresh();
  clearInflight();
  {
    let polls = 0;
    route = (m) => {
      if (m === "POST") return { status: 200, json: { jobId: "j-b" } };
      polls += 1;
      if (polls === 1) return "network";
      if (polls === 2) return { status: 502, json: { error: "bad gateway" } };
      return { status: 200, json: { status: "done", done: 1, total: 1, results: [serpResult("0", "a")] } };
    };
    const out = await serp.runSerpChecks({ projectId: "p1", keywords: ["a"], ...STATE });
    assert(out.checked === 1 && polls === 3, `a network drop and a 502 are ridden out (polls=${polls})`);
    assert(calls.filter((c) => c.method === "POST").length === 1, "and nothing is posted — or paid for — twice");
  }

  console.log("\nSERP: a job the companion no longer has is reported plainly and never re-bought (F3)");
  await fresh();
  clearInflight();
  {
    route = (m) => (m === "POST" ? { status: 200, json: { jobId: "j-c" } } : { status: 404, json: { error: "Job not found" } });
    let err: unknown;
    try {
      await serp.runSerpChecks({ projectId: "p1", keywords: ["a"], ...STATE });
    } catch (e) {
      err = e;
    }
    assert(err instanceof serp.SerpJobLostError, "a 404 is a lost job, said in words");
    assert(serp.inflightSerpJobs().length === 0, "it is crossed off, so it is not chased forever");
    assert(calls.filter((c) => c.method === "POST").length === 1, "and no second job was posted to replace it");
  }

  console.log("\nSERP: reopening after a reload collects the old job without posting anything (F3)");
  await fresh();
  clearInflight();
  {
    localStorage.setItem(
      "ranklens:serp-inflight",
      JSON.stringify([
        { jobId: "j-old", projectId: "p9", locationScope: "local", locationName: "Philadelphia,Pennsylvania,United States", device: "mobile", keywordCount: 2, startedAt: 1 },
      ]),
    );
    route = () => ({ status: 200, json: { status: "done", done: 2, total: 2, results: [serpResult("0", "a"), serpResult("1", "b")] } });
    const [job] = serp.inflightSerpJobs();
    assert(job?.jobId === "j-old", "the job written down before the reload is found");
    const p1 = serp.collectSerpJob(job);
    const p2 = serp.collectSerpJob(job);
    assert(p1 === p2, "a second collector attaches to the first instead of polling again");
    const out = await p1;
    const rows = await db.serpCheck.where("projectId").equals("p9").toArray();
    assert(out.checked === 2 && rows.length === 2, "its results are stored under the client that ran it");
    assert(rows.every((r) => r.device === "mobile" && r.locationScope === "local"), "with the run's own location and device");
    assert(!calls.some((c) => c.method === "POST"), "and nothing was posted");
    // Another tab that also had it written down collects it again.
    localStorage.setItem("ranklens:serp-inflight", JSON.stringify([job]));
    await serp.collectSerpJob(job);
    assert((await db.serpCheck.where("projectId").equals("p9").count()) === 2, "collecting the same job twice does not double the history");
  }

  console.log("\nSERP: Stop keeps what came back and asks the companion to post nothing more (F3/F17)");
  await fresh();
  clearInflight();
  {
    let polls = 0;
    route = (m, p) => {
      if (m === "POST") return { status: 200, json: { jobId: "j-d" } };
      if (m === "DELETE") return { status: 200, json: { deleted: true, aborted: true } };
      polls += 1;
      if (polls === 1 && p.endsWith("/j-d")) serp.stopSerpJob("j-d");
      return { status: 200, json: { status: "running", done: 1, total: 3, results: [serpResult("0", "a")] } };
    };
    const out = await serp.runSerpChecks({ projectId: "p1", keywords: ["a", "b", "c"], ...STATE });
    assert(out.stopped === true && out.aborted === true, "the outcome says it was stopped, and that the job was cancelled");
    assert(out.checked === 1 && (await db.serpCheck.count()) === 1, "the one result already returned is kept");
    assert(calls.some((c) => c.method === "DELETE" && c.path === "/v1/jobs/j-d"), "the companion was asked to cancel");
    assert(serp.inflightSerpJobs().length === 0, "and the job is crossed off");
  }

  console.log("\nSERP: a check answered in the last 12 hours is not bought again by default (F3)");
  await fresh();
  {
    const now = Date.now();
    const base: Omit<SerpCheck, "id" | "keyword"> = { projectId: "p1", ...STATE, checkedAt: now - 60_000, items: [], itemTypes: [], depth: 100 };
    await db.serpCheck.bulkPut([
      { ...base, id: "f1", keyword: "Tint Riverton" },
      { ...base, id: "f2", keyword: "failed one", error: "timeout" },
      { ...base, id: "f3", keyword: "mobile one", device: "mobile" },
      { ...base, id: "f4", keyword: "other state", locationCode: 21176 },
      { ...base, id: "f5", keyword: "yesterday", checkedAt: now - 13 * 3600_000 },
      { ...base, id: "f6", keyword: "other client", projectId: "p2" },
      { ...base, id: "f7", keyword: "top ten only", depth: undefined }, // before depth was chosen: one page
    ]);
    const freshSet = await serp.freshSerpKeywords("p1", STATE);
    assert(!freshSet.has("top ten only"), "a top-10 check does not answer a top-100 question");
    assert((await serp.freshSerpKeywords("p1", { ...STATE, depth: 10 })).has("top ten only"), "but does answer a top-10 one");
    assert(freshSet.has("tint riverton"), "a successful check at the same place and device counts, whatever the case");
    assert(
      !["failed one", "mobile one", "other state", "yesterday", "other client"].some((k) => freshSet.has(k)),
      "a failed check, another device, another location, an old check or another client does not",
    );
  }

  console.log("\nSERP: organic rank is the organic position, and the snippet and pack are recognised (F7/F21)");
  {
    const items: SerpResultItem[] = [
      { type: "local_pack", rankGroup: 1, rankAbsolute: 1, title: "Other Tint", domain: "other.example" },
      { type: "local_pack", rankGroup: 2, rankAbsolute: 2, title: "Riverton Tint", phone: "+1 (330) 555-0142" },
      { type: "local_pack", rankGroup: 3, rankAbsolute: 3, title: "Third Tint", domain: "third.example" },
      { type: "organic", rankGroup: 1, rankAbsolute: 4, domain: "www.rivertontint.example", url: "https://www.rivertontint.example/" },
    ];
    const m = serp.matchDomainInItems(items, "rivertontint.example", { phone: "+13305550142" });
    assert(m.organicPosition === 1, `the first organic result under a 3-pack is #1, not #4 (got ${m.organicPosition})`);
    assert(m.localPackPosition === 2, "a pack listing with no website matches on the Business Profile's phone");
    const byName = serp.matchDomainInItems(items, undefined, { name: "riverton  TINT" });
    assert(byName.localPackPosition === 2, "or on its exact name");
    const snippet = serp.matchDomainInItems(
      [{ type: "featured_snippet", rankGroup: 1, rankAbsolute: 1, domain: "rivertontint.example" }],
      "rivertontint.example",
    );
    assert(snippet.featuredSnippet === true, "holding the featured snippet is reported, not read as unranked");
    assert(!serp.isDomainMatch(items[0], "rivertontint.example", { phone: "+13305550142" }), "a competitor's listing still does not match");
    // The same rule as the Rank Tracker's positionOf: a subdomain is the client's; a look-alike domain is not.
    assert(serp.isDomainMatch({ type: "organic", rankGroup: 3, rankAbsolute: 3, domain: "shop.rivertontint.example" }, "rivertontint.example"), "a subdomain of the client's site matches");
    assert(!serp.isDomainMatch({ type: "organic", rankGroup: 3, rankAbsolute: 3, domain: "notrivertontint.example" }, "rivertontint.example"), "a look-alike domain does not");
  }

  console.log("\nTables: a missing value or a failed check sorts last, never above #1 (F6/F13)");
  {
    const sortBy = <T,>(columns: ColumnDef<T, unknown>[], data: T[], id: string, desc = false) => {
      const table = createTable<T>({
        data,
        columns,
        state: { sorting: [{ id, desc }], columnPinning: {}, columnVisibility: {} },
        onStateChange: () => {},
        renderFallbackValue: null,
        defaultColumn: { sortUndefined: "last" } as never, // as DataTable.tsx sets it
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
      });
      return table.getSortedRowModel().rows.map((r) => r.original);
    };
    const row = (id: string, organicPosition?: number, error?: string, localPackPosition?: number, pack = false) =>
      ({ id, keyword: id, domainMatch: { organicPosition, localPackPosition }, itemTypes: pack ? ["local_pack"] : [], error }) as never;
    const serpRows = [row("miss"), row("one", 1), row("failed", undefined, "timeout"), row("seven", 7)];
    const asc = sortBy(serpCheckColumns, serpRows, "organic").map((r: { id: string }) => r.id);
    assert(asc.join(",") === "one,seven,miss,failed" || asc.join(",") === "one,seven,failed,miss", `Organic # ascending puts #1 first (got ${asc})`);
    const packRows = [row("none"), row("mine2", undefined, undefined, 2), row("shown", undefined, undefined, undefined, true), row("mine1", undefined, undefined, 1)];
    const pack = sortBy(serpCheckColumns, packRows, "localPack").map((r: { id: string }) => r.id);
    assert(pack.join(",") === "mine1,mine2,shown,none", `Local pack sorts yours, then shown-not-you, then not shown (got ${pack})`);
    const base = { tracked: false, beforeClicks: 0, afterClicks: 0, deltaClicks: 0, beforeImpr: 0, afterImpr: 0, beforeDays: 1, afterDays: 1, bestAfter: null, series: [] };
    const rankRows = [
      { ...base, query: "a", beforePos: 5.2, afterPos: 3.1, deltaPos: -2.1 },
      { ...base, query: "new", beforePos: null, afterPos: 1.4, deltaPos: null },
      { ...base, query: "b", beforePos: 1.1, afterPos: 2, deltaPos: 0.9 },
    ];
    const before = sortBy(rankColumns(28, 28, () => {}), rankRows, "beforePos").map((r) => r.query);
    assert(before.join(",") === "b,a,new", `a keyword with no 'before' position sorts last, not first (got ${before})`);
  }

  console.log("\nRank Tracker: the roster keys on one spelling of a keyword (F10)");
  await fresh();
  {
    await trackKeyword("p1", "Window Tint Riverton", { tier: "money", pageUrl: "https://rivertontint.example/tint/" });
    const roster = await db.trackedKeyword.where("projectId").equals("p1").toArray();
    const set = new Set(roster.filter((t) => t.status === "active").map((t) => rosterKey(t.query)));
    const fact = { id: "x", projectId: "p1", date: "2026-09-01", query: "window tint riverton", clicks: 3, impressions: 40, ctr: 0, position: 4 };
    const cmp = buildComparison([fact], [fact], set, { start: "a", end: "b" }, { start: "c", end: "d" });
    assert(cmp.rows[0].tracked, "a money keyword typed with capitals is starred against Search Console's lower-case query");
    await trackKeyword("p1", "window tint riverton");
    const after = await db.trackedKeyword.where("projectId").equals("p1").toArray();
    assert(after.length === 1 && after[0].tier === "money", "starring it again makes no second, tierless row");
    // A row written before the fix, under its typed spelling.
    await db.trackedKeyword.put({ id: "p1|Ceramic Coating", projectId: "p1", query: "Ceramic Coating", addedAt: 5, status: "active", tier: "money" });
    await untrackKeyword("p1", "ceramic coating");
    const legacy = await db.trackedKeyword.get("p1|Ceramic Coating");
    assert(legacy?.status === "retired", "untracking by the lower-case query reaches the old row too");
    await trackKeyword("p1", "ceramic coating");
    const both = await db.trackedKeyword.where("projectId").equals("p1").filter((t) => rosterKey(t.query) === "ceramic coating").toArray();
    assert(both.length === 2 && both.every((t) => t.status === "active" && t.tier === "money"), "re-tracking keeps every spelling in step, tier and all");
    await setKeywordTier("p1", "CERAMIC coating", undefined);
    const cleared = await db.trackedKeyword.where("projectId").equals("p1").filter((t) => rosterKey(t.query) === "ceramic coating").toArray();
    assert(cleared.every((t) => t.tier === undefined), "and so does clearing the tier");
  }

  console.log("\nRank Tracker: a window past the newest stored day is empty, not a collapse (F12)");
  assert(windowDays({ start: "2026-09-23", end: "2026-09-21" }) === 0, "an after-window that runs backwards has 0 days");
  assert(windowDays({ start: "2026-08-25", end: "2026-09-21" }) === 28, "a normal one counts both ends");
  assert(windowDays({ start: "2026-03-01", end: "2026-03-31" }) === 31, "across the DST change too");

  console.log("\nRank Tracker: coverage comes from index keys and still adds up (F19)");
  await fresh();
  {
    const facts = [];
    for (const [date, q] of [["2026-09-02", "b"], ["2026-09-01", "a"], ["2026-09-01", "b"], ["2026-09-03", "c"]]) {
      facts.push({ id: `p1|${date}|${q}`, projectId: "p1", date, query: q, clicks: 0, impressions: 1, ctr: 0, position: 3 });
    }
    facts.push({ id: "p2|2026-01-01|z", projectId: "p2", date: "2026-01-01", query: "z", clicks: 0, impressions: 1, ctr: 0, position: 3 });
    await db.rankFact.bulkPut(facts);
    const c = await coverageFor("p1");
    assert(
      c.days === 3 && c.firstDate === "2026-09-01" && c.lastDate === "2026-09-03" && c.rows === 4 && c.keywords === 3,
      `days, range, rows and keywords are this client's alone (got ${JSON.stringify(c)})`,
    );
  }

  console.log("\nWork plan: an emptied date never makes a finished item invisible (F14)");
  await fresh();
  {
    const a = await addWork({ projectId: "p1", kind: "schema", plannedFor: "", status: "done", doneOn: "" });
    const b = await addWork({ projectId: "p1", kind: "headings" });
    await updateWork(b, { status: "done", doneOn: "" });
    const items = await db.workItem.toArray();
    const log = doneLog(items);
    assert(log.length === 2, `both done items are in the Log (got ${log.length})`);
    assert(!!(await db.workItem.get(a))?.plannedFor, "and the one added with a cleared date still has a month");
    const c = await addWork({ projectId: "p1", kind: "pr", status: "done", doneOn: "2026-08-03" });
    await updateWork(c, { doneOn: "" });
    assert((await db.workItem.get(c))?.doneOn === "2026-08-03", "clearing the date on a done item keeps the real one");
  }

  console.log("\nCampaigns: applying is one row per step, however many times and places it runs (F15)");
  await fresh();
  {
    await db.project.bulkPut([
      { id: "a", name: "A", createdAt: 0, updatedAt: 0 },
      { id: "b", name: "B", createdAt: 0, updatedAt: 0 },
    ]);
    const book = await pb.createPlaybook("x", [pb.newStep("socials"), pb.newStep("pr")]);
    const [r1, r2] = await Promise.all([pb.applyPlaybook(book, ["a", "b"], "2026-09"), pb.applyPlaybook(book, ["a", "b"], "2026-09")]);
    const rows = await db.workItem.where("[playbookId+plannedFor]").equals([book.id, "2026-09"]).toArray();
    assert(rows.length === 4, `two concurrent applies make 4 rows, not 8 (got ${rows.length})`);
    assert(r1.created + r2.created === 4, "between them they report creating exactly those four");
    // A row from before the fix: random id, same step.
    const legacyBook = await pb.createPlaybook("y", [pb.newStep("pr")]);
    await db.workItem.put({ ...rows[0], id: "random-uuid", playbookId: legacyBook.id, stepKey: legacyBook.steps[0].key, projectId: "a" });
    const again = await pb.applyPlaybook(legacyBook, ["a"], "2026-09");
    assert(again.created === 0, "a row with an old random id still counts as existing");
    // An item created for September and then moved to October in the Work Plan.
    const moved = rows.find((r) => r.projectId === "b")!;
    await updateWork(moved.id, { plannedFor: "2026-10" });
    let threw = false;
    try {
      const res = await pb.applyPlaybook(book, ["a", "b"], "2026-09");
      assert(res.created === 0, "a step moved to another month is not made again for this one");
    } catch {
      threw = true;
    }
    assert(!threw, "and re-applying does not collide with it");
  }

  console.log("\nCampaigns: delete archives, and a removed step comes back with its own key (F16/F23)");
  await fresh();
  {
    const book = await pb.createPlaybook("Monthly push", [pb.newStep("socials"), pb.newStep("pr")]);
    await pb.deletePlaybook(book.id);
    assert(!(await pb.listPlaybooks()).some((p) => p.id === book.id), "a deleted playbook leaves the list");
    assert(!!(await db.playbook.get(book.id))?.archivedAt, "but is archived rather than removed, so no snapshot can bring it back");

    const p2 = await pb.createPlaybook("Other", [pb.newStep("socials"), pb.newStep("pr")]);
    const prKey = p2.steps[1].key;
    const removed = { ...p2, steps: pb.withStepRemoved(p2, prKey) };
    assert(pb.activeSteps(removed).map((s) => s.kind).join() === "socials", "a removed step is no longer a column");
    await db.project.put({ id: "a", name: "A", createdAt: 0, updatedAt: 0 });
    const res = await pb.applyPlaybook(removed, ["a"], "2026-09");
    assert(res.created === 1, "and applying skips it");
    const readded = { ...removed, steps: pb.withStepAdded(removed, "pr") };
    const pr = pb.activeSteps(readded).find((s) => s.kind === "pr");
    assert(pr?.key === prKey, "adding the same kind back revives the old key instead of minting one");
  }

  await db.delete();
  console.log(failures === 0 ? "\nAll work/rank/SERP fix checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
