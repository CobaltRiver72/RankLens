// ---------------------------------------------------------------------------
// Local folder-backed "vault" for RankLens — the DEV-SERVER mount.
//
// RankLens is a static front-end whose data normally lives only in the browser
// (IndexedDB) — which is per-browser-profile, so opening the app in a different
// browser (e.g. Chrome vs. the in-app browser) shows a different, empty store.
// This plugin gives the app a persistence API backed by a folder on disk, so
// EVERY browser hitting this dev server shares one on-disk copy — upload once,
// available everywhere, still 100% local (the file never leaves the machine).
//
// All the actual durability rules now live in server/vaultCore.mjs, shared
// verbatim with the hosted server, so the two can never drift. Read that file
// for the reasoning behind the atomic write, the pre-shrink snapshot, the
// backup retention policy and the shrink guard. Every hosting-only gate
// (precondition, shrink refusal, read-only, gzip backups, byte caps) is an
// option that stays OFF here, so dev behaves exactly as it always has.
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
// ---------------------------------------------------------------------------

import type { Plugin } from "vite";
import os from "node:os";
import path from "node:path";
import { createVaultRoutes } from "./server/vaultCore.mjs";

export function vaultPlugin(): Plugin {
  const dataDir = process.env.RANKLENS_VAULT_DIR || path.join(os.homedir(), ".ranklens", "vault");
  const vault = createVaultRoutes({ dataDir });

  return {
    name: "ranklens-vault",
    apply: "serve", // dev only
    configureServer(server) {
      void vault.sweepTmp();
      server.middlewares.use((req, res, next) => {
        const url = req.url || "";
        if (!url.startsWith("/__vault/")) return next();
        // The dev vault has no password, so the browser's own fetch metadata is
        // the only thing between it and every other site open in the same
        // browser. A cross-site `fetch(..., {method:"POST", mode:"no-cors"})`
        // is a "simple" request — no preflight, so no CORS check ever runs —
        // and it reached /__vault/backups/restore, which overwrites the vault.
        const site = req.headers["sec-fetch-site"];
        if (site && site !== "same-origin" && site !== "none") {
          return vault.sendJson(res, 403, { ok: false, code: "cross-site" });
        }
        void vault.handle(req, res, url).catch((e) =>
          vault.sendJson(res, 500, { ok: false, error: String((e as Error)?.message || e) }),
        );
      });
    },
  };
}
