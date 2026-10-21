// GA-3's routes ("Channels and safety"): /api/ga4/health and /api/ga4/channels/... The stub GA-1 mounts; GA-3 fills it in.
//
// `ctx` is what ga4Api.mjs offers a route (see docs/GA4-PLAN.md, appendix, "Building on the API"): ctx.read(fn, ...args) reads the store on
// its worker thread, ctx.context(url) resolves ?client=&start=&end=&channel= into the envelope and the lead events in force,
// ctx.rowOf(totals) adds the shared rates, ctx.google is the Google client (Admin and Data API), ctx.sendJson(res, code, body) answers.
// No import here is conditional.
export function createGa4ApiChannels(_ctx) {
  return { handle };
}

/** Answers nothing until GA-3 builds it: false = "not mine". */
export async function handle(_req, _res, _url) {
  return false;
}
