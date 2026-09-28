// ---------------------------------------------------------------------------
// The one canonical answer to "what is DR / organic traffic for host X".
//
// Before this module there were two, and they never spoke:
//
//   • Backlinks wrote db.domainMetricsResult, PROJECT-SCOPED, with a 30-day TTL.
//   • Marketplace wrote liveDomainRating/liveTraffic straight onto the vendor
//     row with NO TTL at all — so clicking "Check (10 units)" twice on one
//     vendor billed 20 Ahrefs units for one number, and a check already paid for
//     in Backlinks (74 of the 25,688 vendors host-match a Backlinks domain
//     today) bought nothing in Marketplace.
//
// domainMetricsResult is now the shared, GLOBAL cache both modules read before
// they spend, and both modules write after they spend. The vendor row keeps its
// denormalized liveDomainRating/liveTraffic copy — a 25,688-row table cannot do
// a cross-table lookup per render — so "sync" here means WRITE BOTH, READ CACHE
// FIRST.
//
// --- THE CACHE KEY: EXACT HOST, NOT REGISTRABLE DOMAIN ----------------------
//
// `host` is the exact hostname, lowercased, `www.` stripped — NOT the PSL
// registrable domain that `domainKey` holds. Ahrefs reports subdomains
// separately and they genuinely differ: money.mymotherlode.com has its own DR,
// unrelated to mymotherlode.com's. Keying the cache on the registrable domain
// would let a check paid for on the parent silently answer for the subdomain
// (and vice versa) with a number that is simply wrong. Correctness over
// cache-hit rate, deliberately — a lower hit rate costs units, a wrong hit
// costs a link-buying decision.
//
// --- IMPORTS ARE SHARED, BUT NEVER COUNT AS A CHECK -------------------------
//
// `source: "import"` rows are stored and readable (an imported DR should be
// visible in both modules), but they are IGNORED when computing freshness. Only
// `source: "live"` — a real Ahrefs call RankLens made and can date — satisfies
// the 30-day reuse window. A CSV of unknown age must never stand in for a
// verified check.
//
// --- THE TWO WRITE RULES, ENFORCED HERE AND NOWHERE ELSE --------------------
//
//   RULE A (never clobber newer with older): every write compares timestamps
//   and keeps the fresher value. See liveVendorMetricPatch().
//   RULE B (import never overwrites live): an imported number can only ever
//   reach importDomainRating/importTraffic. liveVendorMetricPatch() refuses a
//   non-live source outright rather than relying on callers to be careful.
//
// Nothing in this module deletes a domainMetricsResult row. It is an
// append-only log: it is the record of what was paid for and when, and a row
// removed from it is quota that can be spent twice.
// ---------------------------------------------------------------------------

import { db, uid } from "@/lib/db";
import { domainKeys } from "@/lib/backlinks/canonical";
import type { DomainMetricsResult } from "@/lib/backlinks/types";
import type { LinkVendor } from "@/lib/marketplace/types";
import {
  bestCachedMetric,
  cacheKey,
  canonicalHost,
  fillMetricGaps,
  hostAliases,
  indexMetricRows,
  metricValue,
  metricsHost,
  unicodeHost,
  type HostMetricsEntry,
  type MetricFill,
  type MetricKind,
  type MetricsCache,
} from "@/lib/metricsCore";

// The pure half (host keys, folding rows, filling gaps) lives in metricsCore.ts
// so the MCP can use it; everything is re-exported for existing callers.
export { bestCachedMetric, cacheKey, canonicalHost, fillMetricGaps, hostAliases, indexMetricRows, metricValue, metricsHost, unicodeHost };
export type { HostMetricsEntry, MetricFill, MetricKind, MetricsCache };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Neither DR nor organic traffic moves hour to hour — 30 days matches the
 * index-check TTL the Backlinks module already used. Lives here rather than in
 * domainMetrics.ts so the Marketplace gate and the Backlinks gate cannot drift
 * to different windows.
 */
