// Validate real, isolated preview artifacts. This never opens a connection or writes a client record.
import fs from 'node:fs/promises';
import path from 'node:path';
import {identityClassifier} from '../src/lib/identity/classifier.ts';
const dir=path.resolve(process.argv[2]||'client-data/reporting-v3-preview');
const packageFile=path.join(dir,'acceptance-results.json');
const pack=JSON.parse(await fs.readFile(packageFile,'utf8'));
const checks=[];
function check(id,label,pass,details){checks.push({id,label,pass:!!pass,...(details===undefined?{}:{details})});}
check('method','Remote capture performed no mutations or paid checks',pack.readOnlyRemote&&pack.externalMutations===0&&pack.paidChecks===0);
check('method','Frozen replay contains every requested stored read',!(pack.missingFrozenReads??[]).length,pack.missingFrozenReads??[]);
const builds=pack.results.filter(x=>!x.error);
check('fleet','Five discovered clients, both months, both automatic and retained modes',builds.length===20&&new Set(builds.map(x=>x.id)).size===5,{builds:builds.length,clients:new Set(builds.map(x=>x.id)).size});
for(const result of builds){
 const data=JSON.parse(await fs.readFile(result.html.replace(/\.html$/,'.json'),'utf8')),r=data.report,layout=data.layout,html=await fs.readFile(result.html,'utf8');
 const name=`${result.client} ${result.month} ${result.mode}`;
 check('F02',`${name}: retained edits survive rebuild`,result.preservedEdits);
 check('W04',`${name}: evidence retry and restarted Work Plan create no duplicate records`,result.idempotentRetry);
 check('P01',`${name}: existing tracking lock is respected for generated implementation work`,!result.trackingGateLocked||result.newScopeRecords===0);
 check('F09',`${name}: no impossible ranking endpoints`,(r.rankings?.keywords??[]).every(k=>!k.startAt||k.startAt<=k.endAt&&new Date(k.endAt).toISOString().slice(0,7)<=r.month));
 check('W02',`${name}: suppressed inferred reviews do not enter finished work`,!(r.workGroups??[]).flatMap(g=>g.items).some(w=>w.id.includes('replies|2026-10')||w.doneOn<(r.startedOn??'0000-00-00')));
 check('F08',`${name}: AI keyword evidence rendered when shown`,!r.aiKeywords||!layout.sections.some(s=>s.id==='aiKeywords'&&s.shown)||html.includes('AI answers for your main searches'));
 check('P02',`${name}: automatic priorities link to real work items`,result.mode!=='automatic'||(r.next.items??[]).slice(0,3).every(x=>x.id&&x.status&&x.owner));
 if(result.month==='2026-11'&&['407 Sunset Customs','Orlando Car Care','Harco Detailing'].includes(result.client)&&!r.analytics){
  const state=r.readiness?.dataHealth?.find(s=>s.source==='Google Analytics');
  check('A03',`${name}: connected Analytics with an incomplete month keeps its coverage reason`,state?.state!=='disconnected'&&/2026-11-05/.test(state?.reason??'')&&html.includes('2026-11-05'),state);
 }
 if(result.client!=='407 Sunset Customs'||result.month!=='2026-10'||result.mode!=='automatic')continue;
 const z=r.rankings?.summary,ai=r.ai;
 check('A01','407 automatic October has no false 12-to-7 Maps decline',!layout.cards.auto.drops.some(d=>/Google map/i.test(d.title)&&/12/.test(d.title)&&/7/.test(d.title)),z);
 const unchecked=(r.rankings?.keywords??[]).filter(k=>k.mapRead===false);
 check('A02','407 unchecked Maps searches are labeled not checked',unchecked.length>=7&&/Not checked in October/i.test(html),{unchecked:unchecked.length});
 check('A05','407 November grid previews are explicitly labeled',!(r.local?.grid?.pictures??[]).some(p=>p.now.day.slice(0,7)>r.month)||/preview/i.test(html));
 check('A07','407 October AI checks print actual current and previous dates',!!ai?.previousCycleAt&&/previous check/i.test(html)&&html.includes('Oct 28, 2026')&&html.includes('Oct 30, 2026'),{cycleAt:ai?.cycleAt,previousCycleAt:ai?.previousCycleAt});
 const erix=[...(ai?.competitors??[]),...(ai?.alsoNamed??[])].find(c=>/erix/i.test(c.name));
 check('A09','407 ERIX appears alongside client counts on the same 101-answer sample',erix?.named.hits===35&&erix.named.of===101&&ai.platforms.reduce((s,p)=>s+p.named.hits,0)===20&&html.includes('35 of 101'),erix);
 check('A10','407 automatic keyword AI 12/54 is visibly rendered',r.aiKeywords?.named.hits===12&&r.aiKeywords.named.of===54&&/12 of 54/.test(html),r.aiKeywords?.named);
 check('A12','407 GSC measured averages preserve 12.2/16.3 and corrected wording',r.search?.totals.position===12.2&&r.search.previous.position===16.3&&!/tool.s guess/i.test(html),{current:r.search?.totals.position,previous:r.search?.previous?.position});
 const classify=identityClassifier({name:r.client.name,domain:r.client.domain,aiAliases:{client:['407 Customs']},identityExclusions:['tinted and more 407']});
 check('A13','407 approved aliases match, competitor excluded and generic fragments unresolved',classify('407 Customs')==='brand'&&classify('tinted and more 407')==='excluded-competitor'&&classify('407 other business')==='unclassified');
 const coverage=r.search?.queryCoverage;
 check('A14','407 query coverage is separate from property totals and unclassified intent',coverage&&coverage.unavailableClicks>=0&&coverage.propertyClicks===r.search.totals.clicks,coverage);
 check('A15','407 monthly totals compare +18%, -36.4%, +0.6% separately from daily rates',r.search?.vsPrevious?.clicks===18&&r.analytics?.leads?.changePct===-36.4&&r.analytics?.visits?.changePct===0.6&&r.search.dailyChange&&r.analytics.dailyChange,{clicks:r.search?.vsPrevious?.clicks,leads:r.analytics?.leads?.changePct,visits:r.analytics?.visits?.changePct,dailyGsc:r.search?.dailyChange,dailyGa4:r.analytics?.dailyChange});
 check('A16','407 all eight core services remain in the generated setup inventory',r.setup?.services?.length===8&&r.setup.services.every(s=>s.name&&s.state)&&r.setup.services.some(s=>/not checked/i.test(s.state)),r.setup?.services);
 check('W01','407 real October setup/result evidence produces dated work',r.work.total>0&&(r.workGroups??[]).flatMap(g=>g.items).some(w=>w.doneOn.slice(0,7)==='2026-10'));
 check('W06','407 unfinished original tasks remain visibly planned or underway',r.next.items.some(w=>w.id&&['planned','doing'].includes(w.status)));
 check('G01','407 profile attribution unavailable is visible without a false zero',r.gbp?.visits?html.includes(String(r.gbp.visits.visits)):/attribut|tagged|not connected/i.test(html));
}
for(const error of pack.results.filter(x=>x.error))check('build',`${error.client} ${error.month} ${error.mode}`,false,error.error);
const output={generatedAt:new Date().toISOString(),sourceCaptureAt:pack.captureAt,pass:checks.filter(c=>c.pass).length,fail:checks.filter(c=>!c.pass).length,checks};
await fs.writeFile(path.join(dir,'acceptance-assertions.json'),JSON.stringify(output,null,2));
console.log(JSON.stringify({pass:output.pass,fail:output.fail,failures:checks.filter(c=>!c.pass)}));
if(output.fail)process.exitCode=1;
