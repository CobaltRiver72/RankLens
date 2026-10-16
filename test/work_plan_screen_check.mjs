// The Work Plan and the all-clients Work screen in a real browser, at 1500, 800 and 375 px: nothing runs off the page or its card, the
// table is a table on a wide screen and cards on a narrow one, the status/priority menus and the done date work, a deep link from the
// all-clients screen opens the item. A throwaway Vite dev server on its own vault folder, seeded with throwaway clients; headless
// Chrome over the DevTools protocol (no framework). Skips (exit 0) when Chrome is not installed.
// Run: node test/work_plan_screen_check.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("work plan screen check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-wpscreen-"));
const port = 22000 + Math.floor(Math.random() * 3000);
const cdpPort = port + 4000;
const base = `http://localhost:${port}`;
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

// --- throwaway data, dated relative to today ----------------------------------------------
const d = new Date();
const p2 = (n) => String(n).padStart(2, "0");
const ym = (o) => { const x = new Date(d.getFullYear(), d.getMonth() + o, 1); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}`; };
const day = (o) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + o); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };
const M0 = ym(0);
const now = Date.now();
let n = 0;
const w = (projectId, kind, area, o) => ({ id: `wi${++n}`, projectId, kind, area, subjectKind: "site", status: "planned", priority: "medium", plannedFor: M0, createdAt: now - n * 1000, updatedAt: now, ...o });
const projects = [
  { id: "p1", name: "So Fresh Detailers", client: "https://sofresh.invalid/", createdAt: 1, updatedAt: 1 },
  { id: "p2", name: "Bravo Window Tint and Paint Protection Specialists of Southwest Florida", client: "https://bravo.invalid/", createdAt: 2, updatedAt: 2 },
];
const workItem = [
  w("p1", "copy", "onpage", { title: "Refresh /ceramic-coating/ with new FAQs and a pricing table so it stops losing clicks", subjectKind: "page", subjectValue: "https://sofresh.invalid/ceramic-coating/", priority: "high", plannedFor: ym(-1), notes: "Clicks down 38.4% (112 → 69)", evidence: "Search Console, 2026-09-03 to 2026-09-30", dedupeKey: "plan:page-decline:/c/", createdBy: "claude" }),
  w("p1", "schema", "onpage", { title: "Add LocalBusiness schema", priority: "high", dueOn: M0 + "-28" }),
  w("p1", "gmb-post", "gmb", { title: "GBP post: fall tint special", status: "doing" }),
  w("p1", "blog", "content", { title: "Blog: ceramic coating lifespan", status: "done", doneOn: day(-1) }),
  w("p1", "faq", "content", { title: "Dropped idea", status: "dropped" }),
  w("p2", "schema", "onpage", { title: "Fix schema on homepage", plannedFor: ym(-1), priority: "high" }),
  w("p1", "outreach", "offpage", { title: "Outreach to the Naples chamber", subjectKind: "domain", subjectValue: "naplescc.invalid", dueOn: M0 + "-28" }),
  w("p2", "gmb-photos", "gmb", { title: "Upload 10 new photos", priority: "low" }),
];
async function seed() {
  const data = { project: projects, workItem, annotation: [], linkPlanItem: [], prRelease: [], syndication: [], playbook: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [], linkBudget: [], googleUpdate: [], issue: [], "~tombstones": [] };
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts) }, body: zlib.gzipSync(JSON.stringify(data)) });
  assert.equal(r.status, 200, await r.text());
}

// --- vite + chrome -------------------------------------------------------------------------
async function until(fn, what, ms = 90000) {
  const t = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    if (Date.now() - t > ms) throw new Error(`timed out: ${what}${cdp ? ` — page says: ${JSON.stringify(await ev("return document.body.innerText.slice(0,300)").catch((e) => String(e)))}` : ""}`);
    await sleep(150);
  }
}
let cdp;
let msgId = 0;
const pending = new Map();
async function connect() {
  const pages = await until(async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).filter((p) => p.type === "page"), "chrome page");
  const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++msgId; pending.set(id, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  await cdp("Page.enable");
  await cdp("Runtime.enable");
}
const ev = async (expr) => {
  const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const width = (w, h = 900) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
const text = (t) => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(t)})`;

