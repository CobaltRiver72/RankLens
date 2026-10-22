// The Business Profile extras on Local in a real browser, at 1280, 800 and 390 px: Local → Vs the top 3 (Reviews, Posts and photos, Profile gap, Other sites)
// and Local → Spam listings. A real RankLens server on a throwaway state folder (a key that cannot work, so the buttons enable and nothing can be bought),
// the stores seeded through the real modules, a throwaway vault; headless Chrome over the DevTools protocol.
// Checks: no page-level sideways scroll and nothing past its card at each width; every paid control shows its price BEFORE any click, both monthly switches
// show "Off" and a monthly cost, a table at 1280 and cards at 800/390; "Not spam" keeps a listing marked; a checklist tick is kept; "Draft a reply" asks
// and posts nothing; no paid read is ever posted.
// Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves a screenshot of every screen and width.
// Run: node test/gbp_extras_ui_check.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createGbpExtrasStore } from "../server/gbpExtrasStore.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("gbp extras ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gbpx-ui-"));
const cdpPort = 23000 + Math.floor(Math.random() * 3000);
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

if (!fs.existsSync(path.join(REPO, "dist", "index.html")) || process.env.REBUILD) {
  console.log("  building the app (vite build) …");
  const b = spawnSync(path.join(REPO, "node_modules/.bin/vite"), ["build"], { cwd: REPO, encoding: "utf8" });
  if (b.status !== 0) throw new Error("vite build failed:\n" + (b.stdout + b.stderr).slice(-2000));
}

// --- throwaway data ---------------------------------------------------------------------------------------------------------------------
const NOW = Date.now();
const DAY = 86_400_000;
const P = "p-gbpx";
const OWN = "sweep-detailing.invalid";
const project = { id: P, name: "Sweep Detailing", client: `https://${OWN}/`, domain: OWN, createdAt: 1, updatedAt: 1, cities: ["Naples", "Estero"], homePoint: { cid: "me", lat: 26.14, lng: -81.79 }, business: { gmbName: "Sweep Detailing", addressLocality: "Naples" } };
const KW = ["ceramic coating naples", "window tint naples", "ppf naples"];
const biz = (rank, title, cid, o = {}) => ({ type: "maps", rankGroup: rank, title, cid, category: "Auto detailing service", ratingValue: 4.8, ratingVotes: 100, totalPhotos: 40, ...o });
const items = [
  biz(1, "Best Ceramic Coating Naples FL | Cheap Tint Near Me", "s1", { domain: "joesglass.invalid", address: "5 Oak Rd, Naples, FL 34102" }),
  biz(2, "Gulf Shine Auto Spa", "r1", { domain: "gulfshine.invalid", phone: "(239) 555-0142", address: "9 Bay Blvd, Naples, FL", totalPhotos: 140 }),
  biz(3, "Gulf Shine Detailing", "r2", { phone: "239-555-0142", address: "10 Gulf Dr, Naples, FL", totalPhotos: 90 }),
  biz(4, "Sweep Detailing", "me", { domain: OWN, phone: "(239) 555-0100", address: "100 Main St, Naples, FL", totalPhotos: 22 }),
  biz(5, "Coastal Tint Pros", "r3", { domain: "coastaltint.invalid", address: "4410 Tamiami Trl, PMB 220, Naples, FL", totalPhotos: 1 }),
];
const seed = async (stateDir) => {
  const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const store = m.store;
  KW.forEach((k, i) => store.addCheck({ id: `m${i}`, projectId: P, keyword: k, kind: "maps", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: NOW - DAY, items }, "schedule"));
  const rev = (cid, n, base) => Array.from({ length: n }, (_, i) => ({ reviewId: `${cid}-${i}`, rating: i % 6 === 0 ? 3 : 5, text: i % 4 === 0 ? "Clear bra and ceramic coating, we drove from Estero" : "Great work", at: NOW - (base + i * 9) * DAY, reviewer: "Cust", ownerAnswer: i % 3 ? "Thanks!" : null, ownerAt: i % 3 ? NOW - (base + i * 9) * DAY + 5 * 3_600_000 : null }));
  store.addReviews(P, "me", rev("me", 14, 3), NOW);
  store.addReviews(P, "r1", rev("r1", 36, 1), NOW);
  store.addReviews(P, "r2", rev("r2", 28, 2), NOW);
  store.addPosts(P, "r1", Array.from({ length: 9 }, (_, i) => ({ postId: `r1-p${i}`, text: "Spring special", at: NOW - i * 2 * DAY })), NOW);
  store.addPosts(P, "me", [], NOW);
  store.markGbpRun(P, "me", "posts", true, NOW - 2 * DAY);
  const prof = (cid, photos, extra = {}) => ({ cid, title: cid, totalPhotos: photos, category: "Auto detailing service", additionalCategories: ["Car wash"], services: ["Ceramic coating", "Window tinting"], attributes: { available: ["Online estimates"] }, description: "x".repeat(520), ...extra });
  store.putProfile(P, "r1", NOW - 40 * DAY, prof("r1", 100));
  store.putProfile(P, "r1", NOW - 1 * DAY, prof("r1", 140));
  store.putProfile(P, "r2", NOW - 1 * DAY, prof("r2", 90));
  store.putProfile(P, "me", NOW - 1 * DAY, prof("me", 22, { additionalCategories: [], services: ["Interior"], attributes: { available: [] }, description: "short" }));
  const x = createGbpExtrasStore(store.db);
  x.addExtReviews(P, "r1", [{ reviewId: "a", site: "Yelp", domain: "yelp.com", rating: 5, at: NOW - 9 * DAY }, { reviewId: "b", site: "Yelp", domain: "yelp.com", rating: 4, at: NOW - 30 * DAY }, { reviewId: "c", site: "Facebook", domain: "facebook.com", rating: 5, at: NOW - 12 * DAY }], NOW - DAY);
  x.addRead({ client: P, feature: "other-sites", cid: "r1", kind: "other-sites", usd: 0.003, at: NOW - DAY });
  x.addExtReviews(P, "me", [{ reviewId: "m1", site: "Yelp", domain: "yelp.com", rating: 5, at: NOW - 20 * DAY }], NOW - DAY);
  x.addRead({ client: P, feature: "other-sites", cid: "me", kind: "other-sites", usd: 0.003, at: NOW - DAY });
  store.close();
};

