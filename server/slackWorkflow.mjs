// Stored-data workflows. No provider, paid tool, Google connection or client delivery is reachable here.
import { matchClients, monthContext, monthName } from './slackTools.mjs';
import { inScopeRow } from './clientStatus.mjs';
import { builtText, timesWord, whenPt } from './slackTrace.mjs';

export const safeText = value => String(value ?? '').replace(/xox[a-z]-[\w-]+|sk-[\w-]{8,}|Bearer\s+\S+/gi, '[removed]');
export function cleanData(value, baseUrl = '', owner = false) {
  if (Array.isArray(value)) return value.map(v => cleanData(v, baseUrl, owner));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !/token|secret|password|credential|cookie|api.?key/i.test(k)).map(([k,v]) => [k, cleanData(v, baseUrl, owner)]));
  if (typeof value === 'string') return !owner && baseUrl && value.includes(baseUrl) ? '[Ask Kalraj for this item]' : safeText(value);
  return value;
}
const categories = {
  website: /\b(web(site)?|title|meta|schema|redirect|on.?page|internal.?links?|pages?)\b/i,
  content: /\b(content|writ(er|ing|e)?|blog|article|copy)\b/i,
  clients: /\b(client update|client message|follow.?up|client calls?|sales|invoice)\b/i,
};
const seo = /\b(keywords?|rank(ing)?s?|tracking|seo (decision|strategy)|budget|spend|approv\w*|scan|google|gmb|gbp|backlinks?|citations?|reports?)\b/i;
export function fitsDoes(member, work) {
  const does = String(member?.does ?? '');
  const text = typeof work === 'string' ? work : `${work.kind} ${work.kindLabel ?? ''} ${work.title ?? ''} ${work.area ?? ''}`;
  return Object.entries(categories).some(([key,re]) => (key === 'clients' ? /client|manager|sales/i.test(does) : re.test(does)) && re.test(text));
}
export function routeRequest(team, text, fallback) {
  if (seo.test(text)) return team.find(m => /^kalraj\b/i.test(m.name))?.name ?? fallback;
  const score=m=>{
    const does=String(m.does??'');
    if (/sales|invoice/i.test(text) && /sales|invoice|finance/i.test(does))return 10;
    if (/client update|client message|follow.?up|client calls?/i.test(text) && /client|manager/i.test(does))return 5;
    return 1;
  };
  return team.filter(m=>!/^kalraj\b/i.test(m.name) && fitsDoes(m,text)).sort((a,b)=>score(b)-score(a))[0]?.name ?? fallback;
}
export const DOCUMENT_TYPES = ['client snapshot', 'audit summary', 'action plan', 'web task sheet', 'content brief', 'client update', 'free-form'];
const asList = x => Array.isArray(x) ? x : [];
const describe = x => typeof x === 'string' ? x : x?.label ?? x?.detail ?? x?.name ?? x?.key ?? '';
const json = x => ({text: JSON.stringify(x), isError: false, wrote: false});
// An action's answer always carries its proof: what happened (proof.happened), what changed, before and after. The AI posts exactReply as it is.
const exact = (text, proof = null) => ({...json(proof ? {exactReply: text, proof} : {exactReply: text}), exactReply: text, ...(proof ? {proof} : {})});

