import assert from 'node:assert/strict';
import {buildReport,renderReportHtml,legacyRenderReportHtml} from '../src/lib/report/monthly.ts';
import {clientWorkVolumeHtml,reportCopy} from '../src/lib/report/content.ts';
import {CLOUD_NEXT,CLOUD_DEFINITION,cloudPriority} from '../src/lib/report/cloudWords.ts';
import {monthlyInput} from './lib/brandFixture.ts';
import {openReportStore} from '../server/reportStore.mjs';

const input=monthlyInput(), report=buildReport(input), before=JSON.stringify(report);
const edited={...report,headline:['October work included tracking setup and 10 cloud links. 42 clicks and 19 reviews.'],builtHeadline:[],custom:{order:[],hidden:[],notes:{},charts:{donut:true,bars:true},numberStrip:['links','work','clicks'],blocks:[{id:'custom1',title:'Owner note',text:'We built 20 business listings. The shop earned 35 reviews.',after:'next',on:true}],priorities:[{text:'10 cloud links; 20 business listings.',date:'In November 2026'}]}} as typeof report;
const html=renderReportHtml(edited);
// The owner's own headline keeps its "10 cloud links" word for word; the owner's note block and priority still lose their work counts.
assert.doesNotMatch(html,/Coming from ChatGPT|20 business listings|New links confirmed live|Pieces of work finished/);
assert.equal(html.split('10 cloud links').length-1,1,'the count survives only in the owner\'s headline');
assert.ok(html.includes(CLOUD_NEXT)); assert.ok(html.includes('42 clicks and 19 reviews')); assert.ok(html.includes('The shop earned 35 reviews.'));
assert.ok(html.includes(CLOUD_DEFINITION));assert.equal(JSON.stringify(report),before);
const fragment='<p>We built <strong>10</strong> cloud links and 20 business listings. Results: 42 clicks, 19 reviews, 3 AI answers, rank 2 on October 10.</p><table><caption>Built 7 articles</caption><tr><th>Backlinks</th><th>Clicks</th></tr><tr><td>14</td><td>42</td></tr></table>';
const clean=clientWorkVolumeHtml(fragment);assert.doesNotMatch(clean,/>10<|20 business listings|7 articles|>14</);assert.match(clean,/>42<\/td>/);assert.match(clean,/42 clicks, 19 reviews, 3 AI answers, rank 2 on October 10/);
const row=clientWorkVolumeHtml('<p>Links built: 10. 42 clicks.</p><table><tr><th></th><th>Count</th><th>Clicks</th></tr><tr><th>Backlinks</th><td>10</td><td>42</td></tr></table>');assert.doesNotMatch(row,/built: 10|>10</);assert.match(row,/>42<\/td>/);
const base='<section data-report-scope="custom"><p>Original words.</p></section>';const item=reportCopy(base).items.find(x=>x.kind==='text')!;
const owner=reportCopy(base,{[item.id]:{text:'Built 8 citations. Kept 123 clicks from Google.'}}).html;
assert.match(clientWorkVolumeHtml(owner),/Built citations. Kept 123 clicks/);
assert.doesNotMatch(legacyRenderReportHtml(edited),/10 cloud links|20 business listings|Pieces of work finished/);
const {store}=await openReportStore(':memory:');try {store.saveDraft({client:'a',month:'2026-10',report,html:'<p>10 cloud links</p>',preparedBy:null,headlineEdit:null,now:1});const frozen=store.approve({client:'a',month:'2026-10',by:'fixture',now:2}).html;renderReportHtml(edited);assert.equal(store.get('a','2026-10',{body:true}).html,frozen);}finally{store.close();}
console.log('November 11 report wording: automatic and owner copy, split tags, table, result numbers, glossary and frozen approval passed');

// Catalog IDs are computed before the final display transform, just like edit application.
const {renderReportCatalogHtml}=await import('../src/lib/report/monthly.ts');
const catalogReport={...report,headline:['Tracking setup and 10 cloud links helped.'],builtHeadline:[],custom:{order:[],hidden:[],blocks:[],notes:{},charts:{donut:true,bars:true}}} as typeof report;
const sourceItem=reportCopy(renderReportCatalogHtml(catalogReport)).items.find(i=>i.kind==='block' && i.auto.includes('Tracking setup and 10 cloud links helped.'))!;
assert.ok(sourceItem);const editedCatalog={...catalogReport,custom:{...catalogReport.custom!,clientContent:{[sourceItem.id]:{text:'Owner saved 8 backlinks. Google clicks were 123.'}}}};
const output=renderReportHtml(editedCatalog);assert.match(output,/Owner saved backlinks\. Google clicks were 123\./);assert.doesNotMatch(output,/8 backlinks/);
const catalogEdit=reportCopy(renderReportCatalogHtml(editedCatalog),editedCatalog.custom.clientContent);assert.equal(catalogEdit.items.find(i=>i.id===sourceItem.id)?.source,'client');
assert.ok(!catalogEdit.warnings.some(w=>w.startsWith(sourceItem.id+': this item')));

