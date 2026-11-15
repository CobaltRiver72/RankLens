// FIX 17 stage 1: scripts/export-month-drafts.mjs. Read-only (GETs only); writes <client>-<month>-draft.html, .txt and consistency.json into the folder it is given.
// Run: node test/export_month_drafts_check.mjs        (a throwaway server; python3 and the reference checkers are used when they are on this machine)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { project, seedStores, vault } from "./lib/baselineSeed.mjs";
import { draftText, exportMonth, slug } from "../scripts/export-month-drafts.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);

// --- names ---
assert.equal(slug("Fick's Auto Detailing"), "fick-s-auto-detailing");
assert.equal(slug("808 Shine Auto Detail"), "808-shine-auto-detail");
assert.equal(slug("  "), "client");

// --- with the reads stubbed: which clients are written, the file names, the shapes, nothing but GETs ---
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "export-stub-"));
  const asked = [];
  const page = (t) => `<html><head><title>${t} · October 2026 SEO report</title></head><body><section><div class="ey">1 · At a glance</div><div class="tile"><div class="lab">Clicks</div><div class="num">412</div></div></section><p>The link went live on October 5, 2026.</p></body></html>`;
  const read = async (url) => {
    asked.push(url);
    if (url.startsWith("/api/reports?")) return { reports: [{ client: "b", name: "Beta Shop", status: "draft" }, { client: "a", name: "Alpha Shop", status: "draft" }, { client: "c", name: "Done Shop", status: "approved" }, { client: "d", name: "New Shop", status: "none" }, { client: "e", name: "Alpha Shop", status: "draft" }] };
    const client = /client=(\w)/.exec(url)[1];
    return { report: { builtAt: 5, html: page(client), report: { headline: [`Headline for ${client}.`], client: { name: client }, month: "2026-10" } } };
  };
  const out = await exportMonth({ read, month: "2026-10", outDir: dir });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["alpha-shop-a-2026-10-draft.html", "alpha-shop-a-2026-10-draft.report.json", "alpha-shop-a-2026-10-draft.txt", "alpha-shop-e-2026-10-draft.html", "alpha-shop-e-2026-10-draft.report.json", "alpha-shop-e-2026-10-draft.txt", "beta-shop-2026-10-draft.html", "beta-shop-2026-10-draft.report.json", "beta-shop-2026-10-draft.txt", "consistency.json"], "two clients of one name get their id; approved and not built are not written");
  assert.ok(asked.every((u) => u.startsWith("/api/reports")), "only reads: " + asked.join(" "));
  const txt = fs.readFileSync(path.join(dir, "beta-shop-2026-10-draft.txt"), "utf8");
  assert.equal(txt, draftText({ headline: ["Headline for b."] }, page("b")));
  assert.match(txt, /^Headline \(the owner's lines; the page prints them only when edited\)\nHeadline for b\.\n\nb · October 2026 SEO report\n1 · At a glance\nClicks\n412\nThe link went live on October 5, 2026\.\n$/);
  assert.equal(fs.readFileSync(path.join(dir, "beta-shop-2026-10-draft.html"), "utf8"), page("b"));
  const json = JSON.parse(fs.readFileSync(path.join(dir, "consistency.json"), "utf8"));
  assert.deepEqual(json, JSON.parse(JSON.stringify(out)));
  assert.equal(json.month, "2026-10");
  assert.equal(json.drafts, 3);
  assert.equal(json.withFindings, 3, "each page has an exact day");
  assert.equal(json.findings, 3);
  assert.deepEqual(json.clients.map((c) => [c.name, c.status, c.file]), [["Alpha Shop", "draft", "alpha-shop-a-2026-10-draft"], ["Alpha Shop", "draft", "alpha-shop-e-2026-10-draft"], ["Beta Shop", "draft", "beta-shop-2026-10-draft"], ["Done Shop", "approved", null], ["New Shop", "none", null]]);
  assert.deepEqual(json.clients[2].findings, [{ where: "The top of the report", what: 'An exact day: "The link went live on October 5, 2026."' }].map((f) => ({ ...f, where: "At a glance" })));
  assert.equal(draftText({ headline: [] }, page("x")).startsWith("x · October"), true, "no headline block when there is no headline");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("which clients are written, the file names, the .txt and .html shapes and consistency.json, with GETs only");
}

// --- against a real server: a built draft, a seeded contradiction, the files, and the reference checkers when they are here ---
const srv = await startThrowawayServer({ beforeStart: seedStores });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "export-real-"));
try {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  assert.equal((await srv.putVault(vault(project()))).status, 200);
  assert.equal((await srv.app("POST", `/api/reports/build?client=c1&month=${month}`, {})).status, 200);
  assert.equal((await srv.app("POST", `/api/reports/headline?client=c1&month=${month}`, { lines: ["The link went live on October 5, 2026."] })).status, 200);
  const read = async (url) => { const r = await srv.app("GET", url); assert.equal(r.status, 200, url); return r.body; };
  const out = await exportMonth({ read, month, outDir: dir });
  assert.equal(out.drafts, 1);
  assert.equal(out.withFindings, 1);
  const name = fs.readdirSync(dir).find((f) => f.endsWith("-draft.txt"));
  assert.ok(name.endsWith(`-${month}-draft.txt`), name);
  const txt = fs.readFileSync(path.join(dir, name), "utf8");
  assert.match(txt, /^Headline \(the owner's lines/);
  assert.match(txt, /\n\d+ · At a glance\n/, "the numbered section lines the checker looks for");
  assert.match(txt, /October 5, 2026/);
  assert.ok(out.clients[0].findings.some((f) => f.what.startsWith("An exact day")));
  const html = fs.readFileSync(path.join(dir, name.replace(/\.txt$/, ".html")), "utf8");
  assert.match(html, /<!doctype html>/i);
  ok("a real draft is exported with its finding");

  // the reference checkers, when they are on this machine (the PM's folder): both must at least run on the files
  const ref = "/Users/kalrajvirk/Claude/Projects/SEO-Main/_Review/2026-11-11-Report-Fixes-and-Packages";
  const py = spawnSync("python3", ["--version"]);
  if (py.status === 0 && fs.existsSync(`${ref}/report_check.py`) && fs.existsSync(`${ref}/consistency_check.py`)) {
    const rc = spawnSync("python3", ["-I", `${ref}/report_check.py`, dir], { encoding: "utf8" });
    assert.equal(rc.status, 0, rc.stderr);
    assert.match(rc.stdout, /\| exact day|FIX/, "report_check.py reads the exported .html and flags the exact day");
    assert.match(rc.stdout.split("\n").find((l) => !l.startsWith("client |")) ?? "", /\| FIX$/);
    const cc = spawnSync("python3", ["-I", `${ref}/consistency_check.py`, dir], { encoding: "utf8" });
    assert.equal(cc.status, 0, cc.stderr);
    assert.match(cc.stdout, new RegExp(`^${name.split("-20")[0]}: \\d+`, "m"), "consistency_check.py reads the exported .txt");
    ok("report_check.py and consistency_check.py both read the exported files");
  } else console.log("  - the reference checkers are not on this machine: skipped");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
  await srv.stop();
}
console.log("export month drafts: names, shapes, consistency.json, read-only");
