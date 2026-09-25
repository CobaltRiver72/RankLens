// Regression checks for the backlinks-module review fixes (S1, I1–I6, R1, R2,
// R4, D1/D2, W1–W5, P1). Each block names the finding it pins down.
//
// SAFETY: fake-indexeddb only — this process's heap, gone on exit. No network:
// fetch is replaced before any app module loads, so the companion push that
// follows every recompute goes nowhere. The backlinks Web Worker runs in-process
// through a tiny Worker shim (below).
//
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_fixes_check.ts
import "fake-indexeddb/auto";
import { createHash } from "node:crypto";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

// --- browser globals the app code expects -----------------------------------

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;

/**
 * The backlinks worker, in-process. The worker module assigns `self.onmessage`
 * and replies through `self.postMessage`; each shim instance points the reply
 * channel at itself just before handing the request over. Reconcile replies
 * synchronously, so concurrent recomputes still get their own answers.
 */
(globalThis as { self?: unknown }).self = globalThis;
let workerModule: Promise<unknown> | null = null;
class InProcessWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  postMessage(req: unknown): void {
    workerModule ??= import("@/lib/worker/backlinks.worker");
    void workerModule.then(() => {
      const g = globalThis as unknown as { postMessage: (m: unknown) => void; onmessage: (e: { data: unknown }) => void };
      g.postMessage = (m) => this.onmessage?.({ data: m });
      g.onmessage({ data: req });
    });
  }
  terminate(): void {}
}
(globalThis as { Worker?: unknown }).Worker = InProcessWorker;

const utf8 = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;

