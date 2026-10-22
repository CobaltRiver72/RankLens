// Round 7 Session B end to end: placement kits, author profiles and the hard
// rules, through a REAL hosted-server process on a throwaway state directory
// and a real MCP client (same harness as mcp_write_check).
//
// SAFETY: fresh mkdtemp state dir, random 127.0.0.1 port, two throwaway clients.
// Run: node test/placement_kit_mcp_check.mjs   (VERBOSE=1 prints every answer)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "placement kit check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-placement-kit-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const VERBOSE = !!process.env.VERBOSE;
const log = (...a) => console.log(...a);

const P1 = { id: "p-test-1", name: "Test Detailer", client: null, domain: "test-detailer.invalid", brandTerms: ["test detailer"], serviceTerms: ["ceramic coating"], cities: ["Test City"], business: { telephone: "+12395551234", foundingDate: "2010" }, createdAt: 1, updatedAt: 1, ...UNLOCKED };
const P2 = { id: "p-test-2", name: "Second Test Shop", client: null, domain: "second-test-shop.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };

// --- server -----------------------------------------------------------------------

let child;
let serverLog = "";
async function startServer() {
  child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: "",
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}

// The "browser": a signed-in session that PUTs whole snapshots, as vault.ts does.
let browserCookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
    redirect: "manual",
  });
  browserCookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserGet() {
  const r = await realFetch(`${base}/__vault/snapshot`, { headers: { cookie: browserCookie } });
  return r.json();
}
async function browserPut(data, mtime) {
  const body = zlib.gzipSync(JSON.stringify(data));
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, {
    method: "PUT",
    headers: {
      cookie: browserCookie,
      "content-type": "application/json",
      "content-encoding": "gzip",
      "x-vault-counts": JSON.stringify(counts),
      ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}),
    },
    body,
  });
  return { status: r.status, body: await r.json() };
}

// --- the MCP client ------------------------------------------------------------------

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "mcp-write-check", version: "1" });
  await client.connect(b);
}

async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 3000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}


// --- the run ----------------------------------------------------------------------

const ARTICLE = (extra = "") =>
  `<p>Test Detailer is a ceramic coating shop in Test City that protects paint for years with a written warranty on every job.</p><p>Read about <a href="https://test-detailer.invalid/ceramic-coating/">ceramic coating</a> before you book. ${extra}</p>`;

