// ---------------------------------------------------------------------------
// Local folder-backed "vault" for RankLens.
//
// RankLens is a static front-end whose data normally lives only in the browser
// (IndexedDB) — which is per-browser-profile, so opening the app in a different
// browser (e.g. Chrome vs. the in-app browser) shows a different, empty store.
//
// This dev-server plugin gives the app a tiny persistence API backed by a folder
// on disk (./data/ranklens-vault.json). The client (src/lib/vault.ts) hydrates
// from it on boot and writes back on change, so EVERY browser hitting this dev
// server shares one on-disk copy — upload once, available everywhere, still 100%
// local (the file never leaves the machine). Only active under `vite dev`.
//
// Endpoints (all under /__vault, JSON):
//   GET  /__vault/meta      → { ok, exists, mtimeMs }         (cheap poll)
//   GET  /__vault/snapshot  → { ok, mtimeMs, data }  | 404
//   PUT  /__vault/snapshot  → body { data } → atomic write → { ok, mtimeMs }
// ---------------------------------------------------------------------------

import type { Plugin, Connect } from "vite";
import type { ServerResponse } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

export function vaultPlugin(): Plugin {
  const dataDir = path.resolve(process.cwd(), "data");
  const file = path.join(dataDir, "ranklens-vault.json");
  const tmp = path.join(dataDir, ".ranklens-vault.tmp");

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
          await fs.writeFile(tmp, dataStr, "utf8");
          await fs.rename(tmp, file); // atomic swap
          return sendJson(res, 200, { ok: true, mtimeMs: await mtime() });
        }

        return sendJson(res, 404, { ok: false, error: "unknown vault route" });
      }
    },
  };
}
