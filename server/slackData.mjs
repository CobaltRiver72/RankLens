import { monthContext } from './slackTools.mjs';
// All paths below are fixed GET reads served through RankLens's in-process transport.
// This adapter has no network provider and cannot accept an arbitrary URL or HTTP method.
export function createSlackData({get, reads, readReport, readIssues = async()=>[], now = Date.now}) {
  const parse = async (name,args) => {
    const h = (await reads()).get(name);
    if (!h) throw new Error('Read unavailable');
    const r = await h(args);
    if (r.isError) throw new Error('Read unavailable');
    return JSON.parse(r.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'));
  };
  return async function readClient(id, {sections = null} = {}) {
    const q = encodeURIComponent(id), unavailable = [];
    const read = async (key,fn) => {if (sections && !sections.includes(key)) return null; try {return await fn();} catch {unavailable.push(key);return null;}};
    const [info,setup,website,gbp,rankings,grids,work,report,roster,health,changes,pageScores,issues] = await Promise.all([
      read('client facts',()=>parse('get_project',{project:id})),
      read('setup',()=>parse('onboarding_status',{project:id})),
      read('website',()=>get(`/api/linkmap/site-plan?client=${q}`)),
      read('GBP',()=>get(`/api/gbpx/checklist?client=${q}`)),
      read('rankings',()=>parse('positions_table',{project:id,devices:'both'})),
      read('map grid',()=>get(`/api/market/grid/scans?client=${q}`)),
      read('work',async()=>{
        const rows=[];let cursor;
        do { const page=await parse('list_work_items',{project:id,pageSize:500,...(cursor?{cursor}:{})});rows.push(...(page.rows??[]));cursor=page.nextCursor;} while(cursor);
        return rows;
      }),
      read('report',()=>readReport(id,monthContext(now()).lastMonth)),
      read('roster',()=>parse('list_tracked_keywords',{project:id,positions:false})),
      read('health',()=>parse('tracking_health_check',{project:id})),
      read('changes',()=>get(`/api/market/changes?client=${q}&from=${now()-7*86400_000}`)),
      read('page changes',()=>get(`/api/linkmap/results?client=${q}&kind=score_page`)),
      read('issues',()=>readIssues(id)),
    ]);
    if (website) {
      website.issues=issues??[];
      website.pageChanges=(pageScores?.results??[]).map(r=>({page:r.payload?.page ?? r.subjectKey,scoredAt:r.scoredAt,stale:!!r.stale,estimate:true,changes:r.payload?.changes??[]}));
    }
    if (rankings?.columns) rankings.rows=rankings.rows.map(r=>Array.isArray(r)?Object.fromEntries(rankings.columns.map((k,i)=>[k,r[i]])):r);
    return {info,setup,website,gbp,rankings,grids,health,changes,moneyKeywords:(roster?.keywords??[]).filter(k=>k.tier==='money').map(k=>k.query ?? k.keyword),tasks:work??[],report,services:info?.serviceTerms,competitors:info?.competitorDomains,gbpLink:info?.business?.hasMap ?? info?.business?.gbpUrl ?? null,gbpAccess:info?.business?.gbpAccess === true,unavailable};
  };
}

// Free, fixed-path price previews only. An unavailable or unscoped price stays unknown.
export async function quoteSlackFresh(get,id,text,data) {
  const q=encodeURIComponent(id);
  if (/grid|scan/i.test(text)) {
    const words=(data?.moneyKeywords??[]).filter(k=>text.toLowerCase().includes(k.toLowerCase()));
    const selected=words.length?words:(data?.moneyKeywords??[]).slice(0,20);
    if (!selected.length)return null;
    const plan=await get(`/api/market/grid/plan?client=${q}&keywords=${encodeURIComponent(selected.join('|'))}`);
    return `The saved grid for ${selected.join(', ')} costs $${plan.cost.usd} before any extra checks for thin results`;
  }
  if (/gbp|gmb|profile/i.test(text)) {
    const feature=/posts/i.test(text)?'posts':'reviews';
    const plan=await get(`/api/gbpx/plan?client=${q}&feature=${feature}`);
    return typeof plan.usd==='number'?`The ${feature} read costs $${plan.usd}`:null;
  }
  if (/rank|check/i.test(text)) {
    const plan=await get(`/api/market/preview?client=${q}&force=1`);
    return typeof plan.costUsd==='number'?`A full refresh of the saved rank schedule costs $${plan.costUsd}`:null;
  }
  return null;
}
