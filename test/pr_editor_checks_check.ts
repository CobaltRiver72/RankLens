// The checks beside the editor (src/lib/html/copyChecks.ts): free, read from the text and the client record, never a block.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_checks_check.ts
import assert from "node:assert/strict";
import { copyChecks, phonesIn, type CopyCheckInput, type CopyFinding } from "../src/lib/html/copyChecks";
import { napBlock } from "../src/lib/html/blocks";
import { sanitizeHtml } from "../src/lib/html/sanitize";

const ok = (m: string) => console.log("  ok:", m);
const client = {
  name: "Acme Tint",
  client: "acme.example",
  business: { gmbName: "Acme Tint", streetAddress: "12 Main St", addressLocality: "Denver", addressRegion: "CO", postalCode: "80202", telephone: "+13038565983", website: "https://acme.example" },
};
const SHA = "a".repeat(64);
const SHB = "b".repeat(64);
const file = (sha: string, size: number) => ({ key: `f/${sha}`, sha256: sha, contentType: "image/png", size, createdAt: 1, name: `${sha.slice(0, 4)}.png` });
const para = (n: number) => `<p>${"Window tint keeps a car cool and protects the interior from the sun. ".repeat(n)}</p>`;
const by = (f: CopyFinding[], id: CopyFinding["id"]) => f.find((x) => x.id === id);
const run = (html: string, over: Partial<CopyCheckInput> = {}) => copyChecks({ kind: "release", html: sanitizeHtml(html), client, clientDomain: "acme.example", ...over });

// words
assert.equal(by(run(para(2)), "words")!.level, "warn", "a short release");
assert.equal(by(run(para(30)), "words")!.level, "ok");
assert.equal(by(run(para(200)), "words")!.level, "warn", "a long release");
assert.equal(by(run(para(30), { kind: "article", wordTarget: 400 }), "words")!.level, "ok", "within 10% of the length asked for");
assert.match(by(run(para(30), { kind: "article", wordTarget: 1000 }), "words")!.detail!, /short/);
ok("word count, against the length asked for");

// links vs the limit
const three = '<p><a href="https://acme.example/a">a</a> <a href="https://acme.example/b">b</a> <a href="https://x.example/">c</a></p>';
assert.equal(by(run(three), "links")!.level, "ok");
assert.equal(by(run(three + '<p><a href="https://y.example/">d</a></p>'), "links")!.level, "warn", "above the limit of 3");
assert.equal(by(run(three + '<p><a href="https://y.example/">d</a></p>', { linkLimit: 5 }), "links")!.level, "ok", "a set limit");
assert.equal(by(run('<p><a href="tel:+13038565983">call</a> <a href="mailto:a@b.example">mail</a></p>'), "links")!.label, "0 links", "a phone or email is not a link for the count");
assert.equal(by(run(three, { kind: "article" }), "links")!.level, "info", "no limit on an article");
ok("link count against the distribution limit");

// pictures
const pic = (sha: string, alt: string) => `<figure class="rl-img" data-size="full" data-align="center"><img src="/api/files/${sha}" alt="${alt}" data-file="${sha}"></figure>`;
assert.equal(by(run(pic(SHA, "") + pic(SHB, "Bay")), "alt")!.level, "bad");
assert.match(by(run(pic(SHA, "") + pic(SHB, "Bay")), "alt")!.label, /1 picture without alt text/);
assert.equal(by(run(pic(SHA, "Car")), "alt")!.level, "ok");
assert.equal(by(run(pic(SHA, "Car")), "alt")!.label, "The picture has alt text");
assert.equal(by(run(pic(SHA, "Car") + pic(SHB, "Bay")), "alt")!.label, "All 2 pictures have alt text");
assert.equal(by(run("<p>none</p>"), "alt")!.level, "info");
assert.equal(by(run(pic(SHA, "Car"), { images: [{ file: file(SHA, 4_000_000), alt: "Car" }] }), "size")!.level, "warn", "a picture over 1.5 MB");
assert.equal(by(run(pic(SHA, "Car"), { images: [{ file: file(SHA, 400_000), alt: "Car" }] }), "size"), undefined);
assert.equal(by(run(pic(SHA, "Car")), "featured")!.level, "info", "no featured picture is only a note");
assert.equal(by(run(pic(SHA, "Car").replace('data-align="center"', 'data-align="center" data-featured="true"')), "featured"), undefined);
ok("alt text, picture size, featured picture");

// link targets
const links = '<p><a href="https://acme.example/ok">a</a> <a href="https://acme.example/gone">b</a> <a href="https://acme.example/old">c</a></p>';
assert.equal(by(run(links), "targets")!.level, "info", "not asked yet");
const answers = { "https://acme.example/ok": { status: 200, ok: true }, "https://acme.example/gone": { status: 404, ok: false }, "https://acme.example/old": { status: 200, ok: true, redirected: true, finalUrl: "https://acme.example/new" } };
const t = by(run(links, { answers }), "targets")!;
assert.equal(t.level, "bad");
assert.match(t.detail!, /gone: 404/);
assert.match(t.detail!, /old → https:\/\/acme\.example\/new/);
assert.equal(by(run('<p><a href="https://acme.example/ok">a</a></p>', { answers }), "targets")!.level, "ok");
assert.equal(by(run('<p><a href="https://acme.example/old">c</a></p>', { answers }), "targets")!.level, "warn", "a redirect is a warning");
ok("link targets: answered, gone, redirected");

