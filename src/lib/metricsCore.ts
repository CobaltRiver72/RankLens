// ---------------------------------------------------------------------------
// The shared DR/traffic cache's pure core: how a host is keyed, how stored
// checks fold into "the newest answer per host", and how empty DR/traffic
// fields are filled from it at read time.
//
// Moved unchanged out of metricsCache.ts (which re-exports all of it), because
// that file also reads and writes the browser database, and the MCP server has
// to fill a backlink's DR by exactly these rules so its numbers match the app's.
// Pure: type imports only.
// ---------------------------------------------------------------------------

import type { DomainMetricsResult } from "./backlinks/types.ts";

export type MetricKind = "dr-free" | "traffic";

// --- key derivation ---------------------------------------------------------

/**
 * The cache key: the EXACT host, lowercased, `www.` stripped, IDNs in punycode.
 *
 * Deliberately equivalent to `domainKeys(input).displayHost` (canonical.ts) for
 * every bare-host and http(s)-URL input — there is a test asserting that over
 * all 454 live metric rows and a sample of the 25,688 vendor domains — but
 * implemented without the two tldts registrable-domain lookups domainKeys()
 * performs, because the import paths call this once per row over 25k-row files
 * and the PSL answer is not wanted here.
 *
 * Accepts a bare host, a host with a path/port, a full URL, or a GSC
 * `sc-domain:` value. Returns "" for anything that doesn't reduce to a host;
 * callers must treat "" as "no cache identity" and never store it.
 */
