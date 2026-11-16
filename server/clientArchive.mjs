// ---------------------------------------------------------------------------
// Archive before purge (docs/DATA-PLAN.md §2.5). Deleting a client stays possible, but the client's data from every store is first
// written to R2 as ONE file, archive/<client>/<date>.tar.gz, kept 13 months, so a client deleted by mistake can be brought back.
//
// What goes in (rows for this client only, as JSON lines, one file per table):
//   vault/<table>.json        every vault table's rows for the project
//   gsc/*.jsonl               its Search Console days (unless another client uses the same property), with the keyword and page TEXT
//   market/*.jsonl            rank checks and their results, map grids, GBP, reviews, shops in the area, volumes, competitor links
//   ai/*.jsonl                AI Visibility runs and answers
//   reports/client_report     the stored monthly reports
//   watch/*.jsonl             the page watch's weekly reads of its pages and the changes found
//   backlinks/*.jsonl         its backlink imports and every parsed backlink row (the backlink store; the vault holds only the import records)
//   history/*.jsonl           the issue history: every change to the client's issues
//   activity.jsonl            Claude's activity entries for the project
//   backlinks-cache.json      the companion's backlink cache for it
//   README.txt, manifest.json what this is and how many rows of what
//
// The files are built and packed on a worker thread (a client's Search Console history is millions of rows), paced by the disk, with a
// tar writer of our own so there is nothing to install on the host. The archive is read back from R2 before the caller is told it is
// safe to delete.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

// --- a tar writer (ustar), streaming -----------------------------------------------------------------------------------------

const octal = (n, width) => n.toString(8).padStart(width - 1, "0").slice(-(width - 1)) + "\0";

/** One 512-byte ustar header. The name must fit in 100 bytes (names here are short and made by this file). */
export function tarHeader(name, size, mtimeSec) {
  const buf = Buffer.alloc(512);
  if (Buffer.byteLength(name) > 100) throw new Error(`tar name too long: ${name}`);
  buf.write(name, 0, "utf8");
  buf.write(octal(0o644, 8), 100);
  buf.write(octal(0, 8), 108);
  buf.write(octal(0, 8), 116);
  buf.write(octal(size, 12), 124);
  buf.write(octal(mtimeSec, 12), 136);
  buf.write("        ", 148); // the checksum is summed as spaces
  buf.write("0", 156);
  buf.write("ustar\0", 257);
  buf.write("00", 263);
  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return buf;
}

/** Write files into a tar.gz at `out`. `entries`: { name, buffer } | { name, file }. Resolves with the bytes written. */
export async function writeTarGz(out, entries, { mtimeSec = Math.floor(Date.now() / 1000) } = {}) {
  const gz = zlib.createGzip({ level: 6 });
  const sink = fs.createWriteStream(out);
  gz.pipe(sink);
  const write = (chunk) => (gz.write(chunk) ? Promise.resolve() : new Promise((r) => gz.once("drain", r)));
  for (const e of entries) {
    const size = e.buffer ? e.buffer.length : (await fsp.stat(e.file)).size;
    await write(tarHeader(e.name, size, mtimeSec));
    if (e.buffer) await write(e.buffer);
    else for await (const chunk of fs.createReadStream(e.file, { highWaterMark: 1024 * 1024 })) await write(chunk);
    if (size % 512) await write(Buffer.alloc(512 - (size % 512)));
  }
  await write(Buffer.alloc(1024)); // end of archive
  await new Promise((resolve, reject) => {
    sink.once("finish", resolve);
    sink.once("error", reject);
    gz.end();
  });
  return (await fsp.stat(out)).size;
}

