import type { WorkItem } from '../work/types.ts';
export const ALLOWANCES = ['cloudLinks','citations','pressReleases','gbpPostsPerWeek','technical','contentPieces'] as const;
export type AllowanceKey=typeof ALLOWANCES[number];
export const ALLOWANCE_LABELS:Record<AllowanceKey,string>={cloudLinks:'Cloud links / month',citations:'Business listings / month',pressReleases:'Press releases / month',gbpPostsPerWeek:'Google posts / week',technical:'Schema / technical work / month',contentPieces:'Content pieces / month'};
export type ReportType='full'|'short'|'none';
export interface PackageTerms {allowances:Partial<Record<AllowanceKey,number|null>>;technicalUnit:'hours'|'tasks'|null;monthlyLinkBudget:number|null;linkHardCap:number|null;reportType:ReportType|null;reportSections:string[]|null}
export interface ClientPackage {client:string;name:string;state:'set'|'not-set'|'not-started';packageId:string|null;packageName:string;startDate:string|null;notes:string;overrides:Partial<PackageTerms>;effective:PackageTerms|null;warnings:string[];history?:unknown[]}
export interface PackageDefinition extends PackageTerms {id:string;name:string;notes:string;archived:boolean;revision:number}
export const EMPTY_TERMS:PackageTerms={allowances:{},technicalUnit:null,monthlyLinkBudget:null,linkHardCap:null,reportType:null,reportSections:null};
const monthEnd=(m:string)=>new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),0)).toISOString().slice(0,10);
export function resolvePackage(state:any,client:string,name:string,month?:string):ClientPackage {
 const history=(state.assignments?.[client]??[]) as any[];
 const candidates=history.filter(h=>!month||!h.after.startDate||h.after.startDate<=monthEnd(month));
 const assignment=candidates.at(-1)?.after;
 const future=!assignment&&history.length>0;
 const definition=state.packages?.find((p:any)=>p.id===assignment?.packageId);
 if(!assignment?.packageId||!definition)return {client,name,state:future?'not-started':'not-set',packageId:null,packageName:'Package not set',startDate:assignment?.startDate??null,notes:assignment?.notes??'',overrides:assignment?.overrides??{},effective:null,warnings:[future?'Package has not started for this month.':'Package not set. Confirm the client’s scope before adding work.'],history};
 const o=assignment.overrides??{};
 const effective={...EMPTY_TERMS,...definition,...o,allowances:{...definition.allowances,...o.allowances}};
 const warnings=[];if(definition.archived)warnings.push('This client uses an archived package.');
 for(const key of ALLOWANCES)if(effective.allowances[key]==null)warnings.push(`${ALLOWANCE_LABELS[key]} is not set.`);
 if(effective.reportType===null)warnings.push('Report type is not set.');
 if(effective.monthlyLinkBudget===null||effective.linkHardCap===null)warnings.push('Monthly link budget or hard cap is not set.');
 return {client,name,state:'set',packageId:definition.id,packageName:definition.name,startDate:assignment.startDate,notes:assignment.notes??'',overrides:o,effective,warnings,history};
}
const kindKey:Record<string,AllowanceKey>={'cloud-links':'cloudLinks',citation:'citations',citations:'citations','citations-campaign':'citations','press-release':'pressReleases',pr:'pressReleases','gmb-post':'gbpPostsPerWeek',schema:'technical','schema-sameas':'technical',technical:'technical','technical-seo':'technical',blog:'contentPieces',content:'contentPieces'};
export function packageAllows(kind:string,p:ClientPackage):boolean {const key=kindKey[kind];return p.state!=='set'||!key||(p.effective?.allowances[key]??0)>0;}
/** Proposals only; no targets, dates, allowances, completions or publishing are inferred. */
export function packagePlan(p:ClientPackage,month:string,work:readonly WorkItem[]=[]){
 if(p.state!=='set'||!p.effective)return {drafts:[],warnings:p.warnings};
 const defs=[['cloudLinks','cloud-links','Prepare cloud links'],['citations','citations-campaign','Prepare business listings'],['pressReleases','press-release','Prepare press releases'],['gbpPostsPerWeek','gmb-post','Prepare Google listing posts'],['technical','technical','Plan schema and technical work'],['contentPieces','blog','Prepare content']] as const;
 const drafts=defs.flatMap(([key,kind,title])=>{
  const quantity=p.effective!.allowances[key];if(quantity==null||quantity<=0)return [];
  const duplicate=work.find(w=>w.projectId===p.client&&w.plannedFor===month&&w.kind===kind&&w.status!=='dropped');
  return [{key,kind,title,quantity,unit:key==='gbpPostsPerWeek'?'per week':key==='technical'?p.effective!.technicalUnit??'unset':'per month',...(duplicate?{existingId:duplicate.id}:{}),dedupeKey:`package:${p.packageId}:${month}:${key}`}];
 });
 return {drafts,warnings:p.warnings};
}
export function packageBudget(p:ClientPackage,items:readonly any[],candidate?:any){
 const all=candidate?[...items.filter(i=>i.id!==candidate.id),candidate]:[...items];
 const active=all.filter(i=>i.projectId===p.client&&i.status!=='cancelled');
 const usd=active.filter(i=>(i.currency??'USD')==='USD');
 const total=usd.reduce((n,i)=>n+(Number.isFinite(i.price)?i.price:0)+(Number.isFinite(i.fees)?i.fees:0),0);
 const unknown=active.filter(i=>i.price==null||(i.currency??'USD')!=='USD').length;
 const budget=p.effective?.monthlyLinkBudget??null,cap=p.effective?.linkHardCap??null;
 const warnings=[...(p.state!=='set'?p.warnings:[]),...(budget===null?['Package link budget is not set.']:total>budget?[`Planned links exceed the monthly package budget by $${(total-budget).toFixed(2)}.`]:[]),...(unknown?['Some prices are missing or are not in USD; they cannot be counted against a dollar cap.']:[])];
 const hardBlocked=cap!==null&&(total>cap||unknown>0);
 if(hardBlocked)warnings.push(total>cap!?`The $${cap!.toFixed(2)} package hard cap would be exceeded.`:'Set USD prices before adding or ordering links under a package hard cap.');
 return {client:p.client,packageName:p.packageName,currency:'USD',total,monthlyBudget:budget,hardCap:cap,unknownPrices:unknown,overBudget:budget!==null&&total>budget,hardBlocked,warnings};
}
