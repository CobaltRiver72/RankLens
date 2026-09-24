// ---------------------------------------------------------------------------
// Who is asking — as far as this deployment can honestly tell.
//
// Its own file because it is a security boundary and needs testing without
// starting a server. The value it returns keys the login throttle (5 failures
// per 15 minutes) and every rate-limit bucket, so getting it wrong does not
// degrade a feature, it removes the only thing standing in front of the site
// password — which is the only thing standing in front of every client's data.
// ---------------------------------------------------------------------------

/** Cheap shape check — an entry that is not an address is not an identity. */
export function looksLikeIp(v) {
  if (typeof v !== "string" || !v || v.length > 45) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v.split(".").every((o) => Number(o) <= 255);
  return /^[0-9a-f:]+$/i.test(v) && v.includes(":"); // IPv6, loosely
}

/**
 * The client's IP, given how many proxies are known to sit in front.
 *
 * THE OLD VERSION READ THE LEFTMOST X-Forwarded-For ENTRY, WHICH IS WHATEVER
 * THE CLIENT TYPED. Each proxy APPENDS the address it received from, so the
 * left of that list is the part nobody verified. An attacker sending a random
 * `X-Forwarded-For` with every request got a fresh identity every time, so the
 * throttle never fired and the password could be guessed at full speed.
 *
 * Correct is to walk from the RIGHT and discard exactly the hops that are
 * ours. With one proxy in front, that proxy appended the real peer, so the
 * real peer is the last entry and anything prepended sits harmlessly to its
 * left.
 *
 * `trusted` CANNOT BE GUESSED. Too high and we read an attacker-supplied entry
 * again — the original bug with extra steps. So zero means trust nothing and
 * use the socket peer, which cannot be forged. Behind a proxy that peer is the
 * proxy, so everyone shares one bucket: brute force stops dead, at the cost
 * that five bad passwords lock the door for fifteen minutes for everybody. On
 * a single-operator app that is the right side to err on, which is why this
 * does not quietly default to 1.
 */
export function clientIp(req, trusted = 0) {
  const socket = req?.socket?.remoteAddress || "unknown";
  if (!Number.isFinite(trusted) || trusted <= 0) return socket;

  const xff = req?.headers?.["x-forwarded-for"];
  if (typeof xff !== "string" || !xff) return socket;
  const hops = xff.split(",").map((h) => h.trim()).filter(Boolean);
  // Fewer entries than proxies means the header was stripped, rewritten, or
  // the count is wrong. Any of those makes the list untrustworthy.
  if (hops.length < trusted) return socket;

  const candidate = hops[hops.length - trusted];
  return looksLikeIp(candidate) ? candidate : socket;
}
