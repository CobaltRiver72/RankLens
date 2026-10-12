// ---------------------------------------------------------------------------
// Background sync of CONNECTED clients — the user's rule (2026-09-30):
//
//   The user connects a client's Search Console property themselves, on
//   Imports (or through the MCP's connect_gsc_property, which asks them
//   first). Once a client is connected, it is kept synced in the background:
//   no button, no step on Portfolio.
//
// Every tick (2 min): while Google is connected, every registered client with
// a property that is not yet being synced starts syncing (tracked, then the
// fetcher's queue — its 16-month backfill one property at a time, as ever).
// A client with no property is never touched. While Google is not connected
// nothing happens at all (the hard rule; gscIngest refuses too).
// ---------------------------------------------------------------------------

/**
 * @param {{
 *   store: { trackedSites(): string[], setTracked(url: string, on: boolean): void, deletedSites?(): Array<{ url: string, client: string }> },
 *   getClients: () => Promise<Array<{ name: string, clientId?: string, gscProperty?: string | null }>>,
 *   canSync: () => Promise<{ ok: boolean, reason?: string }>,
 *   ingest: { refresh(url: string): unknown } | null,
 *   writer?: { setTracked(url: string, on: boolean): Promise<unknown> } | null,
 *   log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createAutoSync({ store, getClients, canSync, ingest, writer = null, log = console }) {
  let timer = null;

  async function tick() {
    const g = await canSync().catch((e) => ({ ok: false, reason: String(e?.message || e) }));
    if (!g.ok) return { started: [], blocked: g.reason ?? "not connected" };
    const tracked = new Set(store.trackedSites());
    // A property whose history was deleted on purpose (a client's permanent delete, even one that stopped part-way) is not
    // picked up again here; the user connecting or syncing it clears that.
    const deleted = new Set((store.deletedSites?.() ?? []).map((d) => `${d.url}\u0000${d.client}`));
    const started = [];
    for (const c of await getClients()) {
      const url = c.gscProperty;
      if (!url || tracked.has(url) || deleted.has(`${url}\u0000${c.clientId ?? ""}`)) continue;
      // Through the write worker when there is one: the main thread waits for a big write otherwise.
      await (writer ?? store).setTracked(url, true);
      tracked.add(url);
      started.push(url);
      log.log(`[gsc] ${c.name} is connected (${url}): syncing in the background`);
    }
    // One at a time, in the fetcher's own queue.
    if (ingest) for (const url of started) void ingest.refresh(url);
    return { started, blocked: null };
  }

  return {
    tick,
    start({ firstAfterMs = 60_000, everyMs = 120_000 } = {}) {
      setTimeout(() => void tick().catch((e) => log.warn(`[gsc] auto-sync: ${e?.message || e}`)), firstAfterMs).unref?.();
      timer = setInterval(() => void tick().catch((e) => log.warn(`[gsc] auto-sync: ${e?.message || e}`)), everyMs);
      timer.unref?.();
    },
  };
}
