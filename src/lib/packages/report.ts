import type {ClientReport} from '../report/monthly.ts';
import {SECTION_IDS} from '../report/custom.ts';
import {packageAllows,packageAllowsWebsite,isWebsiteKind,type ClientPackage} from './model.ts';
import {withoutAi} from '../report/aiOff.ts';
import {sayWeReplied,withoutSentences} from '../report/neverEmpty.ts';

/** Identify website work only in the next plan, never in historical results. */
export const websiteWorkText = (s:string):boolean => /\b(?:website|web\s*site|webpages?|web pages?|service pages?|location pages?|landing pages?|home pages?|page (?:fixes|improvements|optimizations?|updates)|headings?|blogs?|articles?|on[- ]page|technical seo|schema|sitemap|canonical|indexing|redirects?|site speed|page titles?|title tags?|meta descriptions?|website copy)\b/i.test(s);
/** Remove only sentences describing website work, retaining other saved words. */
export const mapsOnlyNextText = (s:string):string => s.split(/(?<=[.!?])\s+|\n+/).filter(part=>!websiteWorkText(part)&&/\b(?:listing|business profile|google profile|maps?|local area report|profile backlinks?)\b/i.test(part)).join(' ').trim();
/**
 * The agency never replies to Google reviews; only the shop owner does (Kalraj, 2026-11-13, Fix 13). The report may show the owner's reply numbers, but no work line,
 * priority, win, headline or note may say or suggest that WE replied or will reply. Pure: the stored report is not changed.
 */
