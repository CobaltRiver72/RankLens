// MCP session A §1: get_project, create_project, update_project, set_exclusions through a real MCP client on a throwaway server.
// Run: node test/mcp_clients_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const A = {
    id: "p-a",
    name: "Alpha Detailing",
    client: "alpha.invalid",
    domain: "alpha.invalid",
    createdAt: 1,
    updatedAt: 1,
    business: { gmbName: "Alpha Detailing", telephone: "+12395550100" },
    owner: { firstName: "Ann", lastName: "Alpha", birthDate: "1980-01-02", gender: "private" },
    cities: ["Naples"],
  };
  const T = { id: "p-t", name: "Trashed Tint", domain: "trashed.invalid", createdAt: 2, updatedAt: 2, trashedAt: 5, purgeAt: 99 };
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [A, T], ...empty })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "clients-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const rows = async () => (await srv.app("GET", "/__vault/tables?names=project")).body.tables.project;
  const row = async (id) => (await rows()).find((x) => x.id === id);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["get_project", "create_project", "update_project", "set_exclusions"]) assert.ok(tools.includes(n), n);

  // --- get_project
  const g = await call("get_project", { project: "alpha.invalid" });
  assert.equal(g.name, "Alpha Detailing");
  assert.equal(g.business.telephone, "+12395550100");
  assert.equal(g.owner.firstName, "Ann");
  assert.equal(g.owner.birthDate, undefined, "date of birth is never returned");
  assert.equal(g.owner.gender, undefined, "gender is never returned");
  assert.ok(g.missing.includes("opening hours") && g.missing.includes("business address"));
  assert.equal(g.searchConsole.property, null);
  assert.deepEqual(g.exclusions, { patterns: [], pages: [] });
  assert.equal(g.source, "project record in the hosted vault");
  assert.ok(!JSON.stringify(g).includes("1980-01-02"));
  ok("get_project: business, owner (no birth date/gender), the gaps, and where it comes from");

  // --- create_project
  const NLD = {
    name: "Next Level Detailing",
    domain: "https://www.nextlevel.invalid/",
    industry: ["auto-detailing"],
    startedAt: "2026-10-12",
    business: {
      legalName: "Next Level Detailing LLC",
      gmbName: "Next Level Detailing",
      businessKind: "auto-detailing",
      streetAddress: "1 Main St",
      addressLocality: "Naples",
      addressRegion: "FL",
      postalCode: "34102",
      addressCountry: "us",
      latitude: 26.14,
      longitude: -81.79,
      telephone: "(239) 555-0123",
      email: "Hello@NextLevel.invalid",
      website: "https://nextlevel.invalid/",
      priceRange: "$$",
      hours: [{ day: "Monday", opens: "08:00", closes: "17:00" }, { day: "Sunday", closed: true }],
    },
    owner: { firstName: "Nick", lastName: "Next", role: "owner", bio: "Runs the shop." },
    brandTerms: ["next level detailing", "nld"],
    serviceTerms: ["ceramic coating", "detailing"],
    cities: ["Naples", "Estero"],
    localPlaces: [{ name: "Naples", region: "fl" }],
    aiAliases: { client: ["NLD Naples"], competitors: { "https://www.rival.invalid/": ["Rival Auto"] } },
  };
  const before = (await rows()).length;
  const dry = await call("create_project", { ...NLD, dryRun: true });
  assert.match(dry.summary, /^Would add the client "Next Level Detailing" \(nextlevel\.invalid\)/);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.equal(dry.changes[0].status, "insert");
  assert.equal(dry.changes[0].after.business.telephone, "+12395550123", "phone is stored as E.164");
  assert.equal(dry.changes[0].after.business.email, "hello@nextlevel.invalid");
  assert.equal(dry.changes[0].after.business.addressCountry, "US");
  assert.equal(dry.changes[0].after.startedAt, Date.parse("2026-10-12T00:00:00Z"));
  assert.equal((await rows()).length, before, "a dry run writes nothing");
  const made = await call("create_project", { ...NLD, dedupeKey: "nld-onboarding" });
  assert.equal(made.wrote, true);
  const id = made.project.id;
  const stored = await row(id);
  assert.equal(stored.createdBy, "claude");
  assert.equal(stored.updatedBy, "claude");
  assert.equal(stored.domain, "nextlevel.invalid");
  assert.equal(stored.client, "nextlevel.invalid");
  assert.equal(stored.gscProperty, undefined, "no Search Console property is ever set here");
  assert.equal(stored.rankSchedule, undefined, "nothing paid is switched on");
  assert.deepEqual(stored.aiAliases, { client: ["NLD Naples"], competitors: { "rival.invalid": ["Rival Auto"] } });
  assert.deepEqual(stored.localPlaces.map((p) => [p.name, p.region, p.source]), [["Naples", "FL", "manual"]]);
  const again = await call("create_project", { ...NLD, dedupeKey: "nld-onboarding" });
  assert.match(again.summary, /Already exists/);
  assert.equal((await rows()).length, before + 1, "the same dedupeKey adds no second client");
  const got = await call("get_project", { project: "Next Level Detailing" });
  assert.equal(got.business.hours.length, 2);
  assert.equal(got.owner.role, "owner");
  assert.equal(got.startedAt, "2026-10-12");
  assert.ok(!got.missing.includes("business address") && !got.missing.includes("opening hours"));
  ok("create_project: dry run writes nothing; the write lands (createdBy claude, phone/email/country tidied); dedupeKey repeats are one client; get_project returns it all");

  const act = await call("list_activity", { project: id });
  assert.ok(JSON.stringify(act).includes("Next Level Detailing"), "the creation shows in list_activity");
  ok("the new client shows in list_activity");

  // --- refusals
  await call("create_project", { name: "Other Name", domain: "nextlevel.invalid" }, true);
  await call("create_project", { name: "next level detailing", domain: "another.invalid" }, true);
  await call("create_project", { name: "Back From Trash", domain: "www.trashed.invalid" }, true);
  await call("create_project", { name: "With GSC", domain: "gsc.invalid", gscProperty: "sc-domain:gsc.invalid" }, true);
  await call("create_project", { name: "Shop Positioner Clone", domain: "agency.invalid" }, true);
  await call("create_project", { name: "Bad Phone", domain: "badphone.invalid", business: { telephone: "12345" } }, true);
  await call("create_project", { name: "Bad Hours", domain: "badhours.invalid", business: { hours: [{ day: "Monday", opens: "8am", closes: "5pm" }] } }, true);
  await call("create_project", { name: "Not A Domain", domain: "localhost" }, true);
  await call("create_project", { name: "Disavow Co", domain: "dis.invalid", notes: "needs a disavow file" }, true);
  assert.equal((await rows()).length, before + 1, "every refusal wrote nothing");
  ok("create_project refuses a duplicate domain or name, a trashed client's domain, a Search Console property, the agency name, 'disavow', a bad phone, bad hours, a non-domain");

  // --- update_project
  const dryU = await call("update_project", { project: id, dryRun: true, business: { telephone: "239-555-9999", description: "Mobile detailing." }, cities: ["Naples", "Bonita Springs"] });
  assert.match(dryU.summary, /^Would change 3 field/);
  assert.equal(dryU.changes.find((c) => c.field === "business.telephone").before, "+12395550123");
  assert.equal(dryU.changes.find((c) => c.field === "business.telephone").after, "+12395559999");
  assert.deepEqual((await row(id)).cities, ["Naples", "Estero"], "dry run writes nothing");
  const up = await call("update_project", { project: id, business: { telephone: "239-555-9999", description: "Mobile detailing.", priceRange: null }, cities: ["Naples", "Bonita Springs"], notes: "Onboarded by Claude.", startedAt: "2026-11-01" });
  assert.equal(up.wrote, true);
  const s2 = await row(id);
  assert.equal(s2.updatedBy, "claude");
  assert.equal(s2.business.telephone, "+12395559999");
  assert.equal(s2.business.priceRange, undefined, "null clears one field");
  assert.equal(s2.business.streetAddress, "1 Main St", "the rest of business is untouched");
  assert.equal(s2.business.description, "Mobile detailing.");
  assert.deepEqual(s2.cities, ["Naples", "Bonita Springs"], "a list replaces the list");
  assert.equal(s2.startedAt, Date.parse("2026-11-01T00:00:00Z"));
  assert.equal(s2.owner.bio, "Runs the shop.", "owner untouched");
  assert.match(up.note, /Search Console store/);
  const same = await call("update_project", { project: id, cities: ["Naples", "Bonita Springs"] });
  assert.match(same.summary, /Nothing to change/);
  assert.equal(same.wrote, false);
  // the owner's private fields survive an update and never leak
  const upOwner = await call("update_project", { project: "alpha.invalid", owner: { bio: "Founded the shop." } });
  assert.ok(!JSON.stringify(upOwner).includes("1980-01-02"));
  const aRow = await row("p-a");
  assert.equal(aRow.owner.birthDate, "1980-01-02", "date of birth is kept");
  assert.equal(aRow.owner.bio, "Founded the shop.");
  const clear = await call("update_project", { project: id, notes: null, industry: [] });
  assert.equal((await row(id)).notes, undefined);
  assert.equal((await row(id)).industry, undefined);
  assert.ok(JSON.stringify(clear.changes).includes("notes"));
  ok("update_project: dry run writes nothing, only the passed fields change, null clears, lists replace, an unchanged call writes nothing, private owner fields are kept and never shown");

  await call("update_project", { project: id, domain: "alpha.invalid" }, true);
  await call("update_project", { project: id, name: "Alpha Detailing" }, true);
  await call("update_project", { project: "Trashed Tint", notes: "x" }, true);
  await call("update_project", { project: id, gscProperty: "sc-domain:nextlevel.invalid" }, true);
  await call("update_project", { project: id, owner: { bio: "Part of Shop Positioner" } }, true);
  await call("update_project", { project: id, business: { website: "javascript:alert(1)" } }, true);
  await call("update_project", { project: id, business: { employeesMin: 9, employeesMax: 2 } }, true);
  assert.equal((await row(id)).name, "Next Level Detailing");
  ok("update_project refuses another client's domain or name, a trashed client, a Search Console property, the agency name, a non-http link, min > max");

  const rename = await call("update_project", { project: id, name: "Next Level Auto Detailing", domain: "nextlevel2.invalid" });
  assert.equal(rename.wrote, true);
  const r2 = await row(id);
  assert.deepEqual([r2.name, r2.domain, r2.client], ["Next Level Auto Detailing", "nextlevel2.invalid", "nextlevel2.invalid"]);
  ok("update_project renames and re-domains");

  // --- set_exclusions
  const read0 = await call("set_exclusions", { project: id });
  assert.deepEqual([read0.patterns, read0.pages], [[], []]);
  const dEx = await call("set_exclusions", { project: id, addPatterns: ["/Commodity/", "?replytocom="], addPages: ["https://nextlevel2.invalid/spam-page/"], dryRun: true });
  assert.match(dEx.summary, /^Would change the exclusion lists/);
  assert.deepEqual(dEx.after.patterns, ["/commodity/", "?replytocom="]);
  assert.equal(dEx.impact.available, false);
  assert.equal((await row(id)).excludedPatterns, undefined, "dry run writes nothing");
  const ex = await call("set_exclusions", { project: id, addPatterns: ["/Commodity/", "?replytocom="], addPages: ["https://nextlevel2.invalid/spam-page/"] });
  assert.equal(ex.wrote, true);
  assert.deepEqual((await row(id)).excludedPatterns, ["/commodity/", "?replytocom="]);
  assert.deepEqual((await row(id)).excludedPages, ["https://nextlevel2.invalid/spam-page/"]);
  await call("set_exclusions", { project: id, addPatterns: ["/"] }, true);
  await call("set_exclusions", { project: id, addPatterns: ["ab"] }, true);
  await call("set_exclusions", { project: id, addPatterns: ["https://"] }, true);
  await call("set_exclusions", { project: id, addPages: ["not a url"] }, true);
  const noop = await call("set_exclusions", { project: id, addPatterns: ["/commodity/"] });
  assert.match(noop.summary, /Nothing to change/);
  const rm = await call("set_exclusions", { project: id, removePatterns: ["?replytocom="], removePages: ["https://nextlevel2.invalid/spam-page/"] });
  assert.equal(rm.wrote, true);
  assert.deepEqual((await row(id)).excludedPatterns, ["/commodity/"]);
  assert.equal((await row(id)).excludedPages, undefined);
  assert.deepEqual((await call("set_exclusions", { project: id })).patterns, ["/commodity/"]);
  ok("set_exclusions: read, dry run, add, remove, a repeat writes nothing, a pattern too broad is refused");
} finally {
  await srv.stop();
}
