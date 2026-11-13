// A fake Google Analytics for tests: the Admin and Data API endpoints server/ga4Google.mjs calls, answered from a generator, at the
// `fetch` level so the real client (paging, backoff, errors) is what runs.
import { toDay, fromDay } from "../../server/gscStore.mjs";

/**
 * @param {{ properties: Record<string, { name: string, timeZone: string, created: string, keyEvents: string[], uri: string, hosts?: string[] }> }} o
 */
export function createFakeGa4(o) {
  const state = {
    properties: o.properties,
    requests: [], // every Data API request body, with its property
    calls: 0,
    revision: 0, // bump to change the numbers of every day (what a day still being revised does)
    failNext: [], // [{ status, match? }] taken one per call
    forbid: new Set(), // property ids the login cannot see (403)
    otherRowFor: null, // (start, end) => boolean: answer with dataLossFromOtherRow
    quota: { consumed: 100, remaining: 199_900 },
    frozen: new Map(), // day -> revision to show (a settled day that Google would not change)
    extraHost: null, // a host that is not the client's, with this many sessions a day
    sleeps: [],
    unknownLanding: false,
  };

  // `unknownLanding`: a landing page Google does not know ("(not set)"), as a third page (off by default; test/ga4_landing_check.mjs).
  const pagesOf = (p) => (state.unknownLanding ? [`/`, `/ppf/`, `(not set)`] : [`/`, `/ppf/`]);
  const mix = [
    { source: "google", medium: "organic", n: 6 },
    { source: "(direct)", medium: "(none)", n: 3 },
    { source: "GBP", medium: "organic", n: 2 },
  ];
  const baseOf = (propertyId, day, rev) => 5 + ((day * 7 + Number(propertyId) + rev) % 5);

  function rowsFor(propertyId, body) {
    const dims = body.dimensions.map((d) => d.name);
    const mets = body.metrics.map((m) => m.name);
    const prop = state.properties[propertyId];
    const hosts = prop.hosts ?? [new URL(prop.uri).hostname.replace(/^www\./, "")];
    const [from, to] = [toDay(body.dateRanges[0].startDate), toDay(body.dateRanges[0].endDate)];
    // dimension filters: hostName in [...] and eventName in [...]
    const flat = (f) => (f?.andGroup ? f.andGroup.expressions.flatMap(flat) : f ? [f.filter] : []);
    const filters = Object.fromEntries(flat(body.dimensionFilter).map((f) => [f.fieldName, new Set(f.inListFilter.values)]));
    const out = [];
    for (let day = from; day <= to; day++) {
      const rev = state.frozen.has(day) ? state.frozen.get(day) : state.revision;
      const date = fromDay(day).replaceAll("-", "");
      const hostList = [...hosts.map((h) => `www.${h}`), ...(state.extraHost ? [state.extraHost.host] : [])];
      for (const host of hostList) {
        const isOwn = hosts.some((h) => host === `www.${h}`);
        if (filters.hostName && !filters.hostName.has(host)) continue;
        if (dims.join() === "date,hostName") {
          out.push({ dimensionValues: [{ value: date }, { value: host }], metricValues: [{ value: String(isOwn ? 11 * baseOf(propertyId, day, rev) : state.extraHost.sessions) }] });
          continue;
        }
        if (!isOwn) continue;
        for (const page of pagesOf()) {
          for (const m of mix) {
            const sessions = m.n * baseOf(propertyId, day, rev) + (page === "/" ? 1 : 0);
            if (dims.includes("deviceCategory")) {
              out.push({
                dimensionValues: [{ value: date }, { value: host }, { value: page === "/ppf/" ? "/ppf/?utm_source=GBP" : page }, { value: m.source }, { value: m.medium }, { value: "mobile" }],
                metricValues: [sessions, Math.floor(sessions / 2), sessions * 30, m.source === "google" ? 1 : 0].map((v) => ({ value: String(v) })),
              });
            } else if (dims.includes("eventName")) {
              for (const ev of ["click_call", "page_view", "form_submit", "generate_lead", "scroll"]) {
                if (filters.eventName && !filters.eventName.has(ev)) continue;
                out.push({ dimensionValues: [{ value: date }, { value: host }, { value: page }, { value: m.source }, { value: m.medium }, { value: ev }], metricValues: [{ value: String(ev === "page_view" ? sessions * 3 : ev === "click_call" ? 1 + (m.source === "google" ? 1 : 0) : 1) }] });
              }
            }
          }
        }
        if (dims.includes("city")) {
          for (const city of ["Alpharetta", "Roswell", "(not set)"]) {
            out.push({
              dimensionValues: [{ value: date }, { value: host }, { value: city }, { value: "Georgia" }, { value: "United States" }, { value: "google" }, { value: "organic" }],
              metricValues: [4 * baseOf(propertyId, day, rev), 2, 1].map((v) => ({ value: String(v) })),
            });
          }
        }
      }
    }
    // "eventName" alone (the discovery request): totals per event name
    if (dims.length === 1 && dims[0] === "eventName") {
      return ["click_call", "page_view", "form_submit", "generate_lead", "scroll", "begin_checkout_x"].map((ev) => ({ dimensionValues: [{ value: ev }], metricValues: [{ value: "10" }] }));
    }
    // the city request has no deviceCategory/eventName: rows above for pages are not wanted in it
    if (dims.includes("city")) return out.filter((r) => r.dimensionValues.length === 7);
    return out.filter((r) => r.dimensionValues.length === dims.length).map((r) => ({ ...r, metricValues: r.metricValues.slice(0, mets.length) }));
  }

  async function fetchFn(url, init) {
    const u = new URL(String(url));
    state.calls++;
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const failure = state.failNext.length ? state.failNext.shift() : null;
    if (failure && (!failure.match || u.pathname.includes(failure.match))) return json(failure.status, { error: { message: failure.message ?? "fake failure", status: failure.googleStatus ?? "UNAVAILABLE" } });
    if (failure) state.failNext.unshift(failure);
    const m = /properties\/(\d+)/.exec(u.pathname);
    const pid = m?.[1];
    if (pid && state.forbid.has(pid)) return json(403, { error: { message: "The caller does not have permission", status: "PERMISSION_DENIED" } });
    if (u.host === "analyticsadmin.googleapis.com") {
      if (u.pathname.endsWith("/accountSummaries")) {
        return json(200, { accountSummaries: [{ account: "accounts/1", displayName: "Shop account", propertySummaries: Object.entries(state.properties).map(([id, p]) => ({ property: `properties/${id}`, displayName: p.name })) }] });
      }
      const p = state.properties[pid];
      if (!p) return json(404, { error: { message: "not found" } });
      if (u.pathname.endsWith("/keyEvents")) return json(200, { keyEvents: p.keyEvents.map((e) => ({ eventName: e, createTime: "2025-01-01T00:00:00Z" })) });
      if (u.pathname.endsWith("/dataStreams")) return json(200, { dataStreams: [{ type: "WEB_DATA_STREAM", displayName: "Web", webStreamData: { defaultUri: p.uri, measurementId: "G-TEST" } }] });
      return json(200, { name: `properties/${pid}`, displayName: p.name, timeZone: p.timeZone, currencyCode: "USD", createTime: `${p.created}T12:00:00Z` });
    }
    if (u.host === "analyticsdata.googleapis.com" && u.pathname.endsWith(":runReport")) {
      const body = JSON.parse(init.body);
      state.requests.push({ property: pid, body });
      const all = rowsFor(pid, body);
      const offset = Number(body.offset || 0);
      const limit = Number(body.limit || 100000);
      const rows = all.slice(offset, offset + limit);
      return json(200, {
        dimensionHeaders: body.dimensions,
        metricHeaders: body.metrics,
        rows,
        rowCount: all.length,
        metadata: {
          ...(state.otherRowFor?.(body.dateRanges[0].startDate, body.dateRanges[0].endDate) ? { dataLossFromOtherRow: true } : {}),
          timeZone: state.properties[pid].timeZone,
        },
        propertyQuota: { tokensPerDay: state.quota, tokensPerHour: { consumed: 10, remaining: 39_990 } },
      });
    }
    throw new Error(`fake ga4: unexpected ${u}`);
  }

  /** The sessions the fake gives a client's own host on a day (for expected sums): all pages and channels. */
  const sessionsOn = (propertyId, day, rev = state.revision) => {
    const b = baseOf(propertyId, day, state.frozen.has(day) ? state.frozen.get(day) : rev);
    return pagesOf().reduce((t, page) => t + mix.reduce((u, m) => u + m.n * b + (page === "/" ? 1 : 0), 0), 0);
  };

  return { fetchFn, state, sessionsOn, baseOf, mix };
}
