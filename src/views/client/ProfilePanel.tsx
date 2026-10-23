// Client → Setup → Onboarding profile (docs/ONBOARDING-PLAN.md Part 2 #6): Kalraj's defaults, saved once, applied to this client with ONE confirm.
// "Apply profile" shows every switch it would set (now → set to, what each costs a month) and the whole monthly cost, the sum of what the screens show;
// nothing is set until the second click. It never connects Search Console or Google Analytics, never starts a backfill and never tracks a filed keyword.
// "Edit profiles" changes the saved defaults (Standard, and a Light one for small clients).

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, SlidersHorizontal, Wand2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import { aiSettings } from "@/lib/ai/client";
import { gbpPlan } from "@/lib/gbp/client";
import { SPACING_MILES, ZOOM_CHOICES } from "@/lib/grid/geometry";
import { normalizeProfile, pickProfile, planProfile, applyProfilePatch, type GbpPreview, type OnboardingProfile, type ProfileId, type ProfilePlan, PROFILE_IDS } from "@/lib/onboarding/profile";
import { loadProfiles, saveProfiles } from "@/lib/onboarding/profileClient";
import { reloadOnboarding } from "@/lib/onboarding/useOnboarding";
import { pageKey } from "@/lib/rank/trackedPositions";
import { DEVICE_LABEL, type DeviceChoice } from "@/lib/rank/schedule";
import { CADENCE_LABEL } from "@/lib/rank/schedule";
import { cn } from "@/lib/utils";

/** The owner of this app applies a profile as himself. */
const OWNER = "Kalraj";

