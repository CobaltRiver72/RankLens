// Pure checks for the shared DR/traffic cache (lib/metricsCache.ts) — no Dexie,
// no network. Where a rule is about REAL data, it is asserted against the real
// exported vault snapshot, READ-ONLY: this file opens ~/.ranklens/vault/*.json
// for reading and never writes anything anywhere.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/metrics_cache_check.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  METRIC_TTL_MS,
  cacheKey,
  indexMetricRows,
  isLiveFresh,
  liveVendorMetricPatch,
  metricsHost,
  canonicalHost,
  hostAliases,
  planImportAppends,
  type MetricWrite,
} from "@/lib/metricsCache";
import { domainKeys } from "@/lib/backlinks/canonical";
import type { DomainMetricsResult } from "@/lib/backlinks/types";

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

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

let seq = 0;
function row(p: Partial<DomainMetricsResult>): DomainMetricsResult {
  return {
    id: "m" + ++seq,
    domainKey: p.host ?? "example.com",
    kind: "dr-free",
    checkedAt: NOW,
    method: "test",
    ...p,
  } as DomainMetricsResult;
}

// --- 1. cache key derivation ------------------------------------------------
console.log("\n[1] metricsHost — the cache key");
eq(metricsHost("Example.COM"), "example.com", "lowercased");
eq(metricsHost("www.example.com"), "example.com", "leading www stripped");
eq(metricsHost("https://www.example.com/foo/bar?x=1#f"), "example.com", "URL reduced to its host");
eq(metricsHost("sc-domain:example.com"), "example.com", "GSC sc-domain: form");
eq(metricsHost("example.com:8443"), "example.com", "port dropped");
eq(metricsHost("user:pw@example.com"), "example.com", "userinfo dropped");
eq(metricsHost("example.com."), "example.com", "trailing dot dropped");
eq(metricsHost("  <example.com>  "), "example.com", "quoting/brackets unwrapped");
eq(metricsHost(""), "", "empty in, empty out");
eq(metricsHost("not a domain"), "", "junk rejected rather than stored as a key");
eq(metricsHost(undefined), "", "undefined tolerated");

// THE decision this whole design rests on: subdomains are their own hosts.
eq(metricsHost("money.mymotherlode.com"), "money.mymotherlode.com", "subdomain PRESERVED (not folded to the registrable domain)");
assert(
  metricsHost("money.mymotherlode.com") !== metricsHost("mymotherlode.com"),
  "a subdomain and its parent are DIFFERENT cache keys",
);
assert(
  domainKeys("money.mymotherlode.com").domainKey === "mymotherlode.com",
  "…while domainKey still folds them together — which is exactly why domainKey is not the cache key",
);
// www is the one exception, because Ahrefs treats www.x.com and x.com as one site.
eq(metricsHost("www.mymotherlode.com"), metricsHost("mymotherlode.com"), "www. is the one host prefix that folds");

// --- 2. freshness -----------------------------------------------------------
console.log("\n[2] freshness — only a LIVE result inside the window stops a spend");
const live3d = indexMetricRows([row({ host: "a.com", source: "live", checkedAt: NOW - 3 * DAY, domainRating: 40 })]);
assert(isLiveFresh(live3d.get(cacheKey("a.com", "dr-free")), NOW), "a live result 3 days old IS reused (0 units)");

const live40d = indexMetricRows([row({ host: "a.com", source: "live", checkedAt: NOW - 40 * DAY, domainRating: 40 })]);
assert(!isLiveFresh(live40d.get(cacheKey("a.com", "dr-free")), NOW), "a live result 40 days old is NOT reused");

eq(METRIC_TTL_MS, 30 * DAY, "the window is 30 days");
const liveEdge = indexMetricRows([row({ host: "a.com", source: "live", checkedAt: NOW - METRIC_TTL_MS, domainRating: 40 })]);
assert(!isLiveFresh(liveEdge.get(cacheKey("a.com", "dr-free")), NOW), "exactly 30 days old is expired, not fresh");

