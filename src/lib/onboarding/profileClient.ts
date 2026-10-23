// The app's reads and writes of Kalraj's onboarding profiles (server/onboardingApi.mjs: GET and PUT /api/onboarding/profiles). The server keeps them in
// a file the daily backup holds, so they are the same for every browser and for Claude.

import { normalizeProfiles, type OnboardingProfile } from "./profile";

export async function loadProfiles(): Promise<{ profiles: OnboardingProfile[]; saved: boolean }> {
  const res = await fetch("/api/onboarding/profiles", { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; profiles?: unknown; saved?: boolean; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Onboarding profiles: HTTP ${res.status}`);
  return { profiles: normalizeProfiles(body.profiles), saved: !!body.saved };
}

export async function saveProfiles(profiles: readonly OnboardingProfile[]): Promise<OnboardingProfile[]> {
  const res = await fetch("/api/onboarding/profiles", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profiles }) });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; profiles?: unknown; message?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.message || `Couldn't save the profiles: HTTP ${res.status}`);
  return normalizeProfiles(body.profiles);
}
