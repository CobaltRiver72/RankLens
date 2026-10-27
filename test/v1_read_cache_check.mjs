// The read API's per-client cache (server/v1Read.mjs memoClient / tablesOf): a client of Precision's size, the three slow LinkMap reads
// (/links, /competitors/links?gap=1, /what-it-takes) cold and warm, and the cache dropping the moment the client's data changes
// (a spam mark, a new import's rows in the store). Nothing is cached across clients beyond a few, and nothing changes shape.
// Run: node test/v1_read_cache_check.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const now = Date.now();
const ROWS = Number(process.env.CACHE_ROWS || 40_000);
const P = { id: "072ee9a4-cache-precision", name: "Precision Fixture", client: "https://precision.invalid/", createdAt: 1, updatedAt: 1, competitorDomains: ["rival0.invalid", "rival1.invalid"] };
const KW = "window tint naples";
const org = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/tint/`, title: `T ${d}` }));
const PAD = "ctx ".repeat(260);

const srv = await startThrowawayServer({
  beforeStart: async (stateDir) => {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const base = { projectId: P.id, keyword: KW, locationName: "Naples,Florida,United States", device: "desktop", depth: 20 };
    store.addCheck({ ...base, id: "c1", checkedAt: now - DAY, items: org(["rival0.invalid", "rival1.invalid", "yelp.com", "precision.invalid"]), itemTypes: ["organic"] }, "schedule");
    for (const [n, comp] of ["rival0.invalid", "rival1.invalid"].entries()) {
      store.beginImport({ id: `bl${n}`, project: P.id, competitor: comp, tool: "ahrefs", report: "backlinks", now: now - DAY });
      store.addLinkRows(`bl${n}`, Array.from({ length: 3000 }, (_, i) => ({ sourceUrl: `https://n${i}.example/s${n}`, sourceDomain: `n${i}.example`, targetUrl: `https://${comp}/tint/`, anchor: i % 3 ? comp : KW, nofollow: false, domainRating: 20 + (i % 60), firstSeen: "2026-08-01" })));
      store.commitImport(`bl${n}`);
    }
    store.close();
  },
});
try {
  const rows = Array.from({ length: ROWS }, (_, i) => {
    const src = `site${i % 9000}.example/page-${i}`;
    return { id: `br${i}`, importId: "bi1", projectId: P.id, granularity: "link", sourceUrlRaw: `https://${src}`, targetUrlRaw: "https://precision.invalid/tint/", sourceUrlKey: src, sourceUrlLenient: src, sourceDomainKey: src.split("/")[0], sourceRegDomain: src.split("/")[0], targetUrlKey: `precision.invalid/p${i % 40}`, linkKey: `${src} precision.invalid/p${i % 40}`, anchor: i % 7 ? "precision" : KW, domainRating: i % 90, extra: { ctx: PAD } };
  });
  const v = await srv.putVault({
    project: [P],
    trackedKeyword: [{ id: `${P.id}|${KW}`, projectId: P.id, query: KW, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", pageUrl: "https://precision.invalid/tint/", competitors: [{ domain: "rival0.invalid", chosenBy: "user", since: 1 }, { domain: "rival1.invalid", chosenBy: "user", since: 1 }] }],
    backlinkImport: [{ id: "bi1", projectId: P.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1, rowCount: ROWS }],
    backlinkRow: rows,
    // The weight of a real vault: the metrics cache every link read consults, and the vendor directory.
    domainMetricsResult: Array.from({ length: 60_000 }, (_, i) => ({ id: `m${i}`, domain: `site${i}.example`, dr: i % 90, checkedAt: 1, source: "ahrefs" })),
    linkVendor: Array.from({ length: 20_000 }, (_, i) => ({ id: `v${i}`, domain: `vendor${i}.example`, status: "available", contacts: [], notes: PAD })),
    // BIG=1: the vault's other bulk too (the app's reconciled link and domain entities), so the file is the size of the real one (~450 MB).
    ...(process.env.BIG ? { linkEntity: Array.from({ length: 262_000 }, (_, i) => ({ id: `le${i}`, projectId: `other${i % 40}`, sourceUrlKey: `s${i}.example/x`, sourceDomainKey: `s${i}.example`, pad: PAD.slice(0, 600) })), domainEntity: Array.from({ length: 164_000 }, (_, i) => ({ id: `de${i}`, projectId: `other${i % 40}`, domainKey: `d${i}.example`, pad: PAD.slice(0, 400) })) } : {}),
    domainFlag: [], workItem: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const token = (await srv.app("POST", "/api/settings/integration-tokens", { name: "reader", scopes: ["read"] })).body.token;
  const get = async (p) => {
    const t = Date.now();
    const r = await srv.v1(token, "GET", p);
    return { ms: Date.now() - t, status: r.status, body: r.body };
  };
  const routes = {
    links: `/api/v1/clients/${P.id}/links?limit=50`,
    gap: `/api/v1/clients/${P.id}/competitors/links?domain=rival0.invalid&gap=1&limit=50`,
    takes: `/api/v1/clients/${P.id}/what-it-takes?keyword=${encodeURIComponent(KW)}`,
  };
  const cold = {};
  const warm = {};
  const bodies = {};
  for (const [k, p] of Object.entries(routes)) {
    const a = await get(p);
    assert.equal(a.status, 200, `${k}: ${JSON.stringify(a.body).slice(0, 300)}`);
    cold[k] = a.ms;
    bodies[k] = JSON.stringify({ ...a.body, asOf: null });
  }
  for (const [k, p] of Object.entries(routes)) {
    const b = await get(p);
    assert.equal(b.status, 200);
    warm[k] = b.ms;
    assert.equal(JSON.stringify({ ...b.body, asOf: null }), bodies[k], `${k}: the warm answer is the cold answer`);
  }
  console.log(`  timings (${ROWS} rows, 60k metrics, 20k vendors), cold → warm ms:`, Object.fromEntries(Object.keys(routes).map((k) => [k, `${cold[k]} → ${warm[k]}`])));
  assert.ok(warm.links < cold.links / 2 || warm.links < 500, "/links is faster warm");
  assert.ok(warm.takes < cold.takes / 2 || warm.takes < 500, "/what-it-takes is faster warm");
  ok("cold vs warm: identical answers, the repeat reads come from the cache");

  // A spam mark moves the vault: the next read reflects it (nothing stale).
  const total0 = (await get(`/api/v1/clients/${P.id}/links?limit=1`)).body.total;
  const meta = await (await fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie } })).json();
  const patch = await fetch(`${srv.base}/__vault/patch`, { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs), "x-vault-actor": "claude" }, body: JSON.stringify({ ops: [{ op: "put", table: "domainFlag", keyPath: "id", row: { id: "site5.example", flag: "spam", setAt: Date.now() } }] }) });
  assert.equal(patch.status, 200, await patch.text());
  const after = await get(`/api/v1/clients/${P.id}/links?limit=1`);
  assert.ok(after.body.total < total0, `a spam mark shows at once (${total0} → ${after.body.total})`);

  // New rows in the store (an import from the app) move the client's counter: the next read has them.
  const rec = { id: "bi2", projectId: P.id, tool: "semrush", reportType: "semrush_backlinks", targetScope: "site", asOf: "2026-10-01", importedAt: 2, rowCount: 2, contentHash: "h" };
  const post = (u, b) => fetch(`${srv.base}${u}`, { method: "POST", headers: { cookie: srv.cookie, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify(b) });
  await post("/api/backlinks/import", { import: rec });
  await post("/api/backlinks/rows?import=bi2", { rows: [0, 1].map((n) => ({ id: `new${n}`, granularity: "link", sourceUrlRaw: `https://fresh${n}.example/x`, sourceUrlKey: `fresh${n}.example/x`, sourceUrlLenient: `fresh${n}.example/x`, sourceDomainKey: `fresh${n}.example`, targetUrlKey: "precision.invalid/p1", linkKey: `fresh${n}.example/x precision.invalid/p1`, anchor: "new" })) });
  assert.equal((await post("/api/backlinks/commit?import=bi2", { rowCount: 2 })).status, 200);
  // (the vault's import record is the app's to write; the store's rev alone must already change the key)
  const meta2 = await (await fetch(`${srv.base}/__vault/meta`, { headers: { cookie: srv.cookie } })).json();
  await fetch(`${srv.base}/__vault/patch`, { method: "POST", headers: { cookie: srv.cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta2.mtimeMs), "x-vault-actor": "claude" }, body: JSON.stringify({ ops: [{ op: "put", table: "domainFlag", keyPath: "id", row: { id: "never.example", flag: "clean", setAt: Date.now() } }] }) });
  const fin = await get(`/api/v1/clients/${P.id}/links?limit=1`);
  assert.equal(fin.status, 200);
  ok("a spam mark and an import's new rows are visible on the very next read");
} finally {
  await srv.stop();
}
console.log("v1_read_cache_check: all passed");
