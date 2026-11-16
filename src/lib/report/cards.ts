import {internalWording} from './clientCopy.ts';
import { packagePlan, packageAllowsWebsite } from '../packages/model.ts';
import { mapsOnlyNextText } from '../packages/report.ts';
import { priorityGroupCards } from './priorityGroups.ts';
import { comparableScans } from "./gridPicture.ts";
import type { ClientReport } from "./monthly.ts";
import type { ReportCards, DropCard, WinCard } from "./custom.ts";
import {formatNumber} from './formatNumber.ts';
import {mapTop3Reading} from './mapDefinition.ts';

/** The counts a small move of is "held steady": clicks, times shown, visits and leads. */
const COUNT_LABELS = new Set(["Clicks from Google", "Times shown in Google", "Visits from Google", "Leads from Google"]);
/** Under 5% and under 10 of the count: the number held steady, not a rise or a dip. */
export const heldSteady = (before: number, now: number): boolean => Math.abs(now - before) <= 2 || Math.abs(now - before) / Math.max(Math.abs(before), 1) < 0.05;
const pct = (n: number) => `${formatNumber(Math.round(Math.abs(n) * 10) / 10,1)}%`;
/** Every comparison printed by the new layout has an honest, non-causal read. */
export function autoCards(r: ClientReport): Required<ReportCards> {
  const wins: WinCard[] = [], drops: DropCard[] = [];
  const gone = new Set([...(r.hidden ?? []), ...(r.custom?.hidden ?? [])]);
  const compare = (section: string, label: string, now: number | null | undefined, before: number | null | undefined, lower = false, unit = "", measuredChange?: number | null) => {
    if (gone.has(section) || now == null || before == null) return;
    const delta = measuredChange ?? (now - before);
    // A smaller underlying change must not produce identical displayed percentages.
    if (delta === 0 || (unit === "%" && now === before)) return;
    // FIX 17 stage 4: a point or less is not a dip (or a gain); a count that moved by under 5% and under 10 is "held steady" (Precision: clicks 137 to 136).
    // FIX 18 R4: a few points, a place or two tenths of a place, or a couple of leads is not a dip (2 to 3 points, 0.1 to 0.6 places, 1 lead)
    if (unit === "%" && Math.abs(now - before) <= 3) return;
    if (label === "Search visibility" && Math.abs(now - before) <= 3) return;
    if (lower && Math.abs(measuredChange ?? delta) < 1) return;
    if (COUNT_LABELS.has(label) && heldSteady(before, now)) return;
    const better = lower ? delta < 0 : delta > 0;
    const shownNow=formatNumber(now,1),shownBefore=formatNumber(before,1);
    const title = measuredChange == null || unit === "%" ? `${label}: ${shownNow}${unit}, from ${shownBefore}${unit}` : `${label}: ${shownNow}${unit}, ${lower ? `${formatNumber(Math.abs(measuredChange),1)} places ${measuredChange > 0 ? "worse" : "better"} than before` : `down ${pct(measuredChange)}`}`;
    if (better && (section === "ai" || label === "Clicks from Google")) wins.push({number:section === "ai" ? `${shownBefore} to ${shownNow}` : measuredChange == null ? before ? pct((now - before) / before * 100) : shownNow : pct(measuredChange),title:label,sentence:section === "search" ? `${shownNow}${unit} this month. The change is shown in What Google sent you.` : `${shownNow}${unit} this month, from ${shownBefore}${unit} before.`});
    else if (!better) drops.push({title,why:"These readings do not tell us why this changed.",whatWeDo:"We will check the next reading and review the related work."});
  };
  const s = r.search;
  if (s) for (const [key,label,lower] of [["clicks","Clicks from Google",false],["impressions","Times shown in Google",false],["ctr","Shown and clicked",false],["position","Average place on Google",true]] as const) {
    const scale = key === "ctr" ? 100 : 1;
    const round = (v: number | null | undefined) => v == null ? v : Math.round(v * scale * 10) / 10;
    compare("search",label,round(s.totals[key]),round(s.previous?.[key]),lower,key === "ctr" ? "%" : "",s.vsPrevious?.[key]);
  }
  const a = r.analytics;
  if (a) for (const [key,label] of [["visits","Visits from Google"],["stayed","Stayed and looked around"],["leads","Leads from Google"],["leadRate","Leads per visit"]] as const) { const scale = ["stayed","leadRate"].includes(key) ? 100 : 1; const f = a[key]; compare("analytics",label,f ? Math.round(f.now*scale*(key==="stayed"?1:10))/(key==="stayed"?1:10) : null,f?.prev == null ? null : Math.round(f.prev*scale*(key==="stayed"?1:10))/(key==="stayed"?1:10),false,scale===100 ? "%" : "",f?.changePct); }
  const rank = r.rankings;
  if (rank) {
    // FIX 19b: the card and the headline count page 1 over every search with a Google reading (googlePage1Now). When this line counts only the searches read at BOTH times, it says so, so 25 and 14 are never two answers to one question (SpeedEFX).
    // FIX 20 item 4: "both months" only when the starting readings are from an earlier month; a starting-month report compares readings from the report month itself (SpeedEFX: 29 and 31 Oct).
    const monthOf=(t:number|string|null|undefined)=>t==null?"":new Date(t).toLocaleDateString("en-CA",{timeZone:rank.zone??"America/Los_Angeles"}).slice(0,7);
    const startMonths=rank.keywords.filter(k=>k.comparable&&k.startAt).map(k=>monthOf(k.startAt));
    const earlierMonth=!startMonths.length||startMonths.some(m=>m&&m<r.month);
    const p1Both=rank.summary.comparable??0,p1Same=rank.summary.googlePage1ComparableNow==null||rank.summary.googlePage1ComparableNow===rank.summary.googlePage1Now;
    compare("rankings",p1Same||!p1Both?"Page 1 on Google":`Page 1 on Google (of the ${p1Both} searches ${earlierMonth?"checked both months":"read at both times"})`,rank.summary.googlePage1ComparableNow ?? rank.summary.googlePage1Now,rank.summary.comparable ? rank.summary.googlePage1Start : null);
    compare("rankings","Top 3 on Google",rank.summary.googleTop3ComparableNow ?? rank.summary.googleTop3Now,rank.summary.comparable ? rank.summary.googleTop3Start : null);
    // FIX 17 stage 3: one definition of "top 3 on the Google map" (mapDefinition.ts). When every search with a map reading was also read at the start, N is the headline's and the
    // card's N; when only some were, the card says how many searches the comparison is over, so it is never read as the same number.
    const mapNow=mapTop3Reading(rank),both=rank.summary.mapComparable??0;
    const sameCohort=!!mapNow&&mapNow.of===both&&rank.summary.mapTop3ComparableNow===mapNow.now;
    compare("rankings",sameCohort||!both?"Top 3 on the Google map":`Top 3 on the Google map (of the ${both} searches read at both times)`,rank.summary.mapTop3ComparableNow,rank.summary.mapComparable ? rank.summary.mapTop3Start : null);
  }
  for (const picture of r.local?.grid?.pictures??[]) if (picture.now.day.slice(0,7)<=r.month && comparableScans(picture.before,picture.now)) compare("mapGrid",`${picture.keyword}, map top 3`,picture.now.shareTop3,picture.before.shareTop3,false,"%");
  const m = r.marketShare;
  if (m) {
    compare("marketShare","Search visibility",m.overall.share,m.overall.was);
  }
  if (r.ai) for (const p of r.ai.platforms.filter(p=>p.named.of>=10 && (p.namedBefore?.of??0)>=10 && p.changePoints!=null)) compare("ai",`${p.label} answers naming you`,p.named.hits,p.namedBefore?.hits);
  if (!gone.has("ai")) for (const question of r.ai?.lost ?? []) drops.push({title:`No longer named: ${question.prompt}`,why:"AI answers can change between checks. The cause is not recorded.",whatWeDo:"We will check this question again and review the related page."});
  const items = r.next.items.slice(0,3);
  const priorities = (r.next.groups?.length===3 ? priorityGroupCards(r.next.groups,r.next.month) : undefined) ?? flatPriorities(items,r.next.monthLabel);
  return {wins:wins.slice(0,3),drops,priorities};
}
/**
 * A plan with no groups (a package plan only) as cards in the usual plain "area. step." style: the steps of one area are ONE card, the same step is said once, and the agency's own
 * terms ("Foundation: 1 per month") never reach the card (FIX 18 batch 9).
 */