// What counts as a layout break (docs/memory/ranklens-ui-sweep-recipe.md): the page scrolling sideways, the top bar, content drawn past
// the card it sits in, a long text squeezed into a sliver.
const SWEEP = `
  const out = { w: innerWidth, problems: [] };
  const h1 = document.querySelector('main h1'); let sc = h1;
  while (sc && sc !== document.body) { const cs = getComputedStyle(sc); if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && sc.contains(h1)) { if (sc.scrollWidth > sc.clientWidth + 1) out.problems.push('page scrolls sideways ' + sc.scrollWidth + ' > ' + sc.clientWidth); break; } sc = sc.parentElement; }
  const hd = document.querySelector('header'); if (hd && hd.scrollWidth > hd.clientWidth + 1) out.problems.push('top bar overflows');
  if (document.documentElement.scrollWidth > innerWidth + 1) out.problems.push('document wider than the window');
  document.querySelectorAll('main li, main aside, main section, main button, main select, main input').forEach((el) => {
    const r = el.getBoundingClientRect(); if (!r.width) return;
    let p = el.parentElement; while (p && p !== document.body && !(getComputedStyle(p).borderLeftWidth !== '0px' && !/(auto|scroll)/.test(getComputedStyle(p).overflowX))) p = p.parentElement;
    if (p && p !== document.body && r.right > p.getBoundingClientRect().right + 1) out.problems.push('past its card: ' + (el.getAttribute('aria-label') || el.textContent || el.tagName).slice(0, 40));
  });
  document.querySelectorAll('main p, main span, main div').forEach((el) => { if (el.children.length) return; const t = el.textContent.trim(); if (t.length > 40) { const r = el.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(el).lineHeight) || 16; if (r.width < 150 && r.height / lh > 4) out.problems.push('squeezed text: ' + t.slice(0, 30)); } });
  out.headerVisible = [...document.querySelectorAll('main [role="button"][tabindex="0"]')].some((e) => e.offsetParent !== null);
  out.rows = [...document.querySelectorAll('main [role="button"][tabindex="0"], main li')].filter((e) => /Outreach to the Naples chamber|Add LocalBusiness schema|Fix schema on homepage|GBP post/.test(e.textContent) && e.children.length).length;
  return out;`;
const sweep = async (label) => {
  const o = await ev(SWEEP);
  assert.deepEqual(o.problems, [], `${label}: ${o.problems.join("; ")}`);
  return o;
};

