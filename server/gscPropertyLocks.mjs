// The set of Search Console properties being connected or purged right now. The implementation lives in the
// companion folder (see there); the app's routes import it from here.
export { gscPropertyLocks, lockedGscPropertyIn } from "../companion/gscPropertyLocks.mjs";
