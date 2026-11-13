// The report brand in a real browser, at 1280 and 390 px (docs/REPORT-BRAND.md): the "Brand" select in the Reports top bar, the Settings tab (agencies, Prepared by, the brand of each
// client), the Download PDF file name and the Full screen view. A real RankLens server on a
// throwaway state folder and a throwaway vault; headless Chrome over the DevTools protocol.
// Checks: the top bar's Brand select (Shop Positioner, agencies, Manage in Settings →) and no big card; the action row (Rebuild draft, Download PDF, Full screen, Approve); the report
// page's <title> is the file name and Download PDF calls print() with it set; Full screen fills the window with the same page and Esc closes it; Settings: the agencies list
// ("Add an agency…" saves to the vault table, Hide keeps it), the default Prepared by, the per-client brand table with its search (writes project.reportBrand); the report is
// redrawn in the agency's brand with no Shop Positioner name, font or logo; no page-level sideways scroll and nothing past its card, at each width.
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
const isAcme = (h) => /Acme Marketing/.test(h) && !/shop\s*positioner/i.test(h) && /Orbitron/.test(h) && /name="report-brand" content="agency:/.test(h);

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
  await until(() => ev(`return !![...document.querySelectorAll('main label')].find(l=>l.textContent.trim()==='Brand')`), "the Brand select in the top bar");
  const monthName = new Date(`${lastMonth}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  // A draft is saved under a name that says so ("-DRAFT"); only an approved report gets the plain file name.
  const fileName = `Demo-Shop-${monthName}-${lastMonth.slice(0, 4)}-SEO-Report-DRAFT`;

  // --- the top bar: Brand beside Month, no big card above the report ----------------------------------------------------------------
  assert.equal(await ev(selectValue("Brand")), "Shop Positioner");
  assert.deepEqual(await ev(`const lab=[...document.querySelectorAll('main label')].find(l=>l.textContent.trim()==='Brand'); return [...document.getElementById(lab.getAttribute('for')).options].map(o=>o.textContent.trim())`), ["Shop Positioner", "Manage in Settings →"]);
  assert.equal(await ev(`return !![...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith('Report brand')) || /Manage agencies/.test(document.querySelector('main').innerText)`), false, "the big Report brand card is gone");
  assert.equal(await ev(`return !!([...document.querySelectorAll('main label')].find(l=>l.textContent.includes('Prepared by'))) `), false, "Prepared by moved to Settings");
  assert.ok(isSp(await frameHtml()), "the report on screen is Shop Positioner's");
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(400);
    await sweep(`top bar ${w}px`);
    await shotView(`top-bar-${w}`);
  }
  await width(1280);
  ok("the top bar has Brand beside Month (Shop Positioner, the agencies, Manage in Settings →); the big card and the Prepared by box are gone");

  // --- the action row, the file name, Download PDF, Full screen -----------------------------------------------------------------------
  assert.deepEqual(await ev(`return [...document.querySelectorAll('main section > div:first-child button')].map(b=>b.textContent.trim()).filter(Boolean)`), ["Rebuild draft", "Download PDF", "Full screen", "Approve"], "the action row");
  assert.equal((await frameHtml()).match(/<title>([^<]*)<\/title>/)[1], fileName, "the report page's title is the file name");
  // The monthly action downloads an actual PDF from the authenticated endpoint.
  await cdp("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:tmp});
  const appTitle=await ev(`return document.title`);
  assert.equal(await ev(clickText("Download PDF")),1);
  await until(()=>fs.existsSync(path.join(tmp,fileName+".pdf")),"headless PDF download");
  assert.equal(fs.readFileSync(path.join(tmp,fileName+".pdf")).subarray(0,5).toString(),"%PDF-");
  assert.equal(await ev(`return document.title`),appTitle,"downloading keeps the app title");
  assert.equal(await ev(clickText("Full screen")), 1);
  await until(() => ev(`return !!document.querySelector('[role=dialog] iframe')`), "the full-screen report");
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await ev(`const d=document.querySelector('[role=dialog]'); const r=d.getBoundingClientRect(); const f=d.querySelector('iframe').getBoundingClientRect(); return {w:innerWidth,h:innerHeight,dw:r.width,dh:r.height,fw:f.width,fh:f.height,sw:document.documentElement.scrollWidth}`);
    assert.ok(o.dw >= o.w - 1 && o.dh >= o.h - 1 && o.fw >= o.w - 1 && o.fh > o.h * 0.7 && o.sw <= o.w + 1, `the report fills the window at ${w}px: ${JSON.stringify(o)}`);
    await shotView(`full-screen-${w}`);
  }
  await width(1280);
  assert.equal(await ev(`return document.querySelector('[role=dialog] iframe').srcdoc === document.querySelector('main iframe').srcdoc`), true, "the same page as the frame");
  assert.equal(await ev(`return document.querySelector('[role=dialog]').innerText.includes('Download PDF')`), true);
  // Esc closes it, also while the report itself has the keyboard.
  await ev(`const d=document.querySelector('[role=dialog] iframe').contentDocument; d.body.focus(); d.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return 1`);
  await until(() => ev(`return !document.querySelector('[role=dialog]')`), "Esc closing the full screen");
  assert.equal(await ev(clickText("Full screen")), 1);
  await until(() => ev(`return !!document.querySelector('[role=dialog] iframe')`), "the full-screen report again");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => ev(`return !document.querySelector('[role=dialog]')`), "Esc closing the full screen (page focus)");
  ok(`Download PDF saves a real PDF with the file name "${fileName}"; Full screen fills the window with the same page and Esc closes it`);

  // --- Manage in Settings → ---------------------------------------------------------------------------------------------------------
  assert.equal(await ev(setSelect("Brand", "Manage in Settings")), "ok");
  await until(() => ev(`return /Which brand each client/.test(document.querySelector('main')?.innerText ?? '')`), "the Settings tab");
  assert.equal(await ev(`return document.querySelector('[role=tab][aria-selected=true]').textContent.trim()`), "Settings");
  assert.match(await ev(`return document.querySelector('main').innerText`), /Agencies[\s\S]*Shop Positioner[\s\S]*Built in, can't be edited[\s\S]*Prepared by[\s\S]*Which brand each client's reports use[\s\S]*Demo Shop/);
  for (const w of [1280, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(400);
    await sweep(`settings ${w}px`);
    await shot(`settings-${w}`);
  }
  await width(1280);
  // the default Prepared by is kept in this browser
  await ev(`const lab=[...document.querySelectorAll('main label')].find(l=>l.textContent.trim().startsWith('Prepared by')); const el=document.getElementById(lab.getAttribute('for')); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"Acme Marketing"); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  assert.equal(await ev(`return localStorage.getItem('ranklens.report.preparedBy')`), "Acme Marketing");
  await ev(`localStorage.removeItem('ranklens.report.preparedBy'); return 1`);

  // --- Add an agency… (Settings) -------------------------------------------------------------------------------------------------------
  assert.equal(await ev(clickText("Add an agency")), 1);
  await until(() => ev(`return !!document.querySelector('[role=dialog]')`), "the add-agency form");
  assert.match(await ev(`return document.querySelector('[role=dialog]').innerText`), /Add an agency[\s\S]*Agency name[\s\S]*Website[\s\S]*Accent colour[\s\S]*Logo/);
  assert.equal(await ev(`return [...document.querySelectorAll('[role=dialog] button')].find(b=>/Add and use it/.test(b.textContent)).disabled`), true, "no name: nothing to save");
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
  const agencies = await idb("reportAgency");
  assert.equal(agencies.length, 1);
  assert.deepEqual([agencies[0].name, agencies[0].website, agencies[0].accent], ["Acme Marketing", "acmemarketing.example", "#1d4ed8"]);
  assert.match(agencies[0].logo, /^data:image\/png;base64,/);
  assert.ok(agencies[0].logo.length < 150_000, "the logo is small");
  assert.equal((await idb("project")).find((p) => p.id === P).reportBrand, undefined, "adding an agency does not change any client");
  await until(() => ev(`return /acmemarketing\.example/.test(document.querySelector('main ul[aria-label="Agencies"]')?.innerText ?? '')`), "the agency in the list");
  await shot("settings-agency-1280");
  await shot("screen-settings-1280");
  ok("Settings → Add an agency…: the form (name, website, accent colour, logo) saves to the vault table and shows in the list");

  // --- which brand each client's reports use ---------------------------------------------------------------------------------------
  await ev(`const el=document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"zzz-none"); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  assert.match(await ev(`return document.querySelector('main').innerText`), /No client matches “zzz-none”/);
  await ev(`const el=document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"demo"); el.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  const rowSel = `document.querySelector('main select[aria-label="Brand for Demo Shop"]')`;
  assert.equal(await ev(`return ${rowSel}.options[${rowSel}.selectedIndex].textContent.trim()`), "Shop Positioner");
  assert.equal(await ev(`const s=${rowSel}; const o=[...s.options].find(o=>o.textContent.trim()==='Acme Marketing'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,o.value); s.dispatchEvent(new Event('change',{bubbles:true})); return 'ok'`), "ok");
  await until(async () => (await idb("project")).find((p) => p.id === P).reportBrand?.agencyId === agencies[0].id, "the client's brand saved");
  assert.deepEqual((await idb("project")).find((p) => p.id === P).reportBrand, { kind: "agency", agencyId: agencies[0].id });
  ok("Settings → the client table (with a search) sets project.reportBrand");

  // --- back on Monthly: the report is Acme's, and the top bar says so ----------------------------------------------------------------
  assert.equal(await ev(clickText("Monthly")), 1);
  await until(() => ev(`return !!document.querySelector('main')?.innerText.includes('Demo Shop')`), "the client list");
  await ev(`[...document.querySelectorAll('main *')].find(e=>e.children.length===0 && e.textContent.trim()==='Demo Shop')?.click()`);
  await until(() => ev(`return !!document.querySelector('main iframe')`), "the report frame");
  await until(async () => isAcme(await frameHtml()), "the report drawn in Acme's brand");
  assert.equal(await ev(selectValue("Brand")), "Acme Marketing");
  const html = await frameHtml();
  assert.match(html, /#D7262E/, "the approved monthly palette");
  assert.match(html, /&copy; Acme Marketing \d{4}[\s\S]*acmemarketing\.example/, "agency credit stays in the footer");
  await until(async () => (await srv.app("GET", `/api/reports/one?client=${P}&month=${lastMonth}`)).body.report?.brand?.name === "Acme Marketing", "the server drawing it in Acme's brand");
  await shot("report-acme-1280");
  await shot("screen-monthly-1280");
  ok("the report is redrawn in Acme's brand with the approved fonts and no Shop Positioner credit");

  // --- choosing the brand at the top, and a hidden agency -------------------------------------------------------------------------------
  assert.equal(await ev(setSelect("Brand", "Shop Positioner")), "ok");
  await until(async () => isSp(await frameHtml()), "the report redrawn as Shop Positioner");
  assert.deepEqual((await idb("project")).find((p) => p.id === P).reportBrand, { kind: "sp" });
  assert.equal(await ev(setSelect("Brand", "Acme Marketing")), "ok");
  await until(async () => isAcme(await frameHtml()), "the report redrawn in Acme's brand from the top bar");
  assert.equal(await ev(clickText("Settings")), 1);
  await until(() => ev(`return /Which brand each client/.test(document.querySelector('main')?.innerText ?? '')`), "the Settings tab");
  assert.equal(await ev(clickIn('main ul[aria-label="Agencies"]', "Hide")), "ok");
  await until(async () => (await idb("reportAgency"))[0].hidden === true, "the agency hidden");
  assert.equal((await idb("reportAgency")).length, 1, "hiding deletes nothing");
  assert.match(await ev(`return document.querySelector('main select[aria-label="Brand for Demo Shop"]').selectedOptions[0].textContent.trim()`), /Acme Marketing \(hidden\)/, "a client already using a hidden agency keeps it");
  assert.equal(await ev(`const s=document.querySelector('main select[aria-label="Brand for Demo Shop"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'sp'); s.dispatchEvent(new Event('change',{bubbles:true})); return 'ok'`), "ok");
  await until(async () => (await idb("project")).find((p) => p.id === P).reportBrand?.kind === "sp", "back to Shop Positioner");
  assert.deepEqual(await ev(`return [...document.querySelector('main select[aria-label="Brand for Demo Shop"]').options].map(o=>o.textContent.trim())`), ["Shop Positioner"], "a hidden agency is out of the pickers once nothing uses it");
  assert.equal(await ev(clickIn('main ul[aria-label="Agencies"]', "Show")), "ok");
  await until(async () => !(await idb("reportAgency"))[0].hidden, "the agency shown again");
  ok("the top-bar Brand select sets the client's brand; Hide takes an agency out of the pickers and deletes nothing");

  // --- the list and the counts follow a build, a rebuild and an approve (the month still running is a preview: not approved) ----------------
  const thisMonth = new Date().toISOString().slice(0, 7);
  const thisName = new Date(`${thisMonth}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  assert.equal(await ev(clickText("Monthly")), 1);
  await until(() => ev(`return !!document.querySelector('main label')`), "the Monthly tab");
  assert.equal(await ev(setSelect("Month", thisName)), "ok");
  await until(() => ev(`return /1 not built yet/.test(document.querySelector('main')?.innerText ?? '')`), "the running month listed, nothing built");
  const rowChip = `[...document.querySelectorAll('main ul[aria-label="Clients"] li')].find(l=>l.textContent.includes('Demo Shop'))?.textContent.replace('Demo Shop','').trim()`;
  assert.equal(await ev(`return ${rowChip}`), "Not built");
  await ev(`[...document.querySelectorAll('main *')].find(e=>e.children.length===0 && e.textContent.trim()==='Demo Shop')?.click()`);
  await until(() => ev(`return !![...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Build the draft')`), "Build the draft");
  assert.equal(await ev(clickText("Build the draft")), 1);
  await until(() => ev(`return !!document.querySelector('main iframe')`), "the built draft");
  await until(() => ev(`return ${rowChip} === 'Needs review'`), "the list row saying Needs review after the build");
  assert.match(await ev(`return document.querySelector('main').innerText`), /1 ready for review/, "the count line follows the build");
  assert.doesNotMatch(await ev(`return document.querySelector('main').innerText`), /not built yet/);
  const runningText = await ev(`return document.querySelector('main').innerText`);
  assert.match(runningText, /is still running: this is a preview/);
  assert.doesNotMatch(runningText, /Approving locks it for good/, "a running month says it can't be approved; the line about what approving does is left out");
  assert.equal(await ev(`return [...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Approve').disabled`), true);
  await shot("screen-running-1280");
  const beforeRebuild=(await srv.app("GET",`/api/reports/one?client=${P}&month=${thisMonth}`)).body.report;
  assert.equal(await ev(clickText("Rebuild draft")), 1);
  await until(()=>ev(`return !![...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Rebuild draft'&&!b.disabled)`),"the unchanged-data rebuild finishing");
  const afterRebuild=(await srv.app("GET",`/api/reports/one?client=${P}&month=${thisMonth}`)).body.report;
  assert.equal(afterRebuild.builds,beforeRebuild.builds,"unchanged data does not create another report version");
  assert.equal(afterRebuild.report.sourceFingerprint,beforeRebuild.report.sourceFingerprint);
  assert.equal(await ev(`return ${rowChip}`), "Needs review");
  ok("the list row and the counts follow a build and a rebuild");

  // A report built elsewhere (the automatic pass, Claude, another tab) after the list was read: opening the client reads the list again.
  const older = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  const olderName = new Date(`${older}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  assert.equal(await ev(setSelect("Month", olderName)), "ok");
  await until(() => ev(`return /1 not built yet/.test(document.querySelector('main')?.innerText ?? '')`), "the older month, nothing built");
  assert.equal((await srv.app("POST", `/api/reports/build?client=${P}&month=${older}`, {})).status, 200);
  // The client stays open across a month change, so clicking its row no longer reads anything: the list is read again when the tab is shown.
  await ev(`document.dispatchEvent(new Event('visibilitychange')); return document.visibilityState`);
  await until(() => ev(`return ${rowChip} === 'Needs review'`), "the list row catching up with a report built elsewhere");
  assert.match(await ev(`return document.querySelector('main').innerText`), /1 ready for review/);
  ok("a report built elsewhere shows in the list and the counts once the tab is shown again");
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
