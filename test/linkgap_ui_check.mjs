// Backlinks → Competitors → Link gap (moved out of Compare, 2026-10-22) in a real browser, at 1280, 800 and 390 px (2026-10-21): each gap row names the competitor page(s) the site
// links to and the page of the client's that matches, "Plan a link" aims at that page (not the home page), and nothing sideways-scrolls.
// A real RankLens server on a throwaway state folder (no keys, nothing can spend), the competitors' links seeded through server/marketStore.mjs, a
// throwaway vault; headless Chrome over the DevTools protocol. Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves screenshots.
// Run: node test/linkgap_ui_check.mjs        (REBUILD=1 rebuilds dist/ first: a stale dist/ fails this test)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("link gap ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-linkgap-ui-"));
const cdpPort = 23000 + Math.floor(Math.random() * 3000);
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

if (!fs.existsSync(path.join(REPO, "dist", "index.html")) || process.env.REBUILD) {
  console.log("  building the app (vite build) …");
  const b = spawnSync(path.join(REPO, "node_modules/.bin/vite"), ["build"], { cwd: REPO, encoding: "utf8" });
  if (b.status !== 0) throw new Error("vite build failed:\n" + (b.stdout + b.stderr).slice(-2000));
}

// --- throwaway data --------------------------------------------------------------------------------------------------------------------
const NOW = Date.now();
const DAY = 86_400_000;
const P = "p-linkgap";
const OWN = "sweep-detailing.invalid";
const R1 = "rival-one.invalid";
const R2 = "rival-two.invalid";
const R3 = "rival-three.invalid";
const R4 = "rival-four.invalid";
const url = (p) => `https://${OWN}${p}`;
const project = { id: P, name: "Sweep Detailing", client: `https://${OWN}/`, createdAt: 1, updatedAt: 1, ...UNLOCKED, competitorDomains: [R1, R2, R3, R4], cities: ["Naples", "Bonita Springs"], business: { addressLocality: "Naples" } };
const sitePage = [
  ["/", "home"],
  ["/ceramic-coating/", "service"],
  ["/window-tinting/", "service"],
  ["/paint-protection-film/", "service"],
  ["/area-we-serve/", "locindex"],
  ["/area-we-serve/bonita-springs-fl/", "location"],
  ["/area-we-serve/bonita-springs-fl/ceramic-coatings/", "location"],
].map(([p, kind]) => ({ id: `${P}|${OWN}${p}`, projectId: P, urlKey: `${OWN}${p}`, url: url(p), kind, kindConfirmed: true }));
const servicePage = [
  { id: "s1", projectId: P, name: "Ceramic Coating", url: url("/ceramic-coating/"), urlKey: `${OWN}/ceramic-coating/`, keywords: ["ceramic coating naples"], core: true },
  { id: "s2", projectId: P, name: "Window Tinting", url: url("/window-tinting/"), urlKey: `${OWN}/window-tinting/`, keywords: [], core: true },
  { id: "s3", projectId: P, name: "Paint Protection Film", url: url("/paint-protection-film/"), urlKey: `${OWN}/paint-protection-film/`, keywords: [], synonyms: ["clear bra"] },
];
const backlinkImport = [{ id: "bi1", projectId: P, tool: "ahrefs", reportType: "backlinks", asOf: "2026-10-01", importedAt: NOW - DAY, label: "Ahrefs backlinks · 2026-10-01", rowCount: 0, contentHash: "x", targetScope: "domain" }];

