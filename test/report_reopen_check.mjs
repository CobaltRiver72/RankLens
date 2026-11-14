import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { openReportStore, Locked } from '../server/reportStore.mjs';
import { createReportService } from '../server/reportService.mjs';
import { reportOwnerSession } from '../server/reportOwnerSession.mjs';
import { issueCookie } from '../server/auth.mjs';
import { draftReportHtml } from '../server/reportPdf.mjs';
import { buildReport } from '../src/lib/report/monthly.ts';
import { createSlackTools, BOT_TOOLS } from '../server/slackTools.mjs';
import { openSlackStore } from '../server/slackStore.mjs';
import { startThrowawayServer } from './lib/throwawayServer.mjs';

const ok = message => console.log(`  ✓ ${message}`);
const client = 'reopen-shop', month = '2026-10';
const project = { id: client, name: 'Reopen Test Shop', domain: 'reopen.invalid', reportingClassification: { status: 'seo' } };
const report = () => buildReport({ client: project, month, today: '2026-11-13', gsc: null, work: [], links: [], prReleases: [], syndication: [], issues: [] });
const openStore = async () => { const opened = await openReportStore(':memory:'); assert.ok(opened.ok, opened.reason); return opened.store; };
const seed = (store, html = '<html><head><title>Old</title></head><body>Approved original</body></html>') => {
  store.saveDraft({ client, month, report: report(), html, preparedBy: 'Report preparer', headlineEdit: ['Saved headline'], now: 100 });
  return store.approve({ client, month, by: 'Kalraj', now: 200 });
};

