// Native Business Profile performance: read-only Google adapter, dated imports and durable period evidence.
// This never edits a profile, grants permission, or uses a paid rank provider.
import crypto from 'node:crypto';
import { readJsonBody } from './v1Api.mjs';

export const GBP_PERFORMANCE_VERSION = '2026-11-06-gbp-performance-v1';
export const SCOPE_BUSINESS_MANAGE = 'https://www.googleapis.com/auth/business.manage';
export const GBP_METRICS = ['CALL_CLICKS','BUSINESS_DIRECTION_REQUESTS','WEBSITE_CLICKS','BUSINESS_IMPRESSIONS_DESKTOP_MAPS','BUSINESS_IMPRESSIONS_DESKTOP_SEARCH','BUSINESS_IMPRESSIONS_MOBILE_MAPS','BUSINESS_IMPRESSIONS_MOBILE_SEARCH'];
export const GBP_CAVEAT = 'Profile actions may include organic and advertising exposure. Call-button taps are not answered calls; direction requests are not confirmed visits. Actions, website sessions and lead events are separate measures and must not be added into customers.';
const bad=(status,code,message)=>Object.assign(new Error(message),{status,code});
const parse=(s,fallback=null)=>{try{return JSON.parse(s);}catch{return fallback;}};
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validZone=z=>{try{new Intl.DateTimeFormat('en',{timeZone:z});return !!z;}catch{return false;}};
const dayOf = date => {
  const day = `${date?.year}-${String(date?.month??'').padStart(2,'0')}-${String(date?.day??'').padStart(2,'0')}`;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day+'T00:00:00Z')) || new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day) throw bad(400,'invalid-source-date','A performance row needs a valid source calendar day.');
  return day;
};
function periodOf(month){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month??''))throw bad(400,'invalid-month','Use month yyyy-mm.');
  const [year,m]=month.split('-').map(Number);return {start:month+'-01',end:new Date(Date.UTC(year,m,0)).toISOString().slice(0,10)};
}
const allDays=p=>{const out=[];for(let at=Date.parse(p.start+'T00:00:00Z');at<=Date.parse(p.end+'T00:00:00Z');at+=86400000)out.push(new Date(at).toISOString().slice(0,10));return out;};
const valueOf=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw bad(400,'invalid-metric','Performance counts must be non-negative whole numbers.');return n;};
function mappingOf(raw){
  if(!/^accounts\/[a-zA-Z0-9_-]+$/.test(raw?.account??''))throw bad(400,'invalid-account','Choose an authorized accounts/... resource.');
  if(!/^locations\/[a-zA-Z0-9_-]+$/.test(raw?.location??''))throw bad(400,'invalid-location','Choose an authorized locations/... resource.');
  if(!validZone(raw.timeZone))throw bad(400,'source-zone-required','Record the location reporting time zone from the profile or native export.');
  return {account:raw.account,location:raw.location,timeZone:raw.timeZone};
}
/** Native JSON response -> one metric per source day; duplicate records never inflate totals. */
export function normalizeGbpDaily(body,period){
  const rows=new Map();
  for(const group of body?.multiDailyMetricTimeSeries??[])for(const series of group.dailyMetricTimeSeries??[]){
    const metric=series.dailyMetric;if(!GBP_METRICS.includes(metric))continue;
    // No selected metrics currently have sub-entity dimensions; refusing them avoids silently summing incompatible scopes.
    if(series.dailySubEntityType && Object.keys(series.dailySubEntityType).length)throw bad(422,'unsupported-subentity','A performance series has an unsupported sub-entity scope.');
    for(const x of series.timeSeries?.datedValues??[]){const day=dayOf(x.date);if(day<period.start||day>period.end)continue;const value=valueOf(x.value);const key=metric+'|'+day;
      if(rows.has(key)&&rows.get(key).value!==value)throw bad(422,'conflicting-source-row','Two different readings exist for the same metric and day.');
      rows.set(key,{metric,day,value});
    }
  }
  return [...rows.values()].sort((a,b)=>a.metric.localeCompare(b.metric)||a.day.localeCompare(b.day));
}
export function normalizeGbpDiscovery(rows){
  const out=new Map();for(const r of rows??[]){const query=String(r.searchKeyword??r.query??'').trim();if(!query)continue;
    const v=r.insightsValue??r;const value=valueOf(v.value),threshold=valueOf(v.threshold);
    if(value!=null&&threshold!=null)throw bad(400,'invalid-discovery','A discovery row is an exact count or a threshold, never both.');
    if(value==null&&threshold==null)continue;
    const key=query.toLowerCase();const cell={query,value,threshold};
    if(out.has(key)&&JSON.stringify(out.get(key))!==JSON.stringify(cell))throw bad(422,'conflicting-discovery','A discovery query has conflicting values.');out.set(key,cell);
  }return [...out.values()].sort((a,b)=>(b.value??-1)-(a.value??-1)||a.query.localeCompare(b.query));
}
/** Only exact, approved Google hosts and GET requests are used. */
export function createGbpPerformanceGoogle({getToken,hasScope,fetchImpl=fetch,timeoutMs=20000}){
  const ready=async()=>{if(!await hasScope?.(SCOPE_BUSINESS_MANAGE))throw bad(409,'business-manage-permission-missing','The owner must grant business.manage to the Google connection; the Cloud project also needs Business Profile API access approval.');};
  async function get(base,path,params={}){
    await ready();const url=new URL(path,base);for(const [k,v]of Object.entries(params))if(v!=null)for(const one of Array.isArray(v)?v:[v])url.searchParams.append(k,String(one));
    const token=await getToken();if(!token)throw bad(409,'google-disconnected','Connect an authorized Google account first.');
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeoutMs);
    try{const r=await fetchImpl(url.toString(),{method:'GET',headers:{authorization:`Bearer ${token}`},signal:abort.signal});const b=await r.json().catch(()=>null);
      if(!r.ok)throw bad(r.status===401?409:r.status===403?424:r.status,'google-'+r.status,r.status===403?'Google denied Business Profile access. Verify Cloud API approval and account/location permission.':`Google Business Profile returned HTTP ${r.status}.`);return b??{};
    }finally{clearTimeout(timer);}
  }
  async function paged(base,path,key,params={}){const rows=[],seen=new Set();let pageToken;do{const b=await get(base,path,{...params,pageToken});rows.push(...(b[key]??[]));pageToken=b.nextPageToken;if(pageToken&&seen.has(pageToken))throw bad(502,'pagination-loop','Google returned a repeated page token.');if(pageToken)seen.add(pageToken);if(seen.size>1000)throw bad(502,'pagination-limit','Google performance pagination exceeded its limit.');}while(pageToken);return rows;}
  return {
    ready,
    accounts:()=>paged('https://mybusinessaccountmanagement.googleapis.com','/v1/accounts','accounts',{pageSize:20}),
    locations:account=>{if(!/^accounts\/[a-zA-Z0-9_-]+$/.test(account??''))throw bad(400,'invalid-account','Use accounts/...');return paged('https://mybusinessbusinessinformation.googleapis.com',`/v1/${account}/locations`,'locations',{readMask:'name,title,storefrontAddress,websiteUri',pageSize:100});},
    async read(location,period){
      if(!/^locations\/[a-zA-Z0-9_-]+$/.test(location??''))throw bad(400,'invalid-location','Use locations/...');
      const dateParams={};for(const [label,day]of [['start_date',period.start],['end_date',period.end]]){const [y,m,d]=day.split('-').map(Number);dateParams[`dailyRange.${label}.year`]=y;dateParams[`dailyRange.${label}.month`]=m;dateParams[`dailyRange.${label}.day`]=d;}
      const daily=await get('https://businessprofileperformance.googleapis.com',`/v1/${location}:fetchMultiDailyMetricsTimeSeries`,{dailyMetrics:GBP_METRICS,...dateParams});
      const [year,month]=period.start.split('-').map(Number);let discovery=[],discoveryError=null;
      try{discovery=await paged('https://businessprofileperformance.googleapis.com',`/v1/${location}/searchkeywords/impressions/monthly`,'searchKeywordsCounts',{'monthlyRange.start_month.year':year,'monthlyRange.start_month.month':month,'monthlyRange.end_month.year':year,'monthlyRange.end_month.month':month,pageSize:100});}catch(e){discoveryError={code:e.code??'unread',message:e.message};}
      return {daily,discovery,discoveryError};
    }
  };
}

