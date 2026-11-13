import * as React from 'react';
import {Card} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
type Row={query:string;clicks:number;impressions:number};
const FIRST=20;
/**
 * Searches that may name this client or another business, for the owner to sort. The report sends the count and the top rows by clicks; "Show all" reads the
 * whole list when asked (it can be hundreds of rows, and the screen does not need them until then).
 */
export function IdentityReview({client,month,total,rows:first,onSaved}:{client:string;month:string;total:number;rows:Row[];onSaved:()=>void}){
 const [pending,setPending]=React.useState<{query:string;classification:string}|null>(null),[message,setMessage]=React.useState(''),[busy,setBusy]=React.useState(false);
 const [all,setAll]=React.useState<Row[]|null>(null),[loadingAll,setLoadingAll]=React.useState(false);
 if(!total&&!first.length)return null;
 const rows=all??first,count=Math.max(total,rows.length);
 async function showAll(){setLoadingAll(true);try{const r=await fetch(`/api/reports/identity-review?client=${encodeURIComponent(client)}&month=${encodeURIComponent(month)}`,{cache:'no-store'});const body=await r.json();if(!r.ok||body.ok===false)throw Error(body.message);setAll(body.rows);}catch(e){setMessage(`Couldn't load the whole list. ${(e as Error).message}`);}finally{setLoadingAll(false);}}
 async function save(query:string,classification:string,dryRun:boolean){setBusy(true);try{const r=await fetch('/api/reports/identity?client='+encodeURIComponent(client),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query,classification,dryRun,by:'owner'})});const body=await r.json();if(!r.ok)throw Error(body.message);if(dryRun){setPending({query,classification});setMessage(`Save “${query}” as ${classification==='brand'?'an approved name for this client':classification==='non-brand'?'a search that does not name this client':'a name for another business'}?`);}else{setPending(null);setMessage('Saved. Rebuild the draft to use the reviewed business names.');onSaved();}}catch(e){setMessage(String((e as Error).message));}finally{setBusy(false);}}
 return <Card className="space-y-2 p-4"><details><summary className="font-semibold">Review possible business-name searches ({count})</summary><p className="text-sm">These remain unclassified until reviewed. They are not counted as proven non-brand searches. Most clicks first.</p>{rows.slice(0,all?rows.length:FIRST).map(r=><div key={r.query} className="flex flex-wrap items-center gap-2 border-b py-2 text-sm"><span className="mr-auto">{r.query} ({r.clicks} clicks; {r.impressions} appearances)</span><Button size="sm" variant="outline" disabled={busy} onClick={()=>void save(r.query,'brand',true)}>This client</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>void save(r.query,'excluded-competitor',true)}>Another business</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>void save(r.query,'non-brand',true)}>No business name</Button></div>)}{!all&&count>rows.length&&<Button size="sm" variant="ghost" disabled={loadingAll} onClick={()=>void showAll()}>{loadingAll?'Loading…':`Show all ${count}`}</Button>}</details>{message&&<p className="text-sm">{message}</p>}{pending&&<Button size="sm" disabled={busy} onClick={()=>void save(pending.query,pending.classification,false)}>Confirm classification</Button>}</Card>;
}