// Exact saved bytes, append-only history, idempotent retries, current-token authority and rollback.
{
  const store = await openStore();
  try {
    const approved = seed(store), token = approved.shareToken;
    const reopened = store.reopen({ client, month, by: 'Kalraj', now: 300 });
    assert.deepEqual([reopened.status, reopened.approvedAt, reopened.approvedBy, reopened.shareToken], ['draft', null, null, token]);
    assert.equal(store.byToken(token).html, approved.html);
    assert.deepEqual(reopened.report, approved.report);
    assert.deepEqual(reopened.headlineEdit, approved.headlineEdit);
    const [version] = store.history(client, month);
    assert.deepEqual([version.approvedAt, version.approvedBy, version.preparedBy, version.reopenedAt, version.reopenedBy], [200, 'Kalraj', 'Report preparer', 300, 'Kalraj']);
    const raw = store.db.prepare('SELECT * FROM client_report_history').get();
    assert.deepEqual([raw.html, raw.report, raw.share_token], [approved.html, JSON.stringify(approved.report), token]);
    store.reopen({ client, month, now: 301 });
    assert.equal(store.history(client, month).length, 1, 'retry must not archive a draft');
    assert.throws(() => store.db.exec('DELETE FROM client_report_history'), /never deleted/);
    assert.throws(() => store.db.exec("UPDATE client_report_history SET html = 'changed'"), /frozen/);
    store.saveDraft({ client, month, report: report(), html: '<p>Never expose this draft</p>', now: 400 });
    assert.equal(store.byToken(token).html, approved.html, 'draft bytes never leave through the token');
    const next = store.approve({ client, month, now: 500 });
    assert.equal(next.shareToken, token);
    assert.equal(store.byToken(token).html, next.html);
    store.reopen({ client, month, by: 'Kalraj', now: 600 });
    assert.deepEqual(store.history(client, month).map(v => [v.approvedAt, v.reopenedAt]), [[200, 300], [500, 600]]);
    assert.equal(store.version(client, month, version.id).html, approved.html);
    assert.equal(store.version('another-client', month, version.id), null);
    const fresh = store.setShare({ client, month, on: true }).shareToken;
    assert.equal(store.byToken(token), null, 'history must not revive a rotated token');
    assert.equal(store.byToken(fresh).html, next.html);
    store.setShare({ client, month, on: false });
    assert.equal(store.byToken(fresh), null);
    assert.equal(store.approve({ client, month, now: 700 }).shareToken, null, 'reapproval keeps revocation');
    assert.equal(store.history(client, month).length, 2);
    // Failure after the archive insert must roll the whole operation back.
    store.db.exec("CREATE TRIGGER test_reopen_failure BEFORE UPDATE ON client_report BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    assert.throws(() => store.reopen({ client, month }), /test failure/);
    assert.equal(store.get(client, month).status, 'approved');
    assert.equal(store.history(client, month).length, 2);
    store.db.exec('DROP TRIGGER test_reopen_failure');
    store.saveDraft({ client: 'new-draft', month, report: report(), html: 'Only a draft' });
    const forged = 'x'.repeat(32);
    store.db.prepare('UPDATE client_report SET share_token = ? WHERE client = ?').run(forged, 'new-draft');
    assert.equal(store.byToken(forged), null, 'even a draft with a token cannot serve without an approval');
    assert.equal(store.setShare({ client: 'new-draft', month, on: true }), null);
    for (const kind of ['since', 'year']) {
      const draft = store[kind].saveDraft({ client, baselineId: 1, asOf: month, report: {}, html: kind });
      const page = store[kind].approve({ id: draft.id });
      assert.equal(store.byToken(page.shareToken).html, kind);
      assert.equal(store[kind].get(page.id).status, 'approved');
      assert.equal(store[kind].reopen, undefined);
    }
    ok('atomic reopen, exact approval history, two ordered versions, no delete/update, stable links, rotation/revocation and period-report isolation');
  } finally { store.close(); }
}

// Real signature/epoch validation, app-only gate, normal draft editing and readiness rules.
{
  const store = await openStore(), secret = 'throwaway-secret', epoch = 7;
  const headers = { cookie: issueCookie(secret, epoch).split(';')[0], 'sec-fetch-site': 'same-origin' };
  let clock = Date.parse('2026-11-13T12:00:00Z');
  const service = createReportService({ store, vault: { read: async () => ({ tables: { project: [project] } }) },
    ownerSession: req => reportOwnerSession(req, secret, epoch, 'https://ranklens.test'),
    buildFor: async () => report(), now: () => clock, available: async () => ({ rankings: [], grid: [] }),
    sendJson(res, status, body) { res.status = status; res.body = body; }, log: { warn() {} } });
  const call = async (route, body, h = headers, query = '') => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = body === undefined ? 'GET' : 'POST'; req.headers = h;
    const res = {}; await service.handle(req, res, new URL(`http://test/api/reports/${route}?client=${client}&month=${month}${query}`)); return res;
  };
  try {
    const frozen = seed(store);
    const neverReopened = await call('one');
    assert.equal(neverReopened.body.report.html, frozen.html, 'approved read remains frozen before any reopen');
    store.custom.savePrefs({ client, prefs: { order: ['search', 'rankings'], hide: ['marketShare'] } });
    assert.equal((await call('one')).body.report.html, frozen.html, 'new defaults never redraw an approval');
    ok('approved read remains frozen for a report that was never reopened');
    for (const h of [{}, { 'sec-fetch-site': 'same-origin' }, { ...headers, cookie: 'rl_session=forged' }, { ...headers, cookie: issueCookie(secret, epoch - 1).split(';')[0] }, { cookie: headers.cookie }, { ...headers, authorization: 'Bearer test' }, { ...headers, 'x-ranklens-internal': 'test' }, { ...headers, 'x-companion-token': 'test' }, { ...headers, 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await call('reopen', { confirm: true }, h)).status, 403);
      assert.equal(store.get(client, month).status, 'approved');
    }
    assert.equal((await call('reopen', {})).status, 409);
    assert.equal(store.history(client, month).length, 0);
    assert.equal((await call('reopen', { confirm: true })).status, 200);
    assert.equal((await service.shared(frozen.shareToken)).html, frozen.html);
    assert.equal((await call('version', undefined, headers, `&id=${store.history(client, month)[0].id}`)).body.version.html, frozen.html);
    assert.equal((await call('version', undefined, headers, '&id=999')).status, 404);
    assert.equal((await call('build', {})).status, 200);
    assert.equal((await call('headline', { lines: ['The owner updated this draft.'] })).status, 200);
    assert.equal((await call('edits', { patch: { order: ['rankings', 'search'], hide: ['marketShare'], notes: { rankings: 'A saved owner note.' } } })).status, 200);
    const edited = store.get(client, month, { body: true });
    assert.match(edited.html, /The owner updated this draft/);
    assert.equal(store.custom.edits(client, month).edits.notes.rankings.text, 'A saved owner note.');
    assert.equal((await service.layoutRead({ clientId: client, month })).locked, false);
    assert.equal((await call('one')).body.report.status, 'draft');
    assert.equal((await call('one')).body.report.approvedVersions.length, 1);
    assert.equal((await service.shared(frozen.shareToken)).html, frozen.html);
    // A real invalid measurement, not just a manually assigned readiness flag.
    const invalid = { ...edited.report, work: { ...edited.report.work, total: 999 } };
    store.rerender({ client, month, report: invalid, html: edited.html });
    assert.equal((await call('approve', { confirm: true })).status, 422);
    assert.equal((await call('approve', { confirm: true })).body.code, 'report-invalid');
    assert.equal(store.get(client, month).status, 'draft');
    assert.equal((await service.shared(frozen.shareToken)).html, frozen.html);
    store.rerender({ client, month, report: edited.report, html: edited.html });
    clock += 1000;
    const approved = await call('approve', { confirm: true });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.report.share.token, frozen.shareToken);
    assert.equal((await service.shared(frozen.shareToken)).html, approved.body.report.html);
    await assert.rejects(service.build({ clientId: client, month }), Locked);
    clock += 1000; await call('reopen', { confirm: true });
    await call('headline', { lines: ['Second revised draft.'] });
    clock += 1000; assert.equal((await call('approve', { confirm: true })).status, 200);
    assert.equal(store.history(client, month).length, 2);
    ok('signed owner session only, explicit confirmation, history reads, rebuild/headline/order/hide/edit after reopen, invalid approval still refused, two review cycles');
  } finally { store.close(); }
}

