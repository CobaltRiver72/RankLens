// Browser check of the Reports screen's approve path (2026-11-13 bug hunt). All data is throwaway.
// Covers: Approve names the draft that was reviewed (a draft rebuilt elsewhere is shown again, nothing approved); typed headline edits survive a rebuild;
// a client nobody decided about can be included from the screen; a draft's PDF is saved under a name that says DRAFT; the month list follows the owner's
// zone (the server's), not the browser's UTC day.
// Run after npm run build: node test/report_ui_approve_check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startThrowawayServer } from './lib/throwawayServer.mjs';
import { project, vault, seedStores } from './lib/baselineSeed.mjs';

const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
assert.ok(fs.existsSync(chrome), 'Chrome is required for the Reports browser check');
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'ranklens-reports-approve-'));
fs.mkdirSync(shots, { recursive: true });
let server, browser;
try {
  server = await startThrowawayServer({ beforeStart: seedStores });
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const p = project();
  const newcomer = project({ id: 'c9', name: 'New Shop Tint', reportingClassification: undefined });
  const base = vault(p);
  assert.equal((await server.putVault({ ...base, project: [p, newcomer] })).status, 200);
  const built = await server.app('POST', `/api/reports/build?client=c1&month=${month}`, {});
  assert.equal(built.status, 200, JSON.stringify(built.body));

  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--disable-gpu'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1600, height: 1000 });
  await browser.setCookie({ name: 'rl_session', value: server.cookie.split('=')[1], url: server.base });
  // Record the file name a PDF download is saved under; the PDF itself is faked.
  await page.evaluateOnNewDocument(() => {
    window.__downloads = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__downloads.push(this.download); return; } return click.call(this); };
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const u = new URL(request.url());
    if (u.pathname === '/api/reports/pdf') return void request.respond({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 fake' });
    request.continue();
  });
  const text = () => page.$eval('main', el => el.innerText);
  const waitText = value => page.waitForFunction(t => document.querySelector('main')?.innerText.includes(t), { timeout: 20_000 }, value);
  const clickText = value => page.evaluate(t => {
    const button = [...document.querySelectorAll('main button')].find(b => b.textContent.trim().startsWith(t));
    if (!button) throw new Error(`Missing button: ${t}`);
    button.click();
  }, value);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  await page.goto(`${server.base}/?screen=reports`);
  await waitText('Pick a client');
  await clickText('Demo Shop');
  await page.waitForSelector('main iframe');
  await waitText('Needs review');

  // --- a draft's PDF is saved under a DRAFT name ---
  await clickText('Download PDF');
  await page.waitForFunction(() => window.__downloads.length > 0, { timeout: 10_000 });
  const saved = await page.evaluate(() => window.__downloads[0]);
  assert.match(saved, /-SEO-Report-DRAFT\.pdf$/, saved);

  // --- typed headline edits survive a rebuild that changes nothing in the headline ---
  await page.evaluate(() => [...document.querySelectorAll('main summary')].find(el => el.textContent.startsWith('Edit the headline')).click());
  await page.type('input[aria-label="Headline line 1"]', ' Typed by the owner.');
  await waitText('Unsaved changes');
  await clickText('Rebuild draft');
  await waitText('Draft updated.');
  assert.match(await page.$eval('input[aria-label="Headline line 1"]', el => el.value), /Typed by the owner\.$/, 'a rebuild must not throw away what is being typed');
  await clickText('Undo my edits');
  await waitText('No changes');

  // --- the draft is rebuilt elsewhere while it is open: Approve approves nothing and shows the new draft ---
  const day = `${month}-15`;
  const more = { ...base, project: [p, newcomer], workItem: [...base.workItem, { id: 'w9', projectId: 'c1', kind: 'title-meta', title: 'Rewrite the PPF title', status: 'done', doneOn: day, clientLine: 'Rewrote the PPF page title.', createdAt: 1, updatedAt: 1 }] };
  assert.equal((await server.putVault(more)).status, 200);
  const rebuilt = await server.app('POST', `/api/reports/build?client=c1&month=${month}`, {});
  assert.equal(rebuilt.status, 200);
  assert.notEqual(rebuilt.body.report.builtAt, built.body.report.builtAt, 'the fixture must really change the draft');
  await clickText('Approve');
  await clickText('Yes, approve');
  await waitText('changed after you opened it');
  await waitText('Needs review');
  assert.equal((await server.app('GET', `/api/reports/one?client=c1&month=${month}`)).body.report.status, 'draft', 'nothing was approved');
  await page.waitForSelector('main iframe');
  // Reviewed again: now Approve works.
  await clickText('Approve');
  await clickText('Yes, approve');
  await waitText('locked until you reopen it');
  assert.equal((await server.app('GET', `/api/reports/one?client=c1&month=${month}`)).body.report.status, 'approved');
  // An approved report's PDF carries the plain name.
  await page.evaluate(() => { window.__downloads.length = 0; });
  await clickText('Download PDF');
  await page.waitForFunction(() => window.__downloads.length > 0, { timeout: 10_000 });
  assert.match(await page.evaluate(() => window.__downloads[0]), /-SEO-Report\.pdf$/);

  // --- a client with no reporting decision can be included from the screen ---
  page.on('dialog', d => void d.accept());
  await page.evaluate(() => [...document.querySelectorAll('main button')].find(b => b.textContent.includes('New Shop Tint')).click());
  await waitText('Include in monthly SEO reports');
  await page.screenshot({ path: path.join(shots, 'classify.png') });
  await clickText('Include in monthly SEO reports');
  await waitText('has been built yet');
  assert.ok(!(await text()).includes('Include in monthly SEO reports'));

  // --- the month list follows the owner's zone: at 7 pm Pacific on Nov 30 it is still November, though UTC says December ---
  const late = await browser.newPage();
  await late.setViewport({ width: 1600, height: 1000 });
  await late.evaluateOnNewDocument(() => {
    const at = Date.parse('2026-12-01T03:00:00Z');
    const real = Date.now.bind(Date);
    const start = real();
    Date.now = () => at + (real() - start);
  });
  await late.goto(`${server.base}/?screen=reports`);
  await late.waitForFunction(() => [...document.querySelectorAll('main label')].some(l => l.textContent.trim() === 'Month'));
  const months = await late.evaluate(() => {
    const field = [...document.querySelectorAll('main label')].find(l => l.textContent.trim() === 'Month');
    const el = document.getElementById(field.htmlFor);
    return { first: el.options[0].text, selected: el.value };
  });
  assert.match(months.first, /^November 2026 \(so far\)$/, JSON.stringify(months));
  assert.equal(months.selected, '2026-10', 'the finished month is October, the one before the month still running');
  await late.close();

  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log('report_ui_approve_check PASS: approve names the reviewed draft, typed headline kept, include a client, DRAFT file name, owner-zone months');
} finally {
  await browser?.close();
  await server?.stop();
}
