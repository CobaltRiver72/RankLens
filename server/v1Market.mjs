// ---------------------------------------------------------------------------
// The Market overview for LinkMap and Jev (docs/MARKET-PLAN.md), scope `read`:
//
//   GET /api/v1/clients/:id/market     the five places × the client's markets, coverage, who owns what, why losing, next moves, the timelines
//   GET /api/v1/clients/:id/competitor-map   competitors by service: each competitor's footprint over service × place (where it beats the client,
//                                       its chips, why it wins), the client's own cell per service
//
// The same shape as the app's GET /api/market/overview and the MCP's market_overview (src/lib/market/types.ts): they all come from
// marketOverview.mjs, so the numbers cannot differ. NOTHING HERE SPENDS and nothing writes. Every text passes the hard-rule guard
// (lmGuard.mjs) before it leaves; errors carry no client data.
// ---------------------------------------------------------------------------

import { guardPayload } from "./lmGuard.mjs";

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * @param {{ base: ReturnType<typeof import("./v1Read.mjs").createV1Read>, overview: () => Promise<any>, sendJson: (res: any, code: number, body: object) => void }} o
 */
export function createV1Market({ base, overview, sendJson }) {
  const R = [];
  R.push({
    method: "GET",
    path: /^\/api\/v1\/clients\/([^/]+)\/market$/,
    scope: "read",
    handler: async ({ res, params }) => {
      const p = await base.projectOf(params[0]);
      const o = await overview();
      if (!o) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
      const data = await base.passRateLimit(() => o.overview(p.id));
      sendJson(res, 200, { ...base.envelope(p), ...guardPayload(data).payload });
    },
  });
  R.push({
    method: "GET",
    path: /^\/api\/v1\/clients\/([^/]+)\/competitor-map$/,
    scope: "read",
    handler: async ({ res, params }) => {
      const p = await base.projectOf(params[0]);
      const o = await overview();
      if (!o) throw fail(503, "market-store-unavailable", "The market store isn't available on this server.");
      const full = await base.passRateLimit(() => o.overview(p.id));
      const data = { asOf: full.asOf, competitorMap: full.competitorMap ?? { services: [], competitors: [] } };
      sendJson(res, 200, { ...base.envelope(p), ...guardPayload(data).payload });
    },
  });
  return { routes: R };
}