// main target
assert.equal(by(run('<p><a href="https://x.example/">x</a></p>'), "main-target")!.level, "warn", "a release with no link to the client");
assert.equal(by(run(three), "main-target")!.level, "ok");
const pages = ["https://www.acme.example/window-tint/", "https://www.acme.example/ppf/"];
assert.equal(by(run("<p>x</p>", { kind: "article", mainTarget: "https://acme.example/window-tint", pages }), "main-target")!.level, "ok", "www, trailing slash and scheme don't matter");
assert.equal(by(run("<p>x</p>", { kind: "article", mainTarget: "https://acme.example/typo", pages }), "main-target")!.level, "warn");
assert.equal(by(run("<p>x</p>", { kind: "article", mainTarget: "https://acme.example/x" }), "main-target")!.level, "info", "no stored pages, no judgement");
ok("the main target is one of the client's pages");

// NAP
assert.equal(by(run("<p>Call us on (303) 856-5983 today.</p>"), "nap")!.level, "ok");
assert.equal(by(run("<p>Call 555-123-4567 today.</p>"), "nap")!.level, "bad");
assert.match(by(run("<p>Call 555-123-4567 today.</p>"), "nap")!.detail!, /\(303\) 856-5983/);
assert.equal(by(run("<p>No contact details.</p>"), "nap")!.level, "info");
const block = napBlock(client)!;
assert.equal(by(run(block), "nap")!.level, "ok", "a block built from the record matches it");
const moved = { ...client, business: { ...client.business, streetAddress: "99 Other Rd" } };
assert.equal(by(run(block, { client: moved }), "nap")!.level, "warn", "the record changed after the block was added");
assert.equal(by(run(block.replace("12 Main St", "12 Main Street")), "nap")!.level, "warn", "a block edited by hand");
assert.deepEqual(phonesIn("Call +1 (303) 856-5983 or 303.856.5983, not 1234567890123."), ["3038565983"]);
ok("NAP: the phone is the client's, a details block still matches the record");

// anchors
const classify = (a: string) => (/ppf|window tint/i.test(a) ? "exact" : /acme/i.test(a) ? "branded" : "generic");
const mix = (...a: string[]) => `<p>${a.map((x, i) => `<a href="https://acme.example/p${i}">${x}</a>`).join(" ")}</p>`;
assert.equal(by(run(mix("window tint", "ppf denver"), { classify }), "anchors")!.level, "warn", "two exact anchors");
assert.equal(by(run(mix("window tint", "Acme Tint", "click here"), { classify }), "anchors")!.level, "ok");
assert.match(by(run(mix("window tint", "Acme Tint", "click here"), { classify }), "anchors")!.label, /1 exact, 1 branded, 1 generic/);
assert.equal(by(run('<p><a href="https://acme.example/p" data-anchor-type="branded">window tint</a></p>', { classify }), "anchors")!.label, "Anchors: 1 branded", "a chosen anchor type wins over the guess");
assert.equal(by(run(mix("window tint"), {}), "anchors"), undefined, "no classifier, no judgement");
ok("anchor mix");

// similarity
const earlier = "Window tint keeps a car cool and protects the interior from the sun every day of the year in Denver and all across the front range. ".repeat(2) + "Acme installs it with a written warranty on every single job that leaves the shop.";
const same = run(`<p>${earlier}</p>`, { others: [{ label: "the August release", text: earlier }] });
assert.equal(by(same, "similar")!.level, "warn");
assert.match(by(same, "similar")!.label, /100% the same as the August release/);
assert.equal(by(run(para(5), { others: [{ label: "x", text: "Something about detailing wheels and ceramic coatings that has nothing in common with it at all, really." }] }), "similar")!.level, "ok");
assert.equal(by(run("<p>short</p>", { others: [{ label: "x", text: "short" }] }), "similar"), undefined, "too short to compare");
ok("similarity to earlier copy");

// fact check
assert.equal(by(run(para(30)), "fact-check")!.level, "warn");
assert.equal(by(run(para(30), { factCheck: { checkedAt: 1, result: "pass", facts: [] } }), "fact-check")!.level, "ok");
assert.equal(by(run(para(30), { factCheck: { checkedAt: 1, result: "fail", facts: [] } }), "fact-check")!.level, "bad");
assert.equal(by(run(para(30), { kind: "article" }), "fact-check"), undefined, "an article has no fact check");
ok("fact check");

console.log("pr_editor_checks_check: all passed");
