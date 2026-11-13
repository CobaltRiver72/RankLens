import {patchWorkItem} from '../src/lib/work/model.ts';
import {fitsDoes} from './slackWorkflow.mjs';
import {monthContext} from './slackTools.mjs';
export const SLACK_WORK_KINDS = new Set(['entity','internal-links','schema','headings','title-meta','copy','images','nap','socials','schema-sameas','homepage-fixes','new-page','service-page','location-page','blog','faq','indexing','redirect','speed','sitemap','canonical']);
export function createSlackWork({store,vault,now=Date.now}) {
  return async function closeWork({project,task,proof},ctx) {
    const no=text=>({text:JSON.stringify({exactReply:text}),exactReply:text,isError:false,wrote:false});
    const member=store.teamMember(ctx.fromSlackId);
    if(!/^done\s*:/i.test(ctx.text) || !member?.does)return no('I can close website or content work only when it fits your Does notes. Please ask Kalraj.');
    let url;try{url=new URL(proof);}catch{return no('Please include the proof link after done:.');}
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||!ctx.text.includes(proof))return no('Please put the proof link in your own done: message.');
    for(let attempt=0;attempt<3;attempt++){
      const snap=await vault.read(['workItem']);
      const candidates=(snap?.tables.workItem??[]).filter(w=>w.projectId===project && (w.id===task || w.title?.toLowerCase()===String(task).toLowerCase()));
      if(candidates.length!==1)return no('Please give the exact task title or task id so I close the right one.');
      const w=candidates[0];
      const norm=v=>String(v).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
      if(!norm(ctx.text).includes(norm(w.id))&&!norm(ctx.text).includes(norm(w.title)))return no(`Please say done: ${w.title}, followed by the proof link.`);
      if(!SLACK_WORK_KINDS.has(w.kind)||!fitsDoes(member,w)||(w.owner && w.owner.toLowerCase()!==member.name.toLowerCase()))return no('This task stays with Kalraj or its named owner. I can only close your website or content work.');
      if(w.status==='done')return no('That task is already marked done.');
      if(!['planned','doing'].includes(w.status))return no('That task is not open. Ask Kalraj.');
      const mc=monthContext(now());
      const updated=patchWorkItem(w,{status:'done',doneBy:'owner',evidenceUrls:[...new Set([...(w.evidenceUrls??[]),proof])],evidence:`${member.name} marked this done in Slack. Proof link supplied by the team: ${proof}`,updatedBy:`slack:${member.slackId}`},{now:now(),today:mc.today,month:mc.thisMonth});
      const result=await vault.patch([{op:'put',table:'workItem',keyPath:'id',row:updated}],snap.mtimeMs);
      if(result.ok){store.recordCompletion({task:w.id,client:project,title:w.title,by:member.name,proof});return no(`Marked done: ${w.title}. Proof saved. Kalraj will see it in his morning queue.`);}
      if(result.status!==412)throw new Error('Could not save this task.');
    }
    return no('The task changed while I was saving it. Please try again.');
  };
}
