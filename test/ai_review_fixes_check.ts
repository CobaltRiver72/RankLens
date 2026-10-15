// The AI part of docs/REVIEW-2026-10-07-ai1-grid.md, one test each: queued runs are not posted after the switch goes off (#2), domains
// match on their boundaries (#3), a client's name inside a competitor's name is the competitor's (#4), name variants never shrink to
// generic words or a brand (#5), search results are not citations (#6), set_ai_prompts keeps fields and shows the cost (#8b, in
// ai_mcp_check.mjs), and the items of #9: daily and manual answers are trimmed, runs are asked from a confirmed rounded pin, "run now"
// for a subset doesn't leave the cycle to buy the same runs again.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ai_review_fixes_check.ts
import assert from "node:assert/strict";
import { analyzeAnswer, clientIdentity, competitorIdentity, domainRe, nameVariants } from "../src/lib/ai/identity";
import { parseAiResult } from "../src/lib/ai/parse";
import { openAiStore } from "../server/aiStore.mjs";
import { createAiScheduler } from "../server/aiScheduler.mjs";
import { taskFor } from "../server/aiProviders.mjs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;

// --- #3 domains match on their boundaries ------------------------------------------------------------------------
{
  const me = clientIdentity({ name: "Zzyzx Studio", domain: "sfsc.com" });
  const read = (text: string, sources: { domain: string }[] = []) => analyzeAnswer({ text, entities: [], sources: sources.map((s, i) => ({ ...s, rank: i + 1 })), fanOut: [] }, me, []);
  assert.equal(read("Try notsfsc.com for details.").mentioned, false, "notsfsc.com is not sfsc.com");
  assert.equal(read("See sfsc.com.au for the Australian shop.").mentioned, false, "sfsc.com.au is not sfsc.com");
  assert.equal(read("Visit sfsc.com.").mentioned, true, "a sentence ending in the domain");
  assert.equal(read("Visit https://www.sfsc.com/ppf today").mentioned, true, "with www and a path");
  assert.equal(read("Email info@sfsc.com").mentioned, true, "an address at the domain");
  assert.equal(read("see blog.sfsc.com").mentioned, false, "a subdomain written out is another host (cited sources still count it)");
  assert.equal(read("Zzyzx Studio is great").mentioned, true, "the name still works");
  assert.ok(domainRe("sfsc.com").test("(sfsc.com)") && !domainRe("sfsc.com").test("sfsc.community"), "boundaries both sides");
  assert.equal(read("x", [{ domain: "sfsc.com" }]).cited, true);
  assert.equal(read("x", [{ domain: "notsfsc.com" }]).cited, false, "a cited source is matched on domains too");
  ok("#3 a domain in text matches on its boundaries: notsfsc.com, sfsc.com.au and sfsc.community are not sfsc.com");
}

// --- #4 the client's name inside a competitor's name ------------------------------------------------------------
{
  const me = clientIdentity({ name: "Detail Pros", domain: "detailpros.example" });
  const rival = competitorIdentity({ domain: "naplesdetailpros.example", names: ["Naples Detail Pros"] });
  const a = analyzeAnswer({ text: "The best is Naples Detail Pros, hands down.", entities: [], sources: [], fanOut: [] }, me, [rival]);
  assert.equal(a.mentioned, false, "the rival's mention is not the client's");
  assert.equal(a.competitors[0].mentioned, true);
  assert.equal(a.snippet, null, "and not the client's snippet either");
  const both = analyzeAnswer({ text: "Naples Detail Pros is good. Detail Pros is also good.", entities: [], sources: [], fanOut: [] }, me, [rival]);
  assert.equal(both.mentioned, true, "the client named on its own is still named");
  assert.equal(both.rank, 2);
  assert.match(both.snippet ?? "", /^Detail Pros is also good/, "its snippet is the sentence that names the client alone");
  // a business LIST: the entity "Naples Detail Pros" belongs to the competitor, an exact "Detail Pros" to the client
  const listed = analyzeAnswer({ text: "", entities: [{ name: "Naples Detail Pros", kind: "local" }, { name: "Detail Pros", kind: "local" }], sources: [], fanOut: [] }, me, [rival]);
  assert.deepEqual(listed.named.map((n) => n.who), ["naplesdetailpros.example", "client"]);
  assert.equal(listed.rank, 2);
  const onlyRival = analyzeAnswer({ text: "", entities: [{ name: "Naples Detail Pros", kind: "local" }], sources: [], fanOut: [] }, me, [rival]);
  assert.equal(onlyRival.mentioned, false, "a listed entity that is the rival's, by its exact name, is not the client's");
  ok("#4 a client's name inside a longer competitor name is not credited to the client (text, snippet and business lists)");
}

