// ---------------------------------------------------------------------------
// One-operator auth for the hosted app.
//
// Proportionate by design: one password, one stateless signed cookie. No user
// table, no session store, no identity provider. What it has to achieve is
// narrow — this app holds real client SEO data and, once provider keys move
// server-side, routes that spend the agency's money, on a public URL.
//
// STATELESS on purpose. Hostinger restarts the Node process on deploy and on
// its own schedule; an in-memory session map would log the operator out at
// random and an on-disk one is more state to lose. The cookie carries its own
// proof, and its epoch is the revoke-everything switch (signins.mjs builds it from
// RANKLENS_SESSION_EPOCH, the "Sign out every device" counter and the password's
// fingerprint): change any of them and every existing cookie stops verifying,
// everywhere, immediately.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";
import { promisify } from "node:util";
import { CSP_META_TAG } from "./csp.mjs";

const scryptAsync = promisify(crypto.scrypt);

const COOKIE = "rl_session";
const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60; // 30 days
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 5;

/**
 * scrypt.N.salt.hash — dot-separated, base64URL, with NO `$` and no `/` or `+`.
 *
 * The obvious encoding here is the shadow-style `scrypt$N$salt$hash`, and it is
 * a trap for this deployment: hosting panels and shell wrappers routinely expand
 * `$VAR` inside environment values, which silently turns `$16384` and the hash
 * segment into empty strings. The server then boots perfectly and rejects every
 * password — a failure with no error anywhere. base64url also avoids `/` and `+`
 * surviving a round trip through a form or a .env parser.
 */
export function hashPassword(password, N = 16384) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N, r: 8, p: 1 });
  return `scrypt.${N}.${salt.toString("base64url")}.${hash.toString("base64url")}`;
}

/**
 * ASYNC, not scryptSync. The sync form ran on the event loop, so every login
 * attempt stalled every other request on the one process — the vault, the
 * companion polls, the SPA — for the length of a hash. An unauthenticated
 * caller could buy that stall as often as the throttle let it.
 */
export async function verifyPassword(password, stored) {
  try {
    // Accept either separator so a hash generated before this change keeps
    // working, and accept both base64 and base64url since Buffer decodes both.
    const raw = String(stored).trim();
    const parts = raw.includes("$") ? raw.split("$") : raw.split(".");
    const [scheme, nStr, saltB64, hashB64] = parts;
    if (scheme !== "scrypt" || !nStr || !saltB64 || !hashB64) return false;
    const N = Number(nStr);
    if (!Number.isInteger(N) || N < 2 || N > 2 ** 20) return false;
    const salt = Buffer.from(saltB64, "base64url");
    const expected = Buffer.from(hashB64, "base64url");
    if (!salt.length || !expected.length) return false;
    // maxmem sized to the cost parameter: scrypt needs 128·N·r bytes, and the
    // default 32 MB ceiling silently rejected every password for N ≥ 32768.
    const actual = await scryptAsync(String(password), salt, expected.length, {
      N,
      r: 8,
      p: 1,
      maxmem: 128 * N * 8 + 16 * 1024 * 1024,
    });
    // timingSafeEqual, not ===: a length-or-content early exit leaks how much of
    // a guess was right, one byte at a time.
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function sign(payload, secret) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

export function issueCookie(secret, epoch) {
  const payload = b64url(JSON.stringify({ issuedAt: Date.now(), epoch }));
  const token = `${payload}.${sign(payload, secret)}`;
  // HttpOnly so a script cannot read it; Secure because the host is HTTPS-only;
  // SameSite=Lax rather than Strict because Strict drops the cookie on the
  // Google OAuth return navigation, which reads as a random mid-flow logout.
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_S}`;
}

export function clearCookie() {
  return `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

// --- known devices ----------------------------------------------------------
//
// Behind a proxy with RANKLENS_TRUSTED_PROXIES=0, every login attempt shares
// one throttle key — which stops brute force dead, and also lets ANYONE lock
// the operator out indefinitely with five wrong passwords every fifteen
// minutes. A browser that has signed in before carries a signed device id,
// and its attempts are throttled under that id instead. A stranger cannot
// forge one, so the stranger's attempts stay in the shared bucket, still five
// per window — and the operator's own browsers keep a door the stranger cannot
// jam. It grants nothing else: a device cookie is not a session.

const DEVICE_COOKIE = "rl_device";
const DEVICE_MAX_AGE_S = 400 * 24 * 60 * 60; // browsers cap cookie lifetime near 400 days

/** A Set-Cookie value marking this browser as one that has signed in. */
export function issueDeviceCookie(secret, existingId) {
  const id = existingId || crypto.randomUUID();
  const payload = `d.${id}`;
  return `${DEVICE_COOKIE}=${payload}.${sign(payload, secret)}; HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=${DEVICE_MAX_AGE_S}`;
}

/** The device id when the request carries a validly signed device cookie, else null. */
export function knownDevice(req, secret) {
  const token = readCookie(req, DEVICE_COOKIE);
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1));
  const expect = Buffer.from(sign(payload, secret));
  if (mac.length !== expect.length || !crypto.timingSafeEqual(mac, expect)) return null;
  const m = /^d\.([0-9a-f-]{36})$/.exec(payload);
  return m ? m[1] : null;
}

