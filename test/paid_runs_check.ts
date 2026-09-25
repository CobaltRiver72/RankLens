// Regression checks for paid backlink checks running while the data changes
// under them — an import finishing mid-check, a second run, a Stop.
//
//   A  Ahrefs traffic: the run buys only the domains the confirmed estimate
//      counted, however much the list grew before Run was pressed.
//   B  Stop is per kind and cannot be undone by starting another check.
//   C  A running traffic check stays visible to a remounted Domains tab.
//   D  DataForSEO index checks: one per client at a time (no buying twice).
//   E  DataForSEO index checks: capped to the confirmed pages, like A.
//   F  "Collect paid results" keeps results for pages an import moved.
//
// SAFETY: nothing here reads or writes the real vault, and no packet leaves the
// process. IndexedDB is fake-indexeddb, localStorage is an in-memory map, and
// globalThis.fetch is an in-process fake companion that throws on any URL it
// doesn't serve. The "credentials" are placeholder strings.
//
// Needs an IndexedDB shim, NOT a project dependency:
//   npm install --no-save fake-indexeddb
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/paid_runs_check.ts
import "fake-indexeddb/auto";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

// --- browser globals the app code expects -----------------------------------

const g = globalThis as Record<string, unknown>;
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => m.get(k) ?? null,
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  } as Storage;
}
g.localStorage = memStorage();
g.sessionStorage = memStorage();
localStorage.setItem(
  "ranklens:verify",
  JSON.stringify({
    provider: "dataforseo",
    dataforseoLogin: "test-login-not-a-real-credential",
    dataforseoPassword: "test-password-not-a-real-credential",
    companionUrl: "/api/companion",
    ahrefsApiKey: "test-key-not-a-real-credential",
  }),
);

// Polls sleep 2 s between rounds; the checks don't need to wait for real.
const realSetTimeout = globalThis.setTimeout;
g.setTimeout = ((fn: () => void) => realSetTimeout(fn, 0)) as unknown as typeof setTimeout;
const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (cond()) return;
    await tick();
  }
  throw new Error(`timed out waiting for: ${what}`);
}

// recomputeBacklinks() reconciles in a Web Worker, which Node lacks. An empty
// reconcile is all these checks need from it.
g.Worker = class {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: unknown = null;
  postMessage() {
    queueMicrotask(() => this.onmessage?.({ data: { type: "reconciled", result: { links: [], domains: [] } } }));
  }
  terminate() {}
};

// --- the fake companion -------------------------------------------------------

interface FakeJob {
  kind: string;
  items: { id: string; domain?: string; pageUrl?: string }[];
  results: Record<string, unknown>[];
  status: "running" | "done" | "error";
  perPoll: number;
  polls: number;
}
const fake = {
  jobs: new Map<string, FakeJob>(),
  posts: [] as { kind: string; ids: string[] }[],
  defaultPerPoll: Number.POSITIVE_INFINITY,
  collectResults: [] as Record<string, unknown>[],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function advance(job: FakeJob): void {
  job.polls += 1;
  // A guard, not a behaviour: a check that fails to stop must fail the test,
  // not hang it.
  if (job.polls > 400 && job.status === "running") {
    job.status = "error";
    return;
  }
  if (job.status !== "running") return;
  const n = Math.min(job.perPoll, job.items.length - job.results.length);
  for (const it of job.items.slice(job.results.length, job.results.length + n)) {
    if (job.kind === "index-check") {
      job.results.push({ id: it.id, pageUrl: it.pageUrl, checkedAt: Date.now(), status: "indexed", queriesUsed: 1 });
    } else {
      const traffic = job.kind === "domain-traffic";
      job.results.push({
        id: it.id,
        domain: it.domain,
        kind: traffic ? "traffic" : "dr-free",
        checkedAt: Date.now(),
        unitsUsed: traffic ? 10 : 0,
        ...(traffic ? { orgTraffic: 1234 } : { domainRating: 42 }),
      });
    }
  }
  if (job.results.length >= job.items.length) job.status = "done";
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (url.endsWith("/v1/clients/sync") || url.endsWith("/v1/backlinks/sync")) return json({ ok: true });
  if (url.endsWith("/v1/collect") && method === "POST") {
    const jobId = crypto.randomUUID();
    fake.jobs.set(jobId, { kind: "collect", items: [], results: fake.collectResults, status: "done", perPoll: 0, polls: 0 });
    return json({ jobId });
  }
  const jobMatch = /\/v1\/jobs\/([^/?]+)$/.exec(url);
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1]);
    const job = fake.jobs.get(id);
    if (!job) return json({ error: "Job not found" }, 404);
    if (method === "DELETE") {
      fake.jobs.delete(id);
      return json({ deleted: true, aborted: job.status === "running" });
    }
    advance(job);
    return json({ status: job.status, done: job.results.length, total: job.items.length, results: job.results });
  }
  if (url.endsWith("/v1/jobs") && method === "POST") {
    const items = body.items as FakeJob["items"];
    const jobId = crypto.randomUUID();
    fake.posts.push({ kind: String(body.kind), ids: items.map((i) => i.id) });
    fake.jobs.set(jobId, { kind: String(body.kind), items, results: [], status: "running", perPoll: fake.defaultPerPoll, polls: 0 });
    return json({ jobId });
  }
  throw new Error(`unexpected fetch in test: ${method} ${url}`);
}) as typeof fetch;