// --- #5 name variants ----------------------------------------------------------------------------------------------
{
  assert.deepEqual(nameVariants("Ceramic Pro Naples"), ["ceramic pro naples"], "no national brand: the city stays");
  assert.deepEqual(nameVariants("Auto Detailing Naples FL"), ["auto detailing naples fl"], "no generic-only variant; the full name is kept");
  assert.deepEqual(nameVariants("Naples Auto Detailing"), ["naples auto detailing"], "no variant of only a place and a trade");
  assert.deepEqual(nameVariants("So Fresh So Clean Detailers LLC"), ["so fresh so clean detailers", "so fresh so clean"], "a shorter variant that keeps what names the business");
  assert.deepEqual(nameVariants("Gulf Coast Mobile Detailing"), ["gulf coast mobile detailing", "gulf coast mobile", "gulf coast"], "business-type tails go; 'gulf coast' still names it");
  const me = clientIdentity({ name: "Ceramic Pro Naples", domain: "cpn.example" });
  const read = (t: string) => analyzeAnswer({ text: t, entities: [], sources: [], fanOut: [] }, me, []);
  assert.equal(read("Ceramic Pro is a national coating brand.").mentioned, false, "the national brand is not the Naples shop");
  assert.equal(read("Ceramic Pro Naples did my car.").mentioned, true);
  const generic = clientIdentity({ name: "Auto Detailing Naples FL", domain: "x.example" });
  assert.equal(analyzeAnswer({ text: "Find an auto detailing shop near you.", entities: [], sources: [], fanOut: [] }, generic, []).mentioned, false, "a generic phrase is nobody");
  ok("#5 variants never shrink to a trade, a place or a national brand; the full name is kept");
}

// --- #6 search results are not citations --------------------------------------------------------------------------
{
  const parsed = parseAiResult("chatgpt", {
    markdown: "Try [Shop A](https://shopa.example/ppf) or Shop B.",
    sources: [{ domain: "yelp.com", url: "https://yelp.com/a" }],
    search_results: [{ domain: "client.example", url: "https://client.example/page", title: "Read, not cited" }],
  });
  assert.deepEqual(parsed.sources.map((s) => s.domain), ["yelp.com", "shopa.example"], "sources and the links written in the answer");
  assert.deepEqual(parsed.searchResults?.map((s) => s.domain), ["client.example"], "search results are kept, apart");
  const me = clientIdentity({ name: "Client Studio", domain: "client.example" });
  const a = analyzeAnswer(parsed, me, []);
  assert.equal(a.cited, false, "a page ChatGPT only read is not a citation");
  assert.deepEqual(a.citedUrls, []);
  const linked = analyzeAnswer(parseAiResult("chatgpt", { markdown: "See [Client](https://www.client.example/ppf/) for it." }), me, []);
  assert.equal(linked.cited, true, "a link in the answer is");
  assert.deepEqual(linked.citedUrls, ["https://www.client.example/ppf/"]);
  ok("#6 search_results are stored apart and never set `cited`; sources and links in the answer do");
}