/** Existing report DB stores source observations and history, never a second work ledger. */
export function createGbpPerformance({db,google=null,readProject=async()=>null,sendJson,now=Date.now}){
  db.exec(`CREATE TABLE IF NOT EXISTS gbp_performance_mapping(client TEXT PRIMARY KEY,body TEXT NOT NULL,updated_at INTEGER NOT NULL,history TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS gbp_performance_period(client TEXT NOT NULL,month TEXT NOT NULL,body TEXT NOT NULL,hash TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(client,month));
    CREATE TABLE IF NOT EXISTS gbp_performance_history(client TEXT NOT NULL,month TEXT NOT NULL,hash TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(client,month,hash));
    CREATE TABLE IF NOT EXISTS gbp_performance_refresh(client TEXT NOT NULL,month TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,error TEXT,PRIMARY KEY(client,month));`);
  const prep=s=>db.prepare(s),active=new Map();
  let tickRun=null;
  const mapping=client=>parse(prep('SELECT body FROM gbp_performance_mapping WHERE client=?').get(String(client))?.body);
  const stored=(client,month)=>parse(prep('SELECT body FROM gbp_performance_period WHERE client=? AND month=?').get(String(client),month)?.body);
  async function project(client){const p=await readProject(client);if(!p||p.deletedAt||p.trashedAt)throw bad(404,'client-not-found','No active client with that id.');return p;}
  function save(client,month,body){const fingerprint=hash({...body,fetchedAt:null}),existing=prep('SELECT hash FROM gbp_performance_period WHERE client=? AND month=?').get(client,month);
    // Same source observation is idempotent, including imported retries and server restarts.
    if(existing?.hash===fingerprint)return {changed:false,part:stored(client,month)};
    prep('INSERT OR IGNORE INTO gbp_performance_history(client,month,hash,body,at) VALUES(?,?,?,?,?)').run(client,month,fingerprint,JSON.stringify(body),now());
    prep('INSERT INTO gbp_performance_period(client,month,body,hash,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(client,month) DO UPDATE SET body=excluded.body,hash=excluded.hash,updated_at=excluded.updated_at').run(client,month,JSON.stringify(body),fingerprint,now());return {changed:true,part:body};
  }
  function fromRows({client,month,map,rows,discovery,discoveryError=null,source,exportedAt=null,sourceFile=null,fetchedAt}){
    const period=periodOf(month),days=allDays(period),metrics={};
    for(const metric of GBP_METRICS){const cells=rows.filter(x=>x.metric===metric&&x.value!=null),covered=new Set(cells.map(x=>x.day));metrics[metric]={value:cells.length?cells.reduce((n,x)=>n+x.value,0):null,state:cells.length===days.length?'measured':cells.length?'insufficient-sample':'not-checked-in-period',days:covered.size,expectedDays:days.length,firstDay:cells[0]?.day??null,lastDay:cells.at(-1)?.day??null};}
    const any=Object.values(metrics).some(x=>x.value!=null),complete=Object.values(metrics).every(x=>x.state==='measured');
    return {version:GBP_PERFORMANCE_VERSION,client,month,period,timeZone:map.timeZone,account:map.account,location:map.location,state:complete?'measured':any?'insufficient-sample':'not-checked-in-period',reason:complete?null:any?'Only the dated source days shown are covered; partial counts are not whole-month totals.':'No usable native profile actions were supplied for this period.',source,fetchedAt,exportedAt,sourceFile,metrics,discovery:normalizeGbpDiscovery(discovery),discoveryState:discoveryError?'unread':discovery?'measured':'not-checked-in-period',discoveryError,rows,caveat:GBP_CAVEAT};
  }
  async function read({clientId,month}){await project(clientId);const period=periodOf(month),map=mapping(clientId),part=stored(clientId,month);const refreshRow=prep('SELECT * FROM gbp_performance_refresh WHERE client=? AND month=?').get(clientId,month);
    if(part){
      const failed=refreshRow?.state==='failed' && refreshRow.at >= (part.fetchedAt??0);
      const moved=map && (map.account!==part.account || map.location!==part.location || map.timeZone!==part.timeZone);
      return {...part,...(failed||moved?{dataState:part.state,state:'stale',reason:moved?'The authorized profile mapping changed; stored evidence belongs to the earlier location/scope. Refresh this period.':`The latest native source refresh failed. Showing previously stored evidence from ${new Date(part.fetchedAt).toISOString()}; review the refresh error.`}:{}),refresh:refreshRow?{state:refreshRow.state,at:refreshRow.at,error:parse(refreshRow.error)}:null,mapping:map};
    }
    let reason=!map?'An authorized Google account/location mapping has not been recorded.':'Native profile performance has not been read for this period.';
    if(google){try{await google.ready();}catch(e){reason+=' '+e.message;}}else reason+=' The native Google adapter is unavailable.';
    return {version:GBP_PERFORMANCE_VERSION,client:clientId,month,period,state:map?'not-checked-in-period':'disconnected',reason,timeZone:map?.timeZone??null,mapping:map,metrics:{},discovery:[],caveat:GBP_CAVEAT,refresh:refreshRow?{state:refreshRow.state,at:refreshRow.at,error:parse(refreshRow.error)}:null};
  }
  async function setMapping({clientId,account,location,timeZone,ownerConfirmed=false,dryRun=true,by='owner'}){
    await project(clientId);const map=mappingOf({account,location,timeZone}),before=mapping(clientId);
    if(dryRun)return {dryRun:true,before,after:map,requires:'Owner confirmation and account/location authorization; this does not change Google.'};
    if(!ownerConfirmed)throw bad(409,'owner-confirmation-required','The owner must confirm the Google account and location mapping.');
    if(!google)throw bad(424,'adapter-unavailable','Google Business Profile adapter is unavailable. Dated native exports can still be imported.');
    const accounts=await google.accounts();if(!accounts.some(x=>x.name===map.account))throw bad(403,'account-not-authorized','This Google connection cannot access that account.');
    const locations=await google.locations(map.account);if(!locations.some(x=>x.name===map.location))throw bad(403,'location-not-authorized','This Google connection cannot access that location in this account.');
    if(before && before.account===map.account && before.location===map.location && before.timeZone===map.timeZone)return {changed:false,mapping:before};
    const cur=prep('SELECT history,updated_at FROM gbp_performance_mapping WHERE client=?').get(clientId),history=parse(cur?.history,[]);if(before)history.push({mapping:before,at:cur.updated_at});
    prep('INSERT INTO gbp_performance_mapping(client,body,updated_at,history) VALUES(?,?,?,?) ON CONFLICT(client) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at,history=excluded.history').run(clientId,JSON.stringify({...map,confirmedBy:by,confirmedAt:now()}),now(),JSON.stringify(history));return {changed:true,mapping:mapping(clientId)};
  }
  async function refresh({clientId,month}){
    await project(clientId);const period=periodOf(month),key=clientId+'|'+month;if(active.has(key))return active.get(key);
    const run=(async()=>{const map=mapping(clientId);if(!map)throw bad(409,'mapping-required','Record the owner-confirmed Google account/location mapping first.');if(!google)throw bad(424,'adapter-unavailable','Google Business Profile adapter is unavailable.');
      prep('INSERT INTO gbp_performance_refresh(client,month,state,at,error) VALUES(?,?,?, ?,NULL) ON CONFLICT(client,month) DO UPDATE SET state=excluded.state,at=excluded.at,error=NULL').run(clientId,month,'refreshing',now());
      try{await google.ready();const raw=await google.read(map.location,period),rows=normalizeGbpDaily(raw.daily,period);const part=fromRows({client:clientId,month,map,rows,discovery:raw.discovery,discoveryError:raw.discoveryError,source:'Google Business Profile Performance API',fetchedAt:now()});const result=save(clientId,month,part);prep('UPDATE gbp_performance_refresh SET state=?,at=?,error=NULL WHERE client=? AND month=?').run('complete',now(),clientId,month);return result;}
      catch(e){prep('UPDATE gbp_performance_refresh SET state=?,at=?,error=? WHERE client=? AND month=?').run('failed',now(),JSON.stringify({code:e.code??'unread',message:e.message}),clientId,month);throw e;}
    })().finally(()=>active.delete(key));active.set(key,run);return run;
  }
  async function importExport({clientId,month,export:raw,dryRun=true}){
    await project(clientId);const period=periodOf(month),map=mappingOf(raw),exportedAt=Date.parse(raw?.exportedAt??'');
    if(!Number.isFinite(exportedAt)||exportedAt>now())throw bad(400,'export-date-required','Record the actual native-export timestamp; future dates are refused.');
    // Native rows use the location's calendar day, not the server's UTC date.
    const sourceDay=at=>new Intl.DateTimeFormat('en-CA',{timeZone:map.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
    const latestSourceDay=[sourceDay(exportedAt),sourceDay(now())].sort()[0];
    if(!raw.sourceFile||typeof raw.sourceFile!=='string'||raw.sourceFile.length>1000)throw bad(400,'source-file-required','Record the native export filename or evidence URL.');
    if(raw.period?.start!==period.start||raw.period?.end!==period.end)throw bad(400,'period-mismatch','The dated native export must name the exact requested reporting period.');
    const days=new Set(allDays(period)),seen=new Map();for(const r of raw.rows??[]){if(!GBP_METRICS.includes(r.metric))throw bad(400,'unknown-metric','Use an official Business Profile Performance metric name.');if(!days.has(r.day))throw bad(400,'source-date-outside-period','An import row is outside its declared reporting period.');if(r.day>latestSourceDay)throw bad(400,'source-date-after-export','A performance row is after the native export or current day in the location reporting time zone.');const value=valueOf(r.value),key=r.metric+'|'+r.day;if(seen.has(key)&&seen.get(key).value!==value)throw bad(422,'conflicting-source-row','The export contains conflicting values for a metric and day.');seen.set(key,{metric:r.metric,day:r.day,value});}
    const rows=[...seen.values()].sort((a,b)=>a.metric.localeCompare(b.metric)||a.day.localeCompare(b.day));
    const part=fromRows({client:clientId,month,map,rows,discovery:raw.discovery??null,source:'Google Business Profile native export',exportedAt,sourceFile:raw.sourceFile,fetchedAt:exportedAt});
    if(dryRun)return {dryRun:true,part,changed:JSON.stringify(stored(clientId,month))!==JSON.stringify(part)};return save(clientId,month,part);
  }
  // Called by the existing monthly reporting pass. Only owner-confirmed mappings can be read.
  // Failed/missing consent never prevents the other clients or report sources from building.
  function tick({month,retryAfterMs=86400000}={}){
    if(tickRun)return tickRun;
    periodOf(month);
    tickRun=(async()=>{const out={month,refreshed:0,skipped:0,failed:0,exceptions:[]};
      for(const row of prep('SELECT client FROM gbp_performance_mapping ORDER BY client').all()){
        const last=prep('SELECT at,state FROM gbp_performance_refresh WHERE client=? AND month=?').get(row.client,month);
        if(last&&now()-last.at<(last.state==='refreshing'?300000:retryAfterMs)){out.skipped++;continue;}
        try{await refresh({clientId:row.client,month});out.refreshed++;}catch(e){out.failed++;out.exceptions.push({client:row.client,code:e.code??'unread',reason:e.message});}
      }return out;
    })().finally(()=>tickRun=null);return tickRun;
  }
  async function handle(req,res,url){const base='/api/reports/gbp-performance';if(!url.pathname.startsWith(base))return false;
    try{const clientId=url.searchParams.get('client'),month=url.searchParams.get('month');let body;
      if(req.method==='GET'&&url.pathname===base)body={part:await read({clientId,month})};
      else if(req.method==='GET'&&url.pathname===base+'/accounts'){if(!google)throw bad(424,'adapter-unavailable','Google adapter unavailable.');body={accounts:await google.accounts()};}
      else if(req.method==='GET'&&url.pathname===base+'/locations'){if(!google)throw bad(424,'adapter-unavailable','Google adapter unavailable.');body={locations:await google.locations(url.searchParams.get('account'))};}
      else if(req.method==='POST'){const b=await readJsonBody(req,2_000_000);if(url.pathname===base+'/mapping')body=await setMapping({...b,clientId});else if(url.pathname===base+'/refresh')body=await refresh({clientId,month});else if(url.pathname===base+'/import')body=await importExport({...b,clientId,month});else throw bad(404,'not-found','No such profile-performance action.');}
      else throw bad(405,'method','Unsupported method.');sendJson(res,200,{ok:true,...body});
    }catch(e){sendJson(res,e.status??500,{ok:false,code:e.code??'gbp-performance',message:e.status?e.message:'Profile performance could not be read.'});}return true;
  }
  return {read,mapping,setMapping,refresh,importExport,tick,handle,accounts:()=>google?.accounts(),locations:account=>google?.locations(account)};
}
