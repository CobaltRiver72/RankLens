// The competitor research screens in a real browser, at 1280, 800 and 390 px (docs/COMPETITOR-RESEARCH.md): Competitors → Authority over time, Keyword gap,
// Top pages, and Backlinks → Broken links and the Action queue's "reclaim" items. A real RankLens server on a throwaway state folder (no keys that work,
// nothing can spend), the research tables seeded through server/researchStore.mjs, a throwaway vault; headless Chrome over the DevTools protocol.
// Checks: no page-level sideways scroll and nothing past its card at each width; the price is on the button BEFORE any click (and no paid read is ever
// posted); "Plan" adds to the Game Plan and starts no tracking; "In the gap" opens the Keyword gap on that page's keywords; "Add to queue" writes a
// "reclaim" item and the queue shows it as Reclaim, not Force index.
// Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves a screenshot of every screen and width.
// Run: node test/research_ui_check.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createResearchStore } from "../server/researchStore.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("research ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-research-ui-"));
const cdpPort = 23000 + Math.floor(Math.random() * 3000);
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

// --- the build the server serves (dist/ is not committed) ---------------------------------------------------------------------------
if (!fs.existsSync(path.join(REPO, "dist", "index.html")) || process.env.REBUILD) {
  console.log("  building the app (vite build) …");
  const b = spawnSync(path.join(REPO, "node_modules/.bin/vite"), ["build"], { cwd: REPO, encoding: "utf8" });
  if (b.status !== 0) throw new Error("vite build failed:\n" + (b.stdout + b.stderr).slice(-2000));
}

// --- throwaway data --------------------------------------------------------------------------------------------------------------------
const NOW = Date.now();
const DAY = 86_400_000;
const P = "p-research";
const OWN = "sweep-detailing.invalid";
const RIVALS = ["rival-one.invalid", "rival-two.invalid", "rival-three.invalid"];
const SOURCE = "ahrefs";
const month = (offset) => {
  const d = new Date(NOW);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
};
const project = { id: P, name: "Sweep Detailing", client: `https://${OWN}/`, createdAt: 1, updatedAt: 1, competitorDomains: RIVALS, cities: ["Naples", "Estero"], business: { addressLocality: "Naples" } };
const url = (path) => `https://${OWN}${path}`;
const sitePage = [
  ["/", "home"],
  ["/ceramic-coating/", "service"],
  ["/window-tinting/", "service"],
  ["/paint-protection-film/", "service"],
  ["/area-we-serve/naples-fl/", "location"],
].map(([p, kind]) => ({ id: `${P}|${OWN}${p}`, projectId: P, urlKey: `${OWN}${p}`, url: url(p), kind, kindConfirmed: true }));
const servicePage = [
  { id: "s1", projectId: P, name: "Ceramic Coating", url: url("/ceramic-coating/"), urlKey: `${OWN}/ceramic-coating/`, keywords: ["ceramic coating naples"], core: true },
  { id: "s2", projectId: P, name: "Window Tinting", url: url("/window-tinting/"), urlKey: `${OWN}/window-tinting/`, keywords: [], core: true },
  { id: "s3", projectId: P, name: "Paint Protection Film", url: url("/paint-protection-film/"), urlKey: `${OWN}/paint-protection-film/`, keywords: [] },
];
const backlinkImport = [{ id: "bi1", projectId: P, tool: "ahrefs", reportType: "backlinks", asOf: "2026-10-01", importedAt: NOW - DAY, label: "Ahrefs backlinks · 2026-10-01", rowCount: 0, contentHash: "x", targetScope: "domain" }];

