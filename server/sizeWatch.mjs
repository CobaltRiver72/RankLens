// ---------------------------------------------------------------------------
// The monthly size check (docs/DATA-PLAN.md §2.6). Everything measured is kept, so the data only grows: this looks once a month at
// how big it has got and warns early, naming the biggest tables, instead of finding out when the disk or the R2 cap is full.
//
//   warn at 50 GB on the server (the plan's disk is 100 GB, shared with 3 websites), or when the backups use 80% of the R2 cap.
//
// It only measures and warns. Nothing is ever deleted to make room without the owner's yes.
// ---------------------------------------------------------------------------

import fsp from "node:fs/promises";
import path from "node:path";
import { inspectSqlite } from "./gscBackup.mjs";

export const SERVER_WARN_BYTES = 50e9;
export const R2_WARN_SHARE = 0.8;

/** The bytes under a folder (links are not followed). */
export async function folderBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await folderBytes(p);
    else if (e.isFile()) total += (await fsp.stat(p).catch(() => null))?.size ?? 0;
  }
  return total;
}

export const sizeCheckDue = (now, last) => !(last?.at && String(last.at).slice(0, 7) === new Date(now).toISOString().slice(0, 7));

const gb = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
const mb = (n) => `${Math.round(n / 1e6)} MB`;

/**
 * The check as a pure function of what was measured: the warnings, in plain words.
 * @param {{ serverBytes: number, r2Used: number|null, r2Cap: number|null, biggest: Array<{ store: string, table: string, bytes: number }> }} m
 */
export function judge(m) {
  const warnings = [];
  const top = m.biggest.slice(0, 3).map((b) => `${b.store} ${b.table} (${mb(b.bytes)})`).join(", ");
  if (m.serverBytes >= SERVER_WARN_BYTES) warnings.push(`RankLens's data on the server is ${gb(m.serverBytes)}, past the ${gb(SERVER_WARN_BYTES)} warning line (the disk is 100 GB, shared with 3 sites). Biggest: ${top}.`);
  if (m.r2Cap && m.r2Used != null && m.r2Used >= m.r2Cap * R2_WARN_SHARE) warnings.push(`The backups use ${gb(m.r2Used)} of the ${gb(m.r2Cap)} cap (${Math.round((m.r2Used / m.r2Cap) * 100)}%). Raise the cap in the Backups card, or say what can go.`);
  return warnings;
}

/**
 * @param {{
 *   offsite: { status(): any, record(key: string, v: unknown): Promise<void>, setAlert(kind: string, msg: string|null): Promise<void>, configured: boolean },
 *   dirs: string[],                                   // the folders that hold RankLens's data
 *   stores: () => Record<string, string>,             // a name → a SQLite file, to name the biggest tables
 *   inspect?: typeof inspectSqlite,
 *   now?: () => Date,
 *   log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createSizeWatch({ offsite, dirs, stores, inspect = inspectSqlite, now = () => new Date(), log = console }) {
  let running = null;

  async function run() {
    let serverBytes = 0;
    for (const d of [...new Set(dirs)]) serverBytes += await folderBytes(d);
    const biggest = [];
    for (const [store, file] of Object.entries(stores())) {
      try {
        const found = await inspect(file, { integrity: false, sizes: true });
        for (const [table, bytes] of Object.entries(found.sizes ?? found.tables)) if (!/^sqlite_/.test(table)) biggest.push({ store, table, bytes, ...(found.sizes ? {} : { rows: true }) });
      } catch {
        /* a store that cannot be opened here is the restore test's and the backup's to report */
      }
    }
    biggest.sort((a, b) => b.bytes - a.bytes);
    const st = offsite.status();
    const warnings = judge({ serverBytes, r2Used: st.usedBytes ?? null, r2Cap: st.capBytes ?? null, biggest });
    const result = { at: now().toISOString(), serverBytes, r2UsedBytes: st.usedBytes ?? null, r2CapBytes: st.capBytes ?? null, biggest: biggest.slice(0, 8), warnings };
    await offsite.record("sizeCheck", result);
    await offsite.setAlert("size-warning", warnings.length ? warnings.join(" ") : null);
    log.log(`[size-check] server data ${gb(serverBytes)}, backups ${st.usedBytes != null ? gb(st.usedBytes) : "?"} of ${st.capBytes ? gb(st.capBytes) : "?"}${warnings.length ? `; WARNING: ${warnings.join(" ")}` : ""}`);
    return result;
  }

  return {
    runOnce() {
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
    async tick() {
      if (running || !sizeCheckDue(now().getTime(), offsite.status().sizeCheck)) return null;
      return this.runOnce();
    },
    start({ firstAfterMs = 45 * 60_000, everyMs = 6 * 3600_000 } = {}) {
      const tick = () => void this.tick().catch((e) => log.warn(`[size-check] ${e?.message || e}`));
      setTimeout(tick, firstAfterMs).unref?.();
      setInterval(tick, everyMs).unref?.();
    },
  };
}
