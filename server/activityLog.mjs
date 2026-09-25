// ---------------------------------------------------------------------------
// The activity log: every record a non-browser writer (Claude, through the
// MCP) created or changed, when, and exactly what changed.
//
// Written by the vault's patch route at the moment it publishes, from the
// before/after rows it already holds, so the log cannot disagree with what was
// written. Kept beside the vault as JSON lines rather than inside it: the
// vault is synced whole to every browser, and a history of every change would
// grow it without bound. One file, rotated once at ROTATE_BYTES (the previous
// file is kept as .1), read newest first.
// ---------------------------------------------------------------------------

import fs from "node:fs/promises";
import path from "node:path";

const ROTATE_BYTES = 16 * 1024 * 1024;
const ACTOR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A safe actor name from a request header, or null (browser saves are not logged). */
export function actorOf(header) {
  const a = String(header ?? "").trim().toLowerCase();
  return ACTOR_RE.test(a) ? a : null;
}

export function createActivityLog(dir) {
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
      .map((r) =>
        JSON.stringify({
          at,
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
        if (st && st.size > ROTATE_BYTES) await fs.rename(file, older).catch(() => {});
        await fs.appendFile(file, `${lines.join("\n")}\n`, "utf8");
      })
      .catch((e) => console.warn(`[activity] could not append: ${e?.message || e}`));
    return chain;
  }

  /**
   * Newest first. `project` limits to one client; `before` pages backwards.
   * @param {{ project?: string, limit?: number, before?: number, since?: number, table?: string }} o
   */
  async function read(o = {}) {
    const limit = Math.min(Math.max(1, o.limit ?? 200), 2000);
    const out = [];
    for (const f of [file, older]) {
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
        if (o.before && e.at >= o.before) continue;
        out.push(e);
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  return { append, read, file };
}
