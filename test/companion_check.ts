// The companion's hostile-input boundary: what it fetches, how much it reads,
// how long it waits, which key goes where, and what it spends.
//
// SAFETY: no real network. Every HTTP server here is a local fixture on
// 127.0.0.1; global fetch is stubbed wherever a provider would be called; all
// state goes to a fresh temp directory.
//
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/companion_check.ts
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { PassThrough } from "node:stream";
import type { AddressInfo } from "node:net";
import { spendDay } from "../server/spendDay.mjs"; // the spend day is a Pacific day: after 5 PM it is not the UTC date

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else console.log("  ok:", msg);
}
const timed = <T>(fn: () => T): [T, number] => {
  const t = performance.now();
  const v = fn();
  return [v, performance.now() - t];
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-companion-check-"));
process.env.RANKLENS_DATA_DIR = dataDir;
process.env.RANKLENS_COMPANION_TOKEN = "test-token-0123456789";
delete process.env.PUBLIC_BASE_URL;
delete process.env.SERPER_API_KEY;
delete process.env.DATAFORSEO_LOGIN;
delete process.env.DATAFORSEO_PASSWORD;

/** Call the companion's request handler in-process with a fake req/res. */
async function callCompanion(method: string, url: string, body?: unknown): Promise<{ status: number; body: any }> {
  const { handle } = await import("../companion/server.mjs");
  return new Promise((resolve) => {
    const req = Object.assign(new PassThrough(), {
      method,
      url,
      headers: { host: "127.0.0.1", authorization: "Bearer test-token-0123456789", "content-type": "application/json" },
    });
    const res = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k] = v;
      },
      end(s: string) {
        let parsed: unknown = s;
        try {
          parsed = JSON.parse(s);
        } catch {
          /* html */
        }
        resolve({ status: this.statusCode, body: parsed });
      },
      on() {},
      off() {},
    };
    void handle(req, res);
    req.end(body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  });
}