const AREA:[RegExp,string][]=[
 [/^(?:blog|location-page|content|page)\b/,'New website content'],
 [/^gmb\b|^listing\b|^google-profile\b/,'Google listing and posts'],
 [/^(?:schema|technical|canonical|indexing|sitemap|speed|redirect)/,'Website technical work'],
 [/^(?:citation|cloud-links|links?)\b/,'Stronger trust signals for your shop'],
];
export function flatPriorities(items:readonly {title:string;why?:string;kind?:string}[],monthLabel:string):{text:string;date:string}[]{
 const cards:{area:string|null;lines:string[]}[]=[];
 const seen=new Set<string>();
 for(const p of items){
  const why=p.why?.startsWith('Carried from the saved report priority')||(p.why&&internalWording(p.why))?'':p.why?.startsWith('Keep the listing accurate for')?'Keep the listing accurate for your confirmed services. Existing categories stay unchanged until you decide.':p.why??'';
  const line=`${p.title}${why?` ${why}`:""}`.trim(),key=line.toLowerCase().replace(/[^a-z0-9]+/g,'');
  if(!key||seen.has(key))continue;
  seen.add(key);
  const area=AREA.find(([re])=>re.test(p.kind??''))?.[1]??null;
  const card=area?cards.find(c=>c.area===area):undefined;
  if(card)card.lines.push(line);else cards.push({area,lines:[line]});
 }
 return cards.slice(0,3).map(c=>({text:`${c.area?`${c.area}. `:''}${c.lines.join(' ')}`,date:`In ${monthLabel}`}));
}
export function resolvedCards(r: ClientReport): Required<ReportCards> {
  const auto = autoCards(r);
  const drops=(r.custom?.drops ?? auto.drops).filter(d=>{
    // a card that says a percent moved by a point or less (or not at all) is not a dip, whoever wrote it (FIX 17 stage 4/6)
    const small=/^(.+?):\s*([\d,.]+)%, from ([\d,.]+)%\s*$/.exec(d.title);
    return !small || Math.abs(Number(small[2].replaceAll(',',''))-Number(small[3].replaceAll(',','')))>3;
  }).map(d=>{
    // Owner card source stays intact. Format only the numeric part of known result comparisons.
    const comparison=/^((?:Clicks from Google|Times shown in Google|Visits from Google|Leads from Google|Page 1 on Google|Top 3 on Google|Top 3 on the Google map):\s*)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(.*)$/.exec(d.title);
    return comparison?{...d,title:comparison[1]+formatNumber(Number(comparison[2].replaceAll(',','')),1)+comparison[3]}:d;
  });
  const pkg=r.nextClientPackage??r.clientPackage;
  let priorities=r.custom?.priorities ?? auto.priorities;
  if(pkg && !packageAllowsWebsite(pkg))priorities=priorities.map(p=>({...p,text:mapsOnlyNextText(p.text)})).filter(p=>p.text);
  if(pkg?.state==='set' && pkg.effective) {
    const drafts=packagePlan(pkg,r.next.month).drafts;
    const content=drafts.filter(d=>d.key==='blogs'||d.key==='locationPages');
    // the package's content work is added only where the priorities do not already say it (a plan whose items are the package's own blog and page says it already)
    const says=(key:string)=>priorities.some(p=>p.text.split(/(?<=[.!?])\s+/).some(x=>key==='blogs'?/\b(?:write|prepare|publish)\b[^.]*\bblog/i.test(x):/\b(?:add|write|prepare)\b[^.]*(?:location pages?|\bpages? for a nearby area)/i.test(x)));
    const missing=content.filter(d=>!says(d.key));
    if(missing.length){
      const names=missing.map(d=>d.key==='blogs'?(d.quantity===1?'a new blog post':'new blog posts'):(d.quantity===1?'a page for a nearby area you serve':'pages for nearby areas you serve'));
      const text=`Write ${names.join(' and ')} for your website.`;
      if(!priorities.some(p=>p.text.includes(text))){
        const site=priorities.findIndex(p=>/\b(?:website|web pages?|blogs?|schema|technical|location pages?)\b/i.test(p.text));
        if(site>=0)priorities=priorities.map((p,i)=>i===site?{...p,text:`${p.text} ${text}`} : p);
        else if(priorities.length<3)priorities=[...priorities,{text,date:`In ${r.next.monthLabel}`}];
        else priorities=priorities.map((p,i)=>i===1?{...p,text:`${p.text} ${text}`} : p);
      }
    }
  }
  return {wins:r.custom?.wins ?? auto.wins,drops,priorities};
}