export const METRIC_TTL_MS = 30 * DAY_MS;


/**
 * Where a stored number came from.
 *
 * "live"   — an Ahrefs call RankLens made itself, at a timestamp it observed.
 *            The ONLY provenance that can satisfy the TTL and stop a spend.
 * "import" — a CSV / marketplace export of unknown recency. Readable, shareable
 *            between modules, never a substitute for a check.
 */
export type MetricSource = "live" | "import";

/** Ahrefs units per site-explorer/metrics request; the free DR endpoint is 0. */
export const UNITS_PER_TRAFFIC_CALL = 10;

/** What one check of this kind costs, so "units saved" is derived, never retyped. */
export function unitsFor(kind: MetricKind): number {
  return kind === "traffic" ? UNITS_PER_TRAFFIC_CALL : 0;
}

// --- reading ----------------------------------------------------------------

/**
 * Read the GLOBAL cache for these hosts. No projectId filter, by design: a check
 * paid for while working one client covers every other client, and the
 * Marketplace (which has no project at all) reads the same rows the Backlinks
 * module wrote.
 */
export async function readMetricsCache(hosts: Iterable<string>): Promise<MetricsCache> {
  const wanted = [...new Set([...hosts].filter(Boolean).flatMap(hostAliases))];
  if (wanted.length === 0) return new Map();
  const rows = await db.domainMetricsResult.where("host").anyOf(wanted).toArray();
  return indexMetricRows(rows);
}

/** True when this entry holds a LIVE result young enough to reuse instead of re-buying. */
export function isLiveFresh(entry: HostMetricsEntry | undefined, now: number, ttlMs = METRIC_TTL_MS): boolean {
  const live = entry?.live;
  if (!live) return false;
  // `now - checkedAt < ttl`, and a checkedAt in the future (clock skew, a
  // hand-edited row) counts as fresh rather than as an error — the alternative
  // is spending units because a clock was wrong.
  return now - live.checkedAt < ttlMs;
}

/** Every stored row for one host, newest first — the raw material a detail sidebar formats. */
export async function rowsForHost(host: string): Promise<DomainMetricsResult[]> {
  const key = metricsHost(host);
  if (!key) return [];
  const rows = await db.domainMetricsResult.where("host").anyOf(hostAliases(key)).toArray();
  return rows.sort((a, b) => b.checkedAt - a.checkedAt);
}

/**
 * The rows for one (projectId, domainKey) that the host-keyed read CANNOT see,
 * because they predate v9 and carry no `host`.
 *
 * This exists so a sidebar can keep showing a check that really happened
 * BEFORE anyone runs backfillMetricsHosts(). Without it, all 454 of this user's
 * existing checks read as "Not checked yet" the moment this ships — history
 * that looks deleted, on a database that has already lost data once, with the
 * only remedy being a devtools command nothing in the UI mentions.
 *
 * DISPLAY ONLY. These rows are deliberately never fed to the freshness cache:
 * a row with no `source` is not proof that money was spent, and letting one stop
 * a check would be reusing a number on the strength of a guess. Showing it costs
 * nothing and loses nothing; trusting it could cost a wrong buying decision.
 * Reads the v5 [projectId+kind+domainKey] index, so it is two key lookups rather
 * than a table scan.
 *
 * KEYED ON domainKey, NOT host — the one place in this module that is, and only
 * because a pre-v9 row does not record which exact host it was about; that
 * information was never written down. So if one project ever held two entities
 * under a single registrable domain, both sidebars would list the same legacy
 * rows. Acceptable precisely because these rows are inert: they cannot gate a
 * spend, cannot be written anywhere, and cannot overwrite anything. (Zero real
 * rows are affected today — all 454 sit under 454 distinct domainKeys.) The
 * alternative, showing nothing, loses more than an ambiguous label costs.
 */
