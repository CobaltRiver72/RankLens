// Backlinks → Competitors in a real browser, at 1280, 800 and 390 px (2026-10-22, docs/BACKLINKS-PLAN.md §2.B): every tab renders on a seeded
// vault (Overview, Links, Link gap, Spam, Imports), a link two tools found is counted once, the competitor picker is in the address
// (&group=competitors&tab=…&competitor=…) and survives a reload, Show spam (N) is off by default and a spam row says why, Mark as spam / Not spam
// move a site, Plan a link aims at the matching page, the Get links dialog shows its price before it can spend, and nothing sideways-scrolls.
// A real RankLens server on a throwaway state folder (a fake DataForSEO login so a price can be worked out; nothing is ever called), the
// competitors' links seeded through server/marketStore.mjs, a throwaway vault; headless Chrome over the DevTools protocol. Skips (exit 0)
// when Chrome is not installed. SHOTS=<folder> saves screenshots.
// Run: node test/competitor_links_ui_check.mjs        (REBUILD=1 rebuilds dist/ first: a stale dist/ fails this test)
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("competitor links ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-complinks-ui-"));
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
const P = "p-complinks";
const OWN = "sweep-detailing.invalid";
const R1 = "rival-one.invalid";
const R2 = "rival-two.invalid";
const R3 = "rival-three.invalid";
const R4 = "rival-nodata.invalid";
const url = (p) => `https://${OWN}${p}`;
const project = { id: P, name: "Sweep Detailing", client: `https://${OWN}/`, createdAt: 1, updatedAt: 1, competitorDomains: [R1, R2, R3, R4], cities: ["Naples", "Bonita Springs"], business: { addressLocality: "Naples" } };
const sitePage = [
  ["/", "home"],
  ["/ceramic-coating/", "service"],
  ["/window-tinting/", "service"],
  ["/paint-protection-film/", "service"],
].map(([p, kind]) => ({ id: `${P}|${OWN}${p}`, projectId: P, urlKey: `${OWN}${p}`, url: url(p), kind, kindConfirmed: true }));
const servicePage = [
  { id: "s1", projectId: P, name: "Ceramic Coating", url: url("/ceramic-coating/"), urlKey: `${OWN}/ceramic-coating/`, keywords: ["ceramic coating naples"], core: true },
  { id: "s2", projectId: P, name: "Window Tinting", url: url("/window-tinting/"), urlKey: `${OWN}/window-tinting/`, keywords: [], core: true },
  { id: "s3", projectId: P, name: "Paint Protection Film", url: url("/paint-protection-film/"), urlKey: `${OWN}/paint-protection-film/`, keywords: [], synonyms: ["clear bra"] },
];
const backlinkImport = [{ id: "bi1", projectId: P, tool: "ahrefs", reportType: "backlinks", asOf: "2026-10-01", importedAt: NOW - DAY, label: "Ahrefs backlinks · 2026-10-01", rowCount: 0, contentHash: "x", targetScope: "domain" }];

