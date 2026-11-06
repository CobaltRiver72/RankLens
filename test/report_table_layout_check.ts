// Long Google AI-box readings must not change table copy identities or facts.
// Browser width/row measurements are also checked on the actual 407 drafts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderMarketShareHtml,type MarketSharePart} from '../src/lib/report/marketShare.ts';
import {reportCopy} from '../src/lib/report/content.ts';
import {withId} from '../src/lib/report/custom.ts';
import {BASE_CSS} from '../src/lib/report/brand/skin.ts';
const part=JSON.parse(fs.readFileSync(new URL('./fixtures/report-visibility-table.json',import.meta.url),'utf8')) as MarketSharePart;
const legacy=fs.readFileSync(new URL('./fixtures/report-visibility-table-legacy.html',import.meta.url),'utf8');
const current=renderMarketShareHtml(part);
const draw=(html:string,edits={})=>reportCopy(withId('marketShare','where',html).html,{},edits);
const old=draw(legacy), now=draw(current);
const retained=now.items.filter(i=>old.items.some(o=>o.id===i.id)&&i.id!=='marketShare');
assert.deepEqual(retained.map(i=>({id:i.id,auto:i.auto,kind:i.kind})),old.items.filter(i=>i.id!=='marketShare').map(i=>({id:i.id,auto:i.auto,kind:i.kind})), 'Existing MCP ids and every reported fact survive the additive scope disclosure.');
assert.equal(now.items.filter(i=>!old.items.some(o=>o.id===i.id)).length,2,'Only the new scope paragraph and its text are added; its parent aggregate includes the disclosure.');
const sentence=now.items.find(i=>i.auto===part.markets[0].rows.at(-1)!.now && i.id.includes('/cell.'))!;
assert.ok(sentence);
const change={[sentence.id]:{text:'We checked the searches. Too few readings yet.'}};
assert.match(draw(current,change).html,/We checked the searches\. Too few readings yet\./);
assert.equal(draw(current,{[sentence.id]:null} as never).html,now.html,'Revert keeps exact automatic words.');
for(const col of old.items.filter(i=>i.kind==='column')){
 const edited=draw(current,{[col.id]:{hidden:true}}).html;
 assert.equal((edited.match(/<th[ >]/g)??[]).length,3);
 assert.equal((edited.match(/<td[ >]/g)??[]).length,part.markets[0].rows.length*3,'Hiding any old column id still removes matching cells.');
 assert.equal(draw(current,{[col.id]:null} as never).html,now.html);
}
assert.match(current,/<td class="reading">Google showed an AI box/,'A sentence is rendered as prose rather than a single-line numeric figure.');
assert.match(current,/class="table-wrap visibility-table"/);
assert.match(BASE_CSS,/\.visibility-table>table\{table-layout:fixed\}/);
assert.doesNotMatch(BASE_CSS.match(/td\.now\{[^}]+\}/)![0],/white-space:nowrap/);
console.log('report tables: long readings retain facts and MCP ids; edit/revert and hide/revert for every existing column passed');
