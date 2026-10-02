// ---------------------------------------------------------------------------
// Monthly PR — a client's press release for the month, version by version, and
// every place it was published (lib/pr/).
//
// A release is a draft until it is approved; approval LOCKS its copy (the
// server refuses later edits), so a change is a new version with its own fact
// check and approval. The fact check is stored with the release. Placements
// show the 404 control test per host and the networks they group into, so the
// count that matters — independent sources — sits beside total placements.
// Placements added here are recorded unchecked: the browser can't fetch other
// sites, so Claude's add_syndication_urls does the checking.
// ---------------------------------------------------------------------------
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ExternalLink, Lock, Newspaper, Plus } from "lucide-react";
import { db } from "@/lib/db";
import type { PrRelease } from "@/lib/placement/types";
import { addPlacements, approve, createRelease, markStatus, recordFactCheck, saveRelease } from "@/lib/pr/store";
import { currentRelease, isHttpUrl, isLocked, releasesOfMonth, reviewForApproval } from "@/lib/pr/release";
import { monthSyndicationReport, type SyndicationRecord } from "@/lib/pr/syndicationRows";
import type { ControlVerdict } from "@/lib/pr/syndication";
import { horizonMonths, monthKey, monthLabel } from "@/lib/work/store";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<PrRelease["status"], string> = {
  draft: "bg-muted text-muted-foreground",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200",
  sent: "bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200",
  published: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200",
  superseded: "bg-muted text-muted-foreground line-through",
};

const STATE_LABEL: Record<string, { text: string; tone: string }> = {
  live: { text: "Live", tone: "text-emerald-700" },
  "live-unverified": { text: "Link there · host can't be verified", tone: "text-amber-700" },
  "link-missing": { text: "Page up, no link", tone: "text-rose-700" },
  "suspect-soft-404": { text: "No link · may be gone", tone: "text-amber-700" },
  gone: { text: "Gone (404)", tone: "text-rose-700" },
  blocked: { text: "Blocked the check", tone: "text-amber-700" },
  unreachable: { text: "Unreachable", tone: "text-amber-700" },
  unchecked: { text: "Not checked", tone: "text-muted-foreground" },
};

const CONTROL_LABEL: Record<ControlVerdict, string> = {
  "honest-404": "404s are honest",
  "soft-200": "answers 200 to anything",
  "soft-redirect": "redirects missing pages",
  blocked: "refused the test",
  error: "test inconclusive",
  unreachable: "unreachable",
};

const linesToLinks = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [url, ...rest] = l.split("|");
      return { url: url.trim(), anchor: rest.join("|").trim() };
    });
const linksToLines = (links: PrRelease["links"]) => links.map((l) => `${l.url} | ${l.anchor}`).join("\n");
const label = (t: string) => <span className="text-xs font-medium text-muted-foreground">{t}</span>;
const field = "w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-70";

export function PrReleases() {
  const { projectId } = useAppState();
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [pickedId, setPickedId] = React.useState<string | null>(null);

  const all = useLiveQuery<PrRelease[]>(() => (projectId ? db.prRelease.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const syn = useLiveQuery<SyndicationRecord[]>(() => (projectId ? (db.syndication.where("projectId").equals(projectId).toArray() as Promise<SyndicationRecord[]>) : []), [projectId]);

  // Open on a month that has a release.
  const opened = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!all || !projectId || opened.current === projectId) return;
    opened.current = projectId;
    const months = [...new Set(all.map((r) => r.month))].sort();
    if (months.length && !months.includes(month)) setMonth(months[months.length - 1]);
  }, [all, projectId, month]);
  React.useEffect(() => setPickedId(null), [month, projectId]);

  const months = React.useMemo(() => [...new Set([...horizonMonths(3), ...(all ?? []).map((r) => r.month), month])].sort(), [all, month]);
  const versions = React.useMemo(() => (projectId ? releasesOfMonth(all ?? [], projectId, month) : []), [all, projectId, month]);
  const selected = versions.find((v) => v.id === pickedId) ?? currentRelease(versions);
  const report = React.useMemo(() => monthSyndicationReport(versions, syn ?? []), [versions, syn]);

  if (!projectId) {
    return (
      <ScrollView>
        <EmptyState icon={Newspaper} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Monthly PR"
        subtitle="The month's press release, version by version, and where it was published."
        actions={
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" className="h-9 rounded-md border bg-background px-2 text-sm">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        }
      />

      {!versions.length ? (
        <NewRelease projectId={projectId} month={month} onCreated={setPickedId} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {versions.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setPickedId(v.id)}
                className={cn("flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm", v.id === selected?.id ? "border-primary bg-primary/5" : "bg-card hover:bg-muted")}
              >
                Version {v.version}
                <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", STATUS_TONE[v.status])}>{v.status}</span>
              </button>
            ))}
            {versions[versions.length - 1].status !== "draft" && <NewVersionButton projectId={projectId} month={month} onCreated={setPickedId} />}
          </div>

          {selected && <ReleaseCard key={selected.id} release={selected} />}
          {selected && <Placements release={selected} report={report} />}
        </>
      )}
    </ScrollView>
  );
}