export function withoutOurReplies(r:ClientReport):ClientReport {
 const says=(x:{title?:string;text?:string;line?:string;why?:string;sentence?:string;number?:string;clientLine?:string;whatWeDo?:string}|string)=>typeof x==='string'?sayWeReplied(x):sayWeReplied(`${x.title??''} ${x.text??''} ${x.line??''} ${x.why??''} ${x.sentence??''} ${x.number??''} ${x.clientLine??''} ${x.whatWeDo??''}`);
 const any=(xs:readonly unknown[]|undefined)=>!!xs?.some(x=>says(x as never));
 const c=r.custom;
 const hit=any(r.headline)||any(r.builtHeadline)||any(r.workGroups?.flatMap(g=>g.items))||any(r.didItWork)||any(r.market)||any(r.next.items)||any(r.next.backlog)||any(r.next.groups?.flatMap(g=>g.items))||any(c?.wins)||any(c?.drops)||any(c?.priorities)||any(c?.extraWork);
 if(!hit)return r;
 const ok=<T,>(xs:T[]|undefined):T[]|undefined=>xs?.filter(x=>!says(x as never));
 return {...r,
  headline:r.headline.map(l=>withoutSentences(l,sayWeReplied)).filter(Boolean),...(r.builtHeadline?{builtHeadline:r.builtHeadline.map(l=>withoutSentences(l,sayWeReplied)).filter(Boolean)}:{}),
  workGroups:(r.workGroups??[]).map(g=>({...g,items:g.items.filter(w=>!says(w as never))})).filter(g=>g.items.length),
  didItWork:ok(r.didItWork)??[],market:ok(r.market)??[],
  next:{...r.next,items:ok(r.next.items)??[],...(r.next.backlog?{backlog:ok(r.next.backlog)}:{}),...(r.next.groups?{groups:r.next.groups.map(g=>({...g,items:g.items.filter(w=>!says(w as never))})).filter(g=>g.items.length)}:{})},
  ...(c?{custom:{...c,...(c.wins?{wins:ok(c.wins)}:{}),...(c.drops?{drops:ok(c.drops)}:{}),...(c.priorities?{priorities:ok(c.priorities)}:{}),...(c.extraWork?{extraWork:ok(c.extraWork)}:{})}}:{})};
}
/** Current contract controls presentation; saved owner plans and completed facts remain intact. */
export function packageReport(input:ClientReport):ClientReport {
 // The AI rule holds for the month's own package from the day it is assigned, even before its start date (Kalraj, 2026-11-13). Every other rule below waits for the start date.
 const r=withoutOurReplies(withoutAi(input));
 const p=r.clientPackage,n=r.nextClientPackage??p;
 if(p?.state!=='set'&&n?.state!=='set')return r;
 const terms=p?.state==='set'?p.effective:null;
 const allowed=terms?.reportSections??(terms?.reportType==='short'?['overview','onpageWork','baselineSetup','wins','honest','next']:null);
 const hidden=allowed?SECTION_IDS.filter(s=>s!=='honest'&&s!=='platformCards'&&!allowed.includes(s)):[];
 const custom={order:[],hidden:[],blocks:[],notes:{},charts:{donut:true,bars:true},...r.custom};
 custom.hidden=[...new Set([...(custom.hidden??[]),...hidden])];
 custom.blocks=custom.blocks.filter(b=>!allowed||allowed.includes(b.after)||b.after==='short');
 custom.kpis=custom.kpis?.filter(k=>!allowed||allowed.includes(k.after)||k.after==='short');
 const mapsOnly=!!n&&!packageAllowsWebsite(n);
 if(mapsOnly){
  if(custom.priorities)custom.priorities=custom.priorities.map(card=>({...card,text:mapsOnlyNextText(card.text)})).filter(card=>card.text);
  custom.blocks=custom.blocks.map(b=>b.after==='next'?{...b,title:websiteWorkText(b.title)?'Next priorities':b.title,text:mapsOnlyNextText(b.text),...(b.html&&websiteWorkText(b.html)?{html:undefined}:{})}:b).filter(b=>b.after!=='next'||b.text||b.html);
  if(custom.notes.next)custom.notes={...custom.notes,next:mapsOnlyNextText(custom.notes.next)};
  if(custom.selection?.next?.text?.intro)custom.selection={...custom.selection,next:{...custom.selection.next,text:{...custom.selection.next.text,intro:mapsOnlyNextText(custom.selection.next.text.intro)}}};
  for(const field of ['content','clientContent','draftContent'] as const)if(custom[field])custom[field]=Object.fromEntries(Object.entries(custom[field]!).map(([id,edit])=>[id,/^next(?:\/|$)/.test(id)&&edit.text!==undefined?{...edit,text:mapsOnlyNextText(edit.text)}:edit]));
 }
 const kinds=new Map((r.next.groups??[]).flatMap(g=>g.items.map(w=>[w.id,w.kind] as const)));
 const filter=(w:{id?:string;title:string;kind?:string})=>{
  const kind=w.kind??(w.id?kinds.get(w.id):undefined);
  if(n&&kind&&!packageAllows(kind,n as ClientPackage))return false;
  if(!mapsOnly)return true;
  if(websiteWorkText(w.title))return false;
  // An untyped legacy line may name a URL or a service without saying website.
  // Keep only lines clearly about the profile, Maps or profile backlinks.
  return !!kind||/\b(?:google (?:business )?(?:profile|listing|maps)|business profile|maps|map results|backlinks? to (?:the |your )?(?:google )?(?:business )?profile)\b/i.test(w.title);
 };
 // Google Maps only: the lines of finished website work leave "Progress We Made For You" too, from the package's start date on (this month's own package, never the next month's).
 const mapsOnlyNow=p?.state==='set'&&!packageAllowsWebsite(p);
 const doneWebsite=(w:{kind?:string;line:string})=>w.kind?isWebsiteKind(w.kind):websiteWorkText(w.line);
 const workGroups=mapsOnlyNow?r.workGroups.map(g=>({...g,items:g.items.filter(w=>!doneWebsite(w))})).filter(g=>g.items.length):r.workGroups;
 if(mapsOnlyNow&&custom.extraWork)custom.extraWork=custom.extraWork.filter(x=>!websiteWorkText(x.text));
 const nextItems=r.next.items.filter(filter);
 // A qualitative monthly obligation is a proposal, not a saved or completed task.
 if(mapsOnly&&n?.effective?.monthlyGbpOptimization===true&&!nextItems.length&&!custom.priorities?.length){
  custom.priorities=[{text:'Proposed: Review and optimize your Google Business Profile.',date:`In ${r.next.monthLabel}`}];
 }
 return {...r,workGroups,hidden:[...new Set([...(r.hidden??[]),...hidden])],custom,next:{...r.next,items:nextItems,backlog:r.next.backlog?.filter(filter),groups:r.next.groups?.map(g=>({...g,items:g.items.filter(filter)})).filter(g=>g.items.length)}};
}
