// The AI answer shown the way the app shows it (src/components/AnswerText.tsx), checked on SFSC's real answers of 2026-10-07: no raw
// "**" or Google addresses, links as their words, tables as tables, nested lists, the client and competitors marked, and nothing from
// an answer ever rendered as HTML or as a non-http link. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/ai_answer_text_check.ts
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnswerText, blocks, shortUrl } from "../src/components/AnswerText";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const html = (markdown: string, marks: { term: string; kind: "me" | "them" }[] = []) => renderToStaticMarkup(React.createElement(AnswerText, { markdown, marks }));
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

// Google AI Overview: bold business names linked to Google's place cards.
{
  const sv = (n: string) => `https://www.google.com/searchviewer/10?svid=CAwSHRIbCgNwdnESFENnMHZaeTh4TV${n}&sa=X&ved=2ahUKEwiCm5DsiqmXAxXvkeEIHTymO`;
  const md = `**[Naples Ceramic Coatings](${sv("1")})** leads local options with a **4.9/5** rating across **299** reviews, alongside top-tier competitors like **[Ceramic Pro Naples](${sv("2")})** at **5.0/5** stars and **[So Fresh & So Clean Detailers](${sv("3")})** at **4.9/5** stars.`;
  const h = html(md, [{ term: "so fresh so clean", kind: "me" }, { term: "Naples Ceramic Coatings", kind: "them" }]);
  const t = text(h);
  assert.ok(!t.includes("**") && !t.includes("searchviewer") && !t.includes("]("), t);
  assert.match(t, /^Naples Ceramic Coatings leads local options with a 4\.9\/5 rating across 299 reviews/);
  assert.equal((h.match(/<a /g) ?? []).length, 3, "the three names are links");
  assert.match(h, /<strong[^>]*><a [^>]*href="https:\/\/www\.google\.com\/searchviewer[^"]*"[^>]*title="Google listing"/, "bold, linked, titled 'Google listing'");
  assert.match(h, /<mark class="[^"]*emerald[^"]*">So Fresh &amp; So Clean<\/mark>/, "the client, written with '&', is marked green");
  assert.match(h, /<mark class="[^"]*amber[^"]*">Naples Ceramic Coatings<\/mark>/, "a competitor amber, inside its link");
  ok("AI Overview: the business names read as bold links (no ** and no Google address); you green, a competitor amber");
}

// ChatGPT: a numbered list with indented bullets, links written as the site's name.
{
  const md = "Here are good options:\n\n3. **DC Auto Pros — 1712 Commercial Dr**\n   - Uses **SunTek PPF** and offers anything from partial-front protection through full vehicle\n     coverage.\n   - Good option. [dctintingnaples.com](https://dctintingnaples.com/paint-protection-film-in-naples/?utm_source=chatgpt.com)\n\n4. **Naples Auto Armour — nearby in Bonita Springs**\n   - **(239) 378-2336**";
  const b = blocks(md);
  assert.deepEqual(b.map((x) => x.t), ["p", "list"]);
  const list = b[1] as Extract<ReturnType<typeof blocks>[number], { t: "list" }>;
  assert.deepEqual(list.items.map((i) => [i.indent, i.marker]), [[0, "3."], [1, "•"], [1, "•"], [0, "4."], [1, "•"]], "numbers kept, bullets nested");
  assert.match(list.items[1].text, /full vehicle coverage\.$/, "a wrapped line joins its item");
  const t = text(html(md));
  assert.ok(!t.includes("**") && !t.includes("utm_source") && !t.includes("https://"), t);
  assert.match(t, /Good option\. dctintingnaples\.com/);
  ok("ChatGPT: numbered businesses with their bullets nested under them, wrapped lines joined, links as the site's name");
}

// Gemini: a table (with the stray empty cells Gemini leaves), headings.
{
  const md = "### Comparison\n\n| Feature | So Fresh So Clean | Rival |\n|---|---|---|\n| Price | $24.97 | $17.99 |\n| Customer Feedback | Highly praised | |\n\n* **Customer Touchpoints:** **So Fresh So Clean** is noted for care.";
  const h = html(md, [{ term: "so fresh so clean", kind: "me" }]);
  assert.match(h, /<h4[^>]*>Comparison<\/h4>/);
  assert.equal((h.match(/<table/g) ?? []).length, 1);
  assert.equal((h.match(/<th /g) ?? []).length, 3);
  assert.equal((h.match(/<tr /g) ?? []).length, 2, "two body rows");
  assert.ok(!text(h).includes("|") && !text(h).includes("###"));
  assert.equal((h.match(/<mark /g) ?? []).length, 2, "the client marked in the table head and the bullet");
  ok("Gemini: a table is a table, a heading a heading, bullets with bold; the client marked wherever it's named");
}

// Safety: nothing from an answer is HTML; only http(s) links.
{
  const h = html('<img src=x onerror=alert(1)> [click](javascript:alert(1)) [ok](https://a.example/x) <script>alert(2)</script> **<b>x</b>**');
  assert.ok(!/<img|<script|<b>/.test(h), "tags are text");
  assert.ok(!h.includes('href="javascript'), "a javascript: link is not a link");
  assert.match(h, /href="https:\/\/a\.example\/x"/);
  assert.equal(shortUrl("https://www.naplesautoarmour.com/paint-protection-film-clear-bra?utm_source=chatgpt.com"), "naplesautoarmour.com/paint-protection-film-clear-bra", "no tracking code");
  assert.equal(shortUrl("https://example.com/a-very-long-path-that-goes-on-and-on/and-on"), "example.com/a-very-long-path-that-goes-on…");
  assert.equal(shortUrl("https://wanderboat.ai/x#:~:text=Reviews"), "wanderboat.ai/x");
  assert.equal(shortUrl("https://www.google.com/maps/place/x"), "Google listing");
  assert.doesNotThrow(() => html(""));
  assert.doesNotThrow(() => html("|\n|---|\n**unclosed [link](\n- \n1."));
  ok("safety: tags in an answer are shown as text, only http(s) addresses become links; short addresses drop tracking codes; odd text never throws");
}
console.log("ai answer text checks passed");
