---
name: ranklens-hostinger-loopback
description: On Hostinger (LiteSpeed Node runner) the app can't reach itself on 127.0.0.1:PORT, and only ROOT package.json deps are installed — two live outages came from this
metadata:
  type: reference
---

Two production failures on 2026-10-06/07 that passed every local test:
1. A server module imported an MCP file needing `zod`, declared only in mcp/package.json → Hostinger (root `npm install` only) failed the import inside market start-up and took the rank scheduler + /api/market down. Guard: `test/server_deps_check.mjs`; optional parts start inside `optionalStart`.
2. Server code calling its own routes via `fetch("http://127.0.0.1:PORT/...")` fails on Hostinger (LiteSpeed's Node runner owns listen()) → 500s. Use the in-process transport (`server/inProcessFetch.mjs`) instead.
Also: Hostinger's CDN replaces the app's CSP header; the CSP is delivered as a <meta> tag in HTML (`server/csp.mjs`).

How to apply: after any deploy that adds server modules, check `/healthz` shows `market:"on"` and the `up` flags; never add loopback HTTP self-calls. Related: [[ranklens-hostinger-deploy]].
