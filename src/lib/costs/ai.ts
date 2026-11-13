export interface AiCall {
  id:string; at:number; day:string; model:string; requestedModel:string; purpose:string; status:string;
  usd:number|null; basis:string; reservedUsd:number; tokensIn:number|null; tokensOut:number|null;
  cachedTokens:number|null; cacheWriteTokens:number|null; reasoningTokens:number|null;
  rates:Record<string,number|string>|null; requestId:string|null; responseId:string|null; httpStatus:number|null; latencyMs:number|null;
}
export interface AiModelUse { model:string; calls:number; usd:number; tokensIn:number; tokensOut:number; cachedTokens:number; cacheWriteTokens:number; reasoningTokens:number; unknownCalls:number }
export interface AiCostReport {
  month:string; totals:{usd:number;calls:number;tokensIn:number;tokensOut:number;attempts:number;unknownCalls:number;estimatedUsd:number};
  daily:{day:string;usd:number;calls:number;tokensIn:number;tokensOut:number}[]; byModel:AiModelUse[];
  historicalUsd:number; historicalCalls:number; detailedSince:number|null; total:number; offset:number;limit:number;calls:AiCall[];
}
export async function aiCostReport(month:string,offset=0):Promise<AiCostReport> {
  const r=await fetch(`/api/slack/ai-usage?month=${encodeURIComponent(month)}&offset=${offset}&limit=50`,{cache:"no-store"});
  const j=await r.json();if(!r.ok||!j.ok)throw Error(j.message??"AI usage could not be read.");return j;
}
