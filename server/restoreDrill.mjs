// ---------------------------------------------------------------------------
// The monthly restore test (docs/DATA-PLAN.md §3.4). A backup that was never restored is a hope.
//
// On the 2nd of each month the newest monthly set is brought back from R2 into a scratch folder, one file at a time and paced (the
// plan's disk is 20 MB/s for every site on it), and for every file:
//   - it must gunzip to exactly the bytes the manifest says (sha256 and size);
//   - a database must open and pass `PRAGMA integrity_check`;
//   - its tables' row counts must be exactly those written into the manifest the day the set was made (they cannot differ unless the
//     copy is damaged), and are then set beside the live store's, where that is cheap: fewer rows now than in the set is noted (a
//     client was deleted, which is allowed), never failed;
//   - the vault, the activity log, the registry and the file key list must parse.
// The scratch folder is deleted at the end whatever happened. A failure raises an alert on the Backups card.
//
// Nothing here writes to R2 or to a live store.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { inspectSqlite } from "./gscBackup.mjs";
import { countsOf } from "./vaultCore.mjs";
import { manifestKey, placeInside } from "./backupNames.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Live stores bigger than this are not row-counted against the restored copy (a count reads the whole file). */
const LIVE_COUNT_MAX_BYTES = 64 * 1024 * 1024;

/** The set a monthly test uses: the first set of the latest month that has one (the 1st, or the nearest after). */
export function pickMonthlySet(dates) {
  const sorted = [...dates].sort();
  if (!sorted.length) return null;
  const month = sorted.at(-1).slice(0, 7);
  return sorted.find((d) => d.startsWith(month)) ?? sorted.at(-1);
}

/** Is a test due: the 2nd of the month or later, and none yet this month (a server that was down on the 2nd tests on its next hour; a failed one is retried after a day). */
export function restoreTestDue(now, last) {
  const d = new Date(now);
  if (d.getUTCDate() < 2) return false;
  const month = d.toISOString().slice(0, 7);
  if (!(last?.at && String(last.at).slice(0, 7) === month)) return true;
  // A test that failed is tried again the next day, so a one-off hiccup does not leave the month untested.
  return last.ok === false && d.getTime() - Date.parse(last.at) > 20 * 3600_000;
}

/**
 * @param {{
 *   offsite: { completeSets(): Promise<{date:string}[]>, manifest(date: string): Promise<any>, get(key: string): Promise<ReadableStream>, record(key: string, v: unknown): Promise<void>, setAlert(kind: string, msg: string|null): Promise<void>, status(): any },
 *   scratchRoot: string,
 *   live?: () => Record<string, string>,        // set file name → the live file, for the row-count comparison
 *   mbps?: number,
 *   inspect?: typeof inspectSqlite,
 *   now?: () => Date,
 *   busy?: () => boolean,                        // a backup is running: wait for the next hour
 *   log?: Pick<Console, "log" | "warn">,
 * }} o
 */
