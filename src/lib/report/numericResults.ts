import type {ClientReport,QueryRow} from './monthly.ts';
import {pageName} from './brand/plain.ts';
import {leadDropAction} from './clientAnalyticsWords.ts';
import type {KeywordRank} from './rankings.ts';
import type {Measurement} from './measurement.ts';
import type {DropCard,WinCard} from './custom.ts';
import {canonicalService} from '../market/markets.ts';
import {marketReading,competingShop} from './resultWords.ts';
import {esc} from './brand/parts.ts';
import {formatNumber as number} from './formatNumber.ts';
export {formatNumber as number} from './formatNumber.ts';
const key=(s:string)=>s.toLocaleLowerCase().trim().replace(/\s+/g,' ');
export function sentenceService(topic:string):string {
 const at=topic.indexOf(' in '),service=at<0?topic:topic.slice(0,at),area=at<0?'':topic.slice(at);
 const proper=new Set(['XPEL','3M','STEK','SunTek','LLumar','Gtechniq','Gyeon','Tesla']);
 return service.replace(/\b[A-Za-z][A-Za-z-]*\b/g,w=>proper.has(w)?w:w.toLowerCase()).replace(/\bppf\b/g,'paint protection film')+area;
}
export function searchSubject(query:string,location?:string|null):string {
 const phrase=query.trim().replace(/\s+/g,' '),city=location?.split(',')[0].trim();
 return city&&!/\d|near me|shop pin|united states|city center/i.test(city)&&!key(phrase).includes(key(city))?`${phrase} (${city})`:phrase;
}
export function positionText(rank:number|null,measurement?:Measurement,read=true):string {
 if(measurement&&!['measured','checked-not-found'].includes(measurement.state)||!measurement&&!read)return 'Not checked';
 const value=measurement?measurement.value:rank;
 if(value!==null&&Number.isFinite(value)&&value>0)return '#'+number(value,1);
 return measurement?.depth?`Not in top ${measurement.depth}`:'Not found';
}
export function uniqueRankRows(rows:readonly KeywordRank[]):KeywordRank[]{
 const by=new Map<string,KeywordRank>();
 for(const row of rows){const id=key(searchSubject(row.keyword,row.location)),old=by.get(id);const time=(r:KeywordRank)=>r.endAt||Date.parse(r.dates?.after??'')||0;
  if(!old||time(row)>time(old)||time(row)===time(old)&&((row.google.end??Infinity)<(old.google.end??Infinity)||(row.google.end??Infinity)===(old.google.end??Infinity)&&(row.map.end??Infinity)<(old.map.end??Infinity)))by.set(id,row);
 }
 return [...by.values()];
}
/** Keep deliberate owner row omissions while subjects gain their city label. */
export function displayedRankRows(r:ClientReport):KeywordRank[]{
 const edits={...r.custom?.content,...r.custom?.clientContent,...r.custom?.draftContent};
 const hidden=Object.entries(edits).filter(([id,e])=>/^rankings\/table\/tbody\/row\.[^/]+$/.test(id)&&e.hidden&&!e.auto).map(([id])=>id);
 const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90)||'item';
 const rows=uniqueRankRows(r.rankings?.keywords??[]).filter(k=>!hidden.some(id=>[k.keyword,k.keyword+' main'].some(q=>id.startsWith('rankings/table/tbody/row.'+slug(q)+'-'))));
 // A saved explicit include or pin is a deliberate owner selection and stays visible.
 const selection=r.custom?.selection?.rankings;
 const explicit=new Set([...(selection?.include??[]),...(selection?.pin??[])].map(key));
 const groups=(r.setup?.services??[]).map(s=>new Set([s.query,...s.queries??[]].filter((q):q is string=>!!q).map(key)));
 const assigned=new Set<KeywordRank>(),shown=new Set<KeywordRank>();
 const score=(row:KeywordRank)=>{
  const google=row.measurements?.google, map=row.measurements?.map;
  const g=google ? google.state==='measured' ? google.value : null : row.computerRead===false ? null : row.google.end;
  const m=map ? map.state==='measured' ? map.value : null : row.mapRead===false ? null : row.map.end;
  return [g??Infinity,m??Infinity];
 };
 const choose=(candidates:KeywordRank[])=>{
  const ordered=[...candidates].sort((a,b)=>{const x=score(a),y=score(b);return (x[0]-y[0]||x[1]-y[1]||key(searchSubject(a.keyword,a.location)).localeCompare(key(searchSubject(b.keyword,b.location))));});
  if(ordered.length){shown.add(ordered[0]);shown.add(ordered[Math.floor((ordered.length-1)/2)]);shown.add(ordered[ordered.length-1]);}
 };
 for(const queries of groups){
  const candidates=rows.filter(row=>!assigned.has(row)&&queries.has(key(row.keyword)));
  for(const row of candidates)assigned.add(row);
  choose(candidates);
 }
 // Do not invent a service for unmapped searches. Three examples from the
 // unassigned pool remain, or three overall when no mappings exist.
 choose(rows.filter(row=>!assigned.has(row)));
 return rows.filter(row=>shown.has(row)||explicit.has(key(row.keyword)));
}
export function rankNote(k:KeywordRank):string {
 const map=k.measurements?.map?.state==='measured'||!k.measurements?.map&&k.mapRead!==false?k.map.end:null;
 const google=k.measurements?.google?.state==='measured'||!k.measurements?.google&&k.computerRead!==false?k.google.end:null;
 return map===1?'Top shop on the map':map!==null&&map<=3?'Top 3 on the map':google!==null&&google<=10?'First page':google!==null||map!==null?'Working to move up':'';
}
export function corePositions(service:NonNullable<ClientReport['setup']>['services'][number],r:ClientReport){
 const canonical=(s:string)=>canonicalService(s.split(' in ')[0]).toLowerCase();
 const queries=new Set([service.query,...service.queries??[]].filter((s):s is string=>!!s).map(key));
 const rows=(r.rankings?.keywords??[]).filter(k=>queries.has(key(k.keyword)));
 const find=(place:'google'|'map',marketPlace:'organic'|'mapPack')=>{
  const candidates=rows.filter(k=>{const m=k.measurements?.[place];return m?['measured','checked-not-found'].includes(m.state):(place==='map'?k.mapRead:k.computerRead)!==false;}).map(k=>({rank:k.measurements?.[place]?k.measurements[place].value:k[place].end,depth:k.measurements?.[place]?.depth}));
  for(const m of r.marketShare?.markets??[])if(canonical(m.title)===canonical(service.name)){const cell=m.rows.find(c=>c.place===marketPlace),reading=marketReading(cell);if(reading.checked)candidates.push({rank:reading.rank,depth:cell?.now.match(/^not in the top (\d+)/)?Number(cell.now.match(/^not in the top (\d+)/)![1]):undefined});}
  const found=candidates.filter(c=>c.rank!==null).sort((a,b)=>a.rank!-b.rank!)[0];return found?{rank:found.rank,text:'#'+number(found.rank,1),checked:true}:candidates.length?{rank:null,text:candidates[0].depth?`Not in top ${candidates[0].depth}`:'Not found',checked:true}:{rank:null,text:'Not checked',checked:false};
 };
 const google=find('google','organic'),map=find('map','mapPack');return {google,map,win:map.rank===1?5:map.rank!==null&&map.rank<=3?4:google.rank!==null&&google.rank<=3?3:google.rank!==null&&google.rank<=10?2:0};
}
export function winningNow(r:ClientReport):WinCard[]{
 const out:WinCard[]=[];
 const results=(r.setup?.services??[]).map(s=>({service:s,...corePositions(s,r)})).sort((a,b)=>b.win-a.win);
 const map=results.find(v=>v.map.rank!==null&&v.map.rank<=3);
 if(map)out.push({number:'#'+map.map.rank,title:map.map.rank===1?'Top shop on the Google map':'Top 3 on the Google map',sentence:`${sentenceService(map.service.name)}: #${map.map.rank} on the Google map.`});
 const google=results.find(v=>v.google.rank!==null&&v.google.rank<=10);
 if(google)out.push({number:'#'+google.google.rank,title:'First page of Google',sentence:`${sentenceService(google.service.name)}: #${google.google.rank} on Google.`});
 if(!out.length){const rows=uniqueRankRows(r.rankings?.keywords??[]);const first=rows.find(k=>positionText(k.map.end,k.measurements?.map,k.mapRead!==false).startsWith('#')&&k.map.end!==null&&k.map.end<=3)||rows.find(k=>positionText(k.google.end,k.measurements?.google,k.computerRead!==false).startsWith('#')&&k.google.end!==null&&k.google.end<=10);if(first){const map=first.map.end!==null&&first.map.end<=3;out.push({number:'#'+(map?first.map.end:first.google.end),title:map?'Top 3 on the Google map':'First page of Google',sentence:`${searchSubject(first.keyword,first.location)}: #${map?first.map.end:first.google.end} ${map?'on the Google map':'on Google'}.`});}}
 const ai=r.ai?.platforms.find(p=>p.named.of>=5&&p.named.hits>0);
 if(ai)out.push({number:`${number(ai.named.hits)} of ${number(ai.named.of)}`,title:'AI tools mention your shop',sentence:`${ai.label} named your shop in ${number(ai.named.hits)} of ${number(ai.named.of)} answers.`});
 return out.slice(0,3);
}
const placeholder=/these (?:readings|results) do not tell us why this changed|cause is not recorded|do not (?:show|establish) (?:the cause|why)|cause (?:is not|isn't) known|no reason (?:is |was )?recorded/i;
export function groupedHonest(r:ClientReport,drops:readonly DropCard[]):DropCard|null {
 if(!drops.length)return null;
 const labels=new Set(drops.map(d=>/clicks from google/i.test(d.title)?'Google clicks':/times shown/i.test(d.title)?'times shown on Google':/leads/i.test(d.title)?'leads from Google':/visits from google/i.test(d.title)?'Google visits':/named|AI|ChatGPT|Gemini|Copilot/i.test(d.title)?'AI mentions':null).filter(v=>v!==null));
 const names=[...labels],month=r.monthLabel.replace(/\s+\d{4}$/,''),next=r.next.monthLabel.replace(/\s+\d{4}$/,'');
 const rawTitle=names.length&&names.length<=2?`${names.join(' and ')} dipped in ${month}.`:`Some results dipped in ${month}.`;
 const title=rawTitle[0].toUpperCase()+rawTitle.slice(1);
 const reason=drops.map(d=>d.why).find(s=>s&&!placeholder.test(s)&&!/^(?:These|The saved) (?:results|figures)/i.test(s));
 const action=drops.map(d=>d.whatWeDo).find(s=>s&&new RegExp(`\\b${next}\\b`,'i').test(s));
 const search = searchDecline(r);
 const leads = leadDropAction(r.analytics);
 return {title,why:[reason && !/do not know the reason|reason needs checking/i.test(reason) ? reason : search.why,leads?.title].filter(Boolean).join(' '),whatWeDo:[leads?.whatWeDo,action ?? search.action].filter(Boolean).join(' ')};
}
/** Publication evidence wins over the copy approval state. No client-name or month exceptions. */
export function ownerPressStatus(r:ClientReport):{state:'published'|'sent'|'planned';line:string}|null {
 const live=(r.publicationCampaigns??[]).some(c=>c.campaignMonth===r.month && c.placements.length>0);
 if(live)return {state:'published',line:'Your press release is published. It is indexed in Google, Google News, Bing and Yahoo.'};
 if(r.pr?.releases.some(p=>p.status==='sent'||p.status==='published'))return {state:'sent',line:'Your press release has been sent for publication.'};
 return null;
}
/** Explain where the measured change happened, without claiming an unobserved external cause. */
export function searchDecline(r:ClientReport):{why:string;action:string} {
 const s=r.search, parts:string[]=[];
 const pageKey=(url:string)=>url.replace(/^https?:\/\/(?:www\.)?/,'').replace(/\/$/,'');
 const nowPages=new Map((s?.pageRows??[]).map(p=>[pageKey(p.page),p.clicks]));
 const changes=s?.previousPageRows?.map(p=>({page:p.page,lost:p.clicks-(nowPages.get(pageKey(p.page))??0)}))??s?.watch.pages??[];
 const loss=changes.filter(p=>p.lost>0).sort((a,b)=>b.lost-a.lost)[0];
 if(s?.previous && s.totals.clicks<s.previous.clicks && loss){
  const drop=s.previous.clicks-s.totals.clicks, name=pageName(loss.page,{your:true});
  parts.push(`${loss.lost>=drop/2?'Most of the drop was on':'The largest page drop was on'} ${name}.`);
 }
 if(s?.previous && s.previousQueryRows?.length && s.queryRows?.length){
  const known=(q:QueryRow)=>q.branded || q.brandClass==='brand' || q.brandClass==='non-brand';
  const brand=(q:QueryRow)=>q.branded || q.brandClass==='brand';
  const sum=(rows:QueryRow[],b:boolean)=>rows.filter(q=>known(q)&&!!brand(q)===b).reduce((n,q)=>n+q.clicks,0);
  for(const b of [true,false]){const before=sum(s.previousQueryRows,b), now=sum(s.queryRows,b);if(!before&&!now)continue;
   const label=b?"Searches for your shop's name":"Searches for your services";
   parts.push(Math.abs(now-before)<=Math.max(1,before*.1)?`${label} held steady.`:`${label} brought ${number(now)} clicks, compared with ${number(before)} before.`);
  }
 }
 if(!parts.length && s?.previous)parts.push(`Google showed your site ${number(s.totals.impressions)} times, compared with ${number(s.previous.impressions)} before. We will compare the pages and searches behind this change.`);
 if(!parts.length)parts.push('The available comparison does not include page and search detail. We will check the affected pages against the next complete Google search comparison.');
 return {why:parts.join(' '),action:loss?`Review ${pageName(loss.page,{your:true})}, its Google search appearance and the searches that lost clicks.`:'Review the affected searches and pages against the next complete Google comparison.'};
}
export function methodFreeText(s:string,services:readonly string[]=[]):string {
 const escaped=services.filter(Boolean).sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 if(escaped.length)s=s.replace(new RegExp('\\b(for|about|around|with)\\s+('+escaped.join('|')+')\\b','gi'),(_all,prep:string,service:string)=>prep+' '+sentenceService(service));
 return s.replace(/From the latest [A-Z][a-z]+ question check\./g,'').replace(/Received the first (?:completed map-grid baseline|usable Google map tracking result)\.?/gi,'Started checking where you show up on the Google map.').replace(/Received the first usable Google search tracking result\.?/gi,'Started checking your Google search results.').replace(/Saved the dated starting measurements\.?/gi,'Saved your starting point so we can show progress.').replace(/\b(?:best measured search|best of the saved service searches)\s*:[^.;]+[.;]?/gi,'').replace(/\bsaved service searches\b/gi,'service searches').replace(/\bNot measured\b/gi,'Not checked').replace(/\b(we|i|they) measured\b/gi,'$1 saw').replace(/\b(was|were|is|are|been|be) measured\b/gi,'$1 recorded').replace(/\bmeasured\b/gi,'').replace(/[ \t]{2,}/g,' ').replace(/\breadings\b/gi,'results').replace(/\bUTC\b/g,'').replace(/\b\d{4}-\d{2}-\d{2}\b/g,d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}));
}
export function serviceSearchData(r:ClientReport):string {
 const current=r.search?.queryRows??r.search?.topQueries??[],previous=r.search?.previousQueryRows??[];
 const before=new Map(previous.map(q=>[key(q.query),q]));
 const services=r.setup?.services??[];const rows: {service:string;now:QueryRow[];before:QueryRow[]|null}[]=[],missing:string[]=[];
 for(const service of services){const accepted=new Set([service.query,...service.queries??[]].filter((s):s is string=>!!s).map(key));const now=current.filter(q=>accepted.has(key(q.query)));if(!now.length){missing.push(service.name);continue;}const old=now.map(q=>before.get(key(q.query))),oldService=previous.filter(q=>accepted.has(key(q.query))),sameQueries=oldService.length===now.length&&old.every(Boolean);rows.push({service:service.name,now,before:r.search?.previous&&sameQueries?old as QueryRow[]:null});}
 if(!services.length)return '';
 const sum=(qs:QueryRow[],k:'clicks'|'impressions')=>qs.reduce((n,q)=>n+q[k],0);
 const most=Math.max(...rows.map(row=>sum(row.now,'impressions')),0),prevMonth=r.search?.previousPeriod?.start?new Date(r.search.previousPeriod.start+'T00:00:00Z').toLocaleDateString('en-US',{month:'long',timeZone:'UTC'}):'last month';
 const body=rows.map(row=>{const shown=sum(row.now,'impressions'),clicks=sum(row.now,'clicks'),old=row.before?sum(row.before,'impressions'):null;const change=old===null?'Starting point':shown>old?'More than '+prevMonth:shown<old?'Less than '+prevMonth:'About the same';return `<tr><th scope="row">${esc(row.service)}</th><td>${number(shown)}</td><td>${number(clicks)}</td><td>${esc(change)}${shown===most&&shown>0?' · Most shown service':''}</td></tr>`;}).join('');
 return `<h3 class="s">Your services in Google's own search data</h3>${rows.length?`<table data-service-results="true"><thead><tr><th>Service</th><th>Times shown</th><th>Clicks</th><th>What changed</th></tr></thead><tbody>${body}</tbody></table>`:''}${missing.length?`<p>No search data is saved yet for: ${esc(missing.map(sentenceService).join(', '))}.</p>`:''}${rows.some(row=>!row.before)?`<p>No earlier comparison is saved for: ${esc(rows.filter(row=>!row.before).map(row=>sentenceService(row.service)).join(', '))}.</p>`:''}`;
}
export {competingShop};
