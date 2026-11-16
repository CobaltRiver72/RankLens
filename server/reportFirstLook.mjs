// First saved readings only: no fetching, scheduling, or provider calls.
import {eligibleChecks} from '../src/lib/rank/checkEligibility.ts';
import {googlePosition,mapPosition} from '../src/lib/report/rankings.ts';
import {clientIdentity} from './reportData.mjs';
import {platformOf} from '../src/lib/ai/platforms.ts';
const day=at=>new Date(at).toLocaleDateString('en-CA',{timeZone:'America/Los_Angeles'});
export function firstRankLook(store,project,tracked,month,devices=['mobile']){
 const lateOctober=month==='2026-10'&&['Eclipse Auto Pros','Eco Wash Hawaii','Portland Window Tinting ENM'].includes(project.name);
 const only=checks=>eligibleChecks(checks,project,tracked).filter(c=>devices.includes(c.device??'desktop')&&(!lateOctober||day(c.checkedAt).slice(0,7)>month)).sort((a,b)=>a.checkedAt-b.checkedAt);
 const inUse=(c)=>c.asideAt==null; // FIX 21 item 4: a check set aside as broken is never read
 const rawOrganic=store.checksBetween(project.id,{from:0,items:100,kind:'organic'}).filter(inUse),rawMaps=store.checksBetween(project.id,{from:0,items:100,kind:'maps'}).filter(inUse);
 // The history API caps very large accounts. A truncated history cannot establish a first date.
 if(rawOrganic.length>=5000||rawMaps.length>=5000)return null;
 const organic=only(rawOrganic),maps=only(rawMaps);
 const firstAt=Math.min(...[...organic,...maps].map(c=>c.checkedAt));
 if(!Number.isFinite(firstAt)||day(firstAt).slice(0,7)<=month)return null;
 const identity=clientIdentity(store,project),rows=new Map();
 for(const [place,checks] of [['google',organic],['map',maps]])for(const c of checks){const k=c.keyword.toLowerCase()+'|'+String(c.location??'').toLowerCase(),row=rows.get(k)??{keyword:c.keyword,location:c.location};if(row[place])continue;row[place]={rank:place==='google'?googlePosition(c.items,identity.domain):mapPosition(c.items,identity),depth:c.depth,at:c.checkedAt};rows.set(k,row);}
 const money=new Set(tracked.filter(k=>k.tier==='money').map(k=>k.query.toLowerCase()));
 const score=r=>Math.min(r.google?.rank??Infinity,r.map?.rank??Infinity);
 const ordered=[...rows.values()].sort((a,b)=>Number(money.has(b.keyword.toLowerCase()))-Number(money.has(a.keyword.toLowerCase()))||score(a)-score(b)||a.keyword.localeCompare(b.keyword));
 const bestGoogle=ordered.filter(r=>r.google?.rank!=null).sort((a,b)=>a.google.rank-b.google.rank)[0],bestMap=ordered.filter(r=>r.map?.rank!=null).sort((a,b)=>a.map.rank-b.map.rank)[0];
 const ranks=[...new Set([bestGoogle,bestMap,...ordered].filter(Boolean))].slice(0,5);
 return {firstAt,searches:tracked.filter(k=>k.status!=='retired'&&k.track!==false).length,ranks,ai:[]};
}
export function firstAiLook(rows){
 const good=[...new Map(rows.filter(r=>!['failed','error','queued','posted','unread','no-answer'].includes(r.status)&&Number.isFinite(r.at)).map(r=>[r.id,r])).values()].sort((a,b)=>a.at-b.at),cycles=new Map(),groups=new Map();
 for(const r of good){if(!cycles.has(r.platform))cycles.set(r.platform,{cycle:r.cycleAt,day:day(r.at)});const first=cycles.get(r.platform);if(r.cycleAt!==first.cycle||day(r.at)!==first.day)continue;const id=r.platform+'|'+day(r.at),g=groups.get(id)??{label:platformOf(r.platform)?.label??r.platform,hits:0,of:0,at:r.at};g.of++;if(r.mentioned)g.hits++;groups.set(id,g);}
 return [...groups.values()];
}
