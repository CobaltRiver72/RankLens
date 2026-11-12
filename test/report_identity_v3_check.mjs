import assert from 'node:assert/strict';
import {openReportStore} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {createInProcessFetch} from '../server/inProcessFetch.mjs';
import {identityClassifier} from '../src/lib/identity/classifier.ts';
const tables={project:[{id:'c',name:'407 Sunset Customs',domain:'client.example',brandTerms:['407 Sunset Customs']}],workItem:[]};let mtime=1;
const vault={read:async()=>({tables,mtimeMs:mtime}),patch:async(ops,base)=>{if(base!==mtime)return{ok:false,status:412};for(const op of ops){const at=tables.project.findIndex(p=>p.id===op.row.id);tables.project[at]=op.row;}mtime++;return{ok:true,status:200};}};
const {store}=await openReportStore(':memory:');
const sendJson=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
const svc=createReportService({store,vault,sendJson});
const local=createInProcessFetch((req,res)=>svc.handle(req,res,new URL(req.url,'http://local')));
const post=async body=>{const r=await local('/api/reports/identity?client=c',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return{status:r.status,body:await r.json()};};
try{
 assert.equal((await post({query:'407',classification:'brand',dryRun:false})).status,400);
 const before=JSON.stringify(tables.project);assert.equal((await post({query:'407 Customs',classification:'brand'})).body.dryRun,true);assert.equal(JSON.stringify(tables.project),before);
 await post({query:'407 Customs',classification:'brand',dryRun:false});assert.equal(identityClassifier(tables.project[0])('407-customs prices'),'brand');assert.equal(tables.project[0].identityHistory.length,1);
 await post({query:'407 Customs',classification:'brand',dryRun:false});assert.equal(tables.project[0].identityHistory.length,1,'Repeated reviewed alias is idempotent');
 await post({query:'Tinted and More 407',classification:'excluded-competitor',dryRun:false});assert.equal(identityClassifier(tables.project[0])('tinted & more 407'),'excluded-competitor');
 assert.equal(identityClassifier(tables.project[0])('407 unrelated shop'),'unclassified');
 console.log('Identity review API: preview/apply, explicit competitor exclusions, safe normalization, ambiguous numeric terms and retry history PASS');
}finally{store.close();}
