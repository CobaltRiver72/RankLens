// ---------------------------------------------------------------------------
// The client record — the page you open to remember who this is.
//
// Five tabs over one Project row: the business, the owner, the services they
// sell, the profile inventory, and the intake answers. Four of them are the
// operator's working record and are editable. The fifth is not: it holds what
// the client themself said, and it is shown rather than edited.
//
// The import button takes either file the app knows — a records file keyed by
// domain, or an intake export keyed by client name. They behave differently
// enough that the panel says which one it is looking at rather than offering
// one description of both: the records importer fills blanks only and never
// overwrites, and the intake importer replaces an answer outright when the
// text differs. Telling an operator "fills blanks only" while replacing
// testimony is the copy that would make somebody comfortable clicking.
// ---------------------------------------------------------------------------

import * as React from "react";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { MatchedDomain } from "@/views/client/MatchedDomain";
import * as Tabs from "@radix-ui/react-tabs";
import { useLiveQuery } from "dexie-react-hooks";
import { Building2, Plus, Trash2, ListChecks, Upload, Check } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { WEEKDAYS, type BusinessFacts, type BusinessKind, type OwnerIdentity } from "@/lib/client/types";
import { changedKeys, mergeChanges, readCoordinate, readMiles, setDayHours } from "@/lib/client/form";
import {
  PROFILE_OWNER_LABEL,
  PROFILE_STATUS_LABEL,
  profileEntryId,
  platformKeyOf,
  seedProfiles,
  upsertProfile,
  addProfile,
  deleteProfile,
  PROFILE_SEED,
  type ProfileEntry,
  type ProfileOwner,
  type ProfileStatus,
} from "@/lib/client/profiles";
import { importClientRecords, parseClientImport } from "@/lib/client/import";
import { Services } from "@/views/client/Services";
import { StartDate } from "@/views/client/StartDate";
import { Location } from "@/views/client/Location";
import { KeywordLocationSetting } from "@/views/client/KeywordLocation";
import { Intake } from "@/views/client/Intake";
import { FillFromIntake } from "@/views/client/FillFromIntake";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import {
  importIntake,
  attachIntakeClient,
  validateIntakeFile,
  projectLabel,
  type IntakeImportOutcome,
} from "@/lib/client/intake";

const KINDS: { v: BusinessKind; label: string }[] = [
  { v: "window-tint", label: "Window tint" },
  { v: "auto-detailing", label: "Auto detailing" },
  { v: "ppf", label: "PPF / wraps" },
  { v: "auto-body", label: "Auto body" },
  { v: "car-wash", label: "Car wash" },
  { v: "auto-repair", label: "Auto repair" },
  { v: "other", label: "Other" },
];

type Tab = "business" | "location" | "owner" | "services" | "profiles" | "intake";

/**
 * An edit in progress, and what it is an edit OF.
 *
 * `pid` because this view stays mounted across a client switch: after "Leave
 * without saving?" the old draft stayed on screen under the next client's
 * name, and Save wrote client A's business and owner onto client B. `base`
 * because Save writes only what the operator changed from it (mergeChanges),
 * so anything else that landed while the form was open is kept.
 */
interface Draft {
  pid: string;
  base: { business: BusinessFacts; owner: OwnerIdentity };
  business: BusinessFacts;
  owner: OwnerIdentity;
}

