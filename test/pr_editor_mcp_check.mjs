// The editor's powers through the MCP (docs/PR-EDITOR-PLAN.md, phase C): bodyHtml and `blocks` on create_pr_release / update_pr_release /
// create_placement_kit / update_placement_kit, end to end on a REAL server over a throwaway state directory, with a real MCP client.
//
// Covers: html cleaned on write, body / links / images read from it, every block (link on existing words, picture with alt, the client's
// Business Profile map, NAP, About, media contact, call to action, pull quote of a saved person, FAQ, YouTube, directions) and its
// refusals, the copy lock (blocks on an approved release, a raw patch of bodyHtml), the server's unclean-html rule, the same on kits,
// and the reads (list_pr_releases with the copy, get_placement_kit).
//
// SAFETY: RANKLENS_STATE_DIR is a fresh mkdtemp directory; the server listens on 127.0.0.1 on a random port and is killed on exit.
// Run: node test/pr_editor_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { extractImages, extractLinks, htmlToPlain, textToHtml } from "../src/lib/html/extract.ts";
import { sanitizeHtml } from "../src/lib/html/sanitize.ts";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "pr editor check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pr-editor-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;

const P = {
  id: "p-acme",
  name: "Acme Tint",
  client: "https://www.acme-test.invalid/",
  createdAt: 1,
  updatedAt: 1,
  homePoint: { cid: "9876543210123" },
  business: { gmbName: "Acme Tint & Detail", website: "https://www.acme-test.invalid", streetAddress: "12 Main St", addressLocality: "Denver", addressRegion: "CO", postalCode: "80202", telephone: "+13038565983", email: "hi@acme-test.invalid", gbpDescription: "Acme Tint & Detail installs window tint and paint protection film in Denver.", hours: [{ day: "Monday", opens: "08:00", closes: "17:00" }, { day: "Tuesday", opens: "08:00", closes: "17:00" }] },
  owner: { firstName: "Sam", lastName: "Owner", role: "owner", roleLabel: "Owner" },
  ...UNLOCKED,
};
// A second client with no listing id and no street address.
const P2 = { id: "p-bare", name: "Bare Shop", client: "https://www.bare-test.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const SAM = { id: "ap|p-acme|sam-owner", projectId: "p-acme", name: "Sam Owner", bio: "Sam owns Acme Tint and has tinted cars for 12 years.", socials: [], createdAt: 1, updatedAt: 1 };
const SHA = "f".repeat(64);
const FILE = { key: `files/${SHA}`, sha256: SHA, contentType: "image/png", size: 9, createdAt: 1, name: "bay.png" };
const PLAN = { id: "lp1", projectId: "p-acme", month: "2026-10", targetPage: "https://www.acme-test.invalid/window-tint/", anchorType: "partial", anchorText: "window tint", vendorDomain: "blog-one.example", vendorId: "blog-one.example", status: "planned", currency: "USD", createdAt: 1, updatedAt: 1 };

// --- server, browser, MCP ----------------------------------------------------------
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
      RANKLENS_VAULT_API_LIMIT_SCALE: "10", // this test makes dozens of edits a minute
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
let cookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }), redirect: "manual" });
  cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserPut(data) {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts) }, body: zlib.gzipSync(JSON.stringify(data)) });
  return { status: r.status, body: await r.json() };
}
async function vaultTable(name) {
  const r = await realFetch(`${base}/__vault/tables?names=${name}`, { headers: { cookie } });
  return (await r.json()).tables[name] ?? [];
}
async function rawPatch(ops) {
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  const r = await realFetch(`${base}/__vault/patch`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs) }, body: JSON.stringify({ ops }) });
  return { status: r.status, body: await r.json() };
}

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "pr-editor-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const t0 = Date.now();
  const res = await client.callTool({ name, arguments: args });
  if (process.env.TIMING) log(`   ${name} ${Date.now() - t0} ms`);
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args).slice(0, 300)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}


