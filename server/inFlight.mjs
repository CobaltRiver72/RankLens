// A cap on how many of one kind of request run at once. `enter()` returns a release function, or null when the cap is reached (the caller answers 503).
// Used by the public /r/<token> report route (security audit 2026-10-27): a route anyone holding a link can hit needs a bound that does not depend on who they are.
export function createInFlightCap(max) {
  let n = 0;
  return {
    enter() {
      if (n >= max) return null;
      n++;
      let done = false;
      return () => {
        if (!done) {
          done = true;
          n--;
        }
      };
    },
    count: () => n,
  };
}