/** The entries of a tar (or tar.gz) buffer, for a test and for reading an archive back: { name, size, data }. */
export function readTar(buf) {
  const out = [];
  for (let i = 0; i + 512 <= buf.length; ) {
    const h = buf.subarray(i, i + 512);
    if (h.every((b) => b === 0)) break;
    const name = h.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const size = parseInt(h.subarray(124, 135).toString("utf8").replace(/\0.*$/, "").trim() || "0", 8);
    let sum = 0;
    for (let j = 0; j < 512; j++) sum += j >= 148 && j < 156 ? 32 : h[j];
    if (sum !== parseInt(h.subarray(148, 154).toString("utf8"), 8)) throw new Error(`bad tar checksum on ${name}`);
    out.push({ name, size, data: buf.subarray(i + 512, i + 512 + size) });
    i += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

// --- what is exported from each store -----------------------------------------------------------------------------------------

const IDS = (n) => Array.from({ length: n }, () => "?").join(", ");

/** [file name, table, SQL select (with `{ids}` for the client's ids), arity of ids] per store. */
export const SPEC = {
  market: [
    ...[
      ["serp_check", "project"], ["serp_event", "project"], ["serp_event_note", "project"], ["list_task", "project"], ["bl_import", "project"],
      ["gbp_profile", "client"], ["gbp_review", "client"], ["gbp_post", "client"], ["gbp_run", "client"], ["grid_scan", "client"], ["market_business", "client"],
      ["area_pull", "client"], ["kw_task", "client"], ["kw_volume2", "client"], ["kw_volume", "client"], ["kw_difficulty", "client"], ["kw_difficulty_read", "client"], ["serp_shot", "client"],
      ["serp_request", "client"], ["page_patch", "client"], ["kit_revision", "client"], ["serp_check_aside_log", "project"], ["grid_rescore_log", "client"],
    ].map(([t, col]) => [t, `SELECT * FROM ${t} WHERE ${col} IN ({ids})`]),
    ["serp_item", "SELECT * FROM serp_item WHERE check_id IN (SELECT id FROM serp_check WHERE project IN ({ids}))"],
    ["serp_item_goto_log", "SELECT * FROM serp_item_goto_log WHERE check_id IN (SELECT id FROM serp_check WHERE project IN ({ids}))"],
    ["grid_point", "SELECT * FROM grid_point WHERE scan_id IN (SELECT id FROM grid_scan WHERE client IN ({ids}))"],
    ["grid_task", "SELECT * FROM grid_task WHERE scan_id IN (SELECT id FROM grid_scan WHERE client IN ({ids}))"],
    ["grid_biz", "SELECT * FROM grid_biz WHERE scan_id IN (SELECT id FROM grid_scan WHERE client IN ({ids}))"],
    ["bl_link", "SELECT * FROM bl_link WHERE import_id IN (SELECT id FROM bl_import WHERE project IN ({ids}))"],
  ],
  ai: [
    ["ai_run", "SELECT * FROM ai_run WHERE client IN ({ids})"],
    ["ai_answer", "SELECT * FROM ai_answer WHERE run_id IN (SELECT id FROM ai_run WHERE client IN ({ids}))"],
    ["ai_mention", "SELECT * FROM ai_mention WHERE client IN ({ids})"],
    ["ai_attempt", "SELECT * FROM ai_attempt WHERE client IN ({ids})"],
  ],
  reports: [["client_report", "SELECT * FROM client_report WHERE client IN ({ids})"]],
  watch: [
    ["pw_snapshot", "SELECT * FROM pw_snapshot WHERE client IN ({ids})"],
    ["pw_change", "SELECT * FROM pw_change WHERE client IN ({ids})"],
  ],
  // The client's backlink rows (they are not in the vault rows above any more): every import, retired ones too, with each row whole.
  backlinks: [
    ["backlink_import", "SELECT * FROM backlink_import WHERE project IN ({ids})"],
    ["backlink_row", "SELECT * FROM backlink_row WHERE project IN ({ids})"],
  ],
  history: [
    ["issue_event", "SELECT * FROM issue_event WHERE client IN ({ids})"],
    ["finding_crawl", "SELECT * FROM finding_crawl WHERE client IN ({ids})"],
    ["finding_page", "SELECT * FROM finding_page WHERE client IN ({ids})"],
  ],
};

/** Search Console: the text of keywords and pages is written out, not the store's internal numbers. */
const GSC_SPEC = [
  ["d_total", "SELECT day, clicks, impr, pos FROM d_total WHERE site = ?"],
  ["d_query", "SELECT d.day, t.text AS query, d.clicks, d.impr, d.pos FROM d_query d JOIN term t ON t.id = d.q WHERE d.site = ?"],
  ["d_page", "SELECT d.day, u.text AS page, d.clicks, d.impr, d.pos FROM d_page d JOIN url u ON u.id = d.p WHERE d.site = ?"],
  ["d_qp", "SELECT d.day, t.text AS query, u.text AS page, d.clicks, d.impr, d.pos FROM d_qp d JOIN term t ON t.id = d.q JOIN url u ON u.id = d.p WHERE d.site = ?"],
  ["d_device", "SELECT day, device, clicks, impr, pos FROM d_device WHERE site = ?"],
  ["d_country", "SELECT day, country, clicks, impr, pos FROM d_country WHERE site = ?"],
  ["fetched", "SELECT day, at, final FROM fetched WHERE site = ?"],
];

async function exportQueryToFile(db, sql, params, file) {
  const out = fs.createWriteStream(file);
  let n = 0;
  let pending = [];
  let bytes = 0;
  const flush = async () => {
    if (!pending.length) return;
    const text = pending.join("");
    pending = [];
    bytes = 0;
    if (!out.write(text)) await new Promise((r) => out.once("drain", r));
  };
  for (const row of db.prepare(sql).iterate(...params)) {
    const line = `${JSON.stringify(row, (_, v) => (typeof v === "bigint" ? Number(v) : v))}\n`;
    pending.push(line);
    bytes += line.length;
    n++;
    if (bytes > 1 << 20) await flush();
  }
  await flush();
  await new Promise((r) => out.end(r));
  if (!n) await fsp.rm(file, { force: true });
  return n;
}

/** Build the archive. Runs on the worker thread (see the bottom of the file) or, for a test, in-process. */
export async function buildArchive({ out, workDir, project, ids, gscSite, stores, activityFiles = [], backlinksFile = null, createdAt = new Date().toISOString() }) {
  const { DatabaseSync } = await import("node:sqlite");
  await fsp.mkdir(workDir, { recursive: true });
  const counts = {};
  const entries = [];
  const sub = async (dir) => {
    await fsp.mkdir(path.join(workDir, dir), { recursive: true });
    return dir;
  };

  // the vault rows main wrote into workDir/vault/ are packed as they are
  const vaultDir = path.join(workDir, "vault");
  for (const f of await fsp.readdir(vaultDir).catch(() => [])) {
    const file = path.join(vaultDir, f);
    counts[`vault/${f}`] = (JSON.parse(await fsp.readFile(file, "utf8")) ?? []).length;
    entries.push({ name: `vault/${f}`, file });
  }

  for (const [store, spec] of Object.entries(SPEC)) {
    const file = stores[store];
    if (!file || !fs.existsSync(file)) continue;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const dir = await sub(store);
      for (const [table, sql] of spec) {
        let n;
        try {
          n = await exportQueryToFile(db, sql.replaceAll("{ids}", IDS(ids.length)), ids, path.join(workDir, dir, `${table}.jsonl`));
        } catch (e) {
          // A table this build does not have (an older store) is nothing to archive; any other failure stops the archive.
          if (/no such table|no such column/i.test(String(e?.message))) continue;
          throw e;
        }
        if (n) {
          counts[`${store}/${table}.jsonl`] = n;
          entries.push({ name: `${store}/${table}.jsonl`, file: path.join(workDir, dir, `${table}.jsonl`) });
        }
      }
    } finally {
      db.close();
    }
  }

  if (gscSite && stores.gsc && fs.existsSync(stores.gsc)) {
    const db = new DatabaseSync(stores.gsc, { readOnly: true });
    try {
      const siteId = db.prepare("SELECT id FROM site WHERE url = ?").get(gscSite)?.id;
      if (siteId != null) {
        const dir = await sub("gsc");
        for (const [table, sql] of GSC_SPEC) {
          const n = await exportQueryToFile(db, sql, [siteId], path.join(workDir, dir, `${table}.jsonl`));
          if (n) {
            counts[`gsc/${table}.jsonl`] = n;
            entries.push({ name: `gsc/${table}.jsonl`, file: path.join(workDir, dir, `${table}.jsonl`) });
          }
        }
      }
    } finally {
      db.close();
    }
  }

  // Claude's activity entries for the project.
  {
    const lines = [];
    for (const f of activityFiles) {
      const text = await fsp.readFile(f, "utf8").catch(() => "");
      for (const line of text.split("\n")) {
        if (!line) continue;
        try {
          if (JSON.parse(line).projectId === project.id) lines.push(line);
        } catch {
          /* not one of ours */
        }
      }
    }
    if (lines.length) {
      const file = path.join(workDir, "activity.jsonl");
      await fsp.writeFile(file, `${lines.join("\n")}\n`);
      counts["activity.jsonl"] = lines.length;
      entries.push({ name: "activity.jsonl", file });
    }
  }
  if (backlinksFile && fs.existsSync(backlinksFile)) {
    counts["backlinks-cache.json"] = 1;
    entries.push({ name: "backlinks-cache.json", file: backlinksFile });
  }

  const manifest = { app: "ranklens", kind: "client-archive", createdAt, project: { id: project.id, name: project.name, apiClientId: project.apiClientId ?? null, gscProperty: project.gscProperty ?? null }, gscIncluded: !!gscSite, files: counts };
  const readme = [
    `RankLens archive of ${project.name || project.id}`,
    `Made ${createdAt}, just before the client's data was deleted for good. Kept 13 months.`,
    "",
    "vault/       the client's rows from every vault table (JSON arrays)",
    "gsc/         Search Console days, with the keyword and page text (JSON lines)",
    "market/      rank checks and results, map grids, GBP, shops in the area, volumes, competitor links (JSON lines, the store's own columns)",
    "ai/          AI Visibility runs and answers",
    "reports/     the stored monthly reports",
    "watch/       the page watch's reads of the client's pages and the changes found",
    "backlinks/   the client's backlink imports and every parsed backlink row, retired imports too (JSON lines)",
    "history/     the issue history: every change to the client's issues",
    "activity.jsonl, backlinks-cache.json",
    "",
    "manifest.json lists what is in here and how many rows. To bring a client back, read these files and write the rows into the same tables.",
    gscSite ? "" : "Search Console days are not here: another client uses the same property, so its history was not deleted.",
  ].join("\n");
  entries.unshift({ name: "README.txt", buffer: Buffer.from(readme) }, { name: "manifest.json", buffer: Buffer.from(JSON.stringify(manifest, null, 1)) });
  const bytes = await writeTarGz(out, entries);
  return { bytes, counts, manifest };
}

// --- the caller's side: the worker -------------------------------------------------------------------------------------------

/**
 * Build the archive of a client on a worker thread and upload it.
 * @param {{
 *   offsite: { configured: boolean, putArchive(client: string, file: string): Promise<{ key: string, bytes: number }> },
 *   scratchRoot: string,
 *   vaultRows: (projectId: string) => Promise<Record<string, object[]>>,
 *   stores: () => { gsc?: string, market?: string, ai?: string, reports?: string, watch?: string, history?: string },
 *   activityFiles: () => string[],
 *   backlinksFile?: (clientId: string) => string | null,
 *   log?: Pick<Console, "log" | "warn">,
 * }} d
 */
export function createClientArchiver({ offsite, scratchRoot, vaultRows, stores, activityFiles, backlinksFile = () => null, log = console }) {
  let chain = Promise.resolve();
  async function archive({ project, gscSite = null }) {
    if (!offsite.configured) return { ok: false, code: "not-configured", message: "the off-server backup is not set up, so there is nowhere to archive to" };
    const id = project.apiClientId || project.id;
    const workDir = path.join(scratchRoot, `archive-${String(id).replace(/[^A-Za-z0-9_-]/g, "_")}-${Date.now()}`);
    const out = `${workDir}.tar.gz`;
    try {
      await fsp.mkdir(path.join(workDir, "vault"), { recursive: true });
      const rows = await vaultRows(project.id);
      for (const [table, list] of Object.entries(rows)) {
        if (Array.isArray(list) && list.length) await fsp.writeFile(path.join(workDir, "vault", `${table}.json`), JSON.stringify(list));
      }
      const ids = [...new Set([project.id, project.apiClientId].filter(Boolean))];
      const built = await new Promise((resolve, reject) => {
        const w = new Worker(new URL(import.meta.url), {
          workerData: { out, workDir, project: { id: project.id, name: project.name, apiClientId: project.apiClientId, gscProperty: project.gscProperty }, ids, gscSite, stores: stores(), activityFiles: activityFiles(), backlinksFile: project.apiClientId ? backlinksFile(project.apiClientId) : null },
        });
        const timer = setTimeout(() => {
          void w.terminate();
          reject(new Error("building the archive took more than 30 minutes"));
        }, 30 * 60_000);
        w.once("message", (m) => {
          clearTimeout(timer);
          if (m.ok) resolve(m.result);
          else reject(new Error(m.error));
        });
        w.once("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
        w.once("exit", (code) => {
          clearTimeout(timer);
          if (code !== 0) reject(new Error(`archive worker exited with code ${code}`));
        });
      });
      const up = await offsite.putArchive(id, out);
      log.log(`[archive] ${project.name || project.id}: ${Object.keys(built.counts).length} files, ${Math.round(up.bytes / 1e6)} MB → ${up.key}`);
      return { ok: true, key: up.key, bytes: up.bytes, files: built.counts };
    } catch (e) {
      log.warn(`[archive] ${project.name || project.id}: ${e?.message || e}`);
      return { ok: false, code: e?.code || "archive-failed", message: String(e?.message || e) };
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(out, { force: true }).catch(() => {});
    }
  }
  return {
    /** One archive at a time. */
    archive: (o) => {
      const run = chain.then(() => archive(o));
      chain = run.catch(() => {});
      return run;
    },
  };
}

if (!isMainThread && parentPort && workerData?.workDir && workerData?.out) {
  buildArchive(workerData).then(
    (result) => parentPort.postMessage({ ok: true, result: { bytes: result.bytes, counts: result.counts } }),
    (e) => parentPort.postMessage({ ok: false, error: String(e?.message || e) }),
  );
}
