// ---------------------------------------------------------------------------
// Starts, watches and stops the GSC store's load-and-crash test
// (gscSelfTest.mjs) on the host, as a child process: whatever it does —
// runs out of memory, crashes on purpose — the site keeps running.
//
//   GET  /api/gsc/selftest                    running?, the last progress line, the last report
//   POST /api/gsc/selftest?confirm=run[&sites=60&big=2&days=486&writeMBps=8]
//   POST /api/gsc/selftest/stop
//
// It works in its own folder beside the store, never on the store itself, and
// removes everything but report.json when it finishes.
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./gscSelfTest.mjs", import.meta.url));

/** Rough bytes the test writes: SFSC is ~9 MB for 486 days, the large shape ~220 MB. */
export function estimateBytes({ sites, big, days }) {
  return ((sites * 9 + big * 220) * 1e6 * days) / 486;
}

export function createSelfTestRunner({ dir }) {
  let child = null;
  let last = null;
  let lines = 0;

  function report() {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
    } catch {
      return null;
    }
  }

  function status() {
    return { running: !!child, lines, last, report: child ? null : report() };
  }

  function start(params) {
    if (child) return { ok: false, code: "already-running", status: status() };
    const p = {
      sites: clamp(params.sites, 1, 200, 60),
      big: clamp(params.big, 0, 5, 2),
      days: clamp(params.days, 30, 600, 486),
      writeMBps: clamp(params.writeMBps, 1, 20, 8),
    };
    const need = estimateBytes(p) * 3; // the store, a backup and a restored copy at once
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    try {
      const st = fs.statfsSync(path.dirname(dir));
      const free = st.bavail * st.bsize;
      if (free < need) return { ok: false, code: "not-enough-disk", freeMB: Math.round(free / 1e6), needMB: Math.round(need / 1e6) };
    } catch {
      /* no statfs here: go on, the test reports a full disk itself */
    }
    lines = 0;
    last = null;
    child = spawn(
      process.execPath,
      [SCRIPT, "--dir", dir, "--sites", String(p.sites), "--big", String(p.big), "--days", String(p.days), "--writeMBps", String(p.writeMBps)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        lines++;
        try {
          const o = JSON.parse(line);
          // The final line carries the whole report; keep only its verdict here (the report is on disk).
          last = o.step === "done" ? { step: "done", ok: o.ok, at: o.at } : o;
        } catch {
          /* not JSON */
        }
      }
    });
    child.stderr.on("data", () => {}); // node:sqlite's experimental warning; errors come on stdout
    child.on("exit", (code, signal) => {
      if (last?.step !== "done") last = { step: "exited", code, signal, at: new Date().toISOString() };
      child = null;
      console.log(`[gsc] self-test finished (${code === 0 ? "passed" : `code ${code}${signal ? `, ${signal}` : ""}`})`);
    });
    console.log(`[gsc] self-test started: ${JSON.stringify(p)}`);
    return { ok: true, started: p, estimatedMB: Math.round(estimateBytes(p) / 1e6) };
  }

  function stop() {
    if (!child) return { ok: false, code: "not-running" };
    child.kill("SIGTERM");
    return { ok: true };
  }

  return { status, start, stop };
}

function clamp(v, lo, hi, dflt) {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? dflt : Math.min(hi, Math.max(lo, Math.floor(n)));
}
