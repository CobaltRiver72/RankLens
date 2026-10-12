// Regression checks for the Link Marketplace / paid-lookup fixes (H1–H5, M1–M8,
// L1, L3, L4, L6–L9, L11–L13 of the marketplace audit).
//
// SAFETY: nothing here reads or writes the real vault, and no packet leaves the
// process. IndexedDB is fake-indexeddb (this process's heap), localStorage is an
// in-memory map, and globalThis.fetch is an in-process fake companion that
// throws on any URL it doesn't serve. The "API keys" are literal placeholder
// strings; LinkDetective and Ahrefs are never called.
//
// What is NOT covered here, because it lives inside React components with no
// DOM in this runner: the module-level run store and nav guard (M1), the
// sheet's live vendor read (H5's view half), the loaded-rows gate on the plan
// (L3), the keyed metrics section (L8), the notes flush (L11) and Add vendor's
// atomic insert (L12). Their data-layer halves are covered where they have one.
//
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/marketplace_fixes_check.ts
import "fake-indexeddb/auto";
import { domainToUnicode } from "node:url";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
function brief(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 240 ? `${s.slice(0, 240)}… (${s.length} chars)` : s;
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${brief(actual)}, expected ${brief(expected)})`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAY = 86_400_000;

// --- browser globals the app code expects -----------------------------------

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
(globalThis as { localStorage?: Storage }).localStorage = memStorage();
(globalThis as { sessionStorage?: Storage }).sessionStorage = memStorage();
localStorage.setItem(
  "ranklens:verify",
  JSON.stringify({
    provider: "none",
    companionUrl: "/api/companion",
    ahrefsApiKey: "test-key-not-a-real-credential",
    linkDetectiveApiKey: "test-token-not-a-real-credential",
  }),
);

// --- the fake companion -------------------------------------------------------

interface FakeJob {
  kind: string;
  items: { id: string; domain: string }[];
  results: Record<string, unknown>[];
  status: "running" | "done" | "error";
  /** Results added per GET — how a job "progresses". */
  perPoll: number;
}

const fake = {
  lookup: null as null | ((domains: string[]) => Response | Promise<Response>),
  lookupCalls: [] as string[][],
  jobs: new Map<string, FakeJob>(),
  jobPosts: 0,
  deletes: [] as string[],
  /** Upstream Ahrefs calls a job made — i.e. what would have been billed. */
  ahrefsCalls: 0,
  defaultPerPoll: Number.POSITIVE_INFINITY,
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function ldAnswer(domains: string[], price = 50): Response {
  return json({
    results: domains.map((d) => ({ domain: d, price, dr: 70, organicTraffic: 7000 })),
    notFound: [],
    count: domains.length,
    quota: { used: 1, limit: 100000, remaining: 99000, period: "month" },
  });
}

function advance(job: FakeJob): void {
  if (job.status !== "running") return;
  const n = Math.min(job.perPoll, job.items.length - job.results.length);
  for (const it of job.items.slice(job.results.length, job.results.length + n)) {
    fake.ahrefsCalls += 1;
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
  if (job.results.length >= job.items.length) job.status = "done";
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (url.endsWith("/v1/linkdetective/lookup")) {
    const domains = body.domains as string[];
    fake.lookupCalls.push(domains);
    if (!fake.lookup) throw new Error("no LinkDetective handler set for this test");
    return fake.lookup(domains);
  }
  const jobMatch = /\/v1\/jobs\/([^/?]+)$/.exec(url);
  if (jobMatch) {
    const id = decodeURIComponent(jobMatch[1]);
    const job = fake.jobs.get(id);
    if (!job) return json({ error: "Job not found" }, 404);
    if (method === "DELETE") {
      fake.deletes.push(id);
      fake.jobs.delete(id);
      return json({ deleted: true, aborted: job.status === "running" });
    }
    advance(job);
    return json({ status: job.status, done: job.results.length, total: job.items.length, results: job.results });
  }
  if (url.endsWith("/v1/jobs") && method === "POST") {
    fake.jobPosts += 1;
    const jobId = crypto.randomUUID();
    fake.jobs.set(jobId, {
      kind: String(body.kind),
      items: body.items as { id: string; domain: string }[],
      results: [],
      status: "running",
      perPoll: fake.defaultPerPoll,
    });
    return json({ jobId });
  }
  throw new Error(`unexpected fetch in test: ${method} ${url}`);
}) as typeof fetch;

// --- the checks -----------------------------------------------------------------

async function main(): Promise<void> {
  const { db } = await import("@/lib/db");
  const types = await import("@/lib/marketplace/types");
  const importRun = await import("@/lib/marketplace/importRun");
  const chunked = await import("@/lib/marketplace/chunkedLookup");
  const { CompanionHttpError } = await import("@/lib/backlinks/companionClient");
  const refDomains = await import("@/lib/marketplace/ahrefsRefDomains");
  const cache = await import("@/lib/metricsCache");
  const dm = await import("@/lib/backlinks/domainMetrics");
  const vm = await import("@/lib/marketplace/vendorMetrics");
  const { mergeSellerContacts } = await import("@/lib/marketplace/linkDetective");
  const { parseSheetNumber, importVendorCsv } = await import("@/lib/marketplace/importCsv");
  const { mutatedVendorKeys } = await import("@/lib/marketplace/useVendorRows");
  type LinkVendor = import("@/lib/marketplace/types").LinkVendor;
  type DomainEntity = import("@/lib/backlinks/types").DomainEntity;

  const now = Date.now();
  const vendor = (domain: string, extra: Partial<LinkVendor> = {}): LinkVendor => ({
    id: crypto.randomUUID(),
    domain,
    contacts: [],
    status: "available",
    source: "manual",
    createdAt: now,
    updatedAt: now,
    ...extra,
  });

  // [H1] ----------------------------------------------------------------------
  console.log("\n[H1] Refresh / Look up plan: never-asked is priced, answered is skipped, rejected never");
  await db.linkVendor.bulkAdd([
    vendor("never-asked.com"),
    vendor("priced.com", { minPrice: 80 }),
    vendor("asked-no-price.com", { lastLinkDetectiveCheckAt: now - DAY }),
    vendor("rejected-junk.com", { status: "rejected" }),
  ]);
  const four = ["never-asked.com", "priced.com", "asked-no-price.com", "rejected-junk.com"];
  const unforced = await importRun.planVendorRefresh(four);
  eq(unforced.queue, ["never-asked.com"], "unforced: only the vendor LinkDetective was never asked about is sent (it used to send nothing)");
  eq({ skipped: unforced.skipped, rejected: unforced.rejected }, { skipped: 3, rejected: 1 }, "the other three are skipped, one of them as rejected");
  const forced = await importRun.planVendorRefresh(four, { force: true });
  eq(forced.queue, ["never-asked.com", "priced.com", "asked-no-price.com"], "forced re-asks priced and answered ones — but never the rejected one");

  // [M2] ----------------------------------------------------------------------
  console.log("\n[M2] Look up domains never pays for a value that isn't a domain");
  const pasted = "Domain\nexample.com\nN/A\njohn@seller.com\nexample.org:443\nshop.example.net?ref=ld\n—\n12\n1.2".split(/[\s,]+/);
  const junk = await importRun.planVendorRefresh(pasted);
  eq(junk.queue, ["example.com", "example.org", "shop.example.net"], "only domain-shaped values are queued (ports and query strings folded off)");
  eq(junk.notDomains, ["Domain", "N/A", "john@seller.com", "—", "12", "1.2"], "the header, N/A, an email and numbers are reported, not sent");

  // [H2 + L1] classification ------------------------------------------------------
  console.log("\n[H2/L1] 429s from the hosted server, the spend ceiling, and gateway timeouts");
  const rl = chunked.classify(
    new CompanionHttpError("Too many requests", { status: 429, body: { ok: false, code: "rate-limited", retryAfterS: 7 } }),
  );
  eq(
    { retryable: rl.retryable, fatal: rl.fatal, rateLimited: rl.rateLimited, retryAfterMs: rl.retryAfterMs, charged: rl.mayHaveCharged },
    { retryable: true, fatal: false, rateLimited: true, retryAfterMs: 7000, charged: false },
    "the hosted limiter's 429 is retryable after its own Retry-After (it used to fail the chunk outright)",
  );
  const ceiling = chunked.classify(
    new CompanionHttpError("daily ceiling", { status: 429, code: "spend-ceiling", body: { code: "spend-ceiling" } }),
  );
  eq({ fatal: ceiling.fatal, retryable: ceiling.retryable }, { fatal: true, retryable: false }, "the spend-ceiling 429 ends the run — no wait clears a budget");
  const gateway = chunked.classify(new CompanionHttpError("Companion rejected the request (HTTP 504).", { status: 504 }));
  eq(
    { retryable: gateway.retryable, charged: gateway.mayHaveCharged },
    { retryable: false, charged: true },
    "a proxy's non-JSON 504 is 'may have charged' and never auto-retried (L1)",
  );
  const companion502 = chunked.classify(new CompanionHttpError("LinkDetective fetch failed", { status: 502, body: { error: "x" } }));
  eq(companion502.retryable, true, "the companion's own JSON 502 is still retried as before");

  console.log("\n[H2] a run against the hosted limiter finishes every chunk");
  {
    const buckets = { start: 0, n: 0 };
    const WINDOW = 1500;
    const MAX = 2;
    fake.lookup = (domains) => {
      const t = Date.now();
      if (!buckets.start || t - buckets.start > WINDOW) Object.assign(buckets, { start: t, n: 0 });
      buckets.n += 1;
      if (buckets.n > MAX) {
        const wait = buckets.start + WINDOW - t + 20;
        return json(
          { ok: false, code: "rate-limited", error: "Too many lookups — slow down", retryAfterS: Math.ceil(wait / 1000), retryAfterMs: wait },
          429,
          { "Retry-After": String(Math.ceil(wait / 1000)) },
        );
      }
      return ldAnswer(domains);
    };
    fake.lookupCalls = [];
    const q = Array.from({ length: 400 }, (_, i) => `limited-${i}.com`);
    const t0 = Date.now();
    const res = await importRun.startVendorRefresh({ label: "limiter", queue: q });
    eq({ failed: res.failed.length, delivered: res.domainsDelivered, status: res.status }, { failed: 0, delivered: 400, status: "done" }, "no chunk is failed by the limiter — all 400 answered");
    console.log(`     (${Math.round((Date.now() - t0) / 100) / 10}s — chunks spaced out after the first refusal)`);
  }

  console.log("\n[H2] a Retry-After longer than any backoff pauses the run instead of failing chunks");
  {
    fake.lookup = () => json({ ok: false, code: "rate-limited", error: "quota window", retryAfterS: 3600, retryAfterMs: 3_600_000 }, 429);
    const q = Array.from({ length: 300 }, (_, i) => `paused-${i}.com`);
    fake.lookupCalls = [];
    const res = await importRun.startVendorRefresh({ label: "pause", queue: q });
    eq(
      { status: res.status, failed: res.failed.length, attempted: res.domainsAttempted, calls: fake.lookupCalls.length },
      { status: "paused", failed: 0, attempted: 0, calls: 1 },
      "paused after ONE refused call, cursor not advanced, nothing marked failed",
    );
    assert(!!res.pausedReason && /wait/.test(res.pausedReason), `the pause says why (${res.pausedReason})`);
    const rec = await db.marketplaceImportRun.get(res.runId);
    eq({ status: rec?.status, cursor: rec?.cursor }, { status: "paused", cursor: 0 }, "the record is resumable from the very first chunk");
  }

  // [H4] ----------------------------------------------------------------------
  console.log("\n[H4] one pricing run at a time, and nothing another run answered is bought again");
  {
    fake.lookup = async (domains) => {
      await sleep(150);
      return ldAnswer(domains);
    };
    const a = importRun.startVendorRefresh({ label: "run A", queue: Array.from({ length: 200 }, (_, i) => `a-${i}.com`) });
    let second = "";
    try {
      await importRun.startVendorRefresh({ label: "run B", queue: ["b-0.com"] });
    } catch (e) {
      second = e instanceof Error ? e.message : String(e);
    }
    assert(/already going/.test(second), `a second run is refused while one is going (${second || "it started"})`);
    await a;

    const qs = Array.from({ length: 300 }, (_, i) => `overlap-${i}.com`);
    await db.linkVendor.bulkAdd(qs.map((d) => vendor(d)));
    let stamped = false;
    fake.lookupCalls = [];
    fake.lookup = async (domains) => {
      if (!stamped) {
        // Another tab's run answers the third chunk's domains while this one is on its first.
        stamped = true;
        await db.linkVendor.where("domain").anyOf(qs.slice(200)).modify({ lastLinkDetectiveCheckAt: Date.now() });
      }
      return ldAnswer(domains);
    };
    const res = await importRun.startVendorRefresh({ label: "overlap", queue: qs });
    const sent = fake.lookupCalls.flat();
    eq(
      { sent: sent.length, skipped: res.skippedAlreadyAnswered, status: res.status },
      { sent: 200, skipped: 100, status: "done" },
      "the 100 domains answered elsewhere after approval were never sent (spend only ever goes down)",
    );
  }

  // [L13] ---------------------------------------------------------------------
  console.log("\n[L13] a batch on the wire when the tab died is not silently re-bought on resume");
  {
    const q = Array.from({ length: 200 }, (_, i) => `wire-${i}.com`);
    const rec = {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      status: "running" as const,
      heartbeatAt: now - 10 * 60_000, // stale: the tab is gone
      sourceFile: "crashed.csv",
      tags: [],
      pricingQueue: q,
      cursor: 100,
      pricedCount: 100,
      noPricingCount: 0,
      deliveredCount: 100,
      failed: [],
      chunkMsSamples: [],
      inFlight: { from: 100, to: 200, domains: q.slice(100), sentAt: now - 10 * 60_000 },
    };
    await db.marketplaceImportRun.put(rec);
    fake.lookupCalls = [];
    fake.lookup = (domains) => ldAnswer(domains);
    const res = await importRun.resumePricingRun(rec.id);
    eq(fake.lookupCalls.length, 0, "the in-flight batch was NOT sent again");
    eq(
      res.failed.map((f) => ({ mayHaveCharged: f.mayHaveCharged, n: f.missingDomains?.length })),
      [{ mayHaveCharged: true, n: 100 }],
      "it is reported as a failed, may-have-charged batch — retryable on purpose, never by accident",
    );
  }

  // [H3] ----------------------------------------------------------------------
  console.log("\n[H3] paid Ahrefs jobs: banked every poll, stoppable, and re-attached after a reload");
  const entity = (host: string) =>
    ({ id: crypto.randomUUID(), projectId: "p1", domainKey: host, displayHost: host }) as unknown as DomainEntity;
  {
    fake.defaultPerPoll = 2;
    fake.deletes = [];
    const hosts = Array.from({ length: 10 }, (_, i) => `sweep-${i}.com`);
    const before = fake.ahrefsCalls;
    const run = dm.runDomainTraffic("p1", hosts.map(entity));
    await sleep(700);
    const midway = await db.domainMetricsResult.where("host").anyOf(hosts).count();
    assert(midway >= 2, `results are in the log while the job is still running (${midway} after the first poll)`);
    await sleep(1800); // past the second poll
    dm.stopDomainMetricsJobs();
    let stopMsg = "";
    try {
      await run;
    } catch (e) {
      stopMsg = e instanceof Error ? e.message : String(e);
    }
    assert(/Stopped on request/.test(stopMsg), `Stop ends the run with what was paid for (${stopMsg})`);
    eq(fake.deletes.length, 1, "the companion was told to stop the job");
    const banked = await db.domainMetricsResult.where("host").anyOf(hosts).count();
    eq(banked, fake.ahrefsCalls - before, "every result the job produced is banked — nothing paid for is lost");
    assert(fake.ahrefsCalls - before < hosts.length, `the job stopped early (${fake.ahrefsCalls - before} of ${hosts.length} bought)`);
    eq(localStorage.getItem("ranklens:ahrefs-pending-jobs"), null, "a finished (stopped) job leaves no pending record");
    fake.defaultPerPoll = Number.POSITIVE_INFINITY;
  }
  {
    // As if a previous tab had POSTed three jobs and then been closed.
    const mk = (id: string) => ({ id, domain: id, domainKey: id, host: id });
    fake.jobs.set("j-done", {
      kind: "domain-traffic",
      items: [mk("done-a.com"), mk("done-b.com")],
      results: [],
      status: "running",
      perPoll: Number.POSITIVE_INFINITY,
    });
    fake.jobs.set("j-running", {
      kind: "domain-traffic",
      items: [mk("run-a.com"), mk("run-b.com"), mk("run-c.com")],
      results: [],
      status: "running",
      perPoll: 0,
    });
    advance(fake.jobs.get("j-done")!);
    const running = fake.jobs.get("j-running")!;
    running.perPoll = 1;
    advance(running); // run-a.com answered; run-b/run-c still being bought
    running.perPoll = 0;
    const pendingJobs = [
      { jobId: "j-done", kind: "traffic", projectId: "p1", startedAt: now, items: [mk("done-a.com"), mk("done-b.com")] },
      { jobId: "j-running", kind: "traffic", projectId: "p1", startedAt: now, items: [mk("run-a.com"), mk("run-b.com"), mk("run-c.com")] },
      { jobId: "j-gone", kind: "traffic", projectId: "p1", startedAt: now, items: [mk("gone-a.com")] },
    ];
    localStorage.setItem("ranklens:ahrefs-pending-jobs", JSON.stringify(pendingJobs));
    const posts = fake.jobPosts;
    const est = await dm.estimateDomainTraffic(
      "p1",
      ["done-a.com", "done-b.com", "run-a.com", "run-b.com", "run-c.com", "gone-a.com", "fresh-x.com"].map(entity),
    );
    eq(
      { cachedFresh: est.cachedFresh, inFlight: est.inFlight, toCheck: est.toCheck, estUnits: est.estUnits },
      { cachedFresh: 3, inFlight: 2, toCheck: 2, estUnits: 20 },
      "the finished job's 2 results and the running job's 1 are banked and reused; its 2 unfinished hosts are not re-bought",
    );
    assert((est.notices ?? []).some((n) => /no longer has it/.test(n)), "the job the companion lost is reported in plain words");
    eq(fake.jobPosts, posts, "re-attaching bought nothing");
    const left = JSON.parse(localStorage.getItem("ranklens:ahrefs-pending-jobs") ?? "[]").map((j: { jobId: string }) => j.jobId);
    eq(left, ["j-running"], "only the still-running job keeps its record");
    localStorage.removeItem("ranklens:ahrefs-pending-jobs");
  }

  // [M7] ----------------------------------------------------------------------
  console.log("\n[M7] two clicks on one vendor's paid check make one call");
  {
    const v = vendor("dedupe-check.com");
    await db.linkVendor.add(v);
    const posts = fake.jobPosts;
    const [r1, r2] = await Promise.all([vm.checkVendorTraffic(v), vm.checkVendorTraffic(v)]);
    eq(fake.jobPosts - posts, 1, "one Ahrefs job for two concurrent clicks");
    eq(
      [r1.outcome, r1.unitsSpent, r2.outcome, r2.unitsSpent],
      ["live", 10, "cache", 0],
      "the second click joins the first and reports nothing spent",
    );
  }

  // [M3 + M4] -------------------------------------------------------------------
  console.log("\n[M3/M4] an older export can't roll numbers back, and only Backlinks hosts are mirrored");
  {
    const sept = new Date(2026, 8, 1).getTime();
    await db.domainEntity.add({
      id: crypto.randomUUID(),
      projectId: "p1",
      domainKey: "backlink-host.com",
      displayHost: "backlink-host.com",
      bucket: "x",
      computedAt: 0,
    } as unknown as DomainEntity);
    await db.linkVendor.bulkAdd([
      vendor("backlink-host.com", { importDomainRating: 58, importMetricsAt: sept, minPrice: 90 }),
      vendor("vendor-only.com", { minPrice: 40 }),
    ]);
    await cache.appendMetricResults([
      { domainKey: "backlink-host.com", host: "backlink-host.com", kind: "dr-free", source: "live", checkedAt: now - 3 * DAY, method: "test", domainRating: 55 },
    ]);
    const filename = "competitor.com-refdomains-subdomains_2026-01-05_10-00-00.csv";
    const parsed = refDomains.parseRefDomainsCsv(
      "#,Domain,DR,Traffic \r\n1,backlink-host.com,31,900\r\n2,vendor-only.com,20,300\r\n",
      filename,
    );
    const plan = refDomains.classifyImport(parsed.rows, await db.linkVendor.toArray(), { skipPricing: true });
    const res = await importRun.startImport({ filename, scannedAt: parsed.scannedAt, rows: parsed.rows, plan, tags: [] });
    const bh = (await db.linkVendor.where("domain").equals("backlink-host.com").first())!;
    const vo = (await db.linkVendor.where("domain").equals("vendor-only.com").first())!;
    eq(bh.importDomainRating, 58, "the January file does not replace the September figure");
    eq({ dr: vo.importDomainRating, at: vo.importMetricsAt }, { dr: 20, at: parsed.scannedAt }, "it still fills a vendor with nothing dated on file, stamped as of the export");
    const mirrored = (await db.domainMetricsResult.toArray()).filter((r) => r.method === `import:${filename}`);
    eq(
      mirrored.map((r) => [r.host, r.kind, r.checkedAt === parsed.scannedAt]).sort(),
      [["backlink-host.com", "dr-free", true], ["backlink-host.com", "traffic", true]],
      "only the host Backlinks can show is mirrored, dated as of the export (M4, M3)",
    );
    eq(res.metrics.metricRowsLogged, 2, "the import reports exactly those two rows");
    const best = cache.bestCachedMetric(await cache.readMetricsCache(["backlink-host.com"]), "backlink-host.com", "dr-free");
    eq(best?.value, 55, "the 3-day-old live check still beats the January export");
  }

  // [M5] ----------------------------------------------------------------------
  console.log("\n[M5] price-sheet numbers, and a domain named on several rows");
  eq(
    ["$1,200", "1.2K", "3M", "1 200", "12,5", "€150", "150 USD", "—", "N/A", "-5", "0"].map(parseSheetNumber),
    [1200, 1200, 3000000, 1200, 12.5, 150, 150, undefined, undefined, undefined, 0],
    "no partial reads: currency, K/M suffixes, spaced thousands and decimal commas all parse; junk is blank",
  );
  {
    const csv = 'Domain,Min Price,Seller contact\nseller-site.com,"$1,200",a@x.com\nseller-site.com,,b@y.com\nseller-site.com,,c@z.com\n=HYPERLINK("x"),5,d@q.com\n';
    const r = await importVendorCsv(new File([csv], "sheet.csv"));
    const v = (await db.linkVendor.where("domain").equals("seller-site.com").first())!;
    eq({ added: r.added, skipped: r.skipped }, { added: 1, skipped: 1 }, "one vendor added; a formula in the domain column is skipped, not stored");
    eq({ price: v.minPrice, contacts: v.contacts.map((c) => c.email) }, { price: 1200, contacts: ["a@x.com", "b@y.com", "c@z.com"] }, "every row's contact survives");
    await importVendorCsv(new File(["Domain,Seller contact\nseller-site.com,A@X.com\n"], "again.csv"));
    const again = (await db.linkVendor.where("domain").equals("seller-site.com").first())!;
    eq(again.contacts.length, 3, "a case-variant email isn't added a second time");
  }
  {
    // #59: a plain "Price" column is the price; "€90" is 90 euros, not dollars
    await importVendorCsv(new File(["Domain,Price\neuro-site.com,€90\nplain-site.com,40\n"], "prices.csv"));
    const eu = (await db.linkVendor.where("domain").equals("euro-site.com").first())!;
    const plain = (await db.linkVendor.where("domain").equals("plain-site.com").first())!;
    eq({ price: eu.minPrice, cur: eu.priceCurrency }, { price: 90, cur: "EUR" }, "a Price column is read, with its currency");
    eq({ price: plain.minPrice, cur: plain.priceCurrency }, { price: 40, cur: undefined }, "no sign: dollars, as before");
  }

  // [M6] ----------------------------------------------------------------------
  console.log("\n[M6] UTF-16 Ahrefs exports decode");
  {
    const text = "#\tDomain\tDR\tTraffic \r\n1\tautomoli.com\t55\t1234\r\n";
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    eq(refDomains.parseRefDomainsCsv(refDomains.decodeCsvBytes(le), "x.csv").rows, [{ domain: "automoli.com", dr: 55, organicTraffic: 1234 }], "UTF-16LE with a BOM, tab-separated");
    eq(refDomains.parseRefDomainsCsv(refDomains.decodeCsvBytes(Buffer.from(text, "utf16le")), "x.csv").rows.length, 1, "BOM-less UTF-16LE");
    const u8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Domain,DR\nautomoli.com,55\n")]);
    eq(refDomains.parseRefDomainsCsv(refDomains.decodeCsvBytes(u8), "x.csv").rows.length, 1, "UTF-8 with a BOM still reads");
    eq(await refDomains.readCsvFile(new Blob([le])), refDomains.decodeCsvBytes(le), "readCsvFile uses the same decoding");
  }

  // [M8] ----------------------------------------------------------------------
  console.log("\n[M8] seller contacts don't pile up");
  {
    const sellers = [{ name: "Outreach Freaks", email: null, websiteUrl: null }, { name: "John", email: "John@Seller.com" }];
    let c = mergeSellerContacts([], sellers);
    c = mergeSellerContacts(c, [{ name: "Outreach Freaks", email: null, websiteUrl: null }, { name: "John", email: "john@seller.com" }]);
    c = mergeSellerContacts(c, sellers);
    eq(c.length, 2, "three lookups of the same two sellers leave two contacts (was five)");
    const withheld = mergeSellerContacts([{ id: "1", label: "John", email: "john@seller.com" }], [{ name: "John", email: null }]);
    eq(withheld.map((x) => x.email), ["john@seller.com"], "a response that withholds the email doesn't erase the one on file");
  }

  // [L4] ----------------------------------------------------------------------
  console.log("\n[L4] a retry keeps its source run's DR/Traffic precedence");
  {
    await db.linkVendor.bulkAdd([vendor("gapfill.com", { importDomainRating: 40 }), vendor("refresh.com", { importDomainRating: 40 })]);
    fake.lookup = (domains) => ldAnswer(domains); // answers DR 70
    const retry = await importRun.startVendorRefresh({ label: "retry", queue: ["gapfill.com"], incomingMetricsWin: false });
    const refresh = await importRun.startVendorRefresh({ label: "refresh", queue: ["refresh.com"] });
    const g = (await db.linkVendor.where("domain").equals("gapfill.com").first())!;
    const r = (await db.linkVendor.where("domain").equals("refresh.com").first())!;
    eq([g.importDomainRating, retry.incomingMetricsWin], [40, false], "a retry of a file import only fills gaps");
    eq([r.importDomainRating, refresh.incomingMetricsWin], [70, true], "a Refresh still takes LinkDetective's answer");
  }

  // [L6] ----------------------------------------------------------------------
  console.log("\n[L6] one host fold, IDNs keyed in punycode, old Unicode rows still found");
  {
    eq(cache.metricsHost("MÜNCHEN.de"), "xn--mnchen-3ya.de", "an IDN is keyed in punycode, like Backlinks' canonical keys");
    eq(cache.metricsHost("https://www.münchen.de/path?x=1"), "xn--mnchen-3ya.de", "…from any shape of input");
    for (const d of ["амикс.рф", "防犯フィルム.tokyo", "bañonysanchez.com", "münchen.de"]) {
      const ascii = cache.metricsHost(d);
      eq(cache.unicodeHost(ascii), domainToUnicode(ascii), `punycode decodes back exactly (${d})`);
    }
    eq(refDomains.normalizeVendorDomain("Example.com.:443"), "example.com", "the vendor fold is the cache key: port and trailing dot gone");
    eq(cache.hostAliases("xn--mnchen-3ya.de"), ["xn--mnchen-3ya.de", "münchen.de"], "a canonical host reads both stored spellings");

    await cache.appendMetricResults([
      { domainKey: "амикс.рф", host: "амикс.рф", kind: "traffic", source: "live", checkedAt: now - DAY, method: "legacy", orgTraffic: 321 },
    ]);
    const idnCache = await cache.readMetricsCache([cache.metricsHost("амикс.рф")]);
    assert(
      cache.isLiveFresh(idnCache.get(cache.cacheKey(cache.metricsHost("амикс.рф"), "traffic")), Date.now()),
      "a live check stored under the old Unicode spelling still stops a re-buy",
    );
    const uni = vendor("bañonysanchez.com", { minPrice: 30 });
    await db.linkVendor.add(uni);
    const synced = await cache.applyLiveMetricToVendors(cache.metricsHost("bañonysanchez.com"), {
      kind: "dr-free",
      source: "live",
      checkedAt: Date.now(),
      domainRating: 33,
    });
    eq(synced, 1, "a punycode result reaches the vendor stored in Unicode");
    const count = await db.linkVendor.count();
    const p = refDomains.parseRefDomainsCsv("Domain,DR\nbañonysanchez.com,12\n", "idn-refdomains.csv");
    const pl = refDomains.classifyImport(p.rows, await db.linkVendor.toArray(), { skipPricing: true });
    eq(pl.bucketPricedExisting, [cache.metricsHost("bañonysanchez.com")], "classified as the existing vendor");
    const im = await importRun.startImport({ filename: "idn-refdomains.csv", rows: p.rows, plan: pl, tags: [] });
    eq({ created: im.metrics.rowsCreated, updated: im.metrics.rowsUpdated, rows: await db.linkVendor.count() }, { created: 0, updated: 1, rows: count }, "the import updates the Unicode-stored row — no punycode twin");
  }

  // [L7] ----------------------------------------------------------------------
  console.log("\n[L7] the backfill never guesses a legacy check's host");
  {
    await db.domainEntity.bulkAdd([
      { id: crypto.randomUUID(), projectId: "p2", domainKey: "x.com", displayHost: "a.x.com", bucket: "x", computedAt: 0 },
      { id: crypto.randomUUID(), projectId: "p2", domainKey: "x.com", displayHost: "b.x.com", bucket: "x", computedAt: 0 },
      { id: crypto.randomUUID(), projectId: "p3", domainKey: "y.com", displayHost: "sub.y.com", bucket: "x", computedAt: 0 },
    ] as unknown as DomainEntity[]);
    const legacy = (projectId: string, domainKey: string) => ({
      id: crypto.randomUUID(),
      projectId,
      domainKey,
      kind: "dr-free" as const,
      checkedAt: now - DAY,
      method: "ahrefs:domain-rating-free",
      domainRating: 50,
    });
    const orphan = legacy("deleted-project", "mymotherlode.com");
    const ambiguous = legacy("p2", "x.com");
    const exact = legacy("p3", "y.com");
    await db.domainMetricsResult.bulkAdd([orphan, ambiguous, exact]);
    await cache.backfillMetricsHosts();
    const [o, a, e] = await db.domainMetricsResult.bulkGet([orphan.id, ambiguous.id, exact.id]);
    eq([o?.host, o?.source], [undefined, "live"], "an orphaned row gets NO host (was: its parent domain)");
    eq(a?.host, undefined, "a row two entities could be about gets no host");
    eq(e?.host, "sub.y.com", "an exact entity still stamps its exact host");
  }

  // [L9] ----------------------------------------------------------------------
  console.log("\n[L9] a one-row write is patched by key, not answered with a whole-table read");
  {
    const Dexie = (await import("dexie")).default;
    const seen: unknown[] = [];
    const onMutated = (parts: Record<string, unknown>) => seen.push(mutatedVendorKeys(parts as never));
    Dexie.on("storagemutated", onMutated);
    const one = (await db.linkVendor.where("domain").equals("priced.com").first())!;
    await db.linkVendor.update(one.id, { status: "shortlisted" });
    await sleep(50);
    assert(seen.some((k) => Array.isArray(k) && k.length === 1 && k[0] === one.id), `a star click is one key (${brief(seen)})`);
    seen.length = 0;
    await db.linkVendor.bulkAdd(Array.from({ length: 600 }, (_, i) => vendor(`bulk-${i}.com`)));
    await sleep(50);
    assert(seen.includes("all"), "a 600-row bulk write falls back to one full read");
    Dexie.on.storagemutated.unsubscribe(onMutated as never);
    eq(mutatedVendorKeys({ "idb://ranklens/linkVendor/": { from: "a", to: "z", d: 1 } } as never), "all", "a key RANGE can't be patched by key");
    eq(mutatedVendorKeys({ "idb://ranklens/domainEntity/": { from: "a", to: "a", d: 1 } } as never), null, "other tables are ignored");
  }

  // Invariant across everything above: no chunk ever exceeded the server's limit.
  const biggest = Math.max(0, ...fake.lookupCalls.map((c) => c.length));
  assert(biggest <= 100, `no LinkDetective request carried more than 100 domains (largest in the last section: ${biggest})`);
  void types;

  await db.close();
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    console.log(failures === 0 ? "\nAll marketplace fix checks passed." : `\n${failures} FAILURE(S)`);
    process.exit(failures === 0 ? 0 : 1);
  });
