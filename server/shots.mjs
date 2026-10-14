// ---------------------------------------------------------------------------
// SERP screenshots (docs/LOCAL-AND-AI-PLAN.md, phase R, PAID $0.004 each, per client switch "Report screenshots", OFF).
//
// `shoot` photographs ONE stored check (a person asked for it, or Claude did with confirm): the cost is reserved through the spend
// guard first, the picture is downloaded the moment its one-day link is given, and copied into the file store (R2, by sha256). It
// refuses BEFORE spending when the file store is not set up, the check is not in the store, has no task id, or is older than 29 days.
// A check already photographed is returned, never bought twice.
//
// `run` is the monthly set, for clients whose switch is ON: the few most important keywords' latest scheduled checks, once every 28
// days; a set that produced nothing waits a day. Before it, the FIRST picture of each keyword added while the switch is on (the
// "before" picture for the report, docs/PROMPT-SERP-TRACKER-REDESIGN.md part 6): one picture of its earliest check that can still be
// photographed, $0.004, through the same spend guard. A first picture that was bought and failed is not bought again on its own.
// Nothing here runs for a client whose switch is off; nothing here deletes.
// ---------------------------------------------------------------------------

import { volumeFor, worthPerMonth } from "../src/lib/volumes/volumes.ts";
import { FIRST_PICTURES_PER_PASS, SET_EVERY_DAYS, cannotShoot, firstShootable, needsFirstPicture, normalizeReportShots, pickForSet, shotsCost } from "../src/lib/shots/shots.ts";
import { SCREENSHOT } from "../src/lib/dataforseo/prices.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { runScope } from "./dfsClient.mjs";

const DAY = 86_400_000;

/**
 * @param {{
 *   store: any,
 *   spend: { reserve(c: { dataforseoUsd: number }): Promise<{ ok: boolean, reason?: string }> },
 *   files: { configured: boolean, reason?: string, put(bytes: Buffer, o?: object): Promise<{ sha256: string, size: number, contentType: string, deduped?: boolean }> },
 *   provider: { available?: () => boolean, shoot(taskId: string): Promise<{ bytes: Buffer, contentType?: string }> },
 *   now?: () => number,
 * }} o
 */
