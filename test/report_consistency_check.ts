// FIX 17 stage 1: the cross-section consistency gate (src/lib/report/consistency.ts). Every check fires on a seeded contradiction and stays quiet on a consistent
// report; the printed-text shape is the one consistency_check.py reads. Pure: no server.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_consistency_check.ts
import assert from "node:assert/strict";
import { buildReport, renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { monthlyInput } from "./lib/brandFixture.ts";
import { CONSISTENCY_VERSION, consistencyFindings, consistencyOf, disagreementWhere, printedLines, printedText } from "../src/lib/report/consistency.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const has = (fs: { where: string; what: string }[], re: RegExp) => fs.some((f) => re.test(`${f.where} ${f.what}`));

// --- a page built by hand, with the same block shape the renderer prints ---
const sec = (n: number, label: string, body = "") => `<section><div class="ey">${n} · ${label}</div><h2>${label}</h2>${body}</section>`;
const tbl = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const tile = (label: string, value: string, sub = "") => `<div class="tile"><div class="lab">${label}</div><div class="num">${value}</div><div class="small">${sub}</div></div>`;
const card = (name: string, v: number | null, line: string, change = "") => `<div class="platform"><div class="pn"><span class="pi"><svg></svg></span>${name}</div>${v == null ? `<div class="pv none">Not measured this month</div>` : `<div class="pv">${v}%</div><div class="pbar" role="img"><span style="width:${v}%"></span></div><div class="pl">${line}</div>${change ? `<div class="pc">${change}</div>` : ""}`}</div>`;
const win = (big: string, title: string, sentence: string) => `<div class="win"><div class="big">${big}</div><b>${title}</b><p>${sentence}</p></div>`;
const page = (...parts: string[]) => `<!doctype html><html><head><title>Test Shop · October 2026 SEO report</title><style>.x{}</style></head><body><main>${parts.join("")}<div class="part">Part 2 · The details<small>x</small></div></main></body></html>`;
/** One consistent report page: every number below agrees with every other. */
const good = () =>
  page(
    sec(1, "At a glance", `<div class="tiles">${tile("People who clicked from Google", "412", "up")}${tile("Leads from Google visits", "31")}${tile("Search visibility", "47<small> /100</small>", "up 3 points")}${tile("AI answers that named you", "8<small> of 24</small>")}</div>`),
    `<section id="platformCards"><h2>Where you show up</h2><div class="platforms">${card("Google search", 33, "of your 12 tracked searches on page 1", "up 10 points")}${card("SE&#82;P top 3 map", 40, "of searches in the top 3", "up 5 points")}${card("Map grids", 55, "of map spots in the top 3", "up 5 points")}${card("AI answers", 33, "of answers name you", "up 8 points")}</div></section>`,
    sec(2, "Your services", tbl(["Service", "Google", "Google map"], [["Window Tinting", "#4", "#1"], ["Ceramic Coating", "Not in the top 20", "#2"]])),
    sec(3, "Wins", `<div class="cards">${win("#1", "Top shop on the Google map", "Window tinting: #1 on the Google map.")}${win("#4", "First page of Google", "Window tinting: #4 on Google.")}</div>`),
    sec(4, "The honest part", `<div class="down"><ul><li>Top 3 on the Google map: 1, from 2</li></ul><div class="row"><b>Why</b><span>Clicks went from 405 to 412.</span></div></div>`),
    sec(5, "Search results", tbl(["Service", "Google", "Google map"], [["Window tinting in Naples", "#4", "#1"], ["Ceramic coating in Naples", "Not in the top 20", "#2"]])),
    sec(6, "Visits and leads", tile("Leads", "31")),
    sec(7, "Google search", tile("Clicks", "412")),
    sec(8, "Google results", tbl(["Search", "Google", "Google map", "Note"], [["window tinting naples", "#4", "#1", "Top shop on the map"]])),
    sec(9, "Google Business Profile", `<div class="n">12 /14</div><p>You have 12 of the 14 things the top shops have on their Google listing.</p>`),
  );
const HEAD = [
  "412 people clicked through to your site from Google in October 2026, up 1.7% compared with September.",
  "1 search reached the top 3 on the Google map: window tinting naples.",
  "On the map, the shop is in the top 3 at 55% of the spots scanned around it (the average of 2 map grids).",
  "Your Business Profile has 12 of the 14 things the top shops have.",
  "When we asked the AI tools, they named Test Shop in 8 of 24 answers this month.",
  "31 leads from Google in October 2026 (22 the month before).",
  "Your search visibility for Window Tinting is about 47 out of 100, up from 44.",
  "10 of the 30 searches we track are on page 1 of Google.",
];
const rep = (o: Record<string, unknown> = {}) => ({ headline: HEAD, client: { name: "Test Shop" }, month: "2026-10", ...o }) as unknown as ClientReport;
const gate = (html = good(), o: Record<string, unknown> = {}) => consistencyFindings(rep(o), html);

// --- the printed-text shape ---
{
  const L = printedLines(good());
  assert.equal(L[0], "Test Shop · October 2026 SEO report", "the title is the first line");
  assert.ok(L.includes("People who clicked from Google") && L[L.indexOf("People who clicked from Google") + 1] === "412", "a tile's label and its number are each a line");
  assert.ok(L.includes("SERP top 3 map"), "entities are decoded (the card name is written with a numeric entity on purpose)");
  assert.ok(L.includes("#1 Top shop on the Google map Window tinting: #1 on the Google map."), "a win is one line");
  assert.ok(L.includes("2 · Your services") && L.includes("Window Tinting") && L[L.indexOf("Window Tinting") + 1] === "#4" && L[L.indexOf("Window Tinting") + 2] === "#1", "a table row is its cells, one per line");
  assert.ok(!L.some((l) => /\.x\{\}/.test(l)), "styles are not text");
  assert.equal(printedText(good()), L.join("\n"));
  ok("printed text: one line per block, title first, entities decoded, a win on one line, no styles");
}

// --- quiet on a consistent report ---
assert.deepEqual(gate(), [], JSON.stringify(gate()));
assert.deepEqual(consistencyOf(rep(), good()), { version: CONSISTENCY_VERSION, findings: [] });
ok("a consistent report has no findings");

// --- the real renderer's output for the fixture client is quiet too (the checks do not trip on how the page is really written) ---
{
  const built = buildReport(monthlyInput());
  assert.deepEqual(consistencyFindings(built, renderReportHtml(built)), [], "the fixture report");
  ok("the fixture client's real page has no findings");
}

// --- 1. impossible points change (Precision: 24% "up 50 points") ---
{
  const f = gate(good().replace("of your 12 tracked searches on page 1</div><div class=\"pc\">up 10 points", "of your 12 tracked searches on page 1</div><div class=\"pc\">up 50 points"));
  assert.ok(has(f, /Google search card shows 33% and "up 50 points".*-17%/), JSON.stringify(f));
  const g = gate(good().replace("up 5 points</div></div><div class=\"platform\"><div class=\"pn\"><span class=\"pi\"><svg></svg></span>Map grids", "down 70 points</div></div><div class=\"platform\"><div class=\"pn\"><span class=\"pi\"><svg></svg></span>Map grids"));
  assert.ok(has(g, /top 3 map card shows 40% and "down 70 points".*110%/), JSON.stringify(g));
  assert.deepEqual(gate(good().replace("up 10 points", "up 1 point")), [], "a point is 'point', and a possible change is fine");
  ok("impossible change: last month below 0 or above 100 is a finding (up and down, singular and plural)");
}

// --- 2. map top 3 counts ---
{
  const f = gate(good().replace("Top 3 on the Google map: 1, from 2", "Top 3 on the Google map: 18, from 21"));
  assert.ok(has(f, /Searches in the top 3 on the Google map: The headline says 1; The honest part says 18\. The Google results table shows 1 search in the top 3\./), JSON.stringify(f));
  assert.equal(disagreementWhere(f), "The headline and The honest part");
  ok("map top 3: the headline and the honest part must say one number");
}

// --- 2b. stage 3: one N of M for the map top 3 (headline, line under the table, honest part, card) ---
{
  const h = (n: number, m: number) => [`${n} of the ${m} searches with a Google map reading ${n === 1 ? "is" : "are"} in the top 3 on the Google map.`];
  const g4 = () => good().replace("Top 3 on the Google map: 1, from 2", "Top 3 on the Google map: 4, from 6");
  const only = (f: { where: string; what: string }[]) => f.filter((x) => /top 3 on the Google map/.test(x.what));
  assert.deepEqual(only(consistencyFindings(rep({ headline: h(4, 10) }), g4())), [], "4 of 10 is the card's 40%");
  const f = only(consistencyFindings(rep({ headline: h(5, 10) }), g4()));
  assert.ok(has(f, /the Google map box card says 40%; 5 of 10 is 50%/), JSON.stringify(f));
  const g = only(consistencyFindings(rep({ headline: h(4, 10) }), g4().replace("Top 3 on the Google map: 4, from 6", "Top 3 on the Google map: 3, from 5")));
  assert.ok(has(g, /The headline says 4; The honest part says 3/), JSON.stringify(g));
  const cap = g4().replace("</main>", `<p class="small">6 of the 10 searches with a Google map reading are in the top 3 on the Google map. This table lists 3 of the 20 searches we track.</p></main>`);
  assert.ok(has(only(consistencyFindings(rep({ headline: h(4, 10) }), cap)), /The headline and The honest part say 4; The line under the Google results table says 6/));
  ok("map top 3: headline, the line under the table, the honest part and the card are one N of M");
}

// --- 3. core services against results by service ---
{
  const f = gate(good().replace('<td>Window tinting in Naples</td><td>#4</td><td>#1</td>', "<td>Window tinting in Naples</td><td>#4</td><td>#6</td>"));
  const core = f.filter((x) => x.where === "Your core services and Results by service and city");
  assert.equal(core.length, 1, JSON.stringify(f));
  assert.equal(core[0].what, 'Your core services says Window Tinting map #1; Results by service and city says "Window tinting in Naples" map #6.');
  assert.ok(has(f, /Wins says Window tinting is #1 on the Google map; Results by service and city says .* map #6/), "and the win that says #1 is caught against the same row");
  const g = gate(good().replace("<td>Ceramic coating in Naples</td><td>Not in the top 20</td>", "<td>Ceramic coating in Naples</td><td>#9</td>"));
  assert.ok(has(g, /Ceramic Coating on Google Not in top 20; .*"Ceramic coating in Naples" #9/), JSON.stringify(g));
  const h = gate(good().replace("<td>Not in the top 20</td><td>#2</td></tr></tbody>", "<td>Not in the top 100</td><td>#2</td></tr></tbody>"));
  assert.ok(has(h, /Ceramic Coating on Google Not in top 100; .*Not in top 20/), "a different depth is a different number");
  ok("service ranks: core services and results by service must show the same Google and map rank for the same service");
}

// --- 4. wins against the tables ---
{
  const f = gate(good().replace("Window tinting: #1 on the Google map.", "Window tinting: #2 on the Google map."));
  assert.ok(has(f, /Wins says Window tinting is #2 on the Google map; Your core services says "Window Tinting" map #1/), JSON.stringify(f));
  assert.ok(has(f, /Wins says Window tinting is #2 on the Google map; Results by service and city says .* map #1/));
  const g = gate(good().replace("Window tinting: #4 on Google.", "Window tinting: #1 on Google."));
  assert.ok(has(g, /Wins says Window tinting is #1 on Google; Your core services says "Window Tinting" #4/), JSON.stringify(g));
  ok("wins: a win says what the core services and results tables say, on the map and on Google");
}

// --- 4b. stage 2 formats: a win that names its city and search, a core row that is one of several city rows, page rows against the total ---
{
  const g2 = (html: string) => consistencyFindings(rep({ headline: [] }), html);
  const city = (g: string, m: string, pageRows = "") => page(
    sec(2, "Your services", tbl(["Service", "Google", "Google map", "Based on"], [["Window Tinting", g, m, "“window tint estero”, checked 28 Oct"]])),
    sec(3, "Wins", `<div class="cards">${win(m, "Top shop on the Google map", `window tinting in Estero (search “window tint estero”, checked 28 Oct): ${m} on the Google map.`)}</div>`),
    sec(5, "Search results", tbl(["Service", "Google", "Google map", "Based on"], [["Window Tinting in Naples", "#9", "#2", "“window tint naples”, checked 28 Oct"], ["Window Tinting in Estero", "#4", "#1", "“window tint estero”, checked 28 Oct"]])),
    pageRows,
  );
  assert.deepEqual(g2(city("#4", "#1")), [], "the core row is the home city's (Estero), one of two city rows; the win names Estero and matches its row");
  const f = g2(city("#4", "#2"));
  assert.ok(has(f, /Wins says window tinting in Estero is #2 on the Google map; Results by service and city says "Window Tinting in Estero" map #1/), JSON.stringify(f));
  const g = g2(city("#7", "#1"));
  assert.ok(has(g, /Your core services says Window Tinting on Google #7; Results by service and city says "Window Tinting in Naples" #9/), JSON.stringify(g));
  const pages = (leads: string[]) => sec(6, "Visits and leads", `${tile("Visits from Google", "1,176")}${tile("Leads", "20")}<h3 class="s">Pages that brought the leads</h3>${tbl(["Page", "Visits", "Leads"], leads.map((l, i) => [`P${i}`, "–", l]))}`);
  assert.deepEqual(g2(city("#4", "#1", pages(["12", "8"]))), []);
  assert.ok(has(g2(city("#4", "#1", pages(["12", "9"]))), /Pages that brought the leads add up to 21; the total is 20\./));
  const vis = sec(6, "Visits and leads", `${tile("Visits from Google", "1,176")}${tile("Leads", "20")}<h3 class="s">Pages that brought the leads</h3>${tbl(["Page", "Visits", "Leads"], [["A", "700", "10"], ["B", "639", "10"]])}`);
  assert.ok(has(g2(city("#4", "#1", vis)), /The visits listed by page add up to 1,339; the visits from Google total is 1,176\./));
  ok("stage 2: a win that names its city, a core row among several city rows, and page rows against the totals");
}

// --- 4c. a column the page left out is not read as the next one (DaVinci Detail: the AI column "22 of 57 answers" read as a map rank) ---
{
  const g2 = (html: string) => consistencyFindings(rep({ headline: [] }), html);
  const noMap = page(
    sec(2, "Your services", tbl(["Service", "Google", "Based on"], [["Ceramic Coating", "#13", "“ceramic coating near me” in Laplace, checked 29 Oct"]])),
    sec(5, "Search results", tbl(["Service", "Google", "Based on", "AI answers"], [["Ceramic coating in Laplace", "#13", "“ceramic coating near me” in Laplace, checked 29 Oct", "22 of 57 answers"]])),
  );
  assert.deepEqual(g2(noMap), [], "no map column in either table: the AI cell is not a map rank");
  // the outside checker (consistency_check.py) reads the second cell after the name as the "map" cell: in both tables that cell is the same "Based on" line, so nothing leaks
  const lines = printedLines(noMap), after = (name: string) => lines.slice(lines.indexOf(name) + 1, lines.indexOf(name) + 3);
  assert.deepEqual(after("Ceramic Coating"), after("Ceramic coating in Laplace"), "Google, then Based on, in both tables");
  const bad = noMap.replace("Ceramic coating in Laplace</td><td>#13", "Ceramic coating in Laplace</td><td>#9");
  assert.ok(has(g2(bad), /Your core services says Ceramic Coating on Google #13; .* #9/), "the Google column is still compared: " + JSON.stringify(g2(bad)));
  ok("a column left out of a table is read from its header, so the AI cell is never taken for a map rank");
}

// --- 5. clicks ---
{
  const f = gate(good().replace(tile("Clicks", "412"), tile("Clicks", "410")));
  assert.ok(has(f, /Clicks from Google: This month at a glance, The headline and The honest part say 412; What Google sent you says 410\./), JSON.stringify(f));
  const g = consistencyFindings(rep({ headline: ["405 people clicked through to your site from Google in October 2026."] }), good());
  assert.ok(has(g, /The headline says 405/), JSON.stringify(g));
  const h = gate(good().replace("Clicks went from 405 to 412.", "Clicks from Google fell from 405 to 400. Most of the drop was on your home page."));
  assert.ok(has(h, /The honest part says 400/), JSON.stringify(h));
  const i = gate(good(), { search: { totals: { clicks: 399 } } });
  assert.ok(has(i, /The saved Search Console total says 399/), JSON.stringify(i));
  ok("clicks: the glance tile, the search tile, the headline, the honest part and the saved total are one number");
}

// --- 6. leads ---
{
  const f = gate(good().replace(tile("Leads", "31"), tile("Leads", "29")));
  assert.ok(has(f, /Leads from Google: This month at a glance and The headline say 31; Visits and leads says 29\./), JSON.stringify(f));
  const g = consistencyFindings(rep({ headline: ["33 leads from Google in October 2026."] }), good());
  assert.ok(has(g, /The headline says 33/));
  ok("leads: the glance tile, the analytics tile and the headline are one number");
}

// --- 7. visibility ---
{
  const f = gate(good().replace("47<small> /100</small>", "52<small> /100</small>"));
  assert.ok(has(f, /Search visibility: This month at a glance says 52; The headline says 47/), JSON.stringify(f));
  const g = gate(good(), { marketShare: { overall: { share: 47, was: 140 } } });
  assert.ok(has(g, /47 now and 140 before, and a score is always between 0 and 100/), JSON.stringify(g));
  ok("visibility: the tile and the headline are one score, and a score outside 0 to 100 is a finding");
}

// --- 8. page 1 ---
{
  const withTile = (n: number) => good().replace(tile("Leads", "31"), `${tile("Leads", "31")}${tile("Searches on page 1", String(n), "of 30 checked.")}`);
  assert.deepEqual(gate(withTile(10)), []);
  const f = gate(withTile(14));
  assert.ok(has(f, /Searches on page 1 of Google: This month at a glance says 14; The headline says 10/), JSON.stringify(f));
  ok("page 1: the tile and the headline are one count");
}

// --- 9. map grid % (808 Shine: headline 82% vs card 55%) ---
{
  const f = consistencyFindings(rep({ headline: [...HEAD.slice(0, 2), "On the map, the shop is in the top 3 at 82% of the spots scanned around it (the average of 3 map grids)."] }), good());
  assert.ok(has(f, /Share of the map grid in the top 3: The Map grids card says 55%; The headline says 82%/), JSON.stringify(f));
  assert.deepEqual(consistencyFindings(rep({ headline: [...HEAD.slice(0, 2), "On the map, the shop is in the top 3 at 56% of the spots scanned around it (the average of 3 map grids)."] }), good()), [], "a rounding point is not a disagreement");
  ok("map grid %: the headline and the Map grids card are one percent");
}

// --- 10. AI count and % ---
{
  const f = consistencyFindings(rep({ headline: [...HEAD.slice(0, 4), "When we asked the AI tools, they named Test Shop in 9 of 24 answers this month."] }), good());
  assert.ok(has(f, /AI answers that named you: The headline says 9 of 24; This month at a glance says 8 of 24/), JSON.stringify(f));
  const g = gate(good(), { ai: { platforms: [{ named: { hits: 8, of: 24 } }, { named: { hits: 3, of: 6 } }, { named: { hits: 2, of: 2 } }] } });
  assert.ok(has(g, /The saved AI answers says 11 of 30/), JSON.stringify(g)); // (a tool with fewer than 5 answers is not counted anywhere)
  const h = gate(good().replace(card("AI answers", 33, "of answers name you", "up 8 points"), card("AI answers", 60, "of answers name you")));
  assert.ok(has(h, /AI card says 60%/), JSON.stringify(h));
  assert.deepEqual(consistencyFindings(rep(), good(), { aiInReport: false }).filter((x) => /^AI answers that named you: /.test(x.what)), [], "no AI count comparison without AI");
  ok("AI: the headline, the tile, the saved answers and the card are one count and one percent");
}

// --- 11. listing "X of Y" ---
{
  const f = gate(good().replace("12 /14", "11 /14"));
  assert.ok(has(f, /Things the top shops have that you have too: The headline says 12 of 14; Your Google listing says 11 of 14/), JSON.stringify(f));
  const g = gate(good(), { gbp: { checklist: { done: 12, total: 15 } } });
  assert.ok(has(g, /The saved listing checklist says 12 of 15/), JSON.stringify(g));
  ok("listing X of Y: the headline, the table's score and the saved checklist are one pair");
}

// --- 12. a tiny drop is not "most of the drop" ---
{
  const f = gate(good().replace("Clicks went from 405 to 412.", "Clicks from Google fell from 137 to 136. Most of the drop was on your home page."));
  assert.ok(has(f, /Most of the drop" for a fall of 1 click \(137 to 136\)/), JSON.stringify(f));
  const g = gate(good().replace("Clicks went from 405 to 412.", "Clicks from Google fell from 400 to 380. Most of the drop was on your home page."));
  assert.ok(!has(g, /Most of the drop/), "a real drop is fine");
  ok("honest part: 'most of the drop' on a drop of a click or two is a finding");
}

// --- 13. AI in a report whose package has no AI ---
{
  const noAi = { aiInReport: false };
  // the headline, hand-written or not
  const f = consistencyFindings(rep({ headline: ["Your website appeared on Google's first page for 17 of 34 measured searches. AI tools named your shop in 37 of 99 answers."] }), good(), noAi);
  assert.ok(f.some((x) => x.where === "The headline" && /headline mentions AI/.test(x.what) && /37 of 99/.test(x.what)), JSON.stringify(f));
  // the page too: the AI tile and card, in their sections; the opening note's ChatGPT is not read
  const page = good().replace("<section><div class=\"ey\">1 ·", `<section id="note"><h2>${"A Note Before You Read This Report"}</h2><p>More people ask ChatGPT or Gemini to find a shop.</p></section><section><div class="ey">1 ·`);
  const g = consistencyFindings(rep({ headline: [] }), page, noAi);
  assert.ok(g.some((x) => x.where === "At a glance" && /AI answers that named you/.test(x.what)), JSON.stringify(g));
  assert.ok(!g.some((x) => /ChatGPT or Gemini/.test(x.what)), "the opening note is not read");
  assert.ok(!consistencyFindings(rep({ headline: [], client: { name: "AI Auto Spa" } }), good().replaceAll("Test Shop", "AI Auto Spa").replace(tile("AI answers that named you", "8<small> of 24</small>"), "").replace(card("AI answers", 33, "of answers name you", "up 8 points"), ""), noAi).some((x) => /AI Auto Spa/.test(x.what) && /mentions AI/.test(x.what) && !/answers/.test(x.what)), "a shop called AI Auto Spa keeps its name");
  // and it is decided by the report's package when no override is given
  const level2 = { clientPackage: { packageName: "Level 2", state: "set", aiInReport: false } };
  assert.ok(has(consistencyFindings(rep({ ...level2, headline: ["AI tools named your shop in 37 of 99 answers."] }), good()), /package has no AI/), "the report's own package decides");
  assert.ok(!has(consistencyFindings(rep({ headline: ["AI tools named your shop in 37 of 99 answers."] }), good()), /package has no AI/), "a report with AI is left alone");
  ok("AI in a no-AI report: the headline (hand-written or not) and the page are findings; the opening note and the shop's own name are not");
}

// --- 14. report_check.py wording ---
{
  const cases: [string, string, RegExp][] = [
    ["Your press release is drafted and sent out on November 5.", "Press wording", /Press wording from before the press rule/],
    ["Agency team to confirm the plan.", "Internal notes", /Internal notes in the client's copy/],
    ["Date to be agreed", "Internal notes", /Internal notes/],
    ["Lead tracking is not connected.", "Internal notes", /Internal notes/],
    ["Your services in Google's own search data", "The old services table", /The old services table/],
    ["Too few AI answers yet for: x.", "Raw AI lists", /Raw AI lists/],
    ["Page on your site", "Page on your site", /Page on your site/],
    ["We do not know the reason for the dip.", "A drop with no cause", /A drop with no cause/],
    ["The link went live on October 5, 2026.", "An exact day", /An exact day/],
    ["Window tinting — ceramic coating", "An em dash", /An em dash/],
  ];
  for (const [line, name, re] of cases) {
    const f = gate(good().replace("<p>You have 12 of the 14 things the top shops have on their Google listing.</p>", `<p>You have 12 of the 14 things the top shops have on their Google listing.</p><p>${line}</p>`));
    assert.ok(f.some((x) => re.test(x.what) && x.where === "Google Business Profile"), `${name}: ${JSON.stringify(f)}`);
  }
  assert.deepEqual(gate(good().replace("<p>You have 12 of the 14 things the top shops have on their Google listing.</p>", "<p>You have 12 of the 14 things the top shops have on their Google listing.</p><p>October 2026 and October 5 are not exact days.</p>")), []);
  ok("wording: every report_check.py pattern fires on the page, in the section it sits in");
}

// --- a check that cannot run is a finding, never a crash ---
{
  const broken = { get headline(): string[] { throw new Error("boom"); } } as unknown as ClientReport;
  assert.throws(() => consistencyFindings(broken, good()), /boom/, "bad input to the entry point itself is the caller's error");
  const f = consistencyFindings(rep({ marketShare: { get overall(): never { throw new Error("no score"); } } }), good());
  assert.ok(has(f, /The visibility check could not run \(no score\)/), JSON.stringify(f));
  ok("a check that cannot run is itself a finding (fail closed)");
}

console.log("report consistency gate: printed text, quiet on a consistent report, every check fires on its contradiction");
