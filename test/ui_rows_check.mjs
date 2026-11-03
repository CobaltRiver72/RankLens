// Table rows that must not overlap, a search that says its device, and a top bar that fits a phone, in a real browser at 1280, 800 and 375 px.
// A real RankLens server on a throwaway state folder (nothing can be bought), the stores seeded through the real modules, a throwaway vault;
// headless Chrome over the DevTools protocol. Checks (2026-11-03, from three things Kalraj saw):
//   SERP Tracker: every row's content stays inside its row (a keyword with a depth note, a long name, a Claude mark and a "not found" chip used to
//     draw over the next row), the keyword is the first line and carries its full text in the hover, no sideways page scroll;
//   SERP Explorer: in a list that mixes a computer and a phone of the same search EVERY row names its device (an unlabelled row read as a duplicate
//     of its twin), the device is a chip that is never cut off, and the drawer opens on the device, place and day;
//   the top bar of a Search Console client fits 375 px (Import was pushed off the screen).
// Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves a screenshot of every screen and width.
// Run: node test/ui_rows_check.mjs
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
  console.log("ui rows check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-rows-ui-"));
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
const P = "p-rows";
const OWN = "fresno-tint.invalid";
const PLACE = "Fresno,California,United States";
const project = { id: P, name: "Fresno Tint", client: `https://${OWN}/`, domain: OWN, createdAt: 1, updatedAt: 1, cities: ["Fresno"], gscProperty: `sc-domain:${OWN}`, homePoint: { cid: "me", lat: 36.74, lng: -119.78, confirmedAt: NOW - 30 * DAY }, business: { gmbName: "Fresno Tint", addressLocality: "Fresno" } };
const KEYWORDS = [
  "window tint fresno",
  "commercial vehicle wrap installation in fresno california",
  "best ceramic coating for trucks and suvs in the central valley",
  "car wrap fresno",
  "car wrap",
  "vinyl wrap fresno",
  "chrome delete fresno",
  "vehicle wraps near me",
  "ppf fresno",
  "what is the best window tint percentage for a car in fresno",
];
const OTHERS = Array.from({ length: 100 }, (_, i) => `rival${i + 1}.invalid`);
const organic = (pos, depth = 20) => {
  const list = OTHERS.slice(0, depth - (pos ? 1 : 0));
  if (pos) list.splice(pos - 1, 0, OWN);
  return list.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d === OWN ? "Fresno Tint" : `${d} home` }));
};
// Every keyword on a computer AND a phone (the mix that read as duplicates), found or not, two depths.
const rows = [];
KEYWORDS.forEach((kw, i) => {
  for (const device of ["desktop", "mobile"]) {
    for (let k = 0; k < 2; k++) {
      const pos = (i + k) % 3 === 2 ? null : 3 + i + (device === "mobile" ? 2 : 0);
      rows.push({ id: `c-${i}-${device}-${k}`, projectId: P, keyword: kw, locationScope: "local", locationName: PLACE, device, checkedAt: NOW - (2 - k) * 3 * DAY - i * 1000, items: organic(pos, i % 4 === 0 ? 50 : 20), itemTypes: ["organic"], depth: i % 4 === 0 ? 50 : 20 });
    }
  }
});
const trackedKeyword = KEYWORDS.map((q, i) => ({
  id: `${P}|${q}`, projectId: P, query: q, addedAt: 1, status: "active", tier: i < 2 ? "money" : "supporting", location: "Fresno, CA", device: "both", createdAt: 1, updatedAt: 1,
  pageUrl: i % 3 === 2 ? undefined : `https://${OWN}/service-${i}/`,
  tags: i % 2 ? ["wrap", "commercial"] : undefined,
  createdBy: i % 3 === 0 ? "claude" : undefined,
  // The row that overflowed: a depth note on top of everything else.
  depthAuto: i % 2 === 1 ? { from: 20, to: 100, at: NOW - 3 * DAY, reason: "found at #41", kind: "up" } : undefined,
  depth: i % 2 === 1 ? 100 : undefined,
}));
const seed = async (stateDir) => {
  const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const store = m.store;
  for (const r of rows) store.addCheck(r, "schedule");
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
  const dims = await ev(`const sc=[...document.querySelectorAll('main, main *')].find(e=>e.scrollHeight>e.clientHeight+20 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)); return {w:innerWidth, h: sc? sc.scrollHeight + sc.getBoundingClientRect().top : innerHeight}`);
  await cdp("Emulation.setDeviceMetricsOverride", { width: dims.w, height: Math.min(Math.max(dims.h, 700), 5000), deviceScaleFactor: 1, mobile: dims.w < 500 });
  await sleep(300);
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, "base64"));
  await width(dims.w);
};
/** A screenshot of what is on screen now (an open list, a tooltip), not the whole page. */
const shotNow = async (name) => {
  if (!SHOTS) return;
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, "base64"));
};
const go = async (query) => {
  await cdp("Page.navigate", { url: `${srv.base}/?client=${P}&${query}` });
  await sleep(600);
};
const bodyHas = (re) => `return ${re}.test(document.querySelector('main')?.innerText ?? '')`;
const mouse = async (type, x, y) => cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
const key = async (k, code = k) => {
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27 }[k] ?? 0 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27 }[k] ?? 0 });
};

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
  return out;`;
// `ignore`: lines of other parts of the page that were already this way (the Map grid and Notes parts collapse to one line with their link; this check is about the Google part).
const sweep = async (label, ignore = null) => {
  const o = await ev(SWEEP);
  const problems = [...new Set(o.problems)].filter((p) => !ignore || !ignore.test(p));
  if (problems.length) {
    await shot(`FAIL-${label.replace(/\W+/g, "-")}`);
    throw new Error(`${label} (${o.w}px): ${problems.join("; ")}`);
  }
  return o;
};
const HIST = `const svg=[...document.querySelectorAll('main svg[role="img"]')].find(s=>/Where the client stood/.test(s.getAttribute('aria-label')||'')); if(!svg) throw new Error('no history chart');`;

let srv;
async function main() {
  srv = await startThrowawayServer({ env: { DATAFORSEO_LOGIN: "ui-check-not-a-login", DATAFORSEO_PASSWORD: "ui-check-not-a-password" }, beforeStart: seed });
  const put = await srv.putVault({ project: [project], sitePage: [], servicePage: [], gamePlanItem: [], trackedKeyword, serpCheck: rows, linkAction: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });

  // Every table row: nothing inside it reaches above or below it, and a row has its keyword on a first line of its own.
  const ROWS = `const rows=[...document.querySelectorAll('main [role=button]')].filter(r=>r.style.height); const bad=[]; for (const r of rows) { const rr=r.getBoundingClientRect(); for (const c of r.children) { const cr=c.getBoundingClientRect(); if (cr.top < rr.top-1 || cr.bottom > rr.bottom+1) bad.push((c.textContent||'').slice(0,50)+' ('+Math.round(cr.height)+' > '+Math.round(rr.height)+')'); } } return {n: rows.length, bad};`;

  // --- SERP Tracker ---------------------------------------------------------------------------------------------------------------
  for (const w of [1280, 800]) {
    await width(w);
    await go("screen=ranktracker");
    await until(() => ev(`return document.querySelectorAll('main [role=button]').length >= 6 || document.querySelector('main').innerText.includes('window tint fresno')`), `the Tracker rows at ${w}px`, 90000);
    await sleep(500);
    if (w >= 1100) {
      const r = await ev(ROWS);
      assert.ok(r.n >= 6, `rows are drawn: ${r.n}`);
      assert.deepEqual(r.bad, [], `no row content leaves its row at ${w}px`);
      const cells = await ev(`return [...document.querySelectorAll('main [role=button]')].filter(r=>r.style.height).map(r=>{ const k=r.children[1]; const lines=[...k.firstElementChild.children]; return {n:lines.length, name: lines[0]?.textContent.trim(), title: k.firstElementChild.getAttribute('title')||''}; })`);
      for (const c of cells) {
        assert.equal(c.n, 2, `a keyword cell is two lines (the keyword, then one quiet line): ${c.name}`);
        assert.ok(c.title.includes(c.name.replace(/^★\s*/, "").replace(/\s*✦$/, "")), `the whole cell carries the full keyword in its hover: ${c.name}`);
      }
      ok(`SERP Tracker at ${w}px: ${r.n} rows, none draws outside its row; each keyword cell is exactly two lines and carries its full text in the hover`);
    }
    await sweep(`SERP Tracker ${w}px`, /^past its card: svg/);
    await shot(`tracker-${w}`);
  }
  await width(375, 812);
  await go("screen=ranktracker");
  await sleep(2500);
  await sweep("SERP Tracker 375px", /^past its card: svg/);
  await shot("tracker-375");
  ok("SERP Tracker at 375 px: phone cards, no sideways page scroll, nothing past its card");

  // --- SERP Explorer: a computer and a phone of the same search ------------------------------------------------------------------
  await width(1280);
  await go("screen=serp");
  await until(() => ev(`return document.querySelectorAll('main [role=button]').length >= 6`), "the Explorer rows", 90000);
  await sleep(500);
  const ex = await ev(`const rows=[...document.querySelectorAll('main [role=button]')].filter(r=>r.style.height); return rows.map(r=>({kw: r.children[0].querySelector('.truncate')?.textContent.trim(), where: [...r.children[0].querySelectorAll('span')].map(s=>s.textContent.trim()).filter(t=>/^(Computer|Phone)$/.test(t))}))`);
  assert.ok(ex.length >= 6, `Explorer rows: ${ex.length}`);
  for (const r of ex) assert.equal(r.where.length, 1, `every row names its device (a computer and a phone of one search are told apart): ${JSON.stringify(r)}`);
  const kws = new Set(ex.map((r) => r.kw));
  assert.ok([...kws].some((k) => ex.filter((r) => r.kw === k).map((r) => r.where[0]).sort().join() === "Computer,Phone"), "a keyword's computer row and phone row both say so");
  const note = await ev(`return [...document.querySelectorAll('main p')].map(p=>p.textContent).find(t=>/All checked in/.test(t))||''`);
  assert.match(note, /All checked in Fresno, California; each line says its device\./, `the shared place is said once above the list: ${note}`);
  assert.equal((await ev(ROWS)).bad.length, 0, "no Explorer row content leaves its row");
  ok(`SERP Explorer: all ${ex.length} rows name their device (a Computer chip or a Phone chip, never cut off); the place is said once above ("${note.trim()}")`);

  // the drawer: the computer and the phone side by side, each with its own answer, place and check time; Check again checks both by default
  await ev(`[...document.querySelectorAll('main [role=button]')].find(r=>r.style.height).click(); return 1`);
  await until(() => ev(`return !!document.querySelector('[role=dialog]')`), "the drawer opens");
  const cards = await ev(`const d=document.querySelector('[role=dialog]'); const grid=d.querySelector('.grid-cols-2'); return [...grid.children].map(c=>c.innerText.replace(/\\s+/g,' ').trim())`);
  assert.equal(cards.length, 2, "two device cards");
  assert.match(cards[0], /^Computer .*Fresno, California · \w{3} \d+ \w{3}/, `the computer card has its own answer, place and time: ${cards[0]}`);
  assert.match(cards[1], /^Phone .*Fresno, California · \w{3} \d+ \w{3}/, `the phone card has its own answer, place and time: ${cards[1]}`);
  const again = await ev(`const d=document.querySelector('[role=dialog]'); return {btns:[...d.querySelectorAll('button')].map(b=>b.textContent.trim()).filter(t=>/^Check again/.test(t)), sel:[...d.querySelectorAll('select')].map(x=>x.value+'|'+x.getAttribute('aria-label'))}`);
  assert.equal(again.btns.length, 1, "one Check again");
  assert.match(again.btns[0], /^Check again on computer \+ phone \(2\) · about \$0\.\d+$/, `Check again is for both devices and says so with the price: ${again.btns[0]}`);
  assert.ok(again.sel.some((x) => x === "both|Which devices to check"), `the device choice is there, on both: ${again.sel.join(", ")}`);
  await shotNow("explorer-drawer-1280");
  // the other card opens the other device's check
  await ev(`const d=document.querySelector('[role=dialog]'); const grid=d.querySelector('.grid-cols-2'); const b=[...grid.querySelectorAll('button')][0]; if(!b) throw new Error('the other device is not a button'); b.click(); return 1`);
  await sleep(500);
  const now = await ev(`const d=document.querySelector('[role=dialog]'); return [...d.querySelectorAll('h3, h2')].map(h=>h.textContent).join(' | ') + ' || ' + [...d.querySelectorAll('[aria-current=true]')].map(x=>x.innerText.slice(0,10)).join(',')`);
  assert.match(now, /What Google showed on a (computer|phone)/, `the sections say their device: ${now}`);
  await key("Escape");
  ok("the drawer shows Computer and Phone side by side (each with its own position, 3-pack, place and time); Check again is 'on computer + phone' with its price and a device choice");

  // Check now: both devices by default
  await go("screen=serp&tab=check");
  await until(() => ev(`return !!document.querySelector('main textarea')`), "the Check now form", 90000);
  await ev(`const t=document.querySelector('main textarea'); const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; set.call(t,'window tint fresno'); t.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await until(() => ev(`return !!document.querySelector('main [role=radiogroup][aria-label="Device to check on"]')`), "the device choice appears");
  const dev = await ev(`return [...document.querySelectorAll('main [role=radiogroup][aria-label="Device to check on"] [role=radio]')].map(r=>r.textContent.trim()+':'+r.getAttribute('aria-checked'))`);
  assert.deepEqual(dev, ["Computer and phone:true", "Computer:false", "Phone:false", "Each keyword's own:false"], `Check now starts on both devices: ${dev.join(", ")}`);
  ok("Check now starts on Computer and phone, with the single-device choices still there");
  for (const w of [1280, 800, 375]) {
    await width(w, w === 375 ? 812 : 900);
    await sleep(600);
    await sweep(`SERP Explorer ${w}px`, /^past its card: svg/);
    await shot(`explorer-${w}`);
  }
  ok("SERP Explorer: no sideways page scroll and nothing past its card at 1280, 800 and 375 px");

  // --- the top bar of a Search Console client at a phone's width ---------------------------------------------------------------------
  await width(375, 812);
  await go("screen=ranktracker");
  await sleep(1500);
  const bar = await ev(`const h=document.querySelector('header'); return {sw:h.scrollWidth, cw:h.clientWidth, imp: !!document.querySelector('header [aria-label="Import"]') && document.querySelector('header [aria-label="Import"]').getBoundingClientRect().right <= innerWidth}`);
  assert.ok(bar.sw <= bar.cw + 1, `the top bar fits 375 px: ${JSON.stringify(bar)}`);
  assert.ok(bar.imp, "Import is on screen");
  ok("the top bar of a Search Console client fits 375 px, Import on screen");
  await width(1280);
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nui rows check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