export async function unstampedRowsForDomain(projectId: string, domainKey: string): Promise<DomainMetricsResult[]> {
  if (!projectId || !domainKey) return [];
  const rows = await db.domainMetricsResult
    .where("[projectId+kind+domainKey]")
    .anyOf([
      [projectId, "dr-free", domainKey],
      [projectId, "traffic", domainKey],
    ])
    .toArray();
  return rows.filter((r) => !r.host).sort((a, b) => b.checkedAt - a.checkedAt);
}

// --- writing ----------------------------------------------------------------

/**
 * One row to append. `projectId` and `domainKey` are PROVENANCE — they say who
 * asked and which registrable domain it rolled up to — and are kept because the
 * 454 existing rows and companionSync.ts's project-scoped push depend on them.
 * `host` is the identity everything MATCHES on.
 */
export interface MetricWrite {
  /** Set when a project's Backlinks module initiated the check; absent for a global Marketplace check. */
  projectId?: string;
  domainKey: string;
  host: string;
  kind: MetricKind;
  source: MetricSource;
  checkedAt: number;
  method: string;
  domainRating?: number;
  orgTraffic?: number;
  orgKeywords?: number;
  paidTraffic?: number;
  unitsUsed?: number;
  error?: string;
}

/**
 * Append to the log. bulkAdd, never bulkPut: every row here is a distinct
 * observation at a distinct moment, and a put keyed on anything but a fresh uid
 * would overwrite the record of a check that was already paid for.
 *
 * A write whose host can't be derived is still STORED, just without a `host`
 * property — the same shape as the rows that predate v9. It is invisible to a
 * cache read (never wrongly matched) but it is still in the log, and that
 * matters: this table is the record of what was paid for and when, so dropping
 * a result because we couldn't name its host would silently lose the evidence
 * of a spend. Import mirroring never reaches this branch — both importers, and
 * planImportAppends, discard hostless rows before they get here, because an
 * import row with no identity is noise rather than a receipt.
 */
export async function appendMetricResults(writes: readonly MetricWrite[]): Promise<number> {
  const rows: DomainMetricsResult[] = [];
  for (const w of writes) {
    rows.push({
      id: uid(),
      projectId: w.projectId,
      domainKey: w.domainKey,
      // Omitted rather than set to "" when absent: IndexedDB indexes a record
      // only when the keyPath is present, and "" would be a real, matchable key.
      ...(w.host ? { host: w.host } : {}),
      kind: w.kind,
      source: w.source,
      checkedAt: w.checkedAt,
      method: w.method,
      domainRating: w.domainRating,
      orgTraffic: w.orgTraffic,
      orgKeywords: w.orgKeywords,
      paidTraffic: w.paidTraffic,
      unitsUsed: w.unitsUsed,
      error: w.error,
    });
  }
  if (rows.length === 0) return 0;
  await db.domainMetricsResult.bulkAdd(rows);
  return rows.length;
}

/**
 * The writes whose exact observation — same host, kind and checkedAt — the log
 * does not already hold.
 *
 * A live row's checkedAt is the companion's own timestamp for that one call, so
 * an equal triple is the same paid call arriving twice. That now happens by
 * design: a job is banked as it runs AND re-banked from the companion after a
 * reload interrupted it. Appending it again would lose nothing, but the log
 * would then claim two spends for one. Hostless writes pass straight through —
 * there is nothing to compare them on, and a receipt is never dropped.
 */
export async function withoutLoggedObservations(writes: readonly MetricWrite[]): Promise<MetricWrite[]> {
  const hosts = [...new Set(writes.map((w) => w.host).filter(Boolean))];
  if (hosts.length === 0) return writes.slice();
  const logged = await db.domainMetricsResult.where("host").anyOf(hosts.flatMap(hostAliases)).toArray();
  const seen = new Set(logged.map((r) => `${canonicalHost(r.host ?? "")}\u0000${r.kind}\u0000${r.checkedAt}`));
  return writes.filter((w) => !w.host || !seen.has(`${w.host}\u0000${w.kind}\u0000${w.checkedAt}`));
}

