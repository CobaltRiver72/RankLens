// Local → Profile: the client's own Google Business Profile and Maps on one screen. Everything here is read from what RankLens already holds
// (nothing is bought from this screen): the profile facts and its categories and hours (the map checks, or the daily profile snapshot when GBP
// tracking is on, and the saved ones from the Client page), where it ranks on Google Maps per tracked keyword, the category Google shows it
// under per search, and its profile changes and reviews (GBP tracking). Its competitors' profiles stay on Competitors → Business profiles.

import { Building2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Project } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { gbpCompare, type GbpCompareResponse } from "@/lib/gbp/client";
import { categoryLists, hoursLines } from "@/lib/local/profileFacts";
import { CategoryBySearch } from "@/views/competitors/CategoryBySearch";
import { useRead, type Read } from "@/views/keyword/useRead";
import { MapsRanks } from "@/views/local/MapsRanks";
import { ProfileActivity } from "@/views/local/ProfileActivity";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { EmptyState } from "@/components/EmptyState";
import { fmtDateTime } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { DeviceSplit } from "@/views/ga4channels/DeviceSplit";
import { ProfileVisits } from "@/views/ga4channels/ProfileVisits";

function Facts({ project, read, onClient }: { project: Project; read: Read<GbpCompareResponse & { ok: true }>; onClient: () => void }) {
  const you = read.data?.table.you ?? null;
  const b = project.business;
  const cats = categoryLists({ primary: b?.gbpPrimaryCategory, additional: b?.gbpAdditionalCategories }, { primary: you?.primaryCategory, additional: you?.categories });
  const hours = hoursLines(b?.hours);
  const source = !you ? null : you.source === "profile" ? `Daily profile snapshot of ${you.asOf}` : you.checkedAt ? `Google Maps check of ${fmtDateTime(you.checkedAt)}` : null;
  return (
    <Section
      title="Your profile"
      description="Your Google Business Profile as RankLens last read it. Categories and hours are edited on the Client page; RankLens never changes a profile."
      actions={
        <Button size="sm" variant="outline" onClick={onClient}>
          Edit on Client
        </Button>
      }
    >
      {read.error && <Note tone="warning">The profile numbers couldn&rsquo;t be read ({read.error}). Reload to try again.</Note>}
      {read.loading ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : (
        <>
          {!you && !read.error && <Note tone="info">No Google Maps check of your profile is stored yet, so there are no profile numbers. Switch on Google Maps rank in SERP Tracker → Tracking setup (it shows the cost first).</Note>}
          {you && (
            <StatGrid cols={4}>
              <StatCard label="Rating" value={you.rating != null ? you.rating.toFixed(1) : "—"} meta={source ?? undefined} />
              <StatCard label="Reviews" value={you.reviews != null ? fmtInt(you.reviews) : "—"} meta={you.reviews30 != null ? `${fmtInt(you.reviews30)} in the last 30 days` : undefined} />
              <StatCard label="Photos" value={you.photos != null ? fmtInt(you.photos) : "—"} />
              <StatCard label="Claimed" value={you.claimed == null ? "—" : you.claimed ? "Yes" : "No"} tone={you.claimed === false ? "bad" : "neutral"} meta={you.hoursPerWeek != null ? `Open ${you.hoursPerWeek} hours a week` : undefined} />
            </StatGrid>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-2 rounded-xl border bg-card p-4 shadow-soft">
              <h3 className="text-sm font-semibold">Categories</h3>
              {cats.primary ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip variant="info" title="Primary category">
                    {cats.primary}
                  </Chip>
                  {cats.additional.map((c) => (
                    <Chip key={c} variant="tag">
                      {c}
                    </Chip>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No category saved or read yet.</p>
              )}
              <p className="text-xs text-muted-foreground">{cats.from === "saved" ? "As saved on the Client page." : cats.from === "google" ? "As Google showed them in the Google Maps check. Save them on the Client page." : "Set them on the Client page."}</p>
            </div>
            <div className="min-w-0 space-y-2 rounded-xl border bg-card p-4 shadow-soft">
              <h3 className="text-sm font-semibold">Hours</h3>
              {hours.length ? (
                <ul className="space-y-0.5 text-sm">
                  {hours.map((l) => (
                    <li key={l} className="tabular-nums">
                      {l}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No hours saved yet.</p>
              )}
              <p className="text-xs text-muted-foreground">{hours.length ? "As saved on the Client page." : "Set them on the Client page."}</p>
            </div>
          </div>
        </>
      )}
    </Section>
  );
}

/** Local → Profile. */
export function Profile() {
  const { projectId, setView } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const read = useRead(() => gbpCompare(projectId ?? ""), `gbp|${projectId ?? ""}`);
  if (!projectId || !project) return <EmptyState icon={Building2} title="No client open" description="Pick a client to see its Google Business Profile." />;
  return (
    <div className="space-y-6">
      <Facts project={project} read={read} onClient={() => void setView("client")} />
      {/* Google Analytics: visits and leads from the profile link, and phone vs computer (GA-3); nothing for a client without Analytics. */}
      <ProfileVisits project={project} />
      <DeviceSplit project={project} />
      <MapsRanks project={project} />
      <CategoryBySearch project={project} />
      <ProfileActivity project={project} you={read.data?.table.you ?? null} tracking={read.data?.tracking.on ?? false} loading={read.loading} onCompetitors={() => void setView("competitors", { tab: "profiles" })} />
      <p className="text-xs text-muted-foreground">
        Your competitors&rsquo; Business profiles, and how yours compares with them, stay on{" "}
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => void setView("competitors", { tab: "profiles" })}>
          Competitors → Business profiles
        </Button>
        .
      </p>
    </div>
  );
}
