// Stored-data workflows. No provider, paid tool, Google connection or client delivery is reachable here.
import { matchClients, monthContext, monthName } from './slackTools.mjs';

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
  return Object.values(categories).some(re => re.test(does) && re.test(text));
}
export function routeRequest(team, text, fallback) {
  if (seo.test(text)) return team.find(m => /^kalraj\b/i.test(m.name))?.name ?? fallback;
  return team.find(m => m.role !== 'owner' && fitsDoes(m, text))?.name ?? fallback;
}
export const DOCUMENT_TYPES = ['client snapshot', 'audit summary', 'action plan', 'web task sheet', 'content brief', 'client update', 'free-form'];
const asList = x => Array.isArray(x) ? x : [];
const describe = x => typeof x === 'string' ? x : x?.label ?? x?.detail ?? x?.name ?? x?.key ?? '';
const json = x => ({text: JSON.stringify(x), isError: false, wrote: false});
const exact = text => ({...json({exactReply: text}), exactReply: text});

export function createSlackWorkflow({store, listClients, readClient, readReport, buildReport, makePdf, baseUrl = '', now = Date.now}) {
  async function resolve(query) {
    const matches = matchClients(query, await listClients()).matches;
    if (matches.length > 1) return {error: `Which client: ${matches.map(c => c.name).join(', ')}?`};
    return {client: matches[0] ?? null};
  }
  async function snapshot(client, owner = false) {
    if (!client) return null;
    const data = await readClient(client.id);
    return cleanData({...data, client, readAt: new Date(now()).toISOString()}, baseUrl, owner);
  }
  function missingFor(client, data) {
    if (!client) return ['client not in RankLens', 'website', 'GBP link', 'GBP access'];
    const missing = new Set();
    if (!client.domain) missing.add('website');
    if (!data?.gbpLink) missing.add('GBP link');
    if (data?.gbpAccess !== true) missing.add('GBP access (ask the client who can grant it)');
    for (const item of asList(data?.setup?.missing)) missing.add(describe(item));
    for (const item of asList(data?.gbp?.items ?? data?.gbp?.rows).filter(i => i.status === 'missing' || i.gap === true)) missing.add(`GBP: ${describe(item)}`);
    for (const item of asList(data?.unavailable)) missing.add(`${item}: stored data could not be read`);
    return [...missing].filter(Boolean);
  }
  function summary(data) {
    if (!data) return 'No client record yet.';
    const issues = asList(data.website?.cards ?? data.website?.issues);
    const gaps = asList(data.gbp?.items ?? data.gbp?.rows).filter(i => !i.ticked && i.status !== 'done');
    const ranks = asList(data.rankings?.rows ?? data.rankings?.keywords);
    return `Setup: ${data.setup?.summary ?? 'no setup notes'}. Website: ${issues.length} stored page issues. GBP: ${gaps.length} checklist gaps. Rankings: ${ranks.length} stored rows. Map grid: ${asList(data.grids?.scans).length} stored scans. Last report: ${data.report ? `${data.report.month ?? monthContext(now()).lastMonth} (${data.report.status})` : 'none'}.`;
  }
  // Each printed value is copied from a stored tool result; no model writes facts or dates into documents.
  function documentText(data, {type = 'client snapshot', topic = ''} = {}) {
    const out = [`# ${data.client.name} — ${type}`, 'DRAFT — for Kalraj to review. Do not send to a client.', '', ...(topic ? [`Topic: ${safeText(topic).replace(/\n/g,' ')}`, ''] : []), summary(data), ''];
    const line = (label, val) => {if (val !== undefined && val !== null && val !== '') out.push(`- ${label}: ${typeof val === 'object' ? JSON.stringify(val) : val}`);};
    const blocks = type === 'audit summary' ? ['website','gbp','setup'] : type === 'web task sheet' ? ['website','tasks'] : type === 'content brief' ? ['services','rankings','competitors','tasks'] : type === 'client update' ? ['report','tasks'] : ['setup','website','gbp','rankings','grids','report','tasks'];
    for (const key of blocks) {
      out.push(`## ${ {website:'Website — worst first', gbp:'GBP checklist', tasks:'Work and dates'}[key] ?? key}`, '');
      const val = data[key];
      if (!val) {out.push('No stored data.', ''); continue;}
      const rows = asList(val.cards ?? val.items ?? val.rows ?? val.keywords ?? val.scans ?? (Array.isArray(val) ? val : null));
      if (rows.length) {
        const rank = {critical:0,high:1,medium:2,low:3};
        const ordered = key === 'website' ? [...rows].sort((a,b)=>(rank[a.severity ?? a.priority] ?? 2)-(rank[b.severity ?? b.priority] ?? 2)) : rows;
        for (const row of ordered) {
          out.push(`### ${row.url ?? row.title ?? row.keyword ?? row.label ?? row.id ?? key}`);
          for (const [k,v] of Object.entries(row)) line(k, v);
        }
      } else for (const [k,v] of Object.entries(val)) line(k,v);
      out.push('');
    }
    if (type === 'action plan') out.push('## Timeline', 'Use the stored due dates above. Work without a due date needs Kalraj to set one. SEO choices need Kalraj’s review.');
    if (type === 'content brief') out.push('Use the stored target pages, search terms and competitor pages above. Any missing outline or target needs Kalraj’s review.');
    out.push('## Data and dates used', `Read from stored RankLens data at ${data.readAt}.`, 'Sources: setup status; stored LinkMap page plan; GBP checklist; stored ranking checks; stored map scans; monthly report; Work Plan.', 'Each dated row above keeps its source date. An absent date is unknown.', ...(asList(data.unavailable).length ? [`Could not read: ${data.unavailable.join(', ')}.`] : []));
    return safeText(out.join('\n'));
  }
  async function attach(data, args, ctx) {
    if (!ctx.uploadFile) return exact('I cannot attach a file here yet. Ask Kalraj.');
    const type = DOCUMENT_TYPES.includes(args.type) ? args.type : 'free-form';
    const md = documentText(data, {...args, type});
    const name = `DRAFT-${data.client.name}-${type}`.replace(/[^a-zA-Z0-9-]+/g,'-');
    try {
      const bytes = args.format === 'md' ? Buffer.from(md) : await makePdf(md);
      await ctx.uploadFile({filename: `${name}.${args.format === 'md' ? 'md' : 'pdf'}`, title: `${data.client.name} — ${type} (DRAFT)`, bytes, comment:'DRAFT — for Kalraj to review. Stored data only. Do not send to a client.'});
      return exact('The draft is attached. It lists the data and dates used.');
    } catch(e) {
      ctx.noteError?.(safeText(e.message));
      return exact(e.status === 429 ? 'The PDF maker is busy, try again in a minute.' : 'I could not attach the draft just now. Please try again in a minute.');
    }
  }
  async function intake(args,ctx) {
    const {client,error} = args.client ? await resolve(args.client) : {client:null};
    if (error) return exact(error);
    const data = client ? await snapshot(client,ctx.isOwner) : null;
    const forName = routeRequest(store.team(), `${args.summary} ${ctx.text}`, store.ownerName());
    const {request,created} = store.addRequest({fromName:ctx.fromName,fromSlackId:ctx.fromSlackId,forName,clientId:client?.id,clientName:client?.name ?? args.client,what:ctx.text,summary:args.summary,channel:ctx.channel,threadTs:ctx.threadTs,messageTs:ctx.messageTs});
    const missing = args.client ? missingFor(client,data) : [];
    store.setIntake(request.id,missing);
    if (created && forName !== store.ownerName()) await ctx.copyOwner?.(`Request #${request.id} for ${forName}: ${args.summary}`);
    let file;
    if (created && data && ctx.uploadFile) file = await attach(data,{type:'client snapshot'},ctx);
    const reply = `Logged for ${forName} (#${request.id}).${forName !== store.ownerName() ? ' Kalraj is copied.' : ''}${args.client ? `\n${summary(data)}\nMissing: ${missing.length ? missing.join('; ') : 'nothing noted'}.` : ''}${file ? `\n${file.exactReply}` : ''}`;
    return {...exact(reply), wrote:true,requestId:request.id};
  }
  async function reminders(post) {
    const day = monthContext(now()).today;
    for (const r of store.reminderRequests(day)) {
      const {client} = await resolve(r.client?.id ?? r.client?.name);
      const missing = missingFor(client,client ? await snapshot(client) : null);
      store.setIntake(r.id,missing);
      if (!missing.length || !store.claimDelivery(`reminder:${r.id}:${day}`)) continue;
      store.noteReminder(r.id,day);
      await post(r.slack.channel,r.slack.threadTs,`<@${r.from.slackId}> Still needed for #${r.id}: ${missing.join('; ')}.`);
    }
  }
  async function run(name,args,ctx) {
    if (name === 'log_request') return intake(args,ctx);
    if (name === 'waiting_for_me') {
      const me = store.teamMember(ctx.fromSlackId) ?? {name:ctx.fromName};
      const requests = store.listRequests({status:['new','accepted'],limit:500}).requests.filter(r=>r.from.slackId===ctx.fromSlackId || r.for===me.name);
      const tasks = [];
      for (const c of await listClients()) for (const w of asList((await snapshot(c))?.tasks)) if (['planned','doing'].includes(w.status) && (w.owner ? w.owner.toLowerCase() === me.name.toLowerCase() : fitsDoes(me,w))) tasks.push({client:c.name,...w});
      return json({requests:requests.map(r=>({id:r.id,summary:r.summary,for:r.for,missing:r.missing})),tasks});
    }
    const {client,error} = await resolve(args.project);
    if (error || !client) return exact(error ?? 'I cannot find that client in RankLens. Ask Kalraj to add it.');
    if (name === 'client_document') return attach(await snapshot(client,ctx.isOwner),args,ctx);
    if (name === 'refresh_report') {
      const month = args.month || monthContext(now()).lastMonth;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return exact('Please use a month like 2026-10.');
      if ((await readReport(client.id,month))?.status === 'approved') return exact('That report is approved and locked. I cannot refresh it.');
      await buildReport(client.id,month); // The app's free build path also rejects an approval racing this read.
      return {reportReady:true,client:client.id,month};
    }
    return null;
  }
  return {run,intake,snapshot,missingFor,summary,documentText,reminders};
}
