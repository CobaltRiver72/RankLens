// One existing workItem ledger; deterministic internal tasks, never Google publishing or report approval.
import { recurringScopeCandidates, WORK_SCOPE_VERSION } from '../src/lib/report/recurringScope.ts';
export { WORK_SCOPE_VERSION };
export function createReportWorkPlan({vault,now=Date.now,zone=()=> 'America/Los_Angeles',contextFor=async()=>({})}){
  const inFlight=new Map();
  async function once({clientId,month,dryRun=false}){
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('A real planned month is required.');
    const timeZone=typeof zone==='function'?await zone():zone;
    const today=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
    for(let attempt=0;attempt<3;attempt++){
      const snap=await vault.read(['project','workItem','servicePage']);
      const p=snap?.tables.project?.find(p=>p.id===clientId&&!p.trashedAt&&!p.deletedAt);
      if(!p)return {version:WORK_SCOPE_VERSION,created:0,reused:[],exceptions:[],skipped:'Client is inactive or missing.'};
      if(p.reportScope?.off)return {version:WORK_SCOPE_VERSION,created:0,reused:[],exceptions:[],skipped:'Client work-plan scope is switched off.'};
      const result=recurringScopeCandidates(p,month,snap.tables.servicePage??[],snap.tables.workItem??[],{now:now(),today,month:today.slice(0,7)},await contextFor(p,month));
      for(const row of result.puts)if(row.dedupeKey===`package:${month}:monthlyGbpOptimization`)row.reason='Monthly Google Business Profile optimization is included in the package.';
      if(dryRun||!result.puts.length)return {version:WORK_SCOPE_VERSION,created:0,wouldCreate:result.puts.length,...result,dryRun};
      const write=await vault.patch(result.puts.map(row=>({op:'insert',table:'workItem',keyPath:'id',row})),snap.mtimeMs);
      if(write.ok)return {version:WORK_SCOPE_VERSION,created:result.puts.length,...result,dryRun};
      if(write.status!==412)throw Error(`Could not save internal work plan (HTTP ${write.status}).`);
    }
    throw Error('The client changed during reconciliation; retry the report build.');
  }
  function reconcile(opts){const key=`${opts.clientId}|${opts.month}|${!!opts.dryRun}`;if(inFlight.has(key))return inFlight.get(key);const run=once(opts).finally(()=>inFlight.delete(key));inFlight.set(key,run);return run;}
  return {reconcile};
}