function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** True when the request carries a valid, unexpired, current-epoch session. */
export function isAuthed(req, secret, epoch) {
  const token = readCookie(req, COOKIE);
  if (!token) return false;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return false;
  const payload = token.slice(0, dot);
  // Compared as BYTES. Comparing string lengths let a cookie of 43 multi-byte
  // characters through the length check, and timingSafeEqual then threw on the
  // unequal buffers — a 500 from every route for anyone who sent one.
  const mac = Buffer.from(token.slice(dot + 1));
  const expect = Buffer.from(sign(payload, secret));
  if (mac.length !== expect.length || !crypto.timingSafeEqual(mac, expect)) return false;
  try {
    const { issuedAt, epoch: e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (String(e) !== String(epoch)) return false; // revoked by an epoch bump
    if (!Number.isFinite(issuedAt)) return false;
    return Date.now() - issuedAt < SESSION_MAX_AGE_S * 1000;
  } catch {
    return false;
  }
}

// --- login throttle -------------------------------------------------------
// In-process is a real limit here: Hostinger runs ONE process per app, so
// there is no second worker for an attacker's attempts to land on.

const attempts = new Map(); // ip → {count, first}

/** Read-only: is this key out of attempts right now? A cheap early refusal. */
export function loginThrottled(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) return false;
  return rec.count >= LOGIN_MAX_ATTEMPTS;
}

/**
 * Spend one attempt BEFORE the password is checked. Returns false when there
 * are none left.
 *
 * Counting failures AFTER the check was a race. The check awaits (the form
 * body, the hash), so a thousand logins fired at once all passed the throttle
 * before the first of them had failed and been counted — five attempts per
 * window became as many as an attacker could open sockets. Check-and-count is
 * now one synchronous step, which a single-threaded process cannot interleave.
 * A success refunds everything via clearLoginFailures.
 */
export function reserveLoginAttempt(ip) {
  const now = Date.now();
  if (attempts.size > 10_000) {
    for (const [k, r] of attempts) if (now - r.first > LOGIN_WINDOW_MS) attempts.delete(k);
  }
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) {
    attempts.set(ip, { count: 1, first: now });
    return true;
  }
  if (rec.count >= LOGIN_MAX_ATTEMPTS) return false;
  rec.count += 1;
  return true;
}

export function clearLoginFailures(ip) {
  attempts.delete(ip);
}

/**
 * Where to send the browser after sign-in: a path on THIS site, or "/".
 *
 * startsWith("/") && !startsWith("//") was not enough. Browsers read "\" as
 * "/" and silently drop tab, CR and LF inside a URL, so "/\evil.com" and
 * "/<TAB>/evil.com" both arrive as "//evil.com" — protocol-relative, i.e. a
 * different site, reached straight from a real sign-in. That is the classic
 * phishing hop: a link to our own login page that lands the operator on a
 * copy of it asking for the password again.
 */
export function safeNext(next) {
  if (typeof next !== "string" || !next || next.length > 2048) return "/";
  if (!/^\/(?![/\\])/.test(next)) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return "/";
  try {
    const probe = "https://ranklens.invalid";
    const u = new URL(next, probe);
    if (u.origin !== probe) return "/";
    // Checked AGAIN after normalisation: the URL parser resolves dot segments, so "/.//evil.com" has a pathname of "//evil.com" and "/a/..//evil.com"
    // the same (security audit 2026-10-27). What goes back to the browser must itself be a single-slash path.
    const out = u.pathname + u.search + u.hash;
    return /^\/(?![/\\])/.test(out) && !/[\u0000-\u001f\u007f\\]/.test(out) ? out : "/";
  } catch {
    return "/";
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/**
 * CSRF: SameSite=Lax already blocks cross-site POSTs from a plain form, but a
 * same-site-looking fetch from an attacker page is cheap to also rule out.
 * Fetch metadata first, Origin as the fallback for older browsers.
 */
export function sameSiteWrite(req, publicBaseUrl) {
  const site = req.headers["sec-fetch-site"];
  if (site) return site === "same-origin" || site === "none";
  const origin = req.headers.origin;
  if (!origin) return true; // no Origin on a same-origin non-CORS request
  return !!publicBaseUrl && origin === publicBaseUrl;
}

export function loginPage({ error, next } = {}) {
  const nextPath = safeNext(next);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">${CSP_META_TAG}<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RankLens</title>
<style>
  :root { color-scheme: light dark; }
  body { margin:0; min-height:100vh; display:grid; place-items:center;
         font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;
         background:#f7f7f9; color:#18181b; }
  @media (prefers-color-scheme: dark) { body { background:#0b0b0f; color:#f4f4f5; } form { background:#18181b !important; border-color:#27272a !important; } }
  form { background:#fff; border:1px solid #e4e4e7; border-radius:14px; padding:28px; width:min(360px,92vw);
         box-shadow:0 1px 3px rgba(0,0,0,.06); }
  h1 { margin:0 0 4px; font-size:20px; }
  p  { margin:0 0 20px; color:#71717a; font-size:13px; }
  label { display:block; font-size:13px; font-weight:500; margin-bottom:6px; }
  input { width:100%; box-sizing:border-box; padding:9px 11px; font-size:14px; border-radius:8px;
          border:1px solid #d4d4d8; background:transparent; color:inherit; }
  button { margin-top:16px; width:100%; padding:10px; font-size:14px; font-weight:600; border:0;
           border-radius:8px; background:#4f46e5; color:#fff; cursor:pointer; }
  .err { margin:14px 0 0; color:#b91c1c; font-size:13px; }
</style>
</head><body>
<form method="POST" action="/auth/login">
  <h1>RankLens</h1>
  <p>This workspace is private.</p>
  <input type="hidden" name="next" value="${escapeHtml(nextPath)}">
  <label for="p">Password</label>
  <input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
  <button type="submit">Sign in</button>
  ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
</form>
</body></html>`;
}
