// Export (src/lib/html/exportDoc.ts, doc.ts): the piece as HTML, plain text, Markdown and Word, with its pictures.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/pr_editor_export_check.ts
import assert from "node:assert/strict";
import JSZip from "jszip";
import { htmlToDoc } from "../src/lib/html/doc";
import { buildDocx, composeHtml, fragmentHtml, imageSize, pictureName, plainText, standaloneHtml, toMarkdown, withPictureSources, type ExportPiece } from "../src/lib/html/exportDoc";
import { sanitizeHtml } from "../src/lib/html/sanitize";

const ok = (m: string) => console.log("  ok:", m);
// A real 1x1 PNG, JPEG header (200x100) and GIF header (30x20).
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 100, 0, 200, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 30, 0, 20, 0]);
const SHA = "a".repeat(64);
const SHB = "b".repeat(64);
const FA = { key: `f/${SHA}`, sha256: SHA, contentType: "image/png", size: PNG.length, createdAt: 1, name: "Our Bay!.png" };
const FB = { key: `f/${SHB}`, sha256: SHB, contentType: "image/jpeg", size: JPEG.length, createdAt: 1 };

assert.deepEqual(imageSize(PNG), { w: 1, h: 1 });
assert.deepEqual(imageSize(JPEG), { w: 200, h: 100 });
assert.deepEqual(imageSize(GIF), { w: 30, h: 20 });
assert.equal(imageSize(Uint8Array.from([1, 2, 3])), null);
assert.equal(pictureName(FA), `Our-Bay-aaaa.png`, "a safe name with the right extension");
assert.equal(pictureName(FB), `picture-bbbbbbbb-bbbb.jpg`);
ok("picture sizes and names");

const body = sanitizeHtml(
  [
    "<h2>Big news</h2>",
    '<p>We now offer <a href="https://client.example/ppf">paint protection <strong>film</strong></a> and <em>more</em> &amp; more.<br>Second line.</p>',
    "<ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul><ol><li>First</li><li>Second</li></ol>",
    "<blockquote><p>“We love it.”</p><footer>— Sam</footer></blockquote>",
    "<table><tr><th>Pkg</th><th>Price</th></tr><tr><td>Basic</td><td>$100 | tax</td></tr></table>",
    `<figure class="rl-img" data-size="half" data-align="left"><img src="/api/files/${SHA}" alt="The bay" data-file="${SHA}" data-source="Sam"><figcaption>Our new bay <span class="rl-credit">Photo: Sam</span></figcaption></figure>`,
    `<figure class="rl-img" data-size="full" data-align="center"><img src="/api/files/${SHB}" alt="Wide" data-file="${SHB}"></figure>`,
    '<div class="rl-embed" data-kind="gbp"><iframe src="https://www.google.com/maps?cid=12345678&amp;output=embed" title="Acme on Google Maps"></iframe></div>',
    "<hr>",
  ].join(""),
);
const piece: ExportPiece = { title: "Acme opens a second bay", subheadline: "Now with PPF", dateline: "DENVER, CO — November 2, 2026", bodyHtml: body, boilerplate: "Acme tints cars.\nSince 2010.", contact: "Sam Owner, (303) 856-5983" };

// --- blocks
const blocks = htmlToDoc(composeHtml(piece), false);
assert.deepEqual(blocks.slice(0, 3).map((b) => b.type === "heading" ? `h${b.level}` : b.type), ["h1", "para", "para"]);
assert.ok(blocks.some((b) => b.type === "item" && b.depth === 1 && b.runs[0].text === "Nested"), "a nested list item has its depth");
assert.ok(blocks.some((b) => b.type === "image" && b.sha256 === SHA && b.caption === "Our new bay" && b.credit === "Photo: Sam" && b.size === "half"), "a picture with its caption and credit");
assert.ok(blocks.some((b) => b.type === "table" && b.rows.length === 2 && b.rows[1][1][0].text === "$100 | tax"));
assert.ok(blocks.some((b) => b.type === "embed" && /google\.com\/maps/.test(b.url)));
ok("html reads into blocks");

// --- text
const text = plainText(piece);
assert.match(text, /^Acme opens a second bay\n\nNow with PPF\n\nDENVER, CO — November 2, 2026\n\nBig news/);
assert.match(text, /Second line\./);
assert.match(text, /Media contact\n\nSam Owner/);
assert.ok(!/<|iframe/.test(text));
ok("plain text");

// --- html
const frag = fragmentHtml(piece, [FA, FB]);
assert.match(frag, /<img src="images\/Our-Bay-aaaa\.png" alt="The bay"/, "pictures point at images/<name>");
assert.match(frag, /<img src="images\/picture-bbbbbbbb-bbbb\.jpg"/);
assert.ok(!frag.includes("/api/files/"), "the app's file addresses mean nothing outside the app");
assert.match(frag, /^<h1>Acme opens a second bay<\/h1><p><em>Now with PPF<\/em><\/p><p><strong>DENVER, CO — November 2, 2026<\/strong><\/p><h2>Big news<\/h2>/);
assert.match(frag, /<h3>About<\/h3><p>Acme tints cars\.<br>Since 2010\.<\/p>/);
assert.equal(withPictureSources('<img src="/api/files/' + SHA + '" alt="x">', () => null).includes("/api/files/"), true, "an unknown picture is left as it is");
const page = standaloneHtml(piece, [{ file: FA, bytes: PNG }, { file: FB, bytes: JPEG }]);
assert.match(page, /^<!doctype html>/);
assert.match(page, /<title>Acme opens a second bay<\/title>/);
assert.match(page, new RegExp(`src="data:image/png;base64,${Buffer.from(PNG).toString("base64").replace(/[+/=]/g, "\\$&")}"`), "pictures are inside the file");
assert.ok(!page.includes("/api/files/") && !/<script/.test(page));
ok("html fragment and standalone page");