function NewRelease({ projectId, month, onCreated }: { projectId: string; month: string; onCreated: (id: string) => void }) {
  const [headline, setHeadline] = React.useState("");
  const [body, setBody] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">No release for {monthLabel(month)} yet. Write it here, or ask Claude (create_pr_release).</p>
      <label className="flex flex-col gap-1">
        {label("Headline")}
        <Input value={headline} onChange={(e) => setHeadline(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        {label("Body")}
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} className={field} />
      </label>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <Button
        onClick={() =>
          createRelease(projectId, month, { headline, body })
            .then(onCreated)
            .catch((e) => setError(String(e?.message ?? e)))
        }
      >
        <Plus className="h-4 w-4" /> Start the release
      </Button>
    </div>
  );
}

function NewVersionButton({ projectId, month, onCreated }: { projectId: string; month: string; onCreated: (id: string) => void }) {
  const [error, setError] = React.useState<string | null>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        title="The copy is locked, so a change is a new version: it starts as a draft with its own fact check and approval."
        onClick={() =>
          createRelease(projectId, month, {})
            .then(onCreated)
            .catch((e) => setError(String(e?.message ?? e)))
        }
      >
        <Plus className="h-4 w-4" /> New version
      </Button>
      {error && <span className="text-sm text-rose-700">{error}</span>}
    </>
  );
}

function ReleaseCard({ release }: { release: PrRelease }) {
  const locked = isLocked(release.status);
  const [headline, setHeadline] = React.useState(release.headline);
  const [body, setBody] = React.useState(release.body);
  const [boilerplate, setBoilerplate] = React.useState(release.boilerplate ?? "");
  const [links, setLinks] = React.useState(linksToLines(release.links));
  const [error, setError] = React.useState<string | null>(null);
  const [approver, setApprover] = React.useState("");
  const dirty = headline !== release.headline || body !== release.body || boilerplate !== (release.boilerplate ?? "") || links !== linksToLines(release.links);
  const review = reviewForApproval(release);
  const run = (p: Promise<unknown>) => p.then(() => setError(null)).catch((e) => setError(String(e?.message ?? e)));

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4 shadow-soft">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded px-2 py-0.5 text-xs font-medium", STATUS_TONE[release.status])}>{release.status}</span>
        {locked && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Lock className="h-3 w-3" /> Copy locked{release.approvedBy ? ` · approved by ${release.approvedBy}` : ""}
            {release.approvedAt ? ` on ${new Date(release.approvedAt).toLocaleDateString()}` : ""}
          </span>
        )}
        {release.createdBy === "claude" && <span className="text-xs text-muted-foreground">written by Claude</span>}
      </div>

      <label className="flex flex-col gap-1">
        {label("Headline")}
        <Input value={headline} onChange={(e) => setHeadline(e.target.value)} disabled={locked} />
      </label>
      <label className="flex flex-col gap-1">
        {label("Body")}
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} disabled={locked} className={field} />
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1">
          {label("Boilerplate")}
          <textarea value={boilerplate} onChange={(e) => setBoilerplate(e.target.value)} rows={3} disabled={locked} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          {label("Links (one per line: url | anchor)")}
          <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={3} disabled={locked} className={field} />
        </label>
      </div>

      {!locked && dirty && (
        <div className="flex items-center gap-3">
          <Button
            onClick={() =>
              void run(
                saveRelease(release.id, {
                  // Only what changed, so saving one field never counts as editing the rest (which would drop the fact check).
                  ...(headline !== release.headline ? { headline } : {}),
                  ...(body !== release.body ? { body } : {}),
                  ...(boilerplate !== (release.boilerplate ?? "") ? { boilerplate } : {}), // "" clears it
                  ...(links !== linksToLines(release.links) ? { links: linesToLinks(links) } : {}),
                }),
              )
            }
          >
            Save draft
          </Button>
          {release.factCheck && <span className="text-xs text-amber-700">Saving changes the copy: its fact check is dropped.</span>}
        </div>
      )}

      <FactCheck release={release} onError={setError} />

      <div className="flex flex-wrap items-end gap-3 border-t pt-3">
        <Distribution release={release} onError={setError} />
        {release.status === "draft" && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              {label("Approved by")}
              <Input value={approver} onChange={(e) => setApprover(e.target.value)} placeholder="Your name" className="w-44" />
            </label>
            <Button
              disabled={!review.ok || dirty || !approver.trim()}
              title={review.ok ? "Locks the copy: a change after this is a new version." : review.blockers.join(" ")}
              onClick={() => {
                const warn = review.warnings.length ? `\n\n${review.warnings.join("\n")}` : "";
                if (window.confirm(`Approve version ${release.version}? Its copy is locked from then on.${warn}`)) void run(approve(release.id, approver));
              }}
            >
              <Check className="h-4 w-4" /> Approve
            </Button>
          </div>
        )}
        {release.status === "approved" && <Button variant="outline" onClick={() => void run(markStatus(release.id, "sent"))}>Mark sent</Button>}
        {(release.status === "approved" || release.status === "sent") && <Button variant="outline" onClick={() => void run(markStatus(release.id, "published"))}>Mark published</Button>}
      </div>
      {release.status === "draft" && !review.ok && <p className="text-xs text-rose-700">{review.blockers.join(" ")}</p>}
      {release.status === "draft" && review.ok && review.warnings.length > 0 && <p className="text-xs text-amber-700">{review.warnings.join(" ")}</p>}
      {error && <p className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}

