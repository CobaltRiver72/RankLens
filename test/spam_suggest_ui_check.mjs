// Your links → "Looks like spam" in a real browser, at 1280, 800 and 390 px (2026-10-22, docs/BACKLINKS-PLAN.md §3.1, step 5): the stricter spam rules
// only SUGGEST on your own links. The suggested sites stay in Links (Sites and Links), each with an amber "Looks like spam" chip and its reason, Show
// spam (N) does not count them, the Spam tab says "N look like spam — review" (and the tab carries the count) with Confirm spam / Not spam, Confirm
// makes your mark (a spam site), Not spam dismisses it (never suggested again), both survive a reload, and nothing sideways-scrolls.
// A real RankLens server on a throwaway state folder, a throwaway vault, headless Chrome over the DevTools protocol. Skips (exit 0) when Chrome is not
// installed. SHOTS=<folder> saves screenshots.
// Run: node test/spam_suggest_ui_check.mjs        (REBUILD=1 rebuilds dist/ first: a stale dist/ fails this test)
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(CHROME)) {
  console.log("spam suggest ui check: skipped (Chrome not found; set CHROME=...)");
  process.exit(0);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-spamsuggest-ui-"));
const cdpPort = 23000 + Math.floor(Math.random() * 3000);
const kids = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`  ✓ ${m}`);

if (!fs.existsSync(path.join(REPO, "dist", "index.html")) || process.env.REBUILD) {
  console.log("  building the app (vite build) …");
  const b = spawnSync(path.join(REPO, "node_modules/.bin/vite"), ["build"], { cwd: REPO, encoding: "utf8" });
  if (b.status !== 0) throw new Error("vite build failed:\n" + (b.stdout + b.stderr).slice(-2000));
}

