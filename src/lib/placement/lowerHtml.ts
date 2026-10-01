/**
 * The page lower-cased for searching, the SAME LENGTH as the page, so an index
 * found in the copy is the same index in the page. String.toLowerCase() makes
 * the dotted capital İ (U+0130, Turkish and Azeri) two characters, which moves
 * every offset after it: slicing the page at those offsets cut the links out of
 * any page with a few of them, and the check read "lost". İ is the only
 * character in Unicode whose lower case has a different length (checked over
 * every code point), so it is mapped to a one-character capital first.
 */
export function lowerKeepLength(s: string): string {
  return s.indexOf("İ") === -1 ? s.toLowerCase() : s.replace(/İ/g, "I").toLowerCase();
}
