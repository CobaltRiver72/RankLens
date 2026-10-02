// A small in-memory set of Search Console properties that are being connected or purged right now.
// Lives in the companion (the package the app server mounts) so the companion never imports a file outside
// its own folder; the app's GSC routes import it from here (server/gscPropertyLocks.mjs re-exports it).
// The set sits on globalThis, so every copy of this module in one Node process shares it. It can only
// close the check/write window between handlers that run in the SAME process (the mounted companion and the
// app's routes do); a companion run as a separate process has its own set and is not covered.
const KEY = Symbol.for("ranklens.gscPropertyLocks");
export const gscPropertyLocks = (globalThis[KEY] ??= new Set());

export function lockedGscPropertyIn(clients) {
  return clients.find((client) => client?.gscProperty && gscPropertyLocks.has(client.gscProperty))?.gscProperty ?? null;
}
