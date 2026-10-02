// Shared by the app's GSC routes and the mounted companion registry route.
// Both handlers run in the same Node process, so this small in-memory set
// closes the check/write window while a property is being connected or purged.
export const gscPropertyLocks = new Set();

export function lockedGscPropertyIn(clients) {
  return clients.find((client) => client?.gscProperty && gscPropertyLocks.has(client.gscProperty))?.gscProperty ?? null;
}
