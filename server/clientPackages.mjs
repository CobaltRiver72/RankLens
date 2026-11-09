import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';
import {ALLOWANCES,EMPTY_TERMS,resolvePackage,packageBudget,packagePlan} from '../src/lib/packages/model.ts';
const bad=(message,status=422)=>Object.assign(Error(message),{status,code:'client-package'});
const text=(v,max=5000)=>{if(typeof v!=='string'||v.length>max)throw bad('Use text of at most '+max+' characters.');return v.trim();};
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw bad('Use a real start date, yyyy-mm-dd.');return v;};
function terms(raw,override=false){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw bad('Terms must be an object.');const out={};
 for(const [key,value]of Object.entries(raw)){
  if(!['allowances','technicalUnit','monthlyLinkBudget','linkHardCap','reportType','reportSections'].includes(key))throw bad('Unknown package field: '+key);
  if(key==='allowances'){
   if(!value||typeof value!=='object'||Array.isArray(value))throw bad('Allowances must be an object.');out.allowances={};
   for(const [k,v]of Object.entries(value)){if(!ALLOWANCES.includes(k))throw bad('Unknown allowance: '+k);if(v!==null&&(typeof v!=='number'||!Number.isFinite(v)||v<0||v>100000||k!=='technical'&&!Number.isInteger(v)))throw bad('Allowances must be nonnegative quantities or null.');out.allowances[k]=v;}
  }else if(['monthlyLinkBudget','linkHardCap'].includes(key)){if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1000000||Math.abs(Math.round(value*100)-value*100)>0.000001))throw bad('Use nonnegative dollar amounts, to cents.');out[key]=value;}
  else if(key==='technicalUnit'){if(!['hours','tasks',null].includes(value))throw bad('Technical unit is hours or tasks.');out[key]=value;}
  else if(key==='reportType'){if(!['full','short','none',null].includes(value))throw bad('Choose full, short or none.');out[key]=value;}
  else {if(value!==null&&(!Array.isArray(value)||value.some(v=>typeof v!=='string'||v.length>80)||value.length>40))throw bad('Report sections are a list.');out[key]=value;}
 }
 if(!override&&out.monthlyLinkBudget!=null&&out.linkHardCap!=null&&out.monthlyLinkBudget>out.linkHardCap)throw bad('Monthly budget cannot be above its hard cap.');return out;
}
export function createClientPackages({dir,vault,now=Date.now}){
 const file=path.join(dir,'client-packages.json');let cache=null,queue=Promise.resolve();
 async function load(){if(cache)return cache;try{cache=JSON.parse(await fs.readFile(file,'utf8'));if(cache.version!==1||!Array.isArray(cache.packages)||!cache.assignments)throw Error('invalid package data');}catch(e){if(e.code!=='ENOENT')throw e;cache={version:1,revision:0,packages:[],assignments:{},history:[]};}return cache;}
 async function projects(){return (await vault.read(['project']))?.tables.project??[];}
 async function get(client,month){const p=(await projects()).find(p=>p.id===client&&!p.trashedAt&&!p.deletedAt);if(!p)throw bad('Client not found.',404);return resolvePackage(await load(),client,p.name,month);}
 async function list(){return structuredClone((await load()).packages);}
 async function summary(month){const s=await load();return (await projects()).filter(p=>!p.trashedAt&&!p.deletedAt&&!p.isSample).map(p=>{const {history,...r}=resolvePackage(s,p.id,p.name,month);return r;});}
 const token=(kind,body,revision)=>crypto.createHash('sha256').update(JSON.stringify({kind,body,revision})).digest('hex');
 async function change(kind,body,{dryRun=true,previewToken,by='owner'}={}){
  const action=async()=>{
   const state=await load(),next=structuredClone(state);let before,after;
   if(kind==='catalog'){
    const allowed=['id','name','notes','archived','allowances','technicalUnit','monthlyLinkBudget','linkHardCap','reportType','reportSections'];if(Object.keys(body).some(k=>!allowed.includes(k)))throw bad('Unknown catalog field.');
    const id=body.id??'pkg-'+crypto.createHash('sha256').update(String(body.name)).digest('hex').slice(0,16);before=next.packages.find(p=>p.id===id)??null;if(body.id&&!before)throw bad('Package not found.',404);
    const {id:_id,name,notes,archived,...rest}=body;after={...(before??{...EMPTY_TERMS,id,notes:'',archived:false,revision:0}),...terms(rest),...(name!==undefined?{name:text(name,100)}:{}),...(notes!==undefined?{notes:text(notes)}:{}),...(archived!==undefined?{archived}:{}),revision:(before?.revision??0)+1};
    if(!after.name||typeof after.archived!=='boolean')throw bad('Give a package name and a valid archive flag.');if(next.packages.some(p=>p.id!==id&&p.name.toLowerCase()===after.name.toLowerCase()))throw bad('Package name is already used.');
    if(after.monthlyLinkBudget!==null&&after.linkHardCap!==null&&after.monthlyLinkBudget>after.linkHardCap)throw bad('Monthly budget exceeds the hard cap.');
    if(after.allowances.technical>0&&!after.technicalUnit)throw bad('Choose hours or tasks for technical work.');
    if(after.technicalUnit==='tasks'&&after.allowances.technical!=null&&!Number.isInteger(after.allowances.technical))throw bad('Technical tasks must be whole numbers.');next.packages=next.packages.filter(p=>p.id!==id).concat(after);
   }else{
    if(Object.keys(body).some(k=>!['client','packageId','startDate','overrides','notes'].includes(k)))throw bad('Unknown assignment field.');await get(body.client);
    const history=next.assignments[body.client]??[];before=history.at(-1)?.after??{packageId:null,startDate:null,overrides:{},notes:''};after=structuredClone(before);
    if(body.packageId!==undefined){if(body.packageId!==null&&!next.packages.some(p=>p.id===body.packageId&&!p.archived))throw bad('Choose an active saved package.');if(body.packageId!==before.packageId&&body.startDate===undefined)throw bad('A package change needs its start date.');after.packageId=body.packageId;}
    if(body.startDate!==undefined)after.startDate=date(body.startDate);
    if(body.notes!==undefined)after.notes=text(body.notes);
    if(body.overrides!==undefined){if(body.overrides===null)after.overrides={};else{const patch=terms(body.overrides,true);after.overrides={...after.overrides,...patch,allowances:{...after.overrides.allowances,...patch.allowances}};for(const [k,v]of Object.entries(after.overrides))if(v===null)delete after.overrides[k];for(const [k,v]of Object.entries(after.overrides.allowances))if(v===null)delete after.overrides.allowances[k];}}
    if(after.packageId&&!after.startDate)throw bad('Set a package start date.');
    next.assignments[body.client]=[...history,{at:now(),by,before,after}];
    const effective=resolvePackage(next,body.client,'Client').effective;if(effective?.monthlyLinkBudget!=null&&effective?.linkHardCap!=null&&effective.monthlyLinkBudget>effective.linkHardCap)throw bad('The effective monthly budget exceeds the effective hard cap.');
   }
   const preview={dryRun,before,after,previewToken:token(kind,body,state.revision),revision:state.revision};
   if(dryRun)return preview;if(previewToken!==preview.previewToken)throw bad('Preview this exact change again before saving; the package data may have changed.',409);
   next.revision++;next.history.push({kind,at:now(),by,client:body.client??null,before,after});await fs.mkdir(dir,{recursive:true});const tmp=file+'.'+process.pid+'.tmp';await fs.writeFile(tmp,JSON.stringify(next),'utf8');await fs.rename(tmp,file);cache=next;return {...preview,dryRun:false,revision:next.revision};
  };const run=queue.then(action);queue=run.catch(()=>{});return run;
 }
 async function budget(client,month,candidate){const p=await get(client,month);const items=(await vault.read(['linkPlanItem']))?.tables.linkPlanItem??[];return packageBudget(p,items.filter(i=>i.projectId===client&&i.month===month),candidate);}
 async function guard(prev,next){const p=prev.linkPlanItem??[],n=next.linkPlanItem??[];const groups=new Set(n.filter(i=>!p.some(old=>old.id===i.id&&JSON.stringify(old)===JSON.stringify(i))).map(i=>`${i.projectId}|${i.month}`));const out=[];for(const group of groups){const [client,month]=group.split('|');const pkg=await get(client,month);if(pkg.state!=='set')continue;const old=packageBudget(pkg,p.filter(i=>i.projectId===client&&i.month===month)),after=packageBudget(pkg,n.filter(i=>i.projectId===client&&i.month===month));if(after.hardBlocked&&(after.total>old.total||after.unknownPrices>old.unknownPrices))out.push({table:'linkPlanItem',id:group,code:'package-hard-cap',message:after.warnings.at(-1)});}return out;}
 async function plan(client,month){const work=(await vault.read(['workItem']))?.tables.workItem??[];return packagePlan(await get(client,month),month,work);}
 return {file,load,list,get,summary,change,budget,guard,plan,peek:(client,name,month)=>resolvePackage(cache??{packages:[],assignments:{}},client,name,month)};
}
export function createClientPackagesApi({packages,sendJson,readBody}){return async(req,res,url)=>{
 if(!url.pathname.startsWith('/api/packages')&&!url.pathname.startsWith('/api/client-package'))return false;
 try{
  if(req.method==='GET'){const month=url.searchParams.get('month')??undefined,client=url.searchParams.get('client');if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw bad('Use a real month.');
   const result=url.pathname==='/api/packages'?{packages:await packages.list()}:url.pathname==='/api/client-package/budget'?await packages.budget(client,month):url.pathname==='/api/client-package/plan'?await packages.plan(client,month):client?await packages.get(client,month):{clients:await packages.summary(month)};
   sendJson(res,200,{ok:true,...result});return true;
  }
  if(req.method!=='POST')throw bad('Use GET or POST.',405);const b=await readBody(req,40000);
  if(url.pathname==='/api/client-package/budget'){sendJson(res,200,{ok:true,...await packages.budget(b.client,b.month,b.candidate)});return true;}
  if(!['/api/packages','/api/client-package'].includes(url.pathname))throw bad('Unknown package route.',404);
  const {dryRun=true,previewToken,by,...body}=b;const result=await packages.change(url.pathname==='/api/packages'?'catalog':'assignment',body,{dryRun,previewToken,by:by==='claude'?'claude':'owner'});sendJson(res,200,{ok:true,...result});return true;
 }catch(e){sendJson(res,e.status??500,{ok:false,code:e.code??'client-package',message:e.message});return true;}
};}