/**
 * Of these import writes, the ones about a host some Backlinks DomainEntity IS.
 *
 * The import mirror exists so the Backlinks tables can fill a gap from a
 * Marketplace export (fillMetricGaps), and that is its only reader. Mirroring
 * every row of a 25,000-domain export put 50,000 permanent rows into an
 * append-only, vault-synced, shrink-guarded table to serve the few dozen hosts
 * that actually match a Backlinks domain — on a vault already too big to parse.
 * The vendor row keeps its own copy of every number either way. One keyed read
 * on the domainKey index per batch.
 */
export async function forBacklinkHosts(writes: readonly MetricWrite[]): Promise<MetricWrite[]> {
  // Both spellings: entities built before Backlinks punycoded its keys still
  // carry an IDN's Unicode domainKey.
  const keys = [...new Set(writes.map((w) => w.domainKey).filter(Boolean).flatMap(hostAliases))];
  if (keys.length === 0) return [];
  const entities = await db.domainEntity.where("domainKey").anyOf(keys).toArray();
  const hosts = new Set(entities.map((e) => metricsHost(e.displayHost || e.domainKey)).filter(Boolean));
  return writes.filter((w) => hosts.has(w.host));
}

/**
 * The imported-metrics half of the append path, with the one thing the live
 * path must never have: value-level de-duplication.
 *
 * Re-dropping the same 25,688-row Ahrefs export is a normal thing to do, and
 * appending 25,688 identical rows every time would grow an append-only table
 * without adding a single fact. So an import row is written only when it says
 * something the newest import row for that (host, kind) does not already say —
 * a first observation, or a genuinely CHANGED number, which is exactly what a
 * history log is for. Nothing is ever rewritten or deleted to achieve this.
 *
 * Live rows deliberately get no such treatment: two live checks a minute apart
 * are two spends, and the log has to show both.
 */
export function planImportAppends(
  incoming: readonly MetricWrite[],
  existing: MetricsCache,
): MetricWrite[] {
  const out: MetricWrite[] = [];
  // Tracks what THIS batch has already queued, so a file naming the same domain
  // twice doesn't queue it twice.
  const queued = new Map<string, number | undefined>();
  for (const w of incoming) {
    if (!w.host) continue;
    const value = w.kind === "traffic" ? w.orgTraffic : w.domainRating;
    if (value === undefined) continue;
    const key = cacheKey(w.host, w.kind);
    if (queued.has(key)) {
      if (queued.get(key) === value) continue;
    } else {
      const prior = existing.get(key)?.any;
      // Compare against the newest row of ANY provenance: if a live check
      // already recorded this exact number, an import row restating it adds
      // nothing. It cannot suppress a real change, because a different value
      // always appends.
      if (prior && prior.source === "import" && metricValue(prior) === value) continue;
      if (prior && prior.source === "live" && metricValue(prior) === value) continue;
    }
    queued.set(key, value);
    out.push(w);
  }
  return out;
}

// --- the vendor denormalization ---------------------------------------------

/** The only LinkVendor fields any metric write is allowed to touch. */
export type VendorMetricFields = Pick<
  LinkVendor,
  "liveDomainRating" | "liveDrCheckedAt" | "liveTraffic" | "liveTrafficCheckedAt"
>;

export interface IncomingMetric {
  kind: MetricKind;
  source: MetricSource;
  checkedAt: number;
  /** kind === "dr-free" */
  domainRating?: number;
  /** kind === "traffic" */
  traffic?: number;
}