// --- #9 trimming, the confirmed rounded pin, run-now subsets ---------------------------------------------------
{
  const opened = await openAiStore(":memory:");
  assert.ok(opened.ok);
  const store = (opened as any).store;
  const T0 = Date.UTC(2026, 9, 1);
  const answer = { analysis: { mentioned: true, rank: 1, cited: false, citedUrls: [], competitors: [], named: [], snippet: "s" }, parsed: { text: "FULL ANSWER", sources: [], fanOut: [] } };
  let n = 0;
  const add = (kind: string, cycleAt: number) => {
    const id = `r${++n}`;
    store.addRuns([{ id, client: "c", promptId: "p", promptText: "t", platform: "chatgpt", sample: n, kind, cycleAt }], cycleAt);
    store.markPosted(id, { taskId: `t${n}`, endpoint: "e" }, cycleAt);
    store.complete(id, answer, cycleAt + 1000);
    return id;
  };
  const cycles = [0, 1, 2, 3, 4].map((w) => add("cycle", T0 + w * 7 * DAY));
  const oldDaily = add("daily", T0 + 1 * DAY);
  const oldManual = add("manual", T0 + 2 * DAY);
  const newDaily = add("daily", T0 + 29 * DAY);
  // Answer text is kept 13 months, and a client's first round for good (docs/DATA-PLAN.md §2.2). "Now" is 13 months after day 20.
  const nowAt = (() => {
    const d = new Date(T0 + 20 * DAY);
    d.setUTCMonth(d.getUTCMonth() + 13);
    return d.getTime() + 1000;
  })();
  store.trimMarkdown(13, nowAt);
  const md = (id: string) => store.answer(id).answer.markdown;
  assert.equal(md(cycles[0]), "FULL ANSWER", "the first round keeps its text for good, however old");
  assert.equal(md(cycles[1]), null, "a later round past 13 months is trimmed");
  assert.equal(md(cycles[2]), null);
  assert.equal(md(cycles[3]), "FULL ANSWER", "one inside the 13 months keeps it");
  assert.equal(md(cycles[4]), "FULL ANSWER");
  assert.equal(md(oldDaily), null, "an old daily answer is trimmed too");
  assert.equal(md(oldManual), null, "and an old manual one");
  assert.equal(md(newDaily), "FULL ANSWER", "a recent daily one keeps its text");
  assert.equal(store.answer(oldDaily).answer.snippet, "s", "the extracted fields stay");
  ok("#9 answer text is kept 13 months (the first round for good); older daily and manual answers are trimmed, keeping their extracted fields");
}
{
  // the pin: only a confirmed one, as rounded coordinates
  const asked = (platform: string, ctx: object) => taskFor(platform, { id: "r", promptText: "q" }, ctx as never);
  const pt = { lat: 26.141234567891, lng: -81.794321987654 };
  assert.equal(asked("gemini", { point: pt }).body.location_coordinate, "26.1412346,-81.794322,200", "an organic coordinate, rounded to 7 decimals");
  assert.equal(asked("ai_overview", { point: pt }).body.location_coordinate, "26.1412346,-81.794322,200");
  assert.equal(asked("ai_mode", { point: pt }).body.location_coordinate, "26.1412346,-81.794322,12z", "a maps coordinate with the zoom (default 12)");
  const sent: any[] = [];
  const mk = (project: object) => {
    const tables = { project: [project], trackedKeyword: [{ id: "k", projectId: "c", query: "ceramic coating naples", status: "active", location: "Naples, FL" }] };
    return tables;
  };
  const run = async (project: object) => {
    const opened = await openAiStore(":memory:");
    const store2 = (opened as any).store;
    const tables = mk(project);
    const sched = createAiScheduler({
      vault: { read: async () => ({ mtimeMs: 1, tables }) } as never,
      store: store2,
      spend: { reserve: async () => ({ ok: true }) } as never,
      env: { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as never,
      fetchImpl: (async (url: string, init: any) => {
        const bodies = JSON.parse(init.body);
        sent.push({ url, bodies });
        return { ok: true, json: async () => ({ status_code: 20000, tasks: bodies.map((_: unknown, i: number) => ({ id: `t${sent.length}-${i}`, status_code: 20100, cost: 0.001 })) }) };
      }) as never,
      log: { warn() {} } as never,
    });
    await sched.tick({});
    return store2;
  };
  const base = { id: "c", name: "Naples Shop Co", client: "https://naples-shop.example/", createdAt: 1, updatedAt: 1, aiTracking: { on: true, since: 1, tier: "custom", platforms: ["gemini", "ai_mode"], samples: { gemini: 1 }, cadence: "weekly", starredDaily: false, apiPromptLimit: 10 }, aiPrompts: [{ id: "ai|a", text: "best ceramic coating near me", kind: "near-me", starred: false, active: true, createdAt: 1 }] };
  await run({ ...base, homePoint: { lat: 26.1412345678, lng: -81.7943219876 } });
  assert.ok(!sent.some((s) => s.bodies.some((b: any) => b.location_coordinate)), "an UNCONFIRMED pin is not used: nothing is asked from a guess");
  sent.length = 0;
  await run({ ...base, homePoint: { lat: 26.1412345678, lng: -81.7943219876, confirmedAt: 5 } });
  const coords = sent.flatMap((s) => s.bodies.map((b: any) => b.location_coordinate)).filter(Boolean);
  assert.deepEqual(coords.sort(), ["26.1412346,-81.7943220,12z".replace("-81.7943220", "-81.794322"), "26.1412346,-81.794322,200"].sort(), "a confirmed pin, rounded");
  ok("#9 AI runs are asked from a CONFIRMED pin only, as rounded organic and maps coordinates");
}

// --- #2 and #9: the scheduler -------------------------------------------------------------------------------------
{
  const sent: any[] = [];
  let reserved = 0;
  let clock = Date.UTC(2026, 9, 6);
  const project = (extra: object = {}) => ({ id: "c", name: "Naples Shop Co", client: "https://naples-shop.example/", createdAt: 1, updatedAt: 1, aiTracking: { on: true, since: 1, tier: "core", platforms: ["chatgpt", "gemini"], samples: { chatgpt: 1, gemini: 1 }, cadence: "weekly", starredDaily: false, apiPromptLimit: 10 }, aiPrompts: [{ id: "ai|a", text: "who is best for ceramic coating in Naples", kind: "commercial", starred: false, active: true, createdAt: 1 }, { id: "ai|b", text: "ppf prices in Naples", kind: "commercial", starred: false, active: true, createdAt: 1 }], ...extra });
  let tables: any = { project: [project()], trackedKeyword: [{ id: "k", projectId: "c", query: "ceramic coating naples", status: "active", location: "Naples, FL" }] };
  let ceiling = false;
  const opened = await openAiStore(":memory:");
  const store = (opened as any).store;
  const sched = createAiScheduler({
    vault: { read: async () => ({ mtimeMs: 1, tables }) } as never,
    store,
    spend: { reserve: async () => (ceiling ? { ok: false, reason: "daily AI visibility ceiling reached" } : (reserved++, { ok: true })) } as never,
    env: { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as never,
    now: () => clock,
    fetchImpl: (async (url: string, init: any) => {
      if (init.method === "GET") return { ok: true, json: async () => ({ status_code: 20000, tasks: [{ status_code: 40602, status_message: "Task In Queue." }] }) };
      const bodies = JSON.parse(init.body);
      sent.push({ url, bodies });
      return { ok: true, json: async () => ({ status_code: 20000, tasks: bodies.map((_: unknown, i: number) => ({ id: `t${sent.length}-${i}`, status_code: 20100, cost: 0.001 })) }) };
    }) as never,
    log: { warn() {} } as never,
  });
  const counts = () => store.status("c").counts;

  // the ceiling stops the first tick: the runs wait, queued
  ceiling = true;
  const t1: any = await sched.tick({});
  assert.equal(t1.queued, 4);
  assert.equal(sent.length, 0);
  assert.equal(counts().queued, 4);
  // the user switches the client off; the ceiling lifts. NOTHING may be bought.
  tables = { ...tables, project: [project({ aiTracking: { ...project().aiTracking, on: false } })] };
  ceiling = false;
  await sched.tick({});
  assert.equal(sent.length, 0, "switched off: the queued runs were not posted");
  assert.equal(reserved, 0, "and nothing was even reserved");
  assert.deepEqual([counts().queued, counts().error], [0, 4]);
  assert.match(store.status("c").lastError.error, /switched off/);
  ok("#2 runs left queued are not posted after the switch goes off: nothing is reserved or bought, and they say why");

  // trashed client
  tables = { ...tables, project: [project()] };
  ceiling = true;
  clock += 8 * DAY;
  await sched.tick({}); // a new cycle's runs queue and wait
  assert.ok(counts().queued > 0);
  tables = { ...tables, project: [project({ trashedAt: clock })] };
  ceiling = false;
  const before = sent.length;
  await sched.tick({});
  assert.equal(sent.length, before, "a trashed client's queued runs are not bought");
  assert.equal(counts().queued, 0);
  ok("#2 …nor are those of a trashed client");

  // an old cycle: queued in one cycle, still queued weeks later
  tables = { ...tables, project: [project()] };
  ceiling = true;
  clock += 8 * DAY;
  await sched.tick({});
  const oldIds = store.queued(100).map((r: any) => r.id);
  assert.ok(oldIds.length > 0);
  ceiling = false;
  clock += 40 * DAY; // a month and more later, nobody ticked
  const sentBefore = sent.length;
  await sched.tick({});
  for (const id of oldIds) {
    const r = store.answer(id);
    assert.equal(r.status, "error", `${id} was not bought`);
    assert.match(r.error, /earlier cycle/);
  }
  assert.ok(sent.length > sentBefore, "the CURRENT cycle's runs were posted");
  ok("#2 …nor are runs of an earlier cycle (the current cycle's still go)");

  // the pilot's runs are exempt from the switch (one confirmed action)
  tables = { ...tables, project: [project({ aiTracking: { ...project().aiTracking, on: false } })] };
  store.addRuns([{ id: "pilot1", client: "c", promptId: "ai|a", promptText: "q", platform: "chatgpt", sample: 1, kind: "pilot", cycleAt: clock }], clock);
  const s0 = sent.length;
  await sched.tick({});
  assert.equal(sent.length, s0 + 1, "a price-check run is posted though tracking is off");
  ok("#2 a price-check run (kind pilot) needs no tracking switch");
}
{
  // #9 run now for a subset: its runs fill the cycle's slots, so the cycle does not buy them again
  const sent: any[] = [];
  const clock = Date.UTC(2026, 9, 6);
  const project = { id: "c", name: "Naples Shop Co", client: "https://naples-shop.example/", createdAt: 1, updatedAt: 1, aiTracking: { on: true, since: 1, tier: "core", platforms: ["chatgpt", "gemini"], samples: { chatgpt: 1, gemini: 1 }, cadence: "weekly", starredDaily: false, apiPromptLimit: 10 }, aiPrompts: [{ id: "ai|a", text: "who is best for ceramic coating in Naples", kind: "commercial", starred: false, active: true, createdAt: 1 }, { id: "ai|b", text: "ppf prices in Naples", kind: "commercial", starred: false, active: true, createdAt: 1 }] };
  const tables = { project: [project], trackedKeyword: [{ id: "k", projectId: "c", query: "ceramic coating naples", status: "active", location: "Naples, FL" }] };
  const opened = await openAiStore(":memory:");
  const store = (opened as any).store;
  const sched = createAiScheduler({
    vault: { read: async () => ({ mtimeMs: 1, tables }) } as never,
    store,
    spend: { reserve: async () => ({ ok: true }) } as never,
    env: { DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" } as never,
    now: () => clock,
    fetchImpl: (async (url: string, init: any) => {
      if (init.method === "GET") return { ok: true, json: async () => ({ status_code: 20000, tasks: [{ status_code: 40602 }] }) };
      const bodies = JSON.parse(init.body);
      sent.push(...bodies.map((b: any) => b.keyword));
      return { ok: true, json: async () => ({ status_code: 20000, tasks: bodies.map((_: unknown, i: number) => ({ id: `t${sent.length}-${i}`, status_code: 20100, cost: 0.001 })) }) };
    }) as never,
    log: { warn() {} } as never,
  });
  const first: any = await sched.runNow({ clientId: "c", promptIds: ["ai|a"], platforms: ["chatgpt"] });
  assert.equal(first.posted, 1);
  assert.equal(store.queued(10).length, 0);
  const rows = store.existing("c", 0);
  assert.equal(rows.find((r: any) => r.promptId === "ai|a" && r.platform === "chatgpt").kind, "cycle", "a subset keeps the kind the plan gave it");
  const next: any = await sched.tick({});
  assert.equal(next.queued, 3, "the cycle queues the other three slots: it does not buy the one already run");
  assert.equal(sent.filter((k) => /ceramic/.test(k)).length, 2, "the subset's own prompt was asked once on chatgpt and once on gemini, not twice on chatgpt");
  ok("#9 run now for a subset fills that cycle's slot: the cycle buys the rest, never the same run twice");
}
console.log("ai_review_fixes_check: all passed");
process.exit(0);
