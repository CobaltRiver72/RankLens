// ---------------------------------------------------------------------------
// Local folder-backed "vault" for RankLens.
//
// RankLens is a static front-end whose data normally lives only in the browser
// (IndexedDB) — which is per-browser-profile, so opening the app in a different
// browser (e.g. Chrome vs. the in-app browser) shows a different, empty store.
//
// This dev-server plugin gives the app a tiny persistence API backed by a folder
// on disk. The client (src/lib/vault.ts) hydrates from it on boot and writes back
// on change, so EVERY browser hitting this dev server shares one on-disk copy —
// upload once, available everywhere, still 100% local (the file never leaves the
// machine). Only active under `vite dev`.
//
// STABILITY: the vault directory is a fixed, OS-level path
// (~/.ranklens/vault by default — override with RANKLENS_VAULT_DIR) —
// deliberately NOT `<repo>/data`. A git worktree is an ephemeral, disposable
// checkout; if the vault lived inside one, every new worktree (a new coding
// session) would start from its own empty/separate vault file, and whichever
// OLDER worktree held the only copy of real data loses it the moment that
// worktree is removed — which is exactly how a large chunk of real marketplace
// data got orphaned once already. Anchoring to the user's home directory means
// every dev-server instance, from any checkout, on any branch, on any worktree,
// always reads and writes the SAME durable store.
//
// DURABILITY: every successful save also writes an immutable, timestamped
// snapshot into vault/backups/ (throttled to at most one every
// BACKUP_MIN_INTERVAL_MS — except a row-count SHRINK on any of the guarded
// tables (see SHRINK_GUARDED_TABLES: linkVendor, domainMetricsResult,
// domainEntity) always forces an immediate extra snapshot first, since a
// shrink is exactly the
// failure mode that caused real data loss once already). A simple retention
// policy keeps the folder from growing without bound. Restoring from a backup
// is a plain file copy — see /__vault/backups (list) and
// /__vault/backups/restore (POST {name}) below. Because the client's own
// restoreData() is upsert-only (see vault.ts), a restore can only ever add
// rows back, never remove ones the live file already has.
//
// Endpoints (all under /__vault, JSON):
//   GET  /__vault/meta              → { ok, exists, mtimeMs }         (cheap poll)
//   GET  /__vault/snapshot          → { ok, mtimeMs, data }  | 404
//   PUT  /__vault/snapshot          → body { data } → atomic write → { ok, mtimeMs }
//   GET  /__vault/backups           → { ok, backups: [{name, mtimeMs, bytes}] }
//   POST /__vault/backups/restore   → body { name } → copies that backup over
//                                      the live file → { ok, mtimeMs }
// ---------------------------------------------------------------------------