/**
 * The patch a live result should make to a vendor row — or null when it must
 * make none. Pure, so both rules below are testable without a database.
 *
 * RULE B, import never overwrites live. Enforced by the first guard, as a
 * refusal rather than as a convention: the function has no branch that can
 * write liveDomainRating/liveTraffic from a non-live source, so no caller can
 * get it wrong by passing the wrong thing. Imported numbers belong in
 * importDomainRating/importTraffic and are written by the importers, which is
 * the long-standing provenance rule in marketplace/types.ts — a live check must
 * never be silently overwritten by, or silently overwrite, a CSV value of
 * unknown age.
 *
 * RULE A, never replace a newer value with an older one. Enforced per FIELD,
 * not per row: DR and traffic carry their own checkedAt on the vendor record and
 * are compared independently, so a stale traffic number can't ride in on a fresh
 * DR check. The comparison is `incoming.checkedAt > existing checkedAt` — strict,
 * because an equal timestamp is the same observation arriving twice and
 * rewriting it would only churn updatedAt.
 *
 * The direction that actually bites: a Backlinks sweep replaying a 40-day-old
 * cached row onto a vendor that was live-checked this morning. That is an older
 * value meeting a newer one, and this returns null for it.
 */
export function liveVendorMetricPatch(
  vendor: VendorMetricFields,
  incoming: IncomingMetric,
): Partial<LinkVendor> | null {
  if (incoming.source !== "live") return null; // RULE B

  if (incoming.kind === "dr-free") {
    if (incoming.domainRating == null) return null;
    const existingAt = vendor.liveDrCheckedAt;
    if (existingAt != null && incoming.checkedAt <= existingAt) return null; // RULE A
    return { liveDomainRating: incoming.domainRating, liveDrCheckedAt: incoming.checkedAt };
  }

  if (incoming.traffic == null) return null;
  const existingAt = vendor.liveTrafficCheckedAt;
  if (existingAt != null && incoming.checkedAt <= existingAt) return null; // RULE A
  return { liveTraffic: incoming.traffic, liveTrafficCheckedAt: incoming.checkedAt };
}

/** One live, dated, value-carrying observation, and where it was read from. */
export interface LiveObservation {
  checkedAt: number;
  value: number;
  /** "cache" = a domainMetricsResult row; "vendor" = the vendor row's own denormalized live field. */
  from: "cache" | "vendor";
}

/**
 * The vendor row's own liveDomainRating/liveTraffic, read as what it is: a live
 * Ahrefs observation with a timestamp we recorded.
 *
 * That is a provenance claim, and it is structurally enforced rather than
 * assumed: liveVendorMetricPatch() is the ONLY writer of those four fields in
 * the codebase and it refuses any source that isn't "live", so a value sitting
 * in liveTraffic cannot have come from a CSV. A field with a value but no
 * checkedAt is ignored — an undated number can't be aged, so it can't satisfy a
 * 30-day window.
 *
 * Why this matters more than it looks: 42 of the 25,688 vendors carry a live
 * traffic check from the last few weeks and NO cache row, because the cache
 * didn't exist when they were checked. Reading only domainMetricsResult would
 * re-buy every one of them at 10 units — 420 units to re-learn numbers already
 * on disk — unless an operator first typed backfillMetricsHosts() into a
 * devtools console. Deriving the same fact from the vendor row makes that
 * saving structural instead of conditional on a manual step.
 */
export function vendorLiveObservation(
  vendor: VendorMetricFields,
  kind: MetricKind,
): LiveObservation | undefined {
  if (kind === "dr-free") {
    if (vendor.liveDomainRating == null || vendor.liveDrCheckedAt == null) return undefined;
    return { checkedAt: vendor.liveDrCheckedAt, value: vendor.liveDomainRating, from: "vendor" };
  }
  if (vendor.liveTraffic == null || vendor.liveTrafficCheckedAt == null) return undefined;
  return { checkedAt: vendor.liveTrafficCheckedAt, value: vendor.liveTraffic, from: "vendor" };
}

/**
 * The freshest live observation for one (host, kind) across BOTH stores — the
 * shared cache and the vendor row's denormalized copy — newest wins.
 *
 * Ties go to the cache row: at an equal timestamp the two are the same
 * observation, and the cache row is the one that carries the method and the
 * units it cost.
 */