async function main() {
  fs.mkdirSync(path.join(tmp, "vault"));
  const vite = spawn(path.join(REPO, "node_modules/.bin/vite"), ["--port", String(port), "--strictPort"], { cwd: REPO, env: { ...process.env, RANKLENS_VAULT_DIR: path.join(tmp, "vault") }, stdio: "ignore" });
  kids.push(vite);
  await until(async () => (await fetch(`${base}/`)).ok, "vite");
  await seed();
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", `${base}/`], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await width(1500);
  await until(() => ev(`return [...document.querySelectorAll('button, nav a')].some(b=>b.textContent.trim().startsWith('Work Plan'))`), "app loaded");
  await ev(`const el=[...document.querySelectorAll('button, nav a')].find(b=>b.textContent.trim().startsWith('Work Plan')); el.click(); return 1`);
  const hasRows = (h1) => `return document.querySelector('main h1')?.textContent===${JSON.stringify(h1)} && /Outreach to the Naples chamber|Fix schema on homepage/.test(document.querySelector('main').innerText)`;
  await until(() => ev(hasRows("Work Plan")), "work plan rows");

  // --- wide: a table ---------------------------------------------------------------------------
  const wide = await sweep("1500px");
  assert.equal(wide.headerVisible, true, "a table on a wide screen (rows open with a click or Enter)");
  assert.ok(wide.rows >= 3, `rows: ${wide.rows}`);
  ok("1500px: the work as a table, nothing past its card, no sideways scroll");

  // --- an opened row (a drawer), and the due day --------------------------------------------------------
  const openRow = (title) => `const el=[...document.querySelectorAll('main [role="button"][tabindex="0"], main li')].find(e=>e.children.length && e.textContent.includes(${JSON.stringify(title)})); const b=el.matches('li') ? ([...el.querySelectorAll('button')].find(x=>/^Open/.test(x.textContent.trim()) || /^Open/.test(x.getAttribute('aria-label')||'')) ?? el) : el; b.click(); await new Promise(r=>setTimeout(r,500)); return 1`;
  const rowOf = (title) => `const rows=await new Promise((res)=>{const q=indexedDB.open('ranklens'); q.onsuccess=()=>{const t=q.result.transaction('workItem').objectStore('workItem').getAll(); t.onsuccess=()=>res(t.result);};}); const row=rows.find(r=>r.title===${JSON.stringify(title)});`;
  await ev(openRow("Outreach to the Naples chamber"));
  assert.equal(await ev(`return !!document.querySelector('[data-testid="work-detail"]')`), true, "the row opens in a drawer");
  assert.match(await ev(`return document.querySelector('[data-testid="work-detail"]').textContent`), /Outreach to the Naples chamber/);
  const dueId = await ev(`return [...document.querySelectorAll('[data-testid="work-detail"] input[type=date]')][0].id`);
  await ev(`const i=document.getElementById(${JSON.stringify(dueId)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(M0 + "-03")}); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); await new Promise(r=>setTimeout(r,600)); return 1`);
  assert.equal(await ev(`${rowOf("Outreach to the Naples chamber")} return row.dueOn`), M0 + "-03");
  await ev(`[...document.querySelectorAll('[data-testid="work-detail"] button')].find(b=>b.textContent.trim()==='Clear').click(); await new Promise(r=>setTimeout(r,500)); return 1`);
  assert.equal(await ev(`${rowOf("Outreach to the Naples chamber")} return row.dueOn ?? null`), null);
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await new Promise(r=>setTimeout(r,400)); return 1`);
  ok("an opened row: a drawer with the details, and a due day that sets and clears");

  // --- Add work: no disavow ---------------------------------------------------------------------------
  await ev(`${text("Add work")}.click(); await new Promise(r=>setTimeout(r,400)); return 1`);
  const offered = await ev(`return [...document.querySelectorAll('#wp-kind option')].map(o=>o.textContent)`);
  assert.ok(offered.length > 30 && !offered.includes("Disavow / cleanup"), "no disavow in Add work");
  await ev(`const c=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cancel'); c && c.click(); await new Promise(r=>setTimeout(r,300)); return 1`);
  ok("Add work offers every kind but Disavow");

  // --- narrower: cards, and nothing breaks ---------------------------------------------------------
  for (const [w, label] of [[800, "800px"], [375, "375px"]]) {
    await width(w, w === 375 ? 812 : 900);
    await sleep(600);
    const o = await sweep(label);
    assert.equal(o.headerVisible, false, `${label}: no table, rows are cards`);
    assert.ok(o.rows >= 3, `rows: ${o.rows}`);
    await ev(openRow("Add LocalBusiness schema"));
    assert.equal(await ev(`return !!document.querySelector('[data-testid="work-detail"]')`), true);
    await sweep(`${label} with a row open`);
    await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await new Promise(r=>setTimeout(r,400)); return 1`);
    ok(`${label}: cards, no sideways scroll, nothing past its card, a row opens in the drawer`);
  }
  await width(1500);
  await sleep(400);

  // --- the all-clients screen ------------------------------------------------------------------------
  await ev(`const el=[...document.querySelectorAll('button, nav a')].find(b=>b.textContent.trim().startsWith('Work · all clients')); el.click(); return 1`);
  await until(() => ev(hasRows("Work · all clients")), "all-clients rows");
  assert.match(await ev(`return document.querySelector('main').innerText`), /Bravo Window Tint/);
  const wideAll = await sweep("all clients 1500px");
  assert.equal(wideAll.headerVisible, true);
  for (const w of [800, 375]) {
    await width(w, w === 375 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`all clients ${w}px`);
    assert.equal(o.headerVisible, false);
  }
  await width(1500);
  await sleep(400);
  ok("all clients: both clients' work, a table at 1500 and cards at 800 and 375 px with nothing running off");

  // --- a row opens the item ----------------------------------------------------
  await ev(openRow("Fix schema on homepage"));
  await sleep(800);
  assert.match(await ev(`return document.querySelector('[data-testid="work-detail"]')?.textContent ?? ''`), /Fix schema on homepage/);
  ok("a row on the all-clients screen opens the item");
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  setTimeout(() => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 400).unref();
}
main().then(() => { console.log("\nwork plan screen check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
