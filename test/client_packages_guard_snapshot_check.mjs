import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createClientPackages} from '../server/clientPackages.mjs';
import {guardSlices,checkGuards,setPackageBudgetGuard} from '../server/vaultGuards.mjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'package-guard-snapshot-'));
let projects=[{id:'existing',name:'Existing'}];
const store=createClientPackages({dir,vault:{read:async()=>({tables:{project:projects}})},now:()=>Date.parse('2026-11-11T20:00:00Z')});
try {
 const link=(id,projectId,price)=>({id,projectId,month:'2026-11',status:'planned',price,currency:'USD'});
 const first={project:[{id:'new',name:'New'}],linkPlanItem:[link('new-link','new',null)]};
 projects=[];
 assert.deepEqual(await store.guard({project:[],linkPlanItem:[]},first),[],'A project and its first unassigned link may be written together');
 setPackageBudgetGuard((prev,next)=>store.guard(prev,next));
 assert.deepEqual(await checkGuards(null,guardSlices(Buffer.from(JSON.stringify(first)))),[],'The real snapshot guard accepts the initial project and link together');
 await assert.rejects(()=>store.get('new'),/Client not found/,'Ordinary client reads still validate the committed vault');
 projects=[{id:'existing',name:'Existing'}];
 const def={name:'Hard cap',linkHardCap:20};const preview=await store.change('catalog',def);await store.change('catalog',def,{dryRun:false,previewToken:preview.previewToken});
 const assignment={client:'existing',packageId:preview.after.id,startDate:'2026-01-01'};const ap=await store.change('assignment',assignment);await store.change('assignment',assignment,{dryRun:false,previewToken:ap.previewToken});
 projects=[];
 const before={project:[],linkPlanItem:[link('one','existing',15)]};const after={project:[],linkPlanItem:[...before.linkPlanItem,link('two','existing',8)]};
 assert.equal((await store.guard(before,after))[0]?.code,'package-hard-cap','Existing assignment cap still applies when project is absent from the old snapshot');
 const unknown={project:[],linkPlanItem:[...before.linkPlanItem,link('two','existing',null)]};
 assert.equal((await store.guard(before,unknown))[0]?.code,'package-hard-cap','Unknown prices cannot bypass a saved hard cap');
 assert.deepEqual(await store.guard(after,after),[],'An unchanged over-cap snapshot is preserved');
 console.log('Package guard snapshot checks passed');
} finally {setPackageBudgetGuard(null);await fs.rm(dir,{recursive:true,force:true});}
