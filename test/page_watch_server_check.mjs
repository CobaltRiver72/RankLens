// The page watch's routes through a real server on throwaway state: nothing real is fetched (the client's site is a name that does
// not exist, so a read fails and is recorded as a failed read). Run: node test/page_watch_server_check.mjs
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const srv = await startThrowawayServer({ env: { RANKLENS_PAGE_WATCH: "0" } });
try {
  const P = { id: "p-watch", name: "Watch Test Detailing", client: "pw-test.invalid", createdAt: 1, updatedAt: 1 };
  const tk = { id: `${P.id}|ceramic coating`, projectId: P.id, query: "ceramic coating", status: "active", addedAt: 1, updatedAt: 1, pageUrl: "https://pw-test.invalid/ceramic-coating/" };
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: [tk], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  for (let i = 0; i < 100 && !/page watch store on/.test(srv.log()); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(srv.log(), /page watch store on; weekly reads off \(RANKLENS_PAGE_WATCH=0\)/, "the store is up, the timer off");

  assert.equal((await fetch(`${srv.base}/api/watch/status`)).status, 401, "signed out: 401");
  const st = await srv.app("GET", "/api/watch/status");
  assert.equal(st.status, 200);
  assert.equal(st.body.running, false);
  assert.equal((await srv.app("GET", "/api/watch/changes")).status, 400, "a client is needed");
  assert.deepEqual((await srv.app("GET", "/api/watch/changes?client=p-watch")).body.changes, []);
  assert.deepEqual((await srv.app("GET", "/api/watch/pages?client=p-watch")).body.pages, []);
  assert.equal((await srv.app("POST", "/api/watch/run?client=p-watch")).status, 400, "running needs confirm");

  const run = await srv.app("POST", "/api/watch/run?client=p-watch&confirm=run");
  assert.equal(run.status, 202);
  let pages;
  for (let i = 0; i < 150; i++) {
    pages = (await srv.app("GET", "/api/watch/pages?client=p-watch")).body.pages;
    if (pages.length && !(await srv.app("GET", "/api/watch/status")).body.running) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(pages.length, 1, "the client's target page was tried");
  assert.equal(pages[0].url, "https://pw-test.invalid/ceramic-coating/");
  assert.ok(pages[0].attempt.error, "it could not be read here, and says why");
  assert.equal(pages[0].good, null);
  const st2 = await srv.app("GET", "/api/watch/status");
  assert.equal(st2.body.lastRun.failed, 1);
  assert.equal(st2.body.store.snapshots, 1);
  // A second "check now" within hours fetches nothing more.
  await srv.app("POST", "/api/watch/run?client=p-watch&confirm=run");
  await new Promise((r) => setTimeout(r, 600));
  assert.equal((await srv.app("GET", "/api/watch/status")).body.store.snapshots, 1, "check now never means twice within hours");
  console.log("  ✓ /api/watch: status, changes and pages need a client, 'check now' needs confirm, a page that cannot be read is recorded once");
} finally {
  await srv.stop();
}
console.log("page_watch_server_check: passed");
process.exit(0);
