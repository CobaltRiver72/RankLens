// Round 7, Session A: the file store (R2 bucket ranklens-files), the new
// tables, and the hard rules enforced on the server for every vault write.
// Run: node test/placement_foundation_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { createFilesStore, filesConfigFromEnv, sniff, FILES_MAX_CAP } from "../server/filesStore.mjs";
import { createR2Client } from "../server/r2Client.mjs";
import { r2ConfigFromEnv } from "../server/offsiteBackup.mjs";
import { guardViolations, kitViolations, prLockViolation, AGENCY_RE, bylineMatches, readable } from "../src/lib/placement/guards.ts";
import { startFakeR2 } from "./lib/fakeR2.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const quiet = { log() {}, warn() {} };

// Tiny real files.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(200)]);
const PDF = Buffer.from("%PDF-1.4\n%fake\n");
const HTML_GZ = zlib.gzipSync("<html><body><p>Hi <a href='https://x.example/'>x</a></p></body></html>");

// 1. The hard rules, pure.
{
  for (const s of ["shoppositioner", "Shop Positioner", "SHOP-POSITIONER", "shop.positioner", "https://shoppositioner.com/about", "By Shop  Positioner team"]) assert.ok(AGENCY_RE.test(s), s);
  for (const s of ["shop position", "positioner", "Shop Posit"]) assert.ok(!AGENCY_RE.test(s), s);

  const profiles = [
    { id: "a1", projectId: "p1", name: "Jess Carter", bio: "Owner of SFSC." },
    { id: "a2", projectId: "p2", name: "Other Client", bio: "" },
    { id: "a3", projectId: "p1", name: "Old", bio: "", archived: true },
  ];
  const kit = (over = {}) => ({ id: "k1", projectId: "p1", linkPlanItemId: "l1", title: "Ceramic coating in San Diego", copyText: "SFSC applies ceramic coating in San Diego.", copyHtml: "<p>…</p>", link: { anchorText: "ceramic coating", targetUrl: "https://sfsc.example/ceramic/" }, images: [], authorProfileId: "a1", status: "draft", ...over });
  assert.deepEqual(kitViolations(kit(), profiles), []);
  const code = (k) => kitViolations(k, profiles).map((v) => v.code);
  assert.deepEqual(code(kit({ byline: "Shop Positioner" })), ["agency-name", "byline-mismatch"], "byline");
  assert.deepEqual(code(kit({ images: [{ file: {}, alt: "photo by shoppositioner" }] })), ["agency-name"], "alt text");
  assert.deepEqual(code(kit({ extraLinks: [{ url: "https://shoppositioner.com/", anchor: "agency" }] })), ["agency-name"], "a link");
  assert.deepEqual(code(kit({ copyText: "We disavow nothing." })), ["disavow"]);
  assert.deepEqual(code(kit({ authorProfileId: "a2" })), ["author-not-saved"], "another client's person");
  assert.deepEqual(code(kit({ authorProfileId: "a3" })), ["author-not-saved"], "archived");
  assert.deepEqual(code(kit({ authorProfileId: "nobody" })), ["author-not-saved"], "invented");

  // Ordering a link whose kit has no saved author.
  const item = { id: "l1", projectId: "p1", status: "planned" };
  const v = guardViolations(
    { linkPlanItem: [item], placementKit: [kit({ authorProfileId: undefined })], authorProfile: profiles },
    { linkPlanItem: [{ ...item, status: "ordered" }], placementKit: [kit({ authorProfileId: undefined })], authorProfile: profiles },
  );
  assert.deepEqual(v.map((x) => x.code), ["author-required"]);
  // A link without a kit orders as before.
  assert.deepEqual(guardViolations({ linkPlanItem: [{ id: "l9", projectId: "p1", status: "planned" }] }, { linkPlanItem: [{ id: "l9", projectId: "p1", status: "ordered" }] }), []);
  // Unchanged rows are not judged (a later rule never locks up saving).
  const legacy = kit({ byline: "Shop Positioner" });
  assert.deepEqual(guardViolations({ placementKit: [legacy], authorProfile: profiles }, { placementKit: [legacy], authorProfile: profiles }), []);

  // An approved release's copy is locked; status may move on.
  const rel = { id: "r1", projectId: "p1", month: "2026-10", version: 1, status: "approved", headline: "SFSC opens", body: "Text", links: [], images: [] };
  assert.equal(prLockViolation(rel, { ...rel, body: "Changed" })?.code, "pr-locked");
  assert.equal(prLockViolation(rel, { ...rel, status: "sent" }), null);
  assert.equal(prLockViolation({ ...rel, status: "draft" }, { ...rel, status: "draft", body: "Changed" }), null);
  assert.equal(prLockViolation(rel, { ...rel, status: "draft", body: "sneaky" })?.code, "pr-locked", "un-approving doesn't unlock");
  assert.equal(prLockViolation(rel, { ...rel, status: "draft" })?.code, "pr-locked", "can't go back to draft even with the copy unchanged (the next write would then be free)");
  assert.equal(prLockViolation({ ...rel, factCheck: { checkedAt: 1, result: "pass", facts: [] } }, { ...rel, factCheck: { checkedAt: 2, result: "pass", facts: [{ fact: "x", pass: true }] } })?.field, "factCheck", "the fact check it was approved on is frozen");
  assert.equal(prLockViolation(rel, { ...rel, status: "superseded" }), null, "superseding is allowed");
  assert.deepEqual(code(kit({ images: [{ file: {}, alt: "a", license: "© Shop Positioner" }] })), ["agency-name"], "image license");
  // Markup can't hide it (Session B review B1).
  for (const html of ["<p>By Shop<b></b>Positioner</p>", "<p>shop&shy;positioner</p>", "<a href='https://shop%70ositioner.com'>x</a>", "<p>Shop&#8203;Positioner</p>", "<p>shop&amp;shy;positioner</p>", "<p>Shop\u200bPositioner</p>", "<p>Shop&#x50;ositioner</p>"]) {
    assert.deepEqual(code(kit({ copyHtml: html })), ["agency-name"], html);
  }
  assert.deepEqual(code(kit({ copyHtml: "<p>We dis&#97;vow nothing</p>" })), ["disavow"]);
  assert.equal(readable("A &amp; B <i>x</i>"), "A & B x");
  // The byline is the saved author, and only them (review S1/S2).
  assert.equal(bylineMatches("By Jess Carter", "Jess Carter"), true);
  assert.equal(bylineMatches("Jess Carter, Owner", "Jess Carter"), true);
  assert.equal(bylineMatches("Jess Carter and John Roe", "Jess Carter"), false);
  assert.equal(bylineMatches("Jess Carter, Owner & team", "Jess Carter"), false);
  assert.equal(bylineMatches("Jess Carterson", "Jess Carter"), false);
  assert.deepEqual(code(kit({ byline: "John Roe" })), ["byline-mismatch"]);
  assert.deepEqual(code(kit({ byline: "Jess Carter and John Roe" })), ["byline-mismatch"]);
  assert.deepEqual(code(kit({ byline: "Jess Carter, Owner" })), []);
  assert.deepEqual(code(kit({ authorProfileId: undefined, byline: "Jess Carter" })), ["author-not-saved"], "a byline with no saved author");
  ok("hard rules: the agency name (6 spellings, byline/alt/link), disavow, saved authors only, no ordering without one, PR lock");
}

