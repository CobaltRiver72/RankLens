// Regression checks for the fixes applied after the two adversarial reviews of
// the shared DR/traffic cache.
//
// SAFETY, same contract as the other two test files in this folder: this only
// ever READS ~/.ranklens/vault/ranklens-vault.json, loads a COPY into
// fake-indexeddb (this process's heap, gone on exit), and verifies the vault's
// size + SHA-256 at start and end to prove it. Every row it creates is deleted
// again and the three protected row counts are asserted before and after.
//
// NO Ahrefs call is made and no packet leaves the process: globalThis.fetch is
// replaced with an in-memory fake companion, and the "API key" is the literal
// string "test-key-not-a-real-credential" — a real one is never read, stored or
// sent. The sections that prove a spend was AVOIDED run with no key at all, so
// a leak to the spend path throws instead of passing silently.
//
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/metrics_fixes_check.ts
import "fake-indexeddb/auto";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { legacyCounts, legacyVault } from "./lib/legacyVault";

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
  return s.length > 200 ? `${s.slice(0, 200)}… (${s.length} chars)` : s;
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${brief(actual)}, expected ${brief(expected)})`);
}

const DAY = 86_400_000;
const VAULT = path.join(os.homedir(), ".ranklens", "vault", "ranklens-vault.json");
const FAKE_KEY = "test-key-not-a-real-credential";

function fingerprint(p: string): string {
  const buf = fs.readFileSync(p);
  return `${buf.length}:${crypto.createHash("sha256").update(buf).digest("hex")}`;
}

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

/**
 * A fake companion, in-process.
 *
 * `drByDomain` is what "Ahrefs" answers for each host. The job route echoes back
 * the SAME id it was handed, which is the whole point of the collision test
 * below: it makes the client's id→candidate correlation the only thing deciding
 * which host an answer is filed under.
 */
const fakeCompanion = {
  drByDomain: new Map<string, number>(),
  jobs: new Map<string, { id: string; domain: string }[]>(),
  /** Every body POSTed to /v1/backlinks/sync, so the API payload can be inspected. */
  backlinkSyncs: [] as { clientId: string; rows: Record<string, unknown>[] }[],
  calls: 0,
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  fakeCompanion.calls += 1;
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

  if (url.endsWith("/v1/jobs")) {
    const jobId = crypto.randomUUID();
    fakeCompanion.jobs.set(jobId, (body.items as { id: string; domain: string }[]) ?? []);
    return jsonResponse({ jobId });
  }
  if (url.includes("/v1/jobs/")) {
    const jobId = url.split("/v1/jobs/")[1];
    const items = fakeCompanion.jobs.get(decodeURIComponent(jobId)) ?? [];
    return jsonResponse({
      status: "done",
      done: items.length,
      total: items.length,
      results: items.map((it) => ({
        id: it.id, // echoed verbatim — exactly what the real companion does
        domain: it.domain,
        kind: "dr-free",
        checkedAt: Date.now(),
        unitsUsed: 0,
        domainRating: fakeCompanion.drByDomain.get(it.domain) ?? 0,
      })),
    });
  }
  if (url.endsWith("/v1/backlinks/sync")) {
    fakeCompanion.backlinkSyncs.push(body as { clientId: string; rows: Record<string, unknown>[] });
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ ok: true });
}) as typeof fetch;

async function main(): Promise<void> {
  if (!fs.existsSync(VAULT)) {
    console.log("No vault snapshot on this machine — skipping.");
    return;
  }
  const before = fingerprint(VAULT);
  // The vault as it was before the v9 backfill, rebuilt from today's (see
  // lib/legacyVault.ts): [2] needs un-backfilled rows, and every count below
  // comes from it rather than from a copy frozen in time.
  const vault = legacyVault(JSON.parse(fs.readFileSync(VAULT, "utf8")));
  const N = legacyCounts(vault);

  const { db } = await import("@/lib/db");
  await db.open();
  for (const [name, rows] of Object.entries(vault)) {
    if (!Array.isArray(rows) || rows.length === 0) continue;
    if (!db.tables.some((t) => t.name === name)) continue;
    await db.table(name).bulkPut(rows);
  }

  const counts = async () => ({
    linkVendor: await db.linkVendor.count(),
    domainMetricsResult: await db.domainMetricsResult.count(),
    domainEntity: await db.domainEntity.count(),
  });
  const countsBefore = await counts();
  eq(countsBefore, N, `BEFORE row counts are the rebuilt vault's (${N.linkVendor} vendors, ${N.domainMetricsResult} metric rows, ${N.domainEntity} entities)`);
  const metricIdsBefore = new Set((await db.domainMetricsResult.toArray()).map((r) => r.id));

  const {
    appendMetricResults,
    backfillMetricsHosts,
    bestLiveObservation,
    cacheKey,
    isObservationFresh,
    metricsHost,
    readMetricsCache,
    unstampedRowsForDomain,
    vendorLiveObservation,
  } = await import("@/lib/metricsCache");
  const { latestDomainMetrics, checkDomainRatingFree } = await import("@/lib/backlinks/domainMetrics");
  const { checkVendorTraffic, vendorMetricFreshness } = await import("@/lib/marketplace/vendorMetrics");
  const { domainKeys } = await import("@/lib/backlinks/canonical");

  /** Everything we create, so section 8 can prove it all went away again. */
  const cleanup: (() => Promise<unknown>)[] = [];
  const now = Date.now();

  // ==========================================================================
  // 1. THE COLLISION. Two hosts under ONE registrable domain, checked in one
  //    sweep. Each answer must land under the host it is about.
  //
  //    This is the bug the fix removes: candidates were keyed by host but
  //    LABELLED with domainKey, so both of these carried id "collide-test.example",
  //    the id→candidate map collapsed to one entry, and both DRs were written
  //    under whichever host survived — a paid-for number attached to a domain it
  //    is not about, then denormalised onto a marketplace vendor with that host.
  // ==========================================================================
  console.log("\n[1] two hosts sharing a registrable domain do not collide (the HIGH finding)");
  const projectId = "test-project-" + crypto.randomUUID();
  const parent = "collide-test.example";
  const hostA = `money.${parent}`;
  const hostB = `news.${parent}`;
  fakeCompanion.drByDomain.set(hostA, 12);
  fakeCompanion.drByDomain.set(hostB, 78);

  const entityIds = [crypto.randomUUID(), crypto.randomUUID()];
  await db.domainEntity.bulkAdd([
    {
      id: entityIds[0],
      projectId,
      domainKey: parent, // SAME registrable domain for both…
      regDomain: parent,
      displayHost: hostA, // …DIFFERENT exact hosts
      inGsc: false,
      inAhrefs: true,
      inSemrush: false,
      inMangools: false,
      linkCount: 1,
      followedLinkCount: 1,
      nofollowLinkCount: 0,
      bucket: "confirmed",
      confidence: "high",
      computedAt: now,
    },
    {
      id: entityIds[1],
      projectId,
      domainKey: parent,
      regDomain: parent,
      displayHost: hostB,
      inGsc: false,
      inAhrefs: true,
      inSemrush: false,
      inMangools: false,
      linkCount: 1,
      followedLinkCount: 1,
      nofollowLinkCount: 0,
      bucket: "confirmed",
      confidence: "high",
      computedAt: now,
    },
  ] as never);
  cleanup.push(() => db.domainEntity.bulkDelete(entityIds));

  localStorage.setItem("ranklens:verify", JSON.stringify({ companionUrl: "http://127.0.0.1:7878", ahrefsApiKey: FAKE_KEY }));
  const entities = await db.domainEntity.bulkGet(entityIds);
  const run = await checkDomainRatingFree(projectId, entities.filter(Boolean) as never[]);
  eq(run.checked, 2, "both hosts were checked (they are not deduped into one)");

  const rowA = (await db.domainMetricsResult.where("host").equals(hostA).toArray())[0];
  const rowB = (await db.domainMetricsResult.where("host").equals(hostB).toArray())[0];
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").anyOf([hostA, hostB]).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });
  eq(rowA?.domainRating, 12, `${hostA} stored the DR Ahrefs gave for ${hostA}`);
  eq(rowB?.domainRating, 78, `${hostB} stored the DR Ahrefs gave for ${hostB}`);
  eq(rowA?.domainKey, parent, "…and domainKey still carries the registrable roll-up (provenance kept)");
  eq(rowB?.domainKey, parent, "…for the second host too");
  eq(
    (await db.domainMetricsResult.where("host").anyOf([hostA, hostB]).toArray()).length,
    2,
    "exactly two rows were written — neither answer overwrote or displaced the other",
  );

  // ==========================================================================
  // 2. PRE-v9 ROWS STAY VISIBLE. Every one of this user's pre-v9 checks carries
  //    no `host`, so a host-keyed read cannot see them. They must still show in
  //    the sidebar — history that reads as deleted is the failure mode this
  //    database has already lived through once — while never counting as fresh,
  //    because an unsourced row is not proof anything was paid for.
  // ==========================================================================
  console.log("\n[2] pre-v9 rows are shown but never treated as fresh (no backfill run)");
  // A Domain Rating row, and the NEWEST answered one for its domain: that is
  // the row the sidebar shows (latestDomainMetrics prefers the newest check that
  // carries an answer). The first unstamped row found can be a traffic check, or
  // an older check of a domain that has been re-checked since.
  const answeredDr = (r: { kind: string; error?: string; domainRating?: number }) =>
    r.kind === "dr-free" && !r.error && r.domainRating != null;
  const anyLegacy = await db.domainMetricsResult.filter((r) => !r.host && !r.source && answeredDr(r)).first();
  const legacyRow = anyLegacy
    ? (
        await db.domainMetricsResult
          .filter((r) => !r.host && r.projectId === anyLegacy.projectId && r.domainKey === anyLegacy.domainKey && answeredDr(r))
          .toArray()
      ).sort((a, b) => b.checkedAt - a.checkedAt)[0]
    : undefined;
  assert(!!legacyRow, "the rebuilt pre-v9 data has un-backfilled rows to test against");
  if (legacyRow) {
    const entity = await db.domainEntity
      .where("[projectId+computedAt]")
      .between([legacyRow.projectId!, -Infinity], [legacyRow.projectId!, Infinity])
      .filter((e) => e.domainKey === legacyRow.domainKey)
      .first();
    assert(!!entity, `the legacy row's DomainEntity is resolvable (${legacyRow.domainKey})`);
    const host = metricsHost(entity!.displayHost || entity!.domainKey);

    const unstamped = await unstampedRowsForDomain(legacyRow.projectId!, legacyRow.domainKey);
    assert(unstamped.length > 0, `unstampedRowsForDomain finds it (${unstamped.length} row(s))`);

    const shown = await latestDomainMetrics(host, { projectId: legacyRow.projectId, domainKey: legacyRow.domainKey });
    assert(shown.drFree != null, "the sidebar HAS a Domain Rating to show for it (not 'Not checked yet')");
    eq(shown.drFree?.id, legacyRow.id, "…and it is that very row");
    eq(shown.drFresh, false, "…but it does NOT count as fresh, so it cannot stop a re-check");
    eq(shown.drFreshAt, undefined, "…and there is no 'already on file' date to advertise");

    const blind = await latestDomainMetrics(host);
    eq(blind.drFree, undefined, "…while a host-only read still can't see it — the (projectId, domainKey) pair is what recovers it");
  }

  // ==========================================================================
  // 3. THE VENDOR ROW IS A LIVE SOURCE. 42 vendors carry a live traffic check
  //    made before the cache existed. Re-buying those is 420 units. Proven with
  //    NO API KEY IN THE PROCESS: if the gate let this reach the spend path,
  //    requireApiKey() would throw instead of returning a cache hit.
  // ==========================================================================
  console.log("\n[3] a vendor's own live traffic check stops a spend, with no backfill and no API key");
  localStorage.removeItem("ranklens:verify");
  const seedHost = "vendor-cache-test.example";
  const seedId = crypto.randomUUID();
  await db.linkVendor.add({
    id: seedId,
    domain: seedHost,
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
    liveTraffic: 8080,
    liveTrafficCheckedAt: now - 5 * DAY,
  } as never);
  cleanup.push(() => db.linkVendor.delete(seedId));

  eq(
    await db.domainMetricsResult.where("host").equals(seedHost).count(),
    0,
    "this vendor has NO cache row — only its own denormalized live check",
  );
  const seedVendor = (await db.linkVendor.get(seedId))!;
  eq(
    vendorLiveObservation(seedVendor, "traffic"),
    { checkedAt: now - 5 * DAY, value: 8080, from: "vendor" },
    "the vendor row reads as a dated live observation",
  );
  const seedFresh = await vendorMetricFreshness(seedVendor);
  eq(
    { fresh: seedFresh.traffic.fresh, value: seedFresh.traffic.value },
    { fresh: true, value: 8080 },
    "the sidebar reads it as fresh, so it offers Reuse rather than Check (10 units)",
  );
  const seedHit = await checkVendorTraffic(seedVendor);
  eq(
    { outcome: seedHit.outcome, spent: seedHit.unitsSpent, saved: seedHit.unitsSaved, traffic: seedHit.traffic },
    { outcome: "cache", spent: 0, saved: 10, traffic: 8080 },
    "clicking spends 0 and reports the 10 units saved — 420 units across the 42 real vendors",
  );
  eq(
    await db.domainMetricsResult.where("host").equals(seedHost).count(),
    0,
    "…and a reuse still logs no row: the log records spends, not reads",
  );

  // A value with no timestamp cannot be aged, so it must not gate anything.
  const undatedId = crypto.randomUUID();
  await db.linkVendor.add({
    id: undatedId,
    domain: "undated-test.example",
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
    liveTraffic: 500,
  } as never);
  cleanup.push(() => db.linkVendor.delete(undatedId));
  eq(
    vendorLiveObservation((await db.linkVendor.get(undatedId))!, "traffic"),
    undefined,
    "a live value with NO checkedAt is ignored — an undated number can't satisfy a 30-day window",
  );

  // Newest wins between the two stores, in both directions.
  const dualHost = "dual-source-test.example";
  await appendMetricResults([
    { domainKey: dualHost, host: dualHost, kind: "traffic", source: "live", checkedAt: now - 2 * DAY, method: "test", orgTraffic: 111 },
  ]);
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").equals(dualHost).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });
  const dualCache = await readMetricsCache([dualHost]);
  const olderVendor = { liveTraffic: 222, liveTrafficCheckedAt: now - 9 * DAY };
  const newerVendor = { liveTraffic: 333, liveTrafficCheckedAt: now - 1 * DAY };
  eq(
    bestLiveObservation(dualCache.get(cacheKey(dualHost, "traffic")), olderVendor, "traffic")?.value,
    111,
    "the newer CACHE row wins over an older vendor value",
  );
  eq(
    bestLiveObservation(dualCache.get(cacheKey(dualHost, "traffic")), newerVendor, "traffic")?.value,
    333,
    "the newer VENDOR value wins over an older cache row",
  );
  eq(
    isObservationFresh(bestLiveObservation(undefined, { liveTraffic: 1, liveTrafficCheckedAt: now - 40 * DAY }, "traffic"), now),
    false,
    "a vendor value 40 days old is stale, exactly like a cache row 40 days old",
  );

  // ==========================================================================
  // 4. THE LOG KEEPS EVERY RECEIPT. A paid result whose host can't be derived
  //    used to be dropped on the floor — charged, and never recorded.
  // ==========================================================================
  console.log("\n[4] a result with no derivable host is still logged (the log is the record of what was paid for)");
  const hostlessKey = "hostless-receipt-" + crypto.randomUUID();
  const wrote = await appendMetricResults([
    { domainKey: hostlessKey, host: "", kind: "traffic", source: "live", checkedAt: now, method: "test", orgTraffic: 7, unitsUsed: 10 },
  ]);
  eq(wrote, 1, "it is written, not silently discarded");
  const hostless = await db.domainMetricsResult.filter((r) => r.domainKey === hostlessKey).first();
  cleanup.push(async () => {
    if (hostless) await db.domainMetricsResult.delete(hostless.id);
  });
  eq(hostless?.unitsUsed, 10, "…carrying the units it cost");
  eq("host" in (hostless ?? {}), false, "…with no `host` property at all, so it is absent from the index rather than keyed on \"\"");
  eq(
    (await readMetricsCache([""])).size,
    0,
    "…and it can never be matched by a cache read",
  );

  // ==========================================================================
  // 5. DISPLAY vs FRESHNESS. A newer FAILED check must not hide an older
  //    successful one while the buttons beside it offer to reuse that success.
  // ==========================================================================
  console.log("\n[5] a newer failed check doesn't hide the successful one the buttons are about");
  const mixedHost = "failed-newer-test.example";
  await appendMetricResults([
    { domainKey: mixedHost, host: mixedHost, kind: "dr-free", source: "live", checkedAt: now - 3 * DAY, method: "test", domainRating: 51 },
    { domainKey: mixedHost, host: mixedHost, kind: "dr-free", source: "live", checkedAt: now - 1 * DAY, method: "test", error: "429 rate limited" },
  ]);
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").equals(mixedHost).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });
  const mixed = await latestDomainMetrics(mixedHost);
  eq(mixed.drFree?.domainRating, 51, "the panel shows the successful DR, not 'Check failed'");
  eq(mixed.drFresh, true, "…and it agrees with the buttons, which offer to reuse exactly that number");
  eq(mixed.drFreshAt, now - 3 * DAY, "…dated from the row a reuse would actually hand back");

  const allFailedHost = "all-failed-test.example";
  await appendMetricResults([
    { domainKey: allFailedHost, host: allFailedHost, kind: "dr-free", source: "live", checkedAt: now - DAY, method: "test", error: "boom" },
  ]);
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").equals(allFailedHost).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });
  const allFailed = await latestDomainMetrics(allFailedHost);
  eq(allFailed.drFree?.error, "boom", "a domain whose only check failed still says so");
  eq(allFailed.drFresh, false, "…and a failure never stops a re-check");

  // ==========================================================================
  // 6. THE COMPANION API. Dropping the projectId filter from the freshness gate
  //    meant a second client's sweep wrote no row of its own, so a
  //    project-filtered read handed the external API `null` for every shared
  //    referring domain — a number that used to be there, silently gone.
  // ==========================================================================
  console.log("\n[6] domain_rating_live survives for a SECOND client sharing a referring domain");
  const sharedHost = "shared-refdomain-test.example";
  await appendMetricResults([
    // Checked while working client A — no projectId of client B's anywhere.
    { projectId: "some-other-client", domainKey: sharedHost, host: sharedHost, kind: "dr-free", source: "live", checkedAt: now - 2 * DAY, method: "test", domainRating: 64 },
  ]);
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").equals(sharedHost).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });

  const projB = "test-project-b-" + crypto.randomUUID();
  const importId = crypto.randomUUID();
  const deId = crypto.randomUUID();
  const leId = crypto.randomUUID();
  const brId = crypto.randomUUID();
  const sourceUrlKey = `${sharedHost}/post`;
  await db.project.add({ id: projB, name: "Test Client B", apiClientId: "test-client-b", createdAt: now, updatedAt: now } as never);
  await db.backlinkImport.add({ id: importId, projectId: projB, tool: "ahrefs", reportType: "refdomains", importedAt: now, rowCount: 1 } as never);
  await db.domainEntity.add({
    id: deId, projectId: projB, domainKey: sharedHost, regDomain: sharedHost, displayHost: sharedHost,
    inGsc: false, inAhrefs: true, inSemrush: false, inMangools: false,
    linkCount: 1, followedLinkCount: 1, nofollowLinkCount: 0, bucket: "confirmed", confidence: "high", computedAt: now,
  } as never);
  await db.linkEntity.add({
    id: leId, projectId: projB, sourceUrlKey, sourceDomainKey: sharedHost, targetUrlKey: "clientb.example/",
    inGsc: false, inAhrefs: true, inSemrush: false, inMangools: false,
    nofollow: false, ugc: false, sponsored: false, bucket: "confirmed", confidence: "high", computedAt: now,
  } as never);
  await db.backlinkRow.add({
    id: brId, importId, projectId: projB, granularity: "link", sourceUrlRaw: `https://${sharedHost}/post`,
    sourceUrlKey, sourceDomainKey: sharedHost, targetUrlRaw: "https://clientb.example/",
  } as never);
  cleanup.push(() => db.project.delete(projB));
  cleanup.push(() => db.backlinkImport.delete(importId));
  cleanup.push(() => db.domainEntity.delete(deId));
  cleanup.push(() => db.linkEntity.delete(leId));
  cleanup.push(() => db.backlinkRow.delete(brId));

  const { pushBacklinksSnapshot } = await import("@/lib/backlinks/companionSync");
  fakeCompanion.backlinkSyncs.length = 0;
  await pushBacklinksSnapshot(projB);
  const pushed = fakeCompanion.backlinkSyncs.find((s) => s.clientId === "test-client-b");
  assert(!!pushed, "client B's backlinks were pushed");
  eq(pushed?.rows.length, 1, "…with its one link row");
  eq(
    pushed?.rows[0]?.domain_rating_live,
    64,
    "domain_rating_live is the DR client A paid for — not null just because B's sweep reused it",
  );

  // An IMPORTED number must never be served under a field called "live".
  await appendMetricResults([
    { domainKey: sharedHost, host: sharedHost, kind: "dr-free", source: "import", checkedAt: now, method: "import:test.csv", domainRating: 99 },
  ]);
  fakeCompanion.backlinkSyncs.length = 0;
  await pushBacklinksSnapshot(projB);
  eq(
    fakeCompanion.backlinkSyncs.find((s) => s.clientId === "test-client-b")?.rows[0]?.domain_rating_live,
    64,
    "a newer IMPORT row does not become domain_rating_live (there is a domain_rating_import for that)",
  );
  // …and a newer LIVE one does.
  await appendMetricResults([
    { domainKey: sharedHost, host: sharedHost, kind: "dr-free", source: "live", checkedAt: now, method: "test", domainRating: 70 },
  ]);
  fakeCompanion.backlinkSyncs.length = 0;
  await pushBacklinksSnapshot(projB);
  eq(
    fakeCompanion.backlinkSyncs.find((s) => s.clientId === "test-client-b")?.rows[0]?.domain_rating_live,
    70,
    "the NEWEST live DR wins (it used to be whichever row Dexie happened to return first)",
  );

  // ==========================================================================
  // 7. BACKFILL PROVENANCE. domainKey is the PSL registrable domain, per
  //    types.ts — writing the exact host there is a provenance field going wrong.
  // ==========================================================================
  console.log("\n[7] backfill seeds carry the registrable domain in domainKey, not the host");
  const subHost = "shop.backfill-seed-test.example";
  const subId = crypto.randomUUID();
  await db.linkVendor.add({
    id: subId,
    domain: subHost,
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
    liveDomainRating: 33,
    liveDrCheckedAt: now - DAY,
  } as never);
  cleanup.push(() => db.linkVendor.delete(subId));

  const backfill = await backfillMetricsHosts();
  assert(backfill.metricRowsStamped > 0, `the backfill stamped the pre-v9 rows (${backfill.metricRowsStamped})`);
  const seedRow = (await db.domainMetricsResult.where("host").equals(subHost).toArray())[0];
  cleanup.push(async () => {
    const stray = await db.domainMetricsResult.where("host").equals(subHost).toArray();
    await db.domainMetricsResult.bulkDelete(stray.map((r) => r.id));
  });
  eq(seedRow?.host, subHost, "the seed's host is the exact host");
  eq(seedRow?.domainKey, domainKeys(subHost).domainKey, "…and its domainKey is the registrable domain, not the host");
  eq(seedRow?.domainKey, "backfill-seed-test.example", "…concretely");
  const second = await backfillMetricsHosts();
  eq({ stamped: second.metricRowsStamped, seeded: second.vendorsSeeded }, { stamped: 0, seeded: 0 }, "still idempotent after the change");

  // ==========================================================================
  // 8. Everything created above is removed, and the protected counts are back.
  // ==========================================================================
  console.log("\n[8] cleanup + final state");
  for (const undo of cleanup.reverse()) await undo();
  // The backfill in [7] legitimately added rows to the real data's copy (stamps
  // are in-place updates; the seeds are new rows). Those are the only additions
  // that should remain, and no ORIGINAL row may have gone.
  const metricsAfter = await db.domainMetricsResult.toArray();
  const survivors = metricsAfter.filter((r) => metricIdsBefore.has(r.id));
  eq(survivors.length, N.domainMetricsResult, `all ${N.domainMetricsResult} original domainMetricsResult rows are still present (nothing deletes from the log)`);
  const added = metricsAfter.filter((r) => !metricIdsBefore.has(r.id));
  eq(
    added.every((r) => r.method === "backfill:vendor-live-dr" || r.method === "backfill:vendor-live-traffic"),
    true,
    `every row added and left behind is a backfill seed (${added.length})`,
  );
  const finalCounts = await counts();
  eq(
    { linkVendor: finalCounts.linkVendor, domainEntity: finalCounts.domainEntity },
    { linkVendor: countsBefore.linkVendor, domainEntity: countsBefore.domainEntity },
    "AFTER row counts for linkVendor / domainEntity are identical to before",
  );
  eq(fingerprint(VAULT), before, "the real vault file on disk is byte-for-byte unchanged (size + SHA-256)");
  assert(fakeCompanion.calls > 0, `the fake companion served every request (${fakeCompanion.calls}) — no packet left this process`);

  await db.close();
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    console.log(failures === 0 ? "\nAll post-review fix checks passed." : `\n${failures} FAILURE(S)`);
    process.exit(failures === 0 ? 0 : 1);
  });