function FactCheck({ release, onError }: { release: PrRelease; onError: (m: string | null) => void }) {
  const [rows, setRows] = React.useState(release.factCheck?.facts ?? []);
  const [draft, setDraft] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  const [pass, setPass] = React.useState(true);
  React.useEffect(() => setRows(release.factCheck?.facts ?? []), [release.factCheck]);
  const locked = isLocked(release.status);
  const fc = release.factCheck;
  const evidenceOk = !pass || isHttpUrl(evidence.trim());
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">Fact check</h3>
        {fc ? (
          <span className={cn("text-xs font-medium", fc.result === "pass" ? "text-emerald-700" : "text-rose-700")}>
            {fc.result === "pass" ? "Passed" : "Failed"} · {new Date(fc.checkedAt).toLocaleDateString()}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Not recorded</span>
        )}
      </div>
      {rows.map((f, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="checkbox" checked={f.pass} disabled={locked} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, pass: e.target.checked } : r)))} className="h-4 w-4" aria-label={`${f.fact}: passes`} />
          <span className={f.pass ? "" : "text-rose-700"}>{f.fact}</span>
          {f.evidenceUrl && safeHref(f.evidenceUrl) ? (
            <a href={safeHref(f.evidenceUrl)!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              evidence <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            f.pass && <span className="text-xs text-rose-700">no evidence URL</span>
          )}
          {f.note && <span className="text-xs text-muted-foreground">{f.note}</span>}
          {!locked && (
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              remove
            </button>
          )}
        </div>
      ))}
      {!locked && (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="A fact in the release (name, address, year, claim…)" className="max-w-xs" />
          <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Evidence URL: where you checked it" className="max-w-xs" aria-label="Evidence URL" />
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input type="checkbox" checked={pass} onChange={(e) => setPass(e.target.checked)} className="h-3.5 w-3.5" /> passes
          </label>
          <Button
            variant="outline"
            size="sm"
            disabled={!draft.trim() || !evidenceOk}
            title={evidenceOk ? undefined : "A passing fact needs an http(s) evidence URL."}
            onClick={() => {
              setRows([...rows, { fact: draft.trim(), pass, ...(evidence.trim() ? { evidenceUrl: evidence.trim() } : {}) }]);
              setDraft("");
              setEvidence("");
            }}
          >
            Add fact
          </Button>
          <Button size="sm" disabled={!rows.length} onClick={() => recordFactCheck(release.id, rows).then(() => onError(null)).catch((e) => onError(String(e?.message ?? e)))}>
            Save fact check
          </Button>
        </div>
      )}
    </div>
  );
}