export function ProfilePanel({ project }: { project: Project }) {
  const live = useLiveQuery(() => db.project.get(project.id), [project.id]) ?? project;
  const [profiles, setProfiles] = React.useState<OnboardingProfile[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [which, setWhich] = React.useState<ProfileId>("standard");
  const [previewing, setPreviewing] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    loadProfiles().then(
      (r) => alive && setProfiles(r.profiles),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);

  const used = live.onboarding?.profile ?? null;
  const profile = profiles ? pickProfile(profiles, which) : null;

  return (
    <Section
      title="Onboarding profile"
      description="Your defaults for a new client, saved once and applied with one confirm that shows every switch and the whole monthly cost. It never connects Search Console or Google Analytics and never starts a backfill."
      actions={
        <>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={!profiles}>
            <SlidersHorizontal aria-hidden /> Edit profiles
          </Button>
        </>
      }
    >
      <Card className="space-y-3 p-4">
        {error && <Note tone="bad">That didn't work. {error}</Note>}
        {done && <Note tone="good">{done}</Note>}
        <div className="flex flex-wrap items-center gap-2">
          {used ? (
            <p className="text-sm">
              <Chip variant="good">{used.name} applied</Chip> <span className="text-muted-foreground">by {used.by === "claude" ? "Claude, after your yes" : used.by} on {fmtDate(used.at)}{used.monthlyUsd != null ? `, ${fmtMoney(used.monthlyUsd, { cents: true })} a month then` : ""}.</span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No profile has been applied to this client yet.</p>
          )}
        </div>
        {profiles && (
          <div className="flex flex-wrap items-end gap-3">
            <Segmented<ProfileId> size="default" label="Profile" options={profiles.map((p) => ({ value: p.id, label: p.name }))} value={which} onChange={(v) => (setWhich(v), setPreviewing(false), setDone(null))} />
            {!previewing && (
              <Button onClick={() => (setPreviewing(true), setDone(null))}>
                <Wand2 aria-hidden /> Apply profile…
              </Button>
            )}
          </div>
        )}
        {profile && <p className="text-xs text-muted-foreground">{profile.summary}</p>}
        {previewing && profile && (
          <Preview
            project={live}
            profile={profile}
            onClose={() => setPreviewing(false)}
            onApplied={(text) => {
              setPreviewing(false);
              setDone(text);
              void reloadOnboarding(project.id, true);
            }}
          />
        )}
      </Card>
      <GridSizing project={live} />
      {editing && profiles && (
        <Editor
          profiles={profiles}
          initial={which}
          onClose={() => setEditing(false)}
          onSaved={(p) => {
            setProfiles(p);
            setEditing(false);
            setPreviewing(false);
          }}
        />
      )}
    </Section>
  );
}

/**
 * Map grid size by service (grid_size_plan, Kalraj's rule): the size each Core service settled on, and why. Claude scans each step with its price shown first
 * and records the result on the client; this only reads it.
 */
function GridSizing({ project }: { project: Project }) {
  const services = Object.values(project.onboarding?.gridSizing?.services ?? {});
  if (!services.length) return null;
  const pct = project.onboarding?.gridSizing?.strongPct ?? 80;
  return (
    <Section title="Map grid size by service" description={`Each Core service's top keywords are scanned at 7×7 and stepped up while the client is in the Maps top 3 on ${pct}% of the points or more. Every step's price is shown first.`}>
      <ul className="divide-y rounded-lg border">
        {services.map((s) => (
          <li key={s.service} className="grid min-w-0 gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <div className="text-sm font-medium">{s.service}</div>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{s.reason}</div>
              {s.appliedTo?.length ? <div className="mt-0.5 text-xs text-muted-foreground">Used for {s.appliedTo.length} scheduled keyword{s.appliedTo.length === 1 ? "" : "s"}.</div> : null}
            </div>
            <div className="flex items-start sm:justify-end">
              {s.settled ? <Chip variant="good">{s.settled.size}×{s.settled.size}{s.settled.spacingMiles ? `, ${s.settled.spacingMiles} mi` : ""}, zoom {s.settled.zoom}</Chip> : <Chip variant={s.state === "waiting" ? "info" : "warning"}>{s.state === "waiting" ? "Scanning" : "Needs a scan"}</Chip>}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The preview: what the profile would set on this client, switch by switch, and the whole monthly cost. */
function Preview({ project, profile, onClose, onApplied }: { project: Project; profile: OnboardingProfile; onClose: () => void; onApplied: (text: string) => void }) {
  const rows = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const pages = useLiveQuery(() => db.sitePage.where("projectId").equals(project.id).filter((p) => p.kind === "location").toArray(), [project.id]);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(project.id).toArray(), [project.id]);
  const [gbp, setGbp] = React.useState<{ value: GbpPreview | null; ready: boolean }>({ value: null, ready: false });
  const [measured, setMeasured] = React.useState<{ value: Record<string, number> | undefined; ready: boolean }>({ value: undefined, ready: false });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    setGbp({ value: null, ready: false });
    if (!profile.gbp.on) {
      setGbp({ value: null, ready: true });
      return;
    }
    gbpPlan(project.id, { reviews: profile.gbp.reviews, posts: profile.gbp.posts, backfill: false, list: "chosen", cap: profile.gbp.cap }).then(
      (p) => alive && setGbp({ value: { hasMaps: p.hasMaps, businesses: p.businesses.length, chosen: p.chosen ?? 0, chosenTotal: p.chosenTotal ?? p.chosen ?? 0 }, ready: true }),
      () => alive && setGbp({ value: null, ready: true }),
    );
    return () => {
      alive = false;
    };
  }, [project.id, profile.gbp.on, profile.gbp.reviews, profile.gbp.posts, profile.gbp.cap]);
  React.useEffect(() => {
    let alive = true;
    aiSettings(project.id).then(
      (s) => alive && setMeasured({ value: Object.fromEntries(Object.entries(s.measured ?? {}).map(([k, v]) => [k, v!.usd])), ready: true }),
      () => alive && setMeasured({ value: undefined, ready: true }),
    );
    return () => {
      alive = false;
    };
  }, [project.id]);

  const plan: ProfilePlan | null = React.useMemo(() => {
    if (!rows || !pages || !services || !gbp.ready || !measured.ready) return null;
    return planProfile({
      profile,
      project,
      keywords: rows.map((k) => ({ id: k.id, query: k.query, status: k.status, stoppedAt: k.stoppedAt, location: k.location, device: k.device, schedule: k.schedule, depth: k.depth, pageUrl: k.pageUrl, tags: k.tags, tier: k.tier, priority: k.priority })),
      services: services.map((s) => ({ name: s.name, core: !!s.core, url: s.url, mainKeyword: s.mainKeyword })),
      locationPageKeys: new Set(pages.map((x) => pageKey(x.url))),
      gbp: gbp.value,
      measured: measured.value,
      now: Date.now(),
    });
  }, [rows, pages, services, gbp, measured, profile, project]);

  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      const now = Date.now();
      await db.transaction("rw", db.project, db.trackedKeyword, async () => {
        const cur = await db.project.get(project.id);
        if (!cur) throw new Error("The client is gone.");
        // The override is carried over exactly as it is: applying a profile never unlocks a client.
        const next = applyProfilePatch(cur, plan, { by: OWNER, now });
        next.onboarding = { ...next.onboarding, override: cur.onboarding?.override ?? null, overrideLog: cur.onboarding?.overrideLog ?? [] };
        await db.project.put(next);
        for (const s of plan.keywordSchedules) {
          const row = await db.trackedKeyword.get(s.id);
          if (row && !row.schedule?.cadence) await db.trackedKeyword.update(s.id, { schedule: s.schedule, updatedAt: now });
        }
      });
      onApplied(`${plan.profile.name} profile applied: ${plan.lines.filter((l) => l.changes).length} switch(es) set, ${fmtMoney(plan.totalUsd, { cents: true })} a month as the roster stands.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't apply the profile. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!plan) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Working out what it would set and what it costs…
      </p>
    );
  }
  return (
    <div className="space-y-3 border-t pt-3">
      <ul className="divide-y rounded-lg border">
        {plan.lines.map((l) => (
          <li key={l.key} className="grid min-w-0 gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_7rem]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {l.label}
                {l.skipped ? <Chip variant="warning">Not set</Chip> : l.changes ? <Chip variant="info">Changes</Chip> : <Chip variant="neutral">Already so</Chip>}
              </div>
              <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {l.before} <span aria-hidden>→</span> <span className="text-foreground">{l.after}</span>
              </div>
              {(l.skipped || l.note) && <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{l.skipped ?? l.note}</div>}
            </div>
            <div className="text-sm tabular-nums sm:text-right">
              {l.oneTimeUsd != null && l.afterUsd === 0 ? fmtMoney(l.oneTimeUsd, { cents: true }) : fmtMoney(l.afterUsd, { cents: true })}
              <span className="block text-xs text-muted-foreground">{l.oneTimeUsd != null ? "one time" : l.beforeUsd !== l.afterUsd ? `was ${fmtMoney(l.beforeUsd, { cents: true })}` : "a month"}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className={cn("flex flex-wrap items-baseline justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2.5")}>
        <div className="text-sm font-semibold">
          Whole monthly cost <span className="font-normal text-muted-foreground">as the roster stands</span>
        </div>
        <div className="text-sm tabular-nums">
          <span className="text-base font-semibold">{fmtMoney(plan.totalUsd, { cents: true })}</span> <span className="text-muted-foreground">(now {fmtMoney(plan.beforeTotalUsd, { cents: true })})</span>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Once the {plan.whenFilled.filedKeywords} filed keyword(s) are tracked and 16 AI prompts are saved it comes to about <strong className="text-foreground">{fmtMoney(plan.whenFilled.totalUsd, { cents: true })} a month</strong>
        {plan.whenFilled.oneTimeUsd > 0 ? <> and <strong className="text-foreground">{fmtMoney(plan.whenFilled.oneTimeUsd, { cents: true })} one time</strong> (keyword volumes read once, and the first map grid scans)</> : null}. Tracking them is a separate step.
      </p>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
        {plan.notDone.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      {error && <Note tone="bad">That didn't work. {error}</Note>}
      <div className="flex flex-wrap items-center gap-2">
        {plan.changes ? (
          <ConfirmCost label={`Set ${plan.lines.filter((l) => l.changes).length} switch(es)`} cost={`${fmtMoney(plan.totalUsd, { cents: true })} a month`} busy={busy} onConfirm={apply} />
        ) : (
          <span className="text-sm text-muted-foreground">Every switch is already set this way.</span>
        )}
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

const CADENCES: { value: string; label: string }[] = [
  { value: "daily", label: CADENCE_LABEL.daily },
  { value: "weekly", label: CADENCE_LABEL.weekly },
  { value: "biweekly", label: CADENCE_LABEL.biweekly },
  { value: "monthly", label: CADENCE_LABEL.monthly },
];

/** The editor for the saved profiles: one at a time, saved to the server. */
function Editor({ profiles, initial, onClose, onSaved }: { profiles: OnboardingProfile[]; initial: ProfileId; onClose: () => void; onSaved: (p: OnboardingProfile[]) => void }) {
  const [id, setId] = React.useState<ProfileId>(initial);
  const [draft, setDraft] = React.useState<OnboardingProfile[]>(profiles);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const p = draft.find((x) => x.id === id) ?? draft[0];
  const set = (patch: (cur: OnboardingProfile) => OnboardingProfile) => setDraft((d) => d.map((x) => (x.id === id ? normalizeProfile(patch(x), id) : x)));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await saveProfiles(draft));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the profiles. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-2xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Onboarding profiles</DialogTitle>
          <DialogDescription>Your defaults for a new client. A change here applies to the next client you apply it to; clients that already have a profile applied keep their switches.</DialogDescription>
        </DialogHeader>
        <Segmented<ProfileId> size="default" label="Profile" options={PROFILE_IDS.map((x) => ({ value: x, label: draft.find((d) => d.id === x)?.name ?? x }))} value={id} onChange={setId} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Google checks">
            <Select value={p.rank.cadence} onChange={(e) => set((c) => ({ ...c, rank: { ...c.rank, cadence: e.target.value as OnboardingProfile["rank"]["cadence"] } }))}>
              {CADENCES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Results read per check">
            <Select value={String(p.rank.depth)} onChange={(e) => set((c) => ({ ...c, rank: { ...c.rank, depth: Number(e.target.value) } }))}>
              {[10, 20, 30, 50, 100].map((n) => (
                <option key={n} value={n}>
                  Top {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Checked on">
            <Select value={p.rank.device} onChange={(e) => set((c) => ({ ...c, rank: { ...c.rank, device: e.target.value as DeviceChoice } }))}>
              {(["both", "desktop", "mobile"] as DeviceChoice[]).map((d) => (
                <option key={d} value={d}>
                  {DEVICE_LABEL[d]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="City keywords are checked">
            <Select value={p.city.cadence} onChange={(e) => set((c) => ({ ...c, city: { cadence: e.target.value as OnboardingProfile["city"]["cadence"] } }))}>
              <option value="same">As often as the client's other keywords</option>
              <option value="weekly">Weekly</option>
              <option value="biweekly">Every 2 weeks</option>
              <option value="monthly">Monthly</option>
            </Select>
          </Field>
          <Field label="Map grid size">
            <Select value={String(p.grid.size)} onChange={(e) => set((c) => ({ ...c, grid: { ...c.grid, size: Number(e.target.value) } }))}>
              {[3, 5, 7, 9, 11, 13, 15].map((n) => (
                <option key={n} value={n}>
                  {n}×{n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Miles between points">
            <Select value={String(p.grid.spacingMiles)} onChange={(e) => set((c) => ({ ...c, grid: { ...c.grid, spacingMiles: Number(e.target.value) } }))}>
              {SPACING_MILES.map((m) => (
                <option key={m} value={m}>
                  {m} mi
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Map zoom">
            <Select value={String(p.grid.zoom)} onChange={(e) => set((c) => ({ ...c, grid: { ...c.grid, zoom: Number(e.target.value) } }))}>
              {ZOOM_CHOICES.map((z) => (
                <option key={z.zoom} value={z.zoom}>
                  {z.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Strong on the map grid means" help="In the Maps top 3 on at least this share of the points (the average of the service's top keywords).">
            <Select value={String(p.gridSizing.strongPct)} disabled={!p.gridSizing.on} onChange={(e) => set((c) => ({ ...c, gridSizing: { ...c.gridSizing, strongPct: Number(e.target.value) } }))}>
              {[60, 70, 75, 80, 85, 90, 95].map((n) => (
                <option key={n} value={n}>
                  {n}% of points
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Keywords scanned per Core service">
            <Select value={String(p.gridSizing.probes)} disabled={!p.gridSizing.on} onChange={(e) => set((c) => ({ ...c, gridSizing: { ...c.gridSizing, probes: Number(e.target.value) } }))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Top {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Business Profile: most businesses read">
            <Select value={String(p.gbp.cap)} disabled={!p.gbp.on} onChange={(e) => set((c) => ({ ...c, gbp: { ...c.gbp, cap: Number(e.target.value) } }))}>
              {[3, 6, 10, 15, 20, 25].map((n) => (
                <option key={n} value={n}>
                  {n}, the client included
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <CheckRow checked={p.gridSizing.on} onChange={(v) => set((c) => ({ ...c, gridSizing: { ...c.gridSizing, on: v } }))} label="Size the map grid from results (7×7, then up while strong)" />
          <CheckRow checked={p.maps.on} onChange={(v) => set((c) => ({ ...c, maps: { ...c.maps, on: v } }))} label="Google Maps checks, on the same schedule" />
          <CheckRow checked={p.gbp.on} onChange={(v) => set((c) => ({ ...c, gbp: { ...c.gbp, on: v } }))} label="Business Profile reading (chosen map competitors only)" />
          <CheckRow checked={p.gbp.reviews} disabled={!p.gbp.on} onChange={(v) => set((c) => ({ ...c, gbp: { ...c.gbp, reviews: v } }))} label="Business Profile reviews (weekly)" />
          <CheckRow checked={p.gbp.posts} disabled={!p.gbp.on} onChange={(v) => set((c) => ({ ...c, gbp: { ...c.gbp, posts: v } }))} label="Business Profile posts (weekly)" />
          <CheckRow checked={p.ai.on} onChange={(v) => set((c) => ({ ...c, ai: { ...c.ai, on: v } }))} label="AI visibility, Core platforms, weekly" />
          <CheckRow checked={p.ai.keywords} onChange={(v) => set((c) => ({ ...c, ai: { ...c.ai, keywords: v } }))} label="Ask each tracked keyword of the AIs" />
          <CheckRow checked={p.volumes.on} onChange={(v) => set((c) => ({ ...c, volumes: { ...c.volumes, on: v } }))} label="Keyword volumes, read once (no monthly refresh)" />
        </div>
        <p className="text-xs text-muted-foreground">A profile never backfills reviews, never connects Search Console or Google Analytics, never picks the grid's keywords and never writes the AI prompts.</p>
        {error && <Note tone="bad">That didn't work. {error}</Note>}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" aria-hidden />} Save profiles
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