import type { Plugin, Connect } from "vite";
import type { ServerResponse } from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000; // at most one routine snapshot every 5 minutes...
const BACKUP_KEEP_RECENT = 30; // ...but always keep the most recent 30 regardless of age
const BACKUP_KEEP_DAILY_DAYS = 90; // and one per calendar day beyond that, for 90 days
// Stamp format matches new Date().toISOString().replace(/[:.]/g, "-") exactly,
// e.g. 2026-08-11T14-48-00-123Z — so date-reconstruction in pruneBackups()
// never has to guess where the timestamp ends and an optional tag begins.
const BACKUP_NAME_RE = /^ranklens-vault\.(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(?:\.(pre-shrink|pre-restore))?\.json$/;

export function vaultPlugin(): Plugin {
  const dataDir = process.env.RANKLENS_VAULT_DIR || path.join(os.homedir(), ".ranklens", "vault");
  const file = path.join(dataDir, "ranklens-vault.json");
  const backupsDir = path.join(dataDir, "backups");

  // Per-write, not module-level: two PUTs (or a PUT racing a restore) landing
  // close together must never share one tmp path. A shared path meant the
  // loser's rename(tmp, file) could throw ENOENT after the winner's rename
  // already consumed it — a spurious 500 even though data was actually saved.
  function tmpPath(dir: string, base: string): string {
    return path.join(dir, `.${base}.${crypto.randomUUID()}.tmp`);
  }

  let lastBackupAt = 0;
  let lastGuardedCounts: Record<string, number> | null = null; // null = unknown yet, not "empty"

  async function mtime(): Promise<number | null> {
    try {
      return (await fs.stat(file)).mtimeMs;
    } catch {
      return null;
    }
  }

  function sendJson(res: ServerResponse, code: number, obj: unknown): void {
    const body = JSON.stringify(obj);
    res.statusCode = code;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(body);
  }

  function readBody(req: Connect.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  /**
   * The tables whose row count must never go DOWN without a snapshot being
   * taken first.
   *
   * linkVendor is the 25,688-row directory whose loss started all of this.
   * domainMetricsResult is append-only by contract — it is the record of which
   * Ahrefs checks were paid for and when, and a row missing from it is quota
   * that can be spent twice — so a shrink there is a bug by definition, and it
   * is now also the fastest-growing table in the vault (CSV imports mirror
   * DR/traffic into it). domainEntity is the reconciled referring-domain set
   * each of those checks hangs off.
   */
  const SHRINK_GUARDED_TABLES = ["linkVendor", "domainMetricsResult", "domainEntity"] as const;

  /** Row counts for the guarded tables, or null when the payload can't be parsed. */
  function guardedCounts(dataStr: string): Record<string, number> | null {
    try {
      const parsed = JSON.parse(dataStr) as Record<string, unknown>;
      const out: Record<string, number> = {};
      for (const t of SHRINK_GUARDED_TABLES) out[t] = Array.isArray(parsed[t]) ? (parsed[t] as unknown[]).length : 0;
      return out;
    } catch {
      return null;
    }
  }

  /** The guarded tables that lost rows between two snapshots, as "name 25688→25100". */
  function shrunkTables(prev: Record<string, number> | null, next: Record<string, number> | null): string[] {
    if (!prev || !next) return [];
    return SHRINK_GUARDED_TABLES.filter((t) => next[t] < prev[t]).map((t) => `${t} ${prev[t]}→${next[t]}`);
  }

  /** Write one immutable timestamped snapshot into backups/ and prune old ones. */
  async function writeBackup(dataStr: string, tag?: "pre-shrink" | "pre-restore"): Promise<void> {
    await fs.mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `ranklens-vault.${stamp}${tag ? `.${tag}` : ""}.json`;
    const backupTmp = tmpPath(backupsDir, "backup");
    await fs.writeFile(backupTmp, dataStr, "utf8");
    await fs.rename(backupTmp, path.join(backupsDir, name));
    await pruneBackups();
  }

  /**
   * Best-effort — a backup hiccup must never block or fail the actual save.
   *
   * `previousStr` is the content that's about to be (or was just) overwritten
   * — null on the very first write, when there's nothing to snapshot yet.
   * `nextStr` is the payload being published. Shrink detection compares the
   * two directly: by the time this runs, `file` on disk already holds
   * `nextStr` (the rename happens first), so the ONLY way to capture the
   * actual last-known-good state — the larger content that just got replaced
   * — is to snapshot `previousStr`, not `nextStr`. Backing up `nextStr` under
   * a ".pre-shrink" name would just be re-saving the same shrunk data that
   * caused the alarm.
   */
  async function maybeBackup(previousStr: string | null, nextStr: string): Promise<void> {
    try {
      const prevCounts = previousStr !== null ? guardedCounts(previousStr) : lastGuardedCounts;
      const nextCounts = guardedCounts(nextStr);
      const shrank = shrunkTables(prevCounts, nextCounts);

      if (shrank.length > 0) {
        // Named, not just counted: "which table lost rows" is the first thing
        // anyone needs when this fires, and it is the only place the answer
        // exists at the moment it happens.
        console.warn(`[vault] row-count shrink detected — ${shrank.join(", ")}; snapshotting the outgoing state first`);
      }
      if (shrank.length > 0 && previousStr !== null) {
        // The outgoing, larger, still-good content — snapshotted before it's gone for good.
        await writeBackup(previousStr, "pre-shrink");
      }

      const now = Date.now();
      if (shrank.length > 0 || now - lastBackupAt >= BACKUP_MIN_INTERVAL_MS) {
        lastBackupAt = now;
        await writeBackup(nextStr);
      }
      if (nextCounts) lastGuardedCounts = nextCounts;
    } catch {
      // never let backup bookkeeping take down the live save path
    }
  }

  async function pruneBackups(): Promise<void> {
    let entries: string[];
    try {
      entries = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
    } catch {
      return;
    }
    entries.sort(); // ISO-ish timestamps in the filename sort chronologically
    if (entries.length <= BACKUP_KEEP_RECENT) return;

    const cutoff = Date.now() - BACKUP_KEEP_DAILY_DAYS * 24 * 60 * 60 * 1000;
    const seenDay = new Set<string>();
    const candidates = entries.slice(0, entries.length - BACKUP_KEEP_RECENT);
    for (const name of candidates) {
      const m = BACKUP_NAME_RE.exec(name);
      const tag = m?.[2];
      // Shrink/restore checkpoints are exactly the ones most worth keeping — never prune them.
      if (tag === "pre-shrink" || tag === "pre-restore") continue;
      const stamp = m?.[1]; // e.g. 2026-08-11T14-48-00-123Z
      const day = stamp?.slice(0, 10);
      const isoish = stamp?.replace(/^(.{10})T(\d\d)-(\d\d)-(\d\d)-(\d\d\d)Z$/, "$1T$2:$3:$4.$5Z");
      const t = isoish ? Date.parse(isoish) : NaN;
      if (day && !Number.isNaN(t) && t >= cutoff) {
        if (seenDay.has(day)) {
          await fs.unlink(path.join(backupsDir, name)).catch(() => {});
        } else {
          seenDay.add(day); // keep the first (oldest) snapshot seen per day inside the window
        }
        continue;
      }
      await fs.unlink(path.join(backupsDir, name)).catch(() => {});
    }
  }

  return {
    name: "ranklens-vault",
    apply: "serve", // dev only
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url || "";
        if (!url.startsWith("/__vault/")) return next();
        void handle(req, res, url).catch((e) =>
          sendJson(res, 500, { ok: false, error: String((e as Error)?.message || e) }),
        );
      });

      async function handle(req: Connect.IncomingMessage, res: ServerResponse, url: string): Promise<void> {
        const method = req.method || "GET";

        if (method === "GET" && url.startsWith("/__vault/meta")) {
          const m = await mtime();
          return sendJson(res, 200, { ok: true, exists: m !== null, mtimeMs: m });
        }

        if (method === "GET" && url.startsWith("/__vault/snapshot")) {
          const m = await mtime();
          if (m === null) return sendJson(res, 404, { ok: false, exists: false });
          const dataStr = await fs.readFile(file, "utf8");
          // Embed the stored data object verbatim (avoids parse+stringify of MBs).
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          return void res.end(`{"ok":true,"mtimeMs":${m},"data":${dataStr || "{}"}}`);
        }

        if (method === "PUT" && url.startsWith("/__vault/snapshot")) {
          const raw = await readBody(req);
          const parsed = JSON.parse(raw) as { data?: unknown };
          const dataStr = JSON.stringify(parsed.data ?? {});
          await fs.mkdir(dataDir, { recursive: true });
          // Read what's live BEFORE it's overwritten — this is the only way
          // maybeBackup() can snapshot the actual outgoing state on a shrink.
          const previousStr = await fs.readFile(file, "utf8").catch(() => null);
          const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
          await fs.writeFile(tmp, dataStr, "utf8");
          await fs.rename(tmp, file); // atomic swap
          await maybeBackup(previousStr, dataStr);
          return sendJson(res, 200, { ok: true, mtimeMs: await mtime() });
        }

        if (method === "GET" && url.startsWith("/__vault/backups") && !url.includes("/restore")) {
          let names: string[] = [];
          try {
            names = (await fs.readdir(backupsDir)).filter((f) => BACKUP_NAME_RE.test(f));
          } catch {
            // no backups directory yet
          }
          const withStats = await Promise.all(
            names.map(async (name) => {
              const st = await fs.stat(path.join(backupsDir, name));
              return { name, mtimeMs: st.mtimeMs, bytes: st.size };
            }),
          );
          withStats.sort((a, b) => b.mtimeMs - a.mtimeMs);
          return sendJson(res, 200, { ok: true, backups: withStats });
        }

        if (method === "POST" && url.startsWith("/__vault/backups/restore")) {
          const raw = await readBody(req);
          const { name } = JSON.parse(raw) as { name?: string };
          if (!name || !BACKUP_NAME_RE.test(name) || name.includes("/") || name.includes("..")) {
            return sendJson(res, 400, { ok: false, error: "invalid backup name" });
          }
          const content = await fs.readFile(path.join(backupsDir, name), "utf8");
          await fs.mkdir(dataDir, { recursive: true });
          // Snapshot whatever is live right before this explicit restore
          // overwrites it. Without this, restoring the wrong/older backup by
          // mistake discards the current state with no automatic undo point.
          const previousStr = await fs.readFile(file, "utf8").catch(() => null);
          if (previousStr !== null) {
            await writeBackup(previousStr, "pre-restore").catch(() => {});
          }
          const tmp = tmpPath(dataDir, "ranklens-vault"); // unique per write — no shared-path rename race
          await fs.writeFile(tmp, content, "utf8");
          await fs.rename(tmp, file);
          return sendJson(res, 200, { ok: true, mtimeMs: await mtime() });
        }

        return sendJson(res, 404, { ok: false, error: "unknown vault route" });
      }
    },
  };
}
