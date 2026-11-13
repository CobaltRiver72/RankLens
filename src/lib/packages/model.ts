import type {WorkItem} from '../work/types.ts';
export const ALLOWANCES=['cloudLinks','citations','pressReleases','gbpPostsPerWeek','technical','contentPieces','blogs','locationPages'] as const;
export type AllowanceKey=typeof ALLOWANCES[number];
export const ALLOWANCE_LABELS:Record<AllowanceKey,string>={cloudLinks:'Cloud links / month',citations:'Business listings / month',pressReleases:'Press releases / month',gbpPostsPerWeek:'Google posts / week',technical:'Schema / technical work / month',contentPieces:'Content pieces / month',blogs:'SEO blogs / month',locationPages:'Location pages / month'};
export const REPORT_SECTIONS:Record<string,string>={overview:'At a glance',onpageWork:'Work completed',baselineSetup:'Core services',wins:'Wins',honest:'The honest part',next:'Next priorities',marketShare:'Service and city results',rankings:'Google positions',mapGrid:'Map results',analytics:'Visits and leads',search:'Google search',pr:'Press release and links',gbp:'Google listing',ai:'AI tools',aiKeywords:'AI searches'};
export type ReportType='full'|'short'|'none';
export interface PackageTerms {allowances:Partial<Record<AllowanceKey,number|null>>;technicalUnit:'hours'|'tasks'|null;monthlyLinkBudget:number|null;linkHardCap:number|null;reportType:ReportType|null;reportSections:string[]|null;scope?:'maps-only'|'maps-website'|'full'|null;serviceCap?:number|null;monthlyGbpOptimization?:boolean|null;aiInReport?:boolean|null}
/** `aiInReport` is the answer for the client's report: true only for a package that shows AI data (Foundation, Clarity, Growth). `aiInReportBasis` says where it came from. It holds even before the package's start date; no other package rule does. */
export interface ClientPackage {client:string;name:string;state:'set'|'not-set'|'not-started';packageId:string|null;packageName:string;startDate:string|null;notes:string;overrides:Partial<PackageTerms>;effective:PackageTerms|null;warnings:string[];history?:any[];catalogHistory?:any[];scheduled?:any[];aiInReport?:boolean;aiInReportBasis?:'package'|'name'|'not-set'}
export interface PackageDefinition extends PackageTerms {id:string;name:string;notes:string;archived:boolean;revision:number}
export const EMPTY_TERMS:PackageTerms={allowances:{},technicalUnit:null,monthlyLinkBudget:null,linkHardCap:null,reportType:null,reportSections:null,scope:null,serviceCap:null,monthlyGbpOptimization:null,aiInReport:null};
const monthEnd=(m:string)=>{const d=new Date(m+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);return d.toISOString().slice(0,10);};
export function assignmentAt(history:any[],through:string){return history.map((h,i)=>({...h,index:i})).filter(h=>(h.after.startDate??'')<=through).sort((a,b)=>(a.after.startDate??'').localeCompare(b.after.startDate??'')||(a.at-b.at)||a.index-b.index).pop()?.after;}
/** Packages that show AI data in the client report when their own setting is blank: Foundation and Clarity, and Growth (it follows Clarity). Every other package is off. */
export const AI_PACKAGE_NAMES=/^(?:foundation|clarity|growth)\b/i;
/** The one decision: AI in the client's report. An explicit package setting wins; a blank one follows the package name; no package is off. */
export function aiInReportFor(name:string|null|undefined,setting:boolean|null|undefined):{on:boolean;basis:'package'|'name'}{return typeof setting==='boolean'?{on:setting,basis:'package'}:{on:AI_PACKAGE_NAMES.test((name??'').trim()),basis:'name'};}
/** Whether a client's report shows AI data. A report with no package information at all (older data, test fixtures) is left as it is. */
export function aiInReportOf(p:Partial<ClientPackage>|null|undefined):boolean{if(!p)return true;if(typeof p.aiInReport==='boolean')return p.aiInReport;if(p.state==='not-set'||p.packageName==='Package not set')return false;return aiInReportFor(p.packageName,p.effective?.aiInReport).on;}
export function resolvePackage(state:any,client:string,name:string,month?:string,today=new Date().toISOString().slice(0,10)):ClientPackage {
 const history=state.assignments?.[client]??[],through=month?monthEnd(month):today,assignment=assignmentAt(history,through);
 const scheduled=history.filter((h:any)=>h.after.startDate>through),pending=scheduled.sort((a:any,b:any)=>a.after.startDate.localeCompare(b.after.startDate))[0];
 const chosen=assignment??pending?.after,definition=state.packages?.find((p:any)=>p.id===chosen?.packageId),future=!assignment&&!!pending;
 const ai=definition?aiInReportFor(definition.name,chosen?.overrides?.aiInReport??definition.aiInReport):null;
 const base={client,name,aiInReport:ai?.on??false,aiInReportBasis:(ai?.basis??'not-set') as 'package'|'name'|'not-set',packageId:chosen?.packageId??null,packageName:definition?.name??'Package not set',startDate:chosen?.startDate??null,notes:chosen?.notes??'',overrides:chosen?.overrides??{},history,scheduled,catalogHistory:(state.history??[]).filter((h:any)=>h.kind==='catalog'&&history.some((a:any)=>a.after.packageId===h.after?.id))};
 if(future)return {...base,state:'not-started',effective:null,warnings:[`${base.packageName} starts on ${base.startDate}. No scope is assumed before then.`]};
 if(!chosen?.packageId||!definition)return {...base,state:'not-set',packageName:'Package not set',effective:null,warnings:['Package not set. Confirm the client’s scope before adding work.']};
 const o=chosen.overrides??{},effective:PackageTerms={allowances:{...definition.allowances,...o.allowances},technicalUnit:o.technicalUnit??definition.technicalUnit,monthlyLinkBudget:o.monthlyLinkBudget??definition.monthlyLinkBudget,linkHardCap:o.linkHardCap??definition.linkHardCap,reportType:o.reportType??definition.reportType,reportSections:o.reportSections??definition.reportSections,scope:o.scope??definition.scope??null,serviceCap:o.serviceCap??definition.serviceCap??null,monthlyGbpOptimization:o.monthlyGbpOptimization??definition.monthlyGbpOptimization??null,aiInReport:o.aiInReport??definition.aiInReport??null};
 const warnings:string[]=[];if(definition.archived)warnings.push('This client uses an archived package.');
 for(const key of ALLOWANCES)if(effective.allowances[key]==null)warnings.push(`${ALLOWANCE_LABELS[key]} is not set.`);
 if(effective.reportType===null)warnings.push('Report type is not set.');
 if(effective.monthlyLinkBudget===null||effective.linkHardCap===null)warnings.push('Monthly link budget or hard cap is not set.');
 return {...base,state:'set',effective,warnings};
}
export const kindKey:Record<string,AllowanceKey>={'cloud-links':'cloudLinks',citation:'citations',citations:'citations','citations-campaign':'citations','press-release':'pressReleases',pr:'pressReleases','gmb-post':'gbpPostsPerWeek',schema:'technical','schema-sameas':'technical',technical:'technical','technical-seo':'technical',canonical:'technical',sitemap:'technical',speed:'technical',redirect:'technical',blog:'contentPieces',content:'contentPieces',copy:'contentPieces','new-page':'contentPieces','service-page':'contentPieces',faq:'contentPieces'};
const WEBSITE_KINDS=new Set(['blog','content','copy','new-page','location-page','service-page','faq','headings','title-meta','audit','indexing','entity','internal-links','images','homepage-fixes','schema','schema-sameas','technical','technical-seo','canonical','sitemap','speed','redirect']);
/** Unknown scope and quantities remain unknown. Full scope is uncapped, not a task count. */
export function packageAllows(kind:string,p:ClientPackage):boolean {if(p.state!=='set'||!p.effective)return true;if(p.effective.scope==='maps-only'&&WEBSITE_KINDS.has(kind))return false;const key=kind==='blog'&&p.effective.allowances.blogs!=null?'blogs':kind==='location-page'?'locationPages':kindKey[kind];const value=key?p.effective.allowances[key]:null;return value==null||value>0;}
export function packageAllowsWebsite(p:ClientPackage):boolean {return p.state!=='set'||p.effective?.scope!=='maps-only';}