async function main(): Promise<void> {
  const { keysForUrl, keysForDomain, domainKeys } = await import("@/lib/backlinks/canonical");
  const { coerceDateTime } = await import("@/lib/backlinks/coerce");
  const { decodeSmart } = await import("@/lib/backlinks/decode");
  const { detectBacklinkTable } = await import("@/lib/backlinks/detect");
  const { reconcile } = await import("@/lib/backlinks/reconcile");
  const { buildLinkFlow } = await import("@/lib/backlinks/linkFlow");
  const { planDisavow, buildDisavowText } = await import("@/lib/backlinks/disavow");
  const { sourcePlanUrl } = await import("@/lib/backlinks/planItems");
  const { libraryEntryFor } = await import("@/lib/backlinks/sourceFromDomain");
  const { parseBacklinkFiles } = await import("@/lib/backlinks/importer");
  type Types = typeof import("@/lib/backlinks/types");
  type BacklinkImport = import("@/lib/backlinks/types").BacklinkImport;
  type BacklinkRow = import("@/lib/backlinks/types").BacklinkRow;
  type LinkEntity = import("@/lib/backlinks/types").LinkEntity;
  type SourceLibraryEntry = import("@/lib/backlinks/types").SourceLibraryEntry;
  void (null as unknown as Types);

  // --- S1: non-http(s) schemes are not URLs ----------------------------------
  console.log("S1 — canonical keys refuse other schemes");
  for (const bad of ["javascript:/**/alert(document.domain)", "JavaScript:/x/+alert(1)", "java\tscript:/**/alert(1)", "data:/x", "vbscript:/x", "mailto:a@b.com"]) {
    eq(keysForUrl(bad), null, `keysForUrl(${JSON.stringify(bad)}) is null`);
  }
  eq(keysForUrl("localhost:3000/x")?.urlKey, "localhost:3000/x", "host:port is still a host, not a scheme");
  eq(keysForUrl("example.com:8080/a")?.urlKey, "example.com:8080/a", "domain:port is still a host");
  eq(keysForUrl("https:/example.com/a")?.urlKey, "example.com/a", "one-slash https still parses");
  eq(keysForUrl("https:/example.com/a")?.domainKey, "example.com", "…and its domainKey agrees with its urlKey");
  eq(domainKeys("//example.com/a").domainKey, "example.com", "protocol-relative input has a domain");

  const parsedEvil = await parseBacklinkFiles([
    {
      name: "ahrefs-backlinks.csv",
      buffer: utf8("Referring page URL,Target URL,Anchor\njavascript:/**/alert(document.domain),https://acme.com/,x\nhttps://ok.org/p,https://acme.com/,y\n"),
    },
  ]);
  eq(parsedEvil.files[0].rows.map((r) => r.sourceUrlRaw), ["https://ok.org/p"], "a javascript: source URL never becomes a row");
  eq(parsedEvil.files[0].skippedRows, 1, "…it is counted as skipped");

  // --- I4: IDN domains key the same bare or in a URL --------------------------
  console.log("I4 — punycode for bare hosts");
  eq(keysForDomain("münchen.de").domainKey, "xn--mnchen-3ya.de", "bare Unicode domain is punycoded");
  eq(keysForDomain("München.DE").domainKey, "xn--mnchen-3ya.de", "…case-insensitively");
  eq(keysForUrl("https://münchen.de/x")?.domainKey, "xn--mnchen-3ya.de", "URL form agrees");
  eq(keysForUrl("münchen.de/x")?.domainKey, "xn--mnchen-3ya.de", "scheme-less URL agrees with its own urlKey");
  eq(keysForDomain("Example.COM").domainKey, "example.com", "ASCII domains unchanged");

  // --- R1 + I4 + W5 through reconcile -----------------------------------------
  console.log("R1/I4/W5 — reconcile");
  let seq = 0;
  const mkImp = (tool: BacklinkImport["tool"], reportType: BacklinkImport["reportType"]): BacklinkImport => ({
    id: `${tool}_${reportType}`,
    projectId: "p",
    tool,
    reportType,
    asOf: "2026-09-01",
    importedAt: 1,
    label: "",
    rowCount: 0,
    contentHash: "h" + seq++,
    targetScope: "default",
  });
  const link = (importId: string, src: string, tgt: string): BacklinkRow => {
    const s = keysForUrl(src)!;
    const t = keysForUrl(tgt)!;
    return { id: "r" + seq++, importId, projectId: "p", granularity: "link", sourceUrlRaw: src, sourceUrlKey: s.urlKey, sourceUrlLenient: s.lenient, sourceDomainKey: s.domainKey, sourceRegDomain: s.regDomain, targetUrlRaw: tgt, targetUrlKey: t.urlKey, linkKey: `${s.urlKey} ${t.urlKey}` };
  };
  const site = (importId: string, host: string, n: number, dr?: number): BacklinkRow => {
    const d = keysForDomain(host);
    return { id: "r" + seq++, importId, projectId: "p", granularity: "domain", sourceUrlRaw: host, sourceDomainKey: d.domainKey, sourceRegDomain: d.regDomain, linkCount: n, targetCount: 1, domainRating: dr };
  };
  const A = mkImp("ahrefs", "ahrefs_backlinks");
  const G = mkImp("gsc", "gsc_top_linking_sites");
  const out = reconcile({
    projectId: "p",
    computedAt: 1,
    verifications: [],
    imports: [
      { import: A, rows: [link(A.id, "https://acme.webflow.io/p", "http://www.client.com/page/"), link(A.id, "https://other.webflow.io/q", "https://client.com/"), link(A.id, "https://münchen.de/x", "https://client.com/")] },
      { import: G, rows: [site(G.id, "webflow.io", 7), site(G.id, "münchen.de", 3)] },
    ],
  });
  eq(out.domains.map((d) => d.domainKey).sort(), ["acme.webflow.io", "other.webflow.io", "xn--mnchen-3ya.de"], "no phantom webflow.io row, no second münchen.de");
  assert(out.links.find((l) => l.sourceUrlKey === "xn--mnchen-3ya.de/x")?.bucket === "confirmed", "IDN link matches GSC's bare domain → confirmed");
  assert(out.links.filter((l) => l.sourceDomainKey.endsWith("webflow.io")).every((l) => l.gsc === "domain"), "platform sites still carry GSC's domain-level presence");
  eq(out.links.find((l) => l.sourceUrlKey === "acme.webflow.io/p")?.targetDisplayUrl, "http://www.client.com/page/", "W5: the exported target URL is kept for the tracer");

  const R = mkImp("ahrefs", "ahrefs_refdomains");
  const kept = reconcile({
    projectId: "p",
    computedAt: 1,
    verifications: [],
    imports: [
      { import: A, rows: [link(A.id, "https://acme.webflow.io/p", "https://client.com/")] },
      { import: G, rows: [site(G.id, "webflow.io", 7)] },
      { import: R, rows: [site(R.id, "webflow.io", 2, 90)] },
    ],
  });
  assert(kept.domains.some((d) => d.domainKey === "webflow.io"), "a platform a refdomains export names itself is kept");

  // --- I5: Semrush "Lost link" -----------------------------------------------
  console.log("I5 — Semrush lost flag");
  const semrushHeaders = ["Page ascore", "Source title", "Source url", "Target url", "Anchor", "Nofollow", "First seen", "Last seen", "New link", "Lost link"];
  eq(detectBacklinkTable(semrushHeaders, "x-backlinks.csv")?.columns.lostStatus, 9, "Lost link maps to lostStatus");
  const refdom = detectBacklinkTable(["Domain", "Domain rating", "Links to target", "Lost links", "First seen"], "x-refdomains.csv");
  assert(refdom?.columns.lostStatus === undefined && refdom.unmappedHeaders.includes("Lost links"), "Ahrefs refdomains' 'Lost links' COUNT is not taken for it");
  const semrushParsed = await parseBacklinkFiles([
    {
      name: "semrush-backlinks.csv",
      buffer: utf8(semrushHeaders.join(",") + "\n66,t,https://a.com/1,https://client.com/,x,false,2024-01-01,2024-06-01,false,true\n60,t,https://b.com/1,https://client.com/,y,false,2024-01-01,2024-06-01,true,false\n"),
    },
  ]);
  eq(semrushParsed.files[0].rows.map((r) => r.lost ?? false), [true, false], "Lost link=true is lost, false is not");

  // --- I6: dates ---------------------------------------------------------------
  console.log("I6 — date coercion");
  const dates: [string, string | undefined][] = [
    ["2024-05-14 08:12:33", "2024-05-14"],
    ["14/05/2024", "2024-05-14"],
    ["5/14/2024", "2024-05-14"],
    ["05/14/24", "2024-05-14"],
    ["13/13/2024", undefined],
    ["14.05.2024", "2024-05-14"],
    ["2024/05/14", "2024-05-14"],
    ["May 14, 2024", "2024-05-14"],
    ["14 May 2024", "2024-05-14"],
    ["1715644800", "2024-05-14"],
    ["2024-14-05", undefined],
    ["Page 404", undefined],
    ["Link removed", undefined],
  ];
  for (const [raw, want] of dates) eq(coerceDateTime(raw), want, `coerceDateTime(${JSON.stringify(raw)})`);

  // --- I6: Windows-1252 decode ------------------------------------------------
  console.log("I6 — decode");
  eq(decodeSmart(new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer), { text: "café", encoding: "windows-1252" }, "cp1252 bytes decode as cp1252, not U+FFFD");
  eq(decodeSmart(utf8("café")), { text: "café", encoding: "utf-8" }, "valid UTF-8 is unchanged");

  // --- I3: one bad file does not sink the batch --------------------------------
  console.log("I3 — corrupt file in a batch");
  const batch = await parseBacklinkFiles([
    { name: "good.csv", buffer: utf8("Referring page URL,Target URL\nhttps://a.com/1,https://acme.com/\n") },
    { name: "broken.zip", buffer: new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]).buffer },
  ]);
  eq(batch.files.map((f) => [f.fileName, f.tool]), [["broken.zip", null], ["good.csv", "ahrefs"]], "good file parsed, broken one reported");
  assert(!!batch.files.find((f) => f.fileName === "broken.zip")?.parseNote, "…with a reason");

  // --- R4: link flow compares hosts with hosts ---------------------------------
  console.log("R4 — link flow");
  const le = (src: string, dom: string, tgt: string) => ({ sourceUrlKey: src, sourceDomainKey: dom, targetUrlKey: tgt }) as LinkEntity;
  const flow = buildLinkFlow([
    le("shop.client.com/blog/post", "client.com", "shop.client.com/product"),
    le("blog.client.com/x", "client.com", "client.com/"),
    le("thirdparty.org/a", "thirdparty.org", "shop.client.com/product"),
  ]);
  const shop = flow.rows.find((r) => r.host === "shop.client.com")!;
  eq([shop.thirdParty.links, shop.sameHost.links], [1, 1], "an internal link on a subdomain site is not third-party");
  eq(flow.rows.find((r) => r.host === "client.com")?.sameHost.links, 1, "own subdomain → root stays same-domain");

  // --- D1/D2: disavow lines ------------------------------------------------------
  console.log("D1/D2 — disavow");
  const plan = planDisavow({
    domains: ["münchen.de", "WWW.Spam.COM", "client.com", "not a domain"],
    urls: ["https://spam.net/a\ndomain:client.com", "https://ok.example.org/p", "https://ok.example.org/p", "spam.net/key-only", "https://blog.client.com/x", "javascript:alert(1)"],
    ownDomains: ["sc-domain:client.com"],
  });
  eq(plan.domains, ["spam.com", "xn--mnchen-3ya.de"], "domains: punycode, www stripped, own domain held back");
  eq(plan.urls, ["https://ok.example.org/p"], "urls: deduped; injected-newline, scheme-less, own-domain and javascript: all held back");
  eq(plan.refused.filter((r) => r.reason === "own-domain").map((r) => r.entry).sort(), ["client.com", "https://blog.client.com/x"], "own-domain refusals are reported");
  assert(plan.refused.some((r) => r.reason === "invalid" && r.entry.includes("\n")), "the newline entry is reported as invalid");
  const text = buildDisavowText({ domains: ["spam.com"], urls: [], project: "Client\ndomain:client.com", ownDomains: ["client.com"] });
  eq(text.split("\n").filter((l) => l && !l.startsWith("#")), ["domain:spam.com"], "a newline in the project name cannot start a live line");

  // --- S1: plan URLs are always http(s) -------------------------------------------
  console.log("S1 — plan URLs");
  const evilEntry = { domainKey: "evil.com", submitUrl: "javascript:alert(1)", homepageUrl: "data:text/html,x" } as SourceLibraryEntry;
  eq(sourcePlanUrl(evilEntry, "javascript:/**/alert(1)"), "https://evil.com", "javascript:/data: candidates are skipped");
  eq(sourcePlanUrl({ domainKey: "yelp.com", submitUrl: "biz.yelp.com" } as SourceLibraryEntry), "https://biz.yelp.com/", "a scheme-less submit URL gets https://");

  // --- W1: library lookup by the key a domain was added under -------------------
  console.log("W1 — library lookup");
  const lib = [
    { id: "1", domainKey: "blogspot.com", aliases: [] },
    { id: "2", domainKey: "nvscustoms.github.io", aliases: [] },
    { id: "3", domainKey: "yellowpages.com", aliases: ["yp.com"] },
  ] as unknown as SourceLibraryEntry[];
  eq(libraryEntryFor(lib, "acme.blogspot.com")?.id, "1", "a platform site finds the platform entry");
  eq(libraryEntryFor(lib, "nvscustoms.github.io")?.id, "2", "an entry under the exact site key wins");
  eq(libraryEntryFor(lib, "yp.com")?.id, "3", "aliases still match");
  eq(libraryEntryFor(lib, "other.com"), undefined, "unknown stays unknown");

  // --- DB-backed checks -------------------------------------------------------------
  const { db } = await import("@/lib/db");
  const { importBacklinkFiles, commitParsedBacklinks, currentImportIds, deleteBacklinkImport } = await import("@/lib/backlinks/importer");
  const { addManualLinks } = await import("@/lib/backlinks/manualLinks");
  const { latestImportDiff } = await import("@/lib/backlinks/diff");
  const { loadStarterLibrary, updateSource, portfolioSuggestions } = await import("@/lib/backlinks/sources");
  const now = Date.now();
  const project = (id: string) => db.project.add({ id, name: id, gscProperty: "sc-domain:client.com", createdAt: now, updatedAt: now } as never);

  // I1 — parts of one export in one batch are merged, not replaced.
  console.log("I1 — multi-part exports");
  await project("p1");
  const hdr = "Referring page URL,Target URL,Anchor,Domain rating,Last seen\n";
  const part1 = hdr + "https://a.com/1,https://client.com/,a,10,2026-09-20\nhttps://b.com/1,https://client.com/,b,20,2026-09-20\n";
  const part2 = hdr + "https://c.com/1,https://client.com/,c,30,2026-09-20\nhttps://d.com/1,https://client.com/,d,40,2026-09-20\n";
  const sum = await importBacklinkFiles("p1", [
    { name: "client.com-backlinks_part1.csv", buffer: utf8(part1) },
    { name: "client.com-backlinks_part2.csv", buffer: utf8(part2) },
  ]);
  const p1Imports = await db.backlinkImport.where("projectId").equals("p1").toArray();
  eq(p1Imports.length, 1, "one import for the two parts");
  eq(await db.backlinkRow.where("projectId").equals("p1").count(), 4, "every part's rows kept");
  eq((await db.linkEntity.where("projectId").equals("p1").toArray()).map((l) => l.sourceUrlKey).sort(), ["a.com/1", "b.com/1", "c.com/1", "d.com/1"], "every part's links reconciled");
  eq(sum.files.length, 1, "the summary reports the merged import");

  // …and a later batch that replaces an import says so.
  const part3 = hdr + "https://e.com/1,https://client.com/,e,50,2026-09-20\n";
  const sum2 = await importBacklinkFiles("p1", [{ name: "client.com-backlinks_part3.csv", buffer: utf8(part3) }]);
  assert(sum2.warnings.some((w) => w.includes("replaced") && w.includes("part1")), "a cross-batch replace is warned about, naming what it replaced");

  // R2 — diff counts only the tool's own lost flags as lost.
  console.log("R2 — diff");
  const lostHdr = "Referring page URL,Target URL,Last seen,Lost status\n";
  await importBacklinkFiles("p1", [{ name: "client.com-backlinks_new.csv", buffer: utf8(lostHdr + "https://e.com/1,https://client.com/,2026-09-22,Link removed\nhttps://f.com/1,https://client.com/,2026-09-22,\n") }]);
  const diff = await latestImportDiff("p1");
  eq(diff?.lostReported, 1, "lostReported = rows the newer export flags lost");
  eq(diff?.links.removed.length, 0, "nothing inferred from absence here (e.com is still present, flagged)");

  // W3 — history is visible and an import can be deleted.
  const all = await db.backlinkImport.where("projectId").equals("p1").toArray();
  const current = currentImportIds(all);
  eq(all.filter((i) => !current.has(i.id)).length, 1, "the superseded import is identifiable");
  const newest = all.find((i) => i.fileName === "client.com-backlinks_new.csv")!;
  await deleteBacklinkImport(newest.id);
  assert(!(await db.backlinkImport.get(newest.id)), "deleteBacklinkImport removes the import");
  eq(await db.backlinkRow.where("importId").equals(newest.id).count(), 0, "…and its rows");
  eq((await db.linkEntity.where("projectId").equals("p1").toArray()).map((l) => l.sourceUrlKey), ["e.com/1"], "…and the derived layer falls back to the remaining import");

  // I2 — big files hash in chunks; small files hash exactly as before.
  console.log("I2 — content hash");
  await project("p3");
  const row = (i: number) => ({ granularity: "sourcePage" as const, sourceUrlRaw: "https://big.example/x", sourceUrlKey: "big.example/x", sourceUrlLenient: "big.example/x", sourceDomainKey: "big.example", sourceRegDomain: "big.example", anchor: "a" + i });
  const bigFile = (name: string) => ({
    fileName: name, tool: "gsc" as const, reportType: "gsc_sample_links" as const, granularity: "sourcePage" as const, asOf: "2026-09-01",
    rowCount: 10_050, truncated: false, columnsDetected: [], unmappedHeaders: [], formatConfidence: "exact" as const,
    duplicatesMerged: 0, skippedRows: 0, encoding: "utf-8", rows: Array.from({ length: 10_050 }, (_, i) => row(i)),
  });
  const firstBig = await commitParsedBacklinks("p3", { files: [bigFile("sample-links-a.csv")] });
  const secondBig = await commitParsedBacklinks("p3", { files: [bigFile("sample-links-b.csv")] });
  assert(!firstBig.files[0].duplicate && secondBig.files[0].duplicate, "a >10k-row file hashes deterministically (re-import caught as duplicate)");
  const smallRows = [row(1), row(2)];
  await commitParsedBacklinks("p3", { files: [{ ...bigFile("small.csv"), asOf: "2026-09-02", rowCount: 2, rows: smallRows }] });
  const small = (await db.backlinkImport.where("projectId").equals("p3").toArray()).find((i) => i.fileName === "small.csv")!;
  eq(small.contentHash, createHash("sha256").update(JSON.stringify(smallRows)).digest("hex"), "a small file's hash is unchanged from the old formula");

  // W4 — racing manual adds converge on one import.
  console.log("W4 — manual links");
  await project("p2");
  await Promise.all([addManualLinks("p2", "https://x.com/one"), addManualLinks("p2", "https://y.com/two")]);
  eq((await db.backlinkImport.where("projectId").equals("p2").toArray()).filter((i) => i.tool === "manual").length, 1, "one manual import");
  await addManualLinks("p2", "https://z.com/three");
  eq((await db.linkEntity.where("projectId").equals("p2").toArray()).map((l) => l.sourceUrlKey).sort(), ["x.com/one", "y.com/two", "z.com/three"], "every hand-added link is visible");
  // A second, legacy manual import (random id — a restore, or pre-fix data) stays current too.
  await db.backlinkImport.add({ id: "legacy-manual", projectId: "p2", tool: "manual", reportType: "manual_links", asOf: "2020-01-01", importedAt: 1, label: "Added by hand", rowCount: 1, contentHash: "manual:legacy", targetScope: "manual" });
  const w = keysForUrl("https://w.com/old")!;
  await db.backlinkRow.add({ id: "legacy-row", importId: "legacy-manual", projectId: "p2", granularity: "sourcePage", sourceUrlRaw: "https://w.com/old", sourceUrlKey: w.urlKey, sourceUrlLenient: w.lenient, sourceDomainKey: w.domainKey, sourceRegDomain: w.regDomain });
  await addManualLinks("p2", "");
  assert((await db.linkEntity.where("projectId").equals("p2").toArray()).some((l) => l.sourceUrlKey === "w.com/old"), "a second manual import no longer hides the first's links");

  // W2 — an entry edited by hand survives "Load starter library".
  console.log("W2 — starter library refresh");
  await loadStarterLibrary();
  const yelp = (await db.sourceLibrary.toArray()).find((e) => e.domainKey === "yelp.com")!;
  // What SourceLibraryDialog.saveForm now writes for an edit of a seed entry.
  await updateSource(yelp.id, { priority: "must-have", notes: "Login is in 1Password", origin: "manual" });
  await loadStarterLibrary();
  const after = (await db.sourceLibrary.get(yelp.id))!;
  eq([after.priority, after.notes], ["must-have", "Login is in 1Password"], "the operator's edit is not reverted");

  // P1 — portfolio suggestions still see spam flags via the indexed read.
  console.log("P1 — portfolio suggestions");
  const mkEnt = (projectId: string, dk: string, isSpam: boolean) => ({
    id: `le_${projectId}_${dk}`, projectId, linkIdentity: dk, sourceUrlKey: dk + "/", sourceDomainKey: dk, displayUrl: `https://${dk}/`,
    nofollow: false, ugc: false, sponsored: false, gsc: "none", inAhrefs: true, inSemrush: false, inMangools: false,
    linkLive: "unknown", bucket: "crawler-unverified", confidence: "low", reasons: [], computedAt: 1, isSpam,
  });
  const mkDom = (projectId: string, dk: string) => ({
    id: `de_${projectId}_${dk}`, projectId, domainKey: dk, regDomain: dk, displayHost: dk, inGsc: false, inAhrefs: true, inSemrush: false,
    inMangools: false, followedLinkCount: 1, nofollowLinkCount: 0, linkCount: 1, bucket: "crawler-unverified", confidence: "low", computedAt: 1,
  });
  await db.linkEntity.bulkPut([mkEnt("q1", "shared-spam.net", true), mkEnt("q2", "shared-spam.net", false), mkEnt("q1", "shared-ok.net", false), mkEnt("q2", "shared-ok.net", false)] as never[]);
  await db.domainEntity.bulkPut([mkDom("q1", "shared-spam.net"), mkDom("q2", "shared-spam.net"), mkDom("q1", "shared-ok.net"), mkDom("q2", "shared-ok.net")] as never[]);
  const sugg = await portfolioSuggestions(2);
  eq(sugg.filter((s) => s.domainKey.startsWith("shared-")).map((s) => [s.domainKey, s.anySpam]).sort(), [["shared-ok.net", false], ["shared-spam.net", true]], "anySpam is still right");

  if (failures > 0) {
    console.error(`\n${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\nOK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
