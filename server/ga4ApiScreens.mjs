// GA-2's routes ("After the click"): /api/ga4/screens/... The stub GA-1 mounts; GA-2 fills it in.
//
// `ctx` is what ga4Api.mjs offers a screen route (see docs/GA4-PLAN.md, appendix, "Building on the API"): ctx.read(fn, ...args) reads the
// store on its worker thread, ctx.context(url) resolves ?client=&start=&end=&channel= into the envelope and the lead events in force,
// ctx.rowOf(totals) adds the shared rates, ctx.sendJson(res, code, body) answers. No import here is conditional.
export function createGa4ApiScreens(_ctx) {
  return { handle };
}

/** Answers nothing until GA-2 builds it: false = "not mine". */
export async function handle(_req, _res, _url) {
  return false;
}