export function createShotTracker({ store, spend, files, provider, now = Date.now }) {
  const busy = new Set();

  const view = (s) => s && { checkId: s.checkId, keyword: s.keyword, location: s.location, device: s.device, checkedAt: s.checkedAt, shotAt: s.shotAt, sha256: s.sha256, bytes: s.bytes, contentType: s.contentType, source: s.source, url: `/api/files/${s.sha256}` };

  /** What photographing this check would be, without spending. */
  function plan(client, checkId) {
    const check = store.checkRow(checkId);
    const existing = store.shotOf(checkId);
    if (check && check.project !== client) return { check: null, existing: null, reason: "that check belongs to another client", costUsd: 0 };
    const reason = existing ? null : cannotShoot(check, now()) ?? (files.configured ? null : `file storage is not set up on this server (${files.reason})`);
    return { check, existing: view(existing), reason, costUsd: existing || reason ? 0 : SCREENSHOT };
  }

  async function shoot({ client, checkId, source = "manual" }) {
    const p = plan(client, checkId);
    if (p.existing) return { ok: true, shot: p.existing, deduped: true, costUsd: 0 };
    if (p.reason) return { ok: false, code: "cannot", message: `No picture was taken: ${p.reason}.`, costUsd: 0 };
    if (provider.available?.() === false) return { ok: false, code: "no-key", message: "No DataForSEO key on this server.", costUsd: 0 };
    if (busy.has(checkId)) return { ok: false, code: "busy", message: "A picture of that check is already being taken.", costUsd: 0 };
    busy.add(checkId);
    try {
      const verdict = await spend.reserve({ dataforseoUsd: SCREENSHOT });
      if (!verdict.ok) return { ok: false, code: "ceiling", message: verdict.reason || "The daily DataForSEO spend ceiling is reached.", costUsd: 0 };
      let got;
      try {
        got = await runScope({ client, feature: "screenshots", action: "Results page picture", label: `Screenshot: ${p.check.keyword ?? p.check.taskId}`.slice(0, 120), source: source === "manual" ? "person" : "schedule" }, () => provider.shoot(p.check.taskId));
      } catch (e) {
        return { ok: false, code: "failed", message: `DataForSEO could not give the picture: ${String(e?.message || e)}`, costUsd: SCREENSHOT };
      }
      let ref;
      try {
        ref = await files.put(got.bytes, { declaredType: got.contentType, name: `serp-${rosterKey(p.check.keyword).replace(/\s+/g, "-")}-${new Date(p.check.checkedAt).toISOString().slice(0, 10)}.png` });
      } catch (e) {
        return { ok: false, code: "not-stored", message: `The picture was bought but could not be stored: ${String(e?.message || e)}`, costUsd: SCREENSHOT };
      }
      store.addShot({ checkId, client, keyword: p.check.keyword, location: p.check.location, device: p.check.device, checkedAt: p.check.checkedAt, shotAt: now(), sha256: ref.sha256, bytes: ref.size, contentType: ref.contentType, source, cost: SCREENSHOT });
      return { ok: true, shot: view(store.shotOf(checkId)), costUsd: SCREENSHOT };
    } finally {
      busy.delete(checkId);
    }
  }

  /** The checks the next monthly set would photograph for one client (no spending). */
  function candidates(project, tables) {
    // A keyword's number is the one for the place it is checked in (the same keyword in two cities has two numbers).
    const volumes = store.volumesOf(project.id);
    const rows = store.latest(project.id, { items: 0, kind: "organic" });
    const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === project.id && k.status === "active");
    const out = [];
    for (const k of kws) {
      const key = rosterKey(k.query);
      const c = rows.filter((r) => r.keyword === key).sort((a, b) => b.checkedAt - a.checkedAt)[0];
      if (!c) continue;
      if (cannotShoot({ ...c }, now())) continue;
      const v = volumeFor(volumes, k, rosterKey);
      out.push({ keyword: k.query, checkId: c.id, checkedAt: c.checkedAt, tier: k.tier, worth: v ? worthPerMonth(v.volume, v.cpc) : null, hasShot: !!store.shotOf(c.id) });
    }
    return out;
  }

  /**
   * The first picture of each keyword added while the switch is on. `out` gets shotsFirst (pictures taken); a bought picture that failed
   * is marked given up (gbp_run "kw:<keyword>|firstshot") and left for a person; a refusal before spending (no check yet, the ceiling) is
   * tried again on a later pass.
   */
  async function firstPictures(p, tables, out) {
    const runs = store.gbpRuns(p.id);
    const gaveUp = new Set(
      Object.entries(runs)
        .filter(([k, r]) => k.endsWith("|firstshot") && r.failAt && (!r.okAt || r.failAt > r.okAt) && /^gave up/.test(r.failReason ?? ""))
        .map(([k]) => k.slice(3, -"|firstshot".length)),
    );
    const kws = (tables.trackedKeyword || []).filter((k) => k.projectId === p.id);
    const todo = needsFirstPicture(kws, { since: p.reportShots?.since ?? null, pictured: store.shotKeywords(p.id), gaveUp, keyOf: rosterKey }).slice(0, FIRST_PICTURES_PER_PASS);
    for (const k of todo) {
      if (out.stopped) return;
      const key = rosterKey(k.query);
      const c = firstShootable(store.history(p.id, k.query, { from: k.addedAt ?? 0, to: now(), items: 0, limit: 60 }), k.addedAt ?? 0, now());
      if (!c) continue; // no check yet (or none that can be photographed): the next pass looks again
      const r = await shoot({ client: p.id, checkId: c.id, source: "first" });
      out.shotsCostUsd = +((out.shotsCostUsd ?? 0) + (r.costUsd || 0)).toFixed(6);
      out.costUsd = +((out.costUsd ?? 0) + (r.costUsd || 0)).toFixed(6);
      if (r.ok) {
        out.shotsFirst = (out.shotsFirst ?? 0) + 1;
        store.markGbpRun(p.id, `kw:${key}`, "firstshot", true, now());
      } else if (r.code === "ceiling") {
        out.stopped = r.message;
        return;
      } else if (r.costUsd > 0) {
        store.markGbpRun(p.id, `kw:${key}`, "firstshot", false, now(), `gave up: ${r.message}`);
      }
    }
  }

  /** The first pictures of new keywords, then the monthly report set, for clients whose switch is on. */
  async function run(tables, out, { projectId = null, force = false } = {}) {
    const clients = (tables.project || []).filter((p) => p && !p.trashedAt && !p.deletedAt && p.reportShots?.on && (!projectId || p.id === projectId));
    if (!clients.length) return;
    if (!files.configured || provider.available?.() === false) {
      out.shotsNote = !files.configured ? `report screenshots wait: file storage is not set up (${files.reason})` : "report screenshots wait: no DataForSEO key";
      return;
    }
    out.shotsTaken = 0;
    out.shotsCostUsd = 0;
    for (const p of clients) {
      if (out.stopped) return;
      await firstPictures(p, tables, out);
      if (out.stopped) return;
      const runs = store.gbpRuns(p.id)["-|shots"];
      const last = Math.max(store.lastShotSetAt(p.id), runs?.okAt ?? 0);
      if (!force && last && now() - last < SET_EVERY_DAYS * DAY - 3_600_000) continue;
      if (!force && runs?.failAt && now() - runs.failAt < DAY && (!runs.okAt || runs.failAt > runs.okAt)) continue;
      const cfg = normalizeReportShots(p.reportShots);
      const picks = pickForSet(candidates(p, tables), cfg.max);
      if (!picks.length) continue;
      let ok = 0;
      let lastWhy = "";
      for (const c of picks) {
        const r = await shoot({ client: p.id, checkId: c.checkId, source: "set" });
        out.shotsCostUsd = +(out.shotsCostUsd + (r.costUsd || 0)).toFixed(6);
        out.costUsd = +((out.costUsd ?? 0) + (r.costUsd || 0)).toFixed(6);
        if (r.ok) {
          ok++;
          out.shotsTaken++;
        } else {
          lastWhy = r.message;
          if (r.code === "ceiling") {
            out.stopped = r.message;
            break;
          }
        }
      }
      store.markGbpRun(p.id, "-", "shots", ok > 0, now(), lastWhy);
    }
  }

  return { plan, shoot, run, candidates, cost: shotsCost };
}

/** DataForSEO's screenshot call as the tracker uses it. The login is read at call time, so a key saved in the app works without a restart. */
export function dataforseoShots(env = process.env) {
  const fn = {
    available: () => !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    async shoot(taskId) {
      if (!env.DATAFORSEO_LOGIN || !env.DATAFORSEO_PASSWORD) throw new Error("no DataForSEO key on this server");
      const { serpScreenshot } = await import("../companion/providers/dataforseo.mjs");
      return serpScreenshot(taskId, { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD });
    },
  };
  return fn;
}
