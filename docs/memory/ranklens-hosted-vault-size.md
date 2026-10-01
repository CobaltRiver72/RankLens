---
name: ranklens-hosted-vault-size
description: "Where RankLens GSC data lives now (server SQLite store, opt-in per client) and why the vault must stay small"
metadata:
  node_type: memory
  type: project
  originSessionId: 2118ef89-8d2c-41a2-86e8-b8c303f431cc
  modified: 2026-09-24T20:59:46.962Z
---

As of 2026-09-24, Search Console data lives in the server's lifetime store (SQLite at STATE_DIR/gsc/gsc.sqlite, served at /api/gsc/*). It holds one row per property per day, kept past Google's 16 months. Syncing is opt-in per client through the `tracked` table: POST /api/gsc/refresh or /api/gsc/track adds a client, and DELETE /api/gsc/data?confirm=<clientId> removes one. Only So Fresh So Clean Detailers and NVS Customs are tracked. The user wiped every other client's GSC data on purpose and will re-sync clients by choice.

The vault (whole-database JSON) was cut from 184 MB (32 MB gzipped) to about 14 MB gzipped. It is back in sync: the first successful save since 2026-08-20 landed at 13:59. Its pre-shrink backup, `ranklens-vault.2026-09-24T20-59-06-764Z.pre-shrink.json.gz`, holds the old full copy.

**Why:** whole-vault JSON.parse, readFile(..., "utf8") or gzipSync on the server ran it out of memory at 184 MB. Keeping every date range as its own snapshot also made the vault too big to upload.

**How to apply:**
- Never put bulk GSC rows back into the vault.
- The app's own views still read browser snapshots until "Part 2" moves them onto /api/gsc ([[ranklens-hostinger-deploy]]).
- To check whether data is current, use GET /__vault/meta?counts=1 and GET /api/gsc/status rather than the sidebar.
- The MCP runs from the main checkout (/Users/kalrajvirk/Claude/RankLens), so it needs a fast-forward after MCP changes.