export function Client() {
  const { projectId, registerNavGuard } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const profiles =
    useLiveQuery(
      () => (projectId ? db.profileEntry.where("projectId").equals(projectId).toArray() : []),
      [projectId],
    ) ?? [];
  const intakeCount =
    useLiveQuery(
      () => (projectId ? db.intakeAnswer.where("projectId").equals(projectId).count() : 0),
      [projectId],
    ) ?? 0;
  const [tab, setTab] = useScreenTab<Tab>("business", ["business", "location", "owner", "services", "profiles", "intake"]);

  /**
   * Edits live in a DRAFT until Save.
   *
   * The form used to commit every field on blur, which meant there was nothing
   * to save and no way to tell whether a change had landed — you had to trust
   * it. A draft costs one explicit click and buys an answer to "did that
   * stick", plus something for the leave-guard below to protect.
   */
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const saved = React.useMemo(
    () => ({ business: project?.business ?? {}, owner: project?.owner ?? {} }),
    [project?.business, project?.owner],
  );
  // A draft for another client is not this client's draft, whatever the state
  // variable still holds.
  const mine = draft && draft.pid === projectId ? draft : null;
  // What is shown is what Save will write: the record as it is now, with the
  // operator's own changes on top.
  const current = React.useMemo(
    () =>
      mine
        ? {
            business: mergeChanges(saved.business, mine.base.business, mine.business),
            owner: mergeChanges(saved.owner, mine.base.owner, mine.owner),
          }
        : saved,
    [mine, saved],
  );
  const dirty =
    !!mine &&
    (changedKeys(mine.base.business, mine.business).length > 0 || changedKeys(mine.base.owner, mine.owner).length > 0);
  const [justSaved, setJustSaved] = React.useState(false);
  // A Save that failed (storage full, the database closed) used to show nothing: the bar still said "Unsaved changes".
  const [saveError, setSaveError] = React.useState<string | null>(null);
  /**
   * Bumped whenever the draft is thrown away, and used to key the forms.
   *
   * A few fields are uncontrolled (the bio textarea, the comma-separated
   * lists) because re-rendering them on every keystroke is worse than the
   * alternative. Uncontrolled means Discard would clear the draft while the
   * boxes still showed the abandoned text — so the forms are remounted instead.
   */
  const [formKey, setFormKey] = React.useState(0);
  const discard = React.useCallback(() => {
    setDraft(null);
    setFormKey((n) => n + 1);
  }, []);

  // The draft this edit continues, or a new one started from the record as
  // shown — never one left over from another client.
  const startFrom = (d: Draft | null): Draft | null =>
    d && d.pid === project?.id
      ? d
      : project
        ? { pid: project.id, base: saved, business: saved.business, owner: saved.owner }
        : null;
  const editBusiness = (patch: Partial<BusinessFacts>) =>
    setDraft((d) => {
      const cur = startFrom(d);
      return cur && { ...cur, business: { ...cur.business, ...patch } };
    });
  const editOwner = (patch: Partial<OwnerIdentity>) =>
    setDraft((d) => {
      const cur = startFrom(d);
      return cur && { ...cur, owner: { ...cur.owner, ...patch } };
    });

  // Switching client IS leaving the form — the nav guard has already asked —
  // so the draft goes, and the forms remount so their uncontrolled boxes stop
  // showing the last client's text.
  React.useEffect(() => {
    setDraft(null);
    setFormKey((n) => n + 1);
  }, [projectId]);

  const save = React.useCallback(async () => {
    if (!project || !draft || draft.pid !== project.id) return;
    const d = draft;
    setSaveError(null);
    // Only the fields the operator changed, laid onto a fresh read. Writing
    // the draft whole put back the record as it was when editing began, over
    // whatever else had landed since.
    try {
      await db.transaction("rw", db.project, async () => {
        const fresh = await db.project.get(d.pid);
        if (!fresh) throw new Error("this client is no longer here");
        await db.project.update(d.pid, {
          business: mergeChanges(fresh.business ?? {}, d.base.business, d.business),
          owner: mergeChanges(fresh.owner ?? {}, d.base.owner, d.owner),
          updatedAt: Date.now(),
        });
      });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      return;
    }
    setDraft(null);
    setFormKey((n) => n + 1);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  }, [project, draft]);

  // Sidebar clicks and client switches ask before throwing the edits away.
  React.useEffect(() => {
    if (!dirty) return;
    return registerNavGuard(() =>
      window.confirm("You have unsaved changes on this client. Leave without saving?"),
    );
  }, [dirty, registerNavGuard]);

  // And so does closing or reloading the tab.
  React.useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // `project.id !== projectId` is the live query's previous answer, which it
  // keeps returning until the new one arrives. Rendering it would put one
  // client's record — editable — under another client's name for a frame.
  if (!projectId || !project || project.id !== projectId) return null;

  const hasFacts = !!project.business && Object.keys(project.business).length > 0;
  const empty = !hasFacts && profiles.length === 0;


  return (
    <ScrollView>
      <PageHeader
        title="Client"
        subtitle="Who this business is, who runs it, and which profiles they hold — the record every other view refers to."
        actions={
          <span className="flex flex-wrap items-center justify-end gap-2">
            {/* Only worth offering once there is something to read. The button
                is the answer to "the answers imported and nothing happened". */}
            {project && intakeCount > 0 && (
              <FillFromIntake
                projectId={project.id}
                // The form edits a draft and replaces the whole business and
                // owner objects on Save, so a fill made mid-edit would be
                // overwritten by it. Same reason the per-answer carry waits.
                disabled={dirty}
              />
            )}
            <ImportButton />
          </span>
        }
      />

      {empty && (
        /* A prompt, not a gate. Hiding the form until a button is clicked meant
           a client whose record arrived by import still looked empty, and the
           only way to see the fields was to create a record by hand first. */
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed bg-card/50 px-3 py-2">
          <span className="text-sm text-muted-foreground">
            Nothing recorded for this client yet — fill the fields below, or start from the defaults.
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                editBusiness({
                  gmbName: project.name,
                  website: project.client ? `https://${project.client.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : undefined,
                  addressCountry: "US",
                })
              }
            >
              <Building2 className="h-4 w-4" /> Prefill from project
            </Button>
            <Button size="sm" variant="outline" onClick={() => void seedProfiles(project.id).then(() => setTab("profiles"))}>
              <ListChecks className="h-4 w-4" /> Seed {PROFILE_SEED.length} profiles
            </Button>
          </span>
        </div>
      )}

      {/* Sticky so Save is reachable from anywhere in a long form, and so the
          dirty state is never off-screen while you are editing. */}
      {(tab === "business" || tab === "owner") && (
        <div
          className={cn(
            "sticky top-0 z-20 -mx-1 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 backdrop-blur",
            dirty ? "border-amber-300 bg-amber-50/90" : "bg-card/90",
          )}
        >
          <span className={cn("text-xs", saveError && dirty ? "text-red-700" : "text-muted-foreground")}>
            {saveError && dirty
              ? `Not saved: ${saveError}. Your changes are still here; try Save again.`
              : dirty
              ? "Unsaved changes — nothing is stored until you save."
              : justSaved
                ? "Saved."
                : "All changes saved."}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" disabled={!dirty} onClick={discard}>
              Discard
            </Button>
            <Button size="sm" disabled={!dirty} onClick={() => void save()}>
              <Check className="h-4 w-4" /> Save
            </Button>
          </span>
        </div>
      )}

      <Tabs.Root
        value={tab}
        onValueChange={(v) => {
          // Leaving Business/Owner for another tab unmounts the form, so the
          // draft has to be settled here too, not only on app navigation.
          if (
            dirty &&
            !window.confirm("You have unsaved changes on this client. Leave without saving?")
          )
            return;
          if (dirty) discard();
          setTab(v as Tab);
        }}
      >
          <Tabs.List className={cn(tabsListClass, "mb-3")}>
            {([
              ["business", "Business"],
              ["location", project.homePoint?.confirmedAt ? "Location" : "Location · confirm"],
              ["owner", "Owner"],
              ["services", "Services"],
              ["profiles", `Profiles (${profiles.length})`],
              ["intake", intakeCount > 0 ? `Intake (${intakeCount})` : "Intake"],
            ] as const).map(([k, label]) => (
              <Tabs.Trigger key={k} value={k} className={tabsTriggerClass}>
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>

          <Tabs.Content value="business" className="outline-none">
            <StartDate project={project} />
            <MatchedDomain project={project} />
            <BusinessForm key={formKey} b={current.business} onPatch={editBusiness} matchedDomain={projectDomain(project)} />
          </Tabs.Content>

          <Tabs.Content value="location" className="space-y-4 outline-none">
            <Location project={project} />
            <KeywordLocationSetting project={project} />
          </Tabs.Content>

          <Tabs.Content value="owner" className="outline-none">
            <OwnerForm key={formKey} o={current.owner} onPatch={editOwner} />
          </Tabs.Content>

          <Tabs.Content value="services" className="outline-none">
            <Services projectId={project.id} />
          </Tabs.Content>

          <Tabs.Content value="profiles" className="outline-none">
            <ProfilesTab projectId={project.id} entries={profiles} />
          </Tabs.Content>

          <Tabs.Content value="intake" className="outline-none">
            {/* The carry writes straight to the project row, while this page
                edits a DRAFT copy of it and replaces the whole business and
                owner objects on Save. So a carry made while an edit is pending
                would be overwritten the moment the operator pressed Save — and
                the answer would still be ticked and stamped with where it went,
                claiming a value that is no longer there. The carry is refused
                until the draft is settled, rather than racing it. */}
            <Intake projectId={project.id} formDirty={dirty} />
          </Tabs.Content>
      </Tabs.Root>
    </ScrollView>
  );
}

/**
 * Load a records file for ALL clients at once.
 *
 * Fill-only and matched by domain, so it can be re-run whenever a fresh file
 * arrives: it tops up what is blank and leaves everything you have typed alone.
 */
function ImportButton() {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  // Clients in an intake file that landed on no project. Held here, with their
  // answers, so they can be attached by hand — a real export named a client
  // something the record calls something else, and telling the operator to
  // "create the client and re-import" leaves 25 answers on the floor until
  // they do. Tracked BY INDEX, not by slug: the slug comes straight out of the
  // file and is neither required nor unique, so two slugless clients keyed by
  // slug shared one React key and attaching either removed both cards.
  const [orphans, setOrphans] = React.useState<
    { id: number; u: IntakeImportOutcome["unmatched"][number] }[]
  >([]);
  const [intakeFile, setIntakeFile] = React.useState(false);

  async function run(raw: string) {
    setBusy(true);
    setNote("");
    setOrphans([]);
    try {
      // An intake export announces itself, so the one button takes either file
      // rather than making the operator remember which importer a file is for.
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = undefined; // not JSON at all — the record importer says so better
      }
      if ((parsed as { format?: string } | undefined)?.format === "ranklens-intake-v1") {
        setIntakeFile(true);
        // Validated in full before a single row is written. A duplicate field
        // id would collapse two answers onto one primary key and report both
        // as saved; a non-string answer is not something this table can
        // promise to keep byte for byte. Both refuse the file rather than
        // coercing it.
        const checked = validateIntakeFile(parsed);
        if ("errors" in checked) {
          setNote(`Nothing imported. ${checked.errors.join(" ")}`);
          return;
        }
        const r = await importIntake(checked.file);
        const bits = [
          `${r.totalAnswers} answer(s) in the file`,
          ...r.matched.map(
            (m) =>
              `${m.project}: ${m.added} new, ${m.updated} changed, ${m.unchanged} already the same` +
              (m.replacedClient
                ? ` — WARNING: removed ${m.displaced ?? 0} answer(s) previously filed as ${m.replacedClient}`
                : ""),
          ),
          ...r.unmatched
            .filter((u) => u.reason !== "no-project")
            .map((u) =>
              u.reason === "ambiguous"
                ? `${u.name}: NOT imported — ${u.candidates?.length ?? 0} clients match that name (${(u.candidates ?? []).join(", ")}). Pick one below.`
                : u.reason === "project-held"
                  ? `${u.name}: NOT imported — ${u.candidates?.[0] ?? "that client"} already holds answers filed as ${u.heldBy}, and importing would delete them. Attach it below if these replace them.`
                  : `${u.name}: NOT imported — another client in this file already claimed that project. Pick a different one below.`,
            ),
        ];
        setOrphans(r.unmatched.map((u, i) => ({ id: i, u })));
        setNote(bits.join(" · "));
        setText("");
        return;
      }
      setIntakeFile(false);

      const records = parseClientImport(raw);
      if (records.length === 0) throw new Error("No records with a `domain` field in that file.");
      const r = await importClientRecords(records);
      const bits = [`${r.matched} of ${records.length} matched`];
      if (r.factsFilled) bits.push(`${r.factsFilled} field(s) filled`);
      if (r.profilesAdded) bits.push(`${r.profilesAdded} profile(s) added`);
      if (r.profilesFilled) bits.push(`${r.profilesFilled} URL(s) filled`);
      // Named in full, not truncated: a record that missed is the whole reason
      // a client still looks empty afterwards, and "…" hides exactly that.
      if (r.matchedByName.length)
        bits.push(
          `matched by NAME (check these): ${r.matchedByName.map((m) => `${m.domain} → ${m.project}`).join(", ")}`,
        );
      if (r.unmatched.length) bits.push(`no project for: ${r.unmatched.join(", ")}`);
      if (r.unmatched.length && r.projectsWithoutDomain.length)
        bits.push(`projects with no domain set: ${r.projectsWithoutDomain.join(", ")}`);
      // Named in full, like the misses: a value refused for its shape is a
      // field that still looks empty afterwards, and this is the only place
      // that says why.
      if (r.rejected.length) bits.push(`NOT written, wrong shape: ${r.rejected.join(", ")}`);
      setNote(bits.join(" · "));
      setText("");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Upload className="h-4 w-4" /> Import records
      </Button>
    );
  }

  return (
    <div className="w-full max-w-xl space-y-2 rounded-lg border bg-card p-3 text-left">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium">
          Import {intakeFile ? "intake answers" : "client records"} (JSON)
        </p>
        <input
          type="file"
          accept="application/json,.json"
          className="text-xs"
          onChange={(e) => {
            const f = e.target.files?.[0];
            // Cleared, or choosing the same file again — the usual move after
            // fixing it — fires no change event and imports nothing.
            e.target.value = "";
            if (f) void f.text().then(run);
          }}
        />
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        spellCheck={false}
        placeholder='…or paste it here: [{"domain":"example.com","business":{…},"owner":{…},"profiles":[…]}]'
        className="w-full resize-y rounded-md border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:ring-1 focus:ring-ring"
      />
      {orphans.map(({ id, u }) => (
        <AttachOrphan
          key={id}
          orphan={u}
          onDone={(projectName, counts) => {
            setOrphans((prev) => prev.filter((o) => o.id !== id));
            setNote(
              (n) =>
                `${n} · ${projectName}: ${counts.added} new, ${counts.updated} changed, ${counts.unchanged} already the same` +
                (counts.replacedClient
                  ? ` — WARNING: removed ${counts.displaced ?? 0} answer(s) previously filed as ${counts.replacedClient}`
                  : ""),
            );
          }}
        />
      ))}

      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">{note}</span>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>
          <Button size="sm" disabled={busy || !text.trim()} onClick={() => void run(text)}>
            Import
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {intakeFile
          ? "Intake file. Matched by client name, not by domain, and an answer whose text has changed is REPLACED — your note is kept, its tick is cleared because it was about the old words. A client already holding someone else's answers is not written until you attach it below."
          : "Records file. Matched by domain. Fills blanks only — anything already typed here wins."}
      </p>
    </div>
  );
}

/**
 * One intake client that landed on no project, and the operator's answer to it.
 *
 * Deliberately NOT a "create the project for me" button. A project carries
 * rank history, a crawl, a game plan and a domain, and an import that conjures
 * one leaves a half-built client behind that looks real everywhere else in the
 * app. Picking an existing one is the safe half of the job; the other half
 * belongs on the Clients page where projects are made.
 *
 * It names which projects ALREADY hold somebody's answers, and asks twice
 * before writing onto one. The primary key is `${projectId}|${fieldId}` and a
 * field id belongs to the FORM, not the client — so attaching a second client
 * to an occupied project collides on every single row, not a stray few. One
 * click used to replace a whole record and report it as "0 new, 55 changed",
 * which reads like a routine correction.
 */
function AttachOrphan({
  orphan,
  onDone,
}: {
  orphan: IntakeImportOutcome["unmatched"][number];
  onDone: (
    projectName: string,
    counts: {
      added: number;
      updated: number;
      unchanged: number;
      replacedClient?: string;
      displaced?: number;
    },
  ) => void;
}) {
  const projects = useLiveQuery(() => db.project.toArray(), []) ?? [];
  // Who already occupies each project, so the dropdown can say so before the
  // click rather than the report saying so after it.
  // Which projects already hold somebody's answers. Read ONCE over the whole
  // table rather than per project: the per-project version was an N+1 scan,
  // and until it landed the destructive-replace warning below was simply
  // absent — the operator got the gentle "Write 25 answers?" confirm on a
  // click that would delete another client's record.
  const occupants = useLiveQuery(async () => {
    const rows = await db.intakeAnswer.toArray();
    const m = new Map<string, { slug: string; answers: number }>();
    for (const r of rows) {
      const e = m.get(r.projectId) ?? { slug: r.clientSlug, answers: 0 };
      e.answers += 1;
      m.set(r.projectId, e);
    }
    return m;
  }, []);

  // A client held back because its project already holds other answers starts
  // on THAT project, so the choice on screen is the one being asked about —
  // and the replace confirmation below names whose answers would go.
  const [pick, setPick] = React.useState(orphan.projectId ?? "");
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);

  const target = projects.find((p) => p.id === pick);
  const occupied = pick ? occupants?.get(pick) : undefined;
  const clash = !!occupied && occupied.slug !== orphan.slug;
  // Until the occupancy scan has answered, we do not know whether this click
  // replaces a record. Not knowing is not the same as knowing it is safe.
  const unknownYet = !occupants;

  async function attach() {
    if (!target) return;
    setBusy(true);
    try {
      const counts = await attachIntakeClient(target.id, orphan.client);
      onDone(projectLabel(target), counts);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const why =
    orphan.reason === "ambiguous"
      ? `matches ${orphan.candidates?.length ?? 0} clients at once (${(orphan.candidates ?? []).join(", ")}), so nothing was written`
      : orphan.reason === "project-taken"
        ? "resolves to a client another entry in this file already claimed, so nothing was written"
        : orphan.reason === "project-held"
          ? `matched ${orphan.candidates?.[0] ?? "a client"}, which already holds answers filed as ${orphan.heldBy}, so nothing was written`
          : "matched no client";

  return (
    <div className="space-y-1 rounded-md border border-dashed bg-muted/30 px-2 py-1.5">
      <p className="text-xs">
        <span className="font-medium">{orphan.name || orphan.slug || "(unnamed client)"}</span>{" "}
        <span className="text-muted-foreground">
          ({orphan.answers} answers) {why}. Pick the client it belongs to, or add the client first and
          import again.
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={pick}
          onChange={(e) => {
            setPick(e.target.value);
            setConfirming(false);
          }}
          className="h-8 rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Choose a client…</option>
          {projects.map((p) => {
            const held = occupants?.get(p.id);
            return (
              <option key={p.id} value={p.id}>
                {projectLabel(p)}
                {held ? ` — already holds ${held.answers} answers from ${held.slug}` : ""}
              </option>
            );
          })}
        </select>
        {confirming ? (
          <>
            <span className="text-xs text-destructive">
              {clash
                ? `This DELETES the ${occupied!.answers} answers already filed as ${occupied!.slug} and puts these in their place. Sure?`
                : `Write ${orphan.answers} answers to ${target ? projectLabel(target) : ""}?`}
            </span>
            <Button size="sm" variant={clash ? "destructive" : "default"} disabled={busy} onClick={() => void attach()}>
              {clash ? "Replace" : "Attach"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={!pick || busy || unknownYet}
            title={unknownYet ? "Checking which clients already hold answers…" : undefined}
            onClick={() => setConfirming(true)}
          >
            Attach {orphan.answers} answers
          </Button>
        )}
      </div>
    </div>
  );
}

// --- forms ------------------------------------------------------------------

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Commits on blur, not on every keystroke — one Dexie write per edit, not per letter. */
function TextField({
  label,
  value,
  onCommit,
  accept,
  placeholder,
  hint,
  type,
}: {
  label: string;
  value: string | number | undefined;
  onCommit: (v: string) => void;
  /** When given, text it rejects is not committed: the box goes back to the
   *  stored value and says so, rather than storing something unreadable. */
  accept?: (v: string) => boolean;
  placeholder?: string;
  hint?: string;
  type?: string;
}) {
  const [draft, setDraft] = React.useState(value === undefined ? "" : String(value));
  const [refused, setRefused] = React.useState(false);
  React.useEffect(() => setDraft(value === undefined ? "" : String(value)), [value]);
  return (
    <Field label={label} hint={refused ? `Not understood, so the previous value was kept. ${hint ?? ""}`.trim() : hint}>
      <Input
        type={type}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const v = draft.trim();
          if (accept && !accept(v)) {
            setRefused(true);
            setDraft(value === undefined ? "" : String(value));
            return;
          }
          setRefused(false);
          onCommit(v);
        }}
      />
    </Field>
  );
}

function BusinessForm({ b, onPatch, matchedDomain }: { b: BusinessFacts; onPatch: (p: Partial<BusinessFacts>) => void; matchedDomain?: string }) {
  const typed = normalizeDomain(b.website);
  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">Identity</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="GMB name" value={b.gmbName} onCommit={(v) => onPatch({ gmbName: v || undefined })} hint="What Google shows on the Business Profile." />
        <TextField label="Legal name" value={b.legalName} onCommit={(v) => onPatch({ legalName: v || undefined })} hint="The registered entity, with Ltd/LLC." />
        <Field label="Type of business">
          <select
            value={b.businessKind ?? ""}
            onChange={(e) => onPatch({ businessKind: (e.target.value || undefined) as BusinessKind })}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            <option value="">—</option>
            {KINDS.map((k) => (
              <option key={k.v} value={k.v}>{k.label}</option>
            ))}
          </select>
        </Field>
        <TextField
          label="Website"
          value={b.website}
          onCommit={(v) => onPatch({ website: v || undefined })}
          // Anything that is not a web address is refused and the box goes back, rather than saving text no page can use.
          accept={(v) => !v.trim() || !!normalizeDomain(v)}
          placeholder="https://example.com"
          // The website is shown on schema and reports; every check, rank and link match uses the DOMAIN below, which this box does not change.
          hint={matchedDomain && typed && typed !== matchedDomain ? `RankLens still matches this client on ${matchedDomain}. Changing this box doesn't change that: use Matched domain above.` : undefined}
        />
      </div>

      <h3 className="pt-1 text-sm font-semibold">Contact</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Phone" value={b.telephone} onCommit={(v) => onPatch({ telephone: v || undefined })} placeholder="+13035551234" hint="E.164 travels best." />
        <TextField label="Email" value={b.email} onCommit={(v) => onPatch({ email: v || undefined })} />
        <TextField label="Price range" value={b.priceRange} onCommit={(v) => onPatch({ priceRange: v || undefined })} placeholder="$$" />
        <TextField label="Logo URL" value={b.logoUrl} onCommit={(v) => onPatch({ logoUrl: v || undefined })} />
      </div>

      <Field
        label="Disambiguating description"
        hint="The sentence that tells this business apart from every other with a similar name. Subject first: “X Ltd offers A, B and C in Town, State, owned by N.”"
      >
        <textarea
          defaultValue={b.disambiguatingDescription ?? ""}
          onBlur={(e) => onPatch({ disambiguatingDescription: e.target.value.trim() || undefined })}
          rows={2}
          className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
        />
      </Field>

      <TextField
        label="Service radius (miles)"
        value={b.serviceRadiusM ? String(Math.round(b.serviceRadiusM / 1609.344)) : ""}
        // One number. "25-30" used to lose its dash and become 2,530 miles.
        accept={(v) => readMiles(v).kind !== "unreadable"}
        onCommit={(v) => {
          const r = readMiles(v);
          onPatch({ serviceRadiusM: r.kind === "metres" ? r.value : undefined });
        }}
        placeholder="23"
        hint="How far they will travel. Published alongside the named cities, not instead of them — where they are known to work and how far they will go are two different claims. Needs the coordinates set."
      />

      <h3 className="pt-1 text-sm font-semibold">Address</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Street" value={b.streetAddress} onCommit={(v) => onPatch({ streetAddress: v || undefined })} />
        <TextField label="Suite / unit" value={b.addressLine2} onCommit={(v) => onPatch({ addressLine2: v || undefined })} />
        <TextField label="City" value={b.addressLocality} onCommit={(v) => onPatch({ addressLocality: v || undefined })} />
        <TextField label="State" value={b.addressRegion} onCommit={(v) => onPatch({ addressRegion: v || undefined })} />
        <TextField label="ZIP" value={b.postalCode} onCommit={(v) => onPatch({ postalCode: v || undefined })} />
        <TextField label="Country" value={b.addressCountry} onCommit={(v) => onPatch({ addressCountry: v || undefined })} placeholder="US" />
        {/* Read, not Number()'d: a pasted "32.93, -97.25" was stored as NaN
            and published as "latitude": null. The pair Google Maps copies
            fills both boxes from either one. */}
        <TextField
          label="Latitude"
          value={b.latitude}
          accept={(v) => readCoordinate(v, 90).kind !== "unreadable"}
          onCommit={(v) => {
            const r = readCoordinate(v, 90);
            if (r.kind === "pair") onPatch({ latitude: r.latitude, longitude: r.longitude });
            else onPatch({ latitude: r.kind === "one" ? r.value : undefined });
          }}
          hint="5+ decimals, or paste the “lat, lng” pair Google Maps copies"
        />
        <TextField
          label="Longitude"
          value={b.longitude}
          accept={(v) => readCoordinate(v, 180).kind !== "unreadable"}
          onCommit={(v) => {
            const r = readCoordinate(v, 180);
            if (r.kind === "pair") onPatch({ latitude: r.latitude, longitude: r.longitude });
            else onPatch({ longitude: r.kind === "one" ? r.value : undefined });
          }}
        />
      </div>

      <h3 className="pt-1 text-sm font-semibold">Opening hours</h3>
      <HoursEditor b={b} onPatch={onPatch} />
    </div>
  );
}

function HoursEditor({ b, onPatch }: { b: BusinessFacts; onPatch: (p: Partial<BusinessFacts>) => void }) {
  // An array, whatever the record holds: a records file once stored a string
  // here, and `.map` on it took the whole Client tab down — the only place the
  // hours can be fixed. The first edit replaces the junk with a real list.
  const hours = Array.isArray(b.hours) ? b.hours : [];
  // The FIRST row for each day is the one shown and edited. setDayHours keeps
  // every other row, which is what a split shift is; this used to key the
  // rows by day, show the last one and rebuild the week from that.
  const firstOf = (d: (typeof WEEKDAYS)[number]) => hours.find((h) => h?.day === d);
  const moreOf = (d: (typeof WEEKDAYS)[number]) => hours.filter((h) => h?.day === d).length - 1;
  function set(day: (typeof WEEKDAYS)[number], patch: Partial<{ opens: string; closes: string; closed: boolean }>) {
    onPatch({ hours: setDayHours(hours, day, patch) });
  }
  return (
    <div className="space-y-1.5">
      {WEEKDAYS.map((d) => {
        const h = firstOf(d);
        const more = moreOf(d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="w-20 shrink-0 text-xs text-muted-foreground">{d}</span>
            <input
              type="checkbox"
              checked={!!h?.closed}
              onChange={(e) => set(d, { closed: e.target.checked })}
              title="Closed all day"
            />
            <span className="w-10 text-xs text-muted-foreground">closed</span>
            {/* The times are one group: on a phone the row is ~100px too narrow
                for them, and the page scrolled sideways. There they take a line
                of their own, under the day. */}
            <span className="flex basis-full items-center gap-2 sm:basis-auto">
              <Input
                type="time"
                className="h-8 w-28"
                disabled={!!h?.closed}
                value={h?.opens ?? ""}
                onChange={(e) => set(d, { opens: e.target.value })}
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="time"
                className="h-8 w-28"
                disabled={!!h?.closed}
                value={h?.closes ?? ""}
                onChange={(e) => set(d, { closes: e.target.value })}
              />
            </span>
            {more > 0 && !h?.closed && (
              <span className="text-[11px] text-muted-foreground" title="Recorded as a split shift. Kept as it is when you edit this row.">
                +{more} more shift{more === 1 ? "" : "s"} kept
              </span>
            )}
          </div>
        );
      })}
      <p className="text-[11px] text-muted-foreground">
        An overnight shift is one row with the closing time earlier than the opening time.
      </p>
    </div>
  );
}

function OwnerForm({ o, onPatch }: { o: OwnerIdentity; onPatch: (p: Partial<OwnerIdentity>) => void }) {
  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">The person behind the business</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="First name" value={o.firstName} onCommit={(v) => onPatch({ firstName: v || undefined })} />
        <TextField label="Last name" value={o.lastName} onCommit={(v) => onPatch({ lastName: v || undefined })} />
        <TextField label="Goes by" value={o.displayName} onCommit={(v) => onPatch({ displayName: v || undefined })} hint="Only if not first + last." />
        <Field label="Role">
          <select
            value={o.role ?? ""}
            onChange={(e) => onPatch({ role: (e.target.value || undefined) as OwnerIdentity["role"] })}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            <option value="">—</option>
            <option value="owner">Owner</option>
            <option value="founder">Founder</option>
            <option value="ceo">CEO</option>
            <option value="other">Other</option>
          </select>
        </Field>
        <TextField label="Job title shown" value={o.roleLabel} onCommit={(v) => onPatch({ roleLabel: v || undefined })} placeholder="Owner and Founder" />
        <TextField label="Photo URL" value={o.imageUrl} onCommit={(v) => onPatch({ imageUrl: v || undefined })} hint="A Person entity with no image is thin." />
        <TextField label="Phone" value={o.telephone} onCommit={(v) => onPatch({ telephone: v || undefined })} hint="Only emitted if different from the business line." />
        <TextField label="Email" value={o.email} onCommit={(v) => onPatch({ email: v || undefined })} />
        <TextField label="Gender" value={o.gender} onCommit={(v) => onPatch({ gender: v || undefined })} hint="Stored for your reference only." />
        {/* Both of these are recorded and published by nothing — see
            OwnerIdentity. They are here so an intake answer has somewhere to
            land and somewhere to be read from when writing an about page, not
            because any markup wants them. A date of birth in public JSON-LD is
            an identity-theft ingredient and improves no search result. */}
        <TextField
          label="Date of birth"
          value={o.birthDate}
          onCommit={(v) => onPatch({ birthDate: v || undefined })}
          hint="Stored for your reference only — never published."
        />
        <TextField
          label="Education"
          value={o.education}
          onCommit={(v) => onPatch({ education: v || undefined })}
          placeholder="Associates in Business"
          hint="Stored for your reference only — never published."
        />
        <TextField
          label="Occupation"
          value={o.occupation}
          onCommit={(v) => onPatch({ occupation: v || undefined })}
          placeholder="Window tint and paint protection installer"
          hint="What they do, not their title here."
        />
      </div>
      <Field
        label="Disambiguating description"
        hint="Which person this is, among everyone with the same name: “The N who owns X on Y Street in Town”."
      >
        <textarea
          defaultValue={o.disambiguatingDescription ?? ""}
          onBlur={(e) => onPatch({ disambiguatingDescription: e.target.value.trim() || undefined })}
          rows={2}
          className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
        />
      </Field>
      <Field label="Short bio">
        <textarea
          defaultValue={o.bio ?? ""}
          onBlur={(e) => onPatch({ bio: e.target.value.trim() || undefined })}
          rows={3}
          className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        The owner’s personal profiles live on the Profiles tab, under “Owner”.
      </p>
    </div>
  );
}

// --- profiles ---------------------------------------------------------------

const ORDER: ProfileOwner[] = ["business", "owner", "ops"];
function ProfilesTab({ projectId, entries }: { projectId: string; entries: ProfileEntry[] }) {
  const [adding, setAdding] = React.useState<ProfileOwner | null>(null);
  const [newName, setNewName] = React.useState("");

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="No profiles tracked"
        description="Seed the default inventory, then fill in URLs as you verify each one."
        action={
          <Button onClick={() => void seedProfiles(projectId)}>
            <ListChecks className="h-4 w-4" /> Seed {PROFILE_SEED.length} rows
          </Button>
        }
      />
    );
  }

  const live = entries.filter((e) => e.status === "live").length;
  // A name that slugs to a row already in this group IS that row. Adding it
  // used to replace the row with a blank one — URL, status and tick gone —
  // so it is refused, and the reason shown while it is still being typed.
  const taken = (name: string, group: ProfileOwner) =>
    !!name.trim() && entries.some((e) => e.id === profileEntryId(projectId, name, group));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{live}</span> of {entries.length} live ·{" "}
          {entries.filter((e) => e.status === "unknown").length} never checked
        </p>
        <Button variant="outline" size="sm" onClick={() => void seedProfiles(projectId)}>
          <Plus className="h-4 w-4" /> Add missing defaults
        </Button>
      </div>

      {ORDER.map((group) => {
        const rows = entries.filter((e) => e.belongsTo === group);
        return (
          <div key={group} className="overflow-hidden rounded-lg border">
            <div className="flex items-center justify-between bg-muted/40 px-3 py-2">
              <h3 className="text-xs font-semibold">{PROFILE_OWNER_LABEL[group]}</h3>
              <button
                className="text-xs text-primary hover:underline"
                onClick={() => setAdding(adding === group ? null : group)}
              >
                + add
              </button>
            </div>
            <table className="w-full text-sm">
              {/* The three checkbox columns ask three different questions, and an
                  unlabelled tick answers none of them. */}
              <thead>
                <tr className="border-b bg-card text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="w-56 px-3 py-1.5 text-left font-medium">Platform</th>
                  <th
                    className="w-20 px-1 py-1.5 font-medium"
                    title="The client controls this profile. A listing can be live without being theirs — that is the one to go claim."
                  >
                    Have it
                  </th>
                  <th className="w-44 px-3 py-1.5 text-left font-medium">Status</th>
                  <th className="px-3 py-1.5 text-left font-medium">Profile URL</th>
                  <th
                    className="w-24 px-1 py-1.5 font-medium"
                    title="The profile's bio links back to the client's site — a connection, not just a mention."
                  >
                    Links back
                  </th>
                  <th
                    className="w-24 px-1 py-1.5 font-medium"
                    title="Already listed in the sameAs on the client's live site."
                  >
                    In sameAs
                  </th>
                  <th className="w-32 px-3 py-1.5 text-left font-medium">Checked</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((e) => (
                  <ProfileRow key={e.id} e={e} />
                ))}
                {rows.length === 0 && adding !== group && (
                  <tr>
                    <td colSpan={8} className="px-3 py-3 text-xs text-muted-foreground">
                      Nothing here yet.
                    </td>
                  </tr>
                )}
                {/* A blank last row, so adding a platform reads like typing into the
                    next line of a spreadsheet instead of hunting for the header link. */}
                <tr className="border-t bg-muted/10">
                  <td colSpan={8} className="px-3 py-1.5">
                    {adding === group ? (
                      <div className="flex items-center gap-2">
                        <Input
                          autoFocus
                          value={newName}
                          placeholder="Platform name"
                          className="h-8 w-56"
                          onChange={(e) => setNewName(e.target.value)}
                          onBlur={() => {
                            if (!newName.trim()) setAdding(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setNewName("");
                              setAdding(null);
                            }
                            if (e.key === "Enter" && newName.trim()) {
                              if (taken(newName, group)) return;
                              void addProfile({
                                id: profileEntryId(projectId, newName, group),
                                projectId,
                                platformKey: platformKeyOf(newName),
                                platform: newName.trim(),
                                belongsTo: group,
                                status: "unknown",
                                updatedAt: Date.now(),
                              });
                              // Left open on purpose: these arrive in runs of three or four.
                              setNewName("");
                            }
                          }}
                        />
                        {taken(newName, group) ? (
                          <span className="text-xs text-amber-700 dark:text-amber-400">
                            {newName.trim()} is already in this list — edit that row instead.
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Enter to add · Esc to close</span>
                        )}
                      </div>
                    ) : (
                      <button
                        className="text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => setAdding(group)}
                      >
                        + Add a platform…
                      </button>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

function ProfileRow({ e }: { e: ProfileEntry }) {
  const [url, setUrl] = React.useState(e.profileUrl ?? "");
  React.useEffect(() => setUrl(e.profileUrl ?? ""), [e.profileUrl]);
  const save = (p: Partial<ProfileEntry>) => void upsertProfile({ ...e, ...p });

  return (
    <tr className="hover:bg-muted/20">
      <td className="w-56 px-3 py-2 font-medium">{e.platform}</td>
      <td className="w-20 px-1 py-2 text-center">
        <input
          type="checkbox"
          checked={!!e.haveIt}
          onChange={(ev) => save({ haveIt: ev.target.checked })}
          title="The client controls this profile"
        />
      </td>
      <td className="w-44 px-3 py-2">
        <select
          value={e.status}
          onChange={(ev) => save({ status: ev.target.value as ProfileStatus })}
          className="h-8 w-full rounded-md border bg-background px-1.5 text-xs"
        >
          {(Object.keys(PROFILE_STATUS_LABEL) as ProfileStatus[]).map((s) => (
            <option key={s} value={s}>{PROFILE_STATUS_LABEL[s]}</option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2">
        <Input
          className="h-8"
          value={url}
          placeholder="Profile URL"
          onChange={(ev) => setUrl(ev.target.value)}
          onBlur={() => save({ profileUrl: url.trim() || undefined })}
        />
      </td>
      <td className="w-24 px-1 py-2 text-center">
        <input
          type="checkbox"
          checked={!!e.bioLinksToSite}
          onChange={(ev) => save({ bioLinksToSite: ev.target.checked })}
          title="The profile's bio links back to the client's site"
        />
      </td>
      <td className="w-24 px-1 py-2 text-center">
        <input
          type="checkbox"
          checked={!!e.inLiveSchemaSameAs}
          onChange={(ev) => save({ inLiveSchemaSameAs: ev.target.checked })}
          title="Already present in the live site's schema sameAs"
        />
      </td>
      <td className="w-32 px-3 py-2">
        <Input
          type="date"
          className="h-8"
          value={e.lastVerified ?? ""}
          onChange={(ev) => save({ lastVerified: ev.target.value || undefined })}
        />
      </td>
      <td className="w-8 px-1 py-2">
        <button
          className="text-muted-foreground hover:text-destructive"
          title="Remove"
          onClick={() => void deleteProfile(e.id)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  );
}
