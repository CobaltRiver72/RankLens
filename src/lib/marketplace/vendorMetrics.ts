// ---------------------------------------------------------------------------
// Live Ahrefs checks for marketplace vendors — reuses the EXACT same companion
// job kinds (domain-dr-free / domain-traffic) that domainMetrics.ts built for
// backlinks' referring domains. Those job kinds were already generic
// {id, domain} pairs with no coupling to DomainEntity, so nothing new is
// needed companion-side; this just points the same machinery at vendor rows
// instead and writes the result straight onto the LinkVendor record (vendors
// don't need a history table the way project domains do — just "the current
// known value" — see the liveDomainRating/liveTraffic fields in types.ts).
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { companionPost } from "@/lib/backlinks/companionClient";
import { requireApiKey, pollDomainJob, UNITS_PER_TRAFFIC_CALL, type ProgressFn } from "@/lib/backlinks/domainMetrics";
import type { LinkVendor } from "@/lib/marketplace/types";

export { UNITS_PER_TRAFFIC_CALL };

/** FREE — 0 API units. */
export async function checkVendorDrFree(vendor: LinkVendor, onProgress?: ProgressFn): Promise<void> {
  const apiKey = requireApiKey();
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-dr-free",
    items: [{ id: vendor.id, domain: vendor.domain }],
    provider: { name: "ahrefs", apiKey },
  });
  const status = await pollDomainJob(jobId, onProgress, "Checking DR");
  const r = status.results[0];
  if (!r) return;
  if (r.error) throw new Error(r.error);
  await db.linkVendor.update(vendor.id, { liveDomainRating: r.domainRating, liveDrCheckedAt: r.checkedAt });
}

/** PAID — 10 units, drawn from the account's shared monthly pool. Single domain, cost is fixed and shown on the calling button — no separate estimate step, same as the per-domain sidebar check in backlinks. */
export async function checkVendorTraffic(vendor: LinkVendor, onProgress?: ProgressFn): Promise<void> {
  const apiKey = requireApiKey();
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "domain-traffic",
    items: [{ id: vendor.id, domain: vendor.domain }],
    provider: { name: "ahrefs", apiKey },
  });
  const status = await pollDomainJob(jobId, onProgress, "Checking traffic");
  const r = status.results[0];
  if (!r) return;
  if (r.error) throw new Error(r.error);
  await db.linkVendor.update(vendor.id, { liveTraffic: r.orgTraffic, liveTrafficCheckedAt: r.checkedAt });
}
