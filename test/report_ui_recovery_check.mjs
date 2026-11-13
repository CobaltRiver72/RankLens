// Focused browser regressions for the Reports screen. All data and changes are throwaway.
// Run after npm run build: node test/report_ui_recovery_check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startThrowawayServer } from './lib/throwawayServer.mjs';
import { project, vault, seedStores } from './lib/baselineSeed.mjs';

const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
assert.ok(fs.existsSync(chrome), 'Chrome is required for the Reports browser regression check');
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'ranklens-reports-ui-'));
fs.mkdirSync(shots, { recursive: true });
let server, browser;
try {
  server = await startThrowawayServer({ beforeStart: seedStores });
  const p = project({ reportingClassification: { status: 'seo' } });
  const projects = [p, ...Array.from({ length: 35 }, (_, i) => project({ id: `c${i + 2}`, name: `Shop ${String(i + 2).padStart(2, '0')} with a longer client name`, reportingClassification: { status: 'seo' } }))];
  const seeded = await server.putVault({ ...vault(p), project: projects, reportAgency: [{ id: 'test-agency', name: 'Test Agency', accent: '#5846ed', createdAt: 1, updatedAt: 1 }] });
  assert.equal(seeded.status, 200);
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const built = await server.app('POST', `/api/reports/build?client=c1&month=${month}`, {});
  assert.equal(built.status, 200, JSON.stringify(built.body));

  browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--disable-gpu'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1600, height: 1000 });
  await browser.setCookie({ name: 'rl_session', value: server.cookie.split('=')[1], url: server.base });
  await page.evaluateOnNewDocument(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = ms => timeout(ms === 45_000 && window.fastReportTimeout ? 150 : ms);
  });

  let rosterFails = true, oneMode = 'fail';
  const packageReads = [];
  await page.setRequestInterception(true);
  const json = (request, body, status = 200) => request.respond({ status, contentType: 'application/json', body: JSON.stringify(body) });
  page.on('request', request => {
    void (async () => {
      const u = new URL(request.url());
      if (u.pathname === '/api/reports' && rosterFails) return json(request, { ok: false, message: 'Temporary list failure' }, 503);
      if (u.pathname === '/api/client-package' && u.searchParams.has('client')) {
        packageReads.push({ client: u.searchParams.get('client'), month: u.searchParams.get('month') });
        return json(request, { ok: true, packageName: `Package for ${u.searchParams.get('client')}`, effective: { reportType: 'full' }, warnings: Array.from({ length: 10 }, (_, i) => `Allowance ${i + 1} is not set.`) });
      }
      if (u.pathname === '/api/reports/one') {
        const mode = oneMode;
        if (mode === 'slow' || mode === 'timeout') await new Promise(resolve => setTimeout(resolve, 700));
        if (mode === 'fail') return json(request, { ok: false, message: 'Temporary report failure' }, 503);
        return json(request, { ok: true, report: u.searchParams.get('client') === 'c1' ? { ...built.body.report, month: u.searchParams.get('month') } : null });
      }
      return request.continue();
    })().catch(() => {}); // A navigation or cancelled read may close an intercepted request.
  });
  const text = () => page.$eval('main', el => el.innerText);
  const waitText = value => page.waitForFunction(t => document.querySelector('main')?.innerText.includes(t), {}, value);
  const clickText = value => page.evaluate(t => {
    const button = [...document.querySelectorAll('main button')].find(b => b.textContent.trim().startsWith(t));
    if (!button) throw new Error(`Missing button: ${t}`);
    button.click();
  }, value);
  const select = (label, value) => page.evaluate((label, value) => {
    const field = [...document.querySelectorAll('main label')].find(l => l.textContent.trim() === label);
    const el = document.getElementById(field.htmlFor);
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, label, value);
  const controlValue = label => page.evaluate(label => {
    const field = [...document.querySelectorAll('main label')].find(l => l.textContent.trim() === label);
    return document.getElementById(field.htmlFor).value;
  }, label);

  await page.goto(`${server.base}/?screen=reports`);
  await waitText("Couldn't load the reports");
  rosterFails = false;
  await clickText('Try again');
  await waitText('Pick a client');
  assert.equal(packageReads.length, 0, 'No package warning for an unrelated global client before a report is selected');
  assert.ok(!(await text()).includes('Loading reports'), 'An unselected preview is an empty state, not a skeleton');
  await page.screenshot({ path: path.join(shots, 'desktop-client-picker.png') });

  const list = await page.$eval('ul[aria-label="Clients"]', el => ({ client: el.clientHeight, scroll: el.scrollHeight }));
  assert.ok(list.scroll > list.client && list.client <= 650, '36 clients scroll within the list');
  await clickText('Demo Shop');
  await waitText("Couldn't open this report");
  await waitText('10 package details to review');
  assert.deepEqual(packageReads.at(-1), { client: 'c1', month });
  assert.equal(await page.$eval('main details', el => el.open), false, 'Package setup details start collapsed');
  oneMode = 'ok';
  await clickText('Try again');
  await page.waitForSelector('main iframe');
  assert.equal(await page.$eval('button[aria-current="true"]', el => el.textContent.includes('Demo Shop')), true);
  assert.ok(!(await text()).includes("Couldn't open this report"), 'Retry clears the old error');
  await page.screenshot({ path: path.join(shots, 'desktop-report.png') });

  // Keep the selected client while moving between reporting periods.
  const previous = await page.evaluate(month => {
    const field = [...document.querySelectorAll('main label')].find(l => l.textContent.trim() === 'Month');
    return [...document.getElementById(field.htmlFor).options].map(o => o.value).find(m => m < month);
  }, month);
  await select('Month', previous);
  await page.waitForSelector('main iframe');
  await page.waitForFunction(m => document.querySelector('main h2')?.textContent.includes('Demo Shop') && [...document.querySelectorAll('main label')].some(l => l.textContent === 'Month' && document.getElementById(l.htmlFor).value === m), {}, previous);
  await waitText('10 package details to review');
  assert.deepEqual(packageReads.at(-1), { client: 'c1', month: previous });

  // A timeout leaves a recoverable error; accelerating the read deadline keeps the check fast.
  await page.evaluate(() => { window.fastReportTimeout = true; });
  oneMode = 'timeout';
  await select('Month', month);
  await waitText('Opening Demo Shop');
  await waitText("Couldn't open this report");
  await page.screenshot({ path: path.join(shots, 'recoverable-timeout.png') });
  await page.evaluate(() => { window.fastReportTimeout = false; });
  oneMode = 'ok';
  await clickText('Try again');
  await page.waitForSelector('main iframe');

  // Cancelling a client read must prevent its late response replacing the next client.
  await clickText('Shop 02');
  await waitText('No ');
  oneMode = 'slow';
  await clickText('Demo Shop');
  await waitText('Opening Demo Shop');
  oneMode = 'ok';
  await clickText('Shop 02');
  await waitText('has been built yet');
  await new Promise(resolve => setTimeout(resolve, 800));
  assert.equal(await page.$('main iframe'), null, 'Late report response cannot overwrite a different selected client');
  assert.ok((await text()).includes('Shop 02'));
  await clickText('Demo Shop');
  await page.waitForSelector('main iframe');

  // Tabs and brand changes must protect the same edits as client and month changes.
  await page.evaluate(() => {
    const summary = [...document.querySelectorAll('main summary')].find(el => el.textContent.startsWith('Edit the headline'));
    summary.click();
  });
  await page.type('input[aria-label="Headline line 1"]', ' Changed draft text.');
  await waitText('Unsaved changes');
  await waitText("You have edits that aren't saved");
  let prompts = 0;
  const dismiss = async dialog => { prompts++; await dialog.dismiss(); };
  page.on('dialog', dismiss);
  await clickText('Settings');
  assert.equal(await page.$eval('[role="tab"][aria-selected="true"]', el => el.textContent), 'Monthly');
  await select('Month', previous);
  assert.equal(await controlValue('Month'), month);
  await select('Brand', 'test-agency');
  assert.equal(await controlValue('Brand'), 'sp');
  assert.equal(prompts, 3, 'Tabs, periods and brand changes each ask before discarding edits');
  await clickText('Undo my edits');
  await waitText('No changes');
  page.off('dialog', dismiss);

  // Check the sidebar breakpoint and narrower screens, including the report action row.
  for (const width of [1280, 1024, 390]) {
    await page.setViewport({ width, height: 844 });
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('main, main *')) {
        if (el.scrollTop) el.scrollTop = 0;
      }
    });
    const overflow = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: innerWidth, main: document.querySelector('main').scrollWidth, width: document.querySelector('main').clientWidth }));
    assert.ok(overflow.page <= overflow.viewport && overflow.main <= overflow.width, JSON.stringify(overflow));
    await page.screenshot({ path: path.join(shots, `report-${width}.png`) });
  }
  // Mobile uses a compact picker; the long roster never sits above the preview.
  assert.equal(await controlValue('Client'), 'c1');
  assert.equal(await page.$eval('ul[aria-label="Clients"]', el => getComputedStyle(el).display), 'none');
  await page.type('input[aria-label="Find a client"]', 'no matching client');
  await waitText('No client matches');
  await clickText('Clear search');
  assert.equal(await page.$eval('input[aria-label="Find a client"]', el => el.value), '');
  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log(`report_ui_recovery_check PASS: roster and preview retry, timeout, stale-read cancellation, client/month continuity, scoped collapsed warnings, edit guards, bounded roster, search recovery, desktop/mobile layout. Screenshots: ${shots}`);
} finally {
  await browser?.close();
  await server?.stop();
}
