// ---------------------------------------------------------------------------
// Fetch code the app will want later without ever reloading the page.
//
// A failed chunk normally reloads the page (main.tsx's vite:preloadError
// handler: after a deploy, the old chunk names are gone). A failure while
// PRELOADING in the background must not: nobody asked for that screen, and a
// reload with no click threw away a Client field typed but not yet saved (a
// flaky connection, a deploy's restart window, or an expired session could all
// trigger it). While a background preload is in flight, the handler leaves the
// error alone, the import rejects, and the rejection is dropped here. Opening
// that screen later still reports a missing chunk, with its Reload button.
// ---------------------------------------------------------------------------

let inFlight = 0;

/** True while a background preload is running: the reload handler stands down. */
export function isBackgroundPreloading(): boolean {
  return inFlight > 0;
}

/** Start every loader; failures are ignored and never reload the page. */
export async function preloadQuietly(loaders: readonly (() => Promise<unknown>)[]): Promise<void> {
  inFlight++;
  try {
    await Promise.allSettled(loaders.map((load) => load()));
  } finally {
    inFlight--;
  }
}
