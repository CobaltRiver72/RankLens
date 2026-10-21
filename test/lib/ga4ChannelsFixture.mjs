// A throwaway GA4 store with hand-made rows (no Google), and the real /api/ga4 routes on an in-process server, for GA-3's checks.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { openGa4Store, toDay, fromDay } from "../../server/ga4Store.mjs";
import { createGa4Api } from "../../server/ga4Api.mjs";

export const NOW = Date.parse("2026-04-15T16:00:00Z");
export const END = "2026-04-14";
export const START = "2026-03-18"; // 28 days
export const PREV_START = "2026-02-18";

/**
 * options.profile: false = no tagged Business Profile visits. options.stopAfter: last day with visits. options.leads: false = no events.
 * options.keyEvents: the property's key events. options.selfRef: sessions a day from the client's own site as a referrer.
 */
export function seedStore(store, options = {}) {
  const o = { profile: true, leads: true, keyEvents: ["click_call", "generate_lead"], selfRef: 0, stopAfter: END, extraHost: 0, from: "2026-01-01", ...options };
  const host = "precisionx.com";
  store.upsertClient("p-1", { propertyId: "111", name: "Precision", timeZone: "America/New_York", hosts: [host], keyEvents: o.keyEvents });
  store.upsertClient("p-2", { propertyId: "222", name: "Other Shop", timeZone: "America/New_York", hosts: ["othershop.com"], keyEvents: [] });
  const fromN = toDay(o.from);
  const toN = toDay(END);
  const traffic = [];
  const events = [];
  const cities = [];
  const hosts = [];
  const stop = toDay(o.stopAfter);
  for (let d = fromN; d <= toN; d++) {
    if (d > stop) continue;
    const t = (page, source, medium, device, sessions, keyEvents = 0) => traffic.push({ day: d, page: `${host}${page}`, source, medium, device, sessions, engaged: Math.floor(sessions / 2), engSec: sessions * 20, keyEvents });
    t("/", "google", "organic", "mobile", 6, o.leads ? 1 : 0);
    t("/", "google", "organic", "desktop", 3);
    t("/ppf", "google", "organic", "mobile", 4, o.leads ? 1 : 0);
    t("/", "(direct)", "(none)", "desktop", 3);
    if (o.profile) t("/", "GBP", "organic", "mobile", 2, o.leads ? 1 : 0);
    t("/", "chatgpt.com", "referral", "desktop", 1);
    if (d % 2 === 0) t("/ppf", "perplexity.ai", "referral", "mobile", 1, o.leads ? 1 : 0);
    if (d % 3 === 0) t("/ppf", "chatgpt.com", "(not set)", "desktop", 1);
    t("/blog", "detailersguide.com", "referral", "desktop", 1);
    if (d % 2 === 1) t("/blog", "m.detailersguide.com", "referral", "mobile", 1);
    if (d >= toDay("2026-03-30")) t("/blog", "newlink.example.org", "referral", "desktop", 1);
    if (o.selfRef) t("/", host, "referral", "desktop", o.selfRef);
    if (o.leads) {
      events.push({ day: d, page: `${host}/`, source: "google", medium: "organic", event: "click_call", count: 1 });
      events.push({ day: d, page: `${host}/ppf`, source: "google", medium: "organic", event: "generate_lead", count: 1 });
      if (o.profile) events.push({ day: d, page: `${host}/`, source: "GBP", medium: "organic", event: "click_call", count: 1 });
      if (d % 2 === 0) events.push({ day: d, page: `${host}/ppf`, source: "perplexity.ai", medium: "referral", event: "click_call", count: 1 });
      events.push({ day: d, page: `${host}/`, source: "google", medium: "organic", event: "page_view_noise", count: 50 });
    }
    cities.push({ day: d, city: "Alpharetta", region: "Georgia", country: "United States", source: "google", medium: "organic", sessions: 5, engaged: 2, keyEvents: 1 });
    cities.push({ day: d, city: "Roswell", region: "Georgia", country: "United States", source: "google", medium: "organic", sessions: 2, engaged: 1, keyEvents: 0 });
    cities.push({ day: d, city: "(not set)", region: "(not set)", country: "United States", source: "google", medium: "organic", sessions: 1, engaged: 0, keyEvents: 0 });
    hosts.push({ day: d, host, sessions: 25 });
    if (o.extraHost) hosts.push({ day: d, host: "booking.thirdparty.com", sessions: o.extraHost });
  }
  store.replaceDays("p-1", fromN, toN, { traffic, events, cities, hosts }, null, toN);
  store.setPassState("p-1", { ok: true, daysWritten: toN - fromN + 1, quotaStop: false });
  // A second client with its own numbers, to prove clients never mix.
  const t2 = [];
  for (let d = fromN; d <= toN; d++) t2.push({ day: d, page: "othershop.com/", source: "GBP", medium: "organic", device: "desktop", sessions: 40, engaged: 20, engSec: 800, keyEvents: 0 });
  store.replaceDays("p-2", fromN, toN, { traffic: t2, events: [], cities: [], hosts: [{ day: toN, host: "othershop.com", sessions: 40 }] }, null, toN);
  return o;
}

export async function makeFixture(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ga4-ch-"));
  const opened = await openGa4Store(path.join(dir, "ga4.sqlite"));
  if (!opened.ok) throw new Error(opened.reason);
  const store = opened.store;
  const o = seedStore(store, options);
  const host = "precisionx.com";
  const projects = [
    { id: "p-1", name: "Precision Auto Styling", domain: host, ga4: { propertyId: "111", leadEvents: null, hosts: [host] } },
    { id: "p-2", name: "Other Shop", domain: "othershop.com", ga4: { propertyId: "222", leadEvents: null, hosts: ["othershop.com"] } },
    { id: "p-none", name: "No Analytics", domain: "nogo.com" },
  ];
  const sendJson = (res, code, obj) => {
    res.statusCode = code;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(obj));
  };
  const api = createGa4Api({ store, googleStatus: () => ({ connected: true, analytics: { granted: true } }), readProjects: async () => projects, sendJson, now: () => NOW });
  if (o.profileWebsite) api.ctx.profileWebsite = o.profileWebsite;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (!(await api.handle(req, res, url))) sendJson(res, 404, { ok: false, code: "not-mine" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p) => {
    const r = await fetch(`${base}${p}`);
    return { status: r.status, body: await r.json() };
  };
  const close = () => {
    server.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { store, api, get, close, base, projects };
}
export { fromDay, toDay };
