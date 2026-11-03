// The Keyword page's Check history and the Map grid's searchable keyword picker, in a real browser at 1280, 800 and 390 px.
// A real RankLens server on a throwaway state folder (a key that cannot work, so "Check again" enables and nothing can be bought), the stores seeded through
// the real modules, a throwaway vault; headless Chrome over the DevTools protocol.
// Checks: GMB is the name in the sidebar and the page title (and the old address still opens it); the history has a chart (computer and phone lines, a "not in the top N"
// strip with a hollow dot for a lost check), a list of every stored check (newest first), the picked check read like "Google results now", a click on a chart point
// picks that check, "Check again" shows its price before any click and asks twice (Cancel puts it back; the second click is never made here); the keyword combobox filters
// as you type and picks with the keyboard; no page-level sideways scroll and nothing past its card at each width; nothing paid is ever posted.
// Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves a screenshot of every screen and width.
// Run: node test/serp_history_ui_check.mjs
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
  console.log("serp history ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-serphist-ui-"));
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
const P = "p-hist";
const OWN = "alpharetta-tint.invalid";
const KW = "window tint alpharetta";
const PLACE = "Alpharetta,Georgia,United States";
const project = {
  id: P,
  name: "Alpharetta Tint",
  client: `https://${OWN}/`,
  domain: OWN,
  createdAt: 1,
  updatedAt: 1,
  cities: ["Alpharetta"],
  homePoint: { cid: "me", lat: 34.07, lng: -84.29, confirmedAt: NOW - 30 * DAY },
  business: { gmbName: "Alpharetta Tint", addressLocality: "Alpharetta" },
};
const OTHERS = Array.from({ length: 24 }, (_, i) => `rival${i + 1}.invalid`);
/** A check's results: the client at `pos` (null: not among the 20 read), the rivals around it. */
const organic = (pos, depth = 20) => {
  const list = OTHERS.slice(0, depth - (pos ? 1 : 0));
  if (pos) list.splice(pos - 1, 0, OWN);
  return list.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d === OWN ? "Window tint in Alpharetta" : `${d} home` }));
};
const withPack = (items, mine) => [...items, ...[1, 2, 3].map((r) => ({ type: "local_pack", rankGroup: r, title: r === mine ? "Alpharetta Tint" : `Rival ${r}`, domain: r === mine ? OWN : `rival${r}.invalid` }))];
// Computer: a ranking that climbs from #14 to #3, lost twice on the way (not in the top 20). Phone: a few checks, one lost.
const desk = [14, 12, null, 9, 8, null, 6, 5, 4, 3];
const phone = [16, 11, null, 7, 5];
let n = 0;
const rows = [];
desk.forEach((pos, i) => rows.push({ id: `d${i}`, projectId: P, keyword: KW, locationScope: "local", locationName: PLACE, device: "desktop", checkedAt: NOW - (desk.length - i) * 12 * DAY, items: i === desk.length - 1 ? withPack(organic(pos), 2) : organic(pos), itemTypes: ["organic"], depth: 20 }));
phone.forEach((pos, i) => rows.push({ id: `m${i}`, projectId: P, keyword: KW, locationScope: "local", locationName: PLACE, device: "mobile", checkedAt: NOW - (phone.length - i) * 20 * DAY + 3_600_000, items: organic(pos), itemTypes: ["organic"], depth: 20 }));
rows.push({ id: "fail", projectId: P, keyword: KW, locationScope: "local", locationName: PLACE, device: "desktop", checkedAt: NOW - 50 * DAY, items: [], itemTypes: [], depth: 20, error: "not posted: no balance" });
const KEYWORDS = [KW, "ceramic coating alpharetta", "ppf alpharetta", "paint correction roswell", "auto detailing milton", "car wrap near me", "tint removal cumming", "windshield tint georgia", "headlight tint", "clear bra atlanta", "window tint cost", "ceramic tint film"];

