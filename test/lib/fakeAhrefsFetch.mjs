// Preloaded into a throwaway server (NODE_OPTIONS=--import this file): Ahrefs' public DR endpoint answers locally, so a test can
// run the "domain-dr-free" job with a made-up key and nothing leaves the machine. Every other request goes through unchanged.
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (url.startsWith("https://api.ahrefs.com/v3/public/domain-rating-free")) {
    const target = new URL(url).searchParams.get("target") ?? "";
    if (target.startsWith("broken")) return new Response(JSON.stringify({ error: "nope" }), { status: 500, headers: { "content-type": "application/json" } });
    const dr = target.length % 100; // deterministic: the test knows the number
    return new Response(JSON.stringify({ domain_rating: { domain_rating: dr, ahrefs_rank: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return real(input, init);
};
