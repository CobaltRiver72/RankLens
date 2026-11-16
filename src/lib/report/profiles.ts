import { isDirectory } from "../rank/competitors.ts";
import { monthIn } from "./clientZone.ts";
import type { RankCheck } from "./rankings.ts";
export interface ProfileRank { keyword: string; url: string; platform: string; device: string; position: number; checkedOn: string; }
const profileKey = (raw: string): string | null => {
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return isDirectory(host) && path.length > 1 ? `${host}${path}` : null;
  } catch { return null; }
};
/** Exact profile URLs from the client's business inventory. A shared host or a name in a list page is never ownership. */
export function profileRanks(checks: readonly RankCheck[], entries: readonly { belongsTo?: string; profileUrl?: string; status?: string }[], month: string, devices: readonly string[], zone?: string | null): ProfileRank[] {
  const owned = new Map(entries.filter((e) => e.belongsTo === "business" && e.status !== "removed" && e.profileUrl).map((e) => [profileKey(e.profileUrl!), e.profileUrl!]));
  owned.delete(null);
  const latest = new Map<string, RankCheck>();
  for (const c of checks) {
    if (monthIn(c.checkedAt, zone) !== month || !devices.includes(c.device ?? "desktop")) continue;
    const key = `${c.keyword}|${c.device}`;
    if (!latest.has(key) || latest.get(key)!.checkedAt < c.checkedAt) latest.set(key, c);
  }
  const out: ProfileRank[] = [];
  for (const c of latest.values()) for (const it of c.items) {
    if (it.type !== "organic" || it.rankGroup == null || !it.url) continue;
    const key = profileKey(it.url);
    const url = key ? owned.get(key) : null;
    if (!url) continue;
    out.push({ keyword: c.keyword, url, platform: new URL(url).hostname.replace(/^www\./, ""), device: c.device === "mobile" ? "Phone" : "Computer", position: it.rankGroup, checkedOn: new Date(c.checkedAt).toISOString().slice(0, 10) });
  }
  return out.sort((a, b) => a.keyword.localeCompare(b.keyword) || a.position - b.position);
}
