import { monthContext } from './slackTools.mjs';
// All paths below are fixed GET reads served through RankLens's in-process transport.
// This adapter has no network provider and cannot accept an arbitrary URL or HTTP method.
export function createSlackData({get, reads, readReport, now = Date.now}) {
  const parse = async (name,args) => {
    const h = (await reads()).get(name);
    if (!h) throw new Error('Read unavailable');
    const r = await h(args);
    if (r.isError) throw new Error('Read unavailable');
    return JSON.parse(r.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'));
  };
  return async function readClient(id) {
    const q = encodeURIComponent(id), unavailable = [];
    const read = async (key,fn) => {try {return await fn();} catch {unavailable.push(key);return null;}};
    const [info,setup,website,gbp,rankings,grids,work,report] = await Promise.all([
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
    ]);
    return {info,setup,website,gbp,rankings,grids,tasks:work??[],report,services:info?.serviceTerms,competitors:info?.competitorDomains,gbpLink:info?.business?.hasMap ?? info?.business?.gbpUrl ?? null,gbpAccess:info?.business?.gbpAccess === true,unavailable};
  };
}
