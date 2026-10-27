// What a backup set's manifest.json may name (security audit 2026-10-27). The manifest comes back from R2, and three consumers (the server's monthly
// restore test, scripts/r2-restore.mjs, tools/backup-pull/pull.mjs) used to join each file's `name` onto a local folder unchecked: a name such as
// "../../x" wrote, truncated or deleted a file outside it. A name is now a plain file name only, the path made from it is resolved and must sit
// directly inside the target folder, and the R2 key must be an object of the same set.
import path from "node:path";

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A same-day re-made set adds a base36 suffix to its folder (offsiteBackup.mjs), and the object ends .gz.
const KEY_RE = /^sets\/\d{4}-\d{2}-\d{2}(?:[-.][a-z0-9]+)?\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Is this a plain file name: no folder part, no "..", nothing but letters, digits, dot, dash and underscore. */
export const isPlainName = (name) => typeof name === "string" && NAME_RE.test(name) && path.basename(name) === name;

/**
 * Where `name` goes inside `dir` (plus an optional suffix such as ".gz"), or an Error. The result is resolved and checked to lie directly inside `dir`.
 * @param {string} dir
 * @param {unknown} name
 * @param {string} [suffix]
 */
export function placeInside(dir, name, suffix = "") {
  if (!isPlainName(name)) throw new Error(`the manifest names a file that is not a plain file name: ${JSON.stringify(String(name)).slice(0, 80)}`);
  const root = path.resolve(dir);
  const dest = path.resolve(root, `${name}${suffix}`);
  if (path.dirname(dest) !== root) throw new Error(`the manifest names a file that would land outside ${root}`);
  return dest;
}

/** The R2 key of a manifest entry: an object under sets/<date>/, nothing else in the bucket. */
export function manifestKey(key) {
  if (typeof key !== "string" || !KEY_RE.test(key)) throw new Error(`the manifest names an object that is not part of a backup set: ${JSON.stringify(String(key)).slice(0, 80)}`);
  return key;
}