// HTTP /r response equality, actual MCP registry/readers, Slack read and draft PDF selection.
const password = 'reopen throwaway check';
const server = await startThrowawayServer({ password, env: { RANKLENS_REPORTS: '0' }, beforeStart: async dir => {
  const opened = await openReportStore(path.join(dir, 'reports', 'reports.sqlite'));
  assert.ok(opened.ok, opened.reason); seed(opened.store); opened.store.close();
} });
try {
  assert.equal((await server.putVault({ project: [project], trackedKeyword: [] })).status, 200);
  const route = name => `/api/reports/${name}?client=${client}&month=${month}`;
  const original = (await server.app('GET', route('one'))).body.report;
  const publicBefore = await (await fetch(server.base + original.share.path)).text();
  assert.equal((await fetch(server.base + route('reopen'), { method: 'POST' })).status, 401);
  assert.equal((await server.v1('test-api-token', 'POST', route('reopen'), { confirm: true })).status, 401);
  const mcpRequest = await fetch(server.base + route('reopen'), { method: 'POST', headers: { cookie: server.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
  assert.equal(mcpRequest.status, 403, 'an MCP-style cookie request has no browser metadata');
  assert.equal((await server.app('POST', route('reopen'), { confirm: true })).status, 200);
  await server.app('POST', route('headline'), { lines: ['Current draft only.'] });
  assert.equal(await (await fetch(server.base + original.share.path)).text(), publicBefore, 'HTTP response stays byte for byte');
  const current = (await server.app('GET', route('one'))).body.report;
  assert.match(current.html, /Current draft only/);
  assert.doesNotMatch(publicBefore, /Current draft only/);
  const history = current.approvedVersions;
  assert.equal((await fetch(server.base + route('version') + `&id=${history[0].id}`)).status, 401);

  process.env.RANKLENS_URL = server.base; process.env.RANKLENS_PASSWORD = password;
  const { server: mcp } = await import('../mcp/server.mjs');
  const { Client } = await import('../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js');
  const { InMemoryTransport } = await import('../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js');
  const [a, b] = InMemoryTransport.createLinkedPair(); await mcp.connect(a);
  const reader = new Client({ name: 'reopen-check', version: '1' }); await reader.connect(b);
  try {
    const names = (await reader.listTools()).tools.map(t => t.name);
    assert.ok(!names.some(n => /reopen.*report|report.*reopen/.test(n)), 'no MCP reopen tool');
    for (const name of ['client_report', 'client_reports', 'report_layout']) {
      const result = await reader.callTool({ name, arguments: { month, ...(name === 'client_reports' ? {} : { project: client }), ...(name === 'client_report' ? { includeHtml: false } : {}) } });
      assert.ok(!result.isError, JSON.stringify(result));
      const value = JSON.parse(result.content[0].text), row = name === 'client_reports' ? value.reports[0] : value;
      assert.equal(row.status, 'draft'); assert.equal(row.approvedVersions.length, 1);
      assert.ok(row.approvedVersions[0].approvedAt); assert.ok(row.approvedVersions[0].reopenedAt);
      assert.equal(row.share, undefined, 'no private token leaked by readers');
    }
  } finally { await reader.close(); await mcp.close(); }
  const slack = (await openSlackStore(':memory:')).store;
  try {
    const tools = createSlackTools({ handlers: new Map(), store: slack, listClients: async () => [project], readReport: async () => current, now: () => Date.parse('2026-11-13'), reportPdf: async () => ({ bytes: Buffer.from('%PDF-fake'), stored: current }) });
    assert.ok(!BOT_TOOLS.some(t => /reopen/i.test(t.name)), 'no Slack reopen tool');
    const read = JSON.parse((await tools.run('monthly_report', { project: client, month }, { isOwner: true })).text).report;
    assert.equal(read.status, 'draft'); assert.equal(read.approvedAt, null);
    assert.equal(read.approvedVersions[0].approvedAt, new Date(history[0].approvedAt).toISOString());
    assert.equal(read.approvedVersions[0].reopenedAt, new Date(history[0].reopenedAt).toISOString());
    assert.equal(read.link, null, 'draft reader must not label the old approval as this draft');
    // 2026-11-13 (e70d390): the OWNER alone is given a reopened (unapproved) draft's PDF, named DRAFT-... with a comment saying it is a draft; anyone else gets one short line and no file.
    let file;
    const pdf = JSON.parse((await tools.run('report_pdf', { project: client, month }, { text:'Send the October report PDF',fromName:'Kalraj',fromSlackId:'U_OWNER',isOwner:true,uploadFile: async value => { file = value; } })).text);
    // 2026-11-13 (Kalraj): an owner gets the DRAFT PDF wherever they ask, channel or DM; the team never does (checked below).
    assert.equal(pdf.status, 'draft', JSON.stringify(pdf)); assert.equal(pdf.approvedVersions.length, 1);
    await tools.jobs().idle(); // jobs v1: the PDF is a job; the reply is at once and the file follows
    assert.match(file?.filename ?? '', /^DRAFT-/, 'owner in a channel gets the DRAFT-named PDF');
    file = undefined;
    const dm = JSON.parse((await tools.run('report_pdf', { project: client, month }, { text:'Send the October report PDF',fromName:'Kalraj',fromSlackId:'U_OWNER',isOwner:true,isDm:true,uploadFile: async value => { file = value; } })).text);
    assert.equal(dm.queued, true, JSON.stringify(dm)); assert.equal(dm.status, 'draft'); assert.equal(dm.approvedVersions.length, 1);
    await tools.jobs().idle();
    assert.ok(file, 'the owner gets the draft PDF in a direct message');
    assert.match(file.filename, /^DRAFT-.*\.pdf$/, 'the file name says DRAFT'); assert.equal(dm.filename, file.filename);
    assert.match(file.comment, /DRAFT, not approved/, 'the Slack comment says it is a draft');
    let teamFile;
    const team = JSON.parse((await tools.run('report_pdf', { project: client, month }, { text:'Send the October report PDF',fromName:'Teammate',fromSlackId:'U_TEAM',isOwner:false,isDm:true,uploadFile: async value => { teamFile = value; } })).text);
    assert.equal(teamFile, undefined, 'a reopened unapproved draft is never uploaded to a non-owner');
    assert.equal(team.sent, false); assert.equal(team.status, 'draft'); assert.match(team.exactReply, /isn't approved yet/); assert.doesNotMatch(team.exactReply, /Readiness/);
    const noFlag = JSON.parse((await tools.run('report_pdf', { project: client, month }, { text:'Send the October report PDF',fromName:'Teammate',fromSlackId:'U_TEAM',uploadFile: async value => { teamFile = value; } })).text);
    assert.equal(teamFile, undefined, 'no isOwner flag means no draft PDF'); assert.equal(noFlag.sent, false);
  } finally { slack.close(); }
  assert.match(draftReportHtml(current.html), /data-report-draft[^>]*>DRAFT<\/div>/);
  // Real PDF maker must print the current draft, not the history. No external upload.
  const pdfResponse = await fetch(server.base + route('pdf'), { headers: { cookie: server.cookie } });
  assert.equal(pdfResponse.status, 200, pdfResponse.status === 200 ? '' : await pdfResponse.text());
  assert.match(pdfResponse.headers.get('content-disposition'), /-draft\.pdf/);
  assert.equal(Buffer.from(await pdfResponse.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const reapproved = await server.app('POST', route('approve'), { confirm: true });
  assert.equal(reapproved.status, 200, JSON.stringify(reapproved.body));
  assert.equal(reapproved.body.report.share.token, original.share.token);
  const publicAfter = await (await fetch(server.base + original.share.path)).text();
  assert.notEqual(publicAfter, publicBefore); assert.match(publicAfter, /Current draft only/);
  await server.app('POST', route('reopen'), { confirm: true });
  const rotated = (await server.app('POST', route('share'), { action: 'new' })).body.report.share.path;
  assert.equal((await fetch(server.base + original.share.path)).status, 404);
  assert.equal(await (await fetch(server.base + rotated)).text(), publicAfter);
  await server.app('POST', route('share'), { action: 'revoke' });
  assert.equal((await fetch(server.base + rotated)).status, 404);
  await server.app('POST', route('approve'), { confirm: true });
  assert.equal((await server.app('GET', route('one'))).body.report.share, null);
  ok('HTTP approval bytes preserved and replaced with same token, app-only access, MCP/Slack truthful reads with dates, no reopen tools, current draft PDF, rotated/revoked links stay off');
} finally { await server.stop(); }
// Keep UI wording and history action tied to the tested endpoints.
const ui = fs.readFileSync(new URL('../src/views/Reports.tsx', import.meta.url), 'utf8');
assert.match(ui, /Reopen this report\?/); assert.match(ui, /client's link keeps showing the approved version/); assert.match(ui, /Open read-only/);
console.log('report_reopen_check: all passed');
process.exit(0);