// --- throwaway data ----------------------------------------------------------------------------------------------------------------------
const NOW = Date.now();
const DAY = 86_400_000;
const P = "p-spamsuggest";
const OWN = "sweep-detailing.invalid";
const TARGET = `${OWN}/ceramic-coating`;
const project = { id: P, name: "Sweep Detailing", client: `https://${OWN}/`, createdAt: 1, updatedAt: 1, cities: ["Naples"] };
const backlinkImport = [{ id: "bi1", projectId: P, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-10-01", importedAt: NOW - DAY, label: "Ahrefs backlinks · 2026-10-01", rowCount: 0, contentHash: "x", targetScope: "domain" }];
const T = `Before finding SEOExpress.org, running ${OWN} felt like shooting arrows in the dark without guidance`;
const SALES = "Buy cheap backlinks and guest posts from our high-DR link building agency today";
const row = (n, host, anchor, extra = {}) => ({ id: `r${n}`, importId: "bi1", projectId: P, granularity: "link", sourceUrlRaw: `https://${host}/p`, targetUrlRaw: `https://${TARGET}/`, sourceUrlKey: `${host}/p`, sourceUrlLenient: `${host}/p`, sourceDomainKey: host, sourceRegDomain: host, targetUrlKey: TARGET, linkKey: `${host}/p ${TARGET}`, anchor, domainRating: 30 + n, firstSeen: "2026-03-01", lastSeen: "2026-10-01", ...extra });
const backlinkRow = [
  row(1, "good-news.example", "ceramic coating naples"),
  row(2, "chamber.example", "Sweep Detailing"),
  row(3, "net-one.example", T),
  row(4, "net-two.example", T),
  row(5, "net-three.example", T),
  row(6, "seo-backlinks-pro.shop", "x"),
  row(7, "pachecker.shop", "y"),
  row(8, "sales-pitch.example", SALES),
  row(9, "api-flagged.example", "q", { isSpam: true }),
  row(10, "marked-spam.example", "m"),
  row(11, "seo-farm.shop", "dismissed already"),
];
const domainFlag = [{ id: "marked-spam.example", flag: "spam", setAt: 1 }];
const spamReview = [{ id: "seo-farm.shop", status: "dismissed", reason: "seo-spam", setAt: 1 }];
const SUGGESTED = ["net-one.example", "net-two.example", "net-three.example", "seo-backlinks-pro.shop", "pachecker.shop", "sales-pitch.example"];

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



const main_text = () => ev(`return document.querySelector('main').innerText`);
const search = () => ev(`return location.search`);
const sleepUntilText = (re, what) => until(() => ev(bodyHas(re)), what);
const rowsOf = () => ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"], main ul > li.rounded-xl')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
const clickIn = (rowText, label) => ev(`const row=[...document.querySelectorAll('main [role="button"][tabindex="0"], main ul > li.rounded-xl')].find(r=>r.innerText.includes(${JSON.stringify(rowText)})); if(!row) throw new Error('no row: '+${JSON.stringify(rowText)}); const b=[...row.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(label)})); if(!b) throw new Error('no button '+${JSON.stringify(label)}+' in '+row.innerText.slice(0,120)); b.click(); await new Promise(r=>setTimeout(r,900)); return 1`);

let srv;
async function main() {
  srv = await startThrowawayServer({});
  const put = await srv.putVault({ project: [project], backlinkImport, backlinkRow, domainFlag, spamReview, gamePlanItem: [], trackedKeyword: [], linkAction: [], linkPlanItem: [], sitePage: [], servicePage: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  kids.push(chrome);
  await connect();
  await cdp("Network.setCookie", { name: "rl_session", value: srv.cookie.split("=")[1], url: srv.base });
  await width(1280);

  // Build the lists from the imported rows (Work → Imports → Rebuild).
  await go("screen=backlinks&group=work&tab=imports");
  await sleepUntilText(/Rebuild/, "the Imports tab");
  await ev(clickText("Rebuild"));
  await sleep(1500);

  // ---- Links → Sites: suggested sites stay, with a chip and the reason ----
  await go("screen=backlinks&group=yours&tab=links&show=sites");
  await until(() => ev(bodyHas(/good-news\.example/)), "the sites list");
  let text = await main_text();
  for (const s of SUGGESTED) assert.ok(text.includes(s), `${s} is still listed (suggested, not hidden)`);
  assert.ok(!text.includes("api-flagged.example") && !text.includes("marked-spam.example"), "the API flag and your mark still leave the list");
  assert.match(text, /Show spam \(2\)/, "Show spam (N) counts the marked / flagged sites only, not the suggestions");
  const chips = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"], main ul > li.rounded-xl')].filter(r=>/Looks like spam/.test(r.innerText)).map(r=>r.innerText.replace(/\\s+/g,' '))`);
  assert.equal(chips.length, 6, `six rows say Looks like spam: ${JSON.stringify(chips)}`);
  assert.ok(chips.some((c) => c.includes("pachecker.shop") && /SEO-sales or throwaway/.test(c)), "with the reason beside the chip");
  assert.ok(chips.some((c) => c.includes("net-one.example") && /Template network/.test(c)));
  assert.ok(!(await rowsOf()).find((r) => r.includes("seo-farm.shop") && /Looks like spam/.test(r)), "a site answered Not spam is not suggested");
  assert.ok(!(await rowsOf()).find((r) => r.includes("good-news.example") && /Looks like spam/.test(r)), "an ordinary site is not");
  assert.ok((await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"], main ul > li.rounded-xl')].filter(r=>[...r.querySelectorAll('button')].some(b=>/Confirm spam/.test(b.textContent))).length`)) === 6, "each has Confirm spam");
  ok("Links → Sites: the six suggested sites stay in the list with a Looks like spam chip and the reason, Show spam (2) does not count them");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    const o = await sweep(`sites ${w}px`, { pageOnly: w >= 1100 });
    assert.equal(o.cards === 0, w >= 1100, `a table on a wide screen, cards on a narrow one (${w}px: ${o.cards} cards)`);
    if (w < 800) assert.match(await main_text(), /Looks like spam/, "the phone card says it too");
    await shot(`spam-suggest-sites-${w}`);
  }
  await width(1280);
  await sleep(300);

  // ---- Links → Links ----
  await go("screen=backlinks&group=yours&tab=links&show=links");
  await until(() => ev(bodyHas(/good-news\.example/)), "the links list");
  const linkRows = await ev(`return [...document.querySelectorAll('main [role="button"][tabindex="0"], main ul > li.rounded-xl')].map(r=>r.innerText.replace(/\\s+/g,' '))`);
  assert.equal(linkRows.filter((r) => /Looks like spam/.test(r)).length, 6, "the chip is on the six suggested links");
  assert.ok(!linkRows.some((r) => r.includes("api-flagged.example")), "marked / flagged links are left out as before");
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`links ${w}px`, { pageOnly: w >= 1100 });
    await shot(`spam-suggest-links-${w}`);
  }
  await width(1280);
  await sleep(300);
  ok("Links → Links: the six suggested links stay, each with the chip; nothing sideways-scrolls");

  // ---- Spam tab: review, confirm, not spam ----
  await go("screen=backlinks&group=yours&tab=spam");
  await sleepUntilText(/6 look like spam — review/, "the review count");
  assert.match(await ev(`return document.querySelector('[role="tablist"]').innerText`), /Spam\s*6/, "the Spam tab carries the count");
  assert.match(await main_text(), /Spam sites/);
  for (const w of [1280, 800, 390]) {
    await width(w, w === 390 ? 812 : 900);
    await sleep(500);
    await sweep(`spam ${w}px`, { pageOnly: w >= 1100 });
    await shot(`spam-suggest-spam-${w}`);
  }
  await width(1280);
  await sleep(300);
  await clickIn("seo-backlinks-pro.shop", "Confirm spam");
  await sleepUntilText(/5 look like spam — review/, "5 left to review");
  let flags = await idb("domainFlag");
  assert.ok(flags.some((f) => f.id === "seo-backlinks-pro.shop" && f.flag === "spam"), `Confirm spam made your mark: ${JSON.stringify(flags)}`);
  assert.equal((await idb("spamReview")).filter((r) => r.id === "seo-backlinks-pro.shop").length, 0, "…and wrote no dismissal");
  await clickIn("pachecker.shop", "Not spam");
  await sleepUntilText(/4 look like spam — review/, "4 left to review");
  const dismissed = (await idb("spamReview")).find((r) => r.id === "pachecker.shop");
  assert.equal(dismissed?.status, "dismissed", "Not spam is a dismissal, kept apart");
  flags = await idb("domainFlag");
  assert.ok(!flags.some((f) => f.id === "pachecker.shop"), "…and writes no global mark");
  // The confirmed site is now a spam site; the dismissed one is gone from the review.
  const spamText = await main_text();
  assert.ok(/Spam sites/.test(spamText) && spamText.includes("seo-backlinks-pro.shop"), "the confirmed site is listed under Spam sites");
  await cdp("Page.reload");
  await sleep(1500);
  await sleepUntilText(/4 look like spam — review/, "4 left after a reload");
  assert.ok(!(await rowsOf()).some((r) => r.includes("pachecker.shop") && /Looks like spam/.test(r)), "the dismissal sticks across a reload");
  ok("Spam: '6 look like spam — review' (also on the tab); Confirm spam = your mark (moves to Spam sites), Not spam = dismissed and never suggested again; both survive a reload");

  // ---- the lists after the answers ----
  await go("screen=backlinks&group=yours&tab=links&show=sites");
  await until(() => ev(bodyHas(/good-news\.example/)), "the sites list again");
  text = await main_text();
  assert.ok(!text.includes("seo-backlinks-pro.shop"), "a confirmed site is hidden like any spam");
  assert.ok(text.includes("pachecker.shop") && !(await rowsOf()).some((r) => r.includes("pachecker.shop") && /Looks like spam/.test(r)), "a dismissed site stays, without the chip");
  assert.match(text, /Show spam \(3\)/, "Show spam (N) now counts the confirmed one too");
  ok("Links: the confirmed site leaves the list (Show spam (3)), the dismissed one stays without a chip");
}

function cleanup() {
  for (const k of kids) try { k.kill(); } catch {}
  srv?.stop().catch(() => {});
  setTimeout(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 500).unref();
}
main().then(() => { console.log("\nspam suggest ui check: passed"); cleanup(); }).catch((e) => { console.error(e); process.exitCode = 1; cleanup(); });
