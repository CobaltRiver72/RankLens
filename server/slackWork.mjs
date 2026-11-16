import {buildWorkItem,patchWorkItem} from '../src/lib/work/model.ts';
import {WORK_KINDS,WORK_KIND_BY_KEY} from '../src/lib/work/types.ts';
import {createHash} from 'node:crypto';
import {fitsDoes} from './slackWorkflow.mjs';
import {monthContext} from './slackTools.mjs';
export const SLACK_WORK_KINDS = new Set(['entity','internal-links','schema','headings','title-meta','copy','images','nap','socials','schema-sameas','homepage-fixes','new-page','service-page','location-page','blog','faq','indexing','redirect','speed','sitemap','canonical']);
export function createSlackWork({store,vault,now=Date.now}) {
  return async function closeWork({project,task,proof},ctx) {
    // Every answer carries its proof: nothing is closed unless proof.happened is true (only the success path below says so).
    const no=(text,reason='refused',extra={})=>{const proof={action:'close_work',happened:false,reason,client:project,task:String(task??'').slice(0,80),...extra};return {text:JSON.stringify({exactReply:text,proof}),exactReply:text,proof,isError:false,wrote:false};};
    const member=store.teamMember(ctx.fromSlackId);
    if(!/^done\s*:/i.test(ctx.text) || !member?.does)return no('I can close website or content work only when it fits your Does notes. Please ask Kalraj.','not-allowed');
    let url;try{url=new URL(proof);}catch{return no('Please include the proof link after done:.','no-proof-link');}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||!ctx.text.includes(proof))return no('Please put the proof link in your own done: message.','proof-not-in-message');
    for(let attempt=0;attempt<3;attempt++){
      const snap=await vault.read(['workItem']);
      const candidates=(snap?.tables.workItem??[]).filter(w=>w.projectId===project && (w.id===task || w.title?.toLowerCase()===String(task).toLowerCase()));
      if(candidates.length!==1)return no('Please give the exact task title or task id so I close the right one.','task-not-exact');
      const w=candidates[0];
      const norm=v=>String(v).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      if(!norm(ctx.text).includes(norm(w.id))&&!norm(ctx.text).includes(norm(w.title)))return no(`Please say done: ${w.title}, followed by the proof link.`,'task-not-named');
      if(!SLACK_WORK_KINDS.has(w.kind)||!fitsDoes(member,w)||(w.owner && w.owner.toLowerCase()!==member.name.toLowerCase()))return no('This task stays with Kalraj or its named owner. I can only close your website or content work.','not-yours');
      if(w.status==='done')return no('That task is already marked done.','already-done',{taskId:w.id,title:w.title,stateBefore:w.status});
      if(!['planned','doing'].includes(w.status))return no('That task is not open. Ask Kalraj.','not-open',{taskId:w.id,title:w.title,stateBefore:w.status});
      const mc=monthContext(now());
      const updated=patchWorkItem(w,{status:'done',doneBy:'owner',evidenceUrls:[...new Set([...(w.evidenceUrls??[]),proof])],evidence:`${member.name} marked this done in Slack. Proof link supplied by the team: ${proof}`,updatedBy:`slack:${member.slackId}`},{now:now(),today:mc.today,month:mc.thisMonth});
      const result=await vault.patch([{op:'put',table:'workItem',keyPath:'id',row:updated}],snap.mtimeMs);
      if(result.ok){store.recordCompletion({task:w.id,client:project,title:w.title,by:member.name,proof});{const text=`Marked done: ${w.title}. Proof saved. Kalraj will see it in his morning queue.`;const proof={action:'close_work',happened:true,client:project,taskId:w.id,title:w.title,stateBefore:w.status,stateAfter:'done',by:member.name};return {text:JSON.stringify({exactReply:text,proof}),exactReply:text,proof,isError:false,wrote:true};}}
      if(result.status!==412)throw new Error('Could not save this task.');
    }
    return no('The task changed while I was saving it, so nothing was closed. Please try again.','save-conflict');
  };
}

/** Kinds nobody logs from Slack: they spend money or are the owner's alone (disavow never exists here). */
export const SLACK_NO_LOG_KINDS = new Set(['disavow', 'link-purchase', 'guest-post', 'pr', 'cloud-links', 'citations-campaign']);

/**
 * "Log hunchotints.com/window-tinting Schema Update today": DONE work to record, not a request for anyone. It is written the way the app and the MCP's
 * create_work_item write it: a work item with status done on the client's Work Log (same store, same row builder, same tracking-first lock), made by the person
 * who asked. The owner may log for any client; a team member logs their own website or content work (their Does notes); nobody logs spend or approvals.
 * Every answer carries a proof: happened, the item id, client, page, date.
 */
