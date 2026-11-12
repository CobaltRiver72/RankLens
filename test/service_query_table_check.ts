import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serviceQueryTable } from "../src/lib/report/serviceQueryTable.ts";
import { reportCopy } from "../src/lib/report/content.ts";
import { renderV2 } from "../src/lib/report/layoutV2.ts";

const block = {
  title: "Your services in Google's own search data",
  text: "October 1-31, 2026. Small samples can change sharply.\n**Window tinting:** window tinting kissimmee | 111 shown | 1 click | position 10.\n**Paint protection film:** paint protection film kissimmee | 1 shown | 0 clicks | position 8.\n**Ceramic coating:** No row was available for ceramic coating kissimmee. That does not prove the service never appeared.\n\nThe whole site's average position was 12.2, compared with 16.3 in September.\nSource: Google Search Console."
};
const before = structuredClone(block);
const html = serviceQueryTable(block)!;
assert.deepEqual(block, before, "Rendering never changes stored owner copy");
assert.match(html, /<thead><tr><th scope="col">Service/);
assert.match(html, /<th scope="row">Window tinting<\/th>/);
assert.match(html, /data-label="Times shown" class="sqt-number">111/);
assert.match(html, /data-label="Average position" class="sqt-number">10<\/td>/);
assert.match(html, /colspan="4" data-label="Data status">No row was available/);
assert.match(html, /That does not prove the service never appeared/);
assert.match(html, /October 1-31, 2026/);
assert.match(html, /12.2, compared with 16.3 in September/);
assert.match(html, /Source: Google Search Console/);
assert.match(html, /@media screen and \(max-width:600px\)/);
assert.match(html, /@media print/);
const scoped=html.replace('<section','<section data-report-scope="services"'),queryColumn=reportCopy(scoped).items.find(i=>i.kind==='column'&&i.auto==='Exact search')!;
const hiddenQuery=reportCopy(scoped,{}, {[queryColumn.id]:{hidden:true}}).html;assert.ok(!hiddenQuery.includes('>window tinting kissimmee</td>'));assert.match(hiddenQuery,/<th scope="row">Window tinting/);assert.match(hiddenQuery,/>111<\/td>/);assert.match(hiddenQuery,/That does not prove the service never appeared/);
assert.equal(serviceQueryTable({...block, html: "<section>Owner HTML</section>"}), undefined);
assert.equal(serviceQueryTable({...block, title: "Unrelated note"}), undefined);
assert.equal(serviceQueryTable({...block, text: block.text.replace("111 shown", "many shown")}), undefined);
assert.equal(serviceQueryTable({...block, text: block.text.replace("1 click", "200 clicks")}), undefined);
assert.equal(serviceQueryTable({...block, text: block.text.replace("position 10.", "position 0.")}), undefined);
assert.equal(serviceQueryTable({...block, text: block.text.replace("**Ceramic coating:**", "Ceramic coating:")}), undefined);
const other = serviceQueryTable({...block, text: block.text.replaceAll("111", "253").replaceAll("kissimmee", "elsewhere").replaceAll("Window tinting", "Other service")})!;
assert.match(other, />253<\/td>/);
assert.match(other, /Other service/);
assert.doesNotMatch(other, /kissimmee|111/);
assert.match(serviceQueryTable({...block, text: block.text.replace("Window tinting", "Tint <script>")})!, /Tint &lt;script&gt;/);

// The retained report is optional outside the owner's private workspace.
const fixturePath = new URL("../client-data/reporting-v3-preview/live/407-Sunset-Customs-2026-10.json", import.meta.url);
try {
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  let saved: typeof block | undefined;
  function find(value: any) {
    if (!value || typeof value !== "object" || saved) return;
    if (value.title === block.title && typeof value.text === "string") saved = value;
    else Object.values(value).forEach(find);
  }
  find(fixture);
  assert.ok(saved);
  const rendered = serviceQueryTable(saved)!;
  assert.ok(rendered);
  assert.equal((rendered.match(/<th scope="row">/g) ?? []).length, 8);
  assert.match(rendered, /all 207 available October query rows/);
  assert.match(rendered, /remaining site clicks are not a verified total/);
  const report = fixture.after.report;
  const stored = JSON.stringify(report);
  const reportHtml = renderV2(report);
  assert.match(reportHtml, /class="service-query-table"/);
  assert.equal((reportHtml.match(/<th scope="row">/g) ?? []).length, 8);
  assert.equal(JSON.stringify(report), stored, "Shared report rendering preserves the source record");
  const overridden = structuredClone(report);
  overridden.custom.draftContent = {...overridden.custom.draftContent, "cb7/div/text": {text: "Owner-specific exception"}};
  assert.doesNotMatch(renderV2(overridden), /class="service-query-table"/, "Existing authored-copy exceptions retain the original layout and edit paths");
} catch (error: any) {
  if (error.code !== "ENOENT") throw error;
}
console.log("Service query table: strict parsing, missing-data wording, exact dates/numbers, owner-copy preservation, escaping, alternate clients and responsive/print markup PASS");