export function bestLiveObservation(
  entry: HostMetricsEntry | undefined,
  vendor: VendorMetricFields | undefined,
  kind: MetricKind,
): LiveObservation | undefined {
  const row = entry?.live;
  const rowValue = row ? metricValue(row) : undefined;
  const fromCache: LiveObservation | undefined =
    row && rowValue !== undefined ? { checkedAt: row.checkedAt, value: rowValue, from: "cache" } : undefined;
  const fromVendor = vendor ? vendorLiveObservation(vendor, kind) : undefined;
  if (!fromCache) return fromVendor;
  if (!fromVendor) return fromCache;
  return fromVendor.checkedAt > fromCache.checkedAt ? fromVendor : fromCache;
}

/** True when this observation is young enough to reuse instead of re-buying. Same window, same comparison as isLiveFresh(). */
export function isObservationFresh(obs: LiveObservation | undefined, now: number, ttlMs = METRIC_TTL_MS): boolean {
  return obs != null && now - obs.checkedAt < ttlMs;
}

/**
 * The vendor rows for these canonical hosts, grouped by canonical host.
 *
 * `vendor.domain` is stored in metricsHost() form by every writer (bare,
 * lowercase, no `www.`, no path), so an indexed equality match is the
 * exact-host match — except that the IDN rows written before hosts were
 * punycoded carry the Unicode spelling. Both spellings are read, and each row
 * is filed under its canonical form, so a punycode lookup still finds the
 * Unicode-stored vendor instead of missing it (and, on an import, minting a
 * duplicate beside it). Usable inside a caller's transaction.
 */
export async function vendorRowsByHost(hosts: readonly string[]): Promise<Map<string, LinkVendor[]>> {
  const out = new Map<string, LinkVendor[]>();
  const wanted = [...new Set(hosts.filter(Boolean).flatMap(hostAliases))];
  if (wanted.length === 0) return out;
  for (const v of await db.linkVendor.where("domain").anyOf(wanted).toArray()) {
    const key = canonicalHost(v.domain);
    const list = out.get(key);
    if (list) list.push(v);
    else out.set(key, [v]);
  }
  return out;
}

/**
 * Apply a live result to every vendor row whose domain IS this host.
 *
 * Read and write inside ONE transaction, from the row as it is on disk rather
 * than from a React prop: the prop can be seconds stale, and rule A is only
 * meaningful if it compares against what is actually stored.
 */
export async function applyLiveMetricToVendors(
  host: string,
  incoming: IncomingMetric,
): Promise<number> {
  if (!host || incoming.source !== "live") return 0;
  return db.transaction("rw", db.linkVendor, async () => {
    const rows = (await vendorRowsByHost([host])).get(host) ?? [];
    if (rows.length === 0) return 0;
    const now = Date.now();
    const toPut: LinkVendor[] = [];
    for (const v of rows) {
      const patch = liveVendorMetricPatch(v, incoming);
      if (!patch) continue;
      toPut.push({ ...v, ...patch, updatedAt: now });
    }
    if (toPut.length) await db.linkVendor.bulkPut(toPut);
    return toPut.length;
  });
}

/** Same rules, but for the many-hosts case a Backlinks sweep produces. One transaction, one indexed read. */
export async function applyLiveMetricsToVendors(
  incoming: ReadonlyMap<string, IncomingMetric>,
): Promise<number> {
  const hosts = [...incoming.keys()].filter(Boolean);
  if (hosts.length === 0) return 0;
  return db.transaction("rw", db.linkVendor, async () => {
    const rows = [...(await vendorRowsByHost(hosts)).values()].flat();
    if (rows.length === 0) return 0;
    const now = Date.now();
    const toPut: LinkVendor[] = [];
    for (const v of rows) {
      const m = incoming.get(canonicalHost(v.domain));
      if (!m) continue;
      const patch = liveVendorMetricPatch(v, m);
      if (!patch) continue;
      toPut.push({ ...v, ...patch, updatedAt: now });
    }
    if (toPut.length) await db.linkVendor.bulkPut(toPut);
    return toPut.length;
  });
}

