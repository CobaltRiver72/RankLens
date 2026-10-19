// A client's pinned links (2026-10-19: "a pinned row where I can add the links to important stuff", the Drive folders of GBP photos
// first): the rules (lib/client/pinnedLinks.ts) and the MCP's pinned_links / pin_link through a real MCP client on a throwaway server.
// Run: node test/pinned_links_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { cleanUrl, guessKind, pinLink, editLink, setPinned, pinnedOf, unpinnedOf, problemWith, MAX_PINNED } from "../src/lib/client/pinnedLinks.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const FOLDER = "https://drive.google.com/drive/folders/1AbCdEf";

// --- the rules
assert.equal(cleanUrl("drive.google.com/drive/folders/1AbC"), "https://drive.google.com/drive/folders/1AbC", "no scheme: https is added");
assert.equal(cleanUrl("javascript:alert(1)"), null, "only web addresses");
assert.equal(cleanUrl("not a link"), null);
assert.equal(cleanUrl("localhost"), null);
assert.equal(guessKind(FOLDER, "Coating Photos Oct 2026"), "photos", "a folder named photos is photos");
assert.equal(guessKind(FOLDER, "Brand kit"), "folder");
assert.equal(guessKind("https://docs.google.com/spreadsheets/d/x", "Prices"), "sheet");
assert.equal(guessKind("https://docs.google.com/document/d/x", "Brief"), "doc");
assert.equal(guessKind("https://www.youtube.com/watch?v=1", "Install"), "video");
assert.equal(guessKind("https://precisiontintga.com/", "Site"), "site");
ok("a link is cleaned (https added; only web addresses) and its kind guessed from the address and name");

let links = pinLink(undefined, { name: "Coating Photos Oct 2026", url: FOLDER }, "a", 1, "operator");
links = pinLink(links, { name: "PPF Photos Oct 2026", url: "https://drive.google.com/drive/folders/2XyZ", note: "PPF jobs" }, "b", 2, "operator");
assert.deepEqual(pinnedOf(links).map((l) => l.name), ["Coating Photos Oct 2026", "PPF Photos Oct 2026"], "in the order pinned");
assert.match(problemWith({ name: "Again", url: FOLDER + "/" }, links), /already pinned as "Coating Photos Oct 2026"/, "the same folder twice is refused");
assert.match(problemWith({ name: " ", url: FOLDER }, links), /name/);
assert.throws(() => pinLink(links, { name: "x", url: "nope" }, "c", 3, "operator"), /web address/);
links = editLink(links, "b", { name: "PPF photos, Oct 2026", note: "" }, 4);
assert.equal(links[1].name, "PPF photos, Oct 2026");
assert.equal(links[1].note, undefined, "an emptied note is cleared");
links = setPinned(links, "a", false, 5);
assert.deepEqual(pinnedOf(links).map((l) => l.id), ["b"]);
assert.deepEqual(unpinnedOf(links).map((l) => l.id), ["a"], "unpinned is kept");
assert.equal(links.length, 2, "nothing is deleted");
links = setPinned(links, "a", true, 6);
assert.equal(links.find((l) => l.id === "a").archivedAt, undefined, "pinned again");
let many = [];
for (let i = 0; i < MAX_PINNED; i++) many = pinLink(many, { name: `L${i}`, url: `https://x${i}.invalid/` }, `m${i}`, i, "operator");
assert.match(problemWith({ name: "one more", url: "https://more.invalid/" }, many), new RegExp(`${MAX_PINNED} links are pinned`));
ok("pin, edit, unpin (kept), pin again; a duplicate, a blank name, a bad link and a 31st pinned link are refused");

// --- the MCP
const PASSWORD = "throwaway check";
const srv = await startThrowawayServer({ password: PASSWORD });
try {
  const P = { id: "p-pas", name: "Precision Auto Styling", client: "precision.invalid", domain: "precision.invalid", createdAt: 1, updatedAt: 1, business: { gmbName: "Precision Auto Styling" } };
  const T = { id: "p-t", name: "Trashed Tint", domain: "trashed.invalid", createdAt: 2, updatedAt: 2, trashedAt: 5, purgeAt: 99 };
  assert.equal((await srv.putVault({ project: [P, T], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "pinned-links-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const row = async () => (await srv.app("GET", "/__vault/tables?names=project")).body.tables.project.find((x) => x.id === P.id);

  assert.deepEqual((await call("pinned_links", { project: "precision.invalid" })).pinned, []);
  const dry = await call("pin_link", { project: P.id, action: "add", name: "Coating Photos Oct 2026", url: FOLDER, dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal(dry.changes[0].after.kind, "photos");
  assert.equal((await row()).pinnedLinks, undefined, "a dry run writes nothing");
  const added = await call("pin_link", { project: P.id, action: "add", name: "Coating Photos Oct 2026", url: FOLDER, note: "Ceramic coating jobs" });
  assert.equal(added.wrote, true);
  const id = added.changes[0].after.id;
  const stored = (await row()).pinnedLinks;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].addedBy, "claude");
  assert.equal(stored[0].note, "Ceramic coating jobs");
  await call("pin_link", { project: P.id, action: "add", name: "Same folder", url: FOLDER }, true);
  await call("pin_link", { project: P.id, action: "add", name: "Bad", url: "nope" }, true);
  await call("pin_link", { project: P.id, action: "edit" }, true);
  await call("pin_link", { project: "trashed.invalid", action: "add", name: "x", url: "https://x.invalid/" }, true);
  ok("pin_link add: dry run writes nothing, then pins it (by Claude, kind guessed); a duplicate, a bad link, a missing id and a trashed client are refused");

  const read = await call("pinned_links", { project: P.id });
  assert.equal(read.pinned[0].url, FOLDER);
  assert.ok(read.pinned[0].addedAtLocal, "times in the owner's zone too");
  await call("pin_link", { project: P.id, action: "edit", id, name: "Coating photos, Oct 2026" });
  await call("pin_link", { project: P.id, action: "unpin", id });
  const after = await call("pinned_links", { project: P.id, includeUnpinned: true });
  assert.deepEqual(after.pinned, []);
  assert.equal(after.unpinned[0].name, "Coating photos, Oct 2026");
  assert.ok(after.unpinned[0].unpinnedAt);
  assert.equal((await row()).pinnedLinks.length, 1, "unpinned is kept");
  await call("pin_link", { project: P.id, action: "repin", id });
  assert.equal((await call("pinned_links", { project: P.id })).pinned.length, 1);
  ok("pinned_links reads them (with local times); edit, unpin (kept, listed with includeUnpinned) and pin again");
} finally {
  await srv.stop();
}
console.log("pinned links checks passed");
