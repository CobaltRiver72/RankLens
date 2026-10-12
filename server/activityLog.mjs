// ---------------------------------------------------------------------------
// The activity log: every record a non-browser writer (Claude, through the
// MCP) created or changed, when, and exactly what changed.
//
// Written by the vault's patch route at the moment it publishes, from the
// before/after rows it already holds, so the log cannot disagree with what was
// written. Kept beside the vault as JSON lines rather than inside it: the
// vault is synced whole to every browser, and a history of every change would
// grow it without bound. One file, rotated at ROTATE_BYTES (the previous file is kept as .1, and the one before it
// is set aside as activity.archive-<time>.jsonl, never overwritten: history is kept for good), read newest first.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import { readdirSync } from "node:fs";
import path from "node:path";

const ROTATE_BYTES = 16 * 1024 * 1024;
const ACTOR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const ARCHIVE_RE = /^activity\.archive-[0-9TZ-]+\.jsonl$/;

/** Every activity file in a folder, newest first: the live file, the previous one, then the archives by age. Synchronous, for the callers that build lists. */
export function activityFilesIn(dir) {
  let archives = [];
  try {
    archives = readdirSync(dir).filter((f) => ARCHIVE_RE.test(f)).sort().reverse();
  } catch {
    /* no folder yet */
  }
  return [path.join(dir, "activity.jsonl"), path.join(dir, "activity.1.jsonl"), ...archives.map((f) => path.join(dir, f))];
}

/** A safe actor name from a request header, or null (browser saves are not logged). */
export function actorOf(header) {
  const a = String(header ?? "").trim().toLowerCase();
  return ACTOR_RE.test(a) ? a : null;
}

export function createActivityLog(dir, { rotateBytes = ROTATE_BYTES } = {}) {
  const file = path.join(dir, "activity.jsonl");
  const older = path.join(dir, "activity.1.jsonl");
  let chain = Promise.resolve();

  /**
   * Append one entry per changed row. Best effort: a failure here must never
   * fail the write it describes (the write has already been published).
   * @param {string} actor
   * @param {Array<{table:string, key:string, status:string, before:object|null, after:object|null}>} results
   */
  function append(actor, results) {
    const at = Date.now();
    const lines = results
      .filter((r) => r.status === "inserted" || r.status === "updated")
      .map((r, n) =>
        JSON.stringify({
          at,
          // Every entry of one patch shares `at`; `n` orders them within it, so
          // a page can end part-way through a bulk create and the next page
          // pick up exactly where it stopped (see cursorOf).
          n,
          actor,
          table: r.table,
          key: r.key,
          projectId: r.after?.projectId ?? r.before?.projectId ?? (r.table === "project" ? r.key : null),
          status: r.status,
          before: r.before,
          after: r.after,
        }),
      );
    if (!lines.length) return chain;
    chain = chain
      .then(async () => {
        await fs.mkdir(dir, { recursive: true });
        const st = await fs.stat(file).catch(() => null);
        if (st && st.size > rotateBytes) {
          // The previous file used to be renamed over, so everything older than the last two files was gone: set it aside first.
          if (await fs.stat(older).then(() => true, () => false)) {
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            await fs.rename(older, path.join(dir, `activity.archive-${stamp}.jsonl`)).catch(() => {});
          }
          await fs.rename(file, older).catch(() => {});
        }
        await fs.appendFile(file, `${lines.join("\n")}\n`, "utf8");
      })
      .catch((e) => console.warn(`[activity] could not append: ${e?.message || e}`));
    return chain;
  }

  /**
   * Newest first. `project` limits to one client; `before` pages backwards:
   * a cursor from a previous page ("<at>:<n>", the `next` it returned), or a
   * time in ms for "everything older than this".
   * @param {{ project?: string, limit?: number, before?: number|string, since?: number, table?: string }} o
   */
  async function read(o = {}) {
    const limit = Math.min(Math.max(1, o.limit ?? 200), 2000);
    const cursor = parseCursor(o.before);
    const out = [];
    for (const f of activityFilesIn(dir)) {
      const text = await fs.readFile(f, "utf8").catch(() => "");
      const lines = text.split("\n");
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
        if (!lines[i]) continue;
        let e;
        try {
          e = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        // A record that belongs to no one client (a playbook) is part of every
        // client's activity: it is what their campaign work is made from.
        if (o.project && e.projectId && e.projectId !== o.project) continue;
        if (o.since && e.at < o.since) continue;
        if (o.table && e.table !== o.table) continue;
        if (cursor && (e.at > cursor.at || (e.at === cursor.at && (e.n ?? 0) >= cursor.n))) continue;
        out.push(e);
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Remove every entry for one project (it was deleted). Rewrites both files,
   * in the same queue as appends, so an append never lands in a file being
   * rewritten. @returns {Promise<number>} how many entries were removed
   */
  function purgeProject(projectId) {
    let removed = 0;
    const run = chain.then(async () => {
      for (const f of activityFilesIn(dir)) {
        const text = await fs.readFile(f, "utf8").catch(() => null);
        if (text === null) continue;
        const keep = [];
        for (const line of text.split("\n")) {
          if (!line) continue;
          let e;
          try {
            e = JSON.parse(line);
          } catch {
            keep.push(line);
            continue;
          }
          if (e.projectId === projectId) removed++;
          else keep.push(line);
        }
        const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmp, keep.length ? `${keep.join("\n")}\n` : "", "utf8");
        await fs.rename(tmp, f);
      }
      return removed;
    });
    chain = run.catch(() => {});
    return run;
  }

  return { append, read, purgeProject, file };
}

/** The cursor that continues after `e`: "<at>:<n>". */
export function cursorOf(e) {
  return `${e.at}:${e.n ?? 0}`;
}

/** "<at>:<n>" → that position; a bare time → before every entry at that time; anything else → no cursor. */
function parseCursor(v) {
  if (v === undefined || v === null || v === "") return null;
  const m = /^(\d+)(?::(\d+))?$/.exec(String(v));
  if (!m) return null;
  return { at: Number(m[1]), n: m[2] === undefined ? -Infinity : Number(m[2]) };
}