// 2. The file store, against a fake R2.
const creds = { bucket: "ranklens-files", accessKeyId: "files-key", secretAccessKey: "files-secret" };
const fake = await startFakeR2(creds);
{
  assert.equal(sniff(PNG).contentType, "image/png");
  assert.equal(sniff(JPEG).contentType, "image/jpeg");
  assert.equal(sniff(PDF).contentType, "application/pdf");
  assert.deepEqual(sniff(HTML_GZ, "text/html"), { contentType: "text/html", contentEncoding: "gzip" });
  assert.equal(sniff(HTML_GZ, "application/octet-stream"), null, "gzip that isn't declared HTML");
  assert.equal(sniff(Buffer.from("MZ\x90\x00 an exe")), null);
  assert.equal(sniff(Buffer.from("<svg onload=alert(1)>")), null, "no SVG (it can carry script)");

  const base = { RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef", RANKLENS_R2_ACCESS_KEY_ID: "k", RANKLENS_R2_SECRET_ACCESS_KEY: "s" };
  assert.equal(filesConfigFromEnv(base).bucket, "ranklens-files");
  assert.equal(filesConfigFromEnv(base).capBytes, 4e9);
  assert.equal(filesConfigFromEnv({ ...base, RANKLENS_R2_FILES_MAX_GB: "40" }).capBytes, FILES_MAX_CAP, "clamped at 4 GB");
  assert.equal(r2ConfigFromEnv(base).capBytes + filesConfigFromEnv(base).capBytes, 9e9, "backups + files = 9 GB, under the free 10");
  assert.equal(filesConfigFromEnv({ ...base, RANKLENS_R2_FILES_BUCKET: "setup-kit-assets" }).ok, false, "never another project's bucket");

  const config = { ok: true, ...creds, accountId: "x", endpoint: fake.endpoint, capBytes: 1500 };
  const store = createFilesStore({ config, log: quiet });
  const r1 = await store.put(PNG, { declaredType: "image/png", name: "logo.png" });
  assert.equal(r1.contentType, "image/png");
  assert.equal(r1.size, PNG.length);
  assert.match(r1.sha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.key, `f/${r1.sha256.slice(0, 2)}/${r1.sha256}`);
  const again = await store.put(PNG, { declaredType: "image/png" });
  assert.equal(again.deduped, true);
  assert.equal(fake.objects.size, 1, "stored once");
  await assert.rejects(store.put(Buffer.from("hello"), { declaredType: "text/plain" }), (e) => e.code === "type-not-allowed");
  await assert.rejects(store.put(Buffer.alloc(11 * 1024 * 1024, 1)), (e) => e.code === "too-large");
  await assert.rejects(store.put(Buffer.concat([JPEG, crypto.randomBytes(1400)])), (e) => e.code === "over-cap", "cap 1500 bytes");
  assert.equal(fake.objects.size, 1, "nothing stored past the cap");
  const u = await store.usage();
  assert.equal(u.usedBytes, PNG.length);

  // A signed link: works, expires, and a wrong one is refused.
  const s = await store.signedUrl(r1.sha256);
  const got = await fetch(s.url);
  assert.equal(got.status, 200);
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(PNG));
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal((await fetch(s.url.replace(/X-Amz-Signature=[0-9a-f]+/, "X-Amz-Signature=" + "0".repeat(64)))).status, 403);
  const client = createR2Client({ ...creds, accountId: "x", endpoint: fake.endpoint });
  const old = client.presignGet(r1.key, { expiresS: 60, now: new Date(Date.now() - 120_000) });
  assert.equal((await fetch(old)).status, 403, "expired");
  assert.equal(await store.signedUrl("f".repeat(64)), null, "no such file");
  await assert.rejects(store.signedUrl("../etc/passwd"), (e) => e.code === "bad-id");
  ok("file store: PNG/JPEG/PDF/HTML-gz by their bytes (no SVG, no exe), 10 MB max, stored once by sha256, hard cap, signed links that expire");
}