const seed = async (stateDir) => {
  const { store } = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const imp = (id, competitor, report, tool, rows, asOf = "2026-10-20") => {
    store.beginImport({ id, project: P, competitor, tool, report, now: NOW - DAY, source: id.startsWith("d") ? "api" : "import", asOf });
    store.addLinkRows(id, rows);
    store.commitImport(id);
  };
  const L = (src, target, anchor, dr = 40, extra = {}) => ({ sourceUrl: `https://${src}/post`, sourceDomain: src, targetUrl: target, anchor, nofollow: false, domainRating: dr, firstSeen: "2026-03-01", lastSeen: "2026-10-18", ...extra });
  // rival-one: Ahrefs has 8 links (two from news-naples to one page with two anchors), DataForSEO re-found three of them and one more:
  // counted once that is 8 links from 5 sites, plus one spam site (SEO-sales anchor on a throwaway name) that is left out.
  imp("a1", R1, "backlinks", "ahrefs", [
    L("news-naples.example", `https://${R1}/ceramic-coating/`, "ceramic coating naples", 61),
    L("news-naples.example", `https://${R1}/ceramic-coating/`, "Rival One", 61),
    L("news-naples.example", `https://${R1}/window-tinting/`, "window tint", 61),
    L("news-naples.example", `https://${R1}/`, "rival-one.invalid", 61),
    L("chamber.example", `https://${R1}/bonita-springs/ceramic-coating/`, "ceramic coating in Bonita Springs", 52),
    L("blogger.example", `https://${R1}/blog/how-long-does-ceramic-coating-last/`, "how long ceramic coating lasts", 33),
    L("directory.example", `https://${R1}/`, "Rival One", 25),
    L("rankboost-seo.shop", `https://${R1}/`, "buy backlinks high-DR", 8),
  ]);
  imp("d1", R1, "backlinks", "dataforseo", [
    L("news-naples.example", `https://${R1}/window-tinting/`, "window tint", 61),
    L("chamber.example", `https://${R1}/bonita-springs/ceramic-coating/`, "ceramic coating in Bonita Springs", 52),
    L("directory.example", `https://${R1}/`, "Rival One", 25),
    L("extra.example", `https://${R1}/paint-protection-film/`, "clear bra naples", 30),
  ]);
  imp("a2", R2, "backlinks", "ahrefs", [
    L("news-naples.example", `https://${R2}/clear-bra/`, "clear bra", 61),
    L("chamber.example", `https://${R2}/`, "Rival Two", 52),
    L("blogger.example", `https://${R2}/about-us/`, "Rival Two", 33),
    L("directory.example", `https://${R2}/contact/`, "Rival Two", 25),
    L("cheap-backlinks.store", `https://${R2}/`, "guest posts, high-DR backlinks", 4),
  ]);
  imp("m3", R3, "refdomains", "semrush", [{ sourceDomain: "directory.example", linkCount: 2, domainRating: 25 }, { sourceDomain: "blogger.example", linkCount: 1, domainRating: 33 }, { sourceDomain: "refonly.example", linkCount: 1, domainRating: 12 }], "2026-10-12");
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
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}${cdp ? ` — page says: ${JSON.stringify(await ev("return (document.querySelector('main')?.innerText||document.body.innerText).slice(0,700)").catch((e) => String(e)))}` : ""}`);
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


const api = async (qs) => (await srv.app("GET", `/api/market/backlinks/links?client=${P}&${qs}`)).body;
const main_text = () => ev(`return document.querySelector('main').innerText`);
const search = () => ev(`return location.search`);
const sleepUntilText = (re, what) => until(() => ev(bodyHas(re)), what);

let srv;
async function main() {
  srv = await startThrowawayServer({ env: { DATAFORSEO_LOGIN: "fake-login", DATAFORSEO_PASSWORD: "fake-password" }, beforeStart: seed });
  const put = await srv.putVault({ project: [project], sitePage, servicePage, backlinkImport, gamePlanItem: [], trackedKeyword: [], linkAction: [], linkPlanItem: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  // The server's own answers, the numbers the page must show.
  const one = await api(`competitor=${R1}&merge=1&view=links&limit=1000`);
  assert.equal(one.total, 8, "rival-one: 12 rows from two tools, counted once = 8 links, the spam one left out");
  assert.equal(one.hiddenSpam, 1);
  const oneSites = await api(`competitor=${R1}&view=sites&limit=1000`);
  assert.equal(oneSites.total, 5, "rival-one: 5 linking sites (news-naples, chamber, blogger, directory, extra)");
  const all = await api(`competitor=all&merge=1&view=links&limit=1000`);
  const allWith = await api(`competitor=all&merge=1&view=links&includeSpam=1&limit=1000`);
  assert.equal(allWith.total - all.total, 2, "two spam links across all competitors");

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);

  // ---- Overview ----
  await go("screen=backlinks&group=competitors&tab=overview");
  await sleepUntilText(/You against each competitor/, "the Competitors overview");
  await until(() => ev(`return document.querySelectorAll('main [role="button"][tabindex="0"]').length >= 3`), "competitor rows");
  const rows = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"]')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
  const r1 = rows.find((r) => r.startsWith(R1));
  assert.ok(r1, `rows: ${JSON.stringify(rows)}`);
  assert.match(r1, /\b5\b.*\b8\b/, `rival-one counted once: 5 linking sites and 8 links: ${r1}`);
  const chips = await ev(`const row=[...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.startsWith(${JSON.stringify(R1)})); return [...row.querySelectorAll('[data-tool]')].map(c=>c.dataset.tool+':'+c.dataset.present+':'+c.title)`);
  assert.deepEqual(chips.map((c) => c.split(":").slice(0, 2).join(":")), ["gsc:false", "ahrefs:true", "semrush:false", "mangools:false", "dataforseo:true"], "G·A·S·M·D: Ahrefs and DataForSEO hold rival-one's links");
  assert.match(chips[1], /Found by Ahrefs on 20 Oct 2026/, "the hover says when");
  assert.ok(rows.some((r) => r.startsWith(R4)), "a listed competitor with no links yet still has a row");
  assert.match(rows.find((r) => r.startsWith(R4)), /no links yet/);
  const you = rows.find((r) => r.startsWith("You"));
  assert.ok(!you || !/Found by/.test(you), "your own row has no tools column");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`overview ${w}px`);
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`competitors-overview-${w}`);
  }
  await width(1280);
  await sleep(300);

  // Get links: the price is on the page before anything can be spent.
  await ev(clickText("Get links"));
  await until(() => ev(`return !!document.querySelector('[role="dialog"]')`), "the Get links dialog");
  await until(() => ev(`return /Price:\\s*\\S+/.test(document.querySelector('[role="dialog"]').innerText) && !/working it out/.test(document.querySelector('[role="dialog"]').innerText)`), "a price");
  const dlg = await ev(`return document.querySelector('[role="dialog"]').innerText`);
  assert.match(dlg, /Price:\s*(about )?\$|Price:.*\$/, `the dialog names a price (dollars): ${dlg.slice(0, 300)}`);
  assert.match(dlg, /about \$0\.06 per 1,000 rows · DataForSEO/, "the source is listed with its price first");
  const spendBtn = await ev(`return [...document.querySelectorAll('[role="dialog"] button')].filter(b=>/^Get links/.test(b.textContent.trim())).map(b=>b.textContent.trim())`);
  assert.ok(spendBtn.some((t) => /\$/.test(t)), `the button that spends carries the price: ${JSON.stringify(spendBtn)}`);
  assert.ok(!requests.some((r) => /\/backlinks\/pull\?.*confirm=1/.test(r)), "nothing was pulled (no confirm=1 call)");
  await shot("competitors-get-links-1280");
  for (const w of [800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(400);
    const fits = await ev(`const d=document.querySelector('[role="dialog"]'); const r=d.getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth && d.scrollWidth<=d.clientWidth+1`);
    if (!fits) console.log(await ev(`const d=document.querySelector('[role="dialog"]'); const r=d.getBoundingClientRect(); const bad=[...d.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>r.right+1).slice(0,6).map(e=>e.tagName+'.'+(e.className||'').toString().slice(0,60)+' '+Math.round(e.getBoundingClientRect().right)); return JSON.stringify({l:r.left,r:r.right,iw:innerWidth,sw:d.scrollWidth,cw:d.clientWidth,bad})`));
    assert.equal(fits, true, `the dialog fits at ${w}px`);
  }
  await width(1280);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await new Promise(r=>setTimeout(r,500)); return 1`);
  // Keep fresh.
  await ev(clickText("Keep fresh"));
  await until(() => ev(`return !!document.querySelector('[role="dialog"]') && /Automatic pulls/.test(document.querySelector('[role="dialog"]').innerText)`), "the Keep fresh dialog");
  ok("Overview: each competitor once across tools with G·A·S·M·D chips and dates, an empty competitor listed, Get links shows its price first, Keep fresh opens");
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await new Promise(r=>setTimeout(r,500)); return 1`);

  // ---- a row opens Links, set to that competitor, in the address ----
  await ev(`[...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.startsWith(${JSON.stringify(R1)})).click(); await new Promise(r=>setTimeout(r,700)); return 1`);
  await sleepUntilText(/Show spam/, "the Links tab");
  const q1 = await search();
  assert.match(q1, /group=competitors/);
  assert.match(q1, /tab=links/);
  assert.ok(q1.includes(`competitor=${R1}`), `the competitor is in the address: ${q1}`);
  assert.equal(await ev(`return document.querySelector('main select').value`), R1, "the picker shows the competitor");

  // ---- Links: one competitor, Show spam (N) off by default ----
  await until(() => ev(`return /8 links/.test(document.querySelector('main').innerText)`), "8 links");
  assert.match(await main_text(), /Show spam \(1\)/, "Show spam (N) names how many are left out");
  assert.doesNotMatch(await main_text(), /rankboost-seo\.shop/, "spam is left out by default");
  await ev(`[...document.querySelectorAll('main label')].find(l=>/Show spam/.test(l.innerText)).querySelector('input').click(); await new Promise(r=>setTimeout(r,800)); return 1`);
  await until(() => ev(bodyHas(/rankboost-seo\.shop/)), "the spam link");
  const spamRow = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.includes('rankboost-seo.shop')).innerText.replace(/\\s+/g,' ')`);
  assert.match(spamRow, /spam/, "a spam row carries the spam chip");
  assert.match(spamRow, /SEO-sales anchor|template anchor|throwaway|flagged/, `and says why: ${spamRow}`);
  await ev(`[...document.querySelectorAll('main label')].find(l=>/Show spam/.test(l.innerText)).querySelector('input').click(); await new Promise(r=>setTimeout(r,600)); return 1`);
  // Columns: found-by chips, their page, your page.
  const linkRows = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"]')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
  const tint = linkRows.find((r) => r.startsWith("news-naples.example") && /window tint/.test(r));
  assert.ok(tint, `the window-tint link: ${JSON.stringify(linkRows)}`);
  assert.match(tint, /rival-one\.invalid\/window-tinting\//, "their page");
  assert.match(tint, /\/window-tinting\//, "your page: the tint page");
  const tintChips = await ev(`const row=[...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.startsWith('news-naples.example') && /window tint/.test(r.innerText)); return [...row.querySelectorAll('[data-tool][data-present="true"]')].map(c=>c.dataset.tool)`);
  assert.deepEqual(tintChips, ["ahrefs", "dataforseo"], "a link two tools found shows both, once");
  assert.equal(linkRows.filter((r) => r.startsWith("news-naples.example") && /window tint/.test(r)).length, 1, "and is one row");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    // The Links table has many columns: on a wide screen it scrolls inside its own box (first column sticky, docs/DESIGN-SYSTEM.md §2.5); the page does not.
    const o = await sweep(`links ${w}px`, { pageOnly: w >= 1100 });
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    await shot(`competitors-links-${w}`);
  }
  await width(1280);
  await sleep(300);
  ok("Links: one competitor in the address, 8 links each once with both tools, spam left out until Show spam (1), then a Spam chip with the reason");

  // ---- the picker: All competitors, in the address and across a reload ----
  await ev(`const s=document.querySelector('main select'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,'all'); s.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,800)); return 1`);
  await until(async () => !(await search()).includes("competitor="), "the address drops the competitor");
  await until(() => ev(`return new RegExp('${all.total} links').test(document.querySelector('main').innerText)`), `${all.total} links across all competitors`);
  assert.match(await main_text(), /Competitor/, "a Competitor column when All");
  await ev(`const s=document.querySelector('main select'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,${JSON.stringify(R2)}); s.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,800)); return 1`);
  await until(async () => (await search()).includes(`competitor=${R2}`), "the address names rival-two");
  await cdp("Page.reload");
  await sleep(1500);
  await sleepUntilText(/Show spam/, "Links after a reload");
  assert.equal(await ev(`return document.querySelector('main select').value`), R2, "the picker survives a reload");
  assert.match(await search(), new RegExp(`competitor=${R2.replace(/\./g, "\\.")}`));
  ok("the picker (All competitors / one) is in the address and survives a reload");

  // ---- Show: Sites ----
  await ev(clickText("Sites"));
  await until(() => ev(bodyHas(/linking sites?\b/)), "the sites list");
  assert.match(await main_text(), /news-naples\.example/);
  await ev(clickText("Links", "main [role=radiogroup]"));

  // ---- Link gap ----
  await go(`screen=backlinks&group=competitors&tab=gap`);
  await sleepUntilText(/Sites that link to your competitors and not to you/, "the link gap");
  await until(() => ev(`return !!document.querySelector('main [role="button"][tabindex="0"]')`), "gap rows");
  const gapRows = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"]')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
  assert.ok(gapRows.some((r) => r.startsWith("news-naples.example")), `the gap lists the sites: ${JSON.stringify(gapRows)}`);
  assert.ok(!gapRows.some((r) => r.startsWith("rankboost-seo.shop")), "spam is not in the gap");
  await sweep("link gap 1280px", { pageOnly: true });
  await ev(`[...document.querySelectorAll('main [role="button"][tabindex="0"]')].find(r=>r.innerText.startsWith('news-naples.example')).click(); await new Promise(r=>setTimeout(r,600)); return 1`);
  await until(() => ev(`return !!document.querySelector('[role="dialog"]')`), "the gap sheet");
  assert.match(await ev(`return document.querySelector('[role="dialog"]').innerText`), new RegExp(`${R1.replace(/\./g, "\\.")} · \\d+`), "the sheet has a button per competitor");
  await ev(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(R2)})).click(); await new Promise(r=>setTimeout(r,800)); return 1`);
  await until(async () => (await search()).includes(`tab=links`) && (await search()).includes(`competitor=${R2}`), "the sheet opens that competitor's Links");
  ok("Link gap: sites not linking to you, spam left out, a sheet whose competitor button opens that competitor's Links");

  // ---- Spam: reasons, per competitor, Not spam ----
  await go(`screen=backlinks&group=competitors&tab=spam`);
  await sleepUntilText(/Spam sites per competitor/, "the Spam tab");
  await until(() => ev(bodyHas(/rankboost-seo\.shop/)), "the spam sites");
  const sp = await main_text();
  assert.match(sp, /cheap-backlinks\.store/);
  assert.match(sp, /SEO-sales anchor|template anchor|throwaway/, "each spam site says why");
  assert.match(sp, new RegExp(`${R1.replace(/\./g, "\\.")} · 1`), "a count per competitor");
  for (const w of [800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`spam ${w}px`, { pageOnly: w >= 1100 });
    await shot(`competitors-spam-${w}`);
  }
  await width(1280);
  await sleep(300);
  await ev(`const row=[...document.querySelectorAll('main [role="button"], main tr, main [role="row"], main li, main div')].filter(r=>r.innerText && r.innerText.includes('cheap-backlinks.store') && r.querySelector('button')).sort((a,b)=>a.innerText.length-b.innerText.length)[0]; [...row.querySelectorAll('button')].find(b=>/Not spam/.test(b.textContent)).click(); await new Promise(r=>setTimeout(r,1500)); return 1`);
  await until(() => ev(`return !/cheap-backlinks\\.store/.test(document.querySelector('main').innerText)`), "the site leaves the spam list");
  const flags = await idb("domainFlag");
  assert.ok(flags.some((f) => f.id === "cheap-backlinks.store" && f.flag === "clean"), `Not spam is the global "clean" mark: ${JSON.stringify(flags)}`);
  const now = await api(`competitor=${R2}&merge=1&view=links&limit=1000`);
  assert.equal(now.total, 5, "after Not spam the server counts the link again");
  ok("Spam: spam sites with the reason, a count per competitor, Not spam puts the site back (the server counts it again)");

  // ---- Imports ----
  await go(`screen=backlinks&group=competitors&tab=imports`);
  await sleepUntilText(/Every pull and upload of competitor links/, "the Imports tab");
  await until(() => ev(bodyHas(/Semrush/)), "the import rows");
  const imp = await main_text();
  assert.match(imp, /Ahrefs/);
  assert.match(imp, /DataForSEO/);
  assert.match(imp, /Pulled from the API/, "an API pull says so");
  assert.match(imp, /Linking sites/, "a referring-domains import says what it is");
  assert.match(imp, /Counted/);

  // ---- Imports → coverage grid: which of the four tools holds each competitor's links, and the two ways to fill a gap ----
  const grid = () => ev(`return [...document.querySelectorAll('[data-testid="coverage-grid"] [data-competitor]')].map(r=>({c:r.dataset.competitor, have:(r.innerText.match(/(\\d) of 4/)||[])[1], tools:Object.fromEntries([...r.querySelectorAll('div[data-tool]')].map(t=>[t.dataset.tool,t.dataset.present])), text:r.innerText}))`);
  const rowsNow = await grid();
  assert.deepEqual(rowsNow.map((r) => r.c), [R4, R3, R2, R1], `competitors with the most gaps come first: ${JSON.stringify(rowsNow.map((r) => r.c))}`);
  const by = Object.fromEntries(rowsNow.map((r) => [r.c, r]));
  assert.deepEqual(by[R1].tools, { ahrefs: "true", semrush: "false", mangools: "false", dataforseo: "true" }, "rival-one: Ahrefs and DataForSEO");
  assert.equal(by[R1].have, "2");
  assert.deepEqual(by[R2].tools, { ahrefs: "true", semrush: "false", mangools: "false", dataforseo: "false" }, "rival-two: Ahrefs only");
  assert.deepEqual(by[R3].tools, { ahrefs: "false", semrush: "true", mangools: "false", dataforseo: "false" }, "rival-three: a Semrush linking-sites report");
  assert.match(by[R3].text, /3 linking sites/, "a linking-sites report says so");
  assert.match(by[R3].text, /12 Oct 2026/, "the cell carries the data's date");
  assert.equal(by[R4].have, "0");
  assert.ok(Object.values(by[R4].tools).every((v) => v === "false"), "a competitor with no import is empty in all four");
  assert.match(by[R1].text, /\b8\b[\s\S]*\b4\b/, "the rows of each current import are in the cells");
  assert.match(by[R2].text, /Refresh/, "a filled cell offers Refresh");
  assert.match(by[R4].text, /Pull/, "an empty cell offers Pull");
  // Only DataForSEO has a key on this server: Pull is off for the others and says where to add the key; DataForSEO has no export file.
  const btn = (label) => `[...document.querySelectorAll('main button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)})`;
  assert.equal(await ev(`return ${btn(`Pull ${R4} from Ahrefs`)}.disabled`), true, "Pull is off for a tool with no key");
  assert.match(await ev(`return ${btn(`Pull ${R4} from Ahrefs`)}.title`), /No API key — Imports → Keys and tokens → API connections/);
  assert.equal(await ev(`return !!${btn(`Upload DataForSEO CSV for ${R4}`)}`), false, "DataForSEO has no CSV upload");
  assert.equal(await ev(`return ${btn(`Pull ${R4} from DataForSEO`)}.disabled`), false, "Pull is on where the key is set");
  await ev(clickText("Missing a tool"));
  assert.equal((await grid()).length, 4, "every competitor is missing a tool here, so the filter keeps all four");
  await sweep("imports 1280px");
  await shot("competitors-imports-coverage-1280");
  // Pull: opens Get links on that competitor and tool, with the price first; nothing is pulled.
  await ev(`${btn(`Pull ${R2} from DataForSEO`)}.click(); await new Promise(r=>setTimeout(r,500)); return 1`);
  await until(() => ev(`return !!document.querySelector('[role="dialog"]')`), "the Get links dialog from the grid");
  await until(() => ev(`return /Price:\\s*\\S+/.test(document.querySelector('[role="dialog"]').innerText) && !/working it out/.test(document.querySelector('[role="dialog"]').innerText)`), "a price in the pre-set dialog");
  const preset = await ev(`const d=document.querySelector('[role="dialog"]'); return {title:d.querySelector('h2')?.textContent, selects:[...d.querySelectorAll('select')].map(s=>s.value), text:d.innerText}`);
  assert.match(preset.title, /Get links/);
  assert.ok(preset.selects.includes(R2) && preset.selects.includes("dataforseo"), `the dialog is set to ${R2} and DataForSEO: ${JSON.stringify(preset.selects)}`);
  assert.match(preset.text, /Price:.*\$/, "the price is shown first");
  assert.ok(!requests.some((r) => /\/backlinks\/pull\?.*confirm=1/.test(r)), "nothing was pulled from the grid");
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await new Promise(r=>setTimeout(r,500)); return 1`);
  // Upload CSV: opens the Import backlinks dialog for that competitor and tool, with the one-line hint.
  await ev(`${btn(`Upload Semrush CSV for ${R4}`)}.click(); await new Promise(r=>setTimeout(r,500)); return 1`);
  await until(() => ev(`return !!document.querySelector('[role="dialog"]')`), "the Import backlinks dialog from the grid");
  const up = await ev(`return document.querySelector('[role="dialog"]').innerText`);
  assert.match(up, /Drop the Semrush export here/);
  assert.match(up, /In Semrush: Backlink Analytics/, "the hint says where to export it");
  const csv = path.join(tmp, "rival.csv");
  fs.writeFileSync(csv, "Source url,Target url,Anchor,Page ascore\nhttps://a.example/post,https://rival-nodata.invalid/,Rival,40\n");
  const doc = await cdp("DOM.getDocument", { depth: 1 });
  const input = await cdp("DOM.querySelector", { nodeId: doc.root.nodeId, selector: '[role="dialog"] input[type="file"]' });
  await cdp("DOM.setFileInputFiles", { files: [csv], nodeId: input.nodeId });
  await until(() => ev(`return /Whose links are these/.test(document.querySelector('[role="dialog"]').innerText)`), "the review step");
  const owner = await ev(`const d=document.querySelector('[role="dialog"]'); return [...d.querySelectorAll('select')].map(s=>s.value).concat([...d.querySelectorAll('input')].map(i=>i.value))`);
  assert.ok(owner.includes(R4), `the upload is set to ${R4}: ${JSON.stringify(owner)}`);
  assert.ok(!requests.some((r) => /POST .*\/backlinks\/(import|commit)/.test(r)), "nothing was saved by opening it");
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); await new Promise(r=>setTimeout(r,500)); return 1`);
  ok("Imports coverage grid: present/missing per tool with rows and date, gaps first, Missing a tool filter, Pull opens Get links pre-set (price first, nothing spent), Upload CSV opens the import pre-set with its hint");
  for (const w of [800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`imports ${w}px`);
    const cards = await grid();
    assert.equal(cards.length, 4, `${w}px: one card per competitor`);
    assert.ok(cards.every((c) => Object.keys(c.tools).length === 4), `${w}px: four tool icons in each card`);
    await shot(`competitors-imports-${w}`);
  }
  await width(1280);
  ok("Imports: every competitor pull and upload, read-only, with tool, kind, date and source");
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\ncompetitor links ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
