import {randomUUID} from 'node:crypto';
import {monthContext,monthName} from './slackTools.mjs';
// No model can approve. A signed Slack action names an issued, version-bound button.
// The monthly pass starts on the 4th (Pacific), like the reports' own auto-build: before then Search Console's last days aren't settled, and an
// early draft could be approved with incomplete numbers.
export function createSlackCycle({store,listReports,listApprovedReports,readReport,buildReport,reportPdf,approveReport,now=Date.now}) {
  let running;
  if(store.setting("approvedHandoffSince")===null)store.setSetting("approvedHandoffSince",now());
  async function tick(transport) {
    if(running)return running;
    running=once(transport).finally(()=>running=null);return running;
  }
  async function once({dm,uploadToUser,approvalButton}) {
    const mc=monthContext(now());
    const kalraj=store.team().find(m=>m.slackId===store.kalrajId());
    const ali=store.team().find(m=>/^ali\b/i.test(m.name));
    let since=store.setting('approvedHandoffSince');
    if(since===null){since=String(now());store.setSetting('approvedHandoffSince',since);}
    const activeKey=`monthly-active:${mc.lastMonth}`;
    if(Number(mc.today.slice(-2))>=4 && !store.hasDelivery(`monthly-summary:${mc.lastMonth}`))store.setSetting(activeKey,'1');
    if(kalraj && store.setting(activeKey)==='1') {
      const rows=await listReports(mc.lastMonth);
      const drafts=[];let failed=0;
      for(const r of rows.filter(r=>r.eligibility?.included!==false)){
        try {
          let current=await readReport(r.client,mc.lastMonth);
          if(current?.status==='approved')continue;
          const key=`monthly-built:${mc.lastMonth}:${r.client}`;
          if(!store.hasDelivery(key)){
            await buildReport(r.client,mc.lastMonth);
            store.claimDelivery(key);
          }
          current=await readReport(r.client,mc.lastMonth);
          if(current?.status==='draft')drafts.push({...r,builtAt:current.builtAt});
        } catch {failed++;}
      }
      if(failed && store.claimDelivery(`monthly-failed:${mc.today}`))await dm(kalraj.slackId,`${failed} drafts could not be built for ${monthName(mc.lastMonth)}. I will retry the free build. Please check the report setup.`);
      // ONE message for the whole month (2026-11-13: 36 separate messages were too many): the count, then each draft with its review link
      // and its own Approve button. Only drafts not offered before (or rebuilt since) are listed again.
      const items=[];
      for(const r of drafts){
        const key=`approval-button:${r.client}:${mc.lastMonth}:${r.builtAt}`;
        if(store.hasDelivery(key))continue;
        const nonce=randomUUID();
        store.issueApproval(nonce,{client:r.client,month:mc.lastMonth,builtAt:r.builtAt});
        if(store.claimDelivery(key))items.push({nonce,client:r.client,name:r.name,month:mc.lastMonth,builtAt:r.builtAt});
      }
      const firstTime=!failed && store.claimDelivery(`monthly-summary:${mc.lastMonth}`);
      const n=(k)=>`${k} draft${k===1?'':'s'}`;
      const head=firstTime?`${n(drafts.length)} ready for ${monthName(mc.lastMonth)}. Review each one before you approve it.`:`${n(items.length)} for ${monthName(mc.lastMonth)} changed since I last sent them. Review again before you approve.`;
      if(items.length)await approvalButton(kalraj.slackId,{head,month:mc.lastMonth,monthName:monthName(mc.lastMonth),items});
      else if(firstTime)await dm(kalraj.slackId,head);
      if(!failed)store.setSetting(activeKey,'0');
    }
    if(ali){
      for(const r of await listApprovedReports(Number(since))){
        if(r.status!=='approved' || !Number.isFinite(r.approvedAt) || r.approvedAt<Number(since))continue;
        const key=`approved-handoff:${r.client}:${r.month}:${r.approvedAt}`;
        if(store.hasDelivery(key))continue;
        const made=await reportPdf(r.client,r.month);
        if(made.stored?.status!=='approved')continue;
        const name=`${r.name??made.stored.report?.client?.name??r.client}-${r.month}-approved.pdf`.replace(/[^a-zA-Z0-9.-]/g,'-');
        if(store.claimDelivery(key))await uploadToUser(ali.slackId,{bytes:made.bytes,filename:name,title:name,comment:`${r.name??r.client}, ${monthName(r.month)} — approved by Kalraj.\nClient message draft: “Your ${monthName(r.month)} SEO report is ready. Please see the attached report. Let me know if you have any questions.”\nAli: please review and send it yourself.`});
      }
    }
  }
  async function approve(nonce,slackId) {
    if(!store.kalrajId() || slackId!==store.kalrajId())return {ok:false,text:'Only Kalraj can approve.'};
    const action=store.approval(nonce);
    if(!action)return {ok:false,text:'That approval button is not valid. Ask for the latest draft.'};
    const current=await readReport(action.client,action.month);
    if(current?.status==='approved')return {ok:true,text:'This report is already approved.'};
    if(!current || current.builtAt!==action.builtAt)return {ok:false,text:'The draft changed. Review the latest draft before you approve.'};
    // FIX 17: a report whose numbers disagree cannot be approved (approveMonthly refuses); Kalraj reads why, not a crash.
    try{await approveReport(action.client,action.month,action.builtAt);}catch(e){if(e?.code==='numbers-disagree')return {ok:false,text:`${current?.report?.client?.name||current?.name||'This report'}, ${monthName(action.month)}: not approved. ${e.message}`};throw e;}
    const label=current?.report?.client?.name||current?.name||'The report';
    return {ok:true,text:`${label}, ${monthName(action.month)}: approved. Ali will get the approved PDF and a message draft. Nothing was sent to the client.`};
  }
  return {tick,approve};
}
