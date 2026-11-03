// ---------------------------------------------------------------------------
// The two monthly switches of the Business Profile extras (server/gbpExtras.mjs): the review race and the posts and photos. Each is OFF for every
// client until the owner switches it on, with its monthly cost shown first. A switch that is on reads once a month (its last read a month old, or
// none yet): the 12-month history of reviews and posts once per business, then only a month's worth. A business read lately by anything (GBP
// tracking, a person) is not bought again. A failed read waits a day; nothing is bought in a loop. Every request goes through the daily spend ceiling.
// It looks hourly; a pass with nothing due makes no request.
// ---------------------------------------------------------------------------

import { EXTRAS_FEATURES, monthlyDue } from "../src/lib/gbp/extras.ts";

const HOUR = 3_600_000;

/**
 * @param {{ extras: ReturnType<import("./gbpExtras.mjs").createGbpExtras>, readProject: (id: string) => Promise<object | null>, now?: () => number, intervalMs?: number, log?: Console }} o
 */
export function createGbpExtrasScheduler({ extras, readProject, now = Date.now, intervalMs = HOUR, log = console }) {
  let timer = null;
  let running = false;
  let last = null;

  async function tick() {
    if (running) return { skipped: "a pass is running" };
    running = true;
    const out = { at: now(), passes: [] };
    try {
      for (const feature of EXTRAS_FEATURES) {
        for (const sw of extras.xstore.switchesOn(feature)) {
          const entry = { client: sw.client, feature, status: "", spentUsd: 0 };
          out.passes.push(entry);
          try {
            const project = await readProject(sw.client);
            if (!project || project.trashedAt) {
              entry.status = "client not found or in the trash";
              continue;
            }
            const runs = extras.xstore.lastPass(sw.client, feature);
            if (!monthlyDue({ on: true, lastOkAt: runs.okAt, lastFailAt: runs.failAt, failedInARow: runs.failedInARow }, now())) {
              entry.status = "not due";
              continue;
            }
            const r = await extras.pull(project, feature, { confirm: true, trigger: "schedule" });
            entry.spentUsd = r.spentUsd ?? 0;
            entry.status = r.ok === false ? `${r.code ?? "failed"}: ${r.message ?? ""}`.trim() : r.stopped ? `stopped: ${r.stopped}` : `read ${(r.reads ?? []).filter((x) => x.ok).length} of ${(r.reads ?? []).length}`;
            if (r.code === "spend-ceiling") break;
          } catch (e) {
            entry.status = `failed: ${String(e?.message || e)}`;
            log.warn?.(`[gbpx] ${feature} pass for ${sw.client} failed: ${e?.message || e}`);
          }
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
      const first = setTimeout(() => void tick().catch(() => {}), 90_000);
      first.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    status: () => ({ on: !!timer, last }),
  };
}