async function main() {
  const checks = (await import("../companion/checks.mjs")).__test;
  const net = await import("../companion/net.mjs");

  console.log("scanners: hostile markup finishes in linear time");
  {
    const base = "https://page.example/";
    const [, ms1] = timed(() => checks.scanLinks("<a".repeat(300_000), base, ["https://client.example/"]));
    assert(ms1 < 1500, `300k unclosed <a: ${ms1.toFixed(0)} ms`);
    const [, ms2] = timed(() => checks.extractMetaRobots("<meta ".repeat(300_000)));
    assert(ms2 < 1500, `300k unterminated <meta: ${ms2.toFixed(0)} ms`);
    const [, ms3] = timed(() => checks.extractCanonical("<link ".repeat(300_000), base));
    assert(ms3 < 1500, `300k unterminated <link: ${ms3.toFixed(0)} ms`);
    const [, ms4] = timed(() => checks.parseSitemap("<url ".repeat(300_000)));
    assert(ms4 < 1500, `300k unclosed <url: ${ms4.toFixed(0)} ms`);
    const many = ('<a href="https://client.example/">x' + "<b".repeat(50)).repeat(20_000);
    const [, ms5] = timed(() => checks.scanLinks(many, base, ["https://client.example/"]));
    assert(ms5 < 1500, `20k anchors sharing no </a>, tag soup inside: ${ms5.toFixed(0)} ms`);
    const rule = "/" + "*a".repeat(25) + "b";
    const groups = checks.parseRobots(`User-agent: *\nDisallow: ${rule}\n`);
    const [blocked, ms6] = timed(() => checks.isDisallowed("/" + "a".repeat(5000), groups));
    assert(ms6 < 200 && blocked === false, `a 25-wildcard robots rule on a 5000-char path: ${ms6.toFixed(1)} ms`);
  }

  console.log("scanners: still read ordinary pages correctly");
  {
    const html = `<html><head>
      <meta name="robots" content="noindex, follow">
      <link rel="alternate" href="/x"><link rel="canonical" href="/canon">
      </head><body>
      <abbr href="https://client.example/">not a link</abbr>
      <a href="https://www.client.example/?utm_source=x" rel="nofollow ugc">Great <b>shop</b></a>
      <a href="https://client.example/other">second</a>
      <a href="https://unclosed.example/">never closed
      </body></html>`;
    const out = checks.scanLinks(html, "https://page.example/post", [
      "https://client.example/",
      "https://client.example/other",
      "https://unclosed.example/",
      "https://absent.example/",
    ]);
    assert(out[0].found && out[0].rel.join(" ") === "nofollow ugc", `found with rel (${JSON.stringify(out[0])})`);
    assert(out[0].anchorText === "Great shop", `anchor text with tags stripped (${out[0].anchorText})`);
    assert(out[1].found && out[1].anchorText === "second", "a second target");
    assert(out[2].found, "an anchor with no </a> still counts as a link, as it does in a browser");
    assert(!out[3].found, "an absent target is not found");
    assert(checks.extractMetaRobots(html) === "noindex, follow", "meta robots");
    assert(checks.extractCanonical(html, "https://page.example/post") === "https://page.example/canon", "canonical resolved");
    const sm = checks.parseSitemap(
      `<?xml version="1.0"?><urlset><url><loc> https://a.example/1 </loc><lastmod>2026-01-01</lastmod></url>` +
        `<url><loc>https://a.example/2?a=1&amp;b=2</loc></url></urlset>`,
    );
    assert(sm.entries.length === 2 && sm.entries[0].lastmod === "2026-01-01", "urlset: two entries, lastmod paired");
    assert(sm.entries[1].loc === "https://a.example/2?a=1&b=2", "entities decoded");
    const idx = checks.parseSitemap(`<sitemapindex><sitemap><loc>https://a.example/s1.xml</loc></sitemap></sitemapindex>`);
    assert(idx.isIndex && idx.entries[0].loc === "https://a.example/s1.xml", "sitemap index");
    assert(checks.parseSitemap("<x:urlset><x:url><loc>https://a.example/z</loc></x:url></x:urlset>").entries.length === 1, "bare-loc fallback");
    assert(checks.decodeXmlEntities("&#x110000;&#65;") === "�A", "an out-of-range escape does not throw");
    const g = checks.parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/ok$\nDisallow: /*.pdf$\n");
    assert(checks.isDisallowed("/private/x", g), "prefix disallow");
    assert(!checks.isDisallowed("/private/ok", g), "longer allow wins");
    assert(checks.isDisallowed("/private/ok/more", g), "$ anchors the allow to the end");
    assert(checks.isDisallowed("/files/a.pdf", g) && !checks.isDisallowed("/files/a.pdf.html", g), "*.pdf$");
  }

  console.log("safeFetch: never connects to a private address");
  {
    for (const u of ["http://127.0.0.1:9/", "http://[::1]:9/", "http://169.254.169.254/latest/meta-data/", "http://10.1.2.3/", "http://[::ffff:127.0.0.1]:9/"]) {
      let err: Error | null = null;
      try {
        await net.safeFetch(u, { timeoutMs: 2000 });
      } catch (e) {
        err = e as Error;
      }
      assert(err?.name === "BlockedAddressError", `${u} → ${err?.name}: ${err?.message}`);
    }
    let err: Error | null = null;
    try {
      await net.safeFetch("http://localhost:9/", { timeoutMs: 2000 });
    } catch (e) {
      err = e as Error;
    }
    assert(err?.name === "BlockedAddressError", `a hostname resolving to loopback is refused (${err?.message})`);
    for (const [a, want] of [["8.8.8.8", false], ["172.20.1.1", true], ["100.64.0.1", true], ["fd00::1", true], ["2606:4700::1111", false], ["fe80::1%en0", true], ["not-an-ip", true]] as const) {
      assert(net.isBlockedAddress(a) === want, `isBlockedAddress(${a}) === ${want}`);
    }
  }

  console.log("safeFetch: bodies are capped, bombs defused, and slow bodies time out");
  process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1"; // the fixtures below live on 127.0.0.1
  const server = http.createServer((req, res) => {
    if (req.url === "/big") {
      res.writeHead(200, { "content-type": "text/html" });
      const chunk = Buffer.alloc(1024 * 1024, 0x61);
      let n = 0;
      const pump = () => {
        while (n < 40) {
          n++;
          if (!res.write(chunk)) return void res.once("drain", pump);
        }
        res.end();
      };
      return pump();
    }
    if (req.url === "/bomb") {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      return void res.end(zlib.gzipSync(Buffer.alloc(200 * 1024 * 1024)));
    }
    if (req.url === "/drip") {
      res.writeHead(200, { "content-type": "text/html" });
      const t = setInterval(() => res.write("x"), 200);
      res.on("close", () => clearInterval(t));
      return;
    }
    if (req.url === "/hop") {
      res.writeHead(302, { location: "/final" });
      return void res.end();
    }
    if (req.url === "/final") {
      res.writeHead(200, { "content-type": "text/plain" });
      return void res.end("landed");
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const big = await net.safeFetch(`${origin}/big`, { timeoutMs: 10000 });
    let e1: Error | null = null;
    try {
      await big.text({ maxBytes: 2 * 1024 * 1024 });
    } catch (e) {
      e1 = e as Error;
    }
    assert(!!e1 && /cap/.test(e1.message), `a 40 MB body stops at a 2 MB cap (${e1?.message})`);

    const t0 = Date.now();
    const bomb = await net.safeFetch(`${origin}/bomb`, { timeoutMs: 10000 });
    let e2: Error | null = null;
    try {
      await bomb.text({ maxBytes: 1024 * 1024 });
    } catch (e) {
      e2 = e as Error;
    }
    assert(!!e2 && /cap/.test(e2.message) && Date.now() - t0 < 3000, `a 200 MB gzip bomb stops at 1 MB decoded (${e2?.message})`);

    const trunc = await net.safeFetch(`${origin}/big`, { timeoutMs: 10000 });
    const head = await trunc.text({ maxBytes: 1000, truncate: true });
    assert(head.length === 1000, `truncate mode returns exactly the first 1000 bytes (${head.length})`);

    const t1 = Date.now();
    const drip = await net.safeFetch(`${origin}/drip`, { timeoutMs: 800 });
    let e3: Error | null = null;
    try {
      await drip.text();
    } catch (e) {
      e3 = e as Error;
    }
    const took = Date.now() - t1;
    assert(e3?.name === "AbortError" && took < 2500, `a body trickling forever times out with the request (${took} ms, ${e3?.name})`);

    const hop = await net.safeFetch(`${origin}/hop`, { timeoutMs: 5000 });
    assert(hop.redirected && hop.url === `${origin}/final` && (await hop.text()) === "landed", "redirects are followed");
    const manual = await net.safeFetch(`${origin}/hop`, { redirect: "manual", timeoutMs: 5000 });
    assert(manual.status === 302 && manual.headers.get("location") === "/final", "manual mode returns the 3xx");
    manual.cancel();

    // live-check end to end: a page that times out mid-body is an ERROR, not
    // a page where the link is gone.
    const { runLiveCheck } = await import("../companion/checks.mjs");
    const results: { links: unknown[]; error?: string }[] = [];
    await runLiveCheck(
      [{ id: "1", pageUrl: `${origin}/drip`, targetUrls: ["https://client.example/"] }],
      { timeoutMs: 1000, respectRobots: false, perHostDelayMs: 0 },
      (r: { links: unknown[]; error?: string }) => results.push(r),
    );
    assert(results[0]?.links.length === 0 && /timed out/i.test(results[0]?.error ?? ""), `mid-body timeout → error, no false "link gone" (${results[0]?.error})`);
  } finally {
    server.close();
    delete process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
  }

  console.log("credentials: each server key goes only to its own provider");
  {
    process.env.AHREFS_API_KEY = "AHREFS-SECRET";
    const sent: { url: string; headers: Record<string, string> }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { headers?: Record<string, string> } = {}) => {
      sent.push({ url: String(url), headers: { ...(init.headers || {}) } });
      return new Response(JSON.stringify({ organic: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      const { handle } = await import("../companion/server.mjs");
      const call = (body: unknown) =>
        new Promise<{ status: number; body: { jobId?: string } }>((resolve) => {
          const payload = Buffer.from(JSON.stringify(body));
          const req = Object.assign(new PassThrough(), {
            method: "POST",
            url: "/v1/jobs",
            headers: { host: "127.0.0.1", authorization: "Bearer test-token-0123456789", "content-type": "application/json" },
          });
          const res = {
            statusCode: 200,
            headers: {} as Record<string, string>,
            setHeader(k: string, v: string) {
              this.headers[k] = v;
            },
            end(s: string) {
              resolve({ status: this.statusCode, body: JSON.parse(s) });
            },
            on() {},
            off() {},
          };
          void handle(req, res);
          req.end(payload);
        });
      const r = await call({ kind: "index-check", provider: { name: "serper", apiKey: "SERPER-USER-KEY" }, items: [{ id: "a", pageUrl: "https://x.example/" }] });
      assert(r.status === 200, `serper index-check accepted (${r.status})`);
      await new Promise((res) => setTimeout(res, 100));
      const serperCalls = sent.filter((s) => s.url.includes("serper.dev"));
      assert(serperCalls.length === 1, `one call to Serper (${serperCalls.length})`);
      assert(serperCalls[0]?.headers["X-API-KEY"] === "SERPER-USER-KEY", `Serper got the Serper key, not the Ahrefs one (${serperCalls[0]?.headers["X-API-KEY"]})`);
      assert(!JSON.stringify(sent).includes("AHREFS-SECRET"), "the Ahrefs key went nowhere near Serper");
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.AHREFS_API_KEY;
    }
  }

  console.log("spend: ten simultaneous reservations cannot overrun the ceiling");
  {
    process.env.MAX_AHREFS_UNITS_PER_DAY = "100";
    const { createSpendGuard } = await import("../server/companionMount.mjs");
    const guard = createSpendGuard(path.join(dataDir, "state"));
    const verdicts = await Promise.all(Array.from({ length: 10 }, () => guard.reserve({ ahrefsUnits: 50 })));
    assert(verdicts.filter((v: { ok: boolean }) => v.ok).length === 2, `exactly 2 of 10 × 50 units fit under 100 (${verdicts.filter((v: { ok: boolean }) => v.ok).length})`);
    process.env.MAX_AHREFS_UNITS_PER_DAY = "fifty thousand";
    const lax = createSpendGuard(path.join(dataDir, "state2"));
    const st = await lax.status();
    assert(st.maxUnits === 50000, `a non-numeric ceiling falls back to the default, not to "no ceiling" (${st.maxUnits})`);
    delete process.env.MAX_AHREFS_UNITS_PER_DAY;
  }

  console.log("spend: Mangools backlink rows have their own daily ceiling (MAX_MANGOOLS_ROWS_PER_DAY, default 50,000)");
  {
    const { createSpendGuard } = await import("../server/companionMount.mjs");
    const dflt = await createSpendGuard(path.join(dataDir, "state-mg0")).status();
    assert(dflt.maxMangools === 50000 && dflt.mangoolsRows === 0, `default 50,000 rows a day, none used (${dflt.maxMangools}/${dflt.mangoolsRows})`);
    process.env.MAX_MANGOOLS_ROWS_PER_DAY = "1000";
    const guard = createSpendGuard(path.join(dataDir, "state-mg"));
    assert((await guard.reserve({ mangoolsRows: 500 })).ok && (await guard.reserve({ mangoolsRows: 500 })).ok, "two pages of 500 fit under 1,000");
    const third = await guard.reserve({ mangoolsRows: 500 });
    assert(!third.ok && /daily Mangools ceiling reached \(1000\/1000 backlink rows used; this request needs 500\)/.test(String((third as { reason?: string }).reason)), `a third page is refused, with the rows said (${(third as { reason?: string }).reason})`);
    assert((await guard.reserve({ dataforseoUsd: 1 })).ok, "Mangools rows don't use up the dollar ceiling");
    const st = await guard.status();
    assert(st.mangoolsRows === 1000 && st.maxMangools === 1000, `status reports rows used and the ceiling (${st.mangoolsRows}/${st.maxMangools})`);
    const dir2 = path.join(dataDir, "state-mg", "spend");
    const rec = JSON.parse(fs.readFileSync(path.join(dir2, `${spendDay(Date.now())}.json`), "utf8"));
    assert(rec.mangoolsRows === 1000, "kept in the day's spend file");
    delete process.env.MAX_MANGOOLS_ROWS_PER_DAY;
  }

  console.log("spend: a count that cannot be read or saved refuses the call instead of resetting the ceiling");
  {
    const { createSpendGuard } = await import("../server/companionMount.mjs");
    const stateDir = path.join(dataDir, "state-broken");
    const guard = createSpendGuard(stateDir);
    const first = await guard.reserve({ dataforseoUsd: 1 });
    assert(first.ok, "a fresh day (no file yet) starts at zero and allows the call");
    const day = spendDay(Date.now());
    const file = path.join(stateDir, "spend", `${day}.json`);
    fs.writeFileSync(file, "{ not json");
    const damaged = await guard.reserve({ dataforseoUsd: 1 });
    assert(!damaged.ok, "a damaged spend file refuses the call (it used to read as $0 and approve it)");
    assert((await guard.check({ dataforseoUsd: 1 })).ok === false, "check refuses too");
    const st = await guard.status();
    assert(typeof st.error === "string", "status still answers, and says what is wrong");
    fs.rmSync(file);
    fs.mkdirSync(file); // a directory where the file belongs: reading and writing both fail
    const unwritable = await guard.reserve({ dataforseoUsd: 1 });
    assert(!unwritable.ok, "a spend that cannot be saved is not approved");
    fs.rmdirSync(file);
  }

  console.log("gsc: the OAuth state is single-use, expiring, and not burned by a wrong guess");
  {
    process.env.GOOGLE_OAUTH_CLIENT_ID = "cid";
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = "csecret";
    const gsc = await import("../companion/gsc.mjs");
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ refresh_token: "rt", access_token: "at", expires_in: 3600 }), { status: 200 })) as typeof fetch;
    try {
      const state = new URL(gsc.buildAuthUrl("https://h/cb")).searchParams.get("state")!;
      let wrong: Error | null = null;
      try {
        await gsc.handleCallback("code", "f".repeat(32), "https://h/cb");
      } catch (e) {
        wrong = e as Error;
      }
      assert(!!wrong, "a wrong state is refused");
      await gsc.handleCallback("code", state, "https://h/cb");
      assert(gsc.status().connected, "the right state connects, even after a wrong guess");
      let again: Error | null = null;
      try {
        await gsc.handleCallback("code", state, "https://h/cb");
      } catch (e) {
        again = e as Error;
      }
      assert(!!again, "the same state cannot be used twice");
      const mode = fs.statSync(path.join(dataDir, "gsc-token.json")).mode & 0o777;
      assert(mode === 0o600, `the refresh token file is owner-only (${mode.toString(8)})`);
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  console.log("gsc: a token Google rejects is reported as needing a reconnect");
  {
    const gsc = await import("../companion/gsc.mjs");
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), {
        status: 400,
      })) as typeof fetch;
    try {
      // The access token cached by the previous section must not mask this.
      const state = new URL(gsc.buildAuthUrl("https://h/cb")).searchParams.get("state")!;
      globalThis.fetch = (async () => new Response(JSON.stringify({ refresh_token: "rt2" }), { status: 200 })) as typeof fetch;
      await gsc.handleCallback("code", state, "https://h/cb");
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), {
          status: 400,
        })) as typeof fetch;
      let threw = false;
      try {
        await gsc.getAccessToken();
      } catch {
        threw = true;
      }
      const st = gsc.status();
      assert(threw && st.connected === false && st.needsReconnect === true, `after invalid_grant: ${JSON.stringify(st)}`);
      const state2 = new URL(gsc.buildAuthUrl("https://h/cb")).searchParams.get("state")!;
      globalThis.fetch = (async () => new Response(JSON.stringify({ refresh_token: "rt3" }), { status: 200 })) as typeof fetch;
      await gsc.handleCallback("code", state2, "https://h/cb");
      assert(gsc.status().connected === true && !gsc.status().needsReconnect, "a fresh consent clears it");
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  console.log("gsc routes: only query fields reach Google, errors keep their status, windows are equal");
  {
    const realFetch = globalThis.fetch;
    const googleBodies: any[] = [];
    let failQuery = false;
    globalThis.fetch = (async (url: string, init: { body?: string } = {}) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "at", expires_in: 3600 }), { status: 200 });
      }
      if (String(url).includes("searchAnalytics/query")) {
        googleBodies.push(JSON.parse(init.body || "{}"));
        if (failQuery) return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 });
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    try {
      const r = await callCompanion("POST", "/v1/gsc/query", {
        siteUrl: "sc-domain:x.example",
        startDate: "2026-09-01",
        endDate: "2026-09-02",
        dimensions: ["query"],
        rowLimit: 10,
        junk: "should not travel",
      });
      assert(r.status === 200, `query accepted (${r.status})`);
      const sent = googleBodies.pop();
      assert(sent && !("siteUrl" in sent) && !("junk" in sent) && sent.rowLimit === 10, `Google got only query fields (${JSON.stringify(sent)})`);
      failQuery = true;
      const q = await callCompanion("POST", "/v1/gsc/query", { siteUrl: "sc-domain:x.example", startDate: "a", endDate: "b" });
      assert(q.status === 429 && q.body.code === "RATE_LIMITED", `a quota error is a 429 RATE_LIMITED, not a 502 (${q.status} ${q.body.code})`);
      failQuery = false;

      await callCompanion("POST", "/v1/clients/sync", {
        clients: [{ clientId: "acme", projectId: "p1", name: "Acme", gscProperty: "sc-domain:acme.example" }],
      });
      const { gscPropertyLocks } = await import("../server/gscPropertyLocks.mjs");
      const orphan = "sc-domain:reserved-during-delete.example";
      gscPropertyLocks.add(orphan);
      try {
        const blockedSync = await callCompanion("POST", "/v1/clients/sync", {
          clients: [{ clientId: "late-client", projectId: "late", name: "Late Client", gscProperty: orphan }],
        });
        assert(blockedSync.status === 409, `client registry cannot connect a property while its orphan delete holds the lock (${blockedSync.status})`);
        const persisted = await callCompanion("GET", "/v1/clients");
        assert(persisted.status === 200 && persisted.body.clients.some((c: any) => c.client_id === "acme"), "a blocked registry sync leaves the previous registry intact");
      } finally {
        gscPropertyLocks.delete(orphan);
      }
      googleBodies.length = 0;
      const since = "2026-09-10";
      const ch = await callCompanion("GET", `/v1/changes?client=acme&since=${since}`);
      assert(ch.status === 200, `changes answered (${ch.status})`);
      const len = (b: any) => Math.round((Date.parse(b.endDate) - Date.parse(b.startDate)) / 86_400_000) + 1;
      const windows = googleBodies.map(len);
      assert(windows.length === 4 && new Set(windows).size === 1, `before and after windows are the same length (${windows.join(",")} days)`);
      const bad = await callCompanion("GET", "/v1/changes?client=acme&since=2026-13-45");
      assert(bad.status === 400, `an impossible since date is a 400 (${bad.status})`);
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  console.log("clients: a deleted project's backlink cache is removed, and only that one");
  {
    await callCompanion("POST", "/v1/clients/sync", {
      clients: [
        { clientId: "gone-co", projectId: "pg", name: "Gone Co" },
        { clientId: "kept-co", projectId: "pk", name: "Kept Co" },
      ],
    });
    for (const clientId of ["gone-co", "kept-co"]) {
      const r = await callCompanion("POST", "/v1/backlinks/sync", { clientId, rows: [{ sourceUrl: "https://a.example/x", targetUrl: "https://t.example/" }] });
      assert(r.status === 200, `${clientId}: cache written (${r.status})`);
    }
    const del = await callCompanion("DELETE", "/v1/clients/gone-co/data");
    assert(del.status === 200 && del.body.backlinksDeleted === true, `the cache was deleted (${JSON.stringify(del.body)})`);
    const again = await callCompanion("DELETE", "/v1/clients/gone-co/data");
    assert(again.status === 200 && again.body.backlinksDeleted === false, "a second delete finds nothing, and is not an error");
    const kept = await callCompanion("GET", "/v1/backlinks?client=kept-co");
    assert(kept.status === 200, `the other client's cache is untouched (${kept.status})`);
    const bad = await callCompanion("DELETE", "/v1/clients/..%2F..%2Fetc/data");
    assert(bad.status === 400, `a path-like client id is refused (${bad.status})`);
  }

  console.log("jobs: DELETE stops a running paid sweep; nothing more is spent");
  {
    process.env.AHREFS_API_KEY = "AHREFS-SECRET";
    const realFetch = globalThis.fetch;
    let ahrefsCalls = 0;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("api.ahrefs.com")) {
        ahrefsCalls++;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(JSON.stringify({ metrics: { org_traffic: 1 } }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    try {
      const items = Array.from({ length: 200 }, (_, i) => ({ id: String(i), domain: `d${i}.example` }));
      const post = await callCompanion("POST", "/v1/jobs", { kind: "domain-traffic", items });
      assert(post.status === 200 && post.body.jobId, `sweep started (${post.status})`);
      await new Promise((r) => setTimeout(r, 150));
      const del = await callCompanion("DELETE", `/v1/jobs/${post.body.jobId}`);
      assert(del.status === 200 && del.body.aborted === true, `DELETE aborted a running job (${JSON.stringify(del.body)})`);
      const at = ahrefsCalls;
      await new Promise((r) => setTimeout(r, 400));
      assert(ahrefsCalls <= at + 1 && ahrefsCalls < 50, `no further Ahrefs calls after DELETE (${at} → ${ahrefsCalls} of 200)`);
      const gone = await callCompanion("GET", `/v1/jobs/${post.body.jobId}`);
      assert(gone.status === 404, "the job is gone");

      const small = await callCompanion("POST", "/v1/jobs", { kind: "domain-traffic", items: items.slice(0, 3) });
      await new Promise((r) => setTimeout(r, 300));
      const all = await callCompanion("GET", `/v1/jobs/${small.body.jobId}`);
      const tail = await callCompanion("GET", `/v1/jobs/${small.body.jobId}?since=2`);
      assert(all.body.results.length === 3 && tail.body.results.length === 1 && tail.body.since === 2, `?since=2 returns only the rest (${tail.body.results.length})`);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.AHREFS_API_KEY;
    }
  }

  console.log("redirect trace: ordinary redirects are not loops; real loops still are");
  {
    process.env.RANKLENS_ALLOW_PRIVATE_FETCH = "1";
    const srv = http.createServer((req, res) => {
      const go = (to: string) => {
        res.writeHead(301, { location: to });
        res.end();
      };
      if (req.url === "/old") return go("/old/");
      if (req.url === "/old/") return go("/new-home");
      if (req.url === "/a") return go("/b");
      if (req.url === "/b") return go("/a");
      res.writeHead(200);
      res.end("ok");
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const o = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const { traceRedirects } = await import("../companion/checks.mjs");
      const out: any[] = [];
      await traceRedirects(
        [
          { id: "1", pageUrl: `${o}/old` },
          { id: "2", pageUrl: `${o}/a` },
        ],
        { perHostDelayMs: 0, timeoutMs: 3000 },
        (r: any) => out.push(r),
      );
      const one = out.find((r) => r.id === "1");
      const two = out.find((r) => r.id === "2");
      assert(!one.loop && one.finalUrl === `${o}/new-home` && one.finalStatus === 200, `/old → /old/ → /new-home is followed to its end (${JSON.stringify({ loop: one.loop, finalUrl: one.finalUrl, finalStatus: one.finalStatus })})`);
      assert(two.loop === true, "a → b → a is still a loop");
    } finally {
      srv.close();
      delete process.env.RANKLENS_ALLOW_PRIVATE_FETCH;
    }
  }

  console.log("schema scan: a block nested past the cap is reported, not carried");
  {
    let deep: unknown = 1;
    for (let i = 0; i < 20000; i++) deep = [deep];
    assert(checks.depthExceeds(deep, 64) === true, "depthExceeds sees 20,000 levels without overflowing");
    const html = `<script type="application/ld+json">${"[".repeat(5000)}1${"]".repeat(5000)}</script><script type="application/ld+json">{"@type":"Organization"}</script>`;
    const blocks = checks.extractJsonLd(html);
    assert(blocks.length === 2 && blocks[0].ok === false && /nested/.test(blocks[0].error) && blocks[1].ok === true, "deep block refused, ordinary block kept");
    assert(JSON.stringify(blocks).length > 0, "the result stringifies (it is what every poll sends)");
  }

  console.log("spend: Serper is not booked as DataForSEO spend");
  {
    const { estimateCost } = await import("../server/companionMount.mjs");
    const items = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), pageUrl: "x" }));
    assert(JSON.stringify(estimateCost({ kind: "index-check", provider: { name: "serper" }, items })) === "{}", "serper index-check → no DataForSEO cost");
    assert(Math.abs(estimateCost({ kind: "index-check", provider: { name: "dataforseo" }, items }).dataforseoUsd - 0.6) < 1e-9, "dataforseo index-check → $0.60 for 1000");
  }
}

main()
  .catch((e) => {
    console.error("FATAL", e);
    failures++;
  })
  .finally(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (failures) {
      console.error(`\n${failures} FAILURE(S)`);
      process.exit(1);
    }
    console.log("\nall companion checks passed");
    process.exit(0);
  });