for (const age of [0, 1, 29, 400, 3650]) {
  const c = indexMetricRows([row({ host: "a.com", source: "import", checkedAt: NOW - age * DAY, domainRating: 40 })]);
  assert(!isLiveFresh(c.get(cacheKey("a.com", "dr-free")), NOW), `an IMPORT row ${age} days old NEVER satisfies the TTL`);
}
const mixed = indexMetricRows([
  row({ host: "a.com", source: "import", checkedAt: NOW - 1 * DAY, domainRating: 41 }),
  row({ host: "a.com", source: "live", checkedAt: NOW - 20 * DAY, domainRating: 40 }),
]);
assert(isLiveFresh(mixed.get(cacheKey("a.com", "dr-free")), NOW), "a NEWER import does not displace the live row for freshness");
eq(mixed.get(cacheKey("a.com", "dr-free"))?.live?.domainRating, 40, "…the live row is the one freshness reads");
eq(mixed.get(cacheKey("a.com", "dr-free"))?.any?.domainRating, 41, "…while the newest of ANY provenance is what display reads");

const unsourced = indexMetricRows([row({ host: "a.com", checkedAt: NOW, domainRating: 40 })]);
assert(!isLiveFresh(unsourced.get(cacheKey("a.com", "dr-free")), NOW), "a row with no `source` cannot stop a spend (no proof it was paid for)");

// --- 3. exact-host matching -------------------------------------------------
console.log("\n[3] exact-host — a parent check must not answer for a subdomain");
const parentChecked = indexMetricRows([
  row({ host: "mymotherlode.com", source: "live", checkedAt: NOW - 1 * DAY, domainRating: 62 }),
]);
assert(isLiveFresh(parentChecked.get(cacheKey("mymotherlode.com", "dr-free")), NOW), "the parent itself is fresh");
assert(
  !isLiveFresh(parentChecked.get(cacheKey("money.mymotherlode.com", "dr-free")), NOW),
  "a check on mymotherlode.com does NOT satisfy money.mymotherlode.com",
);
assert(
  !isLiveFresh(
    indexMetricRows([row({ host: "money.mymotherlode.com", source: "live", checkedAt: NOW, domainRating: 30 })]).get(
      cacheKey("mymotherlode.com", "dr-free"),
    ),
    NOW,
  ),
  "…and the reverse: a subdomain check does NOT satisfy the parent",
);
assert(
  !isLiveFresh(parentChecked.get(cacheKey("mymotherlode.com", "traffic")), NOW),
  "a DR check does not satisfy a TRAFFIC check for the same host",
);

// --- 4. rows the cache must ignore -----------------------------------------
console.log("\n[4] unusable rows are ignored, not guessed at");
assert(
  indexMetricRows([row({ source: "live", domainRating: 40 })]).size === 0,
  "a legacy row with no `host` is invisible to the cache (never wrongly matched)",
);
assert(
  !isLiveFresh(indexMetricRows([row({ host: "a.com", source: "live", error: "429" })]).get(cacheKey("a.com", "dr-free")), NOW),
  "a failed check is history, not an answer — it never stops a re-check",
);
assert(
  !isLiveFresh(indexMetricRows([row({ host: "a.com", source: "live" })]).get(cacheKey("a.com", "dr-free")), NOW),
  "a row with no value carries no answer",
);
assert(
  isLiveFresh(indexMetricRows([row({ host: "a.com", source: "live", domainRating: 0 })]).get(cacheKey("a.com", "dr-free")), NOW),
  "DR 0 is a REAL answer and is reused (not treated as missing)",
);
assert(
  isLiveFresh(
    indexMetricRows([row({ host: "a.com", kind: "traffic", source: "live", orgTraffic: 0 })]).get(cacheKey("a.com", "traffic")),
    NOW,
  ),
  "traffic 0 is a REAL answer and is reused",
);

// --- 5. never-clobber -------------------------------------------------------
console.log("\n[5] never-clobber — an older value can never replace a newer one");
const vendorNow = { liveDomainRating: 55, liveDrCheckedAt: NOW, liveTraffic: 900, liveTrafficCheckedAt: NOW };