async function main() {
  await startServer();
  await browserLogin();
  const plan = (id, p, month, anchorType, anchorText, vendor) => ({ id, projectId: p.id, month, targetPage: `https://${p.domain}/ceramic-coating/`, anchorType, anchorText, vendorDomain: vendor, vendorId: vendor, status: "planned", currency: "USD", createdAt: 1, updatedAt: 1 });
  const seed = {
    project: [P1, P2], workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [], issue: [], linkBudget: [], serpCheck: [], domainFlag: [], "~tombstones": [],
    linkPlanItem: [plan("lp1", P1, "2026-10", "partial", "ceramic coating", "blog-one.example"), plan("lp2", P1, "2026-10", "exact", "ceramic coating", "blog-two.example"), plan("lp3", P1, "2026-10", "partial", "ceramic coating", "blog-three.example"), plan("lp4", P2, "2026-10", "partial", "ceramic coating", "blog-one.example")],
    placementKit: [], placementVersion: [], authorProfile: [], prRelease: [], syndication: [], googleUpdate: [],
  };
  const r = await browserPut(seed);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["create_placement_kit", "update_placement_kit", "list_author_profiles", "upsert_author_profile"]) assert.ok(tools.includes(n), n);

  // Author profiles: nothing invented.
  log("\n1. Author profiles");
  assert.equal((await call("list_author_profiles", { project: P1.id })).count, 0);
  await call("upsert_author_profile", { project: P1.id, name: "Sam Owner", bio: "Sam owns Test Detailer.", socials: [{ url: "https://linkedin.com/in/samowner", network: "linkedin", evidence: "" }] }, { expectError: true });
  await call("upsert_author_profile", { project: P1.id, name: "Shop Positioner Staff", bio: "x", profileEvidence: "made up" }, { expectError: true });
  await call("upsert_author_profile", { project: P1.id, name: "Sam Owner", bio: "Sam owns Test Detailer." }, { expectError: true });
  const dry = await call("upsert_author_profile", { project: P1.id, name: "Sam Owner", bio: "Sam owns Test Detailer.", profileEvidence: "Named as the owner on the intake form", dryRun: true });
  assert.equal(dry.wrote, false);
  const sam = await call("upsert_author_profile", { project: P1.id, name: "Sam Owner", bio: "Sam owns Test Detailer.", socials: [{ url: "https://linkedin.com/in/samowner", network: "linkedin", evidence: "Linked from test-detailer.invalid/about" }], profileEvidence: "Named as owner on the intake form" });
  assert.equal(sam.profile.id, "ap|p-test-1|sam-owner");
  assert.equal((await call("upsert_author_profile", { project: P1.id, name: "sam owner", bio: "Sam owns Test Detailer." })).changes[0].status, "updated", "same name = same profile");
  assert.equal((await call("list_author_profiles", { project: P1.id })).count, 1);
  assert.equal((await call("list_author_profiles", { project: P2.id })).count, 0, "profiles are per client");
  log("  ok: evidence required, agency name refused, same name is the same profile, per client");

  // Kits: acceptance 1 (blocked), 9 (same profile, outsider blocked).
  log("\n2. Kits, hard blocks");
  const base1 = { project: P1.id, linkPlanItemId: "lp1", title: "Ceramic coating guide", copyHtml: ARTICLE(), author: "Sam Owner", evidence: "SEO-Main/test/brief.md" };
  for (const [what, patch] of [
    ["byline", { byline: "Shop Positioner" }],
    ["copy", { copyHtml: ARTICLE("Written by shoppositioner.com.") }],
    ["alt text", { images: [{ file: { key: "f/aa/" + "a".repeat(64), sha256: "a".repeat(64), contentType: "image/png", size: 10, createdAt: 1 }, alt: "SHOP POSITIONER crew" }] }],
    ["link", { extraLinks: [{ url: "https://shoppositioner.com/", anchor: "us" }] }],
    ["disavow", { copyHtml: ARTICLE("Then disavow it.") }],
  ]) {
    const e = await call("create_placement_kit", { ...base1, ...patch }, { expectError: true });
    assert.match(JSON.stringify(e), /Nothing was written/i, what);
  }
  await call("create_placement_kit", { ...base1, author: "Nobody Real" }, { expectError: true });
  // A refused kit uploads nothing: the rule is reported, not a file-store error (this server has no file store).
  const imgRefusal = await call("create_placement_kit", { ...base1, images: [{ path: "/nonexistent/logo.png", alt: "Shop Positioner logo" }] }, { expectError: true });
  assert.match(JSON.stringify(imgRefusal), /agency/i);
  assert.doesNotMatch(JSON.stringify(imgRefusal), /file store|ENOENT/i);
  assert.equal((await browserGet()).data.placementKit.length, 0, "a refused kit wrote nothing");
  const k1 = await call("create_placement_kit", base1);
  assert.equal(k1.kit.id, "kit|lp1");
  assert.equal(k1.kit.authorProfileId, "ap|p-test-1|sam-owner");
  assert.equal(k1.checks.canOrder, true);
  assert.equal(k1.kit.link.paragraph, 2);
  assert.equal(k1.changes[0].after.createdBy, "claude");
  assert.equal((await call("create_placement_kit", base1)).summary.startsWith("This planned link already has a kit"), true, "one kit per planned link");
  const k1b = await call("create_placement_kit", { ...base1, dryRun: true, linkPlanItemId: "lp2" });
  assert.equal(k1b.wrote, false);
  assert.equal((await browserGet()).data.placementKit.length, 1);
  // A kit with no author is saved as a draft and cannot be ordered.
  const noAuthor = await call("create_placement_kit", { ...base1, linkPlanItemId: "lp3", author: undefined, copyHtml: ARTICLE("Different words entirely about something else, long enough to be unique in this vault.") });
  assert.equal(noAuthor.checks.canOrder, false);
  assert.ok(noAuthor.checks.blocks.some((b) => b.check === "author"));
  await call("update_placement_kit", { id: "kit|lp3", status: "ready" }, { expectError: true });
  log("  ok: agency name in byline/copy/alt text/link and disavow refused with nothing written; unsaved author refused; no-author kit is a draft that can't be ready");

  // Acceptance 2: exact-match past the limit is warned, with numbers.
  log("\n3. Anchor rule");
  const k2 = await call("create_placement_kit", { project: P1.id, linkPlanItemId: "lp2", title: "Second", copyHtml: ARTICLE("A completely different second article about coating prices, care and upkeep for new owners."), author: "Sam Owner" });
  assert.ok(!k2.checks.warnings.some((w) => w.check === "anchor-mix"), "first exact of the month is fine");
  const k3 = await call("update_placement_kit", { id: "kit|lp3", author: "Sam Owner", anchorType: "exact", copyHtml: ARTICLE("Yet another unrelated piece on wax versus sealant, washing habits and the cost of paint correction services.") });
  const am = k3.checks.warnings.find((w) => w.check === "anchor-mix");
  assert.ok(am, "second exact link this month warns");
  assert.equal(am.detail.rule, "per-month");
  assert.equal(am.detail.exactThisMonth, 2);
  assert.equal(k3.checks.canOrder, true, "a warning never blocks");
  assert.equal(k3.kit.status, "draft");
  log(`  ok: ${am.message}`);

  // Acceptance 3: reuse across clients.
  log("\n4. Reused article");
  const reuse = await call("create_placement_kit", { project: P2.id, linkPlanItemId: "lp4", title: "Same article", copyHtml: ARTICLE().replace(/Test Detailer/g, "Second Test Shop").replace(/test-detailer/g, "second-test-shop"), author: undefined });
  // Different client names change a few words only; copy is still ~80%+ alike.
  const fp = reuse.checks.warnings.find((w) => w.check === "footprint");
  assert.ok(fp, JSON.stringify(reuse.checks));
  assert.match(fp.message, /another client's kit/);
  log(`  ok: ${fp.message}`);

  // Ready, sent (frozen), edit-lock.
  log("\n5. Ready and sent");
  const ready = await call("update_placement_kit", { id: "kit|lp1", status: "ready" });
  assert.equal(ready.kit.status, "ready");
  const edited = await call("update_placement_kit", { id: "kit|lp1", title: "Ceramic coating guide v2" });
  assert.equal(edited.kit.status, "draft", "an edit puts it back to draft and re-checks");
  assert.ok(edited.kit.checkedAt);
  await call("update_placement_kit", { id: "kit|lp1", status: "ready" });
  const sent = await call("update_placement_kit", { id: "lp1", status: "sent" });
  assert.equal(sent.kit.status, "sent");
  assert.equal(sent.kit.sentVersionId, "pv|sent|kit|lp1");
  const snap = (await browserGet()).data;
  const v = snap.placementVersion.find((x) => x.id === "pv|sent|kit|lp1");
  assert.equal(v.kind, "sent");
  assert.ok(v.links.some((l) => l.href === "https://test-detailer.invalid/ceramic-coating/" && l.anchor === "ceramic coating"));
  await call("update_placement_kit", { id: "kit|lp1", title: "changed after sending" }, { expectError: true });
  // Two kits, same saved profile.
  assert.equal(snap.placementKit.find((k) => k.id === "kit|lp2").authorProfileId, snap.placementKit.find((k) => k.id === "kit|lp1").authorProfileId);
  log("  ok: ready → sent freezes the Sent version; a sent kit can't be edited; edits re-check");

  // The server backs the tools up: the browser path can't skip the rules either.
  log("\n6. The server refuses what the tools refuse");
  const snapNow = await browserGet();
  const cur = snapNow.data;
  const bad = structuredClone(cur);
  bad.placementKit.find((k) => k.id === "kit|lp2").byline = "Shop Positioner";
  const put = await browserPut(bad, snapNow.mtimeMs);
  assert.equal(put.status, 409, JSON.stringify(put.body));
  assert.equal(put.body.code, "placement-rule");
  log("  ok: a browser save with the agency name in a byline is refused (409 placement-rule)");

  log("\nAll placement kit checks passed.");
}

try {
  await main();
} catch (e) {
  console.error("\nFAILED:", e?.stack || e);
  if (serverLog) console.error("\nserver log (tail):\n" + serverLog.slice(-3000));
  process.exitCode = 1;
} finally {
  child?.kill();
  await client?.close().catch(() => {});
  fs.rmSync(stateDir, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref();
}