export function documentHtml(md) {
  const esc = x => x.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const compact=md.split('\n')[0].endsWith('client snapshot');
  const body=md.split('\n').filter(Boolean).map(line=>{
    const h=/^(#{1,3}) (.*)$/.exec(line);
    return h?`<h${h[1].length}>${esc(h[2])}</h${h[1].length}>`:`<p>${esc(line)}</p>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:Letter;margin:16mm}body{font:${compact?'9.5':'11'}pt Arial;line-height:${compact?'1.22':'1.4'};white-space:pre-wrap;overflow-wrap:anywhere;color:#17212b}h1{font-size:17pt;margin:0 0 10pt}h2{font-size:12pt;margin:9pt 0 4pt;break-after:avoid}h3{font-size:11pt;break-after:avoid}p{margin:0 0 ${compact?'3':'6'}pt;break-inside:avoid}</style></head><body>${body}</body></html>`;
}

export function createSlackWorkflow({store, listClients, readClient, readReport, buildReport, makePdf, quoteFresh = null, baseUrl = '', now = Date.now}) {
  async function resolve(query) {
    const matches = matchClients(query, await listClients()).matches;
    if (matches.length > 1) return {error: `Which client: ${matches.map(c => c.name).join(', ')}?`};
    return {client: matches[0] ?? null};
  }
  async function snapshot(client, owner = false, options = {}) {
    if (!client) return null;
    const data = await readClient(client.id, options);
    return cleanData({...data, client, readAt: new Date(now()).toISOString()}, baseUrl, owner);
  }
  function missingFor(client, data) {
    if (!client) return ['client not in RankLens', 'website', 'GBP link', 'GBP access'];
    const missing = new Set();
    if (!client.domain) missing.add('website');
    if (!data?.gbpLink) missing.add('GBP link');
    if (data?.gbpAccess !== true) missing.add('GBP access');
    for (const item of asList(data?.info?.missing)) missing.add(describe(item));
    for (const item of asList(data?.setup?.missing)) missing.add(describe(item));
    for (const item of asList(data?.gbp?.items ?? data?.gbp?.rows).filter(i => ['missing','lacks','unknown'].includes(i.status) && !i.ticked || i.gap === true)) missing.add(`GBP: ${describe(item)}`);
    for (const item of asList(data?.unavailable)) missing.add(`${item}: stored data could not be read`);
    return [...missing].filter(Boolean);
  }
  /** The one setup line a request's answer carries: "Setup: Tracking is ready (14 of 14)." */
  function setupLine(data) {
    return data ? `Setup: ${String(data.setup?.summary ?? 'no setup notes').trim().replace(/[.\s]+$/, '')}.` : 'No client record yet.';
  }
  function summary(data) {
    if (!data) return 'No client record yet.';
    const issues = [...asList(data.website?.issues),...asList(data.website?.cards)];
    const gaps = asList(data.gbp?.items ?? data.gbp?.rows).filter(i => !i.ticked && i.state !== 'done' && i.status !== 'have' && i.status !== 'done');
    const ranks = asList(data.rankings?.rows ?? data.rankings?.keywords);
    // One full stop each (a stored line may already end with one) and singular for one: "1 checklist gap", never "1 checklist gaps" or "(14 of 14).."
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const setup = String(data.setup?.summary ?? 'no setup notes').trim().replace(/[.\s]+$/, '');
    const scans = asList(data.grids?.scans).length;
    return `Setup: ${setup}. Website: ${plural(issues.length, 'stored page note', 'stored page notes')}. GBP: ${plural(gaps.length, 'checklist gap', 'checklist gaps')}. Rankings: ${plural(ranks.length, 'stored row', 'stored rows')}. Map grid: ${plural(scans, 'stored scan', 'stored scans')}. Last report: ${data.report ? `${data.report.month ?? monthContext(now()).lastMonth} (${data.report.status})` : 'none'}.`;
  }
  // Each printed value is copied from a stored tool result; no model writes facts or dates into documents.
  function documentText(data, {type = 'client snapshot', topic = ''} = {}) {
    const out = [`# ${data.client.name} — ${type}`, 'DRAFT — for Kalraj to review. Do not send to a client.', ''];
    const ranks=asList(data.rankings?.rows ?? data.rankings?.keywords);
    const gaps=asList(data.gbp?.items).filter(i=>i.state!=='done' && i.status!=='have' && !i.ticked);
    const priority={critical:0,high:1,medium:2,low:3};
    const issues=[...asList(data.website?.issues)].sort((a,b)=>(priority[a.severity??a.priority]??2)-(priority[b.severity??b.priority]??2));
    const pages=asList(data.website?.cards);
    const changes=asList(data.website?.pageChanges);
    const tasks=[...asList(data.tasks)].filter(w=>w.status!=='dropped').sort((a,b)=>String(a.dueOn??a.plannedFor??'9999').localeCompare(String(b.dueOn??b.plannedFor??'9999')));
    const section=(title,lines)=>out.push(`## ${title}`, ...(lines.length?lines:['No stored details. Ask Kalraj before adding a plan.']), '');
    const taskLine=w=>`- ${w.title} (${w.status}${w.dueOn?`; due ${w.dueOn}`:w.plannedFor?`; planned ${w.plannedFor}`:'; no due date set'})${w.subject?` — ${w.subject}`:''}`;
    const rankLine=r=>`- ${r.keyword??r.query}: ${r.position??'no stored rank'}${r.device?` on ${r.device}`:''}${r.mapPack?`; map pack ${r.mapPack}`:''}${r.page?`; page ${r.page}`:''} (checked ${r.checked??r.checkedAt??'date unknown'}).`;
    const issueLine=i=>`- ${i.title??i.label??i.type??'Issue'}${i.severity?` — ${i.severity}`:''}${i.url??i.page?` — ${i.url??i.page}`:''}${i.detail??i.description?`: ${i.detail??i.description}`:''}`;
    const pageLines=p=>[`- Page: ${p.url}. ${p.action??'Review'}${p.target?` → ${p.target}`:''}. ${p.reason??''}${p.risk?.red?' Kalraj must review the risk first.':''}`];
    const changeLines=p=>[`- Page: ${p.page}. Stored ${p.scoredAt?new Date(p.scoredAt).toISOString():'date unknown'}${p.stale?' — old version; Kalraj must check it':''}.`,...asList(p.changes).map(c=>`  Change: ${c.what??c.title??'No exact change supplied'}${c.why?`. Why: ${c.why}`:''}`)];
    const gapLine=g=>`- ${g.label}: ${g.detail??g.status??'needs checking'}`;
    if(topic)out.push(`Topic: ${safeText(topic).replace(/\n/g,' ')}`, '');
    if(type==='client snapshot') {
      out.push(summary(data),'');
      const missing=missingFor(data.client,data);
      section('Still needed',missing.slice(0,5).map(x=>`- ${x}`).concat(missing.length>5?[`- ${missing.length-5} more items are on the Request.`]:[]));
      section('First things to fix',issues.slice(0,2).map(issueLine).concat(gaps.slice(0,2).map(gapLine)));
      section('Latest search checks',ranks.slice(0,3).map(rankLine));
      section('Next work',tasks.filter(w=>['planned','doing'].includes(w.status)).slice(0,3).map(taskLine));
    } else if(type==='audit summary') {
      section('Website — worst first',issues.map(issueLine).concat(pages.flatMap(pageLines),changes.flatMap(changeLines)));
      section('GBP gaps',gaps.map(gapLine));
      section('Setup still needed',asList(data.setup?.missing).map(i=>`- ${describe(i)}`));
    } else if(type==='web task sheet') {
      section('Page by page — for Naveed',pages.flatMap(pageLines).concat(changes.flatMap(changeLines)));
      section('Work and due dates',tasks.filter(w=>/onpage|technical|content/.test(w.area??'') || categories.website.test(`${w.kind} ${w.title}`)).map(taskLine));
      out.push('Use only the exact stored changes above. Where a title, meta description, schema change, text or link is not supplied, ask Kalraj to set it. Suggestions need his review.','');
    } else if(type==='action plan') {
      section('Fix first',issues.map(issueLine).concat(gaps.map(gapLine)));
      section('Page changes to review',changes.flatMap(changeLines));
      section('Timeline from the Work Plan',tasks.filter(w=>['planned','doing'].includes(w.status)).map(taskLine));
      out.push('Kalraj must approve the SEO choices and set dates for work without a due date. These are draft handoffs, not promises to a client.','');
    } else if(type==='content brief') {
      section('Target searches and pages',ranks.map(rankLine));
      section('Services to cover',asList(data.services).map(s=>`- ${typeof s==='string'?s:s.name??s.term??'Service'}`));
      section('Stored content work',tasks.filter(w=>categories.content.test(`${w.kind} ${w.title}`)).map(taskLine));
      section('Competitors on record',asList(data.competitors).map(c=>`- ${typeof c==='string'?c:c.domain??c.url??c.name}`));
      section('Exact page changes',changes.flatMap(changeLines));
      out.push('Use the stored target pages and search terms above. The list of competitors is saved research; it does not prove they rank for every term. Missing outlines and claims need Kalraj’s review.','');
    } else if(type==='client update') {
      out.push('Message draft for Ali to review and send:','');
      section('Work marked done',tasks.filter(w=>w.status==='done').map(taskLine));
      section('Next steps',tasks.filter(w=>['planned','doing'].includes(w.status)).map(taskLine));
      section('Report on record',data.report?[`- ${data.report.month??monthContext(now()).lastMonth}: ${data.report.status}.`,...asList(data.report.report?.headline??data.report.headline).map(h=>`- ${typeof h==='string'?h:h.text??h.label??''}`)]:[]);
      out.push('Please review the report and let us know if you have any questions.','');
    } else {
      const terms=String(topic).toLowerCase().split(/[^a-z0-9]+/).filter(t=>t.length>2&&!['the','and','about','doc','make','for'].includes(t));
      const relevant=x=>!terms.length||terms.some(t=>JSON.stringify(x).toLowerCase().includes(t));
      section('Stored facts for this topic',issues.filter(relevant).map(issueLine).concat(pages.filter(relevant).flatMap(pageLines),changes.filter(relevant).flatMap(changeLines),gaps.filter(relevant).map(gapLine),ranks.filter(relevant).map(rankLine),tasks.filter(relevant).map(taskLine)));
    }
    out.push('## Data and dates used',`Stored RankLens data read at ${data.readAt}.`,'Sources: setup status; LinkMap page plan and proposed changes; issue list; GBP checklist; stored search checks and map scans; monthly report; Work Plan.');
    const dates=[...new Set([...asList(data.website?.plans).map(p=>p.scoredAt),...changes.map(p=>p.scoredAt),...asList(data.grids?.scans).map(g=>g.startedAt),data.report?.builtAt].filter(Boolean))].map(d=>Number.isFinite(d)?new Date(d).toISOString():d);
    if(dates.length)out.push(`Source dates: ${dates.slice(0,6).join('; ')}${dates.length>6?'; more dates are kept in the source rows':''}.`);
    if(asList(data.unavailable).length)out.push(`Could not read: ${data.unavailable.join(', ')}.`);
    out.push('A missing source date is unknown. Team proof links are self-reported.');
    return safeText(out.join('\n'));
  }
  async function attach(data, args, ctx) {
    if (!ctx.uploadFile) return exact('I cannot attach a file here yet. Ask Kalraj.', {action:'client_document',happened:false,reason:'no-uploader'});
    const type = DOCUMENT_TYPES.includes(args.type) ? args.type : 'free-form';
    const md = documentText(data, {...args, type});
    const name = `DRAFT-${data.client.name}-${type}`.replace(/[^a-zA-Z0-9-]+/g,'-');
    try {
      const title=`${data.client.name} — ${type} (DRAFT)`;
      const comment='DRAFT — for Kalraj to review. Stored data only. Do not send to a client.';
      const wanted=`${name}.${args.format === 'md' ? 'md' : 'pdf'}`;
      // A PDF is a job (jobs.mjs): it waits for a busy PDF maker instead of failing, and the file arrives in this thread. A .md file is made at once.
      if (args.format !== 'md' && ctx.queueDocument) {
        const q = await ctx.queueDocument({md, filename: wanted, title, comment, clientId: data.client.id, clientName: data.client.name, type, topic: String(args.topic ?? '')});
        if (q) {
          if (!q.ok) return exact(q.line,{action:'client_document',happened:false,reason:'previous-still-stopping',client:data.client.id,type});
          return exact(`The ${type} draft for ${data.client.name} is queued as a PDF (job ${q.job.id.slice(0,8)}${q.ahead ? `, ${q.ahead} ahead of it` : ''}) and will arrive in this thread. It lists the data and dates used (stored data read ${data.readAt}).`,{action:'client_document',happened:true,state:q.joined?'joined':'queued',jobId:q.job.id,jobState:q.job.state,ahead:q.ahead,client:data.client.id,type,filename:wanted,readAt:data.readAt});
        }
      }
      const bytes = args.format === 'md' ? Buffer.from(md) : await makePdf(md);
      const filename=`${name}.${args.format === 'md' ? 'md' : 'pdf'}`;
      await ctx.uploadFile({filename, title: `${data.client.name} — ${type} (DRAFT)`, bytes, comment:'DRAFT — for Kalraj to review. Stored data only. Do not send to a client.'});
      return exact(`The ${type} draft for ${data.client.name} is attached (${filename}). It lists the data and dates used (stored data read ${data.readAt}).`,{action:'client_document',happened:true,client:data.client.id,type,filename,bytes:bytes.length,readAt:data.readAt});
    } catch(e) {
      ctx.noteError?.(safeText(e.message));
      return exact(e.status === 429 ? 'The PDF maker is busy, try again in a minute. Nothing was attached.' : 'I could not attach the draft just now, so nothing was attached. Please try again in a minute.',{action:'client_document',happened:false,reason:e.status===429?'pdf-maker-busy':'attach-failed',client:data.client.id,type});
    }
  }
  async function intake(args,ctx) {
    const {client,error} = args.client ? await resolve(args.client) : {client:null};
    if (error) return exact(error);
    // Only what a request needs: the client record, the setup checks and the Business Profile checklist (the "missing" list). The full snapshot (13 reads:
    // rankings, work, site plan, grids...) took 72 s on 2026-11-16 and the answer timed out; a request is logged in a few seconds.
    const data = client ? await snapshot(client,ctx.isOwner,{sections:['client facts','setup','GBP']}) : null;
    const owner=store.team().find(m=>/^kalraj\b/i.test(m.name))?.name ?? store.ownerName();
    const forName = routeRequest(store.team(), `${args.summary} ${ctx.text}`, owner);
    // The owner asking for something that would land on the owner's own list: a note to themselves. Nothing is logged (2026-11-15: #14 for Kalraj, from Kalraj).
    const first = v => String(v ?? '').trim().split(/\s+/)[0].toLowerCase();
    if (ctx.isOwner && first(forName) === first(ctx.fromName)) return exact(`That's something I can't do from Slack (I only read and draft; no checks, scans or changes), and it would only be a note to yourself, so I haven't logged a request. Do it in RankLens, or name who it is for and I'll log it for them.`,{action:'log_request',happened:false,reason:'owner-self-request',for:forName});
    const needsFresh = /\b(scan|rank checks?|fresh data|check rankings|pull.*gbp|read.*gbp|ahrefs|semrush|mangools|dataforseo)\b/i.test(`${args.summary} ${ctx.text}`);
    let price = null;
    if (needsFresh) {
      try {price=client && quoteFresh ? await quoteFresh(client.id,ctx.text,data) : null;} catch { /* no paid fallback */ }
      price = price || 'An exact price needs Kalraj to choose the scope first.';
      args={...args,summary:`${args.summary} — ${price} Needs Kalraj’s yes before any paid work.`};
    }
    const {request,created} = store.addRequest({fromName:ctx.fromName,fromSlackId:ctx.fromSlackId,forName,clientId:client?.id,clientName:client?.name ?? args.client,what:ctx.text,summary:args.summary,channel:ctx.channel,threadTs:ctx.threadTs,messageTs:ctx.messageTs});
    const missing = args.client ? missingFor(client,data).filter(item=>!request.supplied?.[item]) : [];
    store.setIntake(request.id,missing);
    let copied=false;
    if (created && forName !== owner) {
      try {copied=(await ctx.copyOwner?.(`Request #${request.id} for ${forName}: ${args.summary}`,request.id))===true;} catch(e){ctx.noteError?.(safeText(e.message));}
    }
    // No snapshot PDF is attached to a request any more (nobody asked for one, and its failure note arrived later in another answer): "client snapshot" asks for it.
    const file = null;
    const reply = `${created ? 'Logged' : 'Already logged'} for ${forName} (#${request.id})${created ? '' : ': I did not add a second one'}.${forName !== owner ? (copied ? ' Kalraj is copied.' : ' Kalraj needs a copy; please tag him here.') : ''}${args.client ? `\n${setupLine(data)}\nMissing: ${missing.length ? missing.join('; ') : 'nothing noted'}.` : ''}${needsFresh ? `\n${price} Nothing paid has started. Kalraj must say yes first.` : ''}${file ? `\n${file.exactReply}` : ''}`;
    return {...exact(reply,{action:'log_request',happened:true,created,requestId:request.id,for:forName,status:request.status,client:client?.id??null}), wrote:true,requestId:request.id};
  }
  async function reminders(post) {
    const day = monthContext(now()).today;
    for (const r of store.reminderRequests(day)) {
      const {client} = await resolve(r.client?.id ?? r.client?.name);
      const missing = missingFor(client,client ? await snapshot(client) : null).filter(item=>!r.supplied?.[item]);
      store.setIntake(r.id,missing);
      if (!missing.length || !store.claimDelivery(`reminder:${r.id}:${day}`)) continue;
      store.noteReminder(r.id,day);
      await post(r.slack.channel,r.slack.threadTs,`<@${r.from.slackId}> Still needed for #${r.id}: ${missing.join('; ')}.`);
    }
  }
  async function run(name,args,ctx) {
    if (name === 'request_info') {
      const request=store.listRequests({from:ctx.fromSlackId,status:['new','accepted'],limit:500}).requests.find(r=>r.slack.channel===ctx.channel && r.slack.threadTs===ctx.threadTs && r.missing.includes(args.item));
      if (!request || !args.detail || !ctx.text.includes(args.detail) || /token|password|secret|xox[bap]-|sk-/i.test(args.detail)) return exact('Please give the named missing item and its details in this request thread. Do not paste passwords or keys.',{action:'request_info',happened:false,reason:'not-accepted'});
      store.supplyInfo(request.id,args.item,safeText(args.detail));
      return exact(`Saved ${args.item} on #${request.id} for Kalraj to check. I will stop asking you for that item.`,{action:'request_info',happened:true,requestId:request.id,item:args.item});
    }
    if (name === 'log_request') return intake(args,ctx);
    if (name === 'waiting_for_me') {
      const me = store.teamMember(ctx.fromSlackId) ?? {name:ctx.fromName};
      const requests = store.listRequests({status:['new','accepted'],limit:500}).requests.filter(r=>r.from.slackId===ctx.fromSlackId || r.for===me.name);
      const tasks = [];
      for (const c of (await listClients()).filter(inScopeRow)) for (const w of asList((await readClient(c.id, {sections:['work']}))?.tasks)) if (['planned','doing'].includes(w.status) && (w.owner ? w.owner.toLowerCase() === me.name.toLowerCase() : fitsDoes(me,w))) tasks.push({client:c.name,...w});
      return json(cleanData({requests:requests.map(r=>({id:r.id,summary:r.summary,for:r.for,missing:r.missing})),tasks}, baseUrl, false));
    }
    const {client,error} = await resolve(args.project);
    if (error || !client) return exact(error ?? 'I cannot find that client in RankLens. Ask Kalraj to add it.');
    if (name === 'client_document') return attach(await snapshot(client,ctx.isOwner),args,ctx);
    if (name === 'refresh_report') {
      const month = args.month || monthContext(now()).lastMonth;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return exact('Please use a month like 2026-10.',{action:'refresh_report',happened:false,reason:'bad-month'});
      const label = `${client.name} ${monthName(month)}`;
      const stateOf = r => r ? {builtAt:r.builtAt ?? null, builds:r.builds ?? null, status:r.status ?? null} : null;
      const stateText = builtText;
      const row = await readReport(client.id,month);
      const before = stateOf(row);
      const base = {action:'refresh_report',client:client.id,clientName:client.name,month,before};
      if (before?.status === 'approved') return exact(`I did not rebuild ${label}: it is approved and locked${row?.approvedAt ? ` (approved ${whenPt(row.approvedAt)})` : ''}. Only Kalraj can reopen it in RankLens.`,{...base,happened:false,reason:'approved',changed:false,after:before});
      try {
        await buildReport(client.id,month); // The app's free build path also rejects an approval racing this read.
      } catch(e) {
        const after = stateOf(await readReport(client.id,month).catch(() => null));
        const why = e?.status === 409 || /locked/i.test(e?.message ?? '') ? 'it is approved and locked' : safeText(e?.message ?? 'the build failed').replace(/\s+/g,' ').slice(0,200);
        return exact(`I tried to rebuild ${label} but it did not finish: ${why}. Nothing changed: ${stateText(after)}.`,{...base,happened:false,reason:'build-failed',error:why,changed:false,after});
      }
      // Proof is read back from the stored report, never taken from what the build returned: an unchanged build hands back the same draft.
      const after = stateOf(await readReport(client.id,month));
      const known = !!after?.builtAt;
      const changed = !known ? null : !before ? true : (after.builtAt !== before.builtAt || after.builds !== before.builds);
      const proof = {...base,happened:true,changed,after,status:after?.status ?? null};
      let line;
      if (!known) line = `I rebuilt ${label}, but I can't read its build time back, so I can't say whether anything changed.`;
      else if (!before) line = `I built ${label} for the first time: ${stateText(after)}.`;
      else if (!changed) line = `I rebuilt ${label}: nothing in its data changed since ${whenPt(before.builtAt)}, so it's the same draft (${timesWord(after.builds) ?? 'build count not on record'}).`;
      else line = `I rebuilt ${label} just now: its data changed, so this is a new draft, ${stateText(after)} (it was ${stateText(before)}).`;
      return {reportReady:true,client:client.id,month,proof,proofText:line};
    }
    return null;
  }
  return {run,intake,snapshot,missingFor,summary,documentText,reminders,makePdf};
}