const SERVICES = [
  ["ceramic coating", "ceramic coating cost", "best ceramic coating", "ceramic coating near me", "ceramic coating naples", "ceramic coating estero fl", "diy ceramic coating"],
  ["window tinting", "window tint near me", "car window tinting naples", "tint laws florida", "ceramic window tint estero"],
  ["paint protection film", "ppf near me", "clear bra naples fl", "paint protection film cost", "tesla ppf"],
  ["auto detailing near me", "mobile detailing naples", "boat detailing estero", "interior detailing", "car wash naples"],
];
const seedResearch = async (stateDir) => {
  const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const rs = createResearchStore(store.db);
  // one Google check, so the client has a position by "latest check"
  store.addCheck(
    { id: "chk1", projectId: P, keyword: "ceramic coating naples", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, itemTypes: ["organic"], checkedAt: NOW - DAY, items: [{ type: "organic", rankGroup: 2, domain: RIVALS[0], url: `https://${RIVALS[0]}/ceramic-coating/`, title: "Rival" }, { type: "organic", rankGroup: 17, domain: OWN, url: url("/ceramic-coating/"), title: "Sweep" }] },
    "schedule",
  );
  // keyword gap: every rival's keywords, the first rival ranking on most
  RIVALS.forEach((d, ri) => {
    const read = rs.addRead({ feature: "gap", client: P, domain: d, source: SOURCE, at: NOW - (ri + 2) * DAY });
    const rows = SERVICES.flat().filter((_, i) => (i + ri) % 3 !== 1 || ri === 0).map((kw, i) => ({ keyword: kw, position: 1 + ((i * 3 + ri * 2) % 14), url: `https://${d}/${kw.replace(/\W+/g, "-")}/`, volume: 40 + ((i * 97 + ri * 13) % 900), traffic: 5 + i, cpc: 2.5 }));
    rows.push({ keyword: "ceramic coating naples", position: ri + 1, url: `https://${d}/ceramic-coating/`, volume: 320 });
    rs.addKeywords({ id: read.id, at: read.at, client: P, domain: d, source: SOURCE }, rows);
  });
  // top pages (the first page of each rival is also a gap keyword's ranking page)
  RIVALS.forEach((d, ri) => {
    const read = rs.addRead({ feature: "pages", client: P, domain: d, source: SOURCE, at: NOW - (ri + 3) * DAY });
    const rows = [["/ceramic-coating/", "ceramic coating naples", 1 + ri, 320, 410, 56], ["/window-tinting/", "window tint near me", 3, 210, 260, 31], ["/blog/how-long-does-ceramic-coating-last/", "how long does ceramic coating last", 4, 880, 190, 12], ["/paint-protection-film/", "ppf near me", 2 + ri, 140, 120, 22]].map(([p, kw, pos, vol, traffic, kws]) => ({ url: `https://${d}${p}`, traffic, keywords: kws, topKeyword: kw, topPosition: pos, topVolume: vol }));
    rs.addPages({ id: read.id, at: read.at, client: P, domain: d, source: SOURCE }, rows);
  });
  // authority: 14 months for the client and each rival, read this month
  [OWN, ...RIVALS].forEach((d, di) => {
    const read = rs.addRead({ feature: "authority", client: P, domain: d, source: SOURCE, at: NOW - DAY, period: month(0) });
    const points = Array.from({ length: 14 }, (_, i) => ({ month: month(i - 13), dr: 12 + di * 9 + i * (di === 0 ? 1.2 : 0.4), orgTraffic: 300 + di * 400 + i * (di === 0 ? 60 : 25), refdomains: 40 + di * 30 + i * 3, orgKeywords: 90 + di * 50 + i * 5 }));
    rs.addAuthority({ id: read.id, at: read.at, client: P, domain: d, source: SOURCE }, points);
  });
  // broken backlinks
  const read = rs.addRead({ feature: "broken", client: P, domain: OWN, source: SOURCE, at: NOW - DAY });
  rs.addBroken({ id: read.id, at: read.at, client: P, domain: OWN, source: SOURCE }, [
    { urlFrom: "https://naples-news.example/best-detailers-2024", urlTo: url("/ceramic-coating-naples-fl/"), domainFrom: "naples-news.example", status: 404, anchor: "Sweep ceramic coating in Naples", dr: 61 },
    { urlFrom: "https://chamber.example/members/sweep", urlTo: url("/ceramic-coating-naples-fl/"), domainFrom: "chamber.example", status: 404, anchor: "Sweep Detailing", dr: 54 },
    { urlFrom: "https://blog-a.example/tint-guide", urlTo: url("/old-window-tint-prices/"), domainFrom: "blog-a.example", status: 410, anchor: "window tint prices", dr: 38 },
    { urlFrom: "https://forum-b.example/thread/9912", urlTo: url("/ppf-naples/"), domainFrom: "forum-b.example", status: 404, anchor: "paint protection film Naples", dr: 22 },
    { urlFrom: "https://directory-c.example/listing/sweep", urlTo: url("/contact-us-old/"), domainFrom: "directory-c.example", status: 404, anchor: "https://sweep-detailing.invalid/contact-us-old/", dr: 15 },
  ]);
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
    env: { AHREFS_API_KEY: "ui-check-not-a-real-key" },
    beforeStart: seedResearch,
  });
  const put = await srv.putVault({ project: [project], sitePage, servicePage, backlinkImport, gamePlanItem: [], trackedKeyword: [], linkAction: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);

  // --- Competitors: Authority over time, on the default tab ----------------------------------------------------------------------
  await go("screen=competitors");
  await until(() => ev(bodyHas(/Authority over time/)), "authority section");
  await until(() => ev(`return document.querySelectorAll('main svg[role="img"]').length>0`), "authority chart");
  assert.match(await ev(`return document.querySelector('main').innerText`), new RegExp(`${OWN.replace(/\./g, "\\.")}`), "the client's site is in the table");
  assert.equal((await ev(buttonText("Read these sites"))).length, 1, "the read button is there");
  assert.match(await ev(`return document.querySelector('main').innerText`), /Already read in|already read in/, "says a site's month is already read");
  const sw = (await ev(buttonText("Switch on")))[0];
  assert.match(sw, /a month/, `the monthly switch shows its cost: ${sw}`);
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`authority ${w}px`);
    assert.ok(o.svgs >= 1, "the chart is drawn");
    await shot(`authority-${w}`);
  }
  await width(1280);
  // the metric switch redraws
  await ev(clickText("Traffic"));
  assert.match(await ev(`return document.querySelector('main').innerText`), /Organic traffic a month/);
  ok("Authority over time: a chart and table, the monthly switch with its cost, 'already read this month' said, nothing past its card at 1280/800/390");

  // --- Keyword gap ------------------------------------------------------------------------------------------------------------------
  await go("screen=competitors&tab=gap");
  await until(() => ev(bodyHas(/keywords? to go after/)), "gap rows");
  const readBtn = (await ev(buttonText("Read keywords")))[0];
  assert.match(readBtn, /units/, `the price is on the button before any click: ${readBtn}`);
  assert.match(await ev(`return document.querySelector('main').innerText`), /last read/, "each competitor's last read shows");
  const row0 = await ev(`return document.querySelector('main').innerText`);
  assert.match(row0, /ceramic coating naples/, "the keyword is listed");
  assert.match(row0, /Latest check/, "the client's position from the latest check is shown");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`keyword gap ${w}px`);
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`gap-${w}`);
  }
  await width(1280);
  await sleep(300);
  // Local only: keywords that name a city or say "near me" stay, the rest go
  const inTable = (kw) => `return [...document.querySelectorAll('main')].some(m=>m.innerText.toLowerCase().includes(${JSON.stringify(kw)}))`;
  assert.equal(await ev(inTable("tint laws florida")), true, "a non-local keyword is listed before the filter");
  const localBox = `[...document.querySelectorAll('main label')].find(l=>l.textContent.includes('Local only')).querySelector('input')`;
  await ev(`${localBox}.click(); await new Promise(r=>setTimeout(r,500)); return 1`);
  assert.equal(await ev(inTable("tint laws florida")), false, "Local only drops a keyword with no city");
  assert.equal(await ev(inTable("ceramic coating naples")), true, "Local only keeps a keyword naming a city");
  assert.equal(await ev(inTable("window tint near me")), true, "Local only keeps a near me keyword");
  await ev(`${localBox}.click(); await new Promise(r=>setTimeout(r,400)); return 1`);
  // Plan adds to the Game Plan and starts no tracking
  const before = (await idb("gamePlanItem")).length;
  const trackedBefore = (await idb("trackedKeyword")).length;
  await ev(clickText("Plan"));
  await until(async () => (await idb("gamePlanItem")).length === before + 1, "a Game Plan item");
  const plan = (await idb("gamePlanItem")).at(-1);
  assert.equal(plan.kind, "keyword");
  assert.equal((await idb("trackedKeyword")).length, trackedBefore, "Plan never tracks");
  ok(`Keyword gap: price before any click (${readBtn}), the table at 1280 and cards at 800/390, Local only, Plan → Game Plan only ("${plan.value}")`);

  // --- Top pages ------------------------------------------------------------------------------------------------------------------------
  await go("screen=competitors&tab=pages");
  await until(() => ev(bodyHas(/pages? bringing competitors traffic/)), "pages rows");
  const pagesBtn = (await ev(buttonText("Read pages")))[0];
  assert.match(pagesBtn, /units/, `the price is on the button: ${pagesBtn}`);
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`top pages ${w}px`);
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`pages-${w}`);
  }
  await width(1280);
  await sleep(300);
  // "In the gap" → the Keyword gap on that page's keywords
  await ev(clickText("1 in the gap"));
  await until(() => ev(bodyHas(/Keywords of /)), "gap focused on a page");
  assert.match(await ev(`return document.querySelector('main').innerText`), /Show the whole gap/);
  await ev(clickText("Show the whole gap"));
  await until(() => ev(bodyHas(/keywords? to go after/)), "the whole gap again");
  ok("Top pages: price on the button, a table at 1280 and cards below, 'in the gap' opens the Keyword gap on that page's keywords");

  // --- Backlinks → Broken links and the Action queue --------------------------------------------------------------------------------
  await go("screen=backlinks&tab=broken");
  await until(() => ev(bodyHas(/links? to \d+ dead pages?/)), "broken rows");
  const brokenBtn = (await ev(buttonText("Find broken links")))[0];
  assert.match(brokenBtn, /units/, `the price is on the button: ${brokenBtn}`);
  const text = await ev(`return document.querySelector('main').innerText`);
  assert.match(text, /ceramic-coating-naples-fl/, "the dead URL is shown");
  assert.match(text, /\/ceramic-coating\//, "the suggested live page is shown");
  assert.match(text, /Home page: no closer page/, "a weak suggestion says so");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`broken links ${w}px`);
    await shot(`broken-${w}`);
  }
  await width(1280);
  await sleep(300);
  await ev(clickText("Add all"));
  await until(async () => (await idb("linkAction")).filter((a) => a.kind === "reclaim").length === 5, "five reclaim items");
  const items = await idb("linkAction");
  const first = items.find((a) => a.subjectUrl.includes("naples-news"));
  assert.equal(first.kind, "reclaim");
  assert.equal(first.status, "todo");
  assert.equal(first.redirectTo, url("/ceramic-coating/"), "redirect target is the closest live page");
  assert.ok(first.targetUrlKey.includes("ceramic-coating-naples-fl"));
  assert.match(first.notes, /Redirect it to/);
  assert.equal(items.filter((a) => a.kind === "disavow-review").length, 0, "nothing is marked for disavow");
  // twice is a no-op
  await ev(`const b=[...document.querySelectorAll('main button')].find(b=>/^Add all/.test(b.textContent.trim())); if(b) b.click(); await new Promise(r=>setTimeout(r,400)); return 1`);
  assert.equal((await idb("linkAction")).length, 5, "queueing twice adds nothing");
  await go("screen=backlinks&tab=queue");
  await until(() => ev(bodyHas(/Reclaim/)), "reclaim items in the queue");
  const q = await ev(`return document.querySelector('main').innerText`);
  assert.doesNotMatch(q, /Force index/, "a reclaim item is not mislabelled Force index");
  assert.match(q, /Dead page: /);
  assert.match(q, /Redirect it to .*ceramic-coating/);
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`action queue ${w}px`, { pageOnly: true });
    await shot(`queue-${w}`);
  }
  ok("Broken links: suggestions, 'Add all' writes reclaim items (once), the Action queue shows them as Reclaim with the dead page and the redirect, no disavow marks");

  // --- nothing was ever bought ---------------------------------------------------------------------------------------------------------
  const paid = requests.filter((r) => /POST .*\/api\/research\/pull/.test(r));
  assert.deepEqual(paid, [], "no paid read was posted: the price shows, and the second click is never made here");
  const plans = requests.filter((r) => /GET .*\/api\/research\/plan/.test(r)).length;
  assert.ok(plans > 0, "the prices were looked up (free) when the controls appeared");
  ok(`no paid read was posted; ${plans} free price look-ups`);
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nresearch ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
