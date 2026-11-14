import {ClientPackagePanel} from './client/Package';
// ---------------------------------------------------------------------------
// The client record — the page you open to remember who this is.
//
// Six tabs over one Project row: the business, where rankings are checked from,
// the owner, the services they sell, the profile inventory, and the intake
// answers. Five of them are the operator's working record and are editable. The
// last is not: it holds what the client themself said, and it is shown rather
// than edited.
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
import type { ColumnDef } from "@tanstack/react-table";
import { normalizeDomain, projectDomain } from "@/lib/projectDomain";
import { MatchedDomain } from "@/views/client/MatchedDomain";
import { CategoryLine } from "@/views/client/CategoryLine";
import { useLiveQuery } from "dexie-react-hooks";
import { Building2, Plus, Trash2, ListChecks, Upload, Check, Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { latestMapsChecks } from "@/lib/market/client";
import { mapsIdentity } from "@/lib/rank/mapsPosition";
import { categoriesSeen, compareHours, ownListingOf, type ListingItem, type OwnListing } from "@/lib/client/ownListing";
import { fmtDateTime } from "@/lib/ui/format";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { Setup } from "@/views/client/Setup";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { Textarea } from "@/components/ui/textarea";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { TableFrame } from "@/components/ui/table-frame";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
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
import { ClientStatus } from "@/views/client/ClientStatus";
import { Location } from "@/views/client/Location";
import { CheckLocation } from "@/views/client/CheckLocation";
import { KeywordLocationSetting } from "@/views/client/KeywordLocation";
import { Intake } from "@/views/client/Intake";
import { PinnedLinks } from "@/views/client/PinnedLinks";
import { ServiceAreas } from "@/views/client/ServiceAreas";
import { FillFromIntake } from "@/views/client/FillFromIntake";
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

type Tab = "package" | "setup" | "business" | "location" | "owner" | "services" | "areas" | "profiles" | "intake";
const TAB_IDS: Tab[] = ["package","setup", "business", "location", "owner", "services", "areas", "profiles", "intake"];

const SUBTITLE = "Who this business is, who runs it, and which profiles they hold: the record every other page refers to.";

/** "1 answer" / "55 answers". */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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
  const listing = useOwnListing(project);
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
  const [tab, setTab] = useScreenTab<Tab>("business", TAB_IDS);
  const lock = useTrackingLock(projectId);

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
  const [saving, setSaving] = React.useState(false);
  const savedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );
  // A Save that failed (storage full, the database closed) used to show nothing: the bar still said "Unsaved changes".
  const [saveError, setSaveError] = React.useState(false);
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
    setSaveError(false);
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
    setSaveError(false);
    setFormKey((n) => n + 1);
  }, [projectId]);

  const save = React.useCallback(async () => {
    if (!project || !draft || draft.pid !== project.id) return;
    const d = draft;
    setSaveError(false);
    setSaving(true);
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
    } catch {
      setSaveError(true);
      setSaving(false);
      return;
    }
    setSaving(false);
    setDraft(null);
    setFormKey((n) => n + 1);
    setJustSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setJustSaved(false), 2000);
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

  if (!projectId) {
    return (
      <ScrollView>
        <PageHeader title="Client" subtitle={SUBTITLE} />
        <EmptyState icon={Building2} title="Pick a client" description="Pick a client from the sidebar to see and edit its record." />
      </ScrollView>
    );
  }
  // `project.id !== projectId` is the live query's previous answer, which it
  // keeps returning until the new one arrives. Rendering it would put one
  // client's record — editable — under another client's name for a frame.
  if (!project || project.id !== projectId) {
    return (
      <ScrollView>
        <PageHeader title="Client" subtitle={SUBTITLE} />
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading this client…
        </p>
      </ScrollView>
    );
  }

  const hasFacts = !!project.business && Object.keys(project.business).length > 0;
  const empty = !hasFacts && profiles.length === 0;
  const pinConfirmed = !!project.homePoint?.confirmedAt;

  const tabs: TabItem<Tab>[] = [
    {id:"package",label:"Package"},
    {
      id: "setup",
      label: (
        <>
          Setup
          {lock.status && !lock.ready && <Chip variant={lock.unlocked ? "info" : "warning"}>{lock.unlocked ? "Unlocked" : `${lock.status.doneCount} of ${lock.status.total} set up`}</Chip>}
        </>
      ),
    },
    { id: "business", label: "Business" },
    {
      id: "location",
      label: (
        <>
          Location
          {!pinConfirmed && <Chip variant="warning">Confirm</Chip>}
        </>
      ),
    },
    { id: "owner", label: "Owner" },
    { id: "services", label: "Services" },
    { id: "areas", label: "Service areas" },
    { id: "profiles", label: "Profiles", count: profiles.length },
    { id: "intake", label: "Intake", count: intakeCount },
  ];

  const bar = (
    <SaveBar dirty={dirty} justSaved={justSaved} saving={saving} failed={saveError && dirty} onDiscard={discard} onSave={() => void save()} />
  );

  return (
    <ScrollView>
      <PageHeader
        title="Client"
        subtitle={SUBTITLE}
        actions={
          <>
            {/* Only worth offering once there is something to read. The button
                is the answer to "the answers imported and nothing happened". */}
            {intakeCount > 0 && (
              <FillFromIntake
                projectId={project.id}
                // The form edits a draft and replaces the whole business and
                // owner objects on Save, so a fill made mid-edit would be
                // overwritten by it. Same reason the per-answer carry waits.
                disabled={dirty}
              />
            )}
            <ImportButton />
          </>
        }
      />

      {empty && (
        /* A prompt, not a gate. Hiding the form until a button is clicked meant
           a client whose record arrived by import still looked empty, and the
           only way to see the fields was to create a record by hand first. */
        <Note
          tone="info"
          actions={
            <>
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
                <Building2 aria-hidden /> Prefill from project
              </Button>
              <Button size="sm" variant="outline" onClick={() => void seedProfiles(project.id).then(() => setTab("profiles"))}>
                <ListChecks aria-hidden /> Seed {PROFILE_SEED.length} profiles
              </Button>
            </>
          }
        >
          Nothing recorded for this client yet. Fill the fields below, or start from the defaults.
        </Note>
      )}

      {/* Above the tabs, so the links are there whichever tab is open. */}
      <PinnedLinks project={project} />

      <Tabs
        label="Client"
        tabs={tabs}
        value={tab}
        onChange={(v) => {
          // Leaving Business/Owner for another tab unmounts the form, so the
          // draft has to be settled here too, not only on app navigation.
          if (dirty && !window.confirm("You have unsaved changes on this client. Leave without saving?")) return;
          if (dirty) discard();
          setTab(v);
        }}
      />

      {tab === "setup" && <Setup project={project} />}
      {tab === "package" && <ClientPackagePanel key={project.id} client={project.id}/>}

      {tab === "business" && (
        <div className="space-y-6">
          <ClientStatus project={project} />
          <StartDate project={project} />
          <MatchedDomain project={project} />
          <BusinessForm key={formKey} b={current.business} onPatch={editBusiness} matchedDomain={projectDomain(project)} listing={listing} categoryLine={<CategoryLine project={project} />} />
          {bar}
        </div>
      )}

      {tab === "location" && (
        <div className="space-y-6">
          <Location project={project} />
          <CheckLocation project={project} />
          <KeywordLocationSetting project={project} />
        </div>
      )}

      {tab === "owner" && (
        <div className="space-y-6">
          <OwnerForm key={formKey} o={current.owner} onPatch={editOwner} />
          {bar}
        </div>
      )}

      {tab === "services" && <Services projectId={project.id} />}
      {tab === "areas" && <ServiceAreas projectId={project.id} />}

      {tab === "profiles" && <ProfilesTab projectId={project.id} entries={profiles} />}

      {tab === "intake" && (
        /* The carry writes straight to the project row, while this page
           edits a DRAFT copy of it and replaces the whole business and
           owner objects on Save. So a carry made while an edit is pending
           would be overwritten the moment the operator pressed Save — and
           the answer would still be ticked and stamped with where it went,
           claiming a value that is no longer there. The carry is refused
           until the draft is settled, rather than racing it. */
        <Intake projectId={project.id} formDirty={dirty} />
      )}
    </ScrollView>
  );
}

