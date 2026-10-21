// ---------------------------------------------------------------------------
// The monthly authority read (docs/COMPETITOR-RESEARCH.md): for a client whose "Authority history" switch is ON, once a month, each of its
// sites (the client and its chosen competitors) is read for the new month: Domain Rating and traffic. OFF for every client until the owner
// switches it on, with its monthly cost shown first. A site's month already stored is never bought again, so a restart, a second pass or a
// second client sharing a competitor costs nothing. It checks hourly; a pass with everything read this month makes no request. A failed read
// leaves the client alone for a day (nothing is bought in a loop). Every request goes through the daily spend ceiling.
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * @param {{ research: ReturnType<import("./research.mjs").createResearch>, store: ReturnType<import("./researchStore.mjs").createResearchStore>, readProject: (id: string) => Promise<object | null>, now?: () => number, intervalMs?: number, log?: Console }} o
 */
export function createResearchScheduler({ research, store, readProject, now = Date.now, intervalMs = HOUR, log = console }) {
  let timer = null;
  let running = false;
  let last = null;

  async function tick() {
    if (running) return { skipped: "a pass is running" };
    running = true;
    const out = { at: now(), clients: [] };
    try {
      for (const sw of store.switchesOn("authority")) {
        const entry = { client: sw.client, source: sw.source, status: "", reads: 0 };
        out.clients.push(entry);
        try {
          const project = await readProject(sw.client);
          if (!project || project.trashedAt) {
            entry.status = "client not found or in the trash";
            continue;
          }
          if (!research.sources()[sw.source]) {
            entry.status = `no ${sw.source} key on the server`;
            continue;
          }
          // A read that failed in the last day is not tried again before tomorrow.
          const failed = store.reads({ feature: "authority", client: sw.client, limit: 20 }).find((r) => r.status === "failed" && now() - r.at < DAY);
          if (failed) {
            entry.status = `waiting a day after a failed read (${failed.note ?? "no reason kept"})`;
            continue;
          }
          const plan = await research.plan({ feature: "authority", source: sw.source, project });
          if (!plan.targets.some((t) => t.action === "read")) {
            entry.status = "everything already read this month";
            continue;
          }
          const r = await research.pull({ feature: "authority", source: sw.source, project, confirm: true, trigger: "schedule" });
          entry.reads = (r.reads ?? []).filter((x) => x.ok).length;
          entry.status = r.stopped ? `stopped: ${r.stopped}` : "read";
          if (r.spent) entry.spent = r.spent;
        } catch (e) {
          entry.status = `failed: ${String(e?.message || e)}`;
          log.warn?.(`[research] monthly authority read for ${sw.client} failed: ${e?.message || e}`);
        }
      }
    } finally {
      running = false;
      last = out;
    }
    return out;
  }

  return {
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => void tick().catch(() => {}), intervalMs);
      timer.unref?.();
      // The first look a minute after boot (not at once: the vault is still starting).
      const first = setTimeout(() => void tick().catch(() => {}), 60_000);
      first.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    status: () => ({ on: !!timer, last }),
  };
}
