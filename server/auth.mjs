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
// proof, and RANKLENS_SESSION_EPOCH is the revoke-everything switch: bump it in
// hPanel and every existing cookie stops verifying, everywhere, immediately.
// ---------------------------------------------------------------------------

import crypto from "node:crypto";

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

export function verifyPassword(password, stored) {
  try {
    // Accept either separator so a hash generated before this change keeps
    // working, and accept both base64 and base64url since Buffer decodes both.
    const raw = String(stored).trim();
    const parts = raw.includes("$") ? raw.split("$") : raw.split(".");
    const [scheme, nStr, saltB64, hashB64] = parts;
    if (scheme !== "scrypt" || !nStr || !saltB64 || !hashB64) return false;
    const salt = Buffer.from(saltB64, "base64url");
    const expected = Buffer.from(hashB64, "base64url");
    if (!salt.length || !expected.length) return false;
    const actual = crypto.scryptSync(password, salt, expected.length, { N: Number(nStr), r: 8, p: 1 });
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
  const mac = token.slice(dot + 1);
  const expect = sign(payload, secret);
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return false;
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

export function loginThrottled(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) return false;
  return rec.count >= LOGIN_MAX_ATTEMPTS;
}

export function noteLoginFailure(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) attempts.set(ip, { count: 1, first: now });
  else rec.count += 1;
}

export function clearLoginFailures(ip) {
  attempts.delete(ip);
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
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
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
  <input type="hidden" name="next" value="${safeNext.replace(/"/g, "&quot;")}">
  <label for="p">Password</label>
  <input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
  <button type="submit">Sign in</button>
  ${error ? `<p class="err">${error}</p>` : ""}
</form>
</body></html>`;
}