const dirty = '<h2 onclick="x()">Acme opens a second bay</h2><p style="color:red">Acme Tint &amp; Detail now offers <a href="https://www.acme-test.invalid/ppf/" rel="nofollow evil" target="_blank">paint protection film</a> in Denver.<script>steal()</script></p><iframe src="https://evil.example/x"></iframe><p>Second paragraph about window tint.</p>';

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut({ project: [P, P2], workItem: [], annotation: [], linkPlanItem: [PLAN], placementKit: [], placementVersion: [], authorProfile: [SAM], prRelease: [], syndication: [], playbook: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [], issue: [], linkBudget: [], serpCheck: [], domainFlag: [], googleUpdate: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();

  // 1. bodyHtml is cleaned on write; text, links and pictures are read from it.
  log("\n1. bodyHtml");
  const c1 = await call("create_pr_release", { project: P.id, month: "2026-08", headline: "Acme opens a second bay", bodyHtml: dirty });
  let row = (await vaultTable("prRelease")).find((r) => r.id === c1.release.id);
  assert.equal(row.bodyHtml, '<h2>Acme opens a second bay</h2><p>Acme Tint &amp; Detail now offers <a href="https://www.acme-test.invalid/ppf/" rel="nofollow" target="_blank">paint protection film</a> in Denver.</p><p>Second paragraph about window tint.</p>'.replace('rel="nofollow" target="_blank"', 'rel="nofollow noopener" target="_blank"'), "scripts, handlers, styles, the evil iframe and the bad rel are gone");
  assert.equal(row.body, "Acme opens a second bay\n\nAcme Tint & Detail now offers paint protection film in Denver.\n\nSecond paragraph about window tint.", "body is the plain text made from the html");
  assert.deepEqual(row.links.map((l) => [l.url, l.anchor, l.rel, l.newTab]), [["https://www.acme-test.invalid/ppf/", "paint protection film", "nofollow", true]]);
  assert.equal(c1.release.hasHtml, true);
  await call("create_pr_release", { project: P.id, month: "2026-07", headline: "x", bodyHtml: "<p></p><script>x()</script>" }, { expectError: true });
  const agency = await call("create_pr_release", { project: P.id, month: "2026-06", headline: "x", bodyHtml: '<p>By <b>Shop</b> Positioner</p>' }, { expectError: true });
  assert.match(agency.error, /agency's name/i, "the agency's name in the html is refused");
  const oldStyle = await call("create_pr_release", { project: P.id, month: "2026-05", headline: "Old way", body: "Plain text still works.\n\nSecond." });
  const oldRow = (await vaultTable("prRelease")).find((r) => r.id === oldStyle.release.id);
  assert.equal(oldRow.bodyHtml, undefined, "a release written as plain text has no bodyHtml (it opens as paragraphs)");
  const listed = await call("list_pr_releases", { project: P.id, releaseId: oldStyle.release.id });
  assert.equal(listed.releases[0].bodyHtml, "<p>Plain text still works.</p><p>Second.</p>", "the read shows an old release as paragraphs");
  assert.equal((await call("list_pr_releases", { project: P.id })).releases[0].body, undefined, "the list stays short: no copy unless asked");
  log("  ok: html cleaned, text/links read from it, agency name refused, old plain-text releases still open");

  // 2. blocks on a new release.
  log("\n2. blocks");
  const IMG = { type: "image", file: FILE, alt: "The new second bay", caption: "Our second bay", source: "Sam", size: "half", align: "right", featured: true, at: "start" };
  const c2 = await call("create_pr_release", {
    project: P.id,
    month: "2026-09",
    headline: "Acme Tint opens a second bay",
    body: "Acme Tint & Detail opened a second bay in Denver.\n\nIt now offers paint protection film to every customer.",
    blocks: [
      { type: "link", anchor: "paint protection film", url: "https://www.acme-test.invalid/ppf/", anchorType: "exact" },
      { type: "link", anchor: "second bay", url: "https://partner.example/bays", rel: "nofollow", newTab: true },
      IMG,
      { type: "pull_quote", quote: "We built the bay for ppf", at: { afterParagraph: 1 } },
      { type: "gbp_map" },
      { type: "nap" },
      { type: "about" },
      { type: "contact" },
      { type: "cta", label: "Book now", url: "https://www.acme-test.invalid/book/" },
      { type: "faq", pairs: [{ q: "How long does PPF take?", a: "About two days." }] },
      { type: "youtube", url: "https://youtu.be/dQw4w9WgXcQ" },
      { type: "directions" },
    ],
  });
  row = (await vaultTable("prRelease")).find((r) => r.id === c2.release.id);
  assert.match(row.bodyHtml, /^<figure class="rl-img" data-size="half" data-align="right" data-featured="true"><img src="\/api\/files\/f{64}" alt="The new second bay" data-file="f{64}" data-source="Sam">/, "the picture went to the start");
  assert.match(row.bodyHtml, /<p>Acme Tint &amp; Detail opened a <a href="https:\/\/partner\.example\/bays" rel="nofollow noopener" target="_blank">second bay<\/a> in Denver\.<\/p><blockquote class="rl-pullquote" data-block="pullquote"><p>“We built the bay for ppf”<\/p><footer class="rl-attrib">— Sam Owner, Owner<\/footer><\/blockquote>/, "a link wraps words already there; the quote sits after paragraph 1");
  assert.match(row.bodyHtml, /<a href="https:\/\/www\.acme-test\.invalid\/ppf\/" data-anchor-type="exact">paint protection film<\/a>/);
  assert.match(row.bodyHtml, /src="https:\/\/www\.google\.com\/maps\?cid=9876543210123&amp;output=embed"/, "the map is the client's own listing");
  assert.match(row.bodyHtml, /<strong>Acme Tint &amp; Detail<\/strong><\/p><p>12 Main St, Denver, CO 80202<\/p><p>Phone: <a href="tel:\+13038565983">\(303\) 856-5983<\/a>/, "NAP is the client record's, not typed");
  assert.match(row.bodyHtml, /<h3>About Acme Tint &amp; Detail<\/h3><p>Acme Tint &amp; Detail installs window tint/);
  assert.match(row.bodyHtml, /<h3>Media contact<\/h3><p><strong>Sam Owner<\/strong>, Owner/);
  assert.match(row.bodyHtml, /class="rl-button">Book now<\/a>/);
  assert.match(row.bodyHtml, /<h3>How long does PPF take\?<\/h3><p>About two days\.<\/p>/);
  assert.match(row.bodyHtml, /youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.match(row.bodyHtml, /daddr=12%20Main%20St%2C%20Denver%2C%20CO%2080202/, "directions use the client's address");
  assert.deepEqual(row.links.filter((l) => ["Book now", "paint protection film", "second bay"].includes(l.anchor)).map((l) => [l.anchor, l.rel ?? null, l.anchorType ?? null]).sort(), [["Book now", null, null], ["paint protection film", null, "exact"], ["second bay", "nofollow", null]].sort());
assert.ok(row.bodyHtml.includes('href="tel:+13038565983"') && !row.links.some((l) => /^(tel|mailto):/.test(l.url)), "a phone number or email in the text is a link in the html, not one of the release's links");
  assert.equal(row.images.length, 1);
  assert.deepEqual([row.images[0].file.sha256, row.images[0].alt, row.images[0].featured, row.images[0].size, row.images[0].align], [SHA, "The new second bay", true, "half", "right"], "images[] is read from the html, with the file reference");
  assert.ok(/^The new second bay|Our second bay/.test(row.body.split("\n")[0]) || row.body.includes("Our second bay"), "the text is made from the html");
  assert.ok(c2.summary.includes("Linked “paint protection film”"), c2.summary);
  assert.equal(c2.release.images[0].featured, true);
  log("  ok: every block builds from the client record and the text; body, links and images follow");

  // 3. refusals.
  log("\n3. refusals");
  const e = async (blocks, re, args = {}) => {
    const r = await call("update_pr_release", { releaseId: c2.release.id, blocks, ...args }, { expectError: true });
    assert.match(r.error, re, JSON.stringify(blocks));
  };
  await e([{ type: "link", anchor: "words that are not there", url: "https://x.example/" }], /not in the text/);
  await e([{ type: "link", anchor: "paint protection film", url: "https://x.example/", occurrence: 5 }], /doesn't exist|place\(s\)/);
  await e([{ type: "link", anchor: "Denver", url: "javascript:alert(1)" }], /can't be a link/);
  await e([{ type: "image", alt: "no file" }], /file/);
  await e([{ type: "image", fileId: "a".repeat(64), alt: "unknown file" }], /not on any of this client's records/);
  await e([{ type: "image", file: { ...FILE, contentType: "application/pdf" }, alt: "pdf" }], /not a picture/);
  await e([{ type: "pull_quote", quote: "Invented", speaker: "Nobody Real" }], /not the client's owner or one of its saved author profiles/);
  await e([{ type: "youtube", url: "https://evil.example/watch?v=dQw4w9WgXcQ" }], /not a YouTube/);
  await e([{ type: "gbp_map", listing: "no id here" }], /no listing id/);
  await e([{ type: "author_bio" }], /no saved author/);
  await e([{ type: "cta", label: "Go", url: "javascript:x" }], /can't be a link/);
  await e([{ type: "link", anchor: "Denver", url: "https://x.example/" }, { type: "link", anchor: "zzz", url: "https://x.example/" }], /not in the text/);
  assert.equal((await vaultTable("prRelease")).find((r) => r.id === c2.release.id).bodyHtml, row.bodyHtml, "a refused list changes nothing, not even its first block");
  const bare = await call("create_pr_release", { project: P2.id, month: "2026-09", headline: "Bare", body: "Bare shop news.", blocks: [{ type: "gbp_map" }] }, { expectError: true });
  assert.match(bare.error, /no listing id/, "no listing id, no map");
  await call("create_pr_release", { project: P2.id, month: "2026-09", headline: "Bare", body: "Bare shop news.", blocks: [{ type: "nap" }] }, { expectError: false });
  const bare2 = await call("update_pr_release", { releaseId: (await vaultTable("prRelease")).find((r) => r.projectId === P2.id).id, blocks: [{ type: "directions" }] }, { expectError: true });
  assert.match(bare2.error, /no street address/);
  const speaker = await call("update_pr_release", { releaseId: c2.release.id, blocks: [{ type: "pull_quote", quote: "Saved person speaking", speaker: "sam owner", title: "Founder", at: "end" }] });
  assert.match((await vaultTable("prRelease")).find((r) => r.id === c2.release.id).bodyHtml, /Saved person speaking”<\/p><footer class="rl-attrib">— Sam Owner, Founder<\/footer><\/blockquote>$/, "a saved person can be quoted, with a title");
  const dryB = await call("update_pr_release", { releaseId: c2.release.id, blocks: [{ type: "faq", pairs: [{ q: "Dry?", a: "Yes." }] }], dryRun: true });
  assert.equal(dryB.wrote, false);
  assert.ok(!(await vaultTable("prRelease")).find((r) => r.id === c2.release.id).bodyHtml.includes("Dry?"), "a dry run writes nothing");
  log("  ok: refusals are plain, nothing is half-applied, no invented person, no map without a listing");

  // 4. the copy lock.
  log("\n4. lock");
  await call("update_pr_release", { releaseId: c2.release.id, facts: [{ fact: "Acme is in Denver", pass: true, evidenceUrl: "https://www.acme-test.invalid/about/" }] });
  const upd = await call("update_pr_release", { releaseId: c2.release.id, blocks: [{ type: "link", anchor: "Denver", url: "https://www.acme-test.invalid/denver/" }] });
  assert.equal(upd.release.factCheck, null, "a block changes the copy, so the fact check is dropped");
  await call("update_pr_release", { releaseId: c2.release.id, facts: [{ fact: "Acme is in Denver", pass: true, evidenceUrl: "https://www.acme-test.invalid/about/" }] });
  await call("approve_pr_release", { releaseId: c2.release.id, approvedBy: "Kalraj", confirm: true, evidence: '"yes, approve it"' });
  const locked = await call("update_pr_release", { releaseId: c2.release.id, blocks: [{ type: "nap" }] }, { expectError: true });
  assert.match(locked.error, /locked/);
  const lockedHtml = await call("update_pr_release", { releaseId: c2.release.id, bodyHtml: "<p>changed</p>" }, { expectError: true });
  assert.match(lockedHtml.error, /locked/);
  const stored = (await vaultTable("prRelease")).find((r) => r.id === c2.release.id);
  const raw = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...stored, bodyHtml: "<p>sneaky</p>" } }]);
  assert.ok(raw.status >= 400 && /locked/.test(JSON.stringify(raw.body)), `a raw patch of an approved release's bodyHtml is refused as locked: ${raw.status} ${JSON.stringify(raw.body).slice(0, 200)}`);
  const v2 = await call("create_pr_release", { project: P.id, month: "2026-09", blocks: [{ type: "faq", pairs: [{ q: "New version?", a: "Yes." }] }] });
  assert.equal(v2.release.version, 2, "an approved month's next version carries the copy and takes the blocks");
  const v2row = (await vaultTable("prRelease")).find((r) => r.id === v2.release.id);
  assert.ok(v2row.bodyHtml.includes("New version?") && v2row.bodyHtml.includes("rl-nap"), "the copy carried over, plus the new block");
  assert.equal(v2row.images.length, 1, "the picture carried over");
  const draftRow = (await vaultTable("prRelease")).find((r) => r.id === v2.release.id);
  const rawDirty = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...draftRow, bodyHtml: '<p onclick="x()">dirty</p>' } }]);
  assert.ok(rawDirty.status >= 400, `a raw patch with html that is not clean is refused: ${rawDirty.status}`);
  assert.match(JSON.stringify(rawDirty.body), /unsafe-html|not allowed/);
  const rawClean = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...draftRow, bodyHtml: "<p>clean</p>", body: "clean" } }]);
  assert.equal(rawClean.status, 200, JSON.stringify(rawClean.body).slice(0, 300));
  log("  ok: approved copy (html included) is locked on the server; new versions carry blocks; unclean html is refused");

  // 5. placement kits.
  log("\n5. kits");
  const k1 = await call("create_placement_kit", {
    project: P.id,
    linkPlanItemId: "lp1",
    title: "Why tint your windows",
    copyHtml: '<p onclick="x()">Acme Tint is a window tint shop in Denver.</p><script>bad()</script><p>Read about window tint before you book.</p>',
    author: "Sam Owner",
    metaTitle: "Why tint your windows in Denver",
    metaDescription: "Tint keeps cars cool.",
    wordCountTarget: 600,
    blocks: [
      { type: "link", anchor: "window tint", url: "https://www.acme-test.invalid/window-tint/", rel: "nofollow", occurrence: 2 },
      { type: "link", anchor: "Denver", url: "https://partner.example/denver" },
      { type: "image", file: FILE, alt: "A tinted car", caption: "Fresh tint" },
      { type: "author_bio" },
      { type: "nap" },
    ],
  });
  const kit = (await vaultTable("placementKit")).find((k) => k.id === "kit|lp1");
  assert.ok(!kit.copyHtml.includes("onclick") && !kit.copyHtml.includes("script"), "the kit's html is clean");
  assert.match(kit.copyHtml, /<a href="https:\/\/www\.acme-test\.invalid\/window-tint\/" rel="nofollow">window tint<\/a> before you book/, "the main link is the second place the words occur");
  assert.equal(kit.link.rel, "nofollow", "the main link's rel is read from the html");
  assert.equal(kit.link.paragraph, 2);
  assert.deepEqual(kit.extraLinks.map((l) => l.anchor), ["Denver", "www.acme-test.invalid"], "extra links follow the html (the NAP block's website is one; its phone is not)");
  assert.equal(kit.images[0].alt, "A tinted car");
  assert.deepEqual([kit.metaTitle, kit.metaDescription, kit.wordCountTarget], ["Why tint your windows in Denver", "Tint keeps cars cool.", 600]);
  assert.match(kit.copyHtml, /<h3>About Sam Owner<\/h3><p>Sam owns Acme Tint/, "the author bio is the saved person's");
  assert.ok(k1.summary.includes("Linked"), k1.summary);
  const upk = await call("update_placement_kit", { id: "lp1", blocks: [{ type: "gbp_map", at: "start" }, { type: "link", anchor: "tint shop", url: "https://www.acme-test.invalid/", rel: "sponsored" }], metaTitle: null });
  const kit2 = (await vaultTable("placementKit")).find((k) => k.id === "kit|lp1");
  assert.ok(kit2.copyHtml.startsWith('<div class="rl-embed" data-kind="gbp"><iframe src="https://www.google.com/maps?cid=9876543210123&amp;output=embed"'), "the map went to the start");
  assert.equal(kit2.metaTitle, undefined, "null clears the meta title");
  assert.ok(kit2.extraLinks.some((l) => l.anchor === "tint shop" && l.rel === "sponsored"));
  assert.equal(kit2.status, "draft");
  assert.equal(kit2.images.length, 1, "the picture stays");
  const g = await call("get_placement_kit", { id: "lp1" });
  assert.ok(g.kit.copyHtml.includes("rl-embed"), "the read returns the html");
  assert.deepEqual([g.kit.metaDescription, g.kit.wordCountTarget, g.kit.link.rel], ["Tint keeps cars cool.", 600, "nofollow"]);
  assert.equal(g.kit.images[0].featured, false);
  const badKit = await call("update_placement_kit", { id: "lp1", blocks: [{ type: "link", anchor: "words that are nowhere", url: "https://x.example/" }] }, { expectError: true });
  assert.match(badKit.error, /not in the text/);
  const agencyKit = await call("update_placement_kit", { id: "lp1", metaDescription: "By Shop Positioner" }, { expectError: true });
  assert.match(agencyKit.error, /agency's name/i, "the meta description is held to the hard rules");
  const rawKit = await rawPatch([{ op: "put", table: "placementKit", keyPath: "id", row: { ...kit2, copyHtml: '<p onclick="x()">dirty</p>' } }]);
  assert.ok(rawKit.status >= 400 && /unsafe-html|not allowed/.test(JSON.stringify(rawKit.body)), `a raw patch with unclean kit html is refused: ${rawKit.status}`);
  const dryKit = await call("update_placement_kit", { id: "lp1", blocks: [{ type: "faq", pairs: [{ q: "Dry?", a: "Yes." }] }], dryRun: true });
  assert.equal(dryKit.wrote, false);
  assert.ok(!(await vaultTable("placementKit")).find((k) => k.id === "kit|lp1").copyHtml.includes("Dry?"));
  log("  ok: kits take bodyHtml and blocks; meta fields, rel and extra links follow; reads return them; hard rules and the server rule hold");

  // 6. the server's routes behind the sign-in: the link check never asks a private address, and needs the session.
  log("\n6. routes");
  const anon = await realFetch(`${base}/api/links/check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: ["https://example.com/"] }), redirect: "manual" });
  assert.ok(anon.status === 401 || anon.status === 302 || anon.status === 403, `signed-out is turned away: ${anon.status}`);
  const lc = await realFetch(`${base}/api/links/check`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ urls: ["http://127.0.0.1:9/", "not a url"] }) });
  assert.equal(lc.status, 200);
  const lcb = await lc.json();
  assert.equal(lcb.results.length, 2);
  assert.ok(lcb.results.every((r) => r.ok === false), JSON.stringify(lcb));
  assert.match(lcb.results[0].error, /not a public website/, "a private address is never asked");
  const rawFile = await realFetch(`${base}/api/files/${"0".repeat(64)}?raw=1`, { headers: { cookie } });
  assert.ok([404, 503].includes(rawFile.status), `no file store here: ${rawFile.status}`);
  log("  ok: /api/links/check needs the session and never asks a private address; ?raw=1 is routed");

  // 7. Full access: read everything in one call; add AND remove / change each kind of thing by id; the stored copy and the page agree.
  log("\n7. full round trip");
  const agrees = async (releaseId, what) => {
    const r = (await vaultTable("prRelease")).find((x) => x.id === releaseId);
    const html = r.bodyHtml ?? textToHtml(r.body); // a release written as plain text opens as paragraphs
    assert.equal(sanitizeHtml(html), html, `${what}: the stored html is clean, as the editor would show it`);
    assert.equal(r.body, htmlToPlain(html), `${what}: body is the text of the html`);
    const webLinks = extractLinks(html).filter((l) => /^https?:/.test(l.url)).map((l) => `${l.url}|${l.anchor}|${l.rel ?? ""}`);
    assert.deepEqual(r.links.filter((l) => !l.manual).map((l) => `${l.url}|${l.anchor}|${l.rel ?? ""}`), webLinks, `${what}: links[] follows the html`);
    assert.deepEqual(r.images.map((i) => i.file.sha256).sort(), extractImages(html).map((i) => i.sha256).filter(Boolean).sort(), `${what}: images[] follows the html`);
    return r;
  };
  const rt = await call("create_pr_release", { project: P.id, month: "2026-04", headline: "Round trip", body: "First paragraph about window tint and PPF.\n\nSecond paragraph, short." });
  const rid = rt.release.id;
  const g0 = await call("get_pr_release", { releaseId: rid });
  assert.equal(g0.locked, false);
  assert.deepEqual(g0.copy.outline.blocks.map((b) => b.id), ["p1", "p2"], "the outline names every block");
  assert.ok(g0.release.bodyHtml.includes("<p>First paragraph") && g0.release.body.startsWith("First paragraph") && g0.release.contact === null, "the whole release in one call: html, text, fields");
  for (const k of ["words", "links", "alt", "nap", "fact-check"]) assert.ok(g0.copy.checks.some((c) => c.id === k), `the checks include ${k}`);
  // every field
  const fields = await call("update_pr_release", { releaseId: rid, headline: "Round trip 2", subheadline: "Sub", dateline: "DENVER, CO — today", boilerplate: "Boiler", contact: "Contact", targetKeyword: "ppf denver", focusService: "PPF", focusCity: "Denver" });
  assert.deepEqual([fields.release.subheadline, fields.release.targetKeyword, fields.release.focusCity], ["Sub", "ppf denver", "Denver"]);
  assert.ok(fields.copy.outline && fields.copy.checks, "a write answers with the updated outline and checks");
  await agrees(rid, "fields");

  // add one of each kind
  const added = await call("update_pr_release", {
    releaseId: rid,
    blocks: [
      { type: "link", anchor: "window tint", url: "https://www.acme-test.invalid/window-tint/", anchorType: "partial" },
      { type: "link", anchor: "PPF", url: "https://partner.example/ppf", rel: "sponsored" },
      { type: "image", file: FILE, alt: "A bay", caption: "Cap", source: "Sam", license: "ours", size: "half", align: "left" },
      { type: "gbp_map" },
      { type: "youtube", url: "https://youtu.be/dQw4w9WgXcQ" },
      { type: "directions" },
      { type: "nap" },
      { type: "about" },
      { type: "contact" },
      { type: "cta", label: "Book", url: "https://www.acme-test.invalid/book/" },
      { type: "faq", pairs: [{ q: "Q1?", a: "A1." }] },
      { type: "pull_quote", quote: "Quote me" },
      { type: "table", rows: [["Pkg", "Price"], ["Basic", "$100"]] },
      { type: "html", html: "<h2>Extra heading</h2><p>Extra paragraph.</p>", at: { afterBlock: "p1" } },
    ],
  });
  let rel = await agrees(rid, "added everything");
  const ids = added.copy.outline.blocks.map((b) => b.id);
  for (const want of ["p1", "h1", "p2", "p3", "image1", "gbp1", "youtube1", "directions1", "nap1", "about1", "contact1", "cta1", "faq1", "pullquote1", "table1"]) assert.ok(ids.includes(want), `outline has ${want}: ${ids}`);
  assert.equal(added.copy.outline.blocks[1].id, "h1", "the section went right after p1");
  assert.ok(added.copy.outline.links.some((l) => l.anchor === "PPF" && l.rel === "sponsored"));
  assert.equal(added.copy.outline.images[0].alt, "A bay");

  // change: a link by id, a link by anchor text, the picture, then featured
  const ch = await call("update_pr_release", { releaseId: rid, edits: [{ op: "set_link", link: "PPF", url: "https://partner.example/ppf-2", rel: null, newTab: true }, { op: "set_link", link: "link1", anchor: "window tinting", anchorType: "exact" }, { op: "set_image", image: "image1", alt: "A bay, new", caption: null, source: "Jo", size: "full", align: "center", featured: true }] });
  rel = await agrees(rid, "changed");
  const L = ch.copy.outline.links;
  assert.deepEqual([L[0].anchor, L[0].anchorType, L[1].url, L[1].rel ?? null, L[1].newTab], ["window tinting", "exact", "https://partner.example/ppf-2", null, true]);
  const I = ch.copy.outline.images[0];
  assert.deepEqual([I.alt, I.caption ?? null, I.source, I.license, I.size, I.align, I.featured], ["A bay, new", null, "Jo", "ours", "full", "center", true], "unchanged fields stay, null clears");
  assert.equal(rel.images[0].featured, true, "images[] has the featured flag");
  await call("update_pr_release", { releaseId: rid, edits: [{ op: "set_link", link: "no such anchor", url: "https://x.example/" }] }, { expectError: true });
  await call("update_pr_release", { releaseId: rid, edits: [{ op: "set_link", link: "link99", url: "https://x.example/" }] }, { expectError: true });
  await call("update_pr_release", { releaseId: rid, edits: [{ op: "set_image", image: "image9", alt: "x" }] }, { expectError: true });
  const noBlock = await call("update_pr_release", { releaseId: rid, edits: [{ op: "remove", target: "faq9" }] }, { expectError: true });
  assert.match(noBlock.error, /no block "faq9"/);
  await call("update_pr_release", { releaseId: rid, edits: [{ op: "remove", target: "nap1" }, { op: "remove", target: "zzz" }] }, { expectError: true });
  assert.ok((await vaultTable("prRelease")).find((x) => x.id === rid).bodyHtml.includes("rl-nap"), "a refused list changes nothing");

  // replace: the NAP block from the client record again, a paragraph by new html, the FAQ by new questions
  await call("update_pr_release", { releaseId: rid, edits: [{ op: "replace", target: "nap1", with: { type: "nap" } }, { op: "replace", target: "p3", with: { type: "html", html: "<p>Rewritten paragraph.</p>" } }, { op: "replace", target: "faq1", with: { type: "faq", pairs: [{ q: "New Q?", a: "New A." }] } }] });
  rel = await agrees(rid, "replaced");
  assert.ok(rel.bodyHtml.includes("Rewritten paragraph.") && rel.bodyHtml.includes("New Q?") && !rel.bodyHtml.includes("Q1?") && !rel.bodyHtml.includes("Second paragraph, short."));

  // remove each kind, one call each; the stored copy and the page agree every time
  const gone = async (edits, check) => {
    await call("update_pr_release", { releaseId: rid, edits });
    const r = await agrees(rid, JSON.stringify(edits));
    check(r);
  };
  await gone([{ op: "remove_link", link: "link2" }], (r) => assert.ok(!r.links.some((l) => l.url.includes("ppf-2")) && r.bodyHtml.includes("PPF"), "the link is off, its words stay"));
  await gone([{ op: "remove", target: "image1" }], (r) => assert.deepEqual([r.images.length, r.bodyHtml.includes("<figure")], [0, false]));
  for (const [t, marker] of [["gbp1", "maps?cid="], ["youtube1", "youtube"], ["directions1", "daddr"], ["nap1", "rl-nap"], ["about1", "rl-about"], ["contact1", "rl-contact"], ["cta1", "rl-cta"], ["faq1", "rl-faq"], ["pullquote1", "pullquote"], ["table1", "<table"]]) {
    await gone([{ op: "remove", target: t }], (r) => assert.ok(!r.bodyHtml.includes(marker), `${t} is gone`));
  }
  await gone([{ op: "remove", target: "h1" }], () => {});
  const end = await call("update_pr_release", { releaseId: rid, edits: [{ op: "remove", target: "p3" }] });
  assert.deepEqual(end.copy.outline.blocks.map((b) => b.id), ["p1", "p2"], "back to two paragraphs");
  rel = await agrees(rid, "all removed");
  assert.equal(rel.links.filter((l) => !l.manual).length, 1, "only the first link is left");
  assert.equal(rel.bodyHtml.includes("iframe"), false);
  // a link in a removed paragraph goes with it
  await gone([{ op: "remove", target: "p1" }], (r) => assert.equal(r.links.filter((l) => !l.manual).length, 0));
  await call("update_pr_release", { releaseId: rid, bodyHtml: "<p>Replaced whole body.</p>" });
  assert.equal((await agrees(rid, "whole body replaced")).body, "Replaced whole body.");
  // checks with the links asked (free, server side; a private address is refused, not asked)
  await call("update_pr_release", { releaseId: rid, blocks: [{ type: "link", anchor: "Replaced", url: "http://127.0.0.1:9/x" }] });
  const asked = await call("get_pr_release", { releaseId: rid, checkLinks: true });
  assert.equal(asked.copy.checks.find((c) => c.id === "targets").level, "bad");

  // locked stays locked: edits and blocks refused, the read says what to do, a new version carries the copy
  await call("update_pr_release", { releaseId: rid, facts: [{ fact: "Acme is in Denver", pass: true, evidenceUrl: "https://www.acme-test.invalid/about/" }] });
  await call("approve_pr_release", { releaseId: rid, approvedBy: "Kalraj", confirm: true, evidence: '"yes"' });
  const lockedEdit = await call("update_pr_release", { releaseId: rid, edits: [{ op: "remove", target: "p1" }] }, { expectError: true });
  assert.match(lockedEdit.error, /locked/);
  const lockedGet = await call("get_pr_release", { releaseId: rid });
  assert.equal(lockedGet.locked, true);
  assert.match(lockedGet.how, /create_pr_release/);
  const nextV = await call("create_pr_release", { project: P.id, month: "2026-04", edits: [{ op: "set_link", link: "Replaced", anchor: "Replaced", rel: "nofollow" }] });
  assert.equal(nextV.release.version, 2);
  await agrees(nextV.release.id, "new version");
  log("  ok: read it all in one call; add, change, replace and remove a link, picture, embed and block by id; stored copy and page agree at every step; locked stays locked");

  // the same for a link article
  log("\n8. the same on a kit");
  await call("update_placement_kit", { id: "lp1", status: "draft" });
  const kagree = async (what) => {
    const k = (await vaultTable("placementKit")).find((x) => x.id === "kit|lp1");
    assert.equal(sanitizeHtml(k.copyHtml), k.copyHtml, `${what}: clean`);
    assert.equal(k.copyText, htmlToPlain(k.copyHtml), `${what}: text`);
    assert.deepEqual(k.images.map((i) => i.file.sha256).sort(), extractImages(k.copyHtml).map((i) => i.sha256).filter(Boolean).sort(), `${what}: images`);
    return k;
  };
  if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify({ kit: (await vaultTable("placementKit")).find((x) => x.id === "kit|lp1"), tables: { placementKit: await vaultTable("placementKit"), prRelease: await vaultTable("prRelease"), authorProfile: await vaultTable("authorProfile") } }));
  await call("update_placement_kit", { id: "lp1", copyHtml: '<p>Acme Tint is a window tint shop in Denver.</p><p>Read about window tint before you book.</p>', blocks: [{ type: "link", anchor: "window tint", url: "https://www.acme-test.invalid/window-tint/", occurrence: 2 }] });
  const ka = await call("update_placement_kit", { id: "lp1", blocks: [{ type: "image", file: FILE, alt: "Kit pic" }, { type: "gbp_map" }, { type: "nap" }, { type: "table", rows: [["a", "b"]] }, { type: "link", anchor: "Denver", url: "https://partner.example/d" }] });
  let k = await kagree("kit added");
  assert.ok(ka.copy.outline.blocks.some((b) => b.id === "gbp1") && ka.copy.checks.length > 3, "the write answers with outline and checks");
  assert.equal(k.link.paragraph, 2);
  assert.ok(k.extraLinks.some((l) => l.anchor === "Denver"));
  const kg = await call("get_placement_kit", { id: "lp1" });
  assert.deepEqual(kg.copy.outline.images.map((i) => i.alt), ["Kit pic"]);
  assert.ok(kg.copy.checks.some((c) => c.id === "main-target"), "the article's checks are in the read");
  await call("update_placement_kit", { id: "lp1", edits: [{ op: "set_link", link: "Denver", url: "https://partner.example/d2", rel: "ugc" }, { op: "set_image", image: "image1", alt: "Kit pic 2", featured: true }] });
  k = await kagree("kit changed");
  assert.ok(k.extraLinks.some((l) => l.url.endsWith("/d2") && l.rel === "ugc"));
  assert.equal(k.images[0].alt, "Kit pic 2");
  for (const t of ["gbp1", "nap1", "table1", "image1"]) {
    await call("update_placement_kit", { id: "lp1", edits: [{ op: "remove", target: t }] });
    k = await kagree(`kit removed ${t}`);
  }
  await call("update_placement_kit", { id: "lp1", edits: [{ op: "remove_link", link: "Denver" }] });
  k = await kagree("kit unlinked");
  assert.equal(k.extraLinks?.length ?? 0, 0);
  assert.equal(k.images.length, 0);
  assert.equal(k.link.rel, undefined);
  assert.equal(k.link.paragraph, 2, "the main link is still in paragraph 2");
  log("  ok: kit round trip");

  console.log("\npr_editor_mcp_check: all passed");
}

main()
  .then(
    () => {
      child?.kill();
      fs.rmSync(stateDir, { recursive: true, force: true });
      process.exit(0);
    },
    (e) => {
      console.error(e);
      console.error(serverLog.slice(-1500));
      child?.kill();
      fs.rmSync(stateDir, { recursive: true, force: true });
      process.exit(1);
    },
  );
