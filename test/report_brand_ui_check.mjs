// The report brand picker in a real browser, at 1280 and 390 px (docs/REPORT-BRAND.md): Reports → a client's report → "Report brand". A real RankLens server on a
// throwaway state folder and a throwaway vault; headless Chrome over the DevTools protocol.
// Checks: the picker shows Shop Positioner by default; "Add an agency…" opens the form (name, website, accent colour, logo upload); saving stores the agency in the
// vault table and the choice on the client record, and the report on screen is redrawn in the agency's brand with no Shop Positioner name, font or logo; hiding an
// agency in "Manage agencies" keeps it for the client using it and never deletes it; choosing Shop Positioner redraws it again; no page-level sideways scroll and nothing
// past its card with the form open, at each width.
// Skips (exit 0) when Chrome is not installed. SHOTS=<folder> saves a screenshot of every step and width. REBUILD=1 rebuilds dist/.
// Run: node test/report_brand_ui_check.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { START, project as baseProject, seedStores, vault } from "./lib/baselineSeed.mjs";
import { ACME_LOGO } from "./lib/brandFixture.ts";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("report brand ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-brand-ui-"));
const cdpPort = 23000 + Math.floor(Math.random() * 3000);
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

if (!fs.existsSync(path.join(REPO, "dist", "index.html")) || process.env.REBUILD) {
  console.log("  building the app (vite build) …");
  const b = spawnSync(path.join(REPO, "node_modules/.bin/vite"), ["build"], { cwd: REPO, encoding: "utf8" });
  if (b.status !== 0) throw new Error("vite build failed:\n" + (b.stdout + b.stderr).slice(-2000));
}
const logoFile = path.join(tmp, "acme-logo.png");
fs.writeFileSync(logoFile, Buffer.from(ACME_LOGO.split(",")[1], "base64"));
const P = "c1";
const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);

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
/** What is in the window now (a dialog open, the picker in view), not the whole page. */
const shotView = async (name, { scrollTo } = {}) => {
  if (!SHOTS) return;
  if (scrollTo) await ev(`const el=${scrollTo}; el?.scrollIntoView({block:'start'}); return 1`);
  await sleep(250);
  const r = await cdp("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, "base64"));
};
const PICKER = `[...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith('Report brand')).closest('.rounded-xl, div')`;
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


// The label's control, set the way a person would (React listens to the native setter and a bubbling change).
const setSelect = (label, text) => `
  const lab=[...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}));
  const sel=document.getElementById(lab.getAttribute('for')); const opt=[...sel.options].find(o=>o.textContent.trim().startsWith(${JSON.stringify(text)}));
  if(!opt) return 'no option: ' + [...sel.options].map(o=>o.textContent.trim()).join('|');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(sel,opt.value); sel.dispatchEvent(new Event('change',{bubbles:true})); return 'ok';`;
const selectValue = (label) => `const lab=[...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)})); const sel=document.getElementById(lab.getAttribute('for')); return sel.options[sel.selectedIndex].textContent.trim();`;
const typeInto = (label, value) => `
  const lab=[...document.querySelectorAll('[role=dialog] label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)}));
  const el=document.getElementById(lab.getAttribute('for')); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;`;
const clickIn = (scope, t) => `const el=[...document.querySelectorAll(${JSON.stringify(scope)} + ' button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(t)})); if(!el) return 'no button ' + ${JSON.stringify(t)}; el.click(); return 'ok';`;
const frameHtml = () => ev(`return document.querySelector('main iframe')?.srcdoc ?? ''`);
const isSp = (h) => /Shop Positioner/.test(h) && /name="report-brand" content="sp"/.test(h);
const isAcme = (h) => /Acme Marketing/.test(h) && !/shop\s*positioner/i.test(h) && !/Orbitron/.test(h) && /name="report-brand" content="agency:/.test(h);

let srv;
async function main() {
  srv = await startThrowawayServer({ beforeStart: seedStores });
  const put = await srv.putVault({ ...vault(baseProject()), reportAgency: [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const built = await srv.app("POST", `/api/reports/build?client=${P}&month=${lastMonth}`, {});
  assert.equal(built.status, 200, JSON.stringify(built.body));
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await cdp("DOM.enable");
  await width(1280);
  await cdp("Page.navigate", { url: `${srv.base}/?screen=reports` });
  await until(() => ev(`return !!document.querySelector('main')?.innerText.includes('Demo Shop')`), "the client list");
  await until(() => ev(clickIn("main", "Demo Shop")).then((r) => r === "ok"), "open the client", 5000).catch(async () => {
    // a list row is a button or a link: click the first element with the client's name
    await ev(`[...document.querySelectorAll('main *')].find(e=>e.children.length===0 && e.textContent.trim()==='Demo Shop')?.click()`);
  });
  await until(() => ev(`return !!document.querySelector('main iframe')`), "the report frame");
  await until(() => ev(`return !![...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith('Report brand'))`), "the brand picker");

  // --- default: Shop Positioner ---------------------------------------------------------------------------------------------------
  assert.equal(await ev(selectValue("Report brand")), "Shop Positioner");
  assert.ok(isSp(await frameHtml()), "the report on screen is Shop Positioner's");
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(400);
    await sweep(`picker ${w}px`);
    await shotView(`picker-${w}`, { scrollTo: PICKER });
  }
  await width(1280);
  ok("the picker is there, set to Shop Positioner, and the report on screen is Shop Positioner's");

  // --- Add an agency… -------------------------------------------------------------------------------------------------------------
  assert.equal(await ev(setSelect("Report brand", "Add an agency")), "ok");
  await until(() => ev(`return !!document.querySelector('[role=dialog]')`), "the add-agency form");
  assert.match(await ev(`return document.querySelector('[role=dialog]').innerText`), /Add an agency[\s\S]*Agency name[\s\S]*Website[\s\S]*Accent colour[\s\S]*Logo/);
  assert.equal(await ev(`return !!document.querySelector('[role=dialog] button[disabled]') && [...document.querySelectorAll('[role=dialog] button')].find(b=>/Add and use it/.test(b.textContent)).disabled`), true, "no name: nothing to save");
  await ev(typeInto("Agency name", "Acme Marketing"));
  await ev(typeInto("Website", "https://www.AcmeMarketing.example/about"));
  await ev(`const el=document.querySelector('[role=dialog] input[aria-label="Accent colour as a hex code"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"#1d4ed8"); el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;`);
  const { root } = await cdp("DOM.getDocument", { depth: -1 });
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "[role=dialog] input[type=file]" });
  await cdp("DOM.setFileInputFiles", { files: [logoFile], nodeId });
  await until(() => ev(`return !!document.querySelector('[role=dialog] img[alt^="The logo"]')`), "the logo preview");
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(400);
    await shotView(`add-agency-${w}`);
    const o = await ev(`const d=document.querySelector('[role=dialog]'); const r=d.getBoundingClientRect(); return {right:r.right, left:r.left, w:innerWidth, sw:d.scrollWidth, cw:d.clientWidth}`);
    assert.ok(o.right <= o.w + 1 && o.left >= -1 && o.sw <= o.cw + 1, `the form fits the screen at ${w}px: ${JSON.stringify(o)}`);
  }
  await width(1280);
  assert.equal(await ev(clickIn("[role=dialog]", "Add and use it")), "ok");
  await until(() => ev(`return !document.querySelector('[role=dialog]')`), "the form closing");
  await until(async () => isAcme(await frameHtml()), "the report redrawn in Acme's brand");
  assert.equal(await ev(selectValue("Report brand")), "Acme Marketing");
  const agencies = await idb("reportAgency");
  assert.equal(agencies.length, 1);
  assert.deepEqual([agencies[0].name, agencies[0].website, agencies[0].accent], ["Acme Marketing", "acmemarketing.example", "#1d4ed8"]);
  assert.match(agencies[0].logo, /^data:image\/png;base64,/);
  assert.ok(agencies[0].logo.length < 150_000, "the logo is small");
  const proj = (await idb("project")).find((p) => p.id === P);
  assert.deepEqual(proj.reportBrand, { kind: "agency", agencyId: agencies[0].id });
  const html = await frameHtml();
  assert.ok(html.includes(agencies[0].logo.slice(0, 200)), "the logo is in the page");
  assert.match(html, /#1d4ed8/);
  assert.match(html, /&copy; Acme Marketing \d{4} &nbsp;\|&nbsp; acmemarketing\.example/);
  // the server has it too (the report is drawn there)
  await until(async () => (await srv.app("GET", `/api/reports/one?client=${P}&month=${lastMonth}`)).body.report?.brand?.name === "Acme Marketing", "the server drawing it in Acme's brand");
  await shot("report-acme-1280");
  ok("Add an agency…: the form (name, website, accent colour, logo), saved to the vault table and the client record, the report redrawn in Acme's brand with no Shop Positioner name or font");

  // --- Manage agencies: hide is not delete ------------------------------------------------------------------------------------------
  assert.equal(await ev(clickIn("main", "Manage agencies")), "ok");
  await until(() => ev(`return /Built in, can't be edited/.test(document.querySelector('[role=dialog]')?.innerText ?? '')`), "the agencies list");
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(300);
    await shotView(`manage-agencies-${w}`);
  }
  await width(1280);
  assert.equal(await ev(clickIn("[role=dialog]", "Hide")), "ok");
  await until(async () => (await idb("reportAgency"))[0].hidden === true, "the agency hidden");
  assert.equal((await idb("reportAgency")).length, 1, "hiding deletes nothing");
  assert.equal(await ev(clickIn("[role=dialog]", "Done")), "ok");
  assert.match(await ev(selectValue("Report brand")), /Acme Marketing \(hidden\)/, "a client already using a hidden agency keeps it");
  assert.equal(await ev(setSelect("Report brand", "Shop Positioner")), "ok");
  await until(async () => isSp(await frameHtml()), "the report redrawn as Shop Positioner");
  assert.deepEqual((await idb("project")).find((p) => p.id === P).reportBrand, { kind: "sp" });
  const opts = await ev(`const lab=[...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith('Report brand')); return [...document.getElementById(lab.getAttribute('for')).options].map(o=>o.textContent.trim())`);
  assert.deepEqual(opts, ["Shop Positioner", "Add an agency…"], "a hidden agency is out of the picker once nothing uses it");
  ok("Manage agencies: hide takes it out of the picker, deletes nothing, and a client using it keeps it; choosing Shop Positioner redraws the report");
  await sweep("final 1280px");
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nreport brand ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