const jobFor = (kind: string, firstId: string) =>
  [...fake.jobs.values()].find((j) => j.kind === kind && j.items[0]?.id === firstId);

// --- the checks -----------------------------------------------------------------

/** One scenario; a throw inside it is a failure of that scenario, not of the run. */
async function scenario(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`  FAIL: [${name}] threw: ${e instanceof Error ? e.message : String(e)}`);
    failures++;
  }
}

async function main(): Promise<void> {
  const { db } = await import("@/lib/db");
  const dm = await import("@/lib/backlinks/domainMetrics");
  const verify = await import("@/lib/backlinks/verify");
  type DomainEntity = import("@/lib/backlinks/types").DomainEntity;
  type LinkEntity = import("@/lib/backlinks/types").LinkEntity;
  const domain = (host: string, projectId: string) =>
    ({ id: crypto.randomUUID(), projectId, domainKey: host, displayHost: host }) as unknown as DomainEntity;
  const page = (key: string, projectId: string) =>
    ({
      id: crypto.randomUUID(),
      projectId,
      sourceUrlKey: key,
      displayUrl: `https://${key}`,
      targetUrlKey: "client.example/",
      computedAt: 1,
    }) as unknown as LinkEntity;

  // [A] ------------------------------------------------------------------------
  console.log("\n[A] a traffic run buys only what the confirmed estimate counted");
  await scenario("A", async () => {
    const before = ["a1.com", "a2.com", "a3.com"].map((h) => domain(h, "pA"));
    const est = await dm.estimateDomainTraffic("pA", before);
    eq(est.hosts, ["a1.com", "a2.com", "a3.com"], "the estimate names the exact domains it counted");
    eq(est.estUnits, 30, "and prices them: 3 × 10 units");
    // An import finishes while the confirm panel is open: three more domains.
    const after = [...before, ...["a4.com", "a5.com", "a6.com"].map((h) => domain(h, "pA"))];
    const posts = fake.posts.length;
    const res = await dm.runDomainTraffic("pA", after, undefined, { only: new Set(est.hosts) });
    eq(fake.posts.slice(posts).map((p) => p.ids), [["a1.com", "a2.com", "a3.com"]], "the job sent to Ahrefs holds only the 3 confirmed domains");
    eq({ checked: res.checked, notConfirmed: res.notConfirmed }, { checked: 3, notConfirmed: 3 }, "3 bought, and the 3 that arrived later are reported, not bought");
    const again = await dm.estimateDomainTraffic("pA", after);
    eq(again.hosts, ["a4.com", "a5.com", "a6.com"], "a re-estimate offers exactly the new ones");
  });

  // [B] + [C] ------------------------------------------------------------------
  console.log("\n[B] Stop is per kind, and a check started after it cannot undo it");
  console.log("[C] a running traffic check is visible to a view that did not start it");
  await scenario("B", async () => {
    fake.defaultPerPoll = 0; // jobs stall until a check lets them move
    const t = dm.runDomainTraffic("pB", ["t1.com", "t2.com", "t3.com"].map((h) => domain(h, "pB")));
    const tDone = t.then(
      () => "",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    await until(() => !!jobFor("domain-traffic", "t1.com")?.polls, "the traffic job to be polled");
    const runs = dm.activeTrafficRuns("pB");
    eq(runs.length, 1, "[C] the running check is listed for the project");
    assert(/Checking traffic/.test(runs[0]?.msg ?? ""), `[C] with its progress line (${runs[0]?.msg})`);

    const d1 = dm.checkDomainRatingFree("pB", ["d1.com", "d2.com"].map((h) => domain(h, "pB")));
    await until(() => !!jobFor("domain-dr-free", "d1.com")?.polls, "the first DR job to be polled");

    dm.stopDomainMetricsJobs("traffic");
    assert(dm.activeTrafficRuns("pB")[0]?.stopping === true, "[C] the listed run shows it is stopping");
    // The old flag was cleared right here, by the next check's start.
    fake.defaultPerPoll = Number.POSITIVE_INFINITY;
    const d2 = dm.checkDomainRatingFree("pB", ["e1.com"].map((h) => domain(h, "pB")));
    jobFor("domain-dr-free", "d1.com")!.perPoll = Number.POSITIVE_INFINITY;

    const tMsg = await tDone;
    assert(/Stopped on request/.test(tMsg), `the traffic check still stopped (${tMsg || "it finished instead"})`);
    const [r1, r2] = await Promise.all([d1, d2]);
    eq(r1.checked, 2, "the DR check that was already running was not stopped by the traffic Stop");
    eq(r2.checked, 1, "and the one started after the Stop ran normally");
    eq(dm.activeTrafficRuns("pB").length, 0, "[C] a finished check is no longer listed");
    localStorage.removeItem("ranklens:ahrefs-pending-jobs");
  });
  await scenario("B2", async () => {
    // Stopped while its candidates are still being worked out: nothing is sent.
    const posts = fake.posts.length;
    const run = dm.runDomainTraffic("pB2", ["s1.com", "s2.com"].map((h) => domain(h, "pB2")));
    dm.stopDomainMetricsJobs("traffic");
    const msg = await run.then(
      () => "",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    assert(/before anything was bought/.test(msg), `a Stop before the job is sent ends it there (${msg})`);
    eq(fake.posts.length, posts, "and no job was sent, so nothing was billed");
  });

  // [D] ------------------------------------------------------------------------
  console.log("\n[D] one paid index check per client at a time");
  await scenario("D", async () => {
    const entities = ["blog.one/a", "blog.one/b", "blog.one/c"].map((k) => page(k, "pD"));
    fake.defaultPerPoll = 0;
    const v1 = verify.verifyLinks("pD", entities, "index");
    await until(() => !!jobFor("index-check", "blog.one/a")?.polls, "the first index job to be polled");
    const posts = fake.posts.length;

    const est = await verify.estimateVerify("pD", entities, "index");
    eq(est.running, true, "an estimate made meanwhile says a check is already running");
    const second = await verify.verifyLinks("pD", entities, "index").then(
      () => "",
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    assert(/already running/.test(second), `a second run is refused (${second || "it ran"})`);
    eq(fake.posts.length, posts, "and sent nothing — the same pages are not bought twice");

    jobFor("index-check", "blog.one/a")!.perPoll = Number.POSITIVE_INFINITY;
    fake.defaultPerPoll = Number.POSITIVE_INFINITY;
    const r1 = await v1;
    eq(r1.checked, 3, "the first run finishes and saves its 3 pages");
    const r3 = await verify.verifyLinks("pD", entities, "index");
    eq({ checked: r3.checked, posts: fake.posts.length - posts }, { checked: 0, posts: 0 }, "a later run finds them checked and buys nothing");
    const est2 = await verify.estimateVerify("pD", entities, "index");
    eq(est2.running, false, "and nothing is reported as running any more");
  });

  // [E] ------------------------------------------------------------------------
  console.log("\n[E] an index run checks only the pages the confirmed estimate counted");
  await scenario("E", async () => {
    const before = ["site.two/a", "site.two/b"].map((k) => page(k, "pE"));
    const est = await verify.estimateVerify("pE", before, "index");
    eq(est.pageKeys, ["site.two/a", "site.two/b"], "the estimate names the exact pages it counted");
    const after = [...before, ...["site.two/c", "site.two/d"].map((k) => page(k, "pE"))];
    const posts = fake.posts.length;
    const res = await verify.verifyLinks("pE", after, "index", undefined, { only: new Set(est.pageKeys) });
    eq(fake.posts.slice(posts).map((p) => p.ids), [["site.two/a", "site.two/b"]], "the job sent holds only the 2 confirmed pages");
    eq(res.checked, 2, "2 checked, not 4");
  });

  // [F] ------------------------------------------------------------------------
  console.log("\n[F] collecting paid results keeps pages the bar no longer lists");
  await scenario("F", async () => {
    const x1 = page("blog.three/x1", "pF");
    const x2 = page("blog.three/x2", "pF");
    await db.linkEntity.bulkPut([x1, x2]);
    // x2 was paid for, then an import moved it out of "crawler-only".
    fake.collectResults = [
      { id: "t1", pageUrl: "https://blog.three/x1", checkedAt: Date.now(), status: "indexed", queriesUsed: 1 },
      { id: "t2", pageUrl: "https://blog.three/x2", checkedAt: Date.now(), status: "not_found", queriesUsed: 1 },
      { id: "t3", pageUrl: "https://someone-else.example/p", checkedAt: Date.now(), status: "indexed", queriesUsed: 1 },
    ];
    const res = await verify.collectPaidResults("pF", [x1]);
    eq({ applied: res.applied, skipped: res.skipped }, { applied: 2, skipped: 1 }, "both of this client's pages are saved; only the other client's result is skipped");
    const saved = (await db.verificationResult.where("projectId").equals("pF").toArray()).map((r) => r.subjectKey).sort();
    eq(saved, ["blog.three/x1", "blog.three/x2"], "under the right pages");
  });
}

main()
  .then(() => {
    if (failures) {
      console.error(`\n${failures} check(s) FAILED`);
      process.exit(1);
    }
    console.log("\nall checks passed");
    process.exit(0);
  })
  .catch((e) => {
    console.error("FATAL", e);
    console.error(`\n${failures + 1} FAILURE(S)`);
    process.exit(1);
  });
