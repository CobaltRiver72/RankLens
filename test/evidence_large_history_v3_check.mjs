// An early first result must not be displaced by the report reader's newest-history cap.
import assert from 'node:assert/strict';
import {openMarketStore} from '../server/marketStore.mjs';
import {createEvidence} from '../server/evidence.mjs';
const {store}=await openMarketStore(':memory:');
const firstAt=Date.parse('2026-10-28T18:00:00Z'),now=firstAt+20002*60000;
const t={project:[{id:'p',name:'Fixture Shop',cities:['Naples'],startedOn:'2026-10-27'}],trackedKeyword:[{id:'k',projectId:'p',query:'tint naples',status:'active',location:'Naples'}],workItem:[],linkPlanItem:[],prRelease:[],syndication:[]};let version=1;
const vault={read:async()=>({mtimeMs:version,tables:t}),patch:async(ops,base)=>{assert.equal(base,version);for(const {row}of ops){const at=t.workItem.findIndex(w=>w.id===row.id);if(at<0)t.workItem.push(row);else t.workItem[at]=row;}version++;return{ok:true,status:200};}};
try{
 const insert=store.db.prepare('INSERT INTO serp_check(id,project,keyword,location,device,depth,checked_at,source)VALUES(?,?,?,?,?,?,?,?)');
 store.db.exec('BEGIN');for(let i=0;i<20001;i++)insert.run(`r${String(i).padStart(5,'0')}`,'p','tint naples','Naples','mobile',20,firstAt+i*60000,'schedule');store.db.exec('COMMIT');
 store.db.prepare('INSERT INTO serp_item(check_id,type,pos,domain)VALUES(?,?,?,?)').run('r00000','organic',1,'other.invalid');
 const newest=store.checksBetween('p',{kind:'organic',from:0,to:now,items:0,limit:20000});
 // The store defaults these fixture rows to the organic source kind.
 assert.equal(newest.length,20000);assert.ok(newest[0].checkedAt>firstAt,'the normal reader intentionally retains the newest capped sample');
 const evidence=createEvidence({vault,store,now:()=>now});await evidence.run({clientId:'p',storedOnly:true});
 const first=t.workItem.find(w=>w.completionStage==='first-result');assert.ok(first);assert.equal(first.doneOn,'2026-10-28');assert.ok(first.proof.eventIds.includes('r00000'),'original earliest stored check id is retained');
 const count=t.workItem.length;await evidence.run({clientId:'p',storedOnly:true});assert.equal(t.workItem.length,count,'retry does not invent a second setup result');
 console.log('evidence_large_history_v3_check: first usable stored result remains October 28 after 20,001 checks; source ids and retry idempotency preserved.');
}finally{store.close();}
