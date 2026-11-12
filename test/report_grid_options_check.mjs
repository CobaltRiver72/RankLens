import assert from 'node:assert/strict';
import {openMarketStore} from '../server/marketStore.mjs';
import {reportGridOptions} from '../server/reportData.mjs';
import {createMarketApi} from '../server/marketApi.mjs';
import {clientMetrics} from '../src/lib/grid/metrics.ts';
import {selectionProblems} from '../src/lib/report/selection.ts';
import {availableFor} from '../mcp/tools/reportOptions.mjs';
import {setTransport} from '../mcp/vaultSource.mjs';
const store=(await openMarketStore(':memory:')).store;
const date=Date.parse('2026-10-04T12:00:00Z');
function scan(id,{client='p',status='done',source='manual',at=date,points=[]}={}) {
 store.createScan({id,client,keyword:'tint',center:{lat:1,lng:1},size:3,spacing:1,zoom:14,startedAt:at,source});
 store.addGridPoints(id,points.map((p,i)=>({row:0,col:i,lat:1,lng:1,...p})));
 if(status!=='running')store.finishScan(id,{status,finishedAt:at+1000});
}
const valid=['a','b','c','d','e'];
scan('normal',{points:[{rank:1,top:valid},{rank:5,top:valid},{rank:null,top:[]},{rank:2,top:['a','b']},{rank:1,top:valid,suspect:'bad'}]});
scan('partial',{status:'partial',source:'brightlocal',at:date-10000,points:[{rank:3,top:[]},{rank:4,top:[]}]});
scan('thin',{at:date-20000,points:[{rank:1,top:['a']}]});
scan('running',{status:'running',at:date-30000,points:[{rank:1,top:valid}]});
scan('failed',{status:'failed',at:date-40000,points:[]});
scan('aside',{at:date-50000,points:[{rank:1,top:valid}]});store.setScanAside('p','aside',true);
scan('foreign',{client:'other',points:[{rank:1,top:valid}]});
const baseline=store.scansOf('p',{limit:1000}).map(s=>{const m=s.status==='running'?null:clientMetrics(store.scanPoints(s.id).points);return {id:s.id,keyword:s.keyword,day:new Date(s.finishedAt??s.startedAt).toISOString().slice(0,10),size:s.size,spacingMiles:s.spacingMiles,source:s.source??'manual',status:s.status,points:m?.points??0,shareTop3:m?.shareTop3??null};});
const actual=reportGridOptions(store,'p');assert.deepEqual(actual,baseline,'same report choices and metrics as existing grid scans');
assert.deepEqual(actual.find(x=>x.id==='normal'),{id:'normal',keyword:'tint',day:'2026-10-04',size:3,spacingMiles:1,source:'manual',status:'done',points:3,shareTop3:33});
const choices={mapGrid:{items:{tint:{before:'partial',after:'normal'}}}};assert.equal(selectionProblems(choices,{rankings:[],grid:actual}),selectionProblems(choices,{rankings:[],grid:baseline}));
assert.ok(selectionProblems({mapGrid:{items:{tint:{before:'thin',after:'normal'}}}},{rankings:[],grid:actual}));
store.db.prepare("UPDATE grid_point SET top='[broken' WHERE scan_id='normal' AND col=0").run();
const damaged=reportGridOptions(store,'p');assert.equal(damaged.length,actual.length);assert.deepEqual(damaged.find(x=>x.id==='partial'),actual.find(x=>x.id==='partial'),'unrelated valid scans survive malformed data');assert.equal(damaged.find(x=>x.id==='normal').points,2);assert.equal(damaged.find(x=>x.id==='normal').shareTop3,0);
store.db.prepare("UPDATE grid_point SET top=? WHERE scan_id='normal' AND col=0").run(JSON.stringify(valid));
let result;const project={id:'p',name:'Client',domain:'client.example'};
const api=createMarketApi({store,readProject:async()=>project,readTables:async()=>({trackedKeyword:[]}),sendJson:(_res,status,body)=>{assert.equal(status,200);result=body;}});
await api({method:'GET'},{},new URL('http://localhost/api/market/report-grid-options?client=p'));assert.deepEqual(result.grid,actual);
await api({method:'GET'},{},new URL('http://localhost/api/market/report-options?client=p&month=2026-10'));assert.equal('grid' in result,false,'existing endpoint response unchanged by default');
let calls=[];setTransport(async path=>{calls.push(path);return Response.json({ok:true,rankings:[],grid:actual});});
try{assert.deepEqual(await availableFor(project,'2026-10'),{rankings:[],grid:actual});assert.equal(calls.length,2);assert.ok(calls.some(c=>c.includes('report-grid-options?')));setTransport(async path=>path.includes('report-grid-options?')?Response.json({ok:false},{status:500}):Response.json({ok:true,rankings:[{keyword:'kept',days:[]}]}));assert.deepEqual(await availableFor(project,'2026-10'),{rankings:[{keyword:'kept',days:[]}],grid:[]});}finally{setTransport(null);store.close();}
console.log('Report grid options: exact original metrics and eligibility, isolated clients/aside, lightweight independent endpoint passed');
