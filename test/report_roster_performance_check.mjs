import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createClientPackages} from '../server/clientPackages.mjs';
import {createReportService} from '../server/reportService.mjs';
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'report-roster-'));
const projects=['a','b','c'].map(id=>({id,name:id,createdAt:1,reportingClassification:{status:'seo'}}));
let projectReads=0;
const vault={read:async names=>{if(names.includes('project'))projectReads++;return {tables:{project:projects}};}};
const terms={allowances:{},technicalUnit:null,monthlyLinkBudget:null,linkHardCap:null,reportSections:null,scope:null,serviceCap:null,archived:false,notes:'',revision:1};
const state={version:1,revision:1,packages:[{...terms,id:'none',name:'No report',reportType:'none'},{...terms,id:'full',name:'Full',reportType:'full'}],assignments:{a:[{at:1,after:{packageId:'none',startDate:'2026-11-11',overrides:{},notes:''}}],b:[{at:1,after:{packageId:'full',startDate:'2026-01-01',overrides:{},notes:''}}]},history:[]};
try {
 await fs.writeFile(path.join(dir,'client-packages.json'),JSON.stringify(state));
 const packages=createClientPackages({dir,vault,now:()=>Date.parse('2026-11-15T12:00:00Z')});
 const store={list:()=>[],months:()=>[],get:()=>null};
 const service=createReportService({store,vault,packages,now:()=>Date.parse('2026-11-15T12:00:00Z'),sendJson(res,status,body){res.status=status;res.body=body;}});
 const route=async(method,url,body)=>{const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);req.method=method;const res={};await service.handle(req,res,new URL(url,'http://fixture'));return res;};
 let rows=await service.list('2026-11');assert.equal(projectReads,1,'one project snapshot on cold package load');assert.equal(rows.find(r=>r.client==='a').eligibility.reason,'Package has no monthly report');assert.equal(rows.find(r=>r.client==='b').eligibility.included,true);assert.equal(rows.find(r=>r.client==='c').eligibility.included,true);
 projectReads=0;rows=await service.list('2026-10');assert.equal(projectReads,1);assert.equal(rows.find(r=>r.client==='a').eligibility.included,true,'assignment does not start in October');
 // Catalog edits replace the real package cache; the next request sees the new revision.
 const change={id:'none',reportType:'full'};const preview=await packages.change('catalog',change);await packages.change('catalog',change,{dryRun:false,previewToken:preview.previewToken});projectReads=0;
 const response=await route('GET','/api/reports?month=2026-11');assert.equal(projectReads,1);assert.equal(response.body.featureVersion,'2026-11-11-roster-r2');assert.equal(response.body.reports.length,3);assert.equal(response.body.excluded.length,0);
 const back={id:'none',reportType:'none'};const revert=await packages.change('catalog',back);await packages.change('catalog',back,{dryRun:false,previewToken:revert.previewToken});projectReads=0;
 const denied=await route('POST','/api/reports/build?client=a&month=2026-11',{dryRun:true});assert.equal(projectReads,1,'single-build preview reuses its validated project');assert.equal(denied.status,409);assert.equal(denied.body.code,'package-no-report');
 let fallbackCalls=0;const fallback=createReportService({store,vault,packages:{get:async id=>{fallbackCalls++;return id==='b'?{effective:{reportType:'none'}}:{};}},sendJson(){}});const fallbackRows=await fallback.list('2026-11');assert.equal(fallbackCalls,3);assert.equal(fallbackRows.find(r=>r.client==='b').eligibility.included,false,'get-only adapters still enforce package rules');
 console.log('report_roster_performance_check: cold and updated real package cache, one project read, effective dates, no-report, preview and get-only adapter passed');
} finally {await fs.rm(dir,{recursive:true,force:true});}
