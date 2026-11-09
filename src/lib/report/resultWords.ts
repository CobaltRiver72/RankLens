import { MIN_AI_READINGS } from '../ai/sample.ts';
import { businessLabel } from '../market/businessLabel.ts';
import { canonicalService } from '../market/markets.ts';
import { coreService } from '../engine/enrich.ts';
import type { Measurement } from './measurement.ts';
import type { MarketShareBlock, MarketShareRow } from './marketShare.ts';
import type { ClientReport } from './monthly.ts';

// Presentation only. Ranks, searches, dates, samples and method stay in the model.
export const EARLY_WORDS = 'Too early to tell. We are checking this every month.';
export function rankWords(place:'organic'|'mapPack', rank:number|null, topic:string, checked=true):string {
  if(!checked || (rank!==null&&(!Number.isFinite(rank)||rank<1)))return EARLY_WORDS;
  if(place==='mapPack') {
    if(rank===1)return `You are the top shop on the Google map for ${topic}.`;
    if(rank!==null&&rank<=3)return `You are in the top three on the Google map for ${topic}.`;
    if(rank!==null&&rank<=20)return `You show up on the Google map for ${topic}, just outside the top three. We are working to move you up.`;
    return `You are not showing on the Google map for ${topic} yet. This is a focus area.`;
  }
  if(rank!==null&&rank<=3)return `You show up near the top of Google for ${topic}.`;
  if(rank!==null&&rank<=10)return `You are on the first page of Google for ${topic}.`;
  if(rank!==null&&rank<=20)return `You are close to the first page of Google for ${topic}.`;
  return `You are not on Google's first pages for ${topic} yet. We are building this up.`;
}
export function aiWords(rate:{hits:number;of:number},topic?:string,sufficient=rate.of>=MIN_AI_READINGS,tool='AI tools like ChatGPT'):string {
  if(!sufficient || rate.of<MIN_AI_READINGS)return EARLY_WORDS;
  const plural=/^AI tools|answers$/i.test(tool);
  return rate.hits>0?`${tool} ${plural?'mention':'mentions'} your shop${topic?` for ${topic}`:''}.`:`${tool} ${plural?'do':'does'} not mention your shop${topic?` for ${topic}`:''} yet.`;
}
/** Accept only a saved shop name, never turn a domain into an invented name. */
export function competingShop(raw:unknown):string|null {
  const name=businessLabel(raw);
  if(!name || /(?:https?:|www\.|\b[a-z0-9-]+\.[a-z]{2,}(?:\b|\/))/i.test(name))return null;
  if(/^(?:ceramic\s*pro|xpel|stek|suntek|llumar|3m|gtechniq|gyeon|yelp|yahoo|google|facebook|yellow\s*pages)(?:\s+(?:usa|official|inc\.?|llc))?$/i.test(name))return null;
  return name;
}
export function topicLabel(query:string,areas:readonly string[]=[],services:readonly string[]=[]):string {
  const label=canonicalService(coreService(query,[...areas]),undefined,{contain:true,extra:services});
  return label.replace(/\bPPF\b/g,'paint protection film').replace(/\bnear me\b/gi,'near your shop').replace(/^./,c=>c.toUpperCase());
}
export function marketReading(cell:MarketShareRow|undefined):{rank:number|null;checked:boolean} {
  const n=/^#(\d+)\b/.exec(cell?.now??'');
  const outside=/^not in the top (\d+)\b/i.exec(cell?.now??'');
  return {rank:n?Number(n[1]):null,checked:!!n||!!outside&&Number(outside[1])>=20};
}
export function marketWords(cell:MarketShareRow|undefined,topic:string):string {
  if(cell?.place==='ai') {
    const rate=/named in (\d+) of (\d+)/i.exec(cell.now);
    return rate?aiWords({hits:Number(rate[1]),of:Number(rate[2])},topic,!/too few/i.test(cell.now)&&Number(rate[2])>=MIN_AI_READINGS):EARLY_WORDS;
  }
  const reading=marketReading(cell);
  return rankWords(cell?.place==='mapPack'?'mapPack':'organic',reading.rank,topic,reading.checked);
}
export function marketWin(m:MarketShareBlock):number {
  return Math.max(...m.rows.map(cell=>{
    if(cell.place==='ai'){const n=/named in (\d+) of (\d+)/i.exec(cell.now);return n&&Number(n[1])>0&&Number(n[2])>=MIN_AI_READINGS?1:0;}
    const {rank,checked}=marketReading(cell);return checked&&rank!==null?(cell.place==='mapPack'?(rank===1?5:rank<=3?4:0):cell.place==='organic'?(rank<=3?3:rank<=10?2:0):0):0;
  }),0);
}
export function coreResult(service:NonNullable<ClientReport['setup']>['services'][number],r:ClientReport):{text:string;win:number} {
  const key=(s:string)=>canonicalService(s.split(/ in /i)[0]).toLowerCase();
  const markets=(r.marketShare?.markets??[]).filter(m=>key(m.title)===key(service.name)).sort((a,b)=>marketWin(b)-marketWin(a));
  const best=markets[0];
  const accepted=new Set([service.query,...(service.queries??[])].filter(Boolean).map(q=>q!.toLowerCase()));
  const rows=(r.rankings?.keywords??[]).filter(k=>accepted.has(k.keyword.toLowerCase()));
  const eligible=(place:'google'|'map')=>rows.filter(k=>{
    const m=k.measurements?.[place];return m?m.state==='measured'||m.state==='checked-not-found':(place==='google'?k.computerRead:k.mapRead)!==false;
  });
  const maps=eligible('map'),googles=eligible('google');
  const map=Math.min(...maps.map(k=>k.map.end??Infinity)),google=Math.min(...googles.map(k=>k.google.end??Infinity));
  const useMap=map<=3||(!(google<=10)&&maps.length>0),rank=useMap?map:google,checked=useMap?maps.length>0:googles.length>0;
  const win=Number.isFinite(rank)?useMap?(rank===1?5:rank<=3?4:0):(rank<=3?3:rank<=10?2:0):0;
  if(best && (marketWin(best)>=win) && best.rows.some(c=>marketReading(c).checked)) {
    const google=best.rows.find(c=>c.place==='organic'),map=best.rows.find(c=>c.place==='mapPack');
    const mr=marketReading(map),gr=marketReading(google),topic=best.title.replace(/\bPPF\b/g,'paint protection film');
    const parts=mr.checked&&mr.rank!==null&&mr.rank<=3?[marketWords(map,topic),...(gr.checked&&gr.rank!==null&&gr.rank<=10?[marketWords(google,topic)]:[])]:[gr.checked&&gr.rank!==null&&gr.rank<=10?marketWords(google,topic):mr.checked?marketWords(map,topic):marketWords(google,topic)];
    const win=marketWin(best);
    return {text:parts.join(' ')+(win?' This helps drivers find your shop.':''),win};
  }
  return {text:rankWords(useMap?'mapPack':'organic',Number.isFinite(rank)?rank:null,service.name,checked)+(win?' This helps drivers find your shop.':''),win};
}
export function measurementResult(place:'organic'|'mapPack',m:Measurement|undefined,rank:number|null,topic:string,read=true):string {
  if(m?.state==='checked-not-found'&&m.depth!==undefined&&m.depth<20)return EARLY_WORDS;
  return rankWords(place,m?m.value:rank,topic,m?m.state==='measured'||m.state==='checked-not-found':read);
}
export function priorityHope(text:string):string {
  if(/Google listing|Google profile|Google posts/i.test(text))return 'This helps drivers find and learn about your shop on the map.';
  if(/schema|technical|search.engine details|website|pages/i.test(text))return 'This helps Google understand your services and helps drivers find the right page.';
  if(/links|listings|citations/i.test(text))return 'This gives drivers more places to find your shop.';
  return '';
}

