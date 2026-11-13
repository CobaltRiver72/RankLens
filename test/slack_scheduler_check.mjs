import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openSlackStore} from '../server/slackStore.mjs';
import {createSlackScheduler, localClock, alertsFrom, settingsFor} from '../server/slackScheduler.mjs';
let time=Date.parse('2026-11-16T04:00:00Z'); // Monday 9 AM Karachi; Sunday Pacific
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'slack-schedule-')),file=path.join(dir,'slack.sqlite');
let {store}=await openSlackStore(file,{now:()=>time});
for(const m of [{slackId:'UKALRAJ01',name:'Kalraj',role:'owner'},{slackId:'UCARLOS01',name:'Carlos',role:'owner'},{slackId:'UALI00001',name:'Ali Asghar',role:'team',does:'clients'},{slackId:'UNAVEED01',name:'Naveed Ahmad',role:'team',does:'website',timeZone:'Asia/Karachi'}])store.setTeamMember(m);
assert.throws(()=>store.setTeamMember({slackId:'UALI00001',name:'Ali',role:'team',timeZone:'not-a-zone'}),/time zone/i);
store.setTeamMember({slackId:'UNAVEED01',name:'Naveed Ahmad',role:'team'});assert.equal(store.teamMember('UNAVEED01').timeZone,'Asia/Karachi');
const client={id:'c1',name:'SoFlo'};
let data={moneyKeywords:['tint'],rankings:{columns:['keyword','device','position','mapPack','checked'],rows:[['tint','phone',7,'not in pack','2026-11-15']]},grids:{scans:[]},tasks:[{id:'w',kind:'title-meta',title:'Fix title',status:'planned',dueOn:'2026-11-10'}],report:{status:'draft',month:'2026-10'}};
const posts=[],dms=[];let reads=0;
const spend={status:async()=>({limits:[{key:'openaiUsd',used:2.5,max:3}]})};
const options=()=>({store,listClients:async()=>[client],workflow:{snapshot:async()=>{reads++;return structuredClone(data);}},spend,now:()=>time});
const transport={post:async(...x)=>posts.push(x),dm:async(...x)=>dms.push(x)};
let scheduler=createSlackScheduler(options());
await scheduler.tick(transport);assert.deepEqual(dms.map(x=>x[0]).sort(),['UALI00001','UNAVEED01']);
assert.ok(dms.find(x=>x[0]==='UNAVEED01')[1].includes('Fix title'));
await scheduler.tick(transport);assert.equal(dms.length,2);assert.equal(reads,1);
store.close();({store}=await openSlackStore(file,{now:()=>time}));scheduler=createSlackScheduler(options());await scheduler.tick(transport);assert.equal(dms.length,2);
time=Date.parse('2026-11-16T17:00:00Z'); // Monday 9 AM Pacific
data.rankings.rows=[['tint','phone',3,'#2','2026-11-16']];
await scheduler.tick(transport);assert.equal(dms.length,4);assert.match(dms.find(x=>x[0]==='UCARLOS01')[1],/at risk/);assert.match(dms.find(x=>x[0]==='UKALRAJ01')[1],/Reports ready to review: 1/);
assert.ok(posts.some(x=>x[2].includes('Ali can tell the client')));const count=posts.length;
store.close();({store}=await openSlackStore(file,{now:()=>time}));scheduler=createSlackScheduler(options());time+=16*60_000;await scheduler.tick(transport);assert.equal(posts.length,count);assert.equal(dms.length,4);
time=Date.parse('2026-11-17T17:00:00Z');data.rankings.rows=[['tint','phone','not in top 20','not in pack','2026-11-17']];await scheduler.tick(transport);assert.equal(dms.filter(x=>x[0]==='UCARLOS01').length,1);assert.ok(posts.some(x=>x[2].includes('fell off page 1')));
assert.equal(localClock(Date.parse('2026-07-01T16:00:00Z'),'America/Los_Angeles').hour,9);assert.equal(localClock(Date.parse('2026-11-16T17:00:00Z'),'America/Los_Angeles').hour,9);
store.setSetting('alertDrops','0');store.setSetting('teamDigest','0');assert.equal(settingsFor(store).alertDrops,false);
const scans=(source,size,share,id)=>({grids:{scans:[{keyword:'tint',source,size,spacingMiles:1,status:'done',id,startedAt:id,metrics:{shareTop3:share}}]}});
assert.equal(alertsFrom(scans('ranklens',7,90,1),scans('brightlocal',7,20,2),client).length,0,'different sources are not compared');
assert.equal(alertsFrom(scans('ranklens',7,90,1),scans('ranklens',9,20,2),client).length,0,'different grids are not compared');
assert.equal(alertsFrom(scans('ranklens',7,90,1),scans('ranklens',7,20,2),client)[0].kind,'alertDrops');
const other=alertsFrom(null,{changes:{days:[{events:[{id:'g1',kind:'gbp_name',at:5000,summary:'GBP name changed.',detail:{you:true}}]}]},health:{ok:false,headline:'Checks failed',items:[{id:'bad'}]}},client);
assert.deepEqual(other.map(x=>x.kind),['alertGbp','alertTracking']);
assert.ok(!/\.\./.test(other[0].text),'no doubled period');
// 2026-11-13 flood: competitors' photos / reviews / posts and changes from before alerts started are never alerts.
const ev=(o)=>({changes:{days:[{events:[{id:'x'+Math.random(),at:5000,summary:'s',...o}]}]}});
assert.equal(alertsFrom(null,ev({kind:'gbp_photos',detail:{you:false},who:'Excel Window Tinting'}),client).length,0,'a competitor adding photos');
assert.equal(alertsFrom(null,ev({kind:'gbp_reviews',detail:{you:false},who:'Bliss Auto'}),client).length,0,'a competitor getting reviews');
assert.equal(alertsFrom(null,ev({kind:'gbp_category',detail:{you:false},who:'VS Detailing'}),client).length,0,'a competitor changing categories');
assert.equal(alertsFrom(null,ev({kind:'gbp_photos',detail:{you:true}}),client).length,0,'our own new photos are not an alert');
assert.equal(alertsFrom(null,ev({kind:'gbp_category',detail:{you:true}}),client).length,1,'our own category change is');
assert.equal(alertsFrom(null,ev({kind:'gbp_hours',detail:{you:true},at:1000}),client,{gbpSince:2000}).length,0,'a change from before alerts started is not posted');
assert.equal(alertsFrom({rankings:{rows:[{keyword:'other',position:9}]}},{rankings:{rows:[{keyword:'other',position:1}]},moneyKeywords:['tint']},client).length,0,'non-money terms do not alert');
store.close();fs.rmSync(dir,{recursive:true,force:true});
// 2026-11-13 calm-down: computer checks never alert; 'not in the top 20' instead of '21'; no device words.
{
  const cols=['keyword','device','position','mapPack','checked'];
  const snap=rows=>({moneyKeywords:['tint'],rankings:{columns:cols,rows},grids:{scans:[]}});
  const comp=alertsFrom(snap([['tint','computer',2,'not in pack','x']]),snap([['tint','computer','not in top 20','not in pack','y']]),client);
  assert.equal(comp.length,0,'a computer check never alerts');
  const drop=alertsFrom(snap([['tint','phone',2,'not in pack','x']]),snap([['tint','phone','not in top 20','not in pack','y']]),client);
  assert.equal(drop.length,1);assert.match(drop[0].text,/fell off page 1 on Google \(#2 → not in the top 20\)/);
  assert.ok(!/\b(phone|computer|21)\b/.test(drop[0].text),'no device words, no 21');
}
console.log('slack_scheduler_check: all passed (Karachi, Pacific, DST, Monday, restart, alert sources, spend and switches)');
