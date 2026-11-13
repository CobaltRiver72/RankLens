import assert from 'node:assert/strict';
import {openReportStore,Locked} from '../server/reportStore.mjs';
import {createReportService} from '../server/reportService.mjs';
import {buildReport} from '../src/lib/report/monthly.ts';
const {store}=await openReportStore(':memory:');
const now=Date.parse('2026-12-01T18:00:00Z'),month='2026-11';
const project={id:'slack-approve',name:'Slack Approval Shop',reportingClassification:{status:'seo'},createdAt:1,updatedAt:1};
const service=createReportService({store,now:()=>now,vault:{read:async names=>({tables:Object.fromEntries(names.map(n=>[n,n==='project'?[project]:[]]))})},sendJson(){},buildFor:async(p,m)=>buildReport({client:p,month:m,today:'2026-12-01',gsc:null,work:[],links:[],prReleases:[],syndication:[],issues:[]})});
try {
 const draft=await service.build({clientId:project.id,month});
 assert.equal(draft.status,'draft');
 await assert.rejects(()=>service.approveMonthly({client:project.id,month,expectedBuiltAt:draft.builtAt+1}),/draft changed/i);
 assert.equal(store.get(project.id,month).status,'draft');
 const approved=await service.approveMonthly({client:project.id,month,expectedBuiltAt:draft.builtAt});
 assert.equal(approved.status,'approved');
 await assert.rejects(()=>service.build({clientId:project.id,month}),Locked);
 assert.equal(store.get(project.id,month,{body:true}).html,approved.html);
 console.log('slack_approval_service_check: all passed (real shared approval path, version refusal, approved freeze)');
} finally {store.close();}
