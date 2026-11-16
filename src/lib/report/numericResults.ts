import type {ClientReport,QueryRow} from './monthly.ts';
import {CLEAN_READING} from './measurement.ts';
import {queryInArea,reportAreas} from './queryArea.ts';
import {pageName} from './brand/plain.ts';
import {leadDropAction} from './clientAnalyticsWords.ts';
import type {KeywordRank} from './rankings.ts';
import type {Measurement} from './measurement.ts';
import type {DropCard,WinCard} from './custom.ts';
import {competingShop} from './resultWords.ts';
import {esc} from './brand/parts.ts';
import {formatNumber as number} from './formatNumber.ts';
import {canonicalPage} from './pageUrl.ts';
import {hasAiTrace,showsAi} from './aiOff.ts';
import {coreRank,basedOn,rowRank} from './serviceRanks.ts';
import {heldSteady} from './cards.ts';
import {listedOf,listIndex} from './reportSearches.ts';
export {formatNumber as number} from './formatNumber.ts';
const key=(s:string)=>s.toLocaleLowerCase().trim().replace(/\s+/g,' ');
export function sentenceService(topic:string):string {
 const at=topic.indexOf(' in '),service=at<0?topic:topic.slice(0,at),area=at<0?'':topic.slice(at);
 const proper=new Set(['XPEL','3M','STEK','SunTek','LLumar','Gtechniq','Gyeon','Tesla']);
 return service.replace(/\b[A-Za-z][A-Za-z-]*\b/g,w=>proper.has(w)?w:w.toLowerCase()).replace(/\bppf\b/g,'paint protection film').replace(/paint protection film \(paint protection film\)/g,'paint protection film')+area;
}
export function searchSubject(query:string,location?:string|null):string {
 const phrase=query.trim().replace(/\s+/g,' '),city=location?.split(',')[0].trim();
 return city&&!/\d|near me|shop pin|united states|city center/i.test(city)&&!key(phrase).includes(key(city))?`${phrase} (${city})`:phrase;
}
/**
 * FIX 20 item 2: the label of a rank row. The plain service checked from a city is "ceramic coating (Hilo)"; when the search "ceramic coating hilo" is also a row, the two read as one
 * search with two ranks, (or a search printed in Top searches), so the plain one says where it was checked from: "ceramic coating (checked from Hilo)". Rows with no such twin keep the label they had.
 */
