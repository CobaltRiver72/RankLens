// Today's vault, as a pre-v9 browser would have held it.
//
// metrics_migration_check and metrics_fixes_check prove the v8 → v9 metrics
// migration and its backfill on REAL data. They were written against a copy of
// the vault taken before the backfill had ever run, and asserted that copy's
// counts (25,688 vendors, 454 metric rows, 454 domain entities). The vault has
// since been migrated for real — every metric row now carries `host` and
// `source`, and the backfill's own seed rows are in it — and has grown, so the
// suites failed without proving anything.
//
// This rebuilds the pre-migration state from whatever the vault holds NOW: the
// two fields v9 added are stripped from the metric rows, and the rows v9 wrote
// that could not have existed before it (the backfill's seeds, imported
// figures) are dropped. The suites then derive every expected count from it,
// so they keep testing the migration on real data as the data grows.
//
// Read-only: it works on the parsed object it is given and writes nothing.

type Row = Record<string, unknown>;

export function legacyVault(vault: Record<string, unknown>): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(vault)) {
    // "~tombstones" and the like are vault bookkeeping, not tables.
    if (name.startsWith("~") || !Array.isArray(rows)) continue;
    out[name] = rows as Row[];
  }
  out.domainMetricsResult = (out.domainMetricsResult ?? [])
    .filter((r) => !String(r.method ?? "").startsWith("backfill:") && r.source !== "import")
    .map(({ host: _host, source: _source, ...rest }) => rest);
  return out;
}

/** The counts the suites assert, taken from the rebuilt vault itself. */
export function legacyCounts(legacy: Record<string, Row[]>) {
  const unique = (rows: Row[] | undefined) => new Set((rows ?? []).map((r) => String(r.id))).size;
  return {
    linkVendor: unique(legacy.linkVendor),
    domainMetricsResult: unique(legacy.domainMetricsResult),
    domainEntity: unique(legacy.domainEntity),
  };
}

/**
 * The host the backfill should stamp on a legacy metric row, worked out
 * independently of metricsCache.ts: the displayHost of the ONE DomainEntity
 * with the row's (projectId, domainKey), or none when there is no entity or
 * two of them disagree about the host.
 */
export function expectedBackfillHosts(legacy: Record<string, Row[]>, hostOf: (s: string) => string): Map<string, string | null> {
  const byKey = new Map<string, Set<string>>();
  for (const e of legacy.domainEntity ?? []) {
    const h = hostOf(String(e.displayHost || e.domainKey || ""));
    if (!h) continue;
    const k = `${e.projectId}\u0000${e.domainKey}`;
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k)!.add(h);
  }
  const out = new Map<string, string | null>();
  for (const r of legacy.domainMetricsResult ?? []) {
    const hosts = r.projectId ? byKey.get(`${r.projectId}\u0000${r.domainKey}`) : undefined;
    out.set(String(r.id), hosts && hosts.size === 1 ? [...hosts][0] : null);
  }
  return out;
}