export function metricsHost(input: string | null | undefined): string {
  let s = String(input ?? "").trim();
  if (!s) return "";
  // Strip the quoting/bracketing an exported cell can carry, same as
  // canonical.ts's unwrap().
  s = s.replace(/^[<"']+/, "").replace(/[>"']+$/, "").trim();
  if (!s) return "";
  s = s.replace(/^sc-domain:/i, ""); // GSC property form — not a scheme, no "//"
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""); // scheme
  s = s.split("/")[0].split("?")[0].split("#")[0]; // authority only
  s = s.replace(/^[^@]*@/, ""); // userinfo
  s = s.replace(/:\d+$/, ""); // port
  s = s.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  // A host has to look like a host: dot-separated labels of letters/digits/
  // hyphens, at least two of them. Rejecting the rest here keeps junk out of the
  // `host` index instead of leaving it to every caller to remember — the live
  // directory contains a row whose "domain" is literally the string "domain",
  // and that must never become a cache key.
  //
  // \p{L}\p{N} rather than [a-z0-9], deliberately: six of the 25,688 real vendor
  // rows are IDNs stored in Unicode — амикс.рф, 防犯フィルム.tokyo,
  // bañonysanchez.com and friends. An ASCII-only test silently dropped every one
  // of them out of the cache, which is exactly the "quietly does nothing" failure
  // this whole change exists to remove.
  if (!/^[\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?(\.[\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u.test(s)) return "";
  // …and then keyed in ASCII (punycode), the form the Backlinks module's own
  // canonical keys use and the form a provider is sent. Keeping the Unicode
  // spelling here made münchen.de two different hosts in the two modules, so a
  // check paid for in one never answered for the other. Rows and vendor domains
  // written before this change still carry the Unicode spelling and are never
  // rewritten: every read below asks for both spellings (hostAliases).
  return /[^\x00-\x7f]/.test(s) ? idnToAscii(s) : s;
}

/** The punycode form of a Unicode host, via the platform's own IDNA — or "" when it has none. */
function idnToAscii(s: string): string {
  try {
    const h = new URL(`https://${s}`).hostname;
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : "";
  } catch {
    return "";
  }
}

// RFC 3492, decode direction only — the platform gives toASCII (URL) but no
// toUnicode, and reading the rows stored before hosts were punycoded needs it.
const PUNY_BASE = 36;
const PUNY_TMIN = 1;
const PUNY_TMAX = 26;

function punyAdapt(delta: number, numPoints: number, firstTime: boolean): number {
  let d = firstTime ? Math.floor(delta / 700) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  while (d > ((PUNY_BASE - PUNY_TMIN) * PUNY_TMAX) >> 1) {
    d = Math.floor(d / (PUNY_BASE - PUNY_TMIN));
    k += PUNY_BASE;
  }
  return k + Math.floor(((PUNY_BASE - PUNY_TMIN + 1) * d) / (d + 38));
}

/** One label's punycode payload (after "xn--") decoded, or null when it isn't valid punycode. */
function decodePunycode(input: string): string | null {
  const out: number[] = [];
  let n = 128;
  let i = 0;
  let bias = 72;
  const basic = Math.max(0, input.lastIndexOf("-"));
  for (let j = 0; j < basic; j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return null;
    out.push(c);
  }
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length; ) {
    const oldi = i;
    for (let w = 1, k = PUNY_BASE; ; k += PUNY_BASE) {
      if (idx >= input.length) return null;
      const c = input.charCodeAt(idx++);
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 97 : PUNY_BASE;
      if (digit >= PUNY_BASE) return null;
      i += digit * w;
      const t = k <= bias ? PUNY_TMIN : k >= bias + PUNY_TMAX ? PUNY_TMAX : k - bias;
      if (digit < t) break;
      w *= PUNY_BASE - t;
    }
    const len = out.length + 1;
    bias = punyAdapt(i - oldi, len, oldi === 0);
    n += Math.floor(i / len);
    i %= len;
    out.splice(i++, 0, n);
  }
  try {
    return String.fromCodePoint(...out);
  } catch {
    return null;
  }
}

/** The Unicode spelling of a (punycode) host — how a row written before hosts were punycoded stores it. */
export function unicodeHost(host: string): string {
  if (!host.includes("xn--")) return host;
  return host
    .split(".")
    .map((l) => (l.startsWith("xn--") ? (decodePunycode(l.slice(4)) ?? l) : l))
    .join(".");
}

/**
 * Every stored spelling one canonical host can have: itself, plus — for an IDN
 * — the Unicode form older rows carry. What every host-keyed READ asks for, so
 * a metric already paid for under the old spelling stays reachable without a
 * single stored row being rewritten.
 */
export function hostAliases(host: string): string[] {
  const u = unicodeHost(host);
  return u === host ? [host] : [host, u];
}

/**
 * The canonical key for a host AS STORED. Everything written since hosts were
 * punycoded is already canonical, so only a stored Unicode spelling pays for
 * a conversion — the cheap path matters, because indexMetricRows runs this
 * over every row in the table.
 */
export function canonicalHost(stored: string): string {
  return /[^\x00-\x7f]/.test(stored) ? metricsHost(stored) || stored : stored;
}

/** Map key for one (host, kind) pair. NUL-joined so no host/kind pair can collide with another. */
export function cacheKey(host: string, kind: MetricKind): string {
  return `${host}\u0000${kind}`;
}

export interface HostMetricsEntry {
  /**
   * Newest LIVE, error-free result carrying an actual value. The only thing
   * isLiveFresh() will look at, and therefore the only thing that can stop a
   * spend.
   */
  live?: DomainMetricsResult;
  /**
   * Newest result of ANY provenance (live or import) carrying a value — for
   * DISPLAY only. Never consulted for freshness.
   */
  any?: DomainMetricsResult;
}

export type MetricsCache = Map<string, HostMetricsEntry>;

/** The value this row actually carries for its kind, or undefined if it carries none. */
export function metricValue(r: DomainMetricsResult): number | undefined {
  // `!= null` rather than a truthiness check on purpose: DR 0 and traffic 0 are
  // real, meaningful answers about a domain and must not read as "missing".
  return r.kind === "traffic" ? (r.orgTraffic ?? undefined) : (r.domainRating ?? undefined);
}

/**
 * Fold rows into the latest-per-(host, kind) cache. Pure — the Dexie read is
 * readMetricsCache() below, so every rule in here is testable against the real
 * exported rows without a database.
 *
 * Rows with no `host` are skipped: they predate this module and carry no exact-
 * host identity we are willing to guess at. backfillMetricsHosts() is what
 * brings them in, deriving the host from their DomainEntity's displayHost.
 */
export function indexMetricRows(rows: Iterable<DomainMetricsResult>): MetricsCache {
  const out: MetricsCache = new Map();
  for (const r of rows) {
    if (!r.host) continue;
    if (r.error) continue; // a failed check is history, not an answer
    if (metricValue(r) === undefined) continue;
    // Keyed canonically, so a row stored under an IDN's old Unicode spelling
    // answers for the punycode host every caller now asks about.
    const key = cacheKey(canonicalHost(r.host), r.kind);
    let entry = out.get(key);
    if (!entry) {
      entry = {};
      out.set(key, entry);
    }
    if (!entry.any || r.checkedAt > entry.any.checkedAt) entry.any = r;
    // `=== "live"` and not `!== "import"`: a row whose source we cannot read is
    // not proof that money was spent, and treating it as live would skip a check
    // on the strength of a guess.
    if (r.source === "live" && (!entry.live || r.checkedAt > entry.live.checkedAt)) entry.live = r;
  }
  return out;
}

/** One cached answer, ready to display: the number, plus whether money bought it. */
export interface MetricFill {
  value: number;
  /** `checkedAt` of the row, when that row was a PAID live check. Undefined for an imported row. */
  liveAt?: number;
}

/**
 * Best cached answer for one (host, kind), or undefined when the cache holds none.
 *
 * Newest wins regardless of source — the freshest observation is the truest one,
 * and a live row from March is not a better answer than an import from today.
 * `liveAt` is set only when that winning row was genuinely live, so a UI can
 * never label an imported figure as something the user paid for.
 */
export function bestCachedMetric(
  cache: MetricsCache,
  host: string,
  kind: MetricKind,
): MetricFill | undefined {
  const row = cache.get(cacheKey(host, kind))?.any;
  if (!row) return undefined;
  const value = metricValue(row);
  // indexMetricRows() already drops value-less rows; this keeps the type honest
  // rather than asserting non-null and trusting a function two files away.
  if (value === undefined) return undefined;
  return { value, ...(row.source === "live" ? { liveAt: row.checkedAt } : {}) };
}

/**
 * Fill EMPTY DR/traffic fields on backlink rows from the shared metrics cache.
 *
 * This exists because of a bug that cost real money. A live Ahrefs check writes
 * db.domainMetricsResult, but the Backlinks tables render DR and traffic off
 * LinkEntity/DomainEntity, which reconcile.ts builds from IMPORTED CSV columns
 * only (reconcile.ts:483-495). The two never met, so hundreds of domains whose
 * numbers had genuinely been bought still showed "—" on the screens that asked
 * for them: the checks ran, the units were spent, the answer was invisible.
 *
 * Merged at READ time and never written back, because reconcile rebuilds those
 * entities from imports on every recompute and would erase it. Import wins when
 * present — it is the tool's own reported figure for that link set, and silently
 * replacing it would undo the import-vs-live provenance separation the rest of
 * this module maintains. The cache only fills gaps.
 */
export function fillMetricGaps<T>(
  rows: readonly T[],
  cache: MetricsCache,
  read: (row: T) => { host: string | null | undefined; dr?: number; traffic?: number },
  merge: (row: T, fill: { dr?: MetricFill; traffic?: MetricFill }) => T,
): readonly T[] {
  if (cache.size === 0) return rows;
  return rows.map((row) => {
    const cur = read(row);
    const host = metricsHost(cur.host);
    if (!host) return row;
    const dr = cur.dr == null ? bestCachedMetric(cache, host, "dr-free") : undefined;
    const traffic = cur.traffic == null ? bestCachedMetric(cache, host, "traffic") : undefined;
    if (!dr && !traffic) return row;
    return merge(row, { dr, traffic });
  });
}
