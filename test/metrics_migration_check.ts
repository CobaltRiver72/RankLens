// The v8 → v9 upgrade, and the shared cache end to end, against a COPY of the
// user's real data in an in-memory IndexedDB.
//
// SAFETY: this file only ever READS ~/.ranklens/vault/ranklens-vault.json. Every
// write goes to fake-indexeddb, which lives in this process's heap and is gone
// when it exits. It verifies the vault file's size + SHA-256 at start and end to
// prove that. No Ahrefs call is made — no companion, no network, no API key.
//
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/metrics_migration_check.ts
import "fake-indexeddb/auto";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Dexie from "dexie";
import { expectedBackfillHosts, legacyCounts, legacyVault } from "./lib/legacyVault";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
/** Truncated so a 20MB byte-identity comparison doesn't print 20MB on success. */
function brief(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 200 ? `${s.slice(0, 200)}… (${s.length} chars)` : s;
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${brief(actual)}, expected ${brief(expected)})`);
}

const DAY = 86_400_000;
const VAULT = path.join(os.homedir(), ".ranklens", "vault", "ranklens-vault.json");

function fingerprint(p: string): string {
  const buf = fs.readFileSync(p);
  return `${buf.length}:${crypto.createHash("sha256").update(buf).digest("hex")}`;
}

async function main(): Promise<void> {
  if (!fs.existsSync(VAULT)) {
    console.log("No vault snapshot on this machine — skipping.");
    return;
  }
  const before = fingerprint(VAULT);
  // The vault as a v8 browser held it, rebuilt from today's (see lib/legacyVault.ts):
  // every count below comes from it, not from a copy frozen in time.
  const vault = legacyVault(JSON.parse(fs.readFileSync(VAULT, "utf8")));
  const N = legacyCounts(vault);
  console.log(`  (the vault now holds ${N.linkVendor} vendors, ${N.domainMetricsResult} metric rows, ${N.domainEntity} domain entities)`);

  // -------------------------------------------------------------------------
  // 1. Build the database exactly as the PREVIOUS release declared it (v1–v8,
  //    copied verbatim from db.ts before this change) and load the real rows.
  // -------------------------------------------------------------------------
  console.log("\n[1] open at the PREVIOUS version (v8) and load the real rows");
  const v8 = new Dexie("ranklens");
  v8.version(1).stores({
    project: "id, name, updatedAt",
    snapshot: "id, projectId, importedAt, rangeEnd",
    queryRow: "id, snapshotId, projectId, query, clicks, impressions, position, branded, intent",
    pageRow: "id, snapshotId, projectId, page, clicks, impressions, position",
    dateRow: "id, snapshotId, projectId, date",
    queryPageRow: "id, snapshotId, projectId, query, page",
    gamePlanItem: "id, projectId, kind, status, value",
    tag: "id, projectId, [projectId+kind+value]",
    annotation: "id, projectId, date",
    viewState: "id",
  });
  v8.version(2).stores({ deviceRow: "id, snapshotId, projectId", countryRow: "id, snapshotId, projectId" });
  v8.version(3).stores({
    backlinkImport: "id, projectId, importedAt, asOf, [projectId+tool+reportType], [projectId+contentHash]",
    backlinkRow: "id, importId, projectId, sourceDomainKey",
    linkEntity: "id, projectId, sourceDomainKey, bucket, [projectId+computedAt]",
    domainEntity: "id, projectId, domainKey, bucket, [projectId+computedAt]",
    verificationResult: "id, projectId, checkedAt, [projectId+kind+subjectKey]",
    linkAction: "id, projectId, kind, status, [projectId+subjectKind+subjectKey]",
    backlinkMeta: "id",
  });
  v8.version(4).stores({ sourceLibrary: "id, domainKey, category, priority" });
  v8.version(5).stores({ domainMetricsResult: "id, projectId, checkedAt, [projectId+kind+domainKey]" });
  v8.version(6).stores({ linkVendor: "id, domain, status" });
  v8.version(7).stores({ serpCheck: "id, projectId, keyword, checkedAt, [projectId+keyword]" });
  v8.version(8).stores({ marketplaceImportRun: "id, status, createdAt" });
  await v8.open();

  const v8StoreNames = v8.tables.map((t) => t.name).sort();
  for (const [name, rows] of Object.entries(vault)) {
    // Tables added after v8 (trackedKeyword, workItem, issue, …) did not exist
    // then; v8.table() throws on them, which is what failed this suite.
    if (!v8.tables.some((t) => t.name === name) || rows.length === 0) continue;
    await v8.table(name).bulkPut(rows);
  }
  const countsBefore = {
    linkVendor: await v8.table("linkVendor").count(),
    domainMetricsResult: await v8.table("domainMetricsResult").count(),
    domainEntity: await v8.table("domainEntity").count(),
  };
  eq(countsBefore, N, "BEFORE row counts are the rebuilt vault's");

  // Byte-level snapshot of every row in the three protected tables, so "no row
  // was modified" is a comparison rather than an assurance.
  const snap = async (t: string) =>
    JSON.stringify((await v8.table(t).toArray()).sort((a, b) => String(a.id).localeCompare(String(b.id))));
  const beforeRows = {
    linkVendor: await snap("linkVendor"),
    domainMetricsResult: await snap("domainMetricsResult"),
    domainEntity: await snap("domainEntity"),
  };
  await v8.close();

  // -------------------------------------------------------------------------
  // 2. Open the SAME database with the shipping schema — this runs the upgrade.
  // -------------------------------------------------------------------------
  console.log("\n[2] upgrade v8 → v9 by opening the shipping schema over it");
  const { db } = await import("@/lib/db");
  await db.open();

  // Later versions add stores (workItem, issue, …); what the upgrade must never
  // do is drop or rename one that holds this user's data.
  const v9StoreNames = new Set(db.tables.map((t) => t.name));
  eq(v8StoreNames.filter((n) => !v9StoreNames.has(n)), [], "NO v8 store was dropped or renamed by the upgrade");

  const countsAfter = {
    linkVendor: await db.linkVendor.count(),
    domainMetricsResult: await db.domainMetricsResult.count(),
    domainEntity: await db.domainEntity.count(),
  };
  eq(countsAfter, countsBefore, "AFTER row counts identical to before");

  const snap9 = async (t: "linkVendor" | "domainMetricsResult" | "domainEntity") =>
    JSON.stringify((await db.table(t).toArray()).sort((a, b) => String(a.id).localeCompare(String(b.id))));
  eq(await snap9("linkVendor"), beforeRows.linkVendor, `every one of the ${N.linkVendor} linkVendor rows is byte-identical after the upgrade`);
  eq(
    await snap9("domainMetricsResult"),
    beforeRows.domainMetricsResult,
    `every one of the ${N.domainMetricsResult} domainMetricsResult rows is byte-identical after the upgrade`,
  );
  eq(await snap9("domainEntity"), beforeRows.domainEntity, `every one of the ${N.domainEntity} domainEntity rows is byte-identical after the upgrade`);

  // The new index exists and the old ones survived (a redeclared store DELETES
  // any index it omits, so this is the assertion that matters).
  const idx = db.domainMetricsResult.schema.indexes.map((i) => i.name).sort();
  assert(idx.includes("host"), "the new `host` index exists");
  for (const kept of ["projectId", "checkedAt", "[projectId+kind+domainKey]"]) {
    assert(idx.includes(kept), `the v5 index \`${kept}\` survived the redeclaration`);
  }
  eq(db.domainMetricsResult.schema.primKey.keyPath, "id", "the primary key is unchanged");
  eq(await db.domainMetricsResult.where("host").notEqual("").count(), 0, `the ${N.domainMetricsResult} legacy rows have no \`host\` yet, so they are simply absent from the new index`);

  // -------------------------------------------------------------------------
  // 3. The backfill: additive, and idempotent.
  // -------------------------------------------------------------------------
  console.log("\n[3] backfillMetricsHosts() — additive and idempotent");
  const { backfillMetricsHosts, readMetricsCache, cacheKey, isLiveFresh, applyLiveMetricToVendors, metricsHost } =
    await import("@/lib/metricsCache");

  const first = await backfillMetricsHosts();
  // Every legacy row lacks `source`, so every one is stamped with at least that.
  eq(first.metricRowsStamped, N.domainMetricsResult, `first run stamps all ${N.domainMetricsResult} legacy rows`);
  assert(first.vendorsSeeded > 0, `first run seeds cache rows from live-checked vendors (${first.vendorsSeeded})`);

  const stamped = await db.domainMetricsResult.toArray();
  const legacy = stamped.filter((r) => r.method !== "backfill:vendor-live-dr" && r.method !== "backfill:vendor-live-traffic");
  eq(legacy.length, N.domainMetricsResult, "no legacy row was deleted or duplicated");
  // The host each row should get, worked out from the entities independently of
  // metricsCache.ts: the one entity's displayHost, or none when there is no
  // entity or two disagree (the old copy happened to have exactly one for all).
  const wantHost = expectedBackfillHosts(vault, metricsHost);
  const hostMismatch = legacy.filter((r) => (r.host ?? null) !== (wantHost.get(r.id) ?? null));
  eq(hostMismatch.length, 0, `every legacy row got exactly the host its DomainEntity names (${legacy.filter((r) => r.host).length} of ${legacy.length} have one)`);
  eq(legacy.filter((r) => r.source !== "live").length, 0, 'every legacy row is stamped source: "live" (they were all real API calls)');

  // Additivity, field by field: strip the two ADDED fields and the rows must be
  // byte-identical to what was there before the backfill ran.
  const strippedNow = JSON.stringify(
    legacy
      .map(({ host: _h, source: _s, ...rest }) => rest)
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  );
  const originalMetrics = JSON.stringify(
    JSON.parse(beforeRows.domainMetricsResult).sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
  );
  eq(strippedNow, originalMetrics, "checkedAt / domainRating / projectId / domainKey / method / unitsUsed / error are all untouched");

  const second = await backfillMetricsHosts();
  eq(second.metricRowsStamped, 0, "second run reports 0 newly stamped");
  eq(second.vendorsSeeded, 0, "second run seeds nothing");
  eq(await db.domainMetricsResult.count(), N.domainMetricsResult + first.vendorsSeeded, "second run added no rows at all");
  eq(await db.linkVendor.count(), N.linkVendor, "the backfill never touched a vendor row count");

  // -------------------------------------------------------------------------
  // 4. Freshness + exact-host, through the real database.
  // -------------------------------------------------------------------------
  console.log("\n[4] freshness + exact-host, read through Dexie");
  const now = Date.now();
  const probe = "cache-probe-test.example";
  const sub = `money.${probe}`;
  const seed = async (over: Record<string, unknown>) =>
    db.domainMetricsResult.add({
      id: crypto.randomUUID(),
      domainKey: probe,
      host: probe,
      kind: "dr-free",
      checkedAt: now,
      method: "test",
      domainRating: 40,
      source: "live",
      ...over,
    } as never);

  await seed({ checkedAt: now - 3 * DAY });
  let cache = await readMetricsCache([probe, sub]);
  assert(isLiveFresh(cache.get(cacheKey(probe, "dr-free")), now), "a LIVE result 3 days old is reused (0 units spent)");
  assert(!isLiveFresh(cache.get(cacheKey(sub, "dr-free")), now), `a check on ${probe} does NOT satisfy ${sub}`);

  const probe40 = "stale-probe-test.example";
  await seed({ host: probe40, domainKey: probe40, checkedAt: now - 40 * DAY });
  cache = await readMetricsCache([probe40]);
  assert(!isLiveFresh(cache.get(cacheKey(probe40, "dr-free")), now), "a LIVE result 40 days old is NOT reused");

  const probeImp = "import-probe-test.example";
  await seed({ host: probeImp, domainKey: probeImp, checkedAt: now, source: "import" });
  cache = await readMetricsCache([probeImp]);
  assert(
    !isLiveFresh(cache.get(cacheKey(probeImp, "dr-free")), now),
    "an IMPORT row dated TODAY still does not satisfy the TTL",
  );
  assert(cache.get(cacheKey(probeImp, "dr-free"))?.any != null, "…but it IS readable for display in both modules");

  // -------------------------------------------------------------------------
  // 5. Never-clobber, through the real database — on a temporary row, reverted.
  // -------------------------------------------------------------------------
  console.log("\n[5] never-clobber, through Dexie");
  const tmpHost = "never-clobber-test.example";
  const tmpId = crypto.randomUUID();
  await db.linkVendor.add({
    id: tmpId,
    domain: tmpHost,
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
    liveDomainRating: 55,
    liveDrCheckedAt: now,
    liveTraffic: 900,
    liveTrafficCheckedAt: now,
  } as never);

  eq(
    await applyLiveMetricToVendors(tmpHost, { kind: "dr-free", source: "live", checkedAt: now - DAY, domainRating: 1 }),
    0,
    "an OLDER live DR does not overwrite a newer one",
  );
  eq((await db.linkVendor.get(tmpId))?.liveDomainRating, 55, "…the stored DR is unchanged");
  eq(
    await applyLiveMetricToVendors(tmpHost, { kind: "traffic", source: "live", checkedAt: now - DAY, traffic: 1 }),
    0,
    "an OLDER live traffic does not overwrite a newer one",
  );
  eq((await db.linkVendor.get(tmpId))?.liveTraffic, 900, "…the stored traffic is unchanged");
  eq(
    await applyLiveMetricToVendors(tmpHost, { kind: "dr-free", source: "import", checkedAt: now + 99 * DAY, domainRating: 1 }),
    0,
    "an IMPORT dated far in the future does not overwrite a live DR",
  );
  eq(
    await applyLiveMetricToVendors(tmpHost, { kind: "traffic", source: "import", checkedAt: now + 99 * DAY, traffic: 1 }),
    0,
    "an IMPORT dated far in the future does not overwrite a live traffic",
  );
  eq(
    await applyLiveMetricToVendors(tmpHost, { kind: "dr-free", source: "live", checkedAt: now + DAY, domainRating: 61 }),
    1,
    "a NEWER live DR IS written",
  );
  eq((await db.linkVendor.get(tmpId))?.liveDomainRating, 61, "…and lands on the row");
  eq((await db.linkVendor.get(tmpId))?.liveTraffic, 900, "…without disturbing the traffic field");

  await db.linkVendor.delete(tmpId);
  eq(await db.linkVendor.get(tmpId), undefined, "the temporary test vendor is deleted again");
  eq(await db.linkVendor.count(), N.linkVendor, `linkVendor is back to exactly ${N.linkVendor} rows`);

  // -------------------------------------------------------------------------
  // 5b. The TTL gate on the Marketplace check — no network, no API key.
  //
  // getVerifyConfig() has no Ahrefs key in this process, so requireApiKey()
  // throws. That makes this a proof rather than an assertion: if the gate let a
  // click through to the spend path, the call would throw instead of returning
  // a cache hit.
  // -------------------------------------------------------------------------
  console.log("\n[5b] the Marketplace TTL gate — proven by the absence of an API key");
  const { checkVendorDrFree, checkVendorTraffic, vendorMetricFreshness } = await import("@/lib/marketplace/vendorMetrics");
  const gateHost = "ttl-gate-test.example";
  const gateId = crypto.randomUUID();
  await db.linkVendor.add({
    id: gateId,
    domain: gateHost,
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
  } as never);
  await seed({ host: gateHost, domainKey: gateHost, checkedAt: now - 3 * DAY, domainRating: 44 });
  await seed({ host: gateHost, domainKey: gateHost, kind: "traffic", checkedAt: now - 3 * DAY, domainRating: undefined, orgTraffic: 1234 });

  const gateVendor = (await db.linkVendor.get(gateId))!;
  const fresh = await vendorMetricFreshness(gateVendor);
  eq([fresh.dr.fresh, fresh.traffic.fresh], [true, true], "the sidebar reads both as fresh, so its buttons offer reuse");

  const drHit = await checkVendorDrFree(gateVendor);
  eq(
    { outcome: drHit.outcome, unitsSpent: drHit.unitsSpent, dr: drHit.domainRating },
    { outcome: "cache", unitsSpent: 0, dr: 44 },
    'a fresh DR click returns from cache — "Check (free)" clicked twice makes ONE call',
  );
  const trHit = await checkVendorTraffic(gateVendor);
  eq(
    { outcome: trHit.outcome, unitsSpent: trHit.unitsSpent, saved: trHit.unitsSaved, traffic: trHit.traffic },
    { outcome: "cache", unitsSpent: 0, saved: 10, traffic: 1234 },
    "a fresh traffic click spends 0 and reports the 10 units it saved (this WAS the biggest live leak)",
  );
  const synced = (await db.linkVendor.get(gateId))!;
  eq(
    { dr: synced.liveDomainRating, traffic: synced.liveTraffic },
    { dr: 44, traffic: 1234 },
    "…and the reused values are written onto the vendor row rather than silently doing nothing",
  );
  eq(
    await db.domainMetricsResult.where("host").equals(gateHost).count(),
    2,
    "a reuse logs NO new metric row — the log records spends, not reads",
  );

  let forced = "";
  try {
    await checkVendorTraffic(gateVendor, undefined, { force: true });
  } catch (e) {
    forced = e instanceof Error ? e.message : String(e);
  }
  assert(
    /Ahrefs API key/i.test(forced),
    "force:true genuinely attempts to spend (it reaches requireApiKey) — so the re-check path is real, not decorative",
  );

  await db.linkVendor.delete(gateId);
  eq(await db.linkVendor.count(), N.linkVendor, `the TTL-gate test vendor is removed; linkVendor back to ${N.linkVendor}`);

  // -------------------------------------------------------------------------
  // 5c. Two-way sync on a REAL vendor row — mutated, then reverted, then proven.
  // -------------------------------------------------------------------------
  console.log("\n[5c] two-way sync on one of the real exact-host matches (mutated, then reverted)");
  const stampedHosts = new Set((await db.domainMetricsResult.toArray()).map((r) => r.host).filter(Boolean) as string[]);
  const realMatch = (await db.linkVendor.toArray()).find((v) => stampedHosts.has(metricsHost(v.domain)));
  if (!realMatch) {
    assert(false, "expected at least one real vendor to exact-host-match a Backlinks check");
  } else {
    const original = JSON.stringify(realMatch);
    const futureAt = Date.now() + 365 * DAY;
    const wrote = await applyLiveMetricToVendors(metricsHost(realMatch.domain), {
      kind: "dr-free",
      source: "live",
      checkedAt: futureAt,
      domainRating: 99.5,
    });
    eq(wrote, 1, `a Backlinks check denormalises onto the real vendor "${realMatch.domain}"`);
    eq((await db.linkVendor.get(realMatch.id))?.liveDomainRating, 99.5, "…the value landed");
    // REVERT: put the exact original object back, then prove byte-identity.
    await db.linkVendor.put(JSON.parse(original));
    eq(JSON.stringify(await db.linkVendor.get(realMatch.id)), original, "REVERTED — the real row is byte-identical to how it was found");
  }

  // -------------------------------------------------------------------------
  // 5d. The CSV import path: mirrors into the cache as "import", and that
  //     mirror can never satisfy the TTL. On a temporary vendor, then removed.
  // -------------------------------------------------------------------------
  console.log("\n[5d] CSV import mirrors DR/Traffic into the shared cache as source: \"import\"");
  const { importAhrefsMetricsCsv } = await import("@/lib/marketplace/importAhrefsMetrics");
  const impHost = "csv-mirror-test.example";
  const impId = crypto.randomUUID();
  await db.linkVendor.add({
    id: impId,
    domain: impHost,
    contacts: [],
    status: "available",
    source: "test",
    createdAt: now,
    updatedAt: now,
  } as never);
  // The mirror only keeps figures for hosts some Backlinks domain IS
  // (forBacklinkHosts): it serves fillMetricGaps, and mirroring a whole
  // 25,000-domain export put 50,000 permanent rows in a synced table. So this
  // host gets a temporary DomainEntity, removed again below.
  const impEntityId = crypto.randomUUID();
  await db.domainEntity.add({
    id: impEntityId,
    projectId: "csv-mirror-test-project",
    domainKey: impHost,
    regDomain: impHost,
    displayHost: impHost,
    linkCount: 1,
    computedAt: now,
  } as never);

  // A vendor that is NOT a Backlinks domain: its numbers update the vendor
  // row, and nothing is mirrored.
  const loneHost = "csv-mirror-lone-test.example";
  const loneId = crypto.randomUUID();
  await db.linkVendor.add({ id: loneId, domain: loneHost, contacts: [], status: "available", source: "test", createdAt: now, updatedAt: now } as never);
  const lone = await importAhrefsMetricsCsv(`Domain,DR,Traffic\n${loneHost},33,100\n`);
  eq({ updated: lone.updated, logged: lone.metricRowsLogged }, { updated: 1, logged: 0 }, "a vendor no Backlinks domain matches is updated, with nothing mirrored");
  await db.linkVendor.delete(loneId);

  const csv = `Domain,DR,Traffic\n${impHost},71,54321\n`;
  const imp1 = await importAhrefsMetricsCsv(csv);
  eq(
    { updated: imp1.updated, logged: imp1.metricRowsLogged },
    { updated: 1, logged: 2 },
    "the vendor is updated AND both numbers are mirrored into the cache",
  );
  const impVendor = (await db.linkVendor.get(impId))!;
  eq(
    { dr: impVendor.importDomainRating, traffic: impVendor.importTraffic, liveDr: impVendor.liveDomainRating },
    { dr: 71, traffic: 54321, liveDr: undefined },
    "…written to import* only — an import structurally cannot reach a live* field",
  );
  const impRows = await db.domainMetricsResult.where("host").equals(impHost).toArray();
  eq(impRows.map((r) => r.source).sort(), ["import", "import"], 'both mirrored rows are tagged source: "import"');
  const impCache = await readMetricsCache([impHost]);
  assert(!isLiveFresh(impCache.get(cacheKey(impHost, "dr-free")), Date.now()), "a just-imported DR does NOT satisfy the TTL");
  assert(!isLiveFresh(impCache.get(cacheKey(impHost, "traffic")), Date.now()), "a just-imported traffic does NOT satisfy the TTL");
  assert(impCache.get(cacheKey(impHost, "traffic"))?.any != null, "…but both are readable in the Backlinks module");

  const imp2 = await importAhrefsMetricsCsv(csv);
  eq(imp2.metricRowsLogged, 0, "re-dropping the SAME file mirrors nothing — the log stays append-only without growing");
  eq(await db.domainMetricsResult.where("host").equals(impHost).count(), 2, "…and the row count for that host is unchanged");
  const imp3 = await importAhrefsMetricsCsv(`Domain,DR,Traffic\n${impHost},72,54321\n`);
  eq(imp3.metricRowsLogged, 1, "a CHANGED DR appends exactly one new row (a real history entry)");

  await db.linkVendor.delete(impId);
  await db.domainEntity.delete(impEntityId);
  eq(await db.linkVendor.count(), N.linkVendor, `the CSV-mirror test vendor is removed; linkVendor back to ${N.linkVendor}`);

  // -------------------------------------------------------------------------
  // 6. Final counts + proof the real files were never written.
  // -------------------------------------------------------------------------
  console.log("\n[6] final state");
  eq(
    { linkVendor: await db.linkVendor.count(), domainEntity: await db.domainEntity.count() },
    { linkVendor: N.linkVendor, domainEntity: N.domainEntity },
    "AFTER-EVERYTHING counts for linkVendor / domainEntity",
  );
  eq(
    (await db.domainMetricsResult.toArray()).filter(
      (r) => r.method !== "backfill:vendor-live-dr" && r.method !== "backfill:vendor-live-traffic" && !String(r.host ?? "").endsWith(".example"),
    ).length,
    N.domainMetricsResult,
    `the ${N.domainMetricsResult} original domainMetricsResult rows are all still present (append-only held; only test probes and backfill seeds were added)`,
  );
  eq(fingerprint(VAULT), before, "the real vault file on disk is byte-for-byte unchanged (size + SHA-256)");

  await db.close();
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    console.log(failures === 0 ? "\nAll migration checks passed." : `\n${failures} FAILURE(S)`);
    process.exit(failures === 0 ? 0 : 1);
  });