export function rowSearchLabels(rows:readonly {keyword:string;location?:string|null}[],printedSearches:readonly string[]=[]):(keyword:string,location?:string|null)=>string {
 const names=new Set([...rows.map(k=>k.keyword),...printedSearches].map(key));
 return (keyword,location)=>{
  const label=searchSubject(keyword,location),m=/^(.+) \((.+)\)$/.exec(label);
  return m&&label!==keyword.trim()&&names.has(key(`${m[1]} ${m[2]}`))?`${m[1]} (checked from ${m[2]})`:label;
 };
}
/** FIX 21 item 5: a map check where Google listed too few businesses to rank in. */
export const NO_MAP_READING = 'No usable map reading';
export function positionText(rank:number|null,measurement?:Measurement,read=true):string {
 if(measurement?.state==='insufficient-sample'&&/\bmap\b/.test(measurement.reason??''))return NO_MAP_READING;
 if(measurement?.state==='insufficient-sample'&&measurement.reason===CLEAN_READING)return CLEAN_READING;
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
/**
 * FIX 18 R2: a map grid under 70% whose search is top 3 on the map from the shop's own spot says why on the grid ("In the Google results table this search is ..."). That note may
 * only cite a reading the page shows, so the table shows that search: these are the grid searches (shop-spot reading in the top 3, grid under 70%) the table must list.
 */
export function gridNoteSearches(r:ClientReport):string[]{
 const all=uniqueRankRows(r.rankings?.keywords??[]);
 return (r.local?.grid?.pictures??[]).filter(p=>p.now.day.slice(0,7)<=r.month&&p.now.shareTop3!=null&&p.now.shareTop3<70).map(p=>p.keyword).filter(kw=>{
  const reads=all.filter(k=>key(k.keyword)===key(kw));
  return reads.length>0&&reads.every(k=>k.mapRead!==false&&k.map.end!=null&&k.map.end>=1&&k.map.end<=3);
 });
}
/** Keep deliberate owner row omissions while subjects gain their city label. */
export function displayedRankRows(r:ClientReport):KeywordRank[]{
 const edits={...r.custom?.content,...r.custom?.clientContent,...r.custom?.draftContent};
 const hidden=Object.entries(edits).filter(([id,e])=>/^rankings\/table\/tbody\/row\.[^/]+$/.test(id)&&e.hidden&&!e.auto).map(([id])=>id);
 const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,90)||'item';
 const rows=uniqueRankRows(r.rankings?.keywords??[]).filter(k=>!hidden.some(id=>[k.keyword,k.keyword+' main'].some(q=>id.startsWith('rankings/table/tbody/row.'+slug(q)+'-'))));
 // FIX 24: with report searches set, the table is exactly the listed searches (in the list's order), minus rows the owner took out by hand.
 const listed=listedOf(r);
 if(listed)return rows.filter(k=>listed.has(key(k.keyword))).sort((a,b)=>listIndex(r,a.keyword)-listIndex(r,b.keyword));
 // A saved explicit include or pin is a deliberate owner selection and stays visible.
 const selection=r.custom?.selection?.rankings;
 const explicit=new Set([...(selection?.include??[]),...(selection?.pin??[]),...gridNoteSearches(r)].map(key));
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
 // FIX 17 stage 2: one search per service and city, its Google and map rank from the same check (src/lib/report/serviceRanks.ts).
 const one=coreRank(r,service),google=one.google,map=one.map;
 return {google,map,keyword:one.keyword,city:one.city,date:one.date,win:map.rank===1?5:map.rank!==null&&map.rank<=3?4:google.rank!==null&&google.rank<=3?3:google.rank!==null&&google.rank<=10?2:0};
}
/** A win names the service, the city and the one search its number comes from: "window tinting in Naples (search “window tint naples”, checked 28 Oct)". */
const winSubject=(v:{service:{name:string};city:string|null;keyword:string|null;date:string|null}):string=>{
 const name=sentenceService(v.service.name),city=v.city&&!/ in /i.test(name)?` in ${v.city}`:'',from=basedOn({keyword:v.keyword,city:null,date:v.date});
 return `${name}${city}${from?` (search ${from})`:''}`;
};
export function winningNow(r:ClientReport):WinCard[]{
 const out:WinCard[]=[];
 const results=(r.setup?.services??[]).map(s=>({service:s,...corePositions(s,r)})).sort((a,b)=>b.win-a.win);
 const map=results.find(v=>v.map.rank!==null&&v.map.rank<=3);
 if(map)out.push({number:'#'+map.map.rank,title:map.map.rank===1?'Top shop on the Google map':'Top 3 on the Google map',sentence:`${winSubject(map)}: #${map.map.rank} on the Google map.`});
 const google=results.find(v=>v.google.rank!==null&&v.google.rank<=10);
 if(google)out.push({number:'#'+google.google.rank,title:'First page of Google',sentence:`${winSubject(google)}: #${google.google.rank} on Google.`});
 if(!out.length){const listed=listedOf(r);const rows=uniqueRankRows(r.rankings?.keywords??[]).filter(k=>!listed||listed.has(key(k.keyword)));const first=rows.find(k=>positionText(k.map.end,k.measurements?.map,k.mapRead!==false).startsWith('#')&&k.map.end!==null&&k.map.end<=3)||rows.find(k=>positionText(k.google.end,k.measurements?.google,k.computerRead!==false).startsWith('#')&&k.google.end!==null&&k.google.end<=10);if(first){const map=first.map.end!==null&&first.map.end<=3;out.push({number:'#'+(map?first.map.end:first.google.end),title:map?'Top 3 on the Google map':'First page of Google',sentence:`${searchSubject(first.keyword,first.location)}${(()=>{const d=rowRank(first,r.rankings?.primaryDevice).date;return d?` (checked ${basedOn({keyword:first.keyword,city:null,date:d}).split(', checked ')[1]})`:'';})()}: #${map?first.map.end:first.google.end} ${map?'on the Google map':'on Google'}.`});}}
 const ai=r.ai?.platforms.find(p=>p.named.of>=5&&p.named.hits>0);
 if(ai)out.push({number:`${number(ai.named.hits)} of ${number(ai.named.of)}`,title:`${ai.label} answers name your shop`,sentence:`${ai.label} named your shop in ${number(ai.named.hits)} of ${number(ai.named.of)} answers.`});
 return out.slice(0,3);
}
const placeholder=/these (?:readings|results) do not tell us why this changed|cause is not recorded|do not (?:show|establish) (?:the cause|why)|cause (?:is not|isn't) known|no reason (?:is |was )?recorded/i;
/** What a drop card is about, read from its title (the card titles are written in cards.ts). Never read from a word that may sit inside a keyword ("auto detailing" holds "ai"). */
export type DropKind='clicks'|'impressions'|'ctr'|'position'|'visits'|'stayed'|'leads'|'leadRate'|'rankings'|'map'|'mapRank'|'visibility'|'ai'|'other';
export function dropKind(title:string):DropKind {
 const t=title.trim();
 if(/^Clicks from Google\b/i.test(t))return 'clicks';
 if(/^Times shown in Google\b/i.test(t))return 'impressions';
 if(/^Shown and clicked\b/i.test(t))return 'ctr';
 if(/^Average place on Google\b/i.test(t))return 'position';
 if(/^Visits from Google\b/i.test(t))return 'visits';
 if(/^Stayed and looked around\b/i.test(t))return 'stayed';
 if(/^Leads per visit\b/i.test(t))return 'leadRate';
 if(/^Leads?\b.*\bGoogle\b/i.test(t))return 'leads';
 if(/\bmap top 3\b/i.test(t))return 'map';
 if(/^Top 3 on the Google map\b/i.test(t))return 'mapRank';
 if(/^(?:Page 1|Top 3) on Google\b/i.test(t))return 'rankings';
 if(/^Search visibility\b/i.test(t))return 'visibility';
 if(/^No longer named\b|\banswers naming you\b|^(?:ChatGPT|Gemini|Perplexity|Copilot|AI)\b/.test(t))return 'ai';
 return 'other';
}
const DROP_LABEL:Record<DropKind,string|null>={clicks:'Google clicks',impressions:'times shown on Google',ctr:'click rate',position:'average place on Google',visits:'Google visits',stayed:'time on your site',leads:'leads from Google',leadRate:'leads per visit',rankings:'Google rankings',map:'map grids',mapRank:'Google map rankings',visibility:'search visibility',ai:'AI mentions',other:null};
/** Fix 14 item 1: a client whose package shows no AI never reads AI in the honest part (the same rule as Fix 11, src/lib/report/aiOff.ts). */
const aiHidden=(r:ClientReport)=>!!r.aiOff||!showsAi(r)||!!r.hidden?.includes('ai')||!!r.custom?.hidden?.includes('ai');
/** What dropped and where, in the report's own numbers. Never a gain: a number that went up is never offered as the reason for one that went down. */
function dropWhere(r:ClientReport,d:DropCard,kind:DropKind):string {
 const s=r.search,n=number;
 if(kind==='map'){const m=/^(.*), map top 3: ([\d.,]+)%, from ([\d.,]+)%$/.exec(d.title.trim());if(m)return `On the map, ${m[1]}: you are in the top 3 at ${m[2]}% of the spots around the shop, from ${m[3]}% in the earlier month.`;}
 if(kind==='ctr'&&s?.previous){
  const more=s.totals.impressions>s.previous.impressions,rate=(v:number)=>`${n(Math.round(v*1000)/10,1)}%`;
  return more?`Your site was shown ${n(s.totals.impressions)} times, up from ${n(s.previous.impressions)}, but a smaller share of those showings got a click: ${rate(s.totals.ctr)}, down from ${rate(s.previous.ctr)}.${s.totals.clicks>s.previous.clicks?` Clicks themselves went from ${n(s.previous.clicks)} to ${n(s.totals.clicks)}.`:''}`:`The share of times your site was shown that got a click fell to ${rate(s.totals.ctr)}, from ${rate(s.previous.ctr)}.`;
 }
 // Nothing more to say than the card's own figure line: that line is already printed above the Why, so it is not said again here.
 return '';
}
const sentenceKey=(t:string)=>t.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
/**
 * The sentences of these parts once each: a sentence the hand-written text already says is not added again by an automatic one (compared without capitals or punctuation).
 * `already` is text printed elsewhere in the same card (its figure lines): a sentence that is, or holds, one of those lines is left out too.
 */
export function uniqueSentences(parts:readonly (string|null|undefined)[],already:readonly string[]=[]):string {
 const seen=new Set<string>(),out:string[]=[],printed=already.map(sentenceKey).filter(Boolean);
 for(const part of parts)for(const sentence of String(part??'').split(/(?<=[.!?])\s+/)){const t=sentence.trim(),k=sentenceKey(t);if(!k||seen.has(k)||printed.some(p=>k===p||k.includes(p)))continue;seen.add(k);out.push(t);}
 return out.join(' ');
}
export function groupedHonest(r:ClientReport,allDrops:readonly DropCard[],priorities?:readonly {text:string}[]):DropCard|null {
 // Every card is read by what it is about; an AI card is dropped when the package shows no AI.
 const noAi=aiHidden(r);
 const drops=allDrops.filter(d=>!(noAi&&dropKind(d.title)==='ai'));
 if(!drops.length)return null;
 const kinds=drops.map(d=>dropKind(d.title));
 const names=[...new Set(kinds.map(k=>DROP_LABEL[k]))],month=r.monthLabel.replace(/\s+\d{4}$/,''),next=r.next.monthLabel.replace(/\s+\d{4}$/,'');
 const known=names.filter((v):v is string=>v!==null);
 const rawTitle=!names.includes(null)&&known.length&&known.length<=2?`${known.join(' and ')} dipped in ${month}.`:`Some results dipped in ${month}.`;
 const title=rawTitle[0].toUpperCase()+rawTitle.slice(1);
 // A real cause from the card itself (one that says why), else where the drop is. The old "Why" for a drop in click rate said a gain ("brought 12 clicks, compared with 0 before").
 const stored=drops.map(d=>d.why).find(x=>x&&!placeholder.test(x)&&!/^(?:These|The saved) (?:results|figures)/i.test(x)&&!/do not know the reason|reason needs checking/i.test(x)&&!(noAi&&hasAiTrace(x)));
 const search=searchDecline(r);
 const leads=kinds.includes('leads')||kinds.includes('visits')||kinds.includes('leadRate')?leadDropAction(r.analytics):null;
 const where=[...new Set(drops.map((d,i)=>kinds[i]==='leads'?'':dropWhere(r,d,kinds[i])))].filter(Boolean);
 const action=drops.map(d=>d.whatWeDo).find(x=>x&&new RegExp(`\\b${next}\\b`,'i').test(x));
 // The card prints each figure line above the Why; the Why never says one of them again (a visits line, a leads line).
 // FIX 17 stage 4: a Why names a cause the card or the owner gave, or says plainly that the cause is not known yet and what is being checked (never only the figures again).
 // (a cause the card or the owner gave is not followed by automatic page and segment sentences that could contradict it: Harco "Most of the drop was on your home page" and "your home page lost more than the site")
 const why=uniqueSentences([stored,...(stored?[]:where.slice(0,3)),...(stored?[]:[search.why]),leads?.title,visitsUp(r,kinds,drops.map(d=>d.title)),...(stored?[]:[unknownCause(kinds,where.length>0||!!search.why)])],drops.map(d=>d.title));
 // A promise of work in "What we do" must be in Next priorities: the automatic words keep only the work the priorities name (an owner's own words are never cut).
 const own=!!action,auto=[leads?.whatWeDo,own?null:kinds.some(k=>['clicks','impressions','position'].includes(k))||search.why?search.action:kindAction(kinds)];
 const doing=uniqueSentences([own?action:null,...auto.map(x=>keepPromised(x,priorities))]).split(/(?<=[.!?])\s+/).filter(x=>x&&x!==CHECK_ONLY).join(' ');
 // FIX 18: "What we do: We will check the next results." says nothing. With the priorities in hand it names the real next step from them, or the line is left out.
 return {title,why,whatWeDo:doing&&doing!==CHECK_ONLY?doing:priorities?namedStep(kinds,priorities.map(p=>p.text)):CHECK_ONLY};
}
/** Fewer clicks from Google search while Analytics counts MORE visits from Google: both are said, so the page never reads as "fewer people came" (and the visits are not blamed on the clicks). */
export function visitsUp(r:ClientReport,kinds:readonly DropKind[],titles:readonly string[]=[]):string {
 const up=r.analytics?.visits.changePct;
 // a search-side drop by its kind, or by its words (an owner's card "Fewer people clicked to your site from Google")
 if(up==null||up<=0||!(kinds.some(k=>['clicks','impressions','position','ctr','rankings'].includes(k))||titles.some(t=>/\bclick|\bsearch(?:es)?\b.*\b(?:fell|dropped|down)\b/i.test(t))))return '';
 // FIX 18 R4: said from what clicks really did. "Fewer clicks" only when clicks fell; when clicks rose or held, the sentence says that and what DID dip (Saints: clicks +36%).
 const s=r.search,c=s?.vsPrevious?.clicks,clicksFell=!!s?.previous&&s.totals.clicks<s.previous.clicks&&!heldSteady(s.previous.clicks,s.totals.clicks);
 if(clicksFell||(c==null&&!s?.previous))return `Visits from Google rose ${number(up,1)}% in Google Analytics, so this is fewer clicks from Google search, not fewer visits overall. The two are counted differently.`;
 const dipped=[...new Set(kinds.map(k=>({impressions:'the times your site was shown',position:'the average place',ctr:'the share of showings that got a click'} as Record<string,string>)[k]).filter((x):x is string=>!!x))];
 const clicks=c!=null&&c>=5?`Clicks from Google search rose ${number(c,1)}%`:'Clicks from Google search held steady';
 return `${clicks}, and visits from Google rose ${number(up,1)}% in Google Analytics.${dipped.length?` ${`${dipped.join(' and ')} dipped (clicks did not).`.replace(/^./,m=>m.toUpperCase())}`:' The two tools count differently.'}`;
}
/**
 * FIX 18 R4: what was CHECKED and what comes next, when the data names no cause: never "we do not know yet" with the figures said again. `found` is true when the Why already
 * says where the drop was (a page, a group of searches): then it only says what is looked at next.
 */
export function unknownCause(kinds:readonly DropKind[],found=false):string {
 const part:Partial<Record<DropKind,string>>={clicks:'which pages and searches lost clicks',impressions:'which searches showed your site less',position:'which searches moved down',ctr:'how your most-shown pages appear in Google',visits:'how people reach your site',stayed:'how people use your site',leads:'whether every call and form was counted',leadRate:'whether every call and form was counted',map:'the map results for these searches',mapRank:'the searches that dropped out of the map top 3',rankings:'the searches that moved down',visibility:'the searches behind your visibility score',ai:'the AI answers behind this'};
 const list=[...new Set(kinds.map(k=>part[k]).filter((x):x is string=>!!x))].slice(0,2);
 return `We checked ${list.length?list.join(' and '):'the results behind this'}${found?'':' and found no single change that explains it'}. We will check the same again next month.`;
}
export const CHECK_ONLY='We will check the next results.';
export const WORK=/\b(?:review|improve|update|fix|rewrite|rebuild|add|publish|build|write|compare|prepare)\b/i;
/** The work a promise is about, and the words a Next priority needs to cover it. */
const TOPICS:{when:RegExp;covers:RegExp}[]=[
 {when:/\btitles?\b|\bdescriptions?\b|appear(?:s|ance)? in google|search appearance/i,covers:/\btitles?\b|\bdescriptions?\b|search appearance|metadata|on-?page|optimi[sz]/i},
 {when:/\bmap\b|\bgrid\b/i,covers:/\bmap\b|google (?:business )?profile|listing|citation|review|gbp/i},
 {when:/contact the shop|visitors|\bleads?\b|\bform\b/i,covers:/contact|\bleads?\b|\bform\b|\bcalls?\b|conversion|tracking/i},
];
const STOP=new Set(['review','improve','update','their','these','those','there','which','where','about','google','pages','searches','next','month','shop','your','will','that','this','with','from','have','results','before']);
/** True when a priority says the work a promise makes: by topic, or (no known topic) by sharing a real word. */
export function promiseCovered(sentence:string,priorities:readonly string[]):boolean {
 const topics=TOPICS.filter(t=>t.when.test(sentence));
 if(topics.length)return topics.some(t=>priorities.some(p=>t.covers.test(p)));
 const words=(sentence.toLowerCase().match(/[a-z]{5,}/g)??[]).filter(w=>!STOP.has(w));
 return words.some(w=>priorities.some(p=>p.toLowerCase().includes(w)));
}
/**
 * FIX 18 (batch 8): the promise gate for text the owner wrote ("In November we are improving your wraps and coating pages"). A sentence promises work when it has a verb of work in any
 * form (improving, strengthening, refreshing, checking, adding, building, linking ...). The owner's words are never rewritten: the gate says which line and what to change.
 */
export const PROMISE=/\b(?:improv\w*|strengthen\w*|refresh\w*|updat\w*|rewrit\w*|rebuild\w*|optimi[sz]\w*|expand\w*|fix\w*|add\w*|build\w*|publish\w*|writ\w*|creat\w*|link\w*|compar\w*|prepar\w*|review\w*|check\w*|test\w*|mak(?:e|es|ing)|tun(?:e|ed|ing)|clean\w*)\b/i;
// kinds of work: making what exists better (a page is improved), adding something new (a post, a link), and only looking (check, review, compare)
const EXISTING=/\b(?:improv|strengthen|refresh|updat|rewrit|rebuild|optimi[sz]|expand|fix|tun(?:e|ed|ing)|clean|polish)\w*/i;
const ADDING=/\b(?:add|build|publish|writ|creat|link|list|mak(?:e|es|ing)|post|launch|start|set up)\w*/i;
const OBJECT_STOP=new Set(['that','those','these','this','them','they','their','your','pages','page','november','also','move','next','month','keep','keeps','easier','read','shop','shops','website','google','better','stronger','service','services','help','helps','more','what','fits','fit','shows','show','found','everything','something','every','anything','still']);
const stem=(w:string)=>w.replace(/(?:ies|es|s)$/,'').replace(/ing$/,'');
/**
 * True when Next priorities name the work a promise makes. Known topics (titles, the map, contact and forms) are read as before. Otherwise a priority SENTENCE must be work of the same kind
 * (making an existing page better, adding something new, or looking at it) on the same thing: it shares an object word of the promise ("home", "city", "wraps", "coating", "posts") and,
 * when the promise names no object ("that page"), the objects of the sentences around it. A sentence that only mentions the thing, or does a different kind of work on it (a new post about
 * ceramic coating is not "improving your coating page"), is not the promise.
 */
export function promiseNamed(sentence:string,priorities:readonly string[],around:readonly string[]=[]):boolean {
 const topics=TOPICS.filter(t=>t.when.test(sentence)||/\bforms\b/i.test(sentence)&&t.covers.test('form'));
 if(topics.length)return topics.some(t=>priorities.some(p=>t.covers.test(p)));
 const objects=(text:string)=>[...new Set((text.toLowerCase().replace(/'s\b/g,'s').match(/[a-z]{4,}/g)??[]).filter(w=>!OBJECT_STOP.has(w)&&!PROMISE.test(w)).map(stem))];
 let obj=objects(sentence);
 if(!obj.length)obj=around.flatMap(objects);
 const kind=EXISTING.test(sentence)?EXISTING:ADDING.test(sentence)?ADDING:null;
 const lines=priorities.flatMap(p=>p.split(/(?<=[.!?])\s+/));
 return lines.some(x=>{const low=x.toLowerCase();return (!kind||kind.test(x))&&(obj.length?obj.some(o=>o.length>=3&&low.includes(o)):/\bpages?\b|\bposts?\b|\bsite\b/i.test(x));});
}
/** Sentences of a promise that are not a promise of work stay; a promise of work stays only when the priorities name it (no priorities passed: unchanged). */
function keepPromised(text:string|null|undefined,priorities?:readonly {text:string}[]):string {
 if(!text||!priorities)return text??'';
 const texts=priorities.map(p=>p.text);
 return text.split(/(?<=[.!?])\s+/).filter(x=>!WORK.test(x)||promiseCovered(x,texts)).join(' ');
}
/** The Next priority sentence that is the work for what dropped (by topic), as a plain pointer; '' when no priority is about it. */
export function namedStep(kinds:readonly DropKind[],priorities:readonly string[]):string {
 const topic=(re:RegExp)=>priorities.flatMap(p=>p.split(/(?<=[.!?])\s+/)).find(x=>re.test(x)&&/^(?:Add|Publish|Write|Fix|Use|Improve|Update|Make|Connect|List|Review|Remove|Ask|Show|Prepare|Start|We are|We will)\b/.test(x.trim())&&!/^(?:Google listing and posts|Website technical work|Stronger trust signals)\b/.test(x.trim()));
 const re=kinds.some(k=>k==='map'||k==='mapRank')?/\b(?:listing|map|posts?|categories|services)\b/i:kinds.some(k=>k==='leads'||k==='leadRate')?/\b(?:contact|leads?|form|calls?|listing)\b/i:kinds.includes('ai')?/\bAI\b/i:/\b(?:page|pages|website|blog|titles?|descriptions?|behind-the-scenes|technical|links?)\b/i;
 const step=topic(re);
 return step?`This is in Next priorities: ${step}`:'';
}
function kindAction(kinds:readonly DropKind[]):string {
 if(kinds.includes('ctr'))return 'We will review how your most-shown pages appear in Google (titles and descriptions), so more of the people who see your site click it.';
 if(kinds.includes('map')||kinds.includes('mapRank'))return 'We will check the map results for these searches again next month and review the work aimed at them.';
 if(kinds.includes('rankings'))return 'We will review the pages for the searches that moved down.';
 return CHECK_ONLY;
}
/** Publication evidence wins over the copy approval state. No client-name or month exceptions. */
export function ownerPressStatus(r:ClientReport):{state:'published'|'sent'|'planned';line:string}|null {
 const live=(r.publicationCampaigns??[]).some(c=>c.campaignMonth===r.month && c.placements.length>0);
 if(live)return {state:'published',line:'Your press release is published. It is indexed in Google, Google News, Bing and Yahoo.'};
 if(r.pr?.releases.some(p=>p.status==='sent'||p.status==='published'))return {state:'sent',line:'Your press release has been sent for publication.'};
 return null;
}
/**
 * Explain where a drop in clicks happened, without claiming an unobserved external cause. Only when clicks actually fell: a month where clicks rose has no drop to
 * explain here, and a segment that GREW is never offered as the reason (Fix 14 item 2). Empty `why` means there is nothing to say about clicks.
 */
/** The Top searches table's own cut and filter: the month's searches by clicks, the first TOP_SEARCHES, then no search-operator rows (site:, inurl: ...) and no far-away searches. */
export const TOP_SEARCHES=10;
const OPERATOR_QUERY=/^\s*(?:site|inurl|intitle|intext|cache|related|link|filetype):/i;
const shownQuery=(r:ClientReport)=>{const areas=reportAreas(r);return (q:{query:string})=>!OPERATOR_QUERY.test(q.query)&&queryInArea(q.query,areas,r.client.knownQueryAreas);};
export const topQueryRows=<T extends {query:string;clicks:number;impressions:number}>(r:ClientReport,rows:readonly T[]):T[]=>[...rows].sort((a,b)=>b.clicks-a.clicks||b.impressions-a.impressions).slice(0,TOP_SEARCHES).filter(shownQuery(r));
/** The rows the page prints in Top searches that found you: the same cut of the month's rows (the saved top searches when the report has no rows). */
export const printedQueries=(r:ClientReport):QueryRow[]=>(r.search?.queryRows?.length?topQueryRows(r,r.search.queryRows):(r.search?.topQueries??[]).filter(shownQuery(r))) as QueryRow[];
export function searchDecline(r:ClientReport):{why:string;action:string} {
 const s=r.search, parts:string[]=[];
 // FIX 17 stage 4: a fall of under 5% and under 10 clicks held steady: there is no drop to explain.
 const clicksFell=!!s?.previous&&s.totals.clicks<s.previous.clicks&&!heldSteady(s.previous.clicks,s.totals.clicks);
 const nowPages=new Map((s?.pageRows??[]).map(p=>[canonicalPage(p.page),p.clicks]));
 const changes=s?.previousPageRows?.map(p=>({page:p.page,lost:p.clicks-(nowPages.get(canonicalPage(p.page))??0)}))??s?.watch.pages??[];
 const loss=clicksFell?changes.filter(p=>p.lost>0).sort((a,b)=>b.lost-a.lost)[0]:undefined;
 if(s?.previous && clicksFell && loss){
  const drop=s.previous.clicks-s.totals.clicks, name=pageName(loss.page,{your:true});
  // "Most of the drop" only when that page's loss is a share of the whole drop: a page that lost more than the site did was made up for by others.
  parts.push(loss.lost>drop?`${name[0].toUpperCase()+name.slice(1)} lost ${number(loss.lost)} clicks, more than the ${number(drop)} the whole site lost, because other pages gained.`:`${loss.lost>=drop/2?'Most of the drop was on':'The largest page drop was on'} ${name}.`);
 }
 if(clicksFell && s?.previousQueryRows?.length && s.queryRows?.length){
  const known=(q:QueryRow)=>q.branded || q.brandClass==='brand' || q.brandClass==='non-brand';
  const brand=(q:QueryRow)=>q.branded || q.brandClass==='brand';
  // FIX 19 item 2 (R4): the split is computed from the rows the Top searches table PRINTS (each month's top searches by clicks, the table's own cut and filter), with the table's own
  // brand/service class. A split that cannot be read off those rows (a row with no class, so the reader sees it as services) is not said at all.
  const nowRows=printedQueries(r),prevRows=topQueryRows(r,s.previousQueryRows!);
  const allKnown=[...nowRows,...prevRows].every(known);
  const sum=(rows:QueryRow[],b:boolean)=>rows.filter(q=>!!brand(q)===b).reduce((n,q)=>n+q.clicks,0);
  const segs=[true,false].map(b=>({b,before:sum(prevRows,b),now:sum(nowRows,b),label:b?"Searches for your shop's name":"Searches for your services"})).filter(x=>x.before||x.now);
  const total=s.previous!.clicks-s.totals.clicks;
  // FIX 18 R4: the segments are only said when they can be the site's own clicks: a segment bigger than the site in either month is a different count (Alta Mere's "61 to 27").
  // Search Console lists the searches by name for only part of the clicks, so a split of the listed searches is only a comparison when both months list about the same share
  // (at least 30%, within 10 points of each other). Otherwise it compares two different samples and is not said.
  const listed=(rows:QueryRow[])=>rows.reduce((n,q)=>n+q.clicks,0);
  const covNow=s.totals.clicks?listed(nowRows)/s.totals.clicks:0,covPrev=s.previous!.clicks?listed(prevRows)/s.previous!.clicks:0;
  const sameSample=allKnown&&covNow>=.3&&covPrev>=.3&&Math.abs(covNow-covPrev)<=.1;
  const sane=sameSample&&segs.every(x=>x.before<=s.previous!.clicks&&x.now<=s.totals.clicks);
  // Parts never add up to more than the whole: when one segment lost more than the site did (the other grew), both are said and the net is said (Fick's: name searches -13, total -4).
  const over=sane&&segs.some(x=>x.before-x.now>total);
  let partsLost=0,partsSaid=0;
  for(const x of sane?segs:[]){
   if(Math.abs(x.now-x.before)<=Math.max(1,x.before*.1))parts.push(`${x.label} held steady.`);
   else if(x.now<x.before){parts.push(`${x.label} fell from ${number(x.before)} to ${number(x.now)} clicks.`);partsLost+=x.before-x.now;partsSaid++;}
   else if(over){parts.push(`${x.label} rose from ${number(x.before)} to ${number(x.now)} clicks.`);partsLost+=x.before-x.now;partsSaid++;}
   // otherwise a segment that grew is not the reason for a drop: it is left out.
  }
  if(sane&&partsSaid>0)parts.push("These count each month's top searches (this month's are in the Top searches table); they are not all of your clicks.");
  // "Together" is the sum of the parts just said (Eclipse Auto Pros: 57 to 35 is 22, not the site's 18); the site's own change follows when it differs
  if(over&&partsSaid>=2)parts.push(`Together those two lost ${number(partsLost)} clicks${partsLost===total?'':`; the whole site lost ${number(total)} because other searches gained ${number(partsLost-total)}`}.`);
  else if(over&&partsSaid===1&&partsLost>total)parts.push(`That is ${number(partsLost)} clicks, more than the ${number(total)} the whole site lost, because other searches gained ${number(partsLost-total)}.`);
 }
 return {why:parts.join(' '),action:loss?`We will review ${pageName(loss.page,{your:true})}, how it appears in Google and the searches that lost clicks.`:'We will compare the affected searches and pages again next month.'};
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
