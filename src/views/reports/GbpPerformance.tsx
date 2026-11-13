import {startGbpConnect} from "@/lib/gsc/auth";
import * as React from 'react';
import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import type {GbpPerformancePart} from '@/lib/report/gbpPart';
import {plainSourceStatus} from '@/lib/report/readinessWords';

const LABEL:Record<string,string>={CALL_CLICKS:'Call-button taps',BUSINESS_DIRECTION_REQUESTS:'Direction requests',WEBSITE_CLICKS:'Website-link clicks',BUSINESS_IMPRESSIONS_DESKTOP_MAPS:'Profile appearances on Maps, computer',BUSINESS_IMPRESSIONS_DESKTOP_SEARCH:'Profile appearances on Search, computer',BUSINESS_IMPRESSIONS_MOBILE_MAPS:'Profile appearances on Maps, phone',BUSINESS_IMPRESSIONS_MOBILE_SEARCH:'Profile appearances on Search, phone'};
async function api(path:string,body?:unknown){const r=await fetch('/api/reports/gbp-performance'+path,{cache:'no-store',...(body!==undefined?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});const b=await r.json();if(!r.ok||b.ok===false)throw Error(b.message??`Could not read profile performance (${r.status}).`);return b;}
/** Owner-facing source management. Reads and imports only; never updates a Google profile. */
export function GbpPerformance({clientId,month}:{clientId:string;month:string}){
  const [part,setPart]=React.useState<GbpPerformancePart|null>(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
  const [accounts,setAccounts]=React.useState<{name:string;accountName?:string}[]>([]),[locations,setLocations]=React.useState<{name:string;title?:string}[]>([]);
  const [account,setAccount]=React.useState(''),[location,setLocation]=React.useState(''),[timeZone,setTimeZone]=React.useState('');
  const [raw,setRaw]=React.useState(''),[preview,setPreview]=React.useState<{kind:'mapping'|'import';body:unknown;value:unknown}|null>(null);
  const query=`?client=${encodeURIComponent(clientId)}&month=${month}`;
  const load=React.useCallback(async()=>{const b=await api(`?client=${encodeURIComponent(clientId)}&month=${month}`);setPart(b.part);},[clientId,month]);
  React.useEffect(()=>{setPreview(null);void load().catch(e=>setError(e.message));},[load]);
  async function run(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
  return <Card className="space-y-3 p-4">
    <h3 className="font-semibold">Google listing actions</h3>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    <p className="text-sm">{part?plainSourceStatus('Google Business Profile',part.state,part.reason??''):'Reading source status…'}</p>
    {part?.source&&<p className="text-xs text-muted-foreground">{part.source}; {part.period.start} to {part.period.end}; {part.timeZone??'source time zone not recorded'}. {part.exportedAt?`Exported ${new Date(part.exportedAt).toISOString()}.`:part.fetchedAt?`Read ${new Date(part.fetchedAt).toISOString()}.`:''}</p>}
    {!!part&&Object.entries(part.metrics).length>0&&<table className="w-full text-sm"><thead><tr><th className="text-left">Native action</th><th>Recorded count</th><th>Days covered</th></tr></thead><tbody>{Object.entries(part.metrics).map(([metric,m])=><tr key={metric}><td>{LABEL[metric]??metric}</td><td className="text-center">{m.value??'Unavailable'}</td><td className="text-center">{m.days} of {m.expectedDays}; {m.state}</td></tr>)}</tbody></table>}
    <p className="text-xs text-muted-foreground">Call-button taps are not answered calls. Direction requests are not confirmed visits. Profile actions can include organic and advertising exposure. They remain separate from Analytics website sessions and recorded lead events.</p>
    <Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{await api('/refresh'+query,{});await load();})}>Refresh authorized source</Button>
    <details className="space-y-2"><summary className="cursor-pointer text-sm font-medium">Choose the authorized account and location</summary>
      <p className="text-xs text-muted-foreground">Google asks for Business Profile management permission for this reporting API. RankLens uses it here to read performance only. Google API access approval is also required. This form records an authorized location and does not edit the profile.</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{await startGbpConnect();await load();})}>Grant Google listing reporting permission</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>setAccounts((await api('/accounts')).accounts))}>Read authorized accounts</Button>
      <label className="block text-sm">Account<select className="ml-2 rounded border p-2" value={account} onChange={e=>{setAccount(e.target.value);setLocation('');setPreview(null);}}><option value="">Choose account</option>{accounts.map(a=><option key={a.name} value={a.name}>{a.accountName??a.name}</option>)}</select></label>
      <Button size="sm" variant="outline" disabled={busy||!account} onClick={()=>void run(async()=>setLocations((await api('/locations?account='+encodeURIComponent(account))).locations))}>Read locations</Button>
      <label className="block text-sm">Location<select className="ml-2 rounded border p-2" value={location} onChange={e=>{setLocation(e.target.value);setPreview(null);}}><option value="">Choose location</option>{locations.map(l=><option key={l.name} value={l.name}>{l.title??l.name}</option>)}</select></label>
      <label className="block text-sm">Location reporting time zone<Input value={timeZone} placeholder="Time zone from the source, e.g. America/New_York" onChange={e=>{setTimeZone(e.target.value);setPreview(null);}} /></label>
      <Button size="sm" variant="outline" disabled={busy||!account||!location||!timeZone} onClick={()=>void run(async()=>{const body={account,location,timeZone,ownerConfirmed:true,by:'owner'};const value=await api('/mapping'+query,{...body,dryRun:true});setPreview({kind:'mapping',body,value});})}>Preview location mapping</Button>
    </details>
    <details className="space-y-2"><summary className="cursor-pointer text-sm font-medium">Import a dated native export</summary>
      <p className="text-xs">Paste normalized JSON with account, location, timeZone, actual exportedAt, sourceFile, period (start/end), and rows (official metric, day, value). Discovery rows may use query with value or threshold. Empty cells remain unavailable.</p>
      <Textarea rows={6} value={raw} onChange={e=>{setRaw(e.target.value);setPreview(null);}} aria-label="Dated native profile export JSON" />
      <Button size="sm" variant="outline" disabled={busy||!raw.trim()} onClick={()=>void run(async()=>{const body={export:JSON.parse(raw)};const value=await api('/import'+query,{...body,dryRun:true});setPreview({kind:'import',body,value});})}>Preview export import</Button>
    </details>
    {preview&&<div className="space-y-2 rounded border p-3"><p className="text-sm">Review the internal record before saving.</p><pre className="max-h-56 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(preview.value,null,2)}</pre><Button size="sm" disabled={busy} onClick={()=>void run(async()=>{await api('/'+preview.kind+query,{...(preview.body as Record<string,unknown>),dryRun:false});setPreview(null);await load();})}>{preview.kind==='mapping'?'Confirm this location mapping':'Save dated export evidence'}</Button></div>}
  </Card>;
}
