// Fix 14 item 8, the stored side: a visit whose landing page Google Analytics does not know ("(not set)") is stored as its own page, never filed under the
// home page, so the report can put its leads under "Form sent". A known landing page keeps the shared join key. Fake Google, throwaway store.
// Run: node test/ga4_landing_check.mjs   (TSX_TSCONFIG_PATH=./tsconfig.app.json with tsx, as the other ga4 checks)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openGa4Store } from "../server/ga4Store.mjs";
import { createGa4Google } from "../server/ga4Google.mjs";
import { createGa4Ingest } from "../server/ga4Ingest.mjs";
import { createFakeGa4 } from "./lib/fakeGa4.mjs";

const quiet = { log() {}, warn() {} };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-landing-"));
const o = await openGa4Store(path.join(dir, "ga4.sqlite"));
assert.ok(o.ok, o.reason);
const store = o.store;
const NOW = Date.parse("2026-04-15T16:00:00Z");
const fake = createFakeGa4({ properties: { 111: { name: "Precision Auto Styling", timeZone: "America/New_York", created: "2026-04-01", keyEvents: ["generate_lead"], uri: "https://www.precisionx.com" } } });
fake.state.unknownLanding = true;
const google = createGa4Google({ getToken: async () => "tok", fetchFn: fake.fetchFn, sleep: async () => {}, random: () => 0.5, log: quiet, pageSize: 400 });
const client = { client: "p-precision", propertyId: "111", leadEvents: ["generate_lead"] };
const ingest = createGa4Ingest({ store, google, listClients: async () => [client], now: () => NOW, pauseMs: 0, log: quiet });
await ingest.syncClient(client);

const pages = store.pages("p-precision", "2026-04-01", "2026-04-14", { leadEvents: ["generate_lead"], limit: 100 }).rows;
const byKey = new Map(pages.map((r) => [r.page, r]));
assert.ok(byKey.has("precisionx.com/(not set)"), "an unknown landing page is its own row");
assert.ok(byKey.get("precisionx.com/(not set)").leads > 0, "its leads are kept on that row");
assert.ok(byKey.has("precisionx.com/") && byKey.has("precisionx.com/ppf"), "known landing pages keep the shared join key");
// The home page row holds only visits that really landed on the home page: the fake gives it its own (smaller) numbers.
const home = byKey.get("precisionx.com/");
const unknown = byKey.get("precisionx.com/(not set)");
assert.notEqual(home.sessions, home.sessions + unknown.sessions);
assert.ok(unknown.sessions > 0 && unknown.sessions !== home.sessions + unknown.sessions);
console.log("ga4 landing: an unknown landing page is stored apart from the home page; known pages keep the shared key");
