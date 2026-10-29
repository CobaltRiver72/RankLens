// The vault sync against simulated browsers, tabs and a vault server — the
// review findings V1–V13, as regression checks.
//
// Every scenario here once lost data for real or would have: a 412 "merge"
// that wrote the stored rows over unsaved edits (a whole LinkDetective import's
// prices among them), a sibling tab restoring an older snapshot over a newer
// save, a note typed during a restore that never saved, a rename lost to a
// reload after a 401, a delete undone by the next device to save.
//
// How it is built, because the shape is the point:
//   • a DEVICE is one browser: its own fake IndexedDB namespace (IDBFactory)
//     and its own localStorage;
//   • a TAB is one page: its own Dexie connection and its own copy of
//     src/lib/vault.ts, loaded from a temp file with its fetch, localStorage
//     and timers bound to that tab (and the debounce/poll/backoff constants
//     shortened so this runs in seconds);
//   • the SERVER is in-memory and speaks the hosted protocol: 428 without a
//     base, 412 on a stale one (checked right before the write, as the hosted
//     server now does inside its write lock), 409 tables-missing, counts check.
//     One scenario runs the real server/vaultCore.mjs handler instead.
//
// SAFETY: fake-indexeddb only, an in-process server, temp files under the OS
// temp dir that are removed on exit. Nothing touches ~/.ranklens or a host.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/vault_fixes_check.ts
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import Dexie from "dexie";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-vault-check-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

let failures = 0;
let explained = false;
const openTabs = new Set<Tab>();
function check(cond: boolean, msg: string): void {
  if (cond) console.log("  ok:", msg);
  else {
    failures++;
    console.error("  FAIL:", msg);
    // Once per scenario: what the server saw and what each tab reported.
    if (!explained) {
      explained = true;
      console.error("    server log (last 25):\n      " + server.log.slice(-25).join("\n      "));
      for (const t of openTabs) console.error(`    ${t.name} statuses: ${t.statuses.join(" > ")} | detail: ${t.vault.getSyncDetail?.()}`);
    }
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 6000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await cond()) return true;
    await sleep(25);
  }
  return !!(await cond());
}

type Row = Record<string, unknown>;
type Data = Record<string, Row[]>;
/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyDb = any;
type VaultModule = any;

// --- devices and tabs --------------------------------------------------------------

class Device {
  readonly factory = new IDBFactory();
  readonly store = new Map<string, string>();
  readonly localStorage = {
    getItem: (k: string) => (this.store.has(k) ? this.store.get(k)! : null),
    setItem: (k: string, v: string) => void this.store.set(k, String(v)),
    removeItem: (k: string) => void this.store.delete(k),
  };
  tabs = 0;
  constructor(readonly name: string) {}
}

interface Tab {
  name: string;
  device: Device;
  db: AnyDb;
  vault: VaultModule;
  deleteProjectData: (id: string) => Promise<void>;
  statuses: string[];
  closed: boolean;
  timers: Set<ReturnType<typeof setTimeout>>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
}

const shims: Record<string, unknown> = {};
(globalThis as any).__vaultChecks = shims;
let loads = 0;

/** Faster knobs for the copies; the logic is untouched. Each must match, or the check is testing nothing. */
const FAST: [string, string][] = [
  ["const SAVE_DEBOUNCE_MS = 400;", "const SAVE_DEBOUNCE_MS = 40;"],
  ["const POLL_MS = 4000;", "const POLL_MS = 250;"],
  ["const RETRY_BASE_MS = 5000;", "const RETRY_BASE_MS = 200;"],
  ["const PROBE_BASE_MS = 2000;", "const PROBE_BASE_MS = 100;"],
  ["const PROBE_MAX_MS = 60 * 1000;", "const PROBE_MAX_MS = 1000;"],
  ["const BASE_REFRESH_MS = 5000;", "const BASE_REFRESH_MS = 50;"],
];

function copyWithDb(file: string, dbUrl: string, tag: string, extra = ""): string {
  let src = fs.readFileSync(path.join(REPO, file), "utf8");
  const IMPORT = 'import { db } from "@/lib/db";';
  if (!src.includes(IMPORT)) throw new Error(`${file}: its db import changed — update copyWithDb()`);
  src = src.replace(IMPORT, `import { db } from ${JSON.stringify(dbUrl)};\n${extra}`);
  // .mts, always: a .ts file outside a "type": "module" package is loaded as
  // CommonJS, which gets its own copy of db.ts — a second database instance
  // the tab's writes would never reach.
  const out = path.join(TMP, `${path.basename(file, ".ts")}-${tag}.mts`);
  fs.writeFileSync(out, src);
  return pathToFileURL(out).href;
}

