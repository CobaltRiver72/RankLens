// Bug hunt, the client's own links fetched through an API (src/lib/backlinks/apiImport.ts): when the fetch was PAID and the save in the
// browser then throws, the person must hear "bought but not saved" and the rows must survive for a free retry, never "Not fetched".
// There is no IndexedDB in node, so the browser save (commitParsedBacklinks → Dexie) throws, as a full disk or a blocked database would.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_links_bought.mjs
import assert from "node:assert/strict";
import { BoughtNotSavedError, importOwnFromApi, saveFetchedOwn } from "../src/lib/backlinks/apiImport.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const fetchedBody = { ok: true, rows: [{ sourceUrl: "https://dir.example/a", sourceDomain: "dir.example", targetUrl: "https://client.example/", anchor: "Client" }, { sourceUrl: "https://news.example/b", targetUrl: "https://client.example/x" }], total: 2, pages: 1, stopped: null, report: "backlinks", spent: { dataforseoUsd: 0.0241 }, estimate: { rows: 1000, label: "x" } };
let fetches = 0;
globalThis.fetch = async () => (fetches++, { ok: true, status: 200, json: async () => fetchedBody });

let caught = null;
try {
  await importOwnFromApi("p1", "client.example", "dataforseo", false, 1000);
} catch (e) {
  caught = e;
}
assert.ok(caught instanceof BoughtNotSavedError, "a save that fails after paying is its own error, not a plain one the UI words as 'Not fetched'");
assert.match(caught.message, /2 links were bought but not saved/);
assert.equal(caught.fetched.rows.length, 2, "the paid rows travel with the error so the retry does not fetch again");
assert.equal(caught.target, "client.example");
assert.equal(caught.source, "dataforseo");
assert.equal(fetches, 1);
// The retry saves from memory: no second request to the server (which would buy the links again).
await assert.rejects(saveFetchedOwn("p1", caught.target, caught.source, caught.fetched), "still no database here, so it throws again, but never fetches");
assert.equal(fetches, 1, "retrying the save never calls the paid endpoint");
assert.equal(await saveFetchedOwn("p1", "client.example", "dataforseo", { ...fetchedBody, rows: [] }), null, "nothing fetched: nothing to save");
ok("a failed save after a paid fetch is 'bought but not saved', carries the rows, and retries without paying again");
console.log("bughunt links bought checks passed");