function Distribution({ release, onError }: { release: PrRelease; onError: (m: string | null) => void }) {
  const d = release.distribution;
  const [service, setService] = React.useState(d?.service ?? "");
  const [cost, setCost] = React.useState(d?.cost == null ? "" : String(d.cost));
  const [sentAt, setSentAt] = React.useState(d?.sentAt ?? "");
  const dirty = service !== (d?.service ?? "") || cost !== (d?.cost == null ? "" : String(d.cost)) || sentAt !== (d?.sentAt ?? "");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1">
        {label("Distribution service")}
        <Input value={service} onChange={(e) => setService(e.target.value)} placeholder="EIN Presswire" className="w-44" />
      </label>
      <label className="flex flex-col gap-1">
        {label("Cost")}
        <Input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" className="w-24" />
      </label>
      <label className="flex flex-col gap-1">
        {label("Sent")}
        <Input type="date" value={sentAt} onChange={(e) => setSentAt(e.target.value)} className="w-40" />
      </label>
      {dirty && (
        <Button
          variant="outline"
          onClick={() =>
            saveRelease(release.id, { distribution: { ...(service.trim() ? { service: service.trim() } : {}), ...(cost.trim() && Number.isFinite(Number(cost)) ? { cost: Number(cost), currency: d?.currency ?? "USD" } : {}), ...(sentAt ? { sentAt } : {}) } as NonNullable<PrRelease["distribution"]> })
              .then(() => onError(null))
              .catch((e) => onError(String(e?.message ?? e)))
          }
        >
          Save
        </Button>
      )}
    </div>
  );
}

