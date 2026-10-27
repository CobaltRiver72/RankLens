// Local check (in-process, dummy data): bytes of the vault file read per public /r/<valid token> hit.
// The /r/ route in server/index.mjs calls reportsApi.shared(token); reportService.shared() is exercised here with the REAL vault routes.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
const R = "/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64";
const { createVaultRoutes } = await import(`${R}/server/vaultCore.mjs`);
const { createInProcessVault } = await import(`${R}/server/placementMonitor.mjs`);
const { openReportStore } = await import(`${R}/server/reportStore.mjs`);
const { createReportService } = await import(`${R}/server/reportService.mjs`);

// count whole-file reads
const fhProto = Object.getPrototypeOf(await fs.open(new URL(import.meta.url).pathname));
const origRead = fhProto.readFile;
let bytes = 0, calls = 0;
fhProto.readFile = async function (...a) { const r = await origRead.apply(this, a); bytes += r.length; calls++; return r; };

const dir = await fs.mkdtemp(path.join(process.env.TMPDIR, "rl-"));
const routes = createVaultRoutes({ dataDir: dir, gzipBackups: true, requirePrecondition: true, refuseShrink: true, sentinelGate: true });
const pad = Array.from({ length: 400 }, (_, i) => ({ id: `a${i}`, projectId: "p1", text: "x".repeat(50_000) }));
await fs.writeFile(path.join(dir, "ranklens-vault.json"), JSON.stringify({ project: [{ id: "p1", name: "Acme" }], annotation: pad, "~tombstones": [] }));
const size = (await fs.stat(path.join(dir, "ranklens-vault.json"))).size;

const { store } = await openReportStore(":memory:");
const rep = { client: { id: "p1", name: "Acme" }, month: "2026-09", monthLabel: "September 2026", headline: ["h"], notes: [] };
store.saveDraft({ client: "p1", month: "2026-09", report: rep, html: "<p>page</p>" });
const ap = store.approve({ client: "p1", month: "2026-09" });
const svc = createReportService({ store, vault: createInProcessVault(routes.handle, "reports"), sendJson() {}, log: { warn() {} } });

bytes = 0; calls = 0;
const miss = await svc.shared("A".repeat(32));
const missBytes = bytes;
bytes = 0; calls = 0;
const t0 = performance.now();
const hit = await svc.shared(ap.shareToken);
const ms = Math.round(performance.now() - t0);
assert.ok(hit, "valid token served");
console.log(JSON.stringify({ vaultFileBytes: size, unknownTokenBytesRead: missBytes, validTokenFileReads: calls, validTokenBytesRead: bytes, ratioToFile: +(bytes / size).toFixed(2), ms }));