// 3. Through the real server: upload, redirect, the vault untouched by bytes, and the hard rules on both write paths.
{
  for (const k of [...fake.objects.keys()]) fake.objects.delete(k);
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-r7-"));
  const PASSWORD = "round seven";
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.resolve("server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: path.join(stateDir, "vault"),
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      RANKLENS_GSC_INGEST: "0",
      RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      RANKLENS_R2_ACCESS_KEY_ID: creds.accessKeyId,
      RANKLENS_R2_SECRET_ACCESS_KEY: creds.secretAccessKey,
      RANKLENS_R2_BUCKET: "ranklens-backups",
      RANKLENS_R2_ENDPOINT: fake.endpoint,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (c) => (log += c));
  child.stderr.on("data", (c) => (log += c));
  try {
    for (let i = 0; ; i++) {
      if (i > 150) throw new Error(`server did not start:\n${log}`);
      if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(log, /files\s+R2 bucket ranklens-files, capped at 4 GB/);
    const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }), redirect: "manual" });
    const cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
    const H = { cookie, "sec-fetch-site": "same-origin" };

    // Seed a vault (virgin: no precondition needed for the first write).
    const vault = { project: [{ id: "p1", name: "SFSC", createdAt: 1, updatedAt: 1 }], authorProfile: [{ id: "a1", projectId: "p1", name: "Jess Carter", bio: "Owner.", socials: [], createdAt: 1, updatedAt: 1 }], placementKit: [], prRelease: [], linkPlanItem: [{ id: "l1", projectId: "p1", month: "2026-10", targetPage: "https://sfsc.example/ceramic/", anchorType: "partial", status: "planned", createdAt: 1, updatedAt: 1 }], "~tombstones": [] };
    const counts = (v) => Object.fromEntries(Object.entries(v).map(([k, rows]) => [k, rows.length]));
    const put = async (v, mtime) =>
      fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { ...H, "content-type": "application/json", "x-vault-counts": JSON.stringify(counts(v)), ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}) }, body: JSON.stringify(v) });
    let r = await put(vault);
    assert.equal(r.status, 200, await r.clone().text());
    let mtime = (await r.json()).mtimeMs;
    const vaultFile = path.join(stateDir, "vault", "ranklens-vault.json");
    const sizeBefore = fs.statSync(vaultFile).size;

    // Upload through the server; the vault does not grow by the file (acceptance 5).
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(300_000)]);
    const up = await fetch(`${base}/api/files`, { method: "POST", headers: { ...H, "content-type": "image/jpeg", "x-file-name": "headshot.jpg" }, body: big });
    assert.equal(up.status, 201, await up.clone().text());
    const { ref } = await up.json();
    assert.equal(ref.size, big.length);
    assert.equal(fs.statSync(vaultFile).size, sizeBefore, "the upload never touched the vault");
    const withRef = { ...vault, authorProfile: [{ ...vault.authorProfile[0], headshot: ref, updatedAt: 2 }] };
    r = await put(withRef, mtime);
    assert.equal(r.status, 200);
    mtime = (await r.json()).mtimeMs;
    const grew = fs.statSync(vaultFile).size - sizeBefore;
    assert.ok(grew < 1024, `the vault holds only the reference: grew ${grew} bytes for a ${big.length}-byte file`);
    // The redirect <img src> uses, and the JSON form.
    const redirect = await fetch(`${base}/api/files/${ref.sha256}`, { headers: H, redirect: "manual" });
    assert.equal(redirect.status, 302);
    const bytes = Buffer.from(await (await fetch(redirect.headers.get("location"))).arrayBuffer());
    assert.ok(bytes.equals(big), "the bytes come back from R2");
    assert.equal((await fetch(`${base}/api/files/${ref.sha256}`, { redirect: "manual" })).status, 401, "signed out: no link");
    assert.equal((await (await fetch(`${base}/api/files/usage`, { headers: H })).json()).capBytes, 4e9);
    assert.equal((await fetch(`${base}/api/files`, { method: "POST", headers: { ...H, "content-type": "text/html" }, body: "<script>alert(1)</script>" })).status, 415);

    // Hard rule on the browser's whole-vault save.
    const bad = { ...withRef, placementKit: [{ id: "k1", projectId: "p1", linkPlanItemId: "l1", title: "Ceramic coating", copyText: "…", copyHtml: "", link: { anchorText: "ceramic coating", targetUrl: "https://sfsc.example/ceramic/" }, images: [], byline: "Shop Positioner", authorProfileId: "a1", status: "draft", createdAt: 3, updatedAt: 3 }] };
    r = await put(bad, mtime);
    assert.equal(r.status, 409);
    const body = await r.json();
    assert.equal(body.code, "placement-rule");
    assert.equal(body.violations[0].code, "agency-name");
    assert.equal(fs.statSync(vaultFile).size - sizeBefore, grew, "nothing written");
    // The same through an older build's envelope save (no counts header): judged too, never skipped.
    r = await fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { ...H, "content-type": "application/json", "x-vault-base-mtime": String(mtime) }, body: JSON.stringify({ data: bad }) });
    assert.equal(r.status, 409, "legacy envelope save");
    assert.equal((await r.json()).code, "placement-rule");

    // A good kit saves; ordering it with no author is refused on the MCP's patch path.
    const good = { ...withRef, placementKit: [{ ...bad.placementKit[0], byline: undefined, authorProfileId: undefined }] };
    r = await put(good, mtime);
    assert.equal(r.status, 200, await r.clone().text());
    mtime = (await r.json()).mtimeMs;
    const patch = async (ops) =>
      fetch(`${base}/__vault/patch`, { method: "POST", headers: { ...H, "content-type": "application/json", "x-vault-base-mtime": String(mtime) }, body: JSON.stringify({ ops }) });
    r = await patch([{ op: "put", table: "linkPlanItem", keyPath: "id", row: { ...vault.linkPlanItem[0], status: "ordered", updatedAt: 4 } }]);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).violations[0].code, "author-required");
    r = await patch([{ op: "put", table: "placementKit", keyPath: "id", row: { ...good.placementKit[0], authorProfileId: "someone-invented", updatedAt: 5 } }]);
    assert.equal((await r.json()).violations[0].code, "author-not-saved");
    r = await patch([
      { op: "put", table: "placementKit", keyPath: "id", row: { ...good.placementKit[0], authorProfileId: "a1", updatedAt: 5 } },
      { op: "put", table: "linkPlanItem", keyPath: "id", row: { ...vault.linkPlanItem[0], status: "ordered", updatedAt: 5 } },
    ]);
    assert.equal(r.status, 200, "with a saved author it orders");
    mtime = (await r.json()).mtimeMs;

    // An approved release's copy is locked on the server.
    r = await patch([{ op: "put", table: "prRelease", keyPath: "id", row: { id: "r1", projectId: "p1", month: "2026-10", version: 1, status: "approved", headline: "SFSC opens a second bay", body: "Text", links: [], images: [], createdAt: 6, updatedAt: 6 } }]);
    assert.equal(r.status, 200);
    mtime = (await r.json()).mtimeMs;
    r = await patch([{ op: "put", table: "prRelease", keyPath: "id", row: { id: "r1", projectId: "p1", month: "2026-10", version: 1, status: "approved", headline: "SFSC opens a second bay", body: "Edited after approval", links: [], images: [], createdAt: 6, updatedAt: 7 } }]);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).violations[0].code, "pr-locked");

    // The new tables are patchable and readable like the others.
    r = await patch([{ op: "insert", table: "googleUpdate", keyPath: "id", row: { id: "g1", date: "2026-08-19", name: "August 2026 core update", sourceUrl: "https://status.search.google.com/", createdAt: 8, updatedAt: 8 } }]);
    assert.equal(r.status, 200, await r.clone().text());
    const tables = await (await fetch(`${base}/__vault/tables?names=googleUpdate,placementKit`, { headers: H })).json();
    assert.equal(tables.tables.googleUpdate.length, 1);
    assert.equal(tables.tables.placementKit[0].authorProfileId, "a1");
    ok("server: upload → 201, 302 to R2, vault grew by the reference only; agency name refused on save, ordering without a saved author refused on patch, approved PR locked; new tables patch and read");
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    child.kill();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

await fake.close();
console.log("placement_foundation_check: passed");