/**
 * The foot of the Business and Owner forms: what state the edits are in, Discard and Save. It sticks to the bottom of the window so
 * Save is reachable from anywhere in a long form and the unsaved state is never off screen.
 */
function SaveBar({
  dirty,
  justSaved,
  saving,
  failed,
  onDiscard,
  onSave,
}: {
  dirty: boolean;
  justSaved: boolean;
  saving: boolean;
  failed: boolean;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <div
      className={cn(
        "sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t p-3 backdrop-blur sm:-mx-6 sm:px-6",
        dirty ? "bg-warning-soft" : "bg-card/95",
      )}
    >
      <span className={cn("min-w-0 text-sm", failed ? "text-bad" : dirty ? "text-warning" : justSaved ? "text-good" : "text-muted-foreground")} role="status">
        {failed
          ? "Couldn't save. Your changes are still here, try again."
          : dirty
            ? "Unsaved changes. Nothing is stored until you save."
            : justSaved
              ? "Saved."
              : "All changes saved."}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" disabled={!dirty || saving} onClick={onDiscard}>
          Discard
        </Button>
        <Button disabled={!dirty || saving} onClick={onSave}>
          {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Save
        </Button>
      </span>
    </div>
  );
}

// --- import -----------------------------------------------------------------

/** One outcome of an import, said in its own colour: a warning must not read like a routine line. */
type Outcome = { tone: "good" | "info" | "warning" | "bad"; text: string };

/**
 * Load a records file for ALL clients at once.
 *
 * Fill-only and matched by domain, so it can be re-run whenever a fresh file
 * arrives: it tops up what is blank and leaves everything you have typed alone.
 *
 * The button sits in the page header; the panel it opens is a dialog, so the result lines never push the page down.
 */
function ImportButton() {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [notes, setNotes] = React.useState<Outcome[]>([]);
  const fileRef = React.useRef<HTMLInputElement>(null);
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
    setNotes([]);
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
          setNotes([{ tone: "bad", text: `Nothing imported. ${checked.errors.join(" ")}` }]);
          return;
        }
        const r = await importIntake(checked.file);
        const out: Outcome[] = [{ tone: "info", text: `${count(r.totalAnswers, "answer", "answers")} in the file.` }];
        for (const m of r.matched) {
          out.push({ tone: "good", text: `${m.project}: ${m.added} new, ${m.updated} changed, ${m.unchanged} already the same.` });
          if (m.replacedClient) {
            out.push({
              tone: "warning",
              text: `${m.project}: removed ${count(m.displaced ?? 0, "answer", "answers")} that were filed as ${m.replacedClient}.`,
            });
          }
        }
        for (const u of r.unmatched.filter((x) => x.reason !== "no-project")) {
          out.push({
            tone: "warning",
            text:
              u.reason === "ambiguous"
                ? `${u.name}: not imported. ${u.candidates?.length ?? 0} clients match that name (${(u.candidates ?? []).join(", ")}). Pick one below.`
                : u.reason === "project-held"
                  ? `${u.name}: not imported. ${u.candidates?.[0] ?? "That client"} already holds answers filed as ${u.heldBy}, and importing would delete them. Attach it below if these replace them.`
                  : `${u.name}: not imported. Another client in this file already claimed that project. Pick a different one below.`,
          });
        }
        setOrphans(r.unmatched.map((u, i) => ({ id: i, u })));
        setNotes(out);
        setText("");
        return;
      }
      setIntakeFile(false);

      const records = parseClientImport(raw);
      if (records.length === 0) throw new Error("No records with a `domain` field in that file.");
      const r = await importClientRecords(records);
      const out: Outcome[] = [
        { tone: r.matched > 0 ? "good" : "warning", text: `${r.matched} of ${records.length} matched.` },
      ];
      if (r.factsFilled) out.push({ tone: "info", text: `${count(r.factsFilled, "field", "fields")} filled.` });
      if (r.profilesAdded) out.push({ tone: "info", text: `${count(r.profilesAdded, "profile", "profiles")} added.` });
      if (r.profilesFilled) out.push({ tone: "info", text: `${count(r.profilesFilled, "profile URL", "profile URLs")} filled.` });
      // Named in full, not truncated: a record that missed is the whole reason
      // a client still looks empty afterwards, and "…" hides exactly that.
      if (r.matchedByName.length)
        out.push({
          tone: "warning",
          text: `Matched by name, not by domain. Check these: ${r.matchedByName.map((m) => `${m.domain} → ${m.project}`).join(", ")}.`,
        });
      if (r.unmatched.length) out.push({ tone: "warning", text: `No client found for: ${r.unmatched.join(", ")}.` });
      if (r.unmatched.length && r.projectsWithoutDomain.length)
        out.push({ tone: "warning", text: `Clients with no domain set: ${r.projectsWithoutDomain.join(", ")}.` });
      // Named in full, like the misses: a value refused for its shape is a
      // field that still looks empty afterwards, and this is the only place
      // that says why.
      if (r.rejected.length) out.push({ tone: "bad", text: `Not written, wrong format: ${r.rejected.join(", ")}.` });
      setNotes(out);
      setText("");
    } catch (e) {
      setNotes([{ tone: "bad", text: `Couldn't import that. ${e instanceof Error ? e.message : String(e)}` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Upload aria-hidden /> Import records
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import {intakeFile ? "intake answers" : "client records"}</DialogTitle>
            <DialogDescription>Choose a JSON file, or paste its text below.</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  // Cleared, or choosing the same file again — the usual move after
                  // fixing it — fires no change event and imports nothing.
                  e.target.value = "";
                  if (f) void f.text().then(run);
                }}
              />
              <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
                <Upload aria-hidden /> Choose a file
              </Button>
            </div>
            <Field label="Or paste it here">
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder='[{"domain":"example.com","business":{…},"owner":{…},"profiles":[…]}]'
                className="font-mono text-xs"
              />
            </Field>

            {intakeFile ? (
              <Note tone="warning">
                Intake file. Matched by client name, not by domain. An answer whose text has changed is replaced: your note is kept, but its tick is cleared because it was about the old words. A client already holding someone else's answers is not written until you attach it below.
              </Note>
            ) : (
              <p className="text-xs text-muted-foreground">Records file. Matched by domain. Fills blanks only: anything already typed here wins.</p>
            )}

            {notes.map((n, i) => (
              <Note key={i} tone={n.tone}>
                {n.text}
              </Note>
            ))}

            {orphans.map(({ id, u }) => (
              <AttachOrphan
                key={id}
                orphan={u}
                onDone={(projectName, counts) => {
                  setOrphans((prev) => prev.filter((o) => o.id !== id));
                  setNotes((prev) => [
                    ...prev,
                    { tone: "good", text: `${projectName}: ${counts.added} new, ${counts.updated} changed, ${counts.unchanged} already the same.` },
                    ...(counts.replacedClient
                      ? [
                          {
                            tone: "warning" as const,
                            text: `${projectName}: removed ${count(counts.displaced ?? 0, "answer", "answers")} that were filed as ${counts.replacedClient}.`,
                          },
                        ]
                      : []),
                  ]);
                }}
              />
            ))}
          </div>

          <DialogFooter className="flex-wrap">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
            <Button disabled={busy || !text.trim()} onClick={() => void run(text)}>
              {busy && <Loader2 className="animate-spin" aria-hidden />} Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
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
  const [failed, setFailed] = React.useState(false);

  const target = projects.find((p) => p.id === pick);
  const occupied = pick ? occupants?.get(pick) : undefined;
  const clash = !!occupied && occupied.slug !== orphan.slug;
  // Until the occupancy scan has answered, we do not know whether this click
  // replaces a record. Not knowing is not the same as knowing it is safe.
  const unknownYet = !occupants;

  async function attach() {
    if (!target) return;
    setBusy(true);
    setFailed(false);
    try {
      const counts = await attachIntakeClient(target.id, orphan.client);
      onDone(projectLabel(target), counts);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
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
    <div className="space-y-3 border-t pt-3">
      <p className="text-sm">
        <span className="font-medium">{orphan.name || orphan.slug || "(unnamed client)"}</span>{" "}
        <span className="text-muted-foreground">
          ({orphan.answers} answers) {why}. Pick the client it belongs to, or add the client first and import again.
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Client these answers belong to"
          className="w-full sm:w-80"
          value={pick}
          onChange={(e) => setPick(e.target.value)}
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
        </Select>
        {/* Keyed by the choice: picking another client puts the second click back, so "Yes" never answers a question about a different client. */}
        <ConfirmCost
          key={pick}
          variant={clash ? "destructive" : "outline"}
          label={clash ? "Replace and attach" : `Attach ${orphan.answers} answers`}
          cost={clash ? `deletes ${occupied!.answers} answers` : undefined}
          disabled={!pick || unknownYet}
          busy={busy}
          title={unknownYet ? "Checking which clients already hold answers…" : undefined}
          onConfirm={attach}
        />
      </div>
      {clash && (
        <Note tone="warning">
          This deletes the {count(occupied!.answers, "answer", "answers")} already filed as {occupied!.slug} and puts these in their place.
        </Note>
      )}
      {failed && <Note tone="bad">Couldn't attach those answers. Try again.</Note>}
    </div>
  );
}

// --- forms ------------------------------------------------------------------

/** One subject of the form in its own card: a title, then its fields. */
function FormCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </Card>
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
    <Field label={label} help={hint} error={refused ? "Couldn't read that, so the previous value was kept." : undefined}>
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

function BusinessForm({ b, onPatch, matchedDomain, listing, categoryLine }: { b: BusinessFacts; onPatch: (p: Partial<BusinessFacts>) => void; matchedDomain?: string; listing: ListingRead; categoryLine?: React.ReactNode }) {
  const typed = normalizeDomain(b.website);
  return (
    <>
      <FormCard title="Identity">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Google Business Profile name" value={b.gmbName} onCommit={(v) => onPatch({ gmbName: v || undefined })} hint="What Google shows on the Business Profile." />
          <TextField label="Legal name" value={b.legalName} onCommit={(v) => onPatch({ legalName: v || undefined })} hint="The registered business name, with Ltd or LLC." />
          <Field label="Type of business">
            <Select
              className="w-full"
              value={b.businessKind ?? ""}
              onChange={(e) => onPatch({ businessKind: (e.target.value || undefined) as BusinessKind })}
            >
              <option value="">—</option>
              {KINDS.map((k) => (
                <option key={k.v} value={k.v}>{k.label}</option>
              ))}
            </Select>
          </Field>
          <GbpCategories b={b} onPatch={onPatch} listing={listing} categoryLine={categoryLine} />
          <TextField
            label="Website"
            value={b.website}
            onCommit={(v) => onPatch({ website: v || undefined })}
            // Anything that is not a web address is refused and the box goes back, rather than saving text no page can use.
            accept={(v) => !v.trim() || !!normalizeDomain(v)}
            placeholder="https://example.com"
            // The website is shown on schema and reports; every check, rank and link match uses the DOMAIN above, which this box does not change.
            hint={matchedDomain && typed && typed !== matchedDomain ? `RankLens still matches this client on ${matchedDomain}. Changing this box doesn't change that: use Client's domain above.` : undefined}
          />
        </div>
        <Field
          label="Business Profile description"
          help={`The official description on the Google Business Profile, exactly as Google shows it (up to 750 characters)${b.gbpDescription ? ` · ${b.gbpDescription.length} of 750` : ""}.`}
        >
          <Textarea
            defaultValue={b.gbpDescription ?? ""}
            onBlur={(e) => onPatch({ gbpDescription: e.target.value.trim() || undefined })}
            rows={4}
            maxLength={750}
          />
        </Field>
        <Field
          label="One-line description"
          help={
            (b.disambiguatingDescription ?? "").length > 300
              ? "This looks like a full description, not one line: the Business Profile's text belongs in the box above. Here, one sentence that tells this business apart: “X Ltd offers A, B and C in Town, State, owned by N.”"
              : "One sentence (for schema) that tells this business apart from any other with a similar name. Start with the business: “X Ltd offers A, B and C in Town, State, owned by N.” Not the Business Profile description: that has its own box above."
          }
        >
          <Textarea
            defaultValue={b.disambiguatingDescription ?? ""}
            onBlur={(e) => onPatch({ disambiguatingDescription: e.target.value.trim() || undefined })}
            rows={2}
          />
        </Field>
      </FormCard>

      <FormCard title="Contact">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Phone" value={b.telephone} onCommit={(v) => onPatch({ telephone: v || undefined })} placeholder="+13035551234" hint="Include the country code, like +1." />
          <TextField label="Email" value={b.email} onCommit={(v) => onPatch({ email: v || undefined })} />
          <TextField label="Price range" value={b.priceRange} onCommit={(v) => onPatch({ priceRange: v || undefined })} placeholder="$$" />
          <TextField label="Logo URL" value={b.logoUrl} onCommit={(v) => onPatch({ logoUrl: v || undefined })} />
        </div>
      </FormCard>

      <FormCard title="Address">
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
            hint="At least 5 decimals, or paste the “lat, lng” pair Google Maps copies."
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
          hint="How far they will travel. Published alongside the named cities, not instead of them: where they work and how far they will go are two different claims. Needs the coordinates set."
        />
      </FormCard>

      <FormCard title="Opening hours">
        <HoursEditor b={b} onPatch={onPatch} listing={listing} />
      </FormCard>
    </>
  );
}

function HoursEditor({ b, onPatch, listing }: { b: BusinessFacts; onPatch: (p: Partial<BusinessFacts>) => void; listing: ListingRead }) {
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
  // The first open day with both times: "Apply to all days" copies its hours to every day not marked Closed, so a shop open the same
  // hours all week is one row and a tick on the days it closes.
  const source = WEEKDAYS.map((d) => ({ d, h: firstOf(d) })).find((x) => x.h && !x.h.closed && x.h.opens && x.h.closes);
  const others = source ? WEEKDAYS.filter((d) => d !== source.d && !firstOf(d)?.closed) : [];
  function applyToAll() {
    if (!source?.h) return;
    let next = hours;
    for (const d of others) next = setDayHours(next, d, { opens: source.h.opens, closes: source.h.closes, closed: false });
    onPatch({ hours: next });
  }
  // Google's hours never replace saved ones silently: when they differ, a warning stays on the card and filling shows the two side by
  // side first (the MCP's listing_vs_saved / fill_from_listing do the same for Claude).
  const google = listing.own?.hours ?? null;
  const cmp = google ? compareHours(hours, google) : null;
  const [comparing, setComparing] = React.useState(false);
  const who = listing.own?.title ?? "this business";
  const dayShort = (d: string) => d.slice(0, 3);
  return (
    <div className="space-y-3">
      {google && cmp && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Button type="button" size="sm" variant="outline" disabled={!cmp.empty && !cmp.differs} onClick={() => (cmp.differs ? setComparing(true) : onPatch({ hours: google }))}>
            {cmp.differs ? "Compare with your Google listing" : "Fill from your Google listing"}
          </Button>
          <span>
            {cmp.empty
              ? `The hours Google shows for ${who} (read by the Google Maps check of ${fmtDateTime(listing.own!.checkedAt)}). Check them, then Save.`
              : cmp.differs
                ? `Google's listing (Google Maps check of ${fmtDateTime(listing.own!.checkedAt)}) shows different hours.`
                : `These hours match ${who}'s Google listing (Google Maps check of ${fmtDateTime(listing.own!.checkedAt)}).`}
          </span>
        </div>
      )}
      {cmp?.differs && (
        <Note tone="warning" actions={<Button type="button" size="sm" variant="outline" onClick={() => setComparing(true)}>Compare</Button>}>
          These hours differ from Google's listing on {cmp.differentDays.map(dayShort).join(", ")}. Check which is right: fix the Google listing, or use its hours here.
        </Note>
      )}
      {cmp && (
        <Dialog open={comparing} onOpenChange={setComparing}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Hours differ from Google</DialogTitle>
              <DialogDescription>
                RankLens's saved hours next to what {who}'s Google listing shows (Google Maps check of {listing.own ? fmtDateTime(listing.own.checkedAt) : ""}). The days that differ are marked.
              </DialogDescription>
            </DialogHeader>
            <div className="overflow-hidden rounded-lg border text-sm" role="list" aria-label="Opening hours, day by day">
              <div className="grid grid-cols-3 bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground" aria-hidden>
                <span>Day</span>
                <span>In RankLens</span>
                <span>On Google</span>
              </div>
              {cmp.days.map((d) => (
                <div key={d.day} role="listitem" className={cn("grid grid-cols-3 border-t px-3 py-1.5", !d.same && "bg-warning-soft")}>
                  <span className="font-medium">
                    {d.day}
                    {!d.same && <span className="sr-only"> differs:</span>}
                  </span>
                  <span className="tabular-nums">
                    <span className="sr-only">In RankLens </span>
                    {d.saved}
                  </span>
                  <span className="tabular-nums">
                    <span className="sr-only">, on Google </span>
                    {d.google}
                  </span>
                </div>
              ))}
            </div>
            <DialogFooter className="flex-wrap">
              <Button type="button" variant="outline" onClick={() => setComparing(false)}>
                Keep RankLens's hours
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onPatch({ hours: google! });
                  setComparing(false);
                }}
              >
                Use Google's hours
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Button type="button" size="sm" variant="outline" disabled={!source || !others.length} onClick={applyToAll}>
          {source ? `Apply ${source.d}'s hours to all days` : "Apply to all days"}
        </Button>
        <span>{source ? `Copies ${fmtHours(source.h!.opens)}–${fmtHours(source.h!.closes)} to every day not ticked Closed. Tick Closed first on the days the shop is shut.` : "Set one day's hours first, then copy them to the rest."}</span>
      </div>
      {WEEKDAYS.map((d) => {
        const h = firstOf(d);
        const more = moreOf(d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <span className="w-24 shrink-0 font-medium">{d}</span>
            <CheckRow
              className="w-24 shrink-0 items-center"
              checked={!!h?.closed}
              onChange={(v) => set(d, { closed: v })}
              label={
                <>
                  Closed<span className="sr-only"> on {d}</span>
                </>
              }
            />
            {/* The times are one group: on a phone the row is ~100px too narrow
                for them, and the page scrolled sideways. There they take a line
                of their own, under the day. */}
            <span className="flex basis-full items-center gap-2 sm:basis-auto">
              <Input
                type="time"
                aria-label={`${d} opens`}
                className="w-32"
                disabled={!!h?.closed}
                value={h?.opens ?? ""}
                onChange={(e) => set(d, { opens: e.target.value })}
              />
              <span className="text-muted-foreground">to</span>
              <Input
                type="time"
                aria-label={`${d} closes`}
                className="w-32"
                disabled={!!h?.closed}
                value={h?.closes ?? ""}
                onChange={(e) => set(d, { closes: e.target.value })}
              />
            </span>
            {more > 0 && !h?.closed && (
              <span className="text-xs text-muted-foreground" title="Recorded as a split shift. Kept as it is when you edit this row.">
                +{more} more shift{more === 1 ? "" : "s"} kept
              </span>
            )}
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground">An overnight shift is one row with the closing time earlier than the opening time.</p>
    </div>
  );
}

function OwnerForm({ o, onPatch }: { o: OwnerIdentity; onPatch: (p: Partial<OwnerIdentity>) => void }) {
  return (
    <>
      <FormCard title="The person behind the business">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="First name" value={o.firstName} onCommit={(v) => onPatch({ firstName: v || undefined })} />
          <TextField label="Last name" value={o.lastName} onCommit={(v) => onPatch({ lastName: v || undefined })} />
          <TextField label="Goes by" value={o.displayName} onCommit={(v) => onPatch({ displayName: v || undefined })} hint="Only if not first + last." />
          <Field label="Role">
            <Select
              className="w-full"
              value={o.role ?? ""}
              onChange={(e) => onPatch({ role: (e.target.value || undefined) as OwnerIdentity["role"] })}
            >
              <option value="">—</option>
              <option value="owner">Owner</option>
              <option value="founder">Founder</option>
              <option value="ceo">CEO</option>
              <option value="other">Other</option>
            </Select>
          </Field>
          <TextField label="Job title shown" value={o.roleLabel} onCommit={(v) => onPatch({ roleLabel: v || undefined })} placeholder="Owner and Founder" />
          <TextField label="Photo URL" value={o.imageUrl} onCommit={(v) => onPatch({ imageUrl: v || undefined })} hint="An owner with no photo looks thin in search results." />
          <TextField label="Phone" value={o.telephone} onCommit={(v) => onPatch({ telephone: v || undefined })} hint="Only shown if different from the business phone." />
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
            hint="Stored for your reference only. Never published."
          />
          <TextField
            label="Education"
            value={o.education}
            onCommit={(v) => onPatch({ education: v || undefined })}
            placeholder="Associates in Business"
            hint="Stored for your reference only. Never published."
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
          label="One-line description"
          help="Which person this is, among everyone with the same name: “The N who owns X on Y Street in Town”."
        >
          <Textarea
            defaultValue={o.disambiguatingDescription ?? ""}
            onBlur={(e) => onPatch({ disambiguatingDescription: e.target.value.trim() || undefined })}
            rows={2}
          />
        </Field>
        <Field label="Short bio">
          <Textarea defaultValue={o.bio ?? ""} onBlur={(e) => onPatch({ bio: e.target.value.trim() || undefined })} rows={3} />
        </Field>
        <p className="text-xs text-muted-foreground">The owner’s personal profiles live on the Profiles tab, under “Owner”.</p>
      </FormCard>
    </>
  );
}

// --- profiles ---------------------------------------------------------------

const ORDER: ProfileOwner[] = ["business", "owner", "ops"];

/** The three ticks of a profile: each asks a different question, so each is named. */
const TICKS: { field: "haveIt" | "bioLinksToSite" | "inLiveSchemaSameAs"; header: string; label: string; help: string }[] = [
  { field: "haveIt", header: "Have it", label: "The client controls this profile", help: "The client controls this profile. A listing can be live without being theirs: that is the one to go claim." },
  { field: "bioLinksToSite", header: "Backlink", label: "Its bio links back to the client's site", help: "The profile's bio links back to the client's site: a connection, not just a mention." },
  { field: "inLiveSchemaSameAs", header: "On site", label: "Listed in the site's profile links", help: "Already listed in the profile links (sameAs) on the client's live site." },
];

const tickPatch = (field: (typeof TICKS)[number]["field"], v: boolean): Partial<ProfileEntry> =>
  field === "haveIt" ? { haveIt: v } : field === "bioLinksToSite" ? { bioLinksToSite: v } : { inLiveSchemaSameAs: v };

const saveProfile = (e: ProfileEntry, p: Partial<ProfileEntry>) => void upsertProfile({ ...e, ...p });

function StatusSelect({ e, id }: { e: ProfileEntry; id?: string }) {
  return (
    <Select id={id} className="w-full" aria-label={`${e.platform} status`} value={e.status} onChange={(ev) => saveProfile(e, { status: ev.target.value as ProfileStatus })}>
      {(Object.keys(PROFILE_STATUS_LABEL) as ProfileStatus[]).map((s) => (
        <option key={s} value={s}>
          {PROFILE_STATUS_LABEL[s]}
        </option>
      ))}
    </Select>
  );
}

function UrlInput({ e, id }: { e: ProfileEntry; id?: string }) {
  const [url, setUrl] = React.useState(e.profileUrl ?? "");
  React.useEffect(() => setUrl(e.profileUrl ?? ""), [e.profileUrl]);
  return (
    <Input
      id={id}
      aria-label={`${e.platform} profile URL`}
      value={url}
      placeholder="Profile URL"
      onChange={(ev) => setUrl(ev.target.value)}
      onBlur={() => saveProfile(e, { profileUrl: url.trim() || undefined })}
    />
  );
}

function CheckedDate({ e, id }: { e: ProfileEntry; id?: string }) {
  return (
    <Input
      id={id}
      type="date"
      aria-label={`${e.platform} last checked`}
      className="px-2 text-xs"
      value={e.lastVerified ?? ""}
      onChange={(ev) => saveProfile(e, { lastVerified: ev.target.value || undefined })}
    />
  );
}

/** The columns of the profile grid: the cells are the controls, and they save as you go. Rows are `ROW_H.standard`. */
function profileColumns(onRemove: (e: ProfileEntry) => void): ColumnDef<ProfileEntry, unknown>[] {
  const ticks = TICKS.map((t): ColumnDef<ProfileEntry, unknown> => ({
    id: t.field,
    header: () => <span title={t.help}>{t.header}</span>,
    size: COL_W.narrow,
    enableSorting: false,
    accessorFn: (e: ProfileEntry) => (e[t.field] ? "yes" : "no"),
    cell: ({ row }) => (
      <input
        type="checkbox"
        className="h-4 w-4"
        checked={!!row.original[t.field]}
        onChange={(ev) => saveProfile(row.original, tickPatch(t.field, ev.target.checked))}
        aria-label={`${row.original.platform}: ${t.label}`}
        title={t.help}
      />
    ),
    meta: { label: `${t.header} (${t.label})` } satisfies ColumnMetaRL,
  }));
  const [haveIt, backlink, onSite] = ticks;
  return [
    {
      id: "platform",
      header: "Platform",
      size: COL_W.text,
      accessorFn: (e) => e.platform,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.platform}>
          {row.original.platform}
        </span>
      ),
      meta: { label: "Platform" } satisfies ColumnMetaRL,
    },
    haveIt,
    {
      id: "status",
      header: "Status",
      size: COL_W.status,
      enableSorting: false,
      accessorFn: (e) => PROFILE_STATUS_LABEL[e.status],
      cell: ({ row }) => <StatusSelect e={row.original} />,
      meta: { label: "Status" } satisfies ColumnMetaRL,
    },
    {
      id: "url",
      header: "Profile URL",
      size: COL_W.primary,
      enableSorting: false,
      accessorFn: (e) => e.profileUrl ?? "",
      cell: ({ row }) => <UrlInput e={row.original} />,
      meta: { label: "Profile URL" } satisfies ColumnMetaRL,
    },
    backlink,
    onSite,
    {
      id: "checked",
      header: "Checked",
      size: COL_W.status,
      enableSorting: false,
      accessorFn: (e) => e.lastVerified ?? "",
      cell: ({ row }) => <CheckedDate e={row.original} />,
      meta: { label: "Checked (the day you last looked)" } satisfies ColumnMetaRL,
    },
    {
      id: "remove",
      header: "",
      size: COL_W.narrow,
      enableSorting: false,
      accessorFn: () => "",
      cell: ({ row }) => (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="text-muted-foreground hover:text-bad"
          aria-label={`Remove ${row.original.platform}`}
          title={`Remove ${row.original.platform}`}
          onClick={() => onRemove(row.original)}
        >
          <Trash2 aria-hidden />
        </Button>
      ),
      meta: { exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
}

/** The same rows below 1100 px: one card each, a stack of labelled fields (docs/DESIGN-SYSTEM.md §3.3). */
function ProfileCards({ rows, onRemove }: { rows: ProfileEntry[]; onRemove: (e: ProfileEntry) => void }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No platform matches.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((e, i) => {
        const prev = i > 0 ? rows[i - 1].belongsTo : undefined;
        const heading = e.belongsTo !== prev;
        const n = rows.filter((r) => r.belongsTo === e.belongsTo).length;
        return (
          <React.Fragment key={e.id}>
            {heading && (
              <li className="px-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {PROFILE_OWNER_LABEL[e.belongsTo]} · {n}
              </li>
            )}
            <li className="space-y-3 rounded-xl border bg-card p-3 shadow-soft">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-medium" title={e.platform}>
                  {e.platform}
                </p>
                <Button type="button" size="xs" variant="ghost" className="text-muted-foreground hover:text-bad" aria-label={`Remove ${e.platform}`} title={`Remove ${e.platform}`} onClick={() => onRemove(e)}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <Field label="Status">
                <StatusSelect e={e} />
              </Field>
              <Field label="Profile URL">
                <UrlInput e={e} />
              </Field>
              {TICKS.map((t) => (
                <CheckRow key={t.field} checked={!!e[t.field]} onChange={(v) => saveProfile(e, tickPatch(t.field, v))} label={t.label} />
              ))}
              <Field label="Checked">
                <CheckedDate e={e} />
              </Field>
            </li>
          </React.Fragment>
        );
      })}
    </ul>
  );
}

function ProfilesTab({ projectId, entries }: { projectId: string; entries: ProfileEntry[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const [adding, setAdding] = React.useState(false);
  const [addGroup, setAddGroup] = React.useState<ProfileOwner>("business");
  const [newName, setNewName] = React.useState("");
  const [cardSearch, setCardSearch] = React.useState("");
  const [removing, setRemoving] = React.useState<ProfileEntry | null>(null);
  const columns = React.useMemo(() => profileColumns(setRemoving), []);
  // The three groups in a fixed order, rows keeping their own order inside each.
  const sorted = React.useMemo(() => [...entries].sort((a, b) => ORDER.indexOf(a.belongsTo) - ORDER.indexOf(b.belongsTo)), [entries]);
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? sorted.filter((e) => `${e.platform} ${e.profileUrl ?? ""}`.toLowerCase().includes(q)) : sorted;
  }, [sorted, cardSearch]);

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="No profiles tracked"
        description="Seed the default inventory, then fill in URLs as you verify each one."
        action={
          <Button onClick={() => void seedProfiles(projectId)}>
            <ListChecks aria-hidden /> Seed {PROFILE_SEED.length} rows
          </Button>
        }
      />
    );
  }

  const live = entries.filter((e) => e.status === "live").length;
  const never = entries.filter((e) => e.status === "unknown").length;
  // A name that slugs to a row already in this group IS that row. Adding it
  // used to replace the row with a blank one — URL, status and tick gone —
  // so it is refused, and the reason shown while it is still being typed.
  const taken = (name: string, group: ProfileOwner) =>
    !!name.trim() && entries.some((e) => e.id === profileEntryId(projectId, name, group));
  const isTaken = taken(newName, addGroup);

  function addNow() {
    const name = newName.trim();
    if (!name || isTaken) return;
    void addProfile({
      id: profileEntryId(projectId, name, addGroup),
      projectId,
      platformKey: platformKeyOf(name),
      platform: name,
      belongsTo: addGroup,
      status: "unknown",
      updatedAt: Date.now(),
    });
    // Left open on purpose: these arrive in runs of three or four.
    setNewName("");
  }

  const actions = (
    <>
      <Button variant="outline" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
        <Plus aria-hidden /> Add a platform
      </Button>
      <Button variant="outline" onClick={() => void seedProfiles(projectId)} title="Adds any of the default platforms this client does not have yet">
        <ListChecks aria-hidden /> Add missing defaults
      </Button>
    </>
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{live}</span> of {entries.length} live · {never} never checked
      </p>

      {adding && (
        <Card className="p-4">
          <div className="grid items-end gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
            <Field label="List">
              <Select className="w-full" value={addGroup} onChange={(e) => setAddGroup(e.target.value as ProfileOwner)}>
                {ORDER.map((g) => (
                  <option key={g} value={g}>
                    {PROFILE_OWNER_LABEL[g]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Platform name"
              help={isTaken ? <span className="text-warning">{newName.trim()} is already in this list. Edit that row instead.</span> : "Press Enter to add. Escape closes."}
            >
              <Input
                autoFocus
                value={newName}
                placeholder="Platform name"
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setNewName("");
                    setAdding(false);
                  }
                  if (e.key === "Enter") addNow();
                }}
              />
            </Field>
            <div className="flex gap-2">
              <Button disabled={!newName.trim() || isTaken} onClick={addNow}>
                Add
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setNewName("");
                  setAdding(false);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        </Card>
      )}

      {wide ? (
        <TableFrame rows={sorted.length} density="standard" groups={new Set(sorted.map((e) => e.belongsTo)).size}>
          <DataTable<ProfileEntry>
            data={sorted}
            columns={columns}
            getRowId={(e) => e.id}
            searchText={(e) => `${e.platform} ${e.profileUrl ?? ""}`}
            searchPlaceholder="Find a platform…"
            exportName="ranklens-client-profiles"
            density="standard"
            toolbarLeft={actions}
            groupBy={{ key: (e) => PROFILE_OWNER_LABEL[e.belongsTo], heading: (name, rs) => `${name} · ${rs.length}` }}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <Toolbar left={actions} />
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Find a platform…" label="Find a platform" className="sm:max-w-none" />
          <ProfileCards rows={cardRows} onRemove={setRemoving} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Everything on this tab saves as you change it.</p>

      <Dialog open={!!removing} onOpenChange={(v) => !v && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {removing?.platform}?</DialogTitle>
            <DialogDescription>It comes off this list, along with its link, status and ticks. This can't be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) void deleteProfile(removing.id);
                setRemoving(null);
              }}
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** "09:00" → "9:00 AM": the hours as people say them. */
function fmtHours(t: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? "");
  if (!m) return t ?? "";
  const h = Number(m[1]);
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** The client's own Google listing from the daily Google Maps checks (free), and every category those checks show. */
interface ListingRead {
  own: OwnListing | null;
  suggestions: string[];
}

function useOwnListing(project: { id: string; name?: string; client?: string; business?: BusinessFacts | null; homePoint?: { cid?: string | null; confirmedAt?: number | null } | null } | undefined): ListingRead {
  const [read, setRead] = React.useState<ListingRead>({ own: null, suggestions: [] });
  const id = project?.id;
  const identityKey = project ? JSON.stringify(mapsIdentity(project as never, projectDomain(project as never))) : "";
  React.useEffect(() => {
    if (!id || !project) return;
    let live = true;
    latestMapsChecks(id, 40).then(
      (checks) => {
        if (!live) return;
        const cs = checks.map((c) => ({ checkedAt: c.checkedAt, items: c.items as unknown as ListingItem[] }));
        setRead({ own: ownListingOf(cs, mapsIdentity(project as never, projectDomain(project as never))), suggestions: categoriesSeen(cs) });
      },
      () => live && setRead({ own: null, suggestions: [] }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, identityKey]);
  return read;
}

/**
 * The Google Business Profile's categories, as Google words them: the primary one (filled from the client's own listing in the
 * Google Maps checks when RankLens has seen it) and the additional ones, typed with the categories nearby businesses use as suggestions.
 */
function GbpCategories({ b, onPatch, listing, categoryLine }: { b: BusinessFacts; onPatch: (p: Partial<BusinessFacts>) => void; listing: ListingRead; categoryLine?: React.ReactNode }) {
  const [adding, setAdding] = React.useState("");
  const extra = b.gbpAdditionalCategories ?? [];
  const seen = listing.own?.category;
  // Google shows the category that fits the search, so it is the one shown most often, and says how often.
  const shownText = listing.own?.categoryShown && listing.own.categoryShown.of > 1 ? ` on ${listing.own.categoryShown.times} of ${listing.own.categoryShown.of} Google Maps checks (it changes with the search)` : ` (Google Maps check of ${listing.own ? fmtDateTime(listing.own.checkedAt) : ""})`;
  const listId = "gbp-category-suggestions";
  function add(v: string) {
    const t = v.trim();
    if (!t || extra.some((x) => x.toLowerCase() === t.toLowerCase()) || t.toLowerCase() === (b.gbpPrimaryCategory ?? "").toLowerCase()) return setAdding("");
    onPatch({ gbpAdditionalCategories: [...extra, t] });
    setAdding("");
  }
  return (
    <div className="space-y-3 sm:col-span-2">
      <datalist id={listId}>
        {listing.suggestions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Business Profile primary category" help="Exactly as Google shows it on the profile, e.g. “Car detailing service”.">
          <Input list={listId} value={b.gbpPrimaryCategory ?? ""} onChange={(e) => onPatch({ gbpPrimaryCategory: e.target.value || undefined })} placeholder="Car detailing service" />
        </Field>
        <Field label="Additional categories" help="Press Enter after each one.">
          <Input
            list={listId}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(adding);
              }
            }}
            onBlur={() => adding && add(adding)}
            placeholder="Auto window tinting service"
          />
        </Field>
      </div>
      {extra.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {extra.map((c) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-xs">
              {c}
              <button type="button" aria-label={`Remove ${c}`} className="text-muted-foreground hover:text-foreground" onClick={() => onPatch({ gbpAdditionalCategories: extra.filter((x) => x !== c) })}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {(() => {
        const notSaved = (listing.own?.additionalCategories ?? []).filter((x) => x.toLowerCase() !== (b.gbpPrimaryCategory ?? "").toLowerCase() && !extra.some((y) => y.toLowerCase() === x.toLowerCase()));
        if (!notSaved.length) return null;
        return (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              Google also lists <span className="font-medium text-foreground">{notSaved.join(", ")}</span> on {listing.own?.title ?? "this business"}'s profile.
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => onPatch({ gbpAdditionalCategories: [...extra, ...notSaved] })}>
              Add {notSaved.length === 1 ? "it" : "them"}
            </Button>
          </div>
        );
      })()}
      {seen && seen.toLowerCase() !== (b.gbpPrimaryCategory ?? "").toLowerCase() &&
        (b.gbpPrimaryCategory ? (
          // A saved category that differs is a warning, never replaced silently: either one may be the wrong one.
          <Note tone="warning" actions={<Button type="button" size="sm" variant="outline" onClick={() => onPatch({ gbpPrimaryCategory: seen })}>Use Google's</Button>}>
            The primary category here is <span className="font-medium">{b.gbpPrimaryCategory}</span>, but Google shows <span className="font-medium">{seen}</span> for {listing.own?.title ?? "this business"}{shownText}. Check which is right.
          </Note>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              Google shows <span className="font-medium text-foreground">{seen}</span> as {listing.own?.title ?? "this business"}'s category{shownText}.
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => onPatch({ gbpPrimaryCategory: seen })}>
              Use it
            </Button>
          </div>
        ))}
      {categoryLine}
    </div>
  );
}