// --- the operator-invoked backfill ------------------------------------------

export interface MetricsBackfillResult {
  /** Pre-existing domainMetricsResult rows that gained `host` (and `source: "live"`). */
  metricRowsStamped: number;
  /** Cache rows seeded from vendors that already carried a live-checked DR/traffic. */
  vendorsSeeded: number;
  /** Rows and vendors that were already complete — the number a second run reports as `metricRowsStamped` on the first. */
  skipped: number;
}

/**
 * Stamp `host` + `source` onto the domainMetricsResult rows that predate this
 * module, and seed cache rows from vendors that already carry a live-checked
 * DR/traffic.
 *
 * CALL SIGNATURE — operator-invoked, in the browser devtools console, once:
 *
 *     await __ranklens.backfillMetricsHosts()
 *     // → { metricRowsStamped: 454, vendorsSeeded: 48, skipped: 0 }
 *
 * It is NOT called on boot, NOT from a Dexie upgrade hook, and NOT from a
 * useEffect — same rule as the two backfills in marketplace/tags.ts, for the
 * same reason: a backfill that runs itself rewrites the database the first time
 * the app happens to load, with no confirmation and no way to say no.
 *
 * AND IT IS AN OPTIMISATION, NOT A PREREQUISITE. Nothing breaks or disappears
 * if it is never run, which is the property that makes an operator-invoked
 * backfill an acceptable design here rather than a trap:
 *   • The Backlinks sidebar still shows the 454 pre-v9 checks, via
 *     unstampedRowsForDomain() above.
 *   • The Marketplace still refuses to re-buy the 42 vendors that already
 *     carry a live traffic check, via vendorLiveObservation() above.
 * What running it adds is CROSS-MODULE reuse: after it, a Backlinks check made
 * in one project can stop a spend in another project or in the Marketplace.
 *
 * Purely additive, and that is a property of the writes, not a claim:
 *   • It only ever ADDS `host` / `source` to a row that lacks them. It uses a
 *     field-level update(), never a put() of a reconstructed object, so a field
 *     this code doesn't know about cannot be dropped.
 *   • It never changes checkedAt, domainRating, orgTraffic, projectId,
 *     domainKey, method, unitsUsed or error.
 *   • It never deletes a row.
 *   • Second run reports metricRowsStamped: 0 / vendorsSeeded: 0 and the same
 *     work as `skipped` — every decision is "is this field already present",
 *     which is stable under re-running.
 *
 * The host it stamps comes from the row's own DomainEntity (projectId +
 * domainKey → displayHost), which is the exact host that was actually sent to
 * Ahrefs. When no entity survives, or two entities with different hosts share
 * that domainKey, the row gets NO host: the registrable domain is not the host
 * that was checked whenever the check was on a subdomain, and guessing it served
 * money.mymotherlode.com's paid DR as mymotherlode.com's. `source: "live"` is
 * correct for all of them: domainMetricsResult only ever held real API calls —
 * imports have never been written to it before today.
 */
