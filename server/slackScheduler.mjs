import {createHash} from 'node:crypto';
import {monthContext} from './slackTools.mjs';
import {fitsDoes, safeText} from './slackWorkflow.mjs';
import {inScopeRow} from './clientStatus.mjs';
export const SLACK_SWITCHES = ['teamDigest','ownerDigest','carlosDigest','alertWins','alertDrops','alertGbp','alertTracking','alertSpend'];
export const defaultZone = name => /^(ali|naveed)\b/i.test(name) ? 'Asia/Karachi' : 'America/Los_Angeles';
export function localClock(ms,zone) {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(ms).map(x=>[x.type,x.value]));
  return {day:`${p.year}-${p.month}-${p.day}`,hour:Number(p.hour),weekday:p.weekday};
}
const list = x => Array.isArray(x)?x:[];
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,24);
const on = (s,k) => s.setting(k)!=='0';
export function settingsFor(store) {return {...Object.fromEntries(SLACK_SWITCHES.map(k=>[k,on(store,k)])),alertsChannel:store.setting('alertsChannel') || '#ranklens-alerts'};}
export function rowsOf(data) {
  return list(data?.rankings?.rows ?? data?.rankings?.keywords).map(r=>Array.isArray(r)?Object.fromEntries(data.rankings.columns.map((k,i)=>[k,r[i]])):r);
}
function rankValue(v) {return typeof v==='number' && v>0 ? v : /^not in top (\d+)$/.test(v??'') ? Number(v.match(/\d+/)[0])+1 : null;}
function gridKey(s) {return `${s.keyword}|${['manual','schedule','claude'].includes(s.source)?'ranklens':(s.source??'ranklens')}|${s.size}|${s.spacingMiles}|${s.zoom}|${s.device??'desktop'}|${JSON.stringify(s.center??null)}`;}
// GBP alerts (2026-11-13, Kalraj: "this is crazy"): only the CLIENT'S OWN listing, only changes that matter (name, category, hours, claimed,
// a rating drop, anything marked high), and only changes made after alerts started. Competitors' photos, posts and reviews are not alerts.
const GBP_ALERT_KINDS = new Set(['gbp_name','gbp_category','gbp_hours','gbp_claimed','gbp_rating','gbp_address','gbp_phone','gbp_website','gbp_closed','gbp_status']);
const norm = v => String(v??'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const ownListing = (e,client) => e.detail?.you===true || e.you===true || (!!e.who && norm(e.who)===norm(client.name));
const sentence = t => safeText(t).trim().replace(/[.\s]+$/,'');
export function gbpAlertWanted(e,client,since=0) {
  return /^gbp_/.test(e?.kind??'') && ownListing(e,client) && (GBP_ALERT_KINDS.has(e.kind) || e.severity==='high') && !(Number(e.at)<Number(since||0));
}
export function alertsFrom(before,after,client,{gbpSince=0}={}) {
  const out=[], prefix=client.name;
  const oldRanks=new Map(rowsOf(before).map(r=>[`${r.keyword}|${r.device??''}`,r]));
  const money=new Set(list(after.moneyKeywords));
  // Phone only, in plain words (2026-11-13: computer checks and '2 to 21' were noise; reports show phone ranks as plain 'Google').
  const isPhone=d=>d==null||/phone|mobile/i.test(String(d));
  const place=v=>v>20?'not in the top 20':`#${v}`;
  for(const row of rowsOf(after)) {
    if(!money.has(row.keyword) && row.tier!=='money')continue;
    if(!isPhone(row.device))continue;
    const old=oldRanks.get(`${row.keyword}|${row.device??''}`);if(!old)continue;
    const a=rankValue(old.position),b=rankValue(row.position);
    if(a!=null && b!=null && a>3 && b<=3)out.push({kind:'alertWins',text:`${prefix}: "${row.keyword}" reached #${b} on Google (was ${place(a)}). Ali can tell the client: “Your ${row.keyword} search reached the top 3.”`});
    if(a!=null && b!=null && a<=10 && b>10)out.push({kind:'alertDrops',text:`${prefix}: "${row.keyword}" fell off page 1 on Google (#${a} → ${place(b)}).`});
    const pack=v=>/^#?[123]$/.test(String(v??''));
    if(!pack(old.mapPack) && pack(row.mapPack))out.push({kind:'alertWins',text:`${prefix}: "${row.keyword}" is now in the Google map top 3. Ali can tell the client: “Your ${row.keyword} search now shows in the map pack.”`});
  }
  const latest=scans=>{
    const m=new Map();for(const s of list(scans).filter(s=>['done','partial'].includes(s.status) && s.metrics).sort((a,b)=>b.startedAt-a.startedAt))if(!m.has(gridKey(s)))m.set(gridKey(s),s);return m;
  };
  const oldGrids=latest(before?.grids?.scans);
  for(const [key,s]of latest(after?.grids?.scans)){
    const prev=oldGrids.get(key);if(!prev || prev.id===s.id)continue;
    const a=prev.metrics.shareTop3,b=s.metrics.shareTop3;
    if(Number.isFinite(a)&&Number.isFinite(b)&&a-b>=20)out.push({kind:'alertDrops',text:`${prefix}: map grid "${s.keyword}" top-3 share fell from ${a}% to ${b}%.`});
  }
  for(const e of list(after.changes?.days).flatMap(d=>list(d.events)).filter(e=>gbpAlertWanted(e,client,gbpSince)))out.push({kind:'alertGbp',id:e.id,text:`${prefix}: your Google listing changed: ${sentence(e.summary)}. Kalraj should look.`});
  if(after.health?.ok===false)out.push({kind:'alertTracking',id:hash(after.health.items),text:`${prefix}: ${safeText(after.health.headline)} Kalraj should look.`});
  return out;
}
// Between clients the pass steps aside for a moment, so a person's click or a Slack question is answered in the middle of it, not after it.
const breathe = () => new Promise(r=>setImmediate(r));
export function createSlackScheduler({store,listClients,workflow,spend,now=Date.now,log=console}) {
  let running=null;
  const requestsFor = name => store.listRequests({forName:name,status:['new','accepted'],limit:100}).requests;
  async function tick(transport) {
    if(running)return running;
    running=once(transport).finally(()=>running=null);return running;
  }
  async function once({post,dm}) {
    const time=now(),day=monthContext(time).today,settings=settingsFor(store),team=store.team();
    const due=team.filter(m=>{
      const local=localClock(time,m.timeZone||defaultZone(m.name));
      const key=/^kalraj\b/i.test(m.name)?'ownerDigest':/^carlos\b/i.test(m.name)?'carlosDigest':'teamDigest';
      return !store.hasDelivery(`digest:${m.slackId}:${local.day}`) && settings[key] && local.hour===9 && (key!=='carlosDigest'||local.weekday==='Mon');
    });
    const watchDue=time-Number(store.setting('watchAt')||0)>=15*60_000;
    const digestDue=due.some(m=>!store.hasDelivery(`digest:${m.slackId}:${localClock(time,m.timeZone||defaultZone(m.name)).day}`));
    if(!watchDue&&!digestDue)return;
    const sections=[];
    if(watchDue){
      if(settings.alertWins||settings.alertDrops)sections.push('rankings','roster');
      if(settings.alertDrops)sections.push('map grid');
      if(settings.alertGbp)sections.push('changes');
      if(settings.alertTracking)sections.push('health');
    }
    if(digestDue)sections.push('work');
    if(due.some(m=>/^kalraj\b/i.test(m.name)))sections.push('report');
    // Client status is the source of truth: off-boarded, website-only, paused and sample clients are never read for alerts or digests.
    const clients=sections.length?(await listClients()).filter(inScopeRow):[], snapshots=[];
    const alerts=[];
    const began=performance.now();
    // One ranking message a day (9 AM Pacific or later), comparing each client with the day before, instead of a post per 15-minute move.
    const rankDigestKey=`rank-digest:${monthContext(time).today}`;
    const rankDigestNow=watchDue && localClock(time,'America/Los_Angeles').hour>=9 && !store.hasDelivery(rankDigestKey);
    const rankLines=[];
    for(const c of clients){
      await breathe();
      const data=await workflow.snapshot(c,false,{sections});snapshots.push({client:c,data});
      if(watchDue){
        const key=`watch:${c.id}`,prior=store.setting(key),before=prior?JSON.parse(prior):null;
        // First observation sets a baseline; failed tracking and dated GBP changes may still be useful.
        // Alerts start from the first time they ran: older changes in the stored log are never posted as new.
        if(store.setting('gbpAlertsSince')===null)store.setSetting('gbpAlertsSince',String(time));
        const found=alertsFrom(before,data,c,{gbpSince:Number(store.setting('gbpAlertsSince'))});alerts.push(...found.map(a=>({...a,client:c.id})));
        for(const a of found){
          // Ranks are compared once a day (below), not every 15 minutes: one check moving is not news.
          if(a.kind==='alertWins'||a.kind==='alertDrops')continue;
          const k=`alert:${c.id}:${a.kind}:${a.id??hash(a.text)}`;
          store.saveAlert(k,a.kind,a.text);
          // Tracking problems are kept for Kalraj's morning DM, never posted to the channel ('N problems found' said nothing useful).
          if(a.kind==='alertTracking')continue;
          if(settings[a.kind] && store.claimDelivery(k))await post(settings.alertsChannel,undefined,a.text);
        }
        if(rankDigestNow){
          const dk=`daily:${c.id}`,prev=store.setting(dk);
          if(prev)rankLines.push(...alertsFrom(JSON.parse(prev),{...data,changes:null,health:null},c).filter(a=>(a.kind==='alertWins'||a.kind==='alertDrops')&&settings[a.kind]).map(a=>a.text));
          if(!data.unavailable?.includes('rankings'))store.setSetting(dk,JSON.stringify({rankings:data.rankings,grids:data.grids,moneyKeywords:data.moneyKeywords}));
        }
        const baseline={...before};
        if(sections.includes('rankings')&&!data.unavailable?.includes('rankings'))baseline.rankings=data.rankings;
        if(sections.includes('map grid')&&!data.unavailable?.includes('map grid'))baseline.grids=data.grids;
        store.setSetting(key,JSON.stringify(baseline));
      }
    }
    if(rankDigestNow && store.claimDelivery(rankDigestKey) && rankLines.length && settings.alertsChannel)
      await post(settings.alertsChannel,undefined,`Ranking changes since yesterday (money searches, Google on phone):\n${rankLines.slice(0,40).map(l=>'• '+l).join('\n')}${rankLines.length>40?`\n…and ${rankLines.length-40} more.`:''}`);
    const took=Math.round(performance.now()-began);
    if(took>2000)log.log?.(`[slack] watch pass read ${clients.length} clients in ${took} ms`);
    const recent=digestDue?store.recentAlerts(time-7*86400_000):[];
    const budget=(watchDue&&settings.alertSpend)||due.some(m=>/^(kalraj|carlos)\b/i.test(m.name))?await spend.status():{};
    const near=list(budget.limits).filter(l=>Number(l.max)>0 && l.used>=l.max*.8);
    if(watchDue && settings.alertSpend)for(const l of near)if(store.claimDelivery(`spend:${day}:${l.key}`))await post(settings.alertsChannel,undefined,`${l.label??l.key}: ${l.used} of ${l.max} used today. Kalraj should look before any paid work.`);
    if(watchDue)store.setSetting('watchAt',time);
    const tasks=snapshots.flatMap(({client,data})=>list(data.tasks).filter(w=>['planned','doing'].includes(w.status)).map(w=>({...w,client:client.name})));
    tasks.sort((a,b)=>String(a.dueOn??a.plannedFor??'9999').localeCompare(String(b.dueOn??b.plannedFor??'9999')));
    for(const m of due){
      const local=localClock(time,m.timeZone||defaultZone(m.name));
      const kalraj=/^kalraj\b/i.test(m.name),carlos=/^carlos\b/i.test(m.name);
      const kind=kalraj?'ownerDigest':carlos?'carlosDigest':'teamDigest';
      if(!settings[kind] || (carlos&&local.weekday!=='Mon'))continue;
      const key=`digest:${m.slackId}:${local.day}`;
      if(store.hasDelivery(key))continue;
      const req=requestsFor(m.name);
      const mine=tasks.filter(w=>kalraj||carlos||(w.owner ? w.owner.toLowerCase()===m.name.toLowerCase():fitsDoes(m,w)));
      const lines=[`${kalraj?'Your review queue':carlos?'This week':'Today'} — ${local.day}`,`Requests waiting: ${req.length}.`,...req.slice(0,8).map(r=>`#${r.id}: ${r.summary}`),...mine.slice(0,8).map(w=>`${w.client}: ${w.title}${w.dueOn?` (due ${w.dueOn})`:''}`)];
      const lastDay=time-86400_000;
      const fresh=store.listRequests({status:['new','accepted'],limit:500}).requests.filter(r=>r.createdAt>=lastDay && (r.for===m.name||r.from.slackId===m.slackId));
      lines.push(`New since yesterday: ${fresh.length} requests.`);
      if(kalraj){
        lines.push(...store.recentCompletions(time-86400_000).map(c=>`${c.by_name} marked done: ${c.title}. Proof: ${c.proof}`));
        const drafts=snapshots.filter(s=>s.data.report?.status==='draft');
        lines.push(`Reports ready to review: ${drafts.length}.`,...drafts.map(s=>`${s.client.name}: ${s.data.report.month??monthContext(time).lastMonth} draft.`));
        for(const a of recent.filter(a=>a.kind!=='alertWins' && a.at>=time-86400_000))lines.push(a.message);
        lines.push(...near.map(l=>`${l.label??l.key}: ${l.used} of ${l.max} used.`));
      }
      if(carlos){
        lines.push(...recent.filter(a=>['alertWins','alertDrops'].includes(a.kind)).map(a=>a.message));
        for(const {client,data}of snapshots){const overdue=list(data.tasks).filter(w=>['planned','doing'].includes(w.status)&&w.dueOn&&w.dueOn<day);const done=list(data.tasks).some(w=>w.status==='done'&&w.doneOn>=new Date(time-7*86400_000).toISOString().slice(0,10));if(overdue.length||(!done&&list(data.tasks).some(w=>['planned','doing'].includes(w.status))))lines.push(`${client.name} at risk: ${overdue.length} overdue tasks${done?'':'; no work marked done in 7 days'}.`);}
      }
      if(kalraj||carlos)lines.push(`Spend today: ${list(budget.limits).map(l=>`${l.label??l.key} ${l.used} / ${l.max}`).join('; ')}.`);
      if(!mine.length)lines.push('No matching open tasks recorded.');
      if(store.claimDelivery(key))await dm(m.slackId,safeText(lines.join('\n')));
    }
  }
  return {tick};
}