export function packagePlan(p:ClientPackage,month:string,work:readonly WorkItem[]=[]){
 if(p.state!=='set'||!p.effective)return {drafts:[],warnings:p.warnings};
 const defs=[['cloudLinks','cloud-links','Prepare cloud links'],['citations','citations-campaign','Prepare business listings'],['pressReleases','pr','Prepare press releases'],['gbpPostsPerWeek','gmb-post','Prepare Google listing posts'],['technical','technical','Plan schema and technical work'],['contentPieces','blog','Prepare content'],['blogs','blog','Prepare SEO blogs'],['locationPages','location-page','Prepare location pages']] as const;
 const warnings=[...p.warnings];
 const drafts:{key:string;kind:string;title:string;line:string;quantity:number;unit:string;existingId?:string;dedupeKey:string}[]=defs.flatMap(([key,kind,title])=>{const quantity=p.effective!.allowances[key];if(quantity==null||quantity<=0||!packageAllows(kind,p)||key==='contentPieces'&&(p.effective!.allowances.blogs!=null||p.effective!.allowances.locationPages!=null))return [];
  const duplicate=work.find(w=>w.projectId===p.client&&w.plannedFor===month&&w.status!=='dropped'&&((key==='blogs'?w.kind==='blog':key==='locationPages'?w.kind==='location-page':kindKey[w.kind]===key)||key==='cloudLinks'&&kindKey[w.kind]==='citations'&&/\b\d+\s+(?:new\s+)?cloud[- ]links?\b/i.test(w.title+' '+(w.clientLine??''))));
  if(duplicate&&duplicate.packageQuantity!==quantity)warnings.push(`${title}: existing task scope needs review against the package allowance of ${quantity}.`);
  const labels:Record<AllowanceKey,string>={cloudLinks:'cloud links',citations:'business listings',pressReleases:'press releases',gbpPostsPerWeek:'Google posts each week',technical:`${p.effective!.technicalUnit} of schema and technical work`,contentPieces:'content pieces',blogs:'SEO blogs',locationPages:'location pages'};
  const label=quantity===1?labels[key].replace(/links\b/,'link').replace(/listings\b/,'listing').replace(/releases\b/,'release').replace(/posts\b/,'post').replace(/hours\b/,'hour').replace(/tasks\b/,'task').replace(/pieces\b/,'piece').replace(/blogs\b/,'blog').replace(/pages\b/,'page'):labels[key];const line=`Prepare ${quantity} ${label}.`;
  return [{key,kind,title,line,quantity,unit:key==='gbpPostsPerWeek'?'per week':key==='technical'?p.effective!.technicalUnit??'unset':'per month',...(duplicate?{existingId:duplicate.id}:{}),dedupeKey:`package:${month}:${key}`}];
 });
 if(p.effective.monthlyGbpOptimization===true){
  const existing=work.find(w=>w.projectId===p.client&&w.kind==='gmb-services'&&w.status!=='dropped'&&(w.plannedFor===month||(['planned','doing'].includes(w.status)&&!!w.plannedFor&&w.plannedFor<month)));
  drafts.unshift({key:'monthlyGbpOptimization',kind:'gmb-services',title:'Review the Google Business Profile',line:'Review and optimize the Google Business Profile.',quantity:1,unit:'per month',...(existing?{existingId:existing.id}:{}),dedupeKey:`package:${month}:monthlyGbpOptimization`});
 }
 return {drafts,warnings};
}
export function packageBudget(p:ClientPackage,items:readonly any[],candidate?:any){
 const all=candidate?[...items.filter(i=>i.id!==candidate.id),candidate]:[...items],active=all.filter(i=>i.projectId===p.client&&i.status!=='cancelled');
 const cents=(n:number)=>Math.abs(Math.round(n*100)-n*100)<0.000001;
 const valid=(i:any)=>(i.currency??'USD')==='USD'&&Number.isFinite(i.price)&&i.price>=0&&cents(i.price)&&(i.fees==null||Number.isFinite(i.fees)&&i.fees>=0&&cents(i.fees));
 const total=Math.round(active.filter(valid).reduce((n,i)=>n+i.price+(i.fees??0),0)*100)/100,unknown=active.filter(i=>!valid(i)).length;
 const budget=p.effective?.monthlyLinkBudget??null,cap=p.effective?.linkHardCap??null,warnings=[...(p.state!=='set'?p.warnings:[]),...(budget===null?['Package link budget is not set.']:total>budget?[`Planned links exceed the monthly package budget by $${(total-budget).toFixed(2)}.`]:[]),...(unknown?['Some prices are missing, invalid or not in USD; they cannot be counted against a dollar cap.']:[])];
 const hardBlocked=cap!==null&&(total>cap||unknown>0);if(hardBlocked)warnings.push(total>cap!?`The $${cap!.toFixed(2)} package hard cap would be exceeded.`:'Set USD prices before adding or ordering links under a package hard cap.');
 return {client:p.client,packageName:p.packageName,currency:'USD',total,monthlyBudget:budget,hardCap:cap,unknownPrices:unknown,overBudget:budget!==null&&total>budget,hardBlocked,warnings};
}
/** True for work on the client's own website (the kinds a Google Maps only package leaves out). */
export const isWebsiteKind=(kind:string):boolean=>WEBSITE_KINDS.has(kind);
