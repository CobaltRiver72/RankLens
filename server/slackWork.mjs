import {patchWorkItem} from '../src/lib/work/model.ts';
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
