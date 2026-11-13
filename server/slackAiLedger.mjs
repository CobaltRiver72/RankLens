// Append-only AI attempts and immutable per-call pricing. No prompts, answers or credentials are kept.
export function createAiLedger(db, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS slack_ai_call (
    id TEXT PRIMARY KEY, at INTEGER NOT NULL, day TEXT NOT NULL, requested_model TEXT NOT NULL,
    actual_model TEXT, purpose TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
    estimated_usd REAL NOT NULL, usd REAL, basis TEXT NOT NULL DEFAULT 'unknown',
    tokens_in INTEGER, tokens_cached INTEGER, tokens_written INTEGER, tokens_out INTEGER, tokens_reasoning INTEGER,
    usage_json TEXT, rates_json TEXT, request_id TEXT, response_id TEXT, http_status INTEGER, latency_ms INTEGER
  ); CREATE INDEX IF NOT EXISTS slack_ai_call_day ON slack_ai_call(day, at);`);
  const q = sql => db.prepare(sql);
  const add = ({day,usd=0,tokensIn=0,tokensOut=0}) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return;
    q(`INSERT INTO slack_ai_usage (day,usd,calls,tokens_in,tokens_out,updated_at) VALUES (?,?,1,?,?,?)
      ON CONFLICT(day) DO UPDATE SET usd=usd+excluded.usd,calls=calls+1,tokens_in=tokens_in+excluded.tokens_in,tokens_out=tokens_out+excluded.tokens_out,updated_at=excluded.updated_at`)
      .run(day,Number(usd)||0,Math.round(Number(tokensIn)||0),Math.round(Number(tokensOut)||0),now());
  };
  const row = r => ({id:r.id,at:r.at,day:r.day,model:r.actual_model??r.requested_model,requestedModel:r.requested_model,purpose:r.purpose,status:r.status,
    usd:r.usd,basis:r.basis,reservedUsd:r.estimated_usd,tokensIn:r.tokens_in,cachedTokens:r.tokens_cached,cacheWriteTokens:r.tokens_written,
    tokensOut:r.tokens_out,reasoningTokens:r.tokens_reasoning,usage:r.usage_json?JSON.parse(r.usage_json):null,
    rates:r.rates_json?JSON.parse(r.rates_json):null,requestId:r.request_id,responseId:r.response_id,httpStatus:r.http_status,latencyMs:r.latency_ms});
  return {
    addAiUsage:add,
    aiUsage:()=>q('SELECT day,usd,calls,tokens_in,tokens_out FROM slack_ai_usage ORDER BY day').all().map(r=>({day:r.day,usd:r.usd,calls:r.calls,tokensIn:r.tokens_in,tokensOut:r.tokens_out})),
    beginAiCall({id,day,model,purpose,estimatedUsd}) {
      q('INSERT INTO slack_ai_call (id,at,day,requested_model,purpose,estimated_usd) VALUES (?,?,?,?,?,?)').run(id,now(),day,model,purpose,estimatedUsd);
    },
    finishAiCall(id, {model,status,charge,usage,requestId,responseId,httpStatus,latencyMs}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const old=q('SELECT day,status FROM slack_ai_call WHERE id=?').get(id);
        if(old?.status==='pending') {
          q(`UPDATE slack_ai_call SET actual_model=?,status=?,usd=?,basis=?,tokens_in=?,tokens_cached=?,tokens_written=?,tokens_out=?,tokens_reasoning=?,
            usage_json=?,rates_json=?,request_id=?,response_id=?,http_status=?,latency_ms=? WHERE id=?`)
            .run(model,status,charge?.usd??null,charge?.basis??'unknown',charge?.tokensIn??null,charge?.cachedTokens??null,charge?.cacheWriteTokens??null,
              charge?.tokensOut??null,charge?.reasoningTokens??null,usage?JSON.stringify(usage):null,charge?JSON.stringify(charge.rates):null,
              requestId??null,responseId??null,httpStatus??null,latencyMs,id);
          if(charge) add({day:old.day,usd:charge.usd,tokensIn:charge.tokensIn,tokensOut:charge.tokensOut});
        }
        db.exec('COMMIT');
      } catch(e) {db.exec('ROLLBACK');throw e;}
    },
    aiCostReport({month,limit=50,offset=0}={}) {
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month??''))throw Object.assign(Error('Choose a month in YYYY-MM format.'),{status:400});
      limit=Math.min(200,Math.max(1,Number(limit)||50));offset=Math.max(0,Number(offset)||0);
      const pattern=month+'-%';
      const daily=q('SELECT day,usd,calls,tokens_in AS tokensIn,tokens_out AS tokensOut FROM slack_ai_usage WHERE day LIKE ? ORDER BY day DESC').all(pattern);
      const totals=daily.reduce((a,r)=>({usd:a.usd+r.usd,calls:a.calls+r.calls,tokensIn:a.tokensIn+r.tokensIn,tokensOut:a.tokensOut+r.tokensOut}),{usd:0,calls:0,tokensIn:0,tokensOut:0});
      const detail=q(`SELECT count(*) AS attempts,coalesce(sum(usd),0) AS usd,
        coalesce(sum(CASE WHEN basis='estimated' THEN usd ELSE 0 END),0) AS estimatedUsd,
        sum(CASE WHEN usd IS NULL THEN 1 ELSE 0 END) AS unknownCalls FROM slack_ai_call WHERE day LIKE ?`).get(pattern);
      const byModel=q(`SELECT coalesce(actual_model,requested_model) AS model,count(*) AS calls,coalesce(sum(usd),0) AS usd,
        coalesce(sum(tokens_in),0) AS tokensIn,coalesce(sum(tokens_cached),0) AS cachedTokens,coalesce(sum(tokens_written),0) AS cacheWriteTokens,
        coalesce(sum(tokens_out),0) AS tokensOut,coalesce(sum(tokens_reasoning),0) AS reasoningTokens,
        sum(CASE WHEN usd IS NULL THEN 1 ELSE 0 END) AS unknownCalls FROM slack_ai_call WHERE day LIKE ? GROUP BY coalesce(actual_model,requested_model) ORDER BY usd DESC`).all(pattern);
      return {month,totals:{...totals,attempts:detail.attempts,unknownCalls:detail.unknownCalls??0,estimatedUsd:detail.estimatedUsd},daily,byModel,
        historicalUsd:Math.max(0,totals.usd-detail.usd),historicalCalls:Math.max(0,totals.calls-q('SELECT count(*) AS n FROM slack_ai_call WHERE day LIKE ? AND usd IS NOT NULL').get(pattern).n),
        detailedSince:q('SELECT min(at) AS at FROM slack_ai_call').get().at,
        total:detail.attempts,offset,limit,calls:q('SELECT * FROM slack_ai_call WHERE day LIKE ? ORDER BY at DESC,id DESC LIMIT ? OFFSET ?').all(pattern,limit,offset).map(row)};
    },
  };
}
