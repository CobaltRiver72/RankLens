// The shape checks of Fix 15, shared by the report check (rich fixture) and the throwaway-server check (real build): one function that reads a client page's html and
// proves it has no empty part, continuous numbering, a contents list and Words used that match the page, and AI only where it should be.
import assert from "node:assert/strict";
import { resolveEditorial } from "../../src/lib/report/editorial.ts";

const AI_WORDS = [/ChatGPT/, /Gemini/, /AI answers/, /AI tools/, /AI box/, /AI Mode/, /AI search/, /Google's AI/, /\bAI\b/];
export const body = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<head>[\s\S]*?<\/head>/, " ");
const noNote = (html) => body(html).replace(/<section id="note"[\s\S]*?<\/section>/, " ");
export const visible = (html) => noNote(html).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/\s+/g, " ");
export const aiHits = (html) => AI_WORDS.filter((re) => re.test(visible(html))).map(String);
export const EYE = { "At a glance": "At a glance", "Our work": "What we did", Next: "Next priorities", "Visits and leads": "Visits and leads", "Google search": "What Google sent you", "The honest part": "What went down", Wins: "Wins", "Your services": "Core services", "Search results": "Results by service", "Google results": "Google results", "The map": "Map", "Press release and links": "Press and links", "Google Business Profile": "Google listing", "AI search": "AI" };
export const sectionList = (html) => [...html.matchAll(/<div class="ey">(\d+) · ([^<]*)<\/div><h2>([^<]*)<\/h2>/g)].map((m) => ({ n: Number(m[1]), eyebrow: m[2], title: m[3] }));

/** Every table column has something in at least one cell, and every row has something after its name. */
export function checkTables(html, who) {
  for (const t of html.matchAll(/<table>([\s\S]*?)<\/table>/g)) {
    const heads = [...t[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
    const rows = [...t[1].matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].flatMap((b) => [...b[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => [...r[1].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({ text: c[2].replace(/<[^>]+>/g, "").trim() }))));
    assert.ok(rows.length > 0, `${who}: a table (${heads.join(" | ")}) has rows`);
    heads.forEach((h, j) => assert.ok(j === 0 || rows.some((r) => r[j] && r[j].text !== ""), `${who}: the "${h}" column is empty`));
    rows.forEach((r) => assert.ok(r.slice(1).some((c) => c.text !== ""), `${who}: a row of "${heads[0]}" has nothing after its name`));
  }
}

/** Returns what the page shows (sections, contents list, words) for printing. `ai` says whether the package shows AI data. */
export function checkPage(html, who, { ai }) {
  const text = visible(html);
  assert.doesNotMatch(body(html), /class="empty"/, `${who}: an empty line is printed`);
  for (const bad of [/Not available yet/, /Not checked/, /Not measured(?! this month)/, /No finished work/, /No map results/, /No AI answers/, /tagged profile/, /does not prove/, /Date range not recorded/, /Replied to</]) assert.doesNotMatch(bad.source === "Replied to<" ? html : text, bad, `${who}: ${bad}`);
  assert.doesNotMatch(body(html), /<div class="(?:tiles|cards|steps|grids)">\s*<\/div>/, `${who}: an empty card row`);
  assert.doesNotMatch(body(html), /<section id="glossary"><div class="ey"[^>]*>Words used<\/div><h2[^>]*>[^<]*<\/h2><div class="gloss"><\/div>/, `${who}: an empty Words used`);
  checkTables(html, who);
  for (const m of html.matchAll(/<h3 class="s">([^<]*)<\/h3>(?=<h3|<\/section>|<div class="part|$)/g)) assert.fail(`${who}: heading "${m[1]}" has nothing under it`);

  const sections = sectionList(html);
  assert.deepEqual(sections.map((s) => s.n), sections.map((_s, i) => i + 1), `${who}: numbering is not continuous`);
  const toc = /<!--sp:toc-->([\s\S]*?)<!--\/sp:toc-->/.exec(html)[1];
  const tocNames = [...toc.matchAll(/<br>([^<]*)<\/div>/g)].flatMap((m) => m[1].split(" · "));
  const terms = [...(/<div class="gloss">([\s\S]*?)<\/div><\/section>/.exec(html)?.[1] ?? "").matchAll(/<strong>([^<]*?):<\/strong>/g)].map((m) => m[1].trim().toLowerCase());
  assert.deepEqual(tocNames.filter((n) => n !== "Words used"), sections.map((s) => EYE[s.eyebrow]).filter(Boolean), `${who}: the contents list is not the page's sections in order`);
  assert.equal(tocNames.includes("Words used"), terms.length > 0, `${who}: contents list and Words used disagree`);
  assert.equal(/<section id="glossary">/.test(html), terms.length > 0, `${who}: the Words used section and its entries disagree`);
  const page = body(html.split('<section id="glossary">')[0]).replace(/<!--sp:toc-->[\s\S]*?<!--\/sp:toc-->/, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&rsquo;/g, "'").replace(/\s+/g, " ").toLowerCase();
  // Every word defined is on the page (the term itself or one of its other forms), outside the contents list and outside Words used itself.
  const known = resolveEditorial().glossary;
  for (const t of terms) {
    const entry = known.find((g) => g.term.toLowerCase().replace(/’/g, "'") === t.replace(/’/g, "'"));
    const forms = [t, ...(entry?.forms ?? [])].map((f) => f.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    assert.ok(forms.some((f) => new RegExp(`\\b${f.endsWith("s") && !f.endsWith("ss") ? f.slice(0, -1) + "s?" : f + "s?"}\\b`, "i").test(page)), `${who}: Words used "${t}" is not on the page`);
  }

  const aiCard = html.includes('data-platform="ai"');
  const cards = /data-platform-cards="(\d)"/.exec(html)?.[1];
  assert.equal(cards, ai ? "4" : "3", `${who}: Where you show up cards`);
  assert.ok(new RegExp(`class="platforms" data-count="${cards}"`).test(html), `${who}: the card row does not know its count`);
  if (ai) assert.ok(aiCard, `${who}: the AI card is missing`);
  else {
    assert.ok(!aiCard, `${who}: AI card`);
    assert.deepEqual(aiHits(html), [], `${who}: AI words`);
    assert.ok(!terms.some((t) => /\bai\b|google's ai/.test(t)), `${who}: AI words in Words used`);
  }
  return { sections, toc: tocNames, terms, cards };
}