/** Legacy saved copy keeps its source text; presentation follows the current words policy. */
export function clientResultText(html:string):string {
  return html.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi,(p,body:string)=>/^\s*Source:/i.test(body.replace(/<[^>]*>/g,''))?'':p).replace(/(<head\b[\s\S]*?<\/head>|<style\b[\s\S]*?<\/style>|<script\b[\s\S]*?<\/script>|<!--[^]*?-->|<[^>]+>)|([^<]+)/gi,(_all,tag:string|undefined,text:string|undefined)=>tag??legacyResultWords(text??'').replace(/\bbest measured search\s*:[^.;]+[.;]?/gi,'').replace(/\bbest of the saved service searches\b/gi,'current search results').replace(/\bsaved service searches\b/gi,'service results').replace(/\breadings\b/gi,'results').replace(/\bmeasured\b/gi,'checked').replace(/\bUTC\b/g,'').replace(/\b(\d{4}-\d{2}-\d{2})\b/g,d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})));
}

function legacyResultWords(text:string):string {
  return text
    .replace(/Number 1 is the top\./g,'The top shop appears first.')
    .replace(/\bin the top 3\b/gi,'near the top')
    .replace(/Google visits recorded (\d+) lead events(?: in October)?, compared with (\d+) in September\./gi,(_m,n,b)=>`Contact actions after Google visits ${Number(n)>Number(b)?'increased':Number(n)<Number(b)?'fell':'held steady'} this month.`)
    .replace(/Google searches brought \d+ clicks to your website, down [\d.]+% from September\./gi,'Fewer people clicked through to your website from Google this month.')
    .replace(/Google sent \d+ clicks in October\./gi,'People found your website through Google this month.')
    .replace(/Your website appeared on Google(?:&#39;|')s first page for \d+ of \d+ (?:measured|checked) searches\./gi,"Your website shows on Google's first page for some of your services.")
    .replace(/AI tools named your shop in (\d+) of (\d+) answers\./gi,(_m,h,n)=>aiWords({hits:Number(h),of:Number(n)}))
    .replace(/((?:Clicks|Times shown|Shown and clicked|Visits|Leads|Average place)[^:]{0,40}): [\d.]+%?, (?:down|from) [\d.]+%?/gi,(_m,label)=>`${label} fell this month.`)
    .replace(/\b(?:ChatGPT|Gemini|Copilot) named you in \d+ answers, down from \d+/gi,'AI mentions fell this month')
    .replace(/\b\d+ (?:new )?cloud[- ]links?\b/gi,'cloud links')
    .replace(/Filed \d+ selected searches in the saved search roster\. Filing is separate from tracking\./gi,'Chose the services and searches to watch for your shop.')
    .replace(/Added \d+ selected searches to the tracking roster\./gi,'Set up regular checks for your services.')
    .replace(/Stored completed monitoring results from \d+ tracking sources during the month\./gi,'Saved your starting results so we can follow your progress.');
}