assert.equal(cloudPriority('Add 10 new cloud links for your business. Add 20 new business listings across your Google listing and website. Keep this owner note.'), CLOUD_NEXT+' Keep this owner note.');
assert.match(cloudPriority('Add 10 cloud links with 123 clicks. Add 20 business listings.'),/123 clicks/);
const editedPriority={...report,custom:{order:[],hidden:[],blocks:[],notes:{},charts:{donut:true,bars:true},priorities:[{text:'Review our next work.',date:'November'}]}} as typeof report;
const priorityItem=reportCopy(renderReportCatalogHtml(editedPriority)).items.find(i=>i.kind==='text'&&i.auto==='Review our next work.')!;assert.ok(priorityItem);
const savedPriority={...editedPriority,custom:{...editedPriority.custom!,clientContent:{[priorityItem.id]:{text:'Add 10 new cloud links for your business. Add 20 new business listings across your Google listing and website. Keep this owner note.'}}}};
const priorityHtml=renderReportHtml(savedPriority);assert.ok(priorityHtml.includes(CLOUD_NEXT));assert.ok(priorityHtml.includes('Keep this owner note.'));assert.doesNotMatch(priorityHtml,/10 new cloud links|20 new business listings/);
const {clientCopyItems}=await import('../src/lib/report/content.ts');
const editedPriorityCatalog=reportCopy(renderReportCatalogHtml(editedPriority),savedPriority.custom.clientContent);
const effective=clientCopyItems(editedPriorityCatalog.items).find(i=>i.id===priorityItem.id)!;
assert.equal(effective.id,priorityItem.id);assert.equal(effective.auto,priorityItem.auto);assert.ok(effective.text.includes(CLOUD_NEXT));assert.ok(effective.text.includes('Keep this owner note.'));assert.doesNotMatch(effective.text,/10 new cloud links|20 new business listings/);
// Publication volumes and encoded spaces are presentation-only; measured results survive.
const publication=`<section id="pr"><h2>Press release</h2><p>Around <b>350</b>&nbsp;published placements, <span>thirty</span>&#160;copies and 12 different websites. Results: 123 clicks, 456 impressions, rank #4, 7 reviews and 3 AI answers.</p><table><tr><th>Placements</th><th>Clicks</th></tr><tr><td>350</td><td>123</td></tr></table></section><p>Built <b>twenty</b>&#xA0;cloud links and <strong>30</strong>&nbsp;cloud links. Checked 9 sites and received 12 AI answers.</p>`;
const publicationSafe=clientWorkVolumeHtml(publication);assert.doesNotMatch(publicationSafe,/>350<|thirty|>12 different websites|twenty|>30<|&#160;copies/);assert.match(publicationSafe,/>123<\/td>/);assert.match(publicationSafe,/123 clicks, 456 impressions, rank #4, 7 reviews and 3 AI answers/);assert.match(publicationSafe,/9 sites and received 12 AI answers/);
const compound=clientWorkVolumeHtml('<p>The distribution reached three hundred and fifty published placements; around 350 copies were confirmed live. The campaign had 123 clicks.</p>');assert.doesNotMatch(compound,/three hundred|350 copies/);assert.match(compound,/123 clicks/);
const native=structuredClone(report);native.client.name='Miracle Auto Spa';native.pr={releases:[{headline:'News',status:'published',placements:350,live:300,independentSources:200}],spend:'',summary:'350 dated places, 300 confirmed live, on 200 different websites'};native.publicationCampaigns=[{releaseId:'p',campaignMonth:native.month,headline:'News',publishedOn:'2026-10-01',placements:[{outlet:'Example News',url:'https://example.org/news',indexing:[]}],indexing:[],distributionSummary:{scope:'published-placement-count',count:350,precision:'approximate',basis:'owner-reported'}}];const nativeBefore=JSON.stringify(native);for(const render of [renderReportHtml,legacyRenderReportHtml]){const visible=render(native);assert.equal(visible.match(/350 dated places|300 confirmed live|200 different websites|around 350|350 published placements/i)?.[0],undefined,render.name);}assert.equal(JSON.stringify(native),nativeBefore);
