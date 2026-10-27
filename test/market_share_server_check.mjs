// Share of market on the server (docs/MARKET-PLAN.md): the snapshot store (frozen when final, never deleted), the service that takes them (this month "so far", a
// finished month frozen, earlier months rebuilt from stored data only, a month that cannot be rebuilt says so), the report build that reads them, and the owner's
// "hide this part" toggle. The overview is a stub: no store, no network and nothing is ever spent.
// Run: node test/market_share_server_check.mjs        (a .ts import: TSX_TSCONFIG_PATH=./tsconfig.app.json node --import tsx works too; plain node 22 strips types)
import assert from "node:assert/strict";
import fs from "node:fs";
import { openReportStore, Locked } from "../server/reportStore.mjs";
import { createReportService } from "../server/reportService.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures/market-overview.json", import.meta.url), "utf8"));
const rejects = async (fn, status) => assert.rejects(Promise.resolve().then(fn), (e) => e.status === status, `expected ${status}`);

const realFetch = globalThis.fetch;
globalThis.fetch = () => {
  throw new Error("nothing here may touch the network");
};

try {
  // --- the store ---
  {
    const { store } = await openReportStore(":memory:");
    const snap = (kind, n = 1) => ({ v: 1, kind, markets: [], n });
    const a = store.marketShare.save({ client: "c1", month: "2026-10", kind: "sofar", snapshot: snap("sofar", 1), now: 100 });
    assert.equal(a.written, true);
    assert.equal(store.marketShare.save({ client: "c1", month: "2026-10", kind: "sofar", snapshot: snap("sofar", 2), now: 200 }).share.snapshot.n, 2, "a month running is replaced as it goes");
    assert.equal(store.marketShare.save({ client: "c1", month: "2026-10", kind: "unavailable", snapshot: snap("unavailable", 9), now: 300 }).written, false, "an unavailable reading never replaces a sofar one");
    const f = store.marketShare.save({ client: "c1", month: "2026-10", kind: "final", snapshot: snap("final", 3), now: 400 });
    assert.deepEqual([f.written, f.share.kind, f.share.snapshot.n], [true, "final", 3]);
    const again = store.marketShare.save({ client: "c1", month: "2026-10", kind: "final", snapshot: snap("final", 4), now: 500 });
    assert.deepEqual([again.written, again.share.snapshot.n, again.share.takenAt], [false, 3, 400], "a final month is frozen for good");
    assert.throws(() => store.db.exec("UPDATE market_share SET snapshot = '{}' WHERE client = 'c1'"), /frozen/, "…even to a direct write");
    assert.throws(() => store.db.exec("DELETE FROM market_share"), /never deleted/, "nothing is ever deleted");
    store.marketShare.save({ client: "c1", month: "2026-08", kind: "unavailable", snapshot: snap("unavailable"), now: 1 });
    assert.equal(store.marketShare.save({ client: "c1", month: "2026-08", kind: "final", snapshot: snap("final", 5), now: 2 }).share.kind, "final", "an unavailable month can still be rebuilt later");
    assert.deepEqual(store.marketShare.months("c1").map((m) => [m.month, m.kind]), [["2026-10", "final"], ["2026-08", "final"]]);
    ok("store: sofar is replaced, final is frozen (also against a direct UPDATE) and nothing can be deleted; keyed client + month");
  }

  // --- the service ---
  const { store } = await openReportStore(":memory:");
  let clock = Date.UTC(2026, 9, 27, 12); // 27 Oct 2026
  const asked = [];
  const stored = (n) => structuredClone(n);
  // The stub overview: October (running) and September are readable; August and earlier have nothing stored; c3 breaks.
  const overviewAt = async (clientId, at) => {
    asked.push([clientId, at == null ? "now" : new Date(at).toISOString().slice(0, 10)]);
    if (clientId === "c3") throw new Error("the market store is down");
    if (at != null && at < Date.UTC(2026, 8, 1)) return { ...stored(FIX), markets: [], competitors: [], asOf: new Date(at).toISOString() };
    return { ...stored(FIX), client: { id: clientId, name: clientId }, asOf: new Date(at ?? clock).toISOString() };
  };
  const projects = [{ id: "c1", name: "Alpha" }, { id: "c3", name: "Broken" }, { id: "c4", name: "Gone", trashedAt: 1 }];
  const builds = [];
  const svc = createReportService({ liveTtlMs: 0,
    store,
    vault: { read: async () => ({ tables: { project: projects } }) },
    overviewAt,
    buildFor: async (p, month, o) => {
      builds.push({ id: p.id, month, share: o.share, hidden: o.hidden });
      return { client: { id: p.id, name: p.name }, month, monthLabel: month, headline: [`${p.name} headline`], search: null, work: { total: 0, byArea: [] }, links: null, pr: null, issues: { open: 0, openHighOrCritical: 0 }, ai: null, rankings: null, workGroups: [], didItWork: [], market: [], next: { month: "x", monthLabel: "x", items: [], more: 0 }, notes: [], ...(o.hidden?.length ? { hidden: o.hidden } : {}) };
    },
    sendJson: () => {},
    now: () => clock,
    log: { warn() {} },
  });

  {
    const r = await svc.shareRead({ clientId: "c1", month: "" });
    assert.equal(r.month, "2026-10");
    assert.equal(r.kind, "sofar", "the month running is 'so far'");
    assert.equal(r.snapshot.markets.length, FIX.markets.length);
    assert.equal(r.view.against, null, "no September yet: the first month");
    assert.deepEqual(asked, [["c1", "now"]]);
    await rejects(() => svc.shareRead({ clientId: "c1", month: "2026-11" }), 400);
    await rejects(() => svc.shareRead({ clientId: "nope", month: "" }), 404);
    // a past month that was never stored is only read, never rebuilt by a GET
    const past = await svc.shareRead({ clientId: "c1", month: "2026-09" });
    assert.deepEqual([past.stored, past.snapshot], [false, null]);
    assert.equal(asked.length, 1, "reading a past month asks the overview for nothing");
    ok("service: the month running is taken on first read as 'so far'; a past month is only read (a GET never rebuilds it); a missing client is 404");
  }

  {
    // Run: this month is re-read only when older than a day; every missing earlier month is rebuilt from stored data; a month with nothing says so.
    asked.length = 0;
    const run = await svc.shareRun({ clientId: "c1", months: 4 });
    assert.deepEqual(run, { taken: 4, kept: 1 }, "Oct kept (read just now); Sep, Aug, Jul, Jun taken");
    const sep = store.marketShare.get("c1", "2026-09");
    assert.equal(sep.kind, "final");
    assert.equal(sep.snapshot.backfilled, true, "marked: rebuilt later from stored data");
    assert.equal(sep.snapshot.asOf, "2026-09-30T23:59:59.999Z", "as of the month's last moment");
    const aug = store.marketShare.get("c1", "2026-08");
    assert.equal(aug.kind, "unavailable", "nothing stored for August: it says so");
    assert.match(aug.snapshot.note, /no tracked searches|two or more places/i);
    assert.ok(asked.every(([, at]) => at === "now" || /^2026-0\d-\d\d$/.test(at)), "only reads of stored data");
    // taking it again changes nothing (final stays, unavailable is kept)
    asked.length = 0;
    assert.deepEqual(await svc.shareRun({ clientId: "c1", months: 4 }), { taken: 0, kept: 5 });
    assert.equal(asked.length, 0);
    const r = await svc.shareRead({ clientId: "c1", month: "" });
    assert.equal(r.view.against.month, "2026-09", "October is now compared with September");
    assert.equal(r.view.markets[0].move, "same");
    ok("run: earlier months are rebuilt from stored data (marked backfilled, as of the month's end); a month with nothing is stored as unavailable with the reason; a second run changes nothing");
  }

  {
    // A month running that ends: the "sofar" taken in its last days is promoted to the month's final, as it was read.
    clock = Date.UTC(2026, 9, 31, 20);
    await svc.shareRun({ clientId: "c1", months: 1 }); // re-reads October (older than a day)
    assert.equal(store.marketShare.get("c1", "2026-10").kind, "sofar");
    const takenAt = store.marketShare.get("c1", "2026-10").takenAt;
    clock = Date.UTC(2026, 10, 2, 9);
    asked.length = 0;
    await svc.shareRun({ clientId: "c1", months: 1 });
    const oct = store.marketShare.get("c1", "2026-10");
    assert.deepEqual([oct.kind, oct.takenAt, oct.snapshot.kind, !!oct.snapshot.backfilled], ["final", takenAt, "final", false], "frozen as it was read at the end, not rebuilt");
    assert.ok(!asked.some(([, at]) => at === "2026-10-31"), "no rebuild when the end-of-month reading exists");
    assert.ok(store.marketShare.get("c1", "2026-11"), "and November's 'so far' starts");
    ok("month end: the last 'so far' of the month becomes its frozen final, as read (not rebuilt); the next month starts");
  }

  {
    // The background pass: every active client, one that breaks does not stop the rest, a trashed client is skipped, nothing is ever bought.
    const t = await svc.shareTick();
    assert.equal(t.clients, 2, "c1 and c3 are read; the trashed c4 is not");
    assert.equal(t.failed, 0, "a client whose overview throws is stored as unavailable with the reason, not a failure");
    assert.equal(store.marketShare.get("c3", "2026-11").kind, "unavailable");
    assert.match(store.marketShare.get("c3", "2026-11").snapshot.note, /market store is down/);
    assert.equal(store.marketShare.get("c4", "2026-11"), null, "a trashed client is skipped");
    ok("tick: every active client; one that cannot be read says so and does not stop the others; a trashed client is skipped");
  }

  {
    // The report build reads the snapshots of the month and the month before, and the owner's hidden parts survive a rebuild.
    clock = Date.UTC(2026, 10, 5, 12);
    builds.length = 0;
    const d = await svc.build({ clientId: "c1", month: "2026-10" });
    assert.equal(builds[0].share.now.month, "2026-10");
    assert.equal(builds[0].share.now.kind, "final");
    assert.equal(builds[0].share.before.month, "2026-09");
    assert.deepEqual(builds[0].hidden, []);
    const hid = await svc.setSection({ clientId: "c1", month: "2026-10", section: "marketShare", hidden: true });
    assert.deepEqual(builds.at(-1).hidden, ["marketShare"]);
    assert.deepEqual(hid.report.hidden, ["marketShare"]);
    await svc.build({ clientId: "c1", month: "2026-10" });
    assert.deepEqual(builds.at(-1).hidden, ["marketShare"], "a rebuild keeps what the owner took out");
    const back = await svc.setSection({ clientId: "c1", month: "2026-10", section: "marketShare", hidden: false });
    assert.equal(back.report.hidden, undefined);
    await rejects(() => svc.setSection({ clientId: "c1", month: "2026-10", section: "rankings", hidden: true }), 400);
    await rejects(() => svc.setSection({ clientId: "c1", month: "2026-09", section: "marketShare", hidden: true }), 404);
    // approving locks it: the section can no longer be toggled
    store.approve({ client: "c1", month: "2026-10", by: "owner", now: clock });
    await assert.rejects(() => svc.setSection({ clientId: "c1", month: "2026-10", section: "marketShare", hidden: true }), Locked);
    void d;
    ok("report build: reads the month's and last month's snapshots; the owner can hide the part, a rebuild keeps it hidden, an approved report is locked; only the share part can be hidden");
  }
} finally {
  globalThis.fetch = realFetch;
}
console.log("market share server: all checks passed");
