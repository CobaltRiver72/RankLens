// ---------------------------------------------------------------------------
// The one way out to DataForSEO (docs/PROMPT-SPEND-LEDGER.md). Every request that can cost money goes through `dfsFetch`: it behaves
// exactly like `fetch` (the same arguments, the same Response back), and it also tells the spend ledger what was asked and what
// DataForSEO answered, which is where the real charge (`cost`) is.
//
// What the ledger needs beyond the call itself (who it is for, what feature, who asked, which run it belongs to) travels in an
// AsyncLocalStorage context: `withDfsContext({ client, feature, ... }, fn)` for a piece of work, `runScope(...)` for a RUN (the
// ledger reads the account balance just before and just after it). A caller that knows nothing about the ledger still works: the
// call is recorded as "agency", with the feature read from the endpoint.
//
// Nothing here can fail a DataForSEO call: recording is wrapped, logged and forgotten.
//
// Pure ESM with no imports: the companion loads it too.
// ---------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";

const als = new AsyncLocalStorage();

/** @type {{ record?: (call: object) => any, beforeCall?: (ctx: object) => any, beginRun?: (ctx: object) => any, endRun?: (run: any) => any } | null} */
let hooks = null;

/** The ledger plugs itself in here. `null` switches recording off (tests). */
export function setSpendHooks(h) {
  hooks = h && typeof h === "object" ? h : null;
}
export const spendHooks = () => hooks;

const clean = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));

/** The context of the running work: { client?, feature?, action?, source?, sourceDetail?, runId?, tasks?, label? }. */
export const dfsContext = () => als.getStore() ?? {};

/** Run `fn` with more context (a child's values win over its parent's). */
export function withDfsContext(ctx, fn) {
  return als.run({ ...(als.getStore() ?? {}), ...clean(ctx) }, fn);
}

const warn = (what, e) => {
  try {
    console.warn(`[spend] ${what}: ${e?.message || e}`);
  } catch {
    /* nothing */
  }
};

/**
 * Run `fn` as one RUN: one scheduler pass, one manual or MCP action, one AI pass. The balance is read fresh just before and just after
 * (by the ledger) and stored with the run. Inside a run, a nested `runScope` only adds context: it never opens a second run.
 *
 * `opts`: { client?, feature?, action?, label?, source?, sourceDetail? }. `source` and `sourceDetail` are defaults: when the work was
 * started by something with its own answer (a request from Claude, a button in the app) that answer, already in the context, stands.
 */
export async function runScope(opts, fn) {
  const outer = als.getStore() ?? {};
  // `fresh`: a long job that outlives the pass that started it (a map grid scan) is a run of its own, not part of the pass.
  const { runId: outerRun, ...outerRest } = outer;
  const parent = opts?.fresh ? outerRest : outer;
  void outerRun;
  const merged = { ...parent, ...clean(opts), source: parent.source ?? opts?.source ?? "schedule", ...(parent.sourceDetail ?? opts?.sourceDetail ? { sourceDetail: parent.sourceDetail ?? opts.sourceDetail } : {}) };
  delete merged.fresh;
  if (parent.runId || !hooks?.beginRun) return als.run(merged, fn);
  let run = null;
  try {
    run = await hooks.beginRun(merged);
  } catch (e) {
    warn("a run could not be opened", e);
  }
  try {
    return await als.run(run?.id ? { ...merged, runId: run.id } : merged, fn);
  } finally {
    if (run) {
      try {
        await hooks.endRun(run);
      } catch (e) {
        warn("a run could not be closed", e);
      }
    }
  }
}

// The one GET that is paid: an LLM Responses task is charged for its tokens when it is read back.
const PAID_GET = /\/llm_responses\/task_get\//;

const parseBody = (init) => {
  try {
    return typeof init?.body === "string" ? JSON.parse(init.body) : null;
  } catch {
    return null;
  }
};

/**
 * `fetch`, plus a record of what a paid call cost. `opts`:
 *   fetchImpl   the fetch to use (default: the global one); tests pass a fake
 *   expected    RankLens's own price for the call, when the endpoint's list price is not the answer (a number, or one per task)
 *   estimate    true when `expected` is an estimate (never judged)
 */
export async function dfsFetch(url, init = {}, opts = {}) {
  const f = opts.fetchImpl ?? globalThis.fetch;
  const method = String(init?.method || "GET").toUpperCase();
  const h = hooks;
  const u = String(url);
  // A free read (a task answer, a list, the balance) is not recorded; a POST is a purchase.
  // The free sandbox answers with dummy data and charges nothing: it is never written to the ledger.
  if (!h?.record || /^https:\/\/sandbox\.dataforseo\.com\//i.test(u) || (method !== "POST" && !(method === "GET" && PAID_GET.test(u)))) return f(url, init);
  const at = Date.now();
  const ctx = als.getStore() ?? {};
  const call = { at, url: u, method, requestBody: parseBody(init), ctx, expected: opts.expected, estimate: !!opts.estimate };
  // Just before a purchase: the ledger reads the balance for the run this belongs to (once per run).
  if (method === "POST" && h.beforeCall) {
    try {
      await h.beforeCall(ctx);
    } catch (e) {
      warn("the balance before a run could not be read", e);
    }
  }
  let res;
  try {
    res = await f(url, init);
  } catch (e) {
    await send(h, { ...call, error: String(e?.message || e) });
    throw e;
  }
  let json = null;
  try {
    const copy = typeof res?.clone === "function" ? res.clone() : res;
    json = await copy.json();
  } catch {
    /* an answer that is not JSON: recorded as failed, with no charge */
  }
  await send(h, { ...call, httpStatus: res?.status, ok: !!res?.ok, json });
  return res;
}

function send(h, call) {
  try {
    const p = h.record(call);
    if (p && typeof p.then === "function") return p.catch((e) => warn("a call could not be recorded", e));
  } catch (e) {
    warn("a call could not be recorded", e);
  }
  return undefined;
}
