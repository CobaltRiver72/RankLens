import { isDirectory } from "../rank/competitors.ts";
/** A stored identity is evidence, not a business name to print to a client. */
export function businessLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  return !name || /^(?:cid|name|place_?id):/i.test(name) || /^\d{10,}$/.test(name) || isDirectory(name) ? null : name;
}