export function createRestoreDrill({ offsite, scratchRoot, live = () => ({}), mbps = 5, inspect = inspectSqlite, now = () => new Date(), busy = () => false, log = console }) {
  let running = null;

  async function downloadTo(key, dest) {
    const hash = createHash("sha256");
    let bytes = 0;
    const started = Date.now();
    const out = fs.createWriteStream(dest);
    const body = Readable.fromWeb(await offsite.get(key)).pipe(zlib.createGunzip());
    try {
      for await (const chunk of body) {
        hash.update(chunk);
        bytes += chunk.length;
        if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
        const due = (bytes / (mbps * 1e6)) * 1000 - (Date.now() - started);
        if (due > 5) await sleep(due);
      }
    } finally {
      await new Promise((r) => out.end(r));
    }
    return { bytes, sha256: hash.digest("hex") };
  }

  /** One restored file's checks. */
  async function checkFile(f, file) {
    const problems = [];
    const notes = [];
    let rows = null;
    const got = await downloadTo(f.key, file).catch((e) => ({ error: e?.message || String(e) }));
    if (got.error) return { name: f.name, ok: false, problems: [`could not be downloaded and unpacked: ${got.error}`], notes };
    if (got.sha256 !== f.sha256 || got.bytes !== f.rawBytes) problems.push("came back different from what the manifest says");
    if (!problems.length && /\.sqlite$/.test(f.name)) {
      try {
        const found = await inspect(file);
        if (found.integrity !== "ok") problems.push(`integrity_check: ${found.integrity}`);
        rows = Object.values(found.tables).reduce((n, v) => n + v, 0);
        if (f.tables) {
          for (const [t, n] of Object.entries(f.tables)) if (found.tables[t] !== n) problems.push(`table ${t} has ${found.tables[t] ?? "no"} rows, the set recorded ${n}`);
          for (const t of Object.keys(found.tables)) if (!(t in f.tables)) problems.push(`table ${t} was not in the set when it was made`);
        } else notes.push("this set was made before row counts were recorded");
        // Beside the live store, where that is cheap. Fewer rows now than in the set is a note: deleting a client does that.
        const liveFile = live()[f.name];
        if (liveFile && !problems.length) {
          const size = (await fsp.stat(liveFile).catch(() => null))?.size ?? 0;
          if (size && size <= LIVE_COUNT_MAX_BYTES) {
            const now2 = await inspect(liveFile, { integrity: false });
            for (const [t, n] of Object.entries(found.tables)) if ((now2.tables[t] ?? 0) < n) notes.push(`${t}: ${n} rows in the set, ${now2.tables[t] ?? 0} now`);
          } else if (size) notes.push("live row counts not compared (large store)");
        }
      } catch (e) {
        problems.push(`could not be opened: ${e?.message || e}`);
      }
    } else if (!problems.length && f.name === "vault.json") {
      // The vault file is its tables side by side ({ project: [...], workItem: [...], ... }). It is large: counted the way the vault
      // itself counts a save (vaultCore.countsOf), without parsing it.
      const counts = countsOf(await fsp.readFile(file));
      if (!counts || !("project" in counts)) problems.push("is not a vault (no project table)");
      else rows = Object.values(counts).reduce((n, v) => n + v, 0);
    } else if (!problems.length && /\.json$/.test(f.name)) {
      try {
        const data = JSON.parse(await fsp.readFile(file, "utf8"));
        if (Array.isArray(data)) rows = data.length;
        else if (Array.isArray(data?.keys)) rows = data.keys.length;
      } catch (e) {
        problems.push(`is not valid JSON: ${e?.message || e}`);
      }
    } else if (!problems.length && /\.jsonl$/.test(f.name)) {
      const lines = (await fsp.readFile(file, "utf8")).split("\n").filter(Boolean);
      rows = lines.length;
      for (const l of lines.slice(-200)) {
        try {
          JSON.parse(l);
        } catch {
          problems.push("has a line that is not valid JSON");
          break;
        }
      }
    }
    return { name: f.name, ok: problems.length === 0, bytes: got.bytes, rows, problems, notes };
  }

  async function run({ date } = {}) {
    const t0 = Date.now();
    const sets = (await offsite.completeSets()).map((s) => s.date);
    const setDate = date ?? pickMonthlySet(sets);
    if (!setDate) return { ok: false, skipped: "no-sets", message: "there is no finished set to test yet" };
    const scratch = path.join(scratchRoot, `restore-${Date.now()}`);
    const result = { ok: false, at: now().toISOString(), setDate, files: [], problems: [] };
    try {
      const manifest = await offsite.manifest(setDate);
      const need = manifest.files.reduce((n, f) => n + f.rawBytes, 0);
      await fsp.mkdir(scratch, { recursive: true });
      const info = typeof fsp.statfs === "function" ? await fsp.statfs(scratch).catch(() => null) : null;
      if (info && Number(info.bavail) * Number(info.bsize) < need * 1.2 + 64 * 1024 * 1024) {
        throw new Error(`not enough free disk space for the test (${Math.round((Number(info.bavail) * Number(info.bsize)) / 1e6)} MB free, about ${Math.round((need * 1.2) / 1e6)} MB needed)`);
      }
      for (const f of manifest.files) {
        // The manifest comes back from R2: a name is a plain file name and lands directly inside the scratch folder, or the test fails (backupNames.mjs).
        let dest;
        try {
          dest = placeInside(scratch, f.name);
          manifestKey(f.key);
        } catch (e) {
          result.files.push({ name: String(f.name).slice(0, 80), ok: false, problems: [e?.message || String(e)], notes: [] });
          continue;
        }
        result.files.push(await checkFile(f, dest));
        // The file is checked: free its space before the next one comes down.
        await fsp.rm(dest, { force: true });
      }
      for (const f of result.files) for (const p of f.problems) result.problems.push(`${f.name}: ${p}`);
      result.ok = result.problems.length === 0;
    } catch (e) {
      result.problems.push(e?.message || String(e));
    } finally {
      await fsp.rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
    result.ms = Date.now() - t0;
    await offsite.record("restoreTest", result);
    await offsite.setAlert("restore-test-failed", result.ok ? null : `The restore test of the ${setDate} set failed: ${result.problems.slice(0, 4).join("; ")}`);
    log[result.ok ? "log" : "warn"](`[restore-test] set ${setDate}: ${result.ok ? "restored and checked" : `FAILED — ${result.problems.join("; ")}`} (${Math.round(result.ms / 1000)} s)`);
    return result;
  }

  return {
    /** Run the test now (the card's button, or the monthly timer). One at a time. */
    runOnce(opts) {
      running ??= run(opts).finally(() => {
        running = null;
      });
      return running;
    },
    running: () => !!running,
    /** The hourly check: a test is run on the 2nd of the month (or the first hour after), never while a backup is being made. */
    async tick() {
      if (running || busy() || !offsite.configured) return null;
      if (!restoreTestDue(now(), offsite.status().restoreTest)) return null;
      return this.runOnce();
    },
    start({ firstAfterMs = 30 * 60_000, everyMs = 60 * 60_000 } = {}) {
      const tick = () => void this.tick().catch((e) => log.warn(`[restore-test] ${e?.message || e}`));
      setTimeout(tick, firstAfterMs).unref?.();
      setInterval(tick, everyMs).unref?.();
    },
  };
}