const seed = async (stateDir) => {
  const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
  const store = m.store;
  // "Google results now" reads the market store: the newest check of each device.
  const last = (d) => rows.filter((r) => r.device === d && !r.error).sort((a, b) => b.checkedAt - a.checkedAt)[0];
  for (const d of ["desktop", "mobile"]) {
    const r = last(d);
    store.addCheck({ ...r, items: r.items }, "schedule");
  }
  // Maps: found, several times.
  [9, 7, 5, 4, 3].forEach((pos, i) => {
    const items = Array.from({ length: 12 }, (_, k) => ({ type: "maps", rankGroup: k + 1, title: k + 1 === pos ? "Alpharetta Tint" : `Rival ${k + 1}`, domain: k + 1 === pos ? OWN : `rival${k + 1}.invalid`, cid: k + 1 === pos ? "me" : `r${k + 1}` }));
    store.addCheck({ id: `map${i}`, projectId: P, keyword: KW, kind: "maps", locationName: PLACE, device: "desktop", depth: 100, checkedAt: NOW - (5 - i) * 15 * DAY, items }, "schedule");
  });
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
  srv = await startThrowawayServer({
    env: { DATAFORSEO_LOGIN: "ui-check-not-a-login", DATAFORSEO_PASSWORD: "ui-check-not-a-password" },
    beforeStart: seed,
  });
  const put = await srv.putVault({
    project: [project],
    sitePage: [],
    servicePage: [],
    gamePlanItem: [],
    trackedKeyword: KEYWORDS.map((q, i) => ({ id: `tk${i}`, projectId: P, query: q, status: "active", tier: i < 3 ? "money" : "supporting", location: "Alpharetta, GA", device: i === 0 ? "both" : "desktop", createdAt: 1, updatedAt: 1 })),
    serpCheck: rows,
    linkAction: [],
    "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);
  const text = () => ev(`return document.querySelector('main').innerText`);

  // --- GMB: the name ----------------------------------------------------------------------------------------------------------------
  await go("screen=local&tab=profile");
  await until(() => ev(`return document.querySelector('main h1')?.textContent.trim() === 'GMB'`), "the page title is GMB");
  const nav = await ev(`return [...document.querySelectorAll('nav a, nav button, aside a, aside button')].map(e=>e.textContent.trim())`);
  assert.ok(nav.includes("GMB"), `the sidebar says GMB: ${nav.join(" | ")}`);
  assert.ok(!nav.includes("Local"), "the sidebar no longer says Local");
  assert.match(await ev(`return document.querySelector('main').innerText`), /Your Google Business Profile and Maps/, "the subtitle stays");
  ok("GMB is the page title and the sidebar name; the old address (screen=local) still opens it; the subtitle stays");

  // --- Keyword page → Google: the history ------------------------------------------------------------------------------------------
  await go(`screen=keyword&kw=${encodeURIComponent(KW)}`);
  await until(() => ev(bodyHas(/Check history/)), "the check history");
  await until(() => ev(HIST + "return 1"), "the history chart");
  await sleep(800);
  let t = await text();
  assert.match(t, /Google results now/, "what was there stays");
  assert.match(t, /Check now in SERP Explorer/, "Check now in SERP Explorer stays");
  assert.match(t, /Position over time/, "the Position over time chart stays");
  assert.match(t, /15 paid checks of this keyword/, "15 answered checks listed: 10 on a computer, 5 on a phone, the failed one not counted");
  assert.match(t, /1 check of this keyword didn't answer/, "the failed check is counted, not listed");
  const chart = await ev(HIST + `return { aria: svg.getAttribute('aria-label'), text: [...svg.querySelectorAll('text')].map(x=>x.textContent), circles: svg.querySelectorAll('circle').length, hollow: [...svg.querySelectorAll('circle')].filter(c=>/fill-card/.test(c.getAttribute('class')||'')).length, lines: svg.querySelectorAll('polyline').length, legend: [...svg.closest('figure').querySelectorAll('button[aria-pressed]')].map(b=>b.textContent.trim()) }`);
  assert.match(chart.aria, /one line for the computer and one for the phone/, "two series");
  assert.match(chart.aria, /did not find it at the bottom/, "lost checks are drawn at the bottom");
  assert.ok(chart.text.includes("Not in the top 20"), `the strip is labelled: ${chart.text.join(" | ")}`);
  assert.equal(chart.hollow, 3, "three checks did not find the client: two on the computer, one on the phone: hollow dots");
  assert.equal(chart.lines, 2, "a computer line and a phone line (Maps is hidden to start)");
  assert.ok(chart.legend.some((l) => /Computer SERP checks/.test(l)) && chart.legend.some((l) => /Phone SERP checks/.test(l)) && chart.legend.some((l) => /Google Maps position/.test(l)), `legend: ${chart.legend.join(" | ")}`);
  ok("Check history: a chart with a computer and a phone line, the three lost checks as hollow dots on a 'Not in the top 20' strip, Maps in the legend");

  // the list: every stored check, newest first, and the newest read below it
  const opts = await ev(`const s=[...document.querySelectorAll('main select')].find(s=>/top 20/.test(s.textContent)); if(!s) throw new Error('no check list'); return [...s.options].map(o=>o.textContent)`);
  assert.equal(opts.length, 15, "every answered check is in the list");
  assert.match(opts[0], /Computer · #3 · top 20 · Alpharetta,Georgia,United States$/, `the newest first: ${opts[0]}`);
  assert.ok(opts.some((o) => /Phone · not found · top 20 · /.test(o)), "a lost check says so in the list");
  assert.match(await text(), /#3[\s\S]*3-pack #2/, "the newest check read like Google results now: position and 3-pack");
  ok(`the list has all ${opts.length} checks (date, device, depth, place, where the client stood), newest first; the newest is read below it`);

  // pick an older check from the list
  await ev(`const s=[...document.querySelectorAll('main select')].find(s=>/top 20/.test(s.textContent)); const lost=[...s.options].find(o=>/Computer · not found · /.test(o.textContent)); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s, lost.value); s.dispatchEvent(new Event('change',{bubbles:true})); return 1`);
  await until(() => ev(bodyHas(/not in the top 20/)), "the older check is read");
  await until(() => ev(bodyHas(/Show the newest check/)), "a way back to the newest");
  ok("picking an older check from the list shows that check's results ('not in the top 20') and a way back to the newest");

  // a click on a chart point picks that check
  await ev(`const b=[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Show the newest check'); b.click(); return 1`);
  await sleep(300);
  const pt = await ev(HIST + `const c=[...svg.querySelectorAll('circle')].filter(c=>/fill-info/.test(c.getAttribute('class')||'') && !/fill-card/.test(c.getAttribute('class')||'')); const r=c[2].getBoundingClientRect(); svg.scrollIntoView({block:'center'}); await new Promise(r=>setTimeout(r,300)); const r2=c[2].getBoundingClientRect(); return {x:r2.x+r2.width/2, y:r2.y+r2.height/2}`);
  await mouse("mouseMoved", pt.x, pt.y);
  await sleep(200);
  assert.match(await ev(`return [...document.querySelectorAll('[role=tooltip]')].map((t) => t.innerText).join(' | ')`), /Computer SERP check/, "the tooltip names the check");
  await shotNow("history-tooltip");
  await mouse("mousePressed", pt.x, pt.y);
  await mouse("mouseReleased", pt.x, pt.y);
  await until(() => ev(`return /Show the newest check/.test(document.querySelector('main').innerText)`), "the clicked check is shown");
  ok("hovering a point names the check; clicking it shows that check's results below");
  await ev(`const b=[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Show the newest check'); b?.click(); return 1`);

  // Maps is an optional third line
  await ev(HIST + `const b=[...svg.closest('figure').querySelectorAll('button[aria-pressed]')].find(b=>/Google Maps/.test(b.textContent)); b.click(); return 1`);
  await sleep(300);
  assert.equal(await ev(HIST + `return svg.querySelectorAll('polyline').length`), 3, "Maps added as a third line");
  assert.equal(await ev(HIST + `return svg.querySelectorAll('rect').length >= 5`), true, "its points are squares");
  await ev(HIST + `const b=[...svg.closest('figure').querySelectorAll('button[aria-pressed]')].find(b=>/Google Maps/.test(b.textContent)); b.click(); return 1`);
  ok("Google Maps is an optional third line (hidden to start, its checks drawn as squares)");

  // Check again: the price first, then a second click; Cancel puts it back; the second click is never made here
  const again = await ev(`return [...document.querySelectorAll('main button')].filter(b=>/^Check again/.test(b.textContent.trim())).map(b=>b.textContent.trim())`);
  assert.equal(again.length, 1, "one Check again for this keyword");
  assert.match(again[0], /^Check again on computer \+ phone \(2\) · about \$0\.\d+$/, `two searches (computer and phone: both devices by default, said on the button), the price on the button before any click: ${again[0]}`);
  await ev(clickText("Check again"));
  await until(() => ev(`return [...document.querySelectorAll('main button')].some(b=>/^Yes, check again/.test(b.textContent.trim()))`), "the second click is asked for");
  const asked = await ev(`return [...document.querySelectorAll('main button')].map(b=>b.textContent.trim()).filter(t=>/^Yes, check again|^Cancel$/.test(t))`);
  assert.match(asked[0], /^Yes, check again on computer \+ phone \(2\) · about \$0\.\d+$/, `the price again on the confirm: ${asked[0]}`);
  await ev(clickText("Cancel"));
  await until(() => ev(`return [...document.querySelectorAll('main button')].some(b=>/^Check again on computer \\+ phone \\(2\\)/.test(b.textContent.trim()))`), "Cancel puts it back");
  ok(`Check again shows its price on the button (${again[0]}), asks a second click (${asked[0]}), and Cancel puts it back; the second click is never made here`);

  // layout at the three widths
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(700);
    await sweep(`keyword page ${w}px`, /^squeezed text: (Not scanned yet|No notes yet)/);
    await shot(`keyword-history-${w}`);
  }
  await width(1280);
  ok("the Keyword page: no sideways scroll, nothing past its card, at 1280, 800 and 390 px");

  // --- Map grid: the searchable keyword picker ------------------------------------------------------------------------------------
  await go("screen=local&tab=grid");
  await until(() => ev(`return !!document.querySelector('main [role=combobox]')`), "the keyword combobox");
  const box = `document.querySelector('main [role=combobox]')`;
  const first = await ev(`return ${box}.value`);
  assert.equal(first, "ceramic coating alpharetta", "it shows the picked keyword (the first money keyword, a to z)");
  // click opens the whole list, grouped, with every keyword
  await ev(`${box}.focus(); ${box}.click(); return 1`);
  await until(() => ev(`return !!document.querySelector('[role=listbox]')`), "the list opens");
  let list = await ev(`return [...document.querySelectorAll('[role=listbox] [role=option]')].map(o=>o.querySelector('span span')?.textContent)`);
  assert.equal(list.length, KEYWORDS.length, "every keyword is in the list");
  await shotNow("combobox-open-1280");
  // typing filters: every word typed, any order
  await ev(`const el=${box}; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'roswell paint'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await sleep(200);
  list = await ev(`return [...document.querySelectorAll('[role=listbox] [role=option]')].map(o=>o.querySelector('span span')?.textContent)`);
  assert.deepEqual(list, ["paint correction roswell"], "typing filters, any word order");
  await ev(`const el=${box}; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'zzzz'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await sleep(200);
  assert.match(await ev(`return document.querySelector('[role=listbox]').innerText`), /No keyword matches/, "no match says so");
  // keyboard: type, arrow, Enter
  await ev(`const el=${box}; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'tint'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await sleep(200);
  list = await ev(`return [...document.querySelectorAll('[role=listbox] [role=option]')].map(o=>o.querySelector('span span')?.textContent)`);
  assert.ok(list.length >= 5 && list.every((k) => /tint/.test(k)), `only keywords with tint: ${list.join(", ")}`);
  await key("ArrowDown");
  await key("ArrowDown");
  const active = await ev(`return document.getElementById(${box}.getAttribute('aria-activedescendant'))?.textContent`);
  assert.ok(active && /tint/.test(active), `the arrow keys move a highlight: ${active}`);
  await key("Enter");
  await until(() => ev(`return !document.querySelector('[role=listbox]')`), "Enter closes the list");
  const picked = await ev(`return ${box}.value`);
  assert.ok(/tint/.test(picked) && picked !== first, `Enter picked the highlighted keyword: ${picked}`);
  assert.match(await ev(`return document.querySelector('main').innerText`), new RegExp(`Keyword page`), "the Keyword page link follows the pick");
  // Escape puts the picked text back
  await ev(`${box}.focus(); ${box}.click(); return 1`);
  await ev(`const el=${box}; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(el,'xx'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await key("Escape");
  await until(() => ev(`return !document.querySelector('[role=listbox]')`), "Escape closes");
  assert.equal(await ev(`return ${box}.value`), picked, "Escape puts the picked keyword back");
  ok("the Map grid's keyword picker: click opens every keyword, typing filters (any word order), 'No keyword matches', the arrow keys and Enter pick, Escape puts the pick back");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`map grid ${w}px`);
    // the open list stays inside the window
    await ev(`const el=${box}; el.focus(); el.click(); return 1`);
    await sleep(250);
    const r = await ev(`const l=document.querySelector('[role=listbox]').getBoundingClientRect(); return {left:l.left, right:l.right, w:innerWidth}`);
    assert.ok(r.left >= 0 && r.right <= r.w + 1, `the open list fits the window at ${w}px: ${JSON.stringify(r)}`);
    await shotNow(`combobox-open-${w}`);
    await key("Escape");
    await shot(`mapgrid-${w}`);
  }
  await width(1280);
  ok("the Map grid: no sideways scroll, nothing past its card, the open list inside the window, at 1280, 800 and 390 px");

  // --- nothing was ever bought ---------------------------------------------------------------------------------------------------------
  const paid = requests.filter((r) => /POST /.test(r) && /\/v1\/jobs|dataforseo|\/api\/serp/i.test(r));
  assert.deepEqual(paid, [], "no paid check was posted: the price shows, and the second click is never made here");
  ok("no paid check was posted");
}

const clickText = (t, scope = "main") => `const el=[...document.querySelectorAll(${JSON.stringify(scope)} + ' button, ' + ${JSON.stringify(scope)} + ' a')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(t)})); if(!el) throw new Error('no button: '+${JSON.stringify(t)}); el.click(); await new Promise(r=>setTimeout(r,500)); return 1`;

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nserp history ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
