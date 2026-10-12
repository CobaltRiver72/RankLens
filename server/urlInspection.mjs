// ---------------------------------------------------------------------------
// Google's indexed pages, by URL Inspection (docs/LINKMAP-API-CONTRACT.md §13.7).
//
// For each client the OWNER has connected to Search Console (a property set on the client, and that property kept in sync by the
// GSC store), Google's URL Inspection is asked about every page RankLens knows (src/lib/gsc/indexing.ts knownPages), once a week.
// Every answer is kept for good in the GSC store (url_inspection), which GET /api/v1/clients/:id/indexing reads.
//
//   - Read-only and free: the same read-only Google login the Search Console sync uses. Nothing is connected here, ever.
//   - No Google connection, no inspection (the same rule as the sync).
//   - Paced: one inspection every 1.5 s, at most 120 an hour across all clients, and never more than 2,000 in a day per property
//     (Google's limit). A "slow down" or "not allowed" answer stops that property until the next hour.
//
// RANKLENS_URL_INSPECTION=0 turns the timer off.
// ---------------------------------------------------------------------------

import { duePages, knownPages } from "../src/lib/gsc/indexing.ts";

const DAY = 86_400_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{
 *   gsc: { trackedSites(): string[], latestInspections(site: string): any[], inspectionsSince(site: string, ms: number): number, addInspection(site: string, r: object): void },
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   canSync: () => Promise<{ ok: boolean, reason?: string }>,
 *   inspect: (siteUrl: string, url: string) => Promise<object>,
 *   now?: () => number, log?: Console, perTick?: number, paceMs?: number, dailyCap?: number, everyDays?: number,
 * }} o
 */
export function createUrlInspector({ gsc, vault, canSync, inspect, now = Date.now, log = console, perTick = 120, paceMs = 1500, dailyCap = 2000, everyDays = 7 }) {
  let running = false;

  /** The clients that may be inspected: a property the owner set, which the store keeps in sync. */
  async function connectedClients() {
    const t = (await vault.read(["project", "sitePage", "servicePage", "trackedKeyword"]))?.tables;
    if (!t) return [];
    const tracked = new Set(gsc.trackedSites());
    const mine = (rows, id) => (rows || []).filter((r) => r && r.projectId === id);
    return (t.project || [])
      .filter((p) => p && !p.trashedAt && !p.deletedAt && p.gscProperty && tracked.has(p.gscProperty))
      .map((p) => ({
        project: p,
        property: p.gscProperty,
        pages: knownPages({
          sitePages: mine(t.sitePage, p.id),
          servicePages: mine(t.servicePage, p.id),
          targetPages: mine(t.trackedKeyword, p.id).filter((k) => k.status === "active").map((k) => k.pageUrl),
          property: p.gscProperty,
        }),
      }));
  }

  /** One pass: inspect what is due, paced, within the caps. */
  async function tick() {
    if (running) return { skipped: "running" };
    running = true;
    let inspected = 0;
    try {
      const g = await canSync();
      if (!g.ok) return { skipped: g.reason ?? "Google is not connected" };
      for (const c of await connectedClients()) {
        if (inspected >= perTick) break;
        const due = duePages(c.pages, gsc.latestInspections(c.property), now(), everyDays);
        let used = gsc.inspectionsSince(c.property, now() - DAY);
        for (const url of due) {
          if (inspected >= perTick || used >= dailyCap) break;
          try {
            const r = await inspect(c.property, url);
            gsc.addInspection(c.property, {
              url,
              checkedAt: now(),
              verdict: r.verdict ?? null,
              coverageState: r.coverageState ?? null,
              indexingState: r.indexingState ?? null,
              robotsState: r.robotsTxtState ?? null,
              pageFetchState: r.pageFetchState ?? null,
              lastCrawled: r.lastCrawlTime ?? null,
              googleCanonical: r.googleCanonical ?? null,
              userCanonical: r.userCanonical ?? null,
            });
          } catch (e) {
            const status = e?.status;
            // No status: the login itself failed (reconnect needed). Stop everything until the next hour.
            if (!status) {
              log.warn(`[ranklens] url inspection stopped: ${e?.message || e}`);
              return { inspected, stopped: "google" };
            }
            // Slow down, not allowed, or Google's own trouble: this property waits for the next hour.
            if (status === 429 || status === 401 || status === 403 || status >= 500) {
              log.warn(`[ranklens] url inspection: ${c.property} answered ${status}; trying again next hour`);
              break;
            }
            // Google refused this one page (a bad address): kept, so it is not asked again before the week is up.
            gsc.addInspection(c.property, { url, checkedAt: now(), error: String(e?.message || e).slice(0, 300) });
          }
          inspected++;
          used++;
          if (paceMs) await sleep(paceMs);
        }
      }
      return { inspected };
    } finally {
      running = false;
    }
  }

  return {
    tick,
    connectedClients,
    start() {
      const run = () => void tick().catch((e) => log.warn(`[ranklens] url inspection: ${e?.message || e}`));
      setTimeout(run, 15 * 60_000).unref?.();
      setInterval(run, 60 * 60_000).unref?.();
    },
  };
}