function Placements({ release, report }: { release: PrRelease; report: ReturnType<typeof monthSyndicationReport> }) {
  const s = report.summary;
  const [text, setText] = React.useState("");
  const [organic, setOrganic] = React.useState(false);
  const [publishedAt, setPublishedAt] = React.useState("");
  const [note, setNote] = React.useState<string | null>(null);
  const canAdd = release.status !== "draft" && release.status !== "superseded";
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4 shadow-soft">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h3 className="text-sm font-semibold">Where it was published</h3>
        <span className="text-sm">
          <b>{s.totalPlacements}</b> placements · <b>{s.live}</b> live · <b>{s.independentSources}</b> independent {s.independentSources === 1 ? "source" : "sources"}
          {s.independentLive !== s.independentSources ? ` (${s.independentLive} with a live link)` : ""}
          {s.liveUnverified ? ` · ${s.liveUnverified} can't be verified` : ""}
        </span>
      </div>
      {s.warnings.map((w) => (
        <p key={w} className="text-xs text-amber-700">
          {w}
        </p>
      ))}
      {s.unreliableHosts.length > 0 && <p className="text-xs text-amber-700">These hosts answer 200 to pages that don't exist, so nothing on them counts as live: {s.unreliableHosts.join(", ")}.</p>}

      {report.rows.length > 0 && (
        <ul className="space-y-2 md:hidden" aria-label="Placements">
          {report.rows.map((r) => {
            const st = STATE_LABEL[r.state] ?? STATE_LABEL.unchecked;
            const href = safeHref(r.url);
            const dash = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "—" : v);
            return (
              <li key={r.id} className="rounded-md border bg-background p-2.5 text-sm">
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-primary hover:underline">
                    <span className="truncate">{r.url.replace(/^https?:\/\//, "")}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="break-all">{r.url}</span>
                )}
                <div className={cn("mt-0.5 text-sm", st.tone)}>
                  {st.text}
                  {r.lostAt ? <span className="text-xs"> · lost {new Date(r.lostAt).toLocaleDateString()}</span> : null}
                </div>
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                  <dt className="text-muted-foreground">HTTP</dt>
                  <dd>{dash(r.statusCode)}</dd>
                  <dt className="text-muted-foreground">Link</dt>
                  <dd className="min-w-0 break-words">{r.state === "live" || r.state === "live-unverified" ? `${r.rel ?? "link"}${r.anchor ? ` · “${r.anchor}”` : ""}` : "—"}</dd>
                  <dt className="text-muted-foreground">Target</dt>
                  <dd className="min-w-0 break-all">{r.target ? r.target.replace(/^https?:\/\//, "") : "—"}</dd>
                  <dt className="text-muted-foreground">Control test</dt>
                  <dd className={cn(r.control === "soft-200" || r.control === "soft-redirect" ? "text-amber-700" : "text-muted-foreground")}>{r.control ? CONTROL_LABEL[r.control] : "not run"}</dd>
                  <dt className="text-muted-foreground">Indexed</dt>
                  <dd className={cn(r.indexed === "indexed" ? "text-emerald-700" : "text-muted-foreground")}>{r.indexed}</dd>
                  <dt className="text-muted-foreground">First seen</dt>
                  <dd>{r.firstSeenAt ? new Date(r.firstSeenAt).toLocaleDateString() : "—"}</dd>
                  <dt className="text-muted-foreground">Last checked</dt>
                  <dd>{r.lastCheckedAt ? new Date(r.lastCheckedAt).toLocaleDateString() : "—"}</dd>
                  <dt className="text-muted-foreground">Network</dt>
                  <dd>{r.networkSize > 1 ? `${r.networkSize} in one network` : "independent"}</dd>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
      {report.rows.length > 0 && (
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[64rem] text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Page</th>
                <th className="pr-3 font-medium">Status</th>
                <th className="pr-3 font-medium">HTTP</th>
                <th className="pr-3 font-medium">Link</th>
                <th className="pr-3 font-medium">Target</th>
                <th className="pr-3 font-medium">Control test</th>
                <th className="pr-3 font-medium">Indexed</th>
                <th className="pr-3 font-medium">First seen</th>
                <th className="pr-3 font-medium">Last checked</th>
                <th className="font-medium">Network</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => {
                const st = STATE_LABEL[r.state] ?? STATE_LABEL.unchecked;
                const href = safeHref(r.url);
                return (
                  <tr key={r.id} className="border-t align-top">
                    <td className="max-w-[20rem] py-1.5 pr-3">
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-primary hover:underline">
                          <span className="truncate">{r.url.replace(/^https?:\/\//, "")}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        r.url
                      )}
                    </td>
                    <td className={cn("pr-3", st.tone)}>
                      {st.text}
                      {r.lostAt ? <div className="text-xs">lost {new Date(r.lostAt).toLocaleDateString()}</div> : null}
                    </td>
                    <td className="pr-3 text-xs">{r.statusCode ?? "—"}</td>
                    <td className="pr-3 text-xs">{r.state === "live" || r.state === "live-unverified" ? `${r.rel ?? "link"}${r.anchor ? ` · “${r.anchor}”` : ""}` : "—"}</td>
                    <td className="max-w-[12rem] truncate pr-3 text-xs" title={r.target ?? undefined}>{r.target ? r.target.replace(/^https?:\/\//, "") : "—"}</td>
                    <td className={cn("pr-3 text-xs", r.control === "soft-200" || r.control === "soft-redirect" ? "text-amber-700" : "text-muted-foreground")}>{r.control ? CONTROL_LABEL[r.control] : "not run"}</td>
                    <td className={cn("pr-3 text-xs", r.indexed === "indexed" ? "text-emerald-700" : "text-muted-foreground")}>{r.indexed}</td>
                    <td className="pr-3 text-xs text-muted-foreground">{r.firstSeenAt ? new Date(r.firstSeenAt).toLocaleDateString() : "—"}</td>
                    <td className="pr-3 text-xs text-muted-foreground">{r.lastCheckedAt ? new Date(r.lastCheckedAt).toLocaleDateString() : "—"}</td>
                    <td className="text-xs text-muted-foreground">{r.networkSize > 1 ? `${r.networkSize} in one network` : "independent"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canAdd ? (
        <div className="space-y-2 border-t pt-3">
          {label("Add URLs (one per line)")}
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className={field} placeholder="https://news-site.example/story" />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Picked up on its own, not distributed by the release's service">
              <input type="checkbox" checked={organic} onChange={(e) => setOrganic(e.target.checked)} className="h-3.5 w-3.5" /> Organic pickup (not through {release.distribution?.service || "the distribution service"})
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Published <Input type="date" value={publishedAt} onChange={(e) => setPublishedAt(e.target.value)} className="h-8 w-40" />
            </label>
            <Button
              size="sm"
              disabled={!text.trim()}
              onClick={() =>
                addPlacements(release, text, { organic, publishedAt: publishedAt || undefined })
                  .then((r) => {
                    setNote(`Recorded ${r.added} URL${r.added === 1 ? "" : "s"}${r.existing ? `, ${r.existing} already there` : ""}${r.rejected.length ? `, ${r.rejected.length} not web addresses` : ""}. Not checked yet: ask Claude to run add_syndication_urls for the control test and link check.${r.noPartner ? " No distribution partner is recorded and these aren't marked organic, so they count as ONE source until you say where they came from." : ""}`);
                    setText("");
                  })
                  .catch((e) => setNote(String(e?.message ?? e)))
              }
            >
              Record
            </Button>
          </div>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Placements attach to an approved, sent or published version.</p>
      )}
    </div>
  );
}