eq(
  liveVendorMetricPatch(vendorNow, { kind: "dr-free", source: "live", checkedAt: NOW - DAY, domainRating: 10 }),
  null,
  "DR: an OLDER live result is refused",
);
eq(
  liveVendorMetricPatch(vendorNow, { kind: "dr-free", source: "live", checkedAt: NOW, domainRating: 10 }),
  null,
  "DR: an EQUAL-timestamp result is refused (same observation twice)",
);
eq(
  liveVendorMetricPatch(vendorNow, { kind: "dr-free", source: "live", checkedAt: NOW + DAY, domainRating: 10 }),
  { liveDomainRating: 10, liveDrCheckedAt: NOW + DAY },
  "DR: a NEWER live result is written",
);
eq(
  liveVendorMetricPatch(vendorNow, { kind: "traffic", source: "live", checkedAt: NOW - DAY, traffic: 1 }),
  null,
  "Traffic: an OLDER live result is refused",
);
eq(
  liveVendorMetricPatch(vendorNow, { kind: "traffic", source: "live", checkedAt: NOW + DAY, traffic: 1 }),
  { liveTraffic: 1, liveTrafficCheckedAt: NOW + DAY },
  "Traffic: a NEWER live result is written",
);
// Per-field, not per-row: a fresh DR check must not drag a stale traffic value in.
eq(
  liveVendorMetricPatch({ ...vendorNow, liveDrCheckedAt: NOW - 90 * DAY }, {
    kind: "dr-free",
    source: "live",
    checkedAt: NOW - DAY,
    domainRating: 10,
  }),
  { liveDomainRating: 10, liveDrCheckedAt: NOW - DAY },
  "DR and Traffic are compared independently (stale DR updates while fresh traffic is untouched)",
);
eq(
  liveVendorMetricPatch({}, { kind: "dr-free", source: "live", checkedAt: NOW, domainRating: 7 }),
  { liveDomainRating: 7, liveDrCheckedAt: NOW },
  "an empty vendor accepts the first live value",
);
eq(
  liveVendorMetricPatch({}, { kind: "dr-free", source: "live", checkedAt: NOW }),
  null,
  "a live result with no value writes nothing",
);
eq(
  liveVendorMetricPatch({}, { kind: "dr-free", source: "live", checkedAt: NOW, domainRating: 0 }),
  { liveDomainRating: 0, liveDrCheckedAt: NOW },
  "DR 0 is written (not swallowed by a truthiness check)",
);

// --- 6. import never overwrites live ---------------------------------------
console.log("\n[6] an IMPORT can never reach a live* field");
for (const [label, vendor] of [
  ["a vendor with a live value", vendorNow],
  ["a vendor with NOTHING on file", {}],
  ["a vendor whose live value is ancient", { liveDomainRating: 55, liveDrCheckedAt: NOW - 3650 * DAY }],
] as const) {
  eq(
    liveVendorMetricPatch(vendor, { kind: "dr-free", source: "import", checkedAt: NOW + 10 * DAY, domainRating: 99 }),
    null,
    `import DR refused for ${label} — even dated newer than everything`,
  );
  eq(
    liveVendorMetricPatch(vendor, { kind: "traffic", source: "import", checkedAt: NOW + 10 * DAY, traffic: 99 }),
    null,
    `import traffic refused for ${label}`,
  );
}

// --- 7. import appends stay idempotent -------------------------------------
console.log("\n[7] import mirroring is append-only AND idempotent");
const w = (host: string, dr: number): MetricWrite => ({
  domainKey: host,
  host,
  kind: "dr-free",
  source: "import",
  checkedAt: NOW,
  method: "import:test.csv",
  domainRating: dr,
});
eq(planImportAppends([w("a.com", 40)], new Map()).length, 1, "a first observation is appended");
eq(
  planImportAppends([w("a.com", 40)], indexMetricRows([row({ host: "a.com", source: "import", domainRating: 40 })])).length,
  0,
  "re-dropping the SAME file appends nothing (no unbounded growth)",
);
eq(
  planImportAppends([w("a.com", 41)], indexMetricRows([row({ host: "a.com", source: "import", domainRating: 40 })])).length,
  1,
  "a CHANGED number IS appended (that is what a history log is for)",
);
eq(
  planImportAppends([w("a.com", 40)], indexMetricRows([row({ host: "a.com", source: "live", domainRating: 40 })])).length,
  0,
  "an import restating what a live check already said adds nothing",
);
eq(planImportAppends([w("a.com", 40), w("a.com", 40)], new Map()).length, 1, "a file naming one domain twice appends once");
eq(planImportAppends([{ ...w("", 40) }], new Map()).length, 0, "a row with no usable host is dropped, never stored keyless");

