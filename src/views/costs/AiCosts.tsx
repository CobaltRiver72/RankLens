import * as React from "react";
import { Coins } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { aiCostReport, type AiCall, type AiCostReport, type AiModelUse } from "@/lib/costs/ai";
import type { CostReport } from "@/lib/costs/report";
import { fmtDateTime } from "@/lib/ui/format";
import { CostTable, monthLong, TwoLines, type CostCol } from "./ui";

const money=(n:number|null|undefined)=>n==null?"Unknown":`$${n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:8})}`;
const count=(n:number|null)=>n==null?"—":n.toLocaleString("en-US");
const EMPTY={icon:Coins,title:"No AI calls recorded",description:"Model tests and Slack answers appear here as they run."};
const callCols:CostCol<AiCall>[]=[
  {id:"time",header:"When",width:"primary",cell:r=><TwoLines top={fmtDateTime(r.at)} bottom={r.purpose==="model-test"?"Model test":"Slack answer"}/>,value:r=>r.at},
  {id:"model",header:"Model used",width:"primary",cell:r=><TwoLines top={r.model} bottom={r.model!==r.requestedModel?`Selected: ${r.requestedModel}`:r.status}/>,value:r=>r.model},
  {id:"input",header:"Input tokens",width:"number",right:true,cell:r=>count(r.tokensIn),value:r=>r.tokensIn??-1},
  {id:"cached",header:"Cached reads",width:"number",right:true,cell:r=>count(r.cachedTokens),value:r=>r.cachedTokens??-1},
  {id:"writes",header:"Cache writes",width:"number",right:true,cell:r=>count(r.cacheWriteTokens),value:r=>r.cacheWriteTokens??-1},
  {id:"output",header:"Output tokens",width:"number",right:true,cell:r=>count(r.tokensOut),value:r=>r.tokensOut??-1},
  {id:"reasoning",header:"Reasoning included",hint:"Already part of output tokens; never charged a second time.",width:"number",right:true,cell:r=>count(r.reasoningTokens),value:r=>r.reasoningTokens??-1},
  {id:"cost",header:"Cost USD",width:"number",right:true,cell:r=><TwoLines top={money(r.usd)} bottom={r.basis}/>,value:r=>r.usd??-1,csv:r=>r.usd??"Unknown"},
  {id:"request",header:"Provider request",width:"primary",cell:r=><span title={r.requestId??"No request ID returned"}>{r.requestId??"—"}</span>,value:r=>r.requestId??""},
];
const modelCols:CostCol<AiModelUse>[]=[
  {id:"model",header:"Model",width:"primary",cell:r=>r.model,value:r=>r.model},
  {id:"calls",header:"Calls",width:"number",right:true,cell:r=>count(r.calls),value:r=>r.calls},
  {id:"input",header:"Input tokens",width:"number",right:true,cell:r=>count(r.tokensIn),value:r=>r.tokensIn},
  {id:"output",header:"Output tokens",width:"number",right:true,cell:r=>count(r.tokensOut),value:r=>r.tokensOut},
  {id:"unknown",header:"Unknown costs",width:"number",right:true,cell:r=>count(r.unknownCalls),value:r=>r.unknownCalls},
  {id:"cost",header:"Recorded USD",width:"number",right:true,cell:r=>money(r.usd),value:r=>r.usd},
];
interface AiProviderUse {id:string;vendor:string;source:string;amount:number;entries:number}
const sourceCols:CostCol<AiProviderUse>[]=[
  {id:"vendor",header:"Provider",width:"primary",cell:r=>r.vendor,value:r=>r.vendor},
  {id:"source",header:"Basis",width:"primary",cell:r=><TwoLines top={r.source==="entered"?"Entered AI costs":r.vendor==="OpenAI"?"Calculated from token usage":"Recorded AI usage"} bottom={`${r.entries} cost entries`}/>,value:r=>r.source},
  {id:"amount",header:"USD",width:"number",right:true,cell:r=>money(r.amount),value:r=>r.amount},
];
export function AiCosts({month,months,thisMonth,onMonth,refreshKey,onRefresh,report}:{month:string;months:string[];thisMonth:string;onMonth:(m:string)=>void;refreshKey:number;onRefresh:()=>void;report:CostReport|null}) {
  const [data,setData]=React.useState<AiCostReport|null>(null),[error,setError]=React.useState<string|null>(null),[offset,setOffset]=React.useState(0);
  const [usageRefresh,setUsageRefresh]=React.useState(0);
  React.useEffect(()=>setOffset(0),[month]);
  React.useEffect(()=>{const timer=window.setInterval(()=>setUsageRefresh(n=>n+1),30000);return()=>window.clearInterval(timer);},[]);
  React.useEffect(()=>{let live=true;aiCostReport(month,offset).then(d=>{if(live){setData(d);setError(null);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[month,offset,refreshKey,usageRefresh]);
  const current=data?.month===month?data:null;
  const items=report?.items.filter(r=>r.currency==="USD"&&(r.category==="ai"||r.feature?.startsWith("ai-"))&&!(r.vendor==="OpenAI"&&r.source==="measured"&&r.feature==="slack-bot"))??[];
  const grouped=new Map<string,AiProviderUse>();
  for(const item of items){const id=`${item.vendor}|${item.source}`,row=grouped.get(id)??{id,vendor:item.vendor,source:item.source,amount:0,entries:0};row.amount+=item.amount;row.entries++;grouped.set(id,row);}
  if(current)grouped.set("OpenAI|measured",{id:"OpenAI|measured",vendor:"OpenAI",source:"measured",amount:current.totals.usd,entries:current.totals.calls});
  const providers=[...grouped.values()];
  const all=report&&current?providers.reduce((n,r)=>n+r.amount,0):null;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Month" className="w-64"><Select value={month} onChange={e=>onMonth(e.target.value)}>{months.map(m=><option key={m} value={m}>{monthLong(m)}{m===thisMonth?" (so far)":""}</option>)}</Select></Field>
      <Button variant="outline" onClick={onRefresh}>Refresh costs</Button>
      <a className="text-sm text-primary underline" href="/?screen=settings&tab=slack">Slack bot model settings</a>
    </div>
    {error&&<Note tone="bad">Could not refresh AI usage: {error}. The figures below may be out of date.</Note>}
    <StatGrid cols={4}>
      <StatCard label="Tracked AI costs (USD)" value={money(all)} meta="includes entered AI costs"/>
      <StatCard label="OpenAI usage recorded" value={money(current?.totals.usd)} meta={`${current?.totals.calls??0} calls with cost data`}/>
      <StatCard label="OpenAI costs unknown" value={current?count(current.totals.unknownCalls):"…"} meta="pending or missing usage" tone={current?.totals.unknownCalls?"warning":"neutral"}/>
      <StatCard label="OpenAI estimated rates" value={money(current?.totals.estimatedUsd)} meta="included in recorded usage"/>
    </StatGrid>
    {!!current?.totals.unknownCalls&&<Note tone="warning">{count(current.totals.unknownCalls)} calls have no confirmed cost yet. Totals may be incomplete; their reserved allowance is not counted as actual spend.</Note>}
    <p className="text-sm text-muted-foreground">OpenAI costs are calculated from returned token usage and the rates saved with each call, including cache reads, cache writes, long-context rates, and reasoning already included in output. Unknown costs are excluded from totals. Budget reservations are conservative allowances, not bills. This page covers RankLens usage and entered AI costs; compare with the provider invoice for account-wide charges, credits and taxes.</p>
    {current?.detailedSince&&<p className="text-xs text-muted-foreground">Detailed OpenAI records began {fmtDateTime(current.detailedSince)}. OpenAI days use Pacific time; other providers retain their ledger dates.</p>}
    <Section title="AI costs by provider" actions={<a className="text-sm text-primary underline" href="/?screen=costs&tab=spend">DataForSEO call history</a>}><CostTable rows={providers} cols={sourceCols} getId={r=>r.id} searchText={r=>`${r.vendor} ${r.source}`} exportName={`ai-providers-${month}`} empty={{icon:Coins,title:"No AI costs in this month"}} loading={!report&&!current}/>
      <p className="text-xs text-muted-foreground">OpenAI usage updates automatically. Refresh costs rereads the other providers.{!report?" Other provider totals are still loading.":""}</p>
    </Section>
    <Section title="OpenAI usage by model"><CostTable rows={current?.byModel??[]} cols={modelCols} getId={r=>r.model} searchText={r=>r.model} exportName={`ai-models-${month}`} empty={EMPTY} loading={!current&&!error}/>
      {!!current?.historicalCalls&&<p className="mt-3 text-sm text-muted-foreground">Earlier daily totals: {money(current.historicalUsd)} across {count(current.historicalCalls)} calls. Their model and individual token details were not recorded; they remain included in the monthly total.</p>}
    </Section>
    <Section title="OpenAI call history"><CostTable rows={current?.calls??[]} cols={callCols} getId={r=>r.id} searchText={r=>`${r.model} ${r.requestedModel} ${r.purpose} ${r.status} ${r.requestId??""}`} exportName={`ai-calls-${month}-${offset}`} empty={EMPTY} loading={!current&&!error}/>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><Button variant="outline" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-50))}>Previous</Button><span>{current?.total?`${offset+1}–${Math.min(offset+50,current.total)} of ${current.total} calls`:"No detailed calls yet"}</span><Button variant="outline" disabled={!current||offset+50>=current.total} onClick={()=>setOffset(offset+50)}>Next</Button></div>
    </Section>
  </div>;
}
