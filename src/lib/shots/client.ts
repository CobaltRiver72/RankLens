// The app's reads and the paid actions of report screenshots (server/marketApi.mjs, /api/market/shots*).

export interface ShotView {
  checkId: string;
  keyword: string;
  location: string | null;
  device: string | null;
  checkedAt: number;
  shotAt: number;
  sha256: string;
  bytes: number | null;
  contentType: string | null;
  source: string;
  /** Opens the picture: a short-lived link to the file store. */
  url: string;
}

async function call<T>(method: "GET" | "POST", path: string, q: Record<string, string | undefined>): Promise<T> {
  const qs = Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join("&");
  const res = await fetch(`/api/market/shots${path}?${qs}`, { method, cache: "no-store" });
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string; code?: string } & T) | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Screenshots: HTTP ${res.status}${body?.code ? ` (${body.code})` : ""}`);
  return body;
}

/** A check's picture, and whether (and for how much) one can be taken. */
export const shotStatus = (client: string, check: string) => call<{ ok: true; shot: ShotView | null; canTake: boolean; reason: string | null; costUsd: number }>("GET", "", { client, check });
/** Take one: without `confirm` only the cost; with it, SPENDS $0.004. */
export const takeShot = (client: string, check: string, confirm: boolean) => call<{ ok: true; dryRun?: boolean; costUsd: number; shot?: ShotView; deduped?: boolean }>("POST", "/take", { client, check, confirm: confirm ? "1" : undefined });
export const listShots = (client: string) => call<{ ok: true; shots: ShotView[] }>("GET", "", { client }).then((b) => b.shots);
/** The next monthly set: which keywords, and the cost. */
export const shotsPlan = (client: string) => call<{ ok: true; on: boolean; max: number; lastSetAt: number | null; picks: { keyword: string; checkId: string; checkedAt: number }[]; cost: { usd: number; pictures: number; perPicture: number } }>("GET", "/plan", { client });
/** Take the set now: without `confirm` only the count and cost; with it, SPENDS. */
export const takeSetNow = (client: string, confirm: boolean) => call<{ ok: true; dryRun?: boolean; pictures?: number; taken?: number; costUsd: number }>("POST", "/set", { client, confirm: confirm ? "1" : undefined });

/** The store's id for a check the app shows: a scheduled check's row in the vault is the latest one under a fixed id; the store's id ends with the time. */
export const storeCheckId = (c: { id: string; checkedAt: number }) => (c.id.startsWith("sched|") ? `${c.id}|${c.checkedAt}` : c.id);