// --- markdown
const md = toMarkdown(piece, [FA, FB]);
assert.match(md, /^# Acme opens a second bay\n\n\*Now with PPF\*\n\n\*\*DENVER, CO — November 2, 2026\*\*\n\n## Big news\n\n/);
assert.match(md, /We now offer \[paint protection \*\*film\*\*\]\(https:\/\/client\.example\/ppf\) and \*more\* & more\.  \nSecond line\./);
assert.match(md, /- One\n- Two\n {2}- Nested\n\n1\. First\n2\. Second/);
assert.match(md, /> “We love it\.”/);
assert.match(md, /\| Pkg \| Price \|\n\| --- \| --- \|\n\| Basic \| \$100 \\\| tax \|/);
assert.match(md, /!\[The bay\]\(images\/Our-Bay-aaaa\.png\)\n\*Our new bay\*\n\*Photo: Sam\*/);
assert.match(md, /\[Acme on Google Maps\]\(https:\/\/www\.google\.com\/maps\?cid=12345678&output=embed\)/);
assert.match(md, /\n---\n/);
ok("markdown");

// --- docx
const docx = await buildDocx(JSZip as never, piece, [{ file: FA, bytes: PNG }, { file: FB, bytes: JPEG }]);
const zip = await JSZip.loadAsync(docx);
assert.deepEqual(Object.keys(zip.files).sort(), ["[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels", "word/document.xml", "word/media/image1.png", "word/media/image2.jpeg", "word/styles.xml"].sort());
const xmlOf = (n: string) => zip.file(n)!.async("string");
const doc = await xmlOf("word/document.xml");
const rels = await xmlOf("word/_rels/document.xml.rels");
const types = await xmlOf("[Content_Types].xml");
// every XML part is well formed: tags nest and close
function wellFormed(x: string, name: string) {
  const stack: string[] = [];
  for (const m of x.matchAll(/<(\/?)([A-Za-z0-9_:.-]+)([^>]*?)(\/?)>|<\?[^>]*\?>/g)) {
    if (!m[2]) continue;
    if (m[4]) continue;
    if (m[1]) assert.equal(stack.pop(), m[2], `${name}: </${m[2]}> closes the right tag`);
    else stack.push(m[2]);
  }
  assert.equal(stack.length, 0, `${name}: every tag is closed`);
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(x.replace(/<\?[^>]*\?>/g, "")), `${name}: no bare ampersand`);
}
for (const n of Object.keys(zip.files)) if (n.endsWith(".xml") || n.endsWith(".rels")) wellFormed(await xmlOf(n), n);
assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Acme opens a second bay<\/w:t>/);
assert.match(doc, /<w:hyperlink r:id="rIdL1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"\/><\/w:rPr><w:t xml:space="preserve">paint protection <\/w:t>/, "a link is a hyperlink run");
assert.match(rels, /Id="rIdL1"[^>]*Target="https:\/\/client\.example\/ppf" TargetMode="External"/);
assert.match(doc, /<w:t xml:space="preserve">more<\/w:t>/);
assert.match(doc, /<w:tbl>/);
assert.match(doc, /• <\/w:t>/, "list items carry their bullet");
assert.match(doc, /<w:t xml:space="preserve">1\. <\/w:t>/);
assert.equal((doc.match(/<w:drawing>/g) ?? []).length, 2, "both pictures are embedded");
assert.match(doc, /descr="The bay"/, "alt text travels with the picture");
// sizes: the 1x1 PNG at half width keeps its pixels (smaller than the cap); the 200x100 JPEG keeps its aspect
assert.match(doc, /<wp:extent cx="9525" cy="9525"\/>/);
assert.match(doc, /<wp:extent cx="1905000" cy="952500"\/>/);
assert.match(types, /Extension="png" ContentType="image\/png"/);
assert.match(types, /Extension="jpeg" ContentType="image\/jpeg"/);
assert.ok(zip.file("word/media/image1.png") && (await zip.file("word/media/image1.png")!.async("uint8array")).length === PNG.length, "the picture's own bytes");
// no pictures given: a placeholder line, not a broken document
const bare = await JSZip.loadAsync(await buildDocx(JSZip as never, piece, []));
assert.match(await bare.file("word/document.xml")!.async("string"), /\[Picture: The bay\]/);
wellFormed(await bare.file("word/document.xml")!.async("string"), "bare document");
// text with markup characters and control characters stays valid
const nasty = await JSZip.loadAsync(await buildDocx(JSZip as never, { title: 'A & B <c> "d"\u0001', bodyHtml: "<p>1 &lt; 2 &amp; 3</p>" }, []));
wellFormed(await nasty.file("word/document.xml")!.async("string"), "nasty document");
ok("docx: well-formed parts, links, list bullets, a table, pictures with alt text and their own bytes");

console.log("pr_editor_export_check: all passed");
