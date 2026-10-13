// MCP session A §10: services, profiles and intake through a real MCP client on a throwaway server.
// Run: node test/mcp_services_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import { PROFILE_SEED } from "../mcp/tools/services.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";

// The MCP's copy of the standard profile list must be the app's list.
{
  const src = fs.readFileSync(new URL("../src/lib/client/profiles.ts", import.meta.url), "utf8");
  const block = src.slice(src.indexOf("export const PROFILE_SEED"), src.indexOf("];", src.indexOf("export const PROFILE_SEED")));
  const app = [...block.matchAll(/platform: "([^"]+)", belongsTo: "([^"]+)"/g)].map((m) => [m[1], m[2]]);
  assert.ok(app.length >= 20, "found the app's seed list");
  assert.deepEqual(PROFILE_SEED, app, "mcp/tools/services.mjs PROFILE_SEED is out of step with src/lib/client/profiles.ts");
  ok("the MCP's standard profile list is the app's, entry for entry");
}

const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const A = { id: "p-a", name: "Alpha Detailing", client: "alpha.invalid", domain: "alpha.invalid", createdAt: 1, updatedAt: 1, owner: { firstName: "Ann", birthDate: "1980-01-02" } };
  const intake = (fieldId, answer, extra = {}) => ({ id: `p-a|${fieldId}`, projectId: "p-a", clientSlug: "alpha", section: "Business", fieldId, fieldLabel: `Question ${fieldId}`, answer, importedAt: 1, ...extra });
  const empty = { trackedKeyword: [{ id: "p-a|ceramic coating naples", projectId: "p-a", query: "ceramic coating naples", status: "active", addedAt: 1, updatedAt: 1 }], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] };
  const existingService = { id: "p-a|ceramic-coating", projectId: "p-a", name: "Ceramic Coating", nameConfirmed: false, url: "https://alpha.invalid/ceramic/", urlKey: "alpha.invalid/ceramic", keywords: ["ceramic coating naples"], createdAt: 1, updatedAt: 1 };
  const put = await srv.putVault({
    project: [A],
    servicePage: [existingService],
    sitePage: [{ id: "sp1", projectId: "p-a", url: "https://alpha.invalid/ceramic/", urlKey: "alpha.invalid/ceramic", kind: "service" }],
    profileEntry: [],
    intakeAnswer: [intake("founded", "We opened in March of 1996, so almost thirty years now."), intake("turnaround", "Usually 1 to 2 days.", { notes: "check with owner" })],
    ...empty,
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "services-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const table = async (name) => (await srv.app("GET", `/__vault/tables?names=${name}`)).body.tables[name];
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["list_services", "upsert_service", "seed_profiles", "upsert_profile", "update_intake_answer", "carry_intake_answer"]) assert.ok(tools.includes(n), n);

  // --- services
  const ls = await call("list_services", { project: "alpha.invalid" });
  assert.equal(ls.total, 1);
  assert.equal(ls.services[0].nameConfirmed, false);
  assert.equal(ls.services[0].pageKind, "service");
  const addDry = await call("upsert_service", { project: "p-a", name: "Window Tinting", page: "https://www.alpha.invalid/window-tinting/", keywords: ["window tinting naples", "Window Tinting Naples"], brands: ["Llumar"], tiers: [{ name: "Ceramic", price: "$499", warranty: "lifetime" }], turnaround: "1 day", dryRun: true });
  assert.match(addDry.summary, /^Would add the service "Window Tinting"/);
  assert.equal((await table("servicePage")).length, 1, "dry run writes nothing");
  const added = await call("upsert_service", { project: "p-a", name: "Window Tinting", page: "https://www.alpha.invalid/window-tinting/", keywords: ["window tinting naples", "Window Tinting Naples"], brands: ["Llumar"], tiers: [{ name: "Ceramic", price: "$499", warranty: "lifetime" }], turnaround: "1 day" });
  assert.equal(added.wrote, true);
  const wt = (await table("servicePage")).find((s) => s.name === "Window Tinting");
  assert.equal(wt.id, "p-a|window-tinting");
  assert.deepEqual(wt.keywords, ["window tinting naples"], "a repeated keyword is one");
  assert.equal(wt.urlKey, "alpha.invalid/window-tinting", "the page key the backlinks join on");
  assert.deepEqual(wt.tiers, [{ name: "Ceramic", price: "$499", warranty: "lifetime" }]);
  assert.equal(wt.nameConfirmed, undefined, "a name typed here counts as confirmed, as in the app");
  const again = await call("upsert_service", { project: "p-a", name: "window tinting", brands: ["Llumar"] });
  assert.match(again.summary, /Nothing to change/);
  assert.equal((await table("servicePage")).length, 2, "the same name is the same service");
  const upd = await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", name: "Ceramic Coating", turnaround: "2 days", brands: ["XPEL Fusion"] });
  assert.match(upd.summary, /nameConfirmed|turnaround/);
  const cc = (await table("servicePage")).find((s) => s.id === "p-a|ceramic-coating");
  assert.equal(cc.nameConfirmed, undefined, "typing the name confirms it");
  assert.equal(cc.turnaround, "2 days");
  assert.deepEqual(cc.keywords, ["ceramic coating naples"], "what was not passed is untouched");
  const ren = await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", name: "Ceramic Coatings" });
  assert.equal((await table("servicePage")).find((s) => s.id === "p-a|ceramic-coating").name, "Ceramic Coatings", "renamed, id kept");
  // Contract §16: the owner's Core tick and the service's main keyword (a tracked keyword only).
  await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", mainKeyword: "ppf naples" }, true);
  await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", core: true, mainKeyword: "Ceramic Coating Naples" });
  const core = (await table("servicePage")).find((s) => s.id === "p-a|ceramic-coating");
  assert.deepEqual([core.core, core.mainKeyword], [true, "ceramic coating naples"], "the tick, and the tracked keyword's own spelling");
  const listed = (await call("list_services", { project: "p-a" })).services.find((s) => s.id === "p-a|ceramic-coating");
  assert.deepEqual([listed.core, listed.mainKeyword], [true, "ceramic coating naples"]);
  await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", core: false, mainKeyword: null });
  const off = (await table("servicePage")).find((s) => s.id === "p-a|ceramic-coating");
  assert.deepEqual([off.core, off.mainKeyword], [undefined, undefined], "untick and clear: the fields go");
  assert.equal((await call("list_services", { project: "p-a" })).services.find((s) => s.id === "p-a|ceramic-coating").core, false);
  ok("core services: the tick and the main keyword (tracked keywords only), listed, cleared");
  await call("upsert_service", { project: "p-a", serviceId: "p-a|ceramic-coating", name: "Window Tinting" }, true);
  await call("upsert_service", { project: "p-a", serviceId: "nope", notes: "x" }, true);
  await call("upsert_service", { project: "p-a" }, true);
  await call("upsert_service", { project: "p-a", name: "Off Site", page: "https://elsewhere.invalid/x/" }, true);
  await call("upsert_service", { project: "p-a", name: "Shop Positioner Special" }, true);
  await call("upsert_service", { project: "p-a", name: "Paint", notes: "needs a disavow" }, true);
  assert.equal((await table("servicePage")).length, 2);
  ok("services: list, add (dry run writes nothing; urlKey, tidy lists, confirmed name), the same name is the same service, partial update, rename keeps the id; refusals write nothing");

  // --- profiles
  const sd = await call("seed_profiles", { project: "p-a", dryRun: true });
  assert.match(sd.summary, new RegExp(`^Would add ${PROFILE_SEED.length}`));
  assert.equal((await table("profileEntry")).length, 0);
  await call("seed_profiles", { project: "p-a" });
  assert.equal((await table("profileEntry")).length, PROFILE_SEED.length);
  assert.ok((await table("profileEntry")).every((e) => e.status === "unknown" && e.projectId === "p-a"));
  const fb = (await table("profileEntry")).find((e) => e.platformKey === "facebook-page");
  assert.equal(fb.id, "p-a|facebook-page|business");
  assert.match((await call("seed_profiles", { project: "p-a" })).summary, /Nothing to add/);
  await call("upsert_profile", { project: "p-a", platform: "Facebook Page", belongsTo: "business", status: "live" }, true);
  await call("upsert_profile", { project: "p-a", platform: "Facebook Page", belongsTo: "business", lastVerified: "2026-10-09" }, true);
  const live = await call("upsert_profile", { project: "p-a", platform: "facebook page", belongsTo: "business", haveIt: true, status: "live", profileUrl: "https://facebook.com/alpha", bioLinksToSite: true, lastVerified: "2026-10-09", evidence: "opened the page 2026-10-09; its bio links to alpha.invalid" });
  assert.equal(live.wrote, true);
  const fb2 = (await table("profileEntry")).filter((e) => e.platformKey === "facebook-page");
  assert.equal(fb2.length, 1, "a name that slugs the same is the same row, never a duplicate");
  assert.deepEqual([fb2[0].haveIt, fb2[0].status, fb2[0].profileUrl, fb2[0].bioLinksToSite, fb2[0].lastVerified], [true, "live", "https://facebook.com/alpha", true, "2026-10-09"]);
  const yelp = await call("upsert_profile", { project: "p-a", platform: "Yelp", belongsTo: "business", dryRun: true });
  assert.match(yelp.summary, /^Would add/);
  assert.equal((await table("profileEntry")).length, PROFILE_SEED.length);
  await call("upsert_profile", { project: "p-a", platform: "Yelp", belongsTo: "business", notes: "owner has no account" });
  assert.equal((await table("profileEntry")).length, PROFILE_SEED.length + 1);
  await call("upsert_profile", { project: "p-a", platform: "Yelp", belongsTo: "business", profileUrl: "javascript:alert(1)" }, true);
  assert.match((await call("upsert_profile", { project: "p-a", platform: "Yelp", belongsTo: "business", notes: "owner has no account" })).summary, /Nothing to change/);
  ok("profiles: seed is create-only, a live status or checked date needs evidence, the same platform is one row, new platforms are added, bad links refused");

  // --- intake
  const ud = await call("update_intake_answer", { project: "p-a", answerId: "p-a|turnaround", applied: true, dryRun: true });
  assert.equal(ud.changes[0].after, true);
  assert.equal((await table("intakeAnswer")).find((x) => x.id === "p-a|turnaround").applied, undefined);
  await call("update_intake_answer", { project: "p-a", answerId: "p-a|turnaround", applied: true, notes: "told us on the phone too" });
  const tr = (await table("intakeAnswer")).find((x) => x.id === "p-a|turnaround");
  assert.deepEqual([tr.applied, tr.notes, tr.answer], [true, "told us on the phone too", "Usually 1 to 2 days."], "the answer is untouched");
  await call("update_intake_answer", { project: "p-a", answerId: "p-a|nope", applied: true }, true);
  await call("update_intake_answer", { project: "p-a", answerId: "p-a|turnaround" }, true);

  const cd = await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "business.foundingDate", value: "1996-03-01", dryRun: true });
  assert.match(cd.summary, /^Would carry/);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "business.foundingDate", value: "March 1996" }, true);
  const carried = await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "business.foundingDate", value: "1996", evidence: "the answer says opened in March of 1996" });
  assert.equal(carried.wrote, true);
  const proj = (await table("project"))[0];
  assert.equal(proj.business.foundingDate, "1996");
  assert.equal(proj.updatedBy, "claude");
  assert.equal(proj.owner.birthDate, "1980-01-02", "private owner fields are kept");
  const fa = (await table("intakeAnswer")).find((x) => x.id === "p-a|founded");
  assert.deepEqual([fa.applied, fa.appliedTo, fa.answer], [true, "business.foundingDate", "We opened in March of 1996, so almost thirty years now."]);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|turnaround", to: "service:p-a|window-tinting.turnaround", value: "1 to 2 days" });
  assert.equal((await table("servicePage")).find((s) => s.id === "p-a|window-tinting").turnaround, "1 to 2 days");
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "owner.birthDate", value: "1980-01-02" }, true);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "owner.gender", value: "x" }, true);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "business.telephone", value: "12" }, true);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "somewhere.else", value: "x" }, true);
  await call("carry_intake_answer", { project: "p-a", answerId: "p-a|founded", to: "service:nope.turnaround", value: "x" }, true);
  assert.equal(((await table("project"))[0].business.telephone), undefined);
  ok("intake: tick and note leave the answer word for word; carry writes the value into the record, ticks the answer and stamps appliedTo in one write; owner gender/birth date, bad values and unknown targets are refused");

  const act = await call("list_activity", { project: "p-a", limit: 50 });
  const text = JSON.stringify(act);
  assert.ok(text.includes("Window Tinting") || text.includes("window-tinting"), "service writes show in list_activity");
} finally {
  await srv.stop();
}
