import assert from 'node:assert/strict';
import {keywordBoard} from '../src/lib/ai/keywords.ts';
import {clientIdentity} from '../src/lib/ai/identity.ts';
import {buildAiKeywordsPart,renderAiKeywordsHtml} from '../src/lib/report/aiSearch.ts';
const october=Date.parse('2026-10-20T12:00:00Z'),september=Date.parse('2026-09-20T12:00:00Z'),query='window tint near me';
const row=(id:string,status:string,at:number,mentioned=false):any=>({id,keyword:query,promptId:'kw:'+query,platform:'chatgpt',kind:'cycle',sample:1,cycleAt:at,at,status,mentioned,rank:mentioned?1:null,cited:false,citedUrls:[],competitors:[],sources:[],named:[]});
// A stored history has 168 readable answers in all; only 54 belong to October. Non-readable attempts stay separate.
const done=[...Array.from({length:54},(_,i)=>row('oct'+i,'done',october,i<12)),...Array.from({length:114},(_,i)=>row('sep'+i,'done',september,true))];
const missing=[...Array.from({length:56},(_,i)=>row('no'+i,'no-answer',october)),row('error','error',october),row('unread1','unread',october),row('unread2','unread',october),...Array.from({length:3},(_,i)=>row('queue'+i,'queued',october)),row('posted','posted',october)];
const board=keywordBoard({keywords:[{query},{query:'ppf near me'}],runs:[...done,...missing,missing[0]],overviews:[],since:Date.parse('2026-10-01T00:00:00Z'),client:clientIdentity({name:'Fixture shop',domain:'fixture.example'})});
assert.deepEqual(board.rows[0].samples?.named,{hits:12,of:54});assert.deepEqual(board.rows[0].samples?.unavailableByState,{failed:1,unread:2,noAnswer:56,queued:3,posted:1});
const part=buildAiKeywordsPart(board,null,{month:'2026-10'})!;assert.deepEqual(part.named,{hits:12,of:54});assert.equal(part.unavailable?.length,1,'Mixed readable/non-readable searches remain in their readable rows');assert.deepEqual(part.unavailableCounts,{failed:1,unread:2,noAnswer:56,queued:3,posted:1});
const html=renderAiKeywordsHtml(part);assert.match(html,/12 of 54/);assert.match(html,/56 with no readable reply/);assert.match(html,/1 failed/);assert.match(html,/2 unread/);assert.match(html,/3 queued/);assert.match(html,/1 awaiting a result/);assert.match(html,/outside the readable-answer mention and citation counts/);
const failed=keywordBoard({keywords:[{query}],runs:[row('onlyerror','error',october)],overviews:[],client:clientIdentity({name:'Fixture shop'})});const failedPart=buildAiKeywordsPart(failed,null,{month:'2026-10'})!;assert.equal(failedPart.unavailable?.[0].state,'failed');assert.equal(failedPart.named.of,0);assert.ok(!renderAiKeywordsHtml(failedPart).includes('0 of 0'));
console.log('AI unread states:168 stored done/54 October =>12 of54;56 no-answer plus failed/unread/queued/posted visible outside denominators;duplicate attempts deduped PASS');
