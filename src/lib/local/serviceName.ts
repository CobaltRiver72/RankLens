// ---------------------------------------------------------------------------
// Proposing a service's display name from its page URL — pure, dependency-
// free (see matchPlace.ts's own note: loaded directly by plain Node from the
// MCP, which does not resolve "@/..." aliases or touch Dexie). Extracted out
// of src/lib/client/services.ts, which re-exports it, so both the app's
// manual Services screen and the MCP's zero-setup service auto-derivation
// (round-6 Local rebuild) share one definition instead of two that can drift.
// ---------------------------------------------------------------------------

/**
 * A readable starting point from a page's own path — a suggestion, never a fact.
 *
 * A trailing town and state are stripped, because "<Service> <Town> <State>"
 * is a page title and not the name of a service. Whatever survives is still the
 * operator's to correct, and nothing is published until they do.
 */
export function proposeServiceName(url: string): string {
  let seg: string;
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    seg = parts[parts.length - 1] ?? "";
  } catch {
    return "";
  }
  if (!seg) return "";
  const words = seg.replace(/\.(html?|php)$/i, "").split("-").filter(Boolean);
  // Drop a trailing two-letter state code and the town in front of it.
  if (words.length > 2 && /^[a-z]{2}$/i.test(words[words.length - 1])) words.splice(-2);
  if (words.length === 0) return "";
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}
