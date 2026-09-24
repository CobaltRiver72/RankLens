// Standalone check of the client-IP boundary (no server, no network).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/client_ip_check.ts
//
// This value keys the login throttle and every rate-limit bucket. It used to
// be the LEFTMOST X-Forwarded-For entry — whatever the client typed — so an
// attacker sending a random header per request got a fresh identity each time,
// never tripped the 5-per-15-minutes limit, and could guess the site password
// at full speed. The password is the only thing in front of every client's
// data, so these cases are the boundary, not a detail.
import { clientIp, looksLikeIp } from "../server/clientIp.mjs";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) { console.error("  FAIL:", msg); failures++; } else { console.log("  ok:", msg); }
}
const req = (xff?: string, peer = "198.51.100.7") =>
  ({ headers: xff === undefined ? {} : { "x-forwarded-for": xff }, socket: { remoteAddress: peer } }) as never;

console.log("trusting nothing (the default) — the header cannot move the identity");
assert(clientIp(req("203.0.113.1")) === "198.51.100.7", "a spoofed header is ignored entirely");
assert(clientIp(req("203.0.113.1, 203.0.113.2, 203.0.113.3")) === "198.51.100.7", "however many entries it has");
assert(clientIp(req(undefined)) === "198.51.100.7", "no header, same answer");
{
  // The attack: a different header every time must NOT yield a new identity.
  const seen = new Set([1, 2, 3, 4, 5, 6].map((i) => clientIp(req(`203.0.113.${i}`))));
  assert(seen.size === 1, `six spoofed headers collapse to one throttle key (got ${seen.size})`);
}

console.log("trusting one proxy — the real peer is the one it appended");
assert(clientIp(req("203.0.113.9, 192.0.2.44"), 1) === "192.0.2.44", "the rightmost entry wins");
assert(clientIp(req("192.0.2.44"), 1) === "192.0.2.44", "a single entry is that proxy's own report");
{
  const seen = new Set([1, 2, 3, 4, 5, 6].map((i) => clientIp(req(`203.0.113.${i}, 192.0.2.44`), 1)));
  assert(seen.size === 1, "prepending junk cannot create new identities");
}

console.log("trusting two proxies");
assert(clientIp(req("203.0.113.9, 192.0.2.44, 10.0.0.1"), 2) === "192.0.2.44", "skips the two we own");

console.log("anything that does not look right falls back to the socket");
assert(clientIp(req("203.0.113.9"), 2) === "198.51.100.7", "fewer entries than proxies — header was stripped or the count is wrong");
assert(clientIp(req("not-an-ip"), 1) === "198.51.100.7", "a non-address entry");
assert(clientIp(req("999.999.999.999"), 1) === "198.51.100.7", "an octet out of range");
assert(clientIp(req("   ,  , "), 1) === "198.51.100.7", "an empty chain");
assert(clientIp(req("203.0.113.9", undefined as never), NaN as never) === "198.51.100.7", "a non-numeric count trusts nothing");
assert(clientIp(req("203.0.113.9"), -3) === "198.51.100.7", "so does a negative one");
assert(clientIp({ headers: {}, socket: {} } as never) === "unknown", "no peer at all is 'unknown', not a crash");

console.log("IPv6 is a real address; a label is not");
assert(looksLikeIp("2001:db8::1"), "IPv6 accepted");
assert(clientIp(req("203.0.113.9, 2001:db8::1"), 1) === "2001:db8::1", "and used");
assert(!looksLikeIp("localhost"), "a hostname is not an address");
assert(!looksLikeIp(""), "nor is an empty string");

console.log(failures === 0 ? "\nAll client-IP checks passed." : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
