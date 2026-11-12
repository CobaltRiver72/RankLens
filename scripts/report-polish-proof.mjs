// Free stored-report evidence only. Never approves, shares, sends or runs providers.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {loadSavedConnection,openNativeClient} from './reporting-native-mcp.mjs';
import {renderReportHtml} from '../src/lib/report/monthly.ts';
import {withoutAssets} from '../src/lib/report/brand/skin.ts';
const folder=new URL('../client-data/report-polish-2026-11-10/',import.meta.url);
await fs.mkdir(folder,{recursive:true});
const phase=process.argv[2]??'before';
const oldRoster=JSON.parse(await fs.readFile(new URL('../client-data/report-wording-1c/roster-before.json',import.meta.url),'utf8'));
const roster=oldRoster.reports??oldRoster;
const session=phase==='local'?null:await openNativeClient(await loadSavedConnection());
async function call(name,args){const result=await session.client.callTool({name,arguments:args},undefined,{timeout:300000});const p=JSON.parse(result.content.find(c=>c.type==='text').text);if(result.isError)throw Error(JSON.stringify(p));return p;}
try{
 if(phase==='local'){
  const changes=[];
  for(const row of roster){const id=row.client??row.project?.id,saved=JSON.parse(await fs.readFile(new URL(id+'-before.json',folder),'utf8')),html=withoutAssets(renderReportHtml(saved.report));await fs.writeFile(new URL(id+'-local.html',folder),html);if(html!==saved.html)changes.push({id,name:saved.project.name});}
  await fs.writeFile(new URL('affected.json',folder),JSON.stringify(changes,null,2));console.log(JSON.stringify({changed:changes.length,changes}));
 }else if(phase==='rebuild'){
  const affected=JSON.parse(await fs.readFile(new URL('affected.json',folder),'utf8'));
  let i=0;const results=[];
  async function worker(){while(i<affected.length){const row=affected[i++],id=row.id,before=JSON.parse(await fs.readFile(new URL(id+'-before.json',folder),'utf8'));
   if(await fs.access(new URL(id+'-rebuild-proof.json',folder)).then(()=>true,()=>false))continue;
   const preview=await call('build_client_report',{project:id,month:'2026-10',dryRun:true});assert.equal(preview.dryRun,true);
   const build=await call('build_client_report',{project:id,month:'2026-10',dryRun:false});assert.equal(build.status,'draft');
   const saved=await call('client_report',{project:id,month:'2026-10',includeHtml:true});assert.equal(saved.status,'draft');assert.equal(saved.approvedAt,before.approvedAt);assert.equal(saved.hasPrivateLink,before.hasPrivateLink);assert.equal(saved.report.builtWith.release,'report-polish-2026-11-10-r1');
   assert.deepEqual(saved.report.custom,before.report.custom);assert.deepEqual(saved.report.goals,before.report.goals);if(before.headlineEdited)assert.deepEqual(saved.report.headline,before.report.headline);
   await fs.writeFile(new URL(id+'-rebuilt.json',folder),JSON.stringify(saved,null,2));await fs.writeFile(new URL(id+'-rebuilt.html',folder),saved.html);results.push({id,name:saved.project.name,status:saved.status,builds:saved.builds,ownerCustomUnchanged:true,goalsUnchanged:true});await fs.writeFile(new URL(id+'-rebuild-proof.json',folder),JSON.stringify(results.at(-1),null,2));console.log('Rebuilt '+results.length+'/'+affected.length+' '+row.name);
  }}
  await Promise.all([worker(),worker()]);
  const completed=await Promise.all((await fs.readdir(folder)).filter(f=>f.endsWith('-rebuild-proof.json')).map(async f=>JSON.parse(await fs.readFile(new URL(f,folder),'utf8'))));
  await fs.writeFile(new URL('rebuild-results.json',folder),JSON.stringify(completed,null,2));
 }else if(phase==='tracking'){
  const project='claude-8d311e971a8b4bab855d9afb';
  const positions=await call('positions_table',{project});
  await fs.writeFile(new URL('portland-tracking.json',folder),JSON.stringify(positions,null,2));
  console.log(JSON.stringify({counts:positions.counts,dates:[...new Set(positions.rows.map(r=>r[5]).filter(Boolean))]}));
 }else{
  let i=0;const results=[];
  async function worker(){while(i<roster.length){const row=roster[i++],id=row.client??row.project?.id;const saved=await call('client_report',{project:id,month:'2026-10',includeHtml:true});await fs.writeFile(new URL(id+'-'+phase+'.json',folder),JSON.stringify(saved,null,2));await fs.writeFile(new URL(id+'-'+phase+'.html',folder),saved.html);results.push({id,name:saved.project.name,status:saved.status,builds:saved.builds});console.log(phase+' '+results.length+'/'+roster.length+' '+saved.project.name);}}
  await Promise.all([worker(),worker(),worker()]);
  await fs.writeFile(new URL('roster-'+phase+'.json',folder),JSON.stringify(results,null,2));
 }
}finally{await session?.close();}