async function openTab(device: Device, opts: { server?: Server; onFetch?: Tab["fetch"] } = {}): Promise<Tab> {
  const tag = `${device.name}${++device.tabs}-${++loads}`;
  const tab = { name: `${device.name}${device.tabs}`, device, statuses: [], closed: false, timers: new Set() } as unknown as Tab;
  tab.fetch = (url, init = {}) => (opts.onFetch ? opts.onFetch(url, init) : (opts.server ?? server).handle(tab, url, init));
  shims[tag] = {
    localStorage: device.localStorage,
    fetch: (url: string, init?: RequestInit) => tab.fetch(url, init),
    setTimeout: (fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => {
      const h = setTimeout(() => {
        tab.timers.delete(h);
        if (!tab.closed) fn(...a);
      }, ms);
      tab.timers.add(h);
      return h;
    },
    clearTimeout: (h: ReturnType<typeof setTimeout>) => {
      tab.timers.delete(h);
      clearTimeout(h);
    },
    setInterval: (fn: () => void, ms?: number) => {
      const h = setInterval(() => {
        if (!tab.closed) fn();
      }, ms);
      tab.timers.add(h as unknown as ReturnType<typeof setTimeout>);
      return h;
    },
  };
  // Dexie reads its IndexedDB at construction: this tab's database lives in its device.
  (Dexie as any).dependencies.indexedDB = device.factory;
  const dbUrl = pathToFileURL(path.join(REPO, "src/lib/db.ts")).href + `?${tag}`;
  tab.db = (await import(dbUrl)).db;
  let vaultUrl = copyWithDb(
    "src/lib/vault.ts",
    dbUrl,
    tag,
    `const { localStorage, fetch, setTimeout, clearTimeout, setInterval } = (globalThis as any).__vaultChecks[${JSON.stringify(tag)}];`,
  );
  // Speed knobs, asserted.
  const file = fileURLToPath(vaultUrl);
  let src = fs.readFileSync(file, "utf8");
  for (const [a, b] of FAST) {
    if (!src.includes(a)) throw new Error(`vault.ts no longer has \`${a}\` — update FAST`);
    src = src.replace(a, b);
  }
  fs.writeFileSync(file, src);
  vaultUrl = pathToFileURL(file).href;
  tab.vault = await import(vaultUrl);
  tab.vault.subscribeSync((s: string) => tab.statuses.push(s));
  tab.deleteProjectData = (await import(copyWithDb("src/lib/projects.ts", dbUrl, tag))).deleteProjectData;
  openTabs.add(tab);
  return tab;
}

/** What a closed page leaves behind: nothing running, its database connection gone. */
function closeTab(tab: Tab): void {
  openTabs.delete(tab);
  tab.closed = true;
  for (const h of tab.timers) clearTimeout(h);
  tab.timers.clear();
  tab.db.close();
}

// --- the in-memory vault server -------------------------------------------------------

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** The Search Console file-import tables a browser keeps to itself; the server carries the stored ones (server/vaultCore.mjs FILE_IMPORT_TABLES). */
const FILE_IMPORT = ["queryRow", "pageRow", "queryPageRow", "dateRow", "deviceRow", "countryRow"];

class Server {
  data: Data | null = null;
  mtime = 0;
  version = 0;
  log: string[] = [];
  inject: ((tab: Tab, method: string, url: string) => Response | undefined) | null = null;
  getDelay: ((tab: Tab) => number) | null = null;
  write(data: Data): void {
    this.data = JSON.parse(JSON.stringify(data));
    this.version += 1;
    this.mtime = 1_700_000_000_000 + this.version * 1000 + 0.25; // float, like fs.stat
  }
  rows(table: string): Row[] {
    return (this.data?.[table] ?? []) as Row[];
  }
  row(table: string, id: string): Row | undefined {
    return this.rows(table).find((r) => r.id === id);
  }
  puts(tab?: Tab): string[] {
    return this.log.filter((l) => l.includes(" PUT ") && (!tab || l.startsWith(`${tab.name} `)));
  }
  async handle(tab: Tab, url: string, init: RequestInit): Promise<Response> {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = (init.headers ?? {}) as Record<string, string>;
    const line = `${tab.name} ${method} ${url.replace("/__vault/", "")}`;
    const injected = this.inject?.(tab, method, url);
    if (injected) {
      this.log.push(`${line} -> ${injected.status}*`);
      return injected;
    }
    if (method === "GET" && url.startsWith("/__vault/meta")) {
      this.log.push(`${line} -> 200`);
      return json(200, { ok: true, exists: this.data !== null, mtimeMs: this.data ? this.mtime : null });
    }
    if (method === "GET" && url.startsWith("/__vault/snapshot")) {
      if (!this.data) return json(404, { ok: false, exists: false });
      // The version current when the request arrived, however long it takes to arrive.
      const body = JSON.stringify({ ok: true, mtimeMs: this.mtime, data: this.data });
      const v = this.version;
      const delay = this.getDelay?.(tab) ?? 0;
      if (delay) await sleep(delay);
      this.log.push(`${line} -> 200 (v${v})`);
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    }
    if (method === "PUT" && url.startsWith("/__vault/snapshot")) {
      const blob = init.body as Blob;
      const stream = headers["Content-Encoding"] === "gzip" ? blob.stream().pipeThrough(new DecompressionStream("gzip")) : blob.stream();
      const payload = JSON.parse(await new Response(stream).text()) as Data;
      const counts = JSON.parse(headers["X-Vault-Counts"] ?? "{}") as Record<string, number>;
      for (const [t, n] of Object.entries(counts)) {
        if ((payload[t]?.length ?? -1) !== n) {
          this.log.push(`${line} -> 400 counts`);
          return json(400, { ok: false, code: "counts-mismatch", table: t });
        }
      }
      // The precondition, checked right before the write with nothing awaited
      // in between — the hosted server does this inside its write lock.
      if (this.data !== null) {
        const base = headers["X-Vault-Base-Mtime"];
        if (base === undefined) {
          this.log.push(`${line} -> 428`);
          return json(428, { ok: false, code: "precondition-required", mtimeMs: this.mtime });
        }
        if (!(Math.abs(Number(base) - this.mtime) <= 1)) {
          this.log.push(`${line} -> 412`);
          return json(412, { ok: false, code: "stale-base", mtimeMs: this.mtime });
        }
        // As the real server does (carryFileImports): the stored file-import rows go into the new version, minus a deleted client's or snapshot's.
        const tombs = (payload["~tombstones"] ?? []) as Row[];
        const dead = (t: string) => new Set(tombs.filter((tb) => tb.t === t).map((tb) => String(tb.k)));
        const [deadP, deadS] = [dead("project"), dead("snapshot")];
        for (const t of FILE_IMPORT) {
          if (!(t in payload) && this.rows(t).length) payload[t] = this.rows(t).filter((r) => !deadP.has(String(r.projectId)) && !deadS.has(String(r.snapshotId)));
        }
        if (headers["X-Vault-Allow-Shrink"] !== "1") {
          const missing = Object.keys(this.data).filter((t) => (this.data![t]?.length ?? 0) > 0 && !(t in payload));
          if (missing.length) {
            this.log.push(`${line} -> 409 tables-missing`);
            return json(409, { ok: false, code: "tables-missing", missing });
          }
        }
      }
      this.write(payload);
      this.log.push(`${line} -> 200 (v${this.version})`);
      return json(200, { ok: true, mtimeMs: this.mtime });
    }
    return json(404, { ok: false });
  }
}
let server = new Server();

function fresh(): Server {
  server = new Server();
  return server;
}

const P = (id: string, name: string): Row => ({ id, name, createdAt: 1, updatedAt: 1 });
/** A Search Console file-import query row. */
const Q = (id: string, snapshotId: string, projectId: string): Row => ({ id, snapshotId, projectId, query: `kw ${id}`, clicks: 1, impressions: 1, ctr: 1, position: 1, branded: false, intent: "unknown" });

async function settle(...tabs: Tab[]): Promise<void> {
  // Let debounces, polls and merges run to quiescence.
  await sleep(1200);
  for (let i = 0; i < 20; i++) {
    const before = server.log.length;
    await sleep(400);
    if (server.log.filter((l, j) => j >= before && !l.includes(" GET meta")).length === 0) break;
  }
  void tabs;
}

// --- scenarios ---------------------------------------------------------------------------

async function v2TwoDevicesTwoEdits(): Promise<void> {
  console.log("\nV2 — two devices edit at once: both edits survive, on the server and on both devices");
  fresh().write({ project: [P("P", "Old P"), P("Q", "Old Q")] });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  await a.db.project.update("P", { name: "A renamed P" });
  await b.db.project.update("Q", { name: "B renamed Q" });
  await settle(a, b);
  check(server.row("project", "P")?.name === "A renamed P", "server has A's rename");
  check(server.row("project", "Q")?.name === "B renamed Q", "server has B's rename");
  check((await a.db.project.get("Q"))?.name === "B renamed Q", "A pulled B's rename");
  check((await b.db.project.get("P"))?.name === "A renamed P", "B pulled A's rename");
  check(server.log.some((l) => l.includes("PUT snapshot -> 412")), "(the race really happened: one PUT met a 412 and merged)");
  closeTab(a);
  closeTab(b);
}

async function v2OtherDeviceSavedFirst(): Promise<void> {
  console.log("\nV2 — the original loss: another device saved, then this one renamed before its poll noticed");
  fresh().write({ project: [P("P", "Old name")], annotation: [] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  // Device B's save, straight onto the server: it still carries P as "Old name".
  server.write({ project: [P("P", "Old name")], annotation: [{ id: "a1", projectId: "P", date: "2026-09-01", label: "B's note", kind: "launch" }] });
  await a.db.project.update("P", { name: "New name", updatedAt: 2 });
  await settle(a);
  check((await a.db.project.get("P"))?.name === "New name", "the rename is still here after the 412");
  check(server.row("project", "P")?.name === "New name", "and it is what the server holds");
  check(server.rows("annotation").length === 1, "B's note survived the merge too");
  closeTab(a);
}

async function v1PaidImportSurvives(): Promise<void> {
  console.log("\nV1 — a LinkDetective run's prices survive another device saving during the run");
  const vendors = Array.from({ length: 5 }, (_, i) => ({ id: `v${i}`, domain: `site${i}.com`, status: "available", contacts: [] }));
  fresh().write({ project: [P("P", "Client")], linkVendor: vendors });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  const release = a.vault.suspendSync({ maxMs: 3_600_000, markDirty: true });
  const t = Date.now();
  for (const v of vendors) await a.db.linkVendor.update(v.id, { minPrice: 250, importDomainRating: 41, lastLinkDetectiveCheckAt: t });
  await b.db.project.update("P", { notes: "edited on the laptop mid-run" });
  await sleep(600); // B's save lands; A's poll is suspended for the run
  const periodic = await a.vault.flushSync(); // the run's periodic safety flush
  check(periodic === true, "the mid-run flush saved (after a 412 and a merge)");
  release();
  await a.vault.flushSync(); // the end-of-run flush
  await settle(a, b);
  check((await a.db.linkVendor.toArray()).every((v: Row) => v.minPrice === 250), "A still has every paid price");
  check(server.rows("linkVendor").every((v) => v.minPrice === 250), "the server has every paid price");
  check(server.row("project", "P")?.notes === "edited on the laptop mid-run", "and B's edit made during the run");
  check((await b.db.linkVendor.toArray()).every((v: Row) => v.minPrice === 250), "B pulled the prices");
  closeTab(a);
  closeTab(b);
}

async function v1PaidFieldsFoldIntoAnEdit(): Promise<void> {
  console.log("\nV1 — an unsaved edit to a vendor keeps its row, and still takes a newer paid lookup from elsewhere");
  fresh().write({ linkVendor: [{ id: "v", domain: "x.com", status: "available", contacts: [] }] });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  // B goes offline-ish: its saves fail for a moment, so its note stays pending.
  server.inject = (tab, method) =>
    tab === b && method === "PUT" ? json(503, { ok: false, code: "busy" }) : undefined;
  await b.db.linkVendor.update("v", { notes: "call Tuesday" });
  await a.db.linkVendor.update("v", { minPrice: 180, lastLinkDetectiveCheckAt: Date.now() });
  await sleep(500); // A's priced row is on the server
  server.inject = null;
  await b.vault.flushSync(); // 412 → merge → PUT
  await settle(a, b);
  const sv = server.row("linkVendor", "v");
  check(sv?.notes === "call Tuesday", "B's note is on the server");
  check(sv?.minPrice === 180, "and so is A's newer price — B's older copy did not revert it");
  const av = await a.db.linkVendor.get("v");
  check(av?.notes === "call Tuesday" && av?.minPrice === 180, "A converged on both");
  closeTab(a);
  closeTab(b);
}

async function v1AppendOnlyMetrics(): Promise<void> {
  console.log("\nV1 — domainMetricsResult is append-only: a merge fills gaps, never replaces, never deletes");
  fresh().write({ domainMetricsResult: [{ id: "m1", kind: "dr", domainKey: "x.com", dr: 40, checkedAt: 1 }] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  await a.db.domainMetricsResult.update("m1", { host: "x.com", source: "live" });
  await settle(a);
  // Another writer publishes an older copy of the row, and a tombstone for it.
  server.write({
    domainMetricsResult: [{ id: "m1", kind: "dr", domainKey: "x.com", dr: 12, checkedAt: 1, projectId: "P" }],
    "~tombstones": [{ t: "domainMetricsResult", k: "m1", at: Date.now() }] as unknown as Row[],
  });
  await settle(a);
  const m = await a.db.domainMetricsResult.get("m1");
  check(!!m, "the paid check is still here despite the tombstone");
  check(m?.dr === 40 && m?.host === "x.com", "its fields were not replaced by the older copy");
  check(m?.projectId === "P", "a field only the stored copy had was filled in");
  closeTab(a);
}

async function v4SiblingTabOlderSnapshot(): Promise<void> {
  console.log("\nV4 — two tabs: a sibling finishing an OLDER download must not write over a newer save");
  fresh().write({ project: [P("P", "c")], workItem: [{ id: "w1", projectId: "P", status: "planned" }] });
  const dev = new Device("A");
  const tab1 = await openTab(dev);
  const tab2 = await openTab(dev);
  const b = await openTab(new Device("B"));
  await tab1.vault.initVault();
  await tab2.vault.initVault();
  await b.vault.initVault();
  // Another device saves; tab 2's poll starts a slow download of that version.
  // Tab 1's polls are held off meanwhile — otherwise whichever tab polls first
  // downloads it and the other rightly skips it, and nothing here is tested.
  server.getDelay = (tab) => (tab === tab2 ? 1500 : 0);
  server.inject = (tab, method, url) => (tab === tab1 && method === "GET" && url.includes("meta") ? json(503, { ok: false }) : undefined);
  await b.db.project.update("P", { notes: "laptop" });
  check(await waitFor(() => server.log.some((l) => l.startsWith(`${b.name} PUT`) && l.includes("200"))), "(the other device saved)");
  check(await waitFor(() => tab2.statuses.at(-1) === "loading", 3000), "(tab 2 is downloading)");
  server.inject = null;
  // Meanwhile the user finishes the card in tab 1, which saves on top.
  await tab1.db.workItem.update("w1", { status: "done" });
  check(await waitFor(() => server.row("workItem", "w1")?.status === "done", 4000), "tab 1's save reached the server");
  await sleep(2000); // tab 2's download of the older version lands
  server.getDelay = null;
  check((await tab1.db.workItem.get("w1"))?.status === "done", "the shared database still says done");
  await tab1.db.project.update("P", { name: "keep working" });
  await settle(tab1, tab2, b);
  check(server.row("workItem", "w1")?.status === "done", "and so does the server after the next save");
  check(server.row("project", "P")?.notes === "laptop", "the other device's edit is there too");
  for (const t of [tab1, tab2, b]) closeTab(t);
}

async function v4SiblingSkipsRedundantDownload(): Promise<void> {
  console.log("\nV4 — a sibling tab does not re-download the version its sibling just pushed");
  fresh().write({ project: [P("P", "c")] });
  const dev = new Device("A");
  const tab1 = await openTab(dev);
  const tab2 = await openTab(dev);
  await tab1.vault.initVault();
  await tab2.vault.initVault();
  server.log.length = 0;
  await tab1.db.project.update("P", { name: "renamed" });
  await settle(tab1, tab2);
  check(server.puts(tab1).length === 1, "tab 1 saved once");
  check(!server.log.some((l) => l.startsWith(`${tab2.name} GET snapshot`)), "tab 2 never downloaded the snapshot");
  closeTab(tab1);
  closeTab(tab2);
}

async function v5WriteDuringRestore(): Promise<void> {
  console.log("\nV5 — a note typed while a big pull is being written still saves");
  fresh().write({ project: [P("P", "c")] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  // A big synced table (the file-import rows and the backlink rows stay out of the vault since 2026-10, so they are no longer the bulk of a pull).
  const bl = Array.from({ length: 12000 }, (_, i) => ({ id: `lv${i}`, domain: `d${i}.example`, status: "available", contacts: [] }));
  server.write({ project: [P("P", "c")], linkVendor: bl });
  let fired = false;
  a.db.linkVendor.hook("creating", () => {
    if (fired) return;
    fired = true;
    setTimeout(() => void a.db.annotation.add({ id: "note1", projectId: "P", date: "2026-09-24", label: "Title tag changed", kind: "title" }), 0);
  });
  await waitFor(() => fired, 5000);
  await settle(a);
  check(fired, "(the note was written while the pull was restoring)");
  check((await a.db.linkVendor.count()) === 12000, "the pull completed");
  check(server.rows("annotation").some((n) => n.id === "note1"), "the note reached the server");
  closeTab(a);
}

async function v6ReloadAfter401(): Promise<void> {
  console.log("\nV6 — a rename refused with 401, then a reload to sign in: it saves after the reload");
  fresh().write({ project: [P("P", "Old name")] });
  const dev = new Device("A");
  const tab = await openTab(dev);
  await tab.vault.initVault();
  server.inject = (t, method) => (t === tab && method === "PUT" ? json(401, { ok: false, code: "unauthenticated" }) : undefined);
  await tab.db.project.update("P", { name: "New name" });
  check(await waitFor(() => tab.statuses.at(-1) === "signed-out"), "the sidebar says signed out");
  closeTab(tab); // the login page is a navigation away
  server.inject = null;
  // Meanwhile another device saved something else.
  server.write({ project: [P("P", "Old name")], tag: [{ id: "t1", projectId: "P", kind: "keyword", value: "x", tags: ["laptop"] }] });
  const again = await openTab(dev);
  await again.vault.initVault();
  await settle(again);
  check(server.row("project", "P")?.name === "New name", "the rename reached the server after the reload");
  check(server.rows("tag").length === 1, "without dropping the other device's save");
  check((await again.db.project.get("P"))?.name === "New name", "and the rename is still here");
  closeTab(again);
}

async function v6ClosedInsideDebounce(): Promise<void> {
  console.log("\nV6 — a tab closed inside the debounce: the next load pushes the change");
  fresh().write({ project: [P("P", "Old")] });
  const dev = new Device("A");
  const tab = await openTab(dev);
  await tab.vault.initVault();
  await tab.db.project.update("P", { name: "Typed then closed" });
  closeTab(tab);
  const again = await openTab(dev);
  await again.vault.initVault();
  await settle(again);
  check(server.row("project", "P")?.name === "Typed then closed", "the change was pushed by the next load");
  closeTab(again);
}

async function v7DeleteTravels(): Promise<void> {
  console.log("\nV7 — deleting a client removes it everywhere, and nobody brings it back");
  fresh().write({
    project: [P("P", "Churned"), P("Q", "Kept")],
    snapshot: [{ id: "s1", projectId: "P", label: "x", importedAt: 1, sourceType: "api", tables: {} }, { id: "s9", projectId: "Q", label: "y", importedAt: 1, sourceType: "csv", tables: {} }],
    // Stored before the file-import rows stayed in each browser: the server keeps them, and a delete must still reach them.
    queryRow: [...[1, 2, 3].map((i) => Q(`q${i}`, "s1", "P")), Q("qQ", "s9", "Q")],
    workItem: [{ id: "w1", projectId: "P", status: "done" }],
  });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  check((await b.db.queryRow.count()) === 0, "(a pull leaves the stored file-import rows on the server)");
  // B's own import of P (kept in B only).
  await b.db.queryRow.bulkPut([Q("b1", "s1", "P"), Q("b2", "s1", "P")]);
  await a.deleteProjectData("P");
  await settle(a, b);
  check(!server.puts().some((l) => l.includes("409")), "no save was refused for leaving the file-import rows out");
  check(!server.row("project", "P") && server.rows("workItem").length === 0, "the server lost P and all its rows");
  check(server.rows("queryRow").map((r) => r.id).join() === "qQ", "including its stored file-import rows, while Q's were carried");
  const tombs = server.rows("~tombstones");
  check(tombs.length === 1 && tombs[0].t === "project" && tombs[0].k === "P", "as ONE tombstone for the client, not one per row");
  check(!(await b.db.project.get("P")) && (await b.db.queryRow.count()) === 0 && (await b.db.workItem.count()) === 0, "B deleted P and its rows on its next pull");
  await b.db.project.update("Q", { name: "Kept, edited on B" });
  await settle(a, b);
  check(!server.row("project", "P"), "B's next save did not bring P back");
  check(!(await a.db.project.get("P")), "and A did not get it back either");
  check(server.row("project", "Q")?.name === "Kept, edited on B", "(B's edit saved)");
  closeTab(a);
  closeTab(b);
}

async function v7SnapshotDeleteIsOneTombstone(): Promise<void> {
  console.log("\nV7 — deleting a snapshot (as importer.ts does) travels as one tombstone and takes its rows along");
  const rows = (n: number, t: string) => Array.from({ length: n }, (_, i) => ({ id: `${t}${i}`, snapshotId: "s1", projectId: "P" }));
  fresh().write({
    project: [P("P", "c")],
    snapshot: [{ id: "s1", projectId: "P", label: "May", importedAt: 1, sourceType: "csv", tables: {} }, { id: "s2", projectId: "P", label: "June", importedAt: 2, sourceType: "csv", tables: {} }],
    queryRow: [...rows(40, "q"), Q("q-june", "s2", "P")],
    pageRow: rows(10, "p"),
    dateRow: rows(30, "d"),
  });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  // B's own copy of both imports (the file-import rows stay in the browser that imported them).
  await b.db.queryRow.bulkPut([Q("bq1", "s1", "P"), Q("bq2", "s1", "P"), Q("bq-june", "s2", "P")]);
  await b.db.dateRow.bulkPut([{ id: "bd1", snapshotId: "s1", projectId: "P", date: "2026-05-01", clicks: 1, impressions: 1, ctr: 1, position: 1 }]);
  const d = a.db;
  await d.transaction("rw", [d.snapshot, d.queryRow, d.pageRow, d.dateRow, d.queryPageRow, d.deviceRow, d.countryRow], async () => {
    for (const t of [d.queryRow, d.pageRow, d.dateRow, d.queryPageRow, d.deviceRow, d.countryRow]) await t.where("snapshotId").equals("s1").delete();
    await d.snapshot.delete("s1");
  });
  await settle(a, b);
  const tombs = server.rows("~tombstones");
  check(tombs.length === 1 && tombs[0].t === "snapshot" && tombs[0].k === "s1", "one tombstone for the snapshot, none for its 80 rows");
  check((await b.db.queryRow.count()) === 1 && (await b.db.dateRow.count()) === 0 && !(await b.db.snapshot.get("s1")), "the other device dropped the snapshot and its rows");
  check(!!(await b.db.snapshot.get("s2")) && !!(await b.db.queryRow.get("bq-june")), "and kept the snapshot nobody deleted, with its rows");
  check(server.rows("queryRow").map((r) => r.id).join() === "q-june" && server.rows("pageRow").length === 0 && server.rows("dateRow").length === 0, "the server dropped the stored rows of s1 and carried s2's");
  closeTab(a);
  closeTab(b);
}

async function v7DeleteMeetsA412(): Promise<void> {
  console.log("\nV7 — a delete whose save meets a 412 stays deleted");
  fresh().write({ project: [P("P", "Churned"), P("Q", "Kept")], workItem: [{ id: "w1", projectId: "P", status: "done" }] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  server.write({ project: [P("P", "Churned"), P("Q", "Kept")], workItem: [{ id: "w1", projectId: "P", status: "done" }], tag: [{ id: "t", projectId: "Q", kind: "keyword", value: "v", tags: [] }] });
  await a.deleteProjectData("P");
  await settle(a);
  check(server.log.some((l) => l.includes("A") && l.includes("412")), "(the save met a 412)");
  check(!(await a.db.project.get("P")) && !(await a.db.workItem.get("w1")), "P stayed deleted here");
  check(!server.row("project", "P") && server.rows("tag").length === 1, "and on the server, next to the other device's save");
  closeTab(a);
}

async function v7EditAfterDeleteWins(): Promise<void> {
  console.log("\nV7 — an edit made after a delete (on a device that had not seen it) brings the row back everywhere");
  fresh().write({ project: [P("P", "Churned")] });
  const a = await openTab(new Device("A"));
  const b = await openTab(new Device("B"));
  await a.vault.initVault();
  await b.vault.initVault();
  server.inject = (tab, method) => (tab === b && method === "GET" ? json(503, { ok: false }) : undefined); // B hasn't heard yet
  await a.deleteProjectData("P");
  await sleep(600);
  await b.db.project.update("P", { name: "Not churned after all" });
  server.inject = null;
  await settle(a, b);
  check(server.row("project", "P")?.name === "Not churned after all", "the server has P again, with B's edit");
  check((await a.db.project.get("P"))?.name === "Not churned after all", "A got it back too");
  check(!server.rows("~tombstones").some((t) => t.k === "P"), "and the tombstone is gone");
  closeTab(a);
  closeTab(b);
}

async function v3RetriedFirstPull(): Promise<void> {
  console.log("\nV3 — a first pull that needed a retry does not leave a stale base behind");
  fresh().write({ project: [P("P", "Old name")] });
  let first = true;
  server.inject = (_t, method, url) => {
    if (method === "GET" && url.includes("snapshot") && first) {
      first = false;
      setTimeout(() => server.write({ project: [P("P", "Old name")], tag: [{ id: "t", projectId: "P", kind: "keyword", value: "x", tags: [] }] }), 20);
      return json(502, { ok: false });
    }
    return undefined;
  };
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  server.inject = null;
  server.log.length = 0;
  await a.db.project.update("P", { name: "New name" });
  await settle(a);
  check(!server.log.some((l) => l.includes("412")), "the first save after load did not meet a 412");
  check(server.row("project", "P")?.name === "New name", "and the rename is on the server");
  closeTab(a);
}

async function v9FirstMetaFailures(): Promise<void> {
  console.log("\nV9 — a failed first /meta keeps probing instead of turning sync off for the tab's life");
  for (const [label, first] of [
    ["429 Retry-After", () => json(429, { ok: false, code: "rate-limited", retryAfterMs: 300 }, { "Retry-After": "0.3" })],
    ["a timeout", () => { throw new DOMException("The operation was aborted.", "AbortError"); }],
    ["a proxy 502 page", () => new Response("<html>Bad Gateway</html>", { status: 502, headers: { "content-type": "text/html" } })],
  ] as const) {
    fresh().write({ project: [P("P", "Old")] });
    let n = 0;
    server.inject = (_t, _m, url) => (url.includes("meta") && n++ === 0 ? (first as () => Response)() : undefined);
    const a = await openTab(new Device("A"));
    const boot = a.vault.initVault();
    // Written while the vault is unreachable, into a database that has not
    // pulled anything yet — so a put, not an update of a row not here yet.
    await a.db.project.put(P("P", `edited despite ${label}`));
    await boot;
    await settle(a);
    server.inject = null;
    // The first entry is the state at subscription time, before boot began.
    check(!a.statuses.slice(1).includes("off"), `[${label}] never reported "off"`);
    check(server.row("project", "P")?.name === `edited despite ${label}`, `[${label}] the edit made meanwhile was saved`);
    closeTab(a);
  }
  fresh();
  const none = await openTab(new Device("A"), {
    onFetch: async () => new Response("<!doctype html>", { status: 404, headers: { "content-type": "text/html" } }),
  });
  await none.vault.initVault();
  check(none.statuses.at(-1) === "off", "a real 'no vault here' (a 404 page) is still off");
  check((await none.vault.vaultSettled(10)) === "off", "and settles as off");
  closeTab(none);
}

async function v8OutdatedBuild(): Promise<void> {
  console.log("\nV8 — a build older than the stored copy stops saving instead of dropping tables");
  fresh().write({ project: [P("P", "c")], futureTable: [{ id: "f1" }] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  check(a.statuses.at(-1) === "outdated", "an unknown table in the stored copy → outdated");
  await a.db.project.update("P", { name: "edited in the old tab" });
  await sleep(600);
  check(server.puts(a).length === 0, "no save went out");
  check(server.rows("futureTable").length === 1, "the table it does not know is still on the server");
  check((await a.db.table("vaultLog").where("pending").equals(1).count()) > 0, "its change waits in the log for the new build");
  closeTab(a);

  fresh().write({ project: [P("P", "c")] });
  const dev = new Device("B");
  const old = await openTab(dev);
  await old.vault.initVault();
  (Dexie as any).dependencies.indexedDB = dev.factory;
  const { RankLensDB } = await import(pathToFileURL(path.join(REPO, "src/lib/db.ts")).href + "?next");
  class NextDeploy extends RankLensDB {
    constructor() {
      super();
      this.version(23).stores({ futureTable: "id" });
    }
  }
  const next = new NextDeploy();
  await next.open();
  check(await waitFor(() => old.statuses.at(-1) === "outdated", 2000), "another tab opening a newer schema → outdated");
  await old.db.project.update("P", { name: "old tab keeps typing" });
  await sleep(600);
  check(server.puts(old).length === 0, "and that tab stops saving");
  next.close();
  closeTab(old);

  fresh().write({ project: [P("P", "c")], "~tombstones": [{ t: "project", k: "Z", at: Date.now() }] as unknown as Row[] });
  const c = await openTab(new Device("C"));
  await c.vault.initVault();
  server.inject = (_t, method) => (method === "PUT" ? json(409, { ok: false, code: "tables-missing", missing: ["newerThing"] }) : undefined);
  await c.db.project.update("P", { name: "x" });
  check(await waitFor(() => c.statuses.at(-1) === "outdated"), "a 409 tables-missing for a table it doesn't know → outdated");
  server.inject = null;
  closeTab(c);
}

async function v11ShrinkRefusedThenConfirmed(): Promise<void> {
  console.log("\nV11 — a refused shrink blocks, keeps pulling, and saves once confirmed");
  fresh().write({ project: [P("P", "Big client"), P("Q", "Other")] });
  const a = await openTab(new Device("A"));
  await a.vault.initVault();
  server.inject = (_t, method) =>
    method === "PUT" ? json(409, { ok: false, code: "shrink-refused", wiped: ["domainEntity"], missing: [], prevTotal: 600000, nextTotal: 420000 }) : undefined;
  await a.deleteProjectData("P");
  check(await waitFor(() => a.statuses.at(-1) === "blocked"), "the sidebar says blocked");
  check(typeof a.vault.getSyncDetail() === "string" && a.vault.getSyncDetail().includes("180,000"), "and explains how much the save would remove");
  server.inject = null;
  server.write({ project: [P("P", "Big client"), P("Q", "Other, renamed on the laptop")] });
  check(await waitFor(async () => (await a.db.project.get("Q"))?.name === "Other, renamed on the laptop"), "it still pulls other devices' changes while blocked");
  check(!(await a.db.project.get("P")), "without undoing the delete it is waiting to save");
  a.vault.allowShrinkOnNextSave();
  await settle(a);
  check(!server.row("project", "P") && server.row("project", "Q")?.name === "Other, renamed on the laptop", "confirming saves it");
  check(a.statuses.at(-1) === "synced", "and the status is green again");
  closeTab(a);
}

async function v12Backoff(): Promise<void> {
  console.log("\nV12 — failures a retry cannot fix are not retried every 5 s");
  for (const [label, res, maxPuts] of [
    ["503 readonly", () => json(503, { ok: false, code: "readonly" }), 1],
    ["429 Retry-After: 60", () => json(429, { ok: false, code: "rate-limited", retryAfterMs: 60000 }, { "Retry-After": "60" }), 1],
    ["500 (backs off 0.2, 0.4, 0.8 … s)", () => json(500, { ok: false }), 5],
    ["413 too large (exponential from 30 s)", () => json(413, { ok: false, code: "too-large" }), 1],
    ["409 backlinks-not-moved (the server is moving the rows)", () => json(409, { ok: false, code: "backlinks-not-moved", table: "backlinkRow", rows: 5 }), 1],
    ["409 backlinks-moved (an older tab: reload, no retry)", () => json(409, { ok: false, code: "backlinks-moved", table: "backlinkRow", rows: 5 }), 1],
  ] as const) {
    fresh().write({ project: [P("P", "c")] });
    const a = await openTab(new Device("A"));
    await a.vault.initVault();
    server.inject = (_t, method) => (method === "PUT" ? (res as () => Response)() : undefined);
    await a.db.project.update("P", { name: "x" });
    for (let i = 0; i < 6; i++) {
      await a.db.project.update("P", { notes: `keystroke ${i}` }); // edits do not break the backoff
      await sleep(400);
    }
    // Nothing that is not the retry's own timer may re-send the snapshot inside the backoff (a hidden tab's flush, a bulk import's end).
    await a.vault.flushSync();
    await a.vault.flushSync();
    const n = server.puts(a).length;
    check(n <= maxPuts, `[${label}] ${n} PUT(s) in ~2.5 s (at most ${maxPuts}), flushSync included`);
    server.inject = null;
    closeTab(a);
  }
}

async function v13Verdicts(): Promise<void> {
  console.log("\nV13 — the bootstrap is told when the vault has not delivered yet");
  fresh().write({ project: [P("P", "Real client")] });
  server.getDelay = () => 1500;
  const a = await openTab(new Device("A"));
  void a.vault.initVault();
  check((await a.vault.vaultSettled(300)) === "timeout", "a slow first pull reports timeout (not permission to create a project)");
  check((await a.vault.vaultSettled(5000)) === "hydrated", "then hydrated once it lands");
  server.getDelay = null;
  closeTab(a);
}

// --- the real server handler ------------------------------------------------------------

async function realServerWire(): Promise<void> {
  console.log("\nWire — the real server/vaultCore.mjs accepts the tombstone list and enforces it");
  const { createVaultRoutes } = await import(pathToFileURL(path.join(REPO, "server/vaultCore.mjs")).href);
  const dir = path.join(TMP, "real-vault");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "vault-virgin"), "");
  const routes = createVaultRoutes({ dataDir: dir, gzipBackups: true, requirePrecondition: true, refuseShrink: true, sentinelGate: true });
  const bridge = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : init.body ? Buffer.from(String(init.body)) : null;
    const req = Object.assign(Readable.from(body ? [body] : []), { method: (init.method ?? "GET").toUpperCase(), headers, url });
    const chunks: Buffer[] = [];
    const resHeaders: Record<string, string> = {};
    const res = Object.assign(
      new Writable({
        write(c, _e, cb) {
          chunks.push(Buffer.from(c));
          cb();
        },
      }),
      { statusCode: 200, setHeader: (k: string, v: string) => void (resHeaders[k.toLowerCase()] = String(v)) },
    );
    await routes.handle(req, res, url);
    if (!res.writableFinished) await finished(res);
    let out = Buffer.concat(chunks);
    if (resHeaders["content-encoding"] === "gzip") out = zlib.gunzipSync(out);
    return new Response(out, { status: res.statusCode, headers: { "content-type": resHeaders["content-type"] ?? "text/plain" } });
  };
  const a = await openTab(new Device("A"), { onFetch: bridge });
  await a.db.open();
  await a.db.project.bulkPut([P("P", "Churned"), P("Q", "Kept")]);
  // The kept client holds most of the data, as in a real vault. With only the
  // two project rows, deleting one is a 50% drop, which the server's shrink
  // guard refuses outright (a tombstone is bookkeeping, not a row, so it does
  // not offset the drop) — the confirm-to-shrink path, not this one.
  await a.db.annotation.bulkPut(Array.from({ length: 12 }, (_, i) => ({ id: `kn${i}`, projectId: "Q", date: "2026-09-01", label: `kept ${i}`, kind: "note" })));
  await a.vault.initVault();
  await settle(a);
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, "ranklens-vault.json"), "utf8"));
  check(onDisk().project?.length === 2 && Array.isArray(onDisk()["~tombstones"]), "a first run seeded the real vault, tombstone list included");
  await a.deleteProjectData("P");
  await settle(a);
  check(onDisk().project?.length === 1 && onDisk()["~tombstones"]?.length === 1, "a delete was accepted, carried as a tombstone");
  // What a tab still running the previous build would send: no tombstone list.
  const stale = JSON.stringify({ ...onDisk(), "~tombstones": undefined });
  const counts = Object.fromEntries(Object.entries(JSON.parse(stale)).map(([k, v]) => [k, (v as unknown[]).length]));
  const mtime = fs.statSync(path.join(dir, "ranklens-vault.json")).mtimeMs;
  const r = await bridge("/__vault/snapshot", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Vault-Counts": JSON.stringify(counts), "X-Vault-Base-Mtime": String(mtime) },
    body: stale,
  });
  check(r.status === 409 && (await r.json()).code === "tables-missing", "an older build's save without it is refused (409 tables-missing)");
  closeTab(a);
}

async function realServerFileImports(): Promise<void> {
  console.log("\nWire #37 — the real server keeps the stored file-import rows a browser no longer uploads, and a client delete still reaches them");
  const v = await realVault("file-import-vault");
  // What the vault holds after years of browsers that uploaded every import.
  const notes = Array.from({ length: 12 }, (_, i) => ({ id: `kn${i}`, projectId: "Q", date: "2026-09-01", label: `kept ${i}`, kind: "note" }));
  const stored = {
    project: [P("P", "Churned"), P("Q", "Kept")],
    snapshot: [{ id: "sP", projectId: "P", label: "x", importedAt: 1, sourceType: "csv", tables: {} }, { id: "sQ", projectId: "Q", label: "y", importedAt: 1, sourceType: "csv", tables: {} }],
    annotation: notes,
    queryRow: [Q("p1", "sP", "P"), Q("p2", "sP", "P"), Q("p3", "sP", "P"), ...Array.from({ length: 12 }, (_, i) => Q(`k${i}`, "sQ", "Q"))],
    pageRow: [{ id: "pp1", snapshotId: "sP", projectId: "P", page: "/", clicks: 1, impressions: 1, ctr: 1, position: 1 }],
    "~tombstones": [],
  };
  fs.writeFileSync(path.join(TMP, "file-import-vault", "ranklens-vault.json"), JSON.stringify(stored));
  const a = await openTab(new Device("A"), { onFetch: v.bridge });
  await a.db.open();
  await a.vault.initVault();
  await settle(a);
  check((await a.db.queryRow.count()) === 0 && (await a.db.annotation.count()) === 12, "the pull took the synced tables and left the file-import rows on the server");
  await a.db.annotation.update("kn0", { label: "edited" });
  await settle(a);
  check(v.log.some((l) => l === "PUT snapshot -> 200") && !v.log.some((l) => l.includes("409")), `a save without them is accepted (${v.log.join(", ")})`);
  check(v.onDisk().annotation?.find((n) => n.id === "kn0")?.label === "edited", "(the edit landed)");
  check(v.onDisk().queryRow?.length === 15 && v.onDisk().pageRow?.length === 1, "the stored file-import rows were carried into the new version");
  await a.deleteProjectData("P");
  await settle(a);
  const disk = v.onDisk();
  check(!disk.project?.some((p) => p.id === "P") && disk["~tombstones"]?.length === 1, "the delete landed as one tombstone");
  check(disk.queryRow?.length === 12 && disk.queryRow.every((r) => r.projectId === "Q") && disk.pageRow?.length === 0, "and took P's stored file-import rows with it, keeping Q's");
  closeTab(a);
}

/** A handler-backed fetch for the real server/vaultCore.mjs routes, optionally holding PUTs until released. */
async function realVault(name: string) {
  const { createVaultRoutes } = await import(pathToFileURL(path.join(REPO, "server/vaultCore.mjs")).href);
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "vault-virgin"), "");
  const routes = createVaultRoutes({ dataDir: dir, gzipBackups: true, requirePrecondition: true, refuseShrink: true, sentinelGate: true });
  let hold: Promise<void> | null = null;
  const log: string[] = [];
  const bridge = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = (init.method ?? "GET").toUpperCase();
    if (method === "PUT" && hold) await hold;
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : init.body ? Buffer.from(String(init.body)) : null;
    const req = Object.assign(Readable.from(body ? [body] : []), { method, headers, url });
    const chunks: Buffer[] = [];
    const resHeaders: Record<string, string> = {};
    const res = Object.assign(
      new Writable({
        write(c, _e, cb) {
          chunks.push(Buffer.from(c));
          cb();
        },
      }),
      { statusCode: 200, setHeader: (k: string, v: string) => void (resHeaders[k.toLowerCase()] = String(v)) },
    );
    await routes.handle(req, res, url);
    if (!res.writableFinished) await finished(res);
    let out = Buffer.concat(chunks);
    if (resHeaders["content-encoding"] === "gzip") out = zlib.gunzipSync(out);
    if (!url.startsWith("/__vault/meta")) log.push(`${method} ${url.split("?")[0].replace("/__vault/", "")} -> ${res.statusCode}`);
    return new Response(out, { status: res.statusCode, headers: { "content-type": resHeaders["content-type"] ?? "text/plain" } });
  };
  const file = path.join(dir, "ranklens-vault.json");
  return {
    bridge,
    log,
    onDisk: () => JSON.parse(fs.readFileSync(file, "utf8")) as Data,
    mtime: () => fs.statSync(file).mtimeMs,
    holdPuts() {
      let release!: () => void;
      hold = new Promise<void>((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

async function mcpPatchMeetsUnsavedEdit(): Promise<void> {
  console.log("\nMCP — a record-level patch (Claude) lands while this browser has an unsaved edit to the same row");
  const v = await realVault("mcp-vault");
  const a = await openTab(new Device("A"), { onFetch: v.bridge });
  await a.db.open();
  const W = (id: string, title: string, notes: string): Row => ({ id, projectId: "P", area: "onpage", kind: "title-meta", title, subjectKind: "page", status: "planned", priority: "medium", plannedFor: "2026-10", notes, createdAt: 1, updatedAt: 1 });
  await a.db.project.bulkPut([P("P", "Client")]);
  await a.db.workItem.bulkPut([W("w1", "Same row", "original"), W("w2", "Other row", "original")]);
  await a.vault.initVault();
  await settle(a);
  check(v.onDisk().workItem?.length === 2, "the browser seeded the real vault");

  // The browser's save is held on the wire, so its edit is pending when Claude writes.
  const release = v.holdPuts();
  await a.db.workItem.update("w1", { notes: "typed in the browser", updatedAt: 2 });
  await sleep(150);

  // Claude: change the same row, another row, and add an issue — on the current base.
  const r = await v.bridge("/__vault/patch", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Vault-Base-Mtime": String(v.mtime()) },
    body: JSON.stringify({
      ops: [
        { op: "put", table: "workItem", keyPath: "id", row: { ...v.onDisk().workItem!.find((w) => w.id === "w1"), notes: "written by Claude", title: "Same row, renamed by Claude", updatedBy: "claude", updatedAt: 3 } },
        { op: "put", table: "workItem", keyPath: "id", row: { ...v.onDisk().workItem!.find((w) => w.id === "w2"), title: "Retitled by Claude", updatedBy: "claude", updatedAt: 3 } },
        { op: "insert", table: "issue", keyPath: "id", row: { id: "iss|P|x", projectId: "P", title: "Found by Claude", category: "on-page", severity: "high", sourceTool: "manual", status: "open", firstSeen: "2026-09-25", linkedWorkItemIds: [], createdBy: "claude", createdAt: 3, updatedAt: 3 } },
      ],
    }),
  });
  check(r.status === 200, `the patch landed (${r.status})`);

  release(); // the browser's held save now arrives on a stale base
  await settle(a);
  const disk = v.onDisk();
  check(v.log.some((l) => l === "PUT snapshot -> 412"), "(the browser's held save met 412 and merged)");
  check(disk.workItem!.find((w) => w.id === "w1")?.notes === "typed in the browser", "the browser's unsaved edit to the same row won — it was never lost");
  check(disk.workItem!.find((w) => w.id === "w1")?.title === "Same row, renamed by Claude", "Claude's change to ANOTHER FIELD of the same row survived the browser's save (merged field by field, 2026-10-29)");
  check(disk.workItem!.find((w) => w.id === "w2")?.title === "Retitled by Claude", "Claude's change to another row survived the browser's save");
  check(disk.issue?.length === 1 && disk.issue[0].title === "Found by Claude", "Claude's new issue survived the browser's save");
  check((await a.db.workItem.get("w2"))?.title === "Retitled by Claude", "the browser pulled Claude's change");
  check((await a.db.issue.get("iss|P|x"))?.createdBy === "claude", "the browser pulled Claude's issue into its own database");
  closeTab(a);
}

async function partialPulls(): Promise<void> {
  console.log("\nPartial pulls — a change downloads only the tables that changed, plus the tombstones");
  const v = await realVault("partial-vault");
  const a = await openTab(new Device("A"), { onFetch: v.bridge });
  await a.db.open();
  const W = (id: string, title: string): Row => ({ id, projectId: "P", area: "onpage", kind: "title-meta", title, subjectKind: "page", status: "planned", priority: "medium", plannedFor: "2026-10", createdAt: 1, updatedAt: 1 });
  await a.db.project.bulkPut([P("P", "Client")]);
  await a.db.workItem.bulkPut([W("w1", "One"), W("w2", "Two"), W("w3", "Three")]);
  // The bulk of a real vault: rows that never change here and must never be downloaded again.
  await a.db.linkVendor.bulkPut(Array.from({ length: 400 }, (_, i) => ({ id: `lv${i}`, domain: `d${i}.example`, status: "available", contacts: [] })));
  await a.vault.initVault();
  await settle(a);
  await sleep(300); // the fingerprints of the seeded version are recorded after saving goes quiet
  check(v.onDisk().workItem?.length === 3, "the browser seeded the real vault");

  // Claude adds an issue (the MCP's record-level patch).
  v.log.length = 0;
  const r = await v.bridge("/__vault/patch", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Vault-Base-Mtime": String(v.mtime()) },
    body: JSON.stringify({ ops: [{ op: "insert", table: "issue", keyPath: "id", row: { id: "iss|P|a", projectId: "P", title: "Found by Claude", category: "on-page", severity: "high", sourceTool: "manual", status: "open", firstSeen: "2026-09-29", linkedWorkItemIds: [], createdAt: 3, updatedAt: 3 } }] }),
  });
  check(r.status === 200, "Claude's patch landed");
  await settle(a);
  check((await a.db.issue.get("iss|P|a"))?.title === "Found by Claude", "the open tab has Claude's issue");
  check(v.log.some((l) => l.startsWith("GET tables")) && !v.log.some((l) => l.startsWith("GET snapshot")), `it came table by table, not as the whole vault (${v.log.join(", ")})`);
  check(a.vault.vaultPullStats().partialPulls >= 1, "counted as a partial pull");
  check((await a.db.linkVendor.count()) === 400, "every unchanged row is still there");

  // A delete made on another device travels as a tombstone, table by table too.
  const b = await openTab(new Device("B"), { onFetch: v.bridge });
  await b.db.open();
  await b.vault.initVault();
  await settle(a, b);
  check((await b.db.workItem.count()) === 3, "a second device pulled everything (it had no fingerprints yet: a full pull)");
  await sleep(300);
  v.log.length = 0;
  await b.db.workItem.delete("w2");
  await settle(a, b);
  await sleep(600);
  check((await a.db.workItem.get("w2")) === undefined, "the delete made on device B reached device A");
  check((await a.db.workItem.count()) === 2 && (await a.db.issue.count()) === 1, "and nothing else was lost");
  check(!v.log.some((l) => l.startsWith("GET snapshot")), `still no whole-vault download (${v.log.join(", ")})`);

  // Fingerprints missing (cleared storage, an older server): the full pull, as before.
  a.device.localStorage.removeItem("ranklens:vault-table-hashes");
  v.log.length = 0;
  await b.db.workItem.update("w1", { title: "Renamed on B", updatedAt: 5 });
  await settle(a, b);
  await sleep(600);
  check((await a.db.workItem.get("w1"))?.title === "Renamed on B", "without fingerprints the change still arrives");
  check(v.log.some((l) => l.startsWith("GET snapshot")), "by the full pull it always used");
  closeTab(a);
  closeTab(b);
}

async function main(): Promise<void> {
  const only = process.argv[2];
  const all: [string, () => Promise<void>][] = [
    ["v2a", v2TwoDevicesTwoEdits],
    ["v2b", v2OtherDeviceSavedFirst],
    ["v1a", v1PaidImportSurvives],
    ["v1b", v1PaidFieldsFoldIntoAnEdit],
    ["v1c", v1AppendOnlyMetrics],
    ["v4a", v4SiblingTabOlderSnapshot],
    ["v4b", v4SiblingSkipsRedundantDownload],
    ["v5", v5WriteDuringRestore],
    ["v6a", v6ReloadAfter401],
    ["v6b", v6ClosedInsideDebounce],
    ["v7a", v7DeleteTravels],
    ["v7b", v7DeleteMeetsA412],
    ["v7d", v7SnapshotDeleteIsOneTombstone],
    ["v7c", v7EditAfterDeleteWins],
    ["v3", v3RetriedFirstPull],
    ["v9", v9FirstMetaFailures],
    ["v8", v8OutdatedBuild],
    ["v11", v11ShrinkRefusedThenConfirmed],
    ["v12", v12Backoff],
    ["v13", v13Verdicts],
    ["wire", realServerWire],
    ["wire37", realServerFileImports],
    ["mcp", mcpPatchMeetsUnsavedEdit],
    ["partial", partialPulls],
  ];
  for (const [key, fn] of all) {
    if (only && key !== only) continue;
    server.inject = null;
    server.getDelay = null;
    explained = false;
    await fn();
    for (const t of openTabs) closeTab(t);
  }
  console.log(failures === 0 ? "\nAll vault sync checks passed." : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