export async function backfillMetricsHosts(): Promise<MetricsBackfillResult> {
  let metricRowsStamped = 0;
  let vendorsSeeded = 0;
  let skipped = 0;

  // --- 1. stamp the existing metric rows ---
  const metricRows = await db.domainMetricsResult.toArray();
  const needStamp = metricRows.filter((r) => !r.host || !r.source);
  skipped += metricRows.length - needStamp.length;

  if (needStamp.length > 0) {
    const entities = await db.domainEntity.toArray();
    // null marks a (projectId, domainKey) that two entities with DIFFERENT
    // hosts share — the legacy row doesn't say which of them was checked.
    const hostByProjectDomain = new Map<string, string | null>();
    for (const e of entities) {
      const h = metricsHost(e.displayHost || e.domainKey);
      if (!h) continue;
      const k = `${e.projectId}\u0000${e.domainKey}`;
      const prev = hostByProjectDomain.get(k);
      hostByProjectDomain.set(k, prev === undefined || prev === h ? h : null);
    }
    for (const r of needStamp) {
      // Only an entity can say which exact host a pre-v9 check was about. The
      // old fallback to metricsHost(r.domainKey) — the REGISTRABLE domain —
      // stamped a subdomain's check onto its parent whenever the entity had
      // since been deleted (deleteProjectData removes entities but keeps these
      // rows on purpose), and a live row there suppresses a real check for 30
      // days. Unstamped, the row stays display-only via unstampedRowsForDomain().
      const host = (r.projectId ? hostByProjectDomain.get(`${r.projectId}\u0000${r.domainKey}`) : undefined) ?? undefined;
      // Only the missing fields go in the patch — an update() with just these
      // keys leaves every other property of the stored record untouched.
      const patch: Partial<DomainMetricsResult> = {};
      if (!r.host && host) patch.host = host;
      if (!r.source) patch.source = "live";
      if (Object.keys(patch).length === 0) {
        skipped += 1; // unstampable (no derivable host) — left exactly as found
        continue;
      }
      await db.domainMetricsResult.update(r.id, patch);
      metricRowsStamped += 1;
    }
  }

  // --- 2. seed cache rows from vendors already carrying a live check ---
  const vendors = await db.linkVendor.toArray();
  const seeds: MetricWrite[] = [];
  const seedHosts = new Set<string>();
  for (const v of vendors) {
    const host = metricsHost(v.domain);
    if (!host) continue;
    // domainKey is the PSL registrable domain (types.ts), NOT the host — the
    // same derivation the live vendor-check path uses. Writing the host here
    // would put a non-registrable value in a provenance field for any
    // subdomain vendor. Reached at most twice per live-checked vendor (~48
    // rows), so the tldts lookup metricsHost() deliberately avoids costs
    // nothing here.
    const domainKey = domainKeys(host).domainKey || host;
    if (v.liveDomainRating != null && v.liveDrCheckedAt != null) {
      seeds.push({
        domainKey,
        host,
        kind: "dr-free",
        source: "live",
        checkedAt: v.liveDrCheckedAt,
        method: "backfill:vendor-live-dr",
        domainRating: v.liveDomainRating,
        unitsUsed: 0,
      });
      seedHosts.add(host);
    }
    if (v.liveTraffic != null && v.liveTrafficCheckedAt != null) {
      seeds.push({
        domainKey,
        host,
        kind: "traffic",
        source: "live",
        checkedAt: v.liveTrafficCheckedAt,
        method: "backfill:vendor-live-traffic",
        orgTraffic: v.liveTraffic,
        unitsUsed: 0,
      });
      seedHosts.add(host);
    }
  }

  if (seeds.length > 0) {
    // Idempotency, and the reason a second run seeds nothing: a seed is skipped
    // when a row for that (host, kind) already exists at the SAME checkedAt —
    // i.e. this exact observation is already in the log. A vendor re-checked
    // since the last backfill has a new timestamp and does get a new row, which
    // is correct: that is a different observation.
    const existing = await db.domainMetricsResult.where("host").anyOf([...seedHosts].flatMap(hostAliases)).toArray();
    const seen = new Set(existing.map((r) => `${canonicalHost(r.host ?? "")}\u0000${r.kind}\u0000${r.checkedAt}`));
    const fresh = seeds.filter((s) => !seen.has(`${s.host}\u0000${s.kind}\u0000${s.checkedAt}`));
    skipped += seeds.length - fresh.length;
    vendorsSeeded = await appendMetricResults(fresh);
  }

  return { metricRowsStamped, vendorsSeeded, skipped };
}