const seed = async (stateDir) => {
  const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const imp = (id, competitor, report, tool, rows) => {
    store.beginImport({ id, project: P, competitor, tool, report, now: NOW - DAY, source: "import" });
    store.addLinkRows(id, rows);
    store.commitImport(id);
  };
  const L = (src, target, anchor, dr = 40) => ({ sourceUrl: `https://${src}/post`, sourceDomain: src, targetUrl: target, anchor, nofollow: false, domainRating: dr, firstSeen: "2026-03-01" });
  imp("c1", R1, "backlinks", "ahrefs", [
    L("news-naples.example", `https://${R1}/ceramic-coating/`, "ceramic coating naples", 61),
    L("news-naples.example", `https://${R1}/ceramic-coating/`, "Rival One", 61),
    L("news-naples.example", `https://${R1}/window-tinting/`, "window tint", 61),
    L("news-naples.example", `https://${R1}/`, "rival-one.invalid", 61),
    L("chamber.example", `https://${R1}/bonita-springs/ceramic-coating/`, "ceramic coating in Bonita Springs", 52),
    L("blogger.example", `https://${R1}/blog/how-long-does-ceramic-coating-last/`, "how long ceramic coating lasts", 33),
    L("directory.example", `https://${R1}/`, "Rival One", 25),
  ]);
  imp("c2", R2, "backlinks", "ahrefs", [
    L("news-naples.example", `https://${R2}/clear-bra/`, "clear bra", 61),
    L("chamber.example", `https://${R2}/`, "Rival Two", 52),
    L("blogger.example", `https://${R2}/about-us/`, "Rival Two", 33),
    L("directory.example", `https://${R2}/contact/`, "Rival Two", 25),
  ]);
  imp("c3", R3, "refdomains", "semrush", [{ sourceDomain: "directory.example", linkCount: 2, domainRating: 25 }, { sourceDomain: "blogger.example", linkCount: 1, domainRating: 33 }, { sourceDomain: "refonly.example", linkCount: 1, domainRating: 12 }]);
  imp("c4", R4, "refdomains", "semrush", [{ sourceDomain: "refonly.example", linkCount: 2, domainRating: 12 }]);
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
  srv = await startThrowawayServer({ env: {}, beforeStart: seed });
  const put = await srv.putVault({ project: [project], sitePage, servicePage, backlinkImport, gamePlanItem: [], trackedKeyword: [], linkAction: [], linkPlanItem: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);

  await go("screen=backlinks&group=competitors&tab=gap");
  await until(() => ev(bodyHas(/Sites that link to your competitors and not to you/)), "the link gap");
  await until(() => ev(`return !!document.querySelector('main [role="button"][tabindex="0"]') && /Your page/.test(document.querySelector('main').innerText)`), "gap rows");
  const text = await ev(`return document.querySelector('main').innerText`);
  assert.match(text, /Their page/);
  assert.match(text, /Your page/);
  // news-naples links to rival-one (4 links, 3 pages) and rival-two: the best page first, the rest as "+N more pages".
  assert.match(text, new RegExp(`${R1.replace(/\./g, "\\.")}/ceramic-coating/`), "the competitor page is named with its host and path");
  assert.match(text, /\+\d+ more page/, "several pages: +N more pages");
  assert.match(text, /\/ceramic-coating\//, "your page");
  assert.match(text, /home \(no matching page\)/, "a site whose pages match nothing says so");
  assert.match(text, /Page not known/, "a referring-domains report has no target page: said, not guessed");
  const rows = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"]')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
  const newsRow = rows.find((r) => r.startsWith("news-naples.example"));
  assert.ok(newsRow, `rows: ${JSON.stringify(rows)}`);
  assert.match(newsRow, /rival-one\.invalid\/ceramic-coating\/ \+\d+ more page/);
  assert.match(newsRow, /\/ceramic-coating\/ Ceramic Coating/, "its matching page of the client's: the ceramic coating page");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    // Many columns: on a wide screen the table scrolls inside its own box (first column sticky); the page does not.
    const o = await sweep(`link gap ${w}px`, { pageOnly: w >= 1100 });
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`linkgap-${w}`);
  }
  await width(1280);
  await sleep(300);

  // The row opens a sheet: every page, each with the client's matching page.
  await ev(`[...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.startsWith('news-naples.example')).click(); await new Promise(r=>setTimeout(r,500)); return 1`);
  await until(() => ev(`return !!document.querySelector('[role="dialog"]')`), "the sheet");
  const sheet = await ev(`return document.querySelector('[role="dialog"]').innerText`);
  assert.match(sheet, /rival-one\.invalid\/window-tinting\//);
  assert.match(sheet, new RegExp(`${R1.replace(/\./g, "\\.")} · \\d+`), "a button per competitor: it opens that competitor's Links");
  assert.match(sheet, /Your page: \/window-tinting\//, "window tint → the tint page");
  assert.match(sheet, /rival-two\.invalid\/clear-bra\//);
  assert.match(sheet, /Your page: \/paint-protection-film\//, "clear bra → the PPF page (the service's synonym)");
  assert.match(sheet, /Your page: home \(no matching page\)/, "the competitor's home page: home, marked");
  await shot("linkgap-sheet-1280");
  for (const w of [800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await ev(`const d=document.querySelector('[role="dialog"]'); return d.scrollWidth <= d.clientWidth+1 && document.documentElement.scrollWidth <= innerWidth+1`);
    assert.equal(o, true, `the sheet does not scroll sideways at ${w}px`);
  }
  await width(1280);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await new Promise(r=>setTimeout(r,500)); return 1`);

  // Plan a link: aimed at the matching page, with the competitor's anchor kept as a note.
  const hover = await ev(`return [...document.querySelectorAll('main button')].find(b=>/Plan a link from news-naples/.test(b.getAttribute('aria-label')||'')).title`);
  assert.match(hover, /\/ceramic-coating\/ /, `the button says where it points: ${hover}`);
  await ev(`[...document.querySelectorAll('main button')].find(b=>/Plan a link from news-naples/.test(b.getAttribute('aria-label')||'')).click(); await new Promise(r=>setTimeout(r,600)); return 1`);
  await until(async () => (await idb("linkPlanItem")).length === 1, "a Link Plan item");
  const item = (await idb("linkPlanItem"))[0];
  assert.equal(item.targetPage, url("/ceramic-coating/"), "aimed at the matching page, not the home page");
  assert.equal(item.anchorType, "branded", "the default anchor rule is unchanged");
  assert.equal(item.vendorDomain, "news-naples.example");
  assert.match(item.notes, /rival-one\.invalid\/ceramic-coating\//);
  assert.match(item.notes, /ceramic coating naples/, "the competitor's anchor is kept as a suggestion");
  // A site whose pages match nothing is planned to the home page.
  await ev(`[...document.querySelectorAll('main button')].find(b=>/Plan a link from directory/.test(b.getAttribute('aria-label')||'')).click(); await new Promise(r=>setTimeout(r,600)); return 1`);
  await until(async () => (await idb("linkPlanItem")).length === 2, "a second Link Plan item");
  const dir = (await idb("linkPlanItem")).find((i) => i.vendorDomain === "directory.example");
  assert.equal(dir.targetPage, `https://${OWN}/`, "no matching page: the home page");
  ok(`Link gap: pages named per competitor, the client's matching page, a sheet with every page, Plan a link aims at "${item.targetPage.replace(/^https?:\/\/[^/]+/, "")}" (home only when nothing matches), nothing sideways-scrolls at 1280/800/390`);
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nlink gap ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