// --- 8. against the REAL exported data (read-only) --------------------------
//
// Invariants, not counts. This section used to assert the numbers of one copy
// of the vault (25,688 vendors, 454 metric rows, "none backfilled yet"), which
// stopped being true the moment the data grew and the backfill ran — and then
// failed without proving anything. What must hold whatever the data is: the
// cache key agrees with Backlinks' idea of a host, every stored vendor domain
// that has a key is reachable by it, and every metric row is either keyed or
// recoverable by its (projectId, domainKey).
console.log("\n[8] real data — invariants that must hold however large it grows");
const vaultPath = path.join(os.homedir(), ".ranklens", "vault", "ranklens-vault.json");
if (!fs.existsSync(vaultPath)) {
  console.log("  (skipped — no vault snapshot on this machine)");
} else {
  const vault = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as Record<string, Record<string, unknown>[]>;
  const vendors = vault.linkVendor ?? [];
  const metrics = vault.domainMetricsResult ?? [];
  const entities = vault.domainEntity ?? [];
  console.log(`  (the vault holds ${vendors.length} vendors, ${metrics.length} metric rows, ${entities.length} domain entities)`);

  // The key derivation must agree with canonical.ts's displayHost, or two
  // modules would disagree about what "the same domain" means.
  const inputs = [
    ...entities.map((e) => String(e.displayHost ?? e.domainKey ?? "")),
    ...vendors.map((v) => String(v.domain ?? "")),
  ];
  // Keys are punycode (ASCII) on both sides now; displayHost keeps the text as
  // given, so an IDN is compared through canonicalHost.
  const mismatches = inputs.filter(
    (s) => metricsHost(s) !== "" && metricsHost(s) !== canonicalHost(domainKeys(s).displayHost),
  );
  eq(mismatches.length, 0, `metricsHost() === canonicalHost(displayHost) across all ${inputs.length} real hosts`);

  // applyLiveMetricToVendors matches vendors with an EQUALITY read on the
  // indexed `domain` field, asking for every stored spelling of the key. So a
  // stored domain is reachable when it is the key itself or one of its aliases
  // — Unicode IDNs are stored in Unicode and must stay reachable without being
  // rewritten. A value with no usable key at all (a junk "domain" cell) is
  // correctly refused one, and is reported rather than failed.
  const unreachable = vendors.filter((v) => {
    const d = String(v.domain ?? "");
    const k = metricsHost(d);
    return !!k && !hostAliases(k).includes(d);
  });
  eq(unreachable.map((v) => v.domain), [], "every stored vendor.domain that has a cache key is reachable by it");
  const keyless = vendors.filter((v) => !metricsHost(String(v.domain ?? "")));
  console.log(`  (${keyless.length} vendor row(s) have no usable domain and are refused a key: ${JSON.stringify(keyless.slice(0, 3).map((v) => v.domain))})`);
  const idns = vendors.filter((v) => /[^\x20-\x7e]/.test(String(v.domain ?? "")));
  eq(
    idns.filter((v) => {
      const k = metricsHost(String(v.domain));
      return /^[\x21-\x7e]+$/.test(k) && hostAliases(k).includes(String(v.domain));
    }).length,
    idns.length,
    `every Unicode IDN vendor (${idns.length}) gets an ASCII cache key whose aliases include its stored spelling`,
  );

  // Every metric row can be found by the cache: it carries a canonical host, or
  // it is a pre-v9 row a DomainEntity resolves (unstampedRowsForDomain).
  const entityKeys = new Set(entities.map((e) => `${e.projectId} ${e.domainKey}`));
  const lost = metrics.filter((m) => {
    if (typeof m.host === "string" && m.host) return metricsHost(m.host) !== canonicalHost(m.host);
    return !entityKeys.has(`${m.projectId} ${m.domainKey}`);
  });
  eq(lost.length, 0, "every metric row carries a canonical host, or is a pre-v9 row its DomainEntity still resolves");
  const bad = metrics.filter((m) => m.source !== undefined && m.source !== "live" && m.source !== "import");
  eq(bad.length, 0, 'every stamped row is source "live" or "import" — nothing else can reach the TTL gate');

  // The overlap the shared cache actually buys, by the exact-host key (reported).
  const metricHosts = new Set(metrics.map((m) => (typeof m.host === "string" ? m.host : "")).filter(Boolean));
  const vendorHosts = new Set(vendors.map((v) => metricsHost(String(v.domain ?? ""))).filter(Boolean));
  console.log(`  (${[...metricHosts].filter((h) => vendorHosts.has(h)).length} vendors exact-host-match a Backlinks check)`);
}

console.log(failures === 0 ? "\nAll metrics-cache checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