export function createSlackWorkLog({store,vault,assertAllowed=null,now=Date.now}) {
  return async function logDone({project,projectName,kind,page,work,done_on},ctx) {
    const reply=(text,proof)=>({text:JSON.stringify({exactReply:text,proof}),exactReply:text,proof,isError:false,wrote:!!proof.happened});
    const no=(text,reason,extra={})=>reply(text,{action:'log_done_work',happened:false,reason,client:project,...extra});
    const member=store.teamMember(ctx.fromSlackId);
    const mc=monthContext(now());
    const def=kind?WORK_KIND_BY_KEY.get(kind):null;
    if(!def)return no(`Which kind of work was it? For example: schema, title & meta, on-page copy, internal links, a new page, a redirect.`,'kind-unclear');
    if(SLACK_NO_LOG_KINDS.has(kind))return no(`${def.label} involves spend or approval, so it isn't logged from Slack. Kalraj records it in RankLens.`,'spend-or-approval',{kind});
    if(!ctx.isOwner){
      if(!SLACK_WORK_KINDS.has(kind)||!fitsDoes(member??{},{kind,title:work??'',kindLabel:def.label}))return no(`${def.label} isn't website or content work in your Does notes, so Kalraj logs it. I've logged nothing.`,'not-yours',{kind});
    }
    let url=null;
    if(page){
      const p=String(page).trim();
      try{url=new URL(/^https?:\/\//i.test(p)?p:`https://${p}`);}catch{return no(`I couldn't read "${String(page).slice(0,80)}" as a page address. Which page was it?`,'bad-page',{kind});}
      if(!url.hostname.includes('.'))return no(`I couldn't read "${String(page).slice(0,80)}" as a page address. Which page was it?`,'bad-page',{kind});
    } else if(def.subject==='page')return no(`Which page was the ${def.label.toLowerCase()} on? Give its address.`,'page-unclear',{kind});
    const doneOn=/^\d{4}-\d{2}-\d{2}$/.test(done_on??'')?done_on:mc.today;
    if(doneOn>mc.today)return no(`${doneOn} is in the future: work is logged on the day it was done, not before.`,'future-date',{kind});
    if(assertAllowed){
      try{await assertAllowed({id:project,name:projectName},[kind]);}
      catch(e){return no(String(e?.message||e).slice(0,300),'tracking-not-ready',{kind});}
    }
    const pageValue=url?`${url.origin}${url.pathname==='/'?'':url.pathname.replace(/\/+$/,'')}${url.search}`:undefined;
    const dedupeKey=`slack|${kind}|${(pageValue??'site').toLowerCase()}|${doneOn}`;
    const id=`wi|slack|${project}|${createHash('sha1').update(dedupeKey).digest('hex').slice(0,16)}`;
    const who=member?.name??ctx.fromName??'someone';
    const title=`${def.label}${work&&!new RegExp(`^${def.label}$`,'i').test(work.trim())?`: ${String(work).trim().slice(0,120)}`:''}`;
    for(let attempt=0;attempt<3;attempt++){
      const snap=await vault.read(['workItem']);
      const existing=(snap?.tables.workItem??[]).find(w=>w.id===id||(w.projectId===project&&w.dedupeKey===dedupeKey));
      if(existing)return reply(`That is already logged: "${existing.title}" for ${projectName}${pageValue?`, ${pageValue}`:''}, done ${existing.doneOn??doneOn} (work item ${String(existing.id).slice(-8)}). I didn't add a second one.`,{action:'log_done_work',happened:true,created:false,itemId:existing.id,client:project,kind,page:pageValue??null,doneOn:existing.doneOn??doneOn,by:who});
      const row=buildWorkItem({kind,title,projectId:project,status:'done',doneOn,subjectKind:def.subject==='page'||pageValue?'page':def.subject,subjectValue:pageValue,evidence:`${who} logged this as done in Slack on ${mc.today}: ${String(ctx.text??'').replace(/<[^>]+>/g,'').trim().slice(0,300)}`,dedupeKey,createdBy:`slack:${ctx.fromSlackId}`},id,{now:now(),today:mc.today,month:mc.thisMonth});
      row.doneBy='owner';
      const result=await vault.patch([{op:'insert',table:'workItem',keyPath:'id',row}],snap.mtimeMs);
      if(result.ok){
        if(!ctx.isOwner)try{store.recordCompletion({task:id,client:project,title,by:who,proof:'logged in Slack by the person who did the work'});}catch{/* the morning queue note is a bonus */}
        return reply(`Logged as done: ${title} for ${projectName}${pageValue?`, ${pageValue}`:''}, done ${doneOn} (work item ${id.slice(-8)}, by ${who}). It shows in RankLens under ${projectName} → Work Log${ctx.isOwner?'':'; Kalraj will see it in his morning queue'}.`,{action:'log_done_work',happened:true,created:true,itemId:id,client:project,kind,page:pageValue??null,doneOn,by:who});
      }
      if(result.status!==412)throw new Error('Could not save the work item.');
    }
    return no('The Work Log changed while I was saving, so nothing was logged. Please try again.','save-conflict',{kind});
  };
}