// --- chrome -----------------------------------------------------------------------------------------------------------------------------
async function until(fn, what, ms = 60000) {
  const t = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}${cdp ? ` — page says: ${JSON.stringify(await ev("return document.body.innerText.slice(0,400)").catch((e) => String(e)))}` : ""}`);
    await sleep(150);
  }
}
let cdp;
let msgId = 0;
const pending = new Map();
const requests = [];
async function connect() {
  const pages = await until(async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).filter((p) => p.type === "page"), "chrome page");
  const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method === "Network.requestWillBeSent") requests.push(`${m.params.request.method} ${m.params.request.url}`);
  };
  cdp = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++msgId;
      pending.set(id, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Network.enable");
}
const ev = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const width = (w, h = 900) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
const shot = async (name) => {
  if (!SHOTS) return;
  // The page scrolls inside its own box: capture the whole content height.
  const dims = await ev(`const sc=[...document.querySelectorAll('main, main *')].find(e=>e.scrollHeight>e.clientHeight+20 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)); return {w:innerWidth, h: sc? sc.scrollHeight + sc.getBoundingClientRect().top : innerHeight}`);
  await cdp("Emulation.setDeviceMetricsOverride", { width: dims.w, height: Math.min(Math.max(dims.h, 700), 4000), deviceScaleFactor: 1, mobile: dims.w < 500 });
  await sleep(300);
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, "base64"));
  await width(dims.w);
};
const go = async (query) => {
  await cdp("Page.navigate", { url: `${srv.base}/?client=${P}&${query}` });
  await sleep(600);
};
const bodyHas = (re) => `return ${re}.test(document.querySelector('main')?.innerText ?? '')`;

// What counts as a layout break (docs/memory/ranklens-ui-sweep-recipe.md).
const SWEEP = `
  const out = { w: innerWidth, problems: [] };
  const h1 = document.querySelector('main h1'); let sc = h1;
  while (sc && sc !== document.body) { const cs = getComputedStyle(sc); if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && sc.contains(h1)) { if (sc.scrollWidth > sc.clientWidth + 1) out.problems.push('page scrolls sideways ' + sc.scrollWidth + ' > ' + sc.clientWidth); break; } sc = sc.parentElement; }
  const hd = document.querySelector('header'); if (hd && hd.scrollWidth > hd.clientWidth + 1) out.problems.push('top bar overflows');
  if (document.documentElement.scrollWidth > innerWidth + 1) out.problems.push('document wider than the window');
  document.querySelectorAll('main li, main aside, main section, main button, main select, main input, main svg, main figure').forEach((el) => {
    const r = el.getBoundingClientRect(); if (!r.width) return;
    let p = el.parentElement; while (p && p !== document.body && !(getComputedStyle(p).borderLeftWidth !== '0px' && !/(auto|scroll)/.test(getComputedStyle(p).overflowX))) p = p.parentElement;
    if (p && p !== document.body && r.right > p.getBoundingClientRect().right + 1) out.problems.push('past its card: ' + (el.getAttribute('aria-label') || el.textContent || el.tagName).slice(0, 40));
  });
  document.querySelectorAll('main p, main span, main div').forEach((el) => { if (el.children.length) return; const t = el.textContent.trim(); if (t.length > 40) { const r = el.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(el).lineHeight) || 16; if (r.width < 150 && r.height / lh > 4) out.problems.push('squeezed text: ' + t.slice(0, 30)); } });
  // The phone form of a table is a list of cards (PhoneCards); the table is DataTable's own rows.
  out.cards = document.querySelectorAll('main ul > li.rounded-xl').length;
  out.svgs = document.querySelectorAll('main svg[role="img"]').length;
  return out;`;
// `pageOnly`: the Action queue's own table is wider than its box at 1280 px (its note and remove columns, before this work): only the page itself is held to "no sideways scroll".
const sweep = async (label, { pageOnly = false } = {}) => {
  const o = await ev(SWEEP);
  const problems = [...new Set(o.problems)].filter((p) => !pageOnly || !/^past its card/.test(p));
  if (problems.length) {
    await shot(`FAIL-${label.replace(/\W+/g, "-")}`);
    throw new Error(`${label} (${o.w}px): ${problems.join("; ")}`);
  }
  return o;
};
const idb = (table) => ev(`return await new Promise((res)=>{const q=indexedDB.open('ranklens'); q.onsuccess=()=>{const t=q.result.transaction(${JSON.stringify(table)}).objectStore(${JSON.stringify(table)}).getAll(); t.onsuccess=()=>res(t.result);};})`);
const clickText = (t, scope = "main") => `const el=[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' [role="radio"], ' + ${JSON.stringify(scope)} + ' [role="tab"], ' + ${JSON.stringify(scope)} + ' a')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(t)})); if(!el) throw new Error('no button: '+${JSON.stringify(t)}); el.click(); await new Promise(r=>setTimeout(r,500)); return 1`;
const buttonText = (t) => `return [...document.querySelectorAll('main button')].filter(b=>b.textContent.trim().startsWith(${JSON.stringify(t)})).map(b=>b.textContent.trim())`;

let srv;
async function main() {
  srv = await startThrowawayServer({
    // A key that cannot work: it only lets the buttons enable. No read is ever confirmed here, so nothing is called.
    env: { DATAFORSEO_LOGIN: "ui-check-not-a-login", DATAFORSEO_PASSWORD: "ui-check-not-a-password" },
    beforeStart: seed,
  });
  const put = await srv.putVault({ project: [project], sitePage: [], servicePage: [{ id: "s1", projectId: P, name: "Ceramic Coating", keywords: ["ceramic coating naples"], createdAt: 1, updatedAt: 1 }, { id: "s2", projectId: P, name: "PPF", synonyms: ["clear bra"], createdAt: 1, updatedAt: 1 }], gamePlanItem: [], trackedKeyword: KW.map((q, i) => ({ id: `tk${i}`, projectId: P, query: q, status: "active", tier: "money", createdAt: 1, updatedAt: 1 })), linkAction: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);
  const text = () => ev(`return document.querySelector('main').innerText`);

  // --- Vs the top 3 ----------------------------------------------------------------------------------------------------------------
  await go("screen=local&tab=top3");
  await until(() => ev(bodyHas(/Reviews vs the top 3/)), "the review race");
  await until(() => ev(bodyHas(/Posts and photos/)), "posts and photos");
  await until(() => ev(bodyHas(/Profile gap/)), "the checklist");
  await until(() => ev(bodyHas(/Reviews from other sites/)), "other sites");
  await until(() => ev(`return document.querySelectorAll('main button').length > 6`), "controls");
  await sleep(1500);
  let t = await text();
  assert.match(t, /Gulf Shine Auto Spa/, "a rival is named");
  assert.match(t, /top 3 on 3 of 3/, "how many main keywords each is in the top 3 of");
  assert.match(t, /Replied to/, "the reply rate column");
  assert.match(t, /Your reviews waiting for a reply/);
  assert.match(t, /posted \d+ times? in/, "the posts headline");
  assert.match(t, /Main category|Extra category|Ceramic coating/, "the checklist has lines");
  assert.match(t, /Products/, "products are always a line");
  assert.match(t, /Yelp/, "the other sites");
  // The price is on each paid button BEFORE any click; both monthly switches are Off with a monthly cost.
  const labels = await ev(`return [...document.querySelectorAll('main button')].map(b=>b.textContent.trim())`);
  for (const lead of ["Read these reviews", "Read posts and photos", "Read other-site reviews"]) {
    const b = labels.find((l) => l.startsWith(lead));
    assert.ok(b, `${lead} is there`);
    assert.match(b, /up to \$0\.\d+/, `the price is on the button before any click: ${b}`);
  }
  const switches = labels.filter((l) => l.startsWith("Switch on"));
  assert.equal(switches.length, 2, "two monthly switches");
  switches.forEach((s) => assert.match(s, /about \$0\.\d+ a month/, `the monthly cost is shown: ${s}`));
  assert.equal((t.match(/\bOff\b/g) ?? []).length >= 2, true, "both monthly switches say Off");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(600);
    const o = await sweep(`vs the top 3 ${w}px`);
    assert.equal(o.cards === 0, w >= 1100, `tables on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`top3-${w}`);
  }
  await width(1280);
  ok("Vs the top 3: four sections, the rivals named, the price on every paid button before a click, both monthly switches Off with a cost, tables at 1280 and cards at 800/390, nothing past its card");

  // Draft a reply: asks, writes no text, posts nothing.
  await ev(clickText("Draft a reply"));
  await until(() => ev(bodyHas(/Asked .*Claude writes the draft/)), "the request is shown");
  assert.equal((await srv.app("GET", `/api/gbpx/status`)).body.store.drafts, 1, "one request kept");
  assert.deepEqual(requests.filter((r) => /POST /.test(r) && !/\/api\/(gbpx|vault|market|auth)/.test(r) && /draft|reply|review/i.test(r)), [], "nothing was sent anywhere but our own server");
  // A checklist tick is kept (and the line moves to done).
  const before = (await srv.app("GET", `/api/gbpx/status`)).body.store.ticks;
  await ev(`const c=document.querySelector('main input[type=checkbox]:not(:checked):not(:disabled)'); c.click(); return 1`);
  await until(async () => (await srv.app("GET", `/api/gbpx/status`)).body.store.ticks === before + 1, "a tick kept");
  ok("Draft a reply asks Claude and nothing else; a checklist tick is kept");

  // --- Spam listings ---------------------------------------------------------------------------------------------------------------
  await go("screen=local&tab=spam");
  await until(() => ev(bodyHas(/Spam listings/)), "the spam section");
  await until(() => ev(bodyHas(/Best Ceramic Coating Naples/)), "the stuffed name is listed");
  t = await text();
  assert.match(t, /Likely fake/);
  assert.match(t, /Gulf Shine Detailing/, "the duplicate phone");
  assert.match(t, /Coastal Tint Pros/, "the mailbox address");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(600);
    const o = await sweep(`spam listings ${w}px`);
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`spam-${w}`);
  }
  await width(1280);
  await sleep(300);
  // Open a finding: the evidence, where it ranks, where to report; then "Not spam" keeps it, marked.
  await ev(`const r=[...document.querySelectorAll('main [role=button]')].find(e=>/Best Ceramic Coating Naples/.test(e.textContent)); r.click(); return 1`);
  await until(() => ev(`return /If you decide to report it/.test(document.body.innerText)`), "the drawer");
  const drawer = await ev(`return document.body.innerText`);
  assert.match(drawer, /Why it looks wrong/);
  assert.match(drawer, /#1 on ceramic coating naples/);
  assert.match(drawer, /Business Redressal Complaint Form/);
  assert.match(drawer, /never send a report/);
  const hrefs = await ev(`return [...document.querySelectorAll('[role=dialog] a')].map(a=>a.href)`);
  assert.ok(hrefs.includes("https://www.google.com/maps?cid=s1"), "the listing link");
  assert.ok(hrefs.some((h) => h.startsWith("https://support.google.com/business")), "Google's form");
  await ev(`const w=document.querySelector('[role=dialog]'); const b=[...w.querySelectorAll('button')].find(b=>b.textContent.trim()==='Not spam'); b.click(); return 1`);
  await until(async () => (await srv.app("GET", `/api/gbpx/spam?client=${P}&titles=0`)).body.counts.markedNotSpam === 1, "the mark is kept");
  const mk = await srv.app("GET", `/api/gbpx/spam?client=${P}&titles=0`);
  assert.ok(mk.body.findings.find((f) => f.cid === "s1").notSpam, "still listed, marked");
  ok("Spam listings: a table at 1280 and cards below, the evidence and where it ranks, the listing and Google's form linked, Not spam keeps the listing, marked");

  // --- nothing was ever bought ---------------------------------------------------------------------------------------------------------
  const paid = requests.filter((r) => /POST .*\/api\/gbpx\/(pull|switch).*confirm=1/.test(r));
  assert.deepEqual(paid, [], "no paid read or switch was confirmed: the prices show, and the second click is never made here");
  const plans = requests.filter((r) => /GET .*\/api\/gbpx\/plan/.test(r)).length;
  assert.ok(plans >= 3, "the prices were looked up (free) when the controls appeared");
  ok(`no paid read was confirmed; ${plans} free price look-ups`);
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\ngbp extras ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
