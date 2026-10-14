import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { APPLIES_TO_LABEL, categoryLabel, PRIORITY_LABEL } from "@/views/backlinks/SourceGapRow";
import { Archive, ArchiveRestore, Library, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  addSource,
  updateSource,
  setSourceActive,
  deleteSource,
  loadStarterLibrary,
} from "@/lib/backlinks/sources";
import { useSourceLibrary, usePortfolioSuggestions } from "@/lib/useSources";
import { UNIVERSAL } from "@/lib/backlinks/sourceSeed";
import type {
  SourceCategory,
  SourceAppliesTo,
  SourcePriority,
  SourceLibraryEntry,
} from "@/lib/backlinks/types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";

const CATEGORY_OPTIONS: Array<{ value: SourceCategory; label: string }> = [
  { value: "citation", label: "Citation" },
  { value: "data-aggregator", label: "Data aggregator" },
  { value: "social", label: "Social" },
  { value: "directory", label: "Directory" },
  { value: "review", label: "Review" },
  { value: "industry", label: "Industry" },
  { value: "maps", label: "Maps" },
  { value: "other", label: "Other" },
];

const APPLIES_TO_OPTIONS: Array<{ value: SourceAppliesTo; label: string }> = [
  { value: "both", label: "Both" },
  { value: "gmb", label: "Google profile" },
  { value: "website", label: "Website" },
];

const PRIORITY_OPTIONS: Array<{ value: SourcePriority; label: string }> = [
  { value: "must-have", label: "Must have (before launch)" },
  { value: "core", label: "Core" },
  { value: "recommended", label: "Recommended" },
  { value: "optional", label: "Optional" },
];

/** How many portfolio suggestions show before "Show more". */
const SUGGESTIONS_PAGE = 8;

/** Split a comma-separated string into a trimmed, de-duped, non-empty list. */
function splitList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

interface FormState {
  name: string;
  domainKey: string;
  aliases: string;
  category: SourceCategory;
  appliesTo: SourceAppliesTo;
  industryTags: string;
  priority: SourcePriority;
  submitUrl: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  name: "",
  domainKey: "",
  aliases: "",
  category: "citation",
  appliesTo: "both",
  industryTags: UNIVERSAL,
  priority: "recommended",
  submitUrl: "",
  notes: "",
};

function formFromEntry(e: SourceLibraryEntry): FormState {
  return {
    name: e.name,
    domainKey: e.domainKey,
    aliases: (e.aliases ?? []).join(", "),
    category: e.category,
    appliesTo: e.appliesTo,
    industryTags: e.industryTags.join(", "),
    priority: e.priority,
    submitUrl: e.submitUrl ?? "",
    notes: e.notes ?? "",
  };
}

type DialogNote = { tone: "good" | "bad"; text: string; raw?: string };

export function SourceLibraryDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const library = useSourceLibrary();
  const wide = useMediaQuery(TABLE_MEDIA);
  // Only while open: this dialog is mounted (closed) on every Sources visit, and
  // the suggestions read every project's referring domains.
  const suggestions = usePortfolioSuggestions(open);

  const [showForm, setShowForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<FormState>(EMPTY_FORM);
  const [search, setSearch] = React.useState("");
  const [catFilter, setCatFilter] = React.useState<SourceCategory | "all">("all");
  const [note, setNote] = React.useState<DialogNote | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [suggestionsShown, setSuggestionsShown] = React.useState(SUGGESTIONS_PAGE);

  // Fresh slate whenever the dialog is (re)opened.
  React.useEffect(() => {
    if (open) {
      setShowForm(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      setSearch("");
      setCatFilter("all");
      setNote(null);
      setBusy(false);
      setSuggestionsShown(SUGGESTIONS_PAGE);
    }
  }, [open]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setNote(null);
    setShowForm(true);
  }

  const openEdit = React.useCallback((entry: SourceLibraryEntry) => {
    setEditingId(entry.id);
    setForm(formFromEntry(entry));
    setNote(null);
    setShowForm(true);
  }, []);

  const domainKeyValid = form.domainKey.trim().length > 0;

  async function saveForm() {
    if (!domainKeyValid || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const industryTags = splitList(form.industryTags);
      const base = {
        name: form.name.trim() || form.domainKey.trim(),
        domainKey: form.domainKey.trim().toLowerCase(),
        aliases: splitList(form.aliases).map((a) => a.toLowerCase()),
        category: form.category,
        appliesTo: form.appliesTo,
        industryTags: industryTags.length > 0 ? industryTags : [UNIVERSAL],
        priority: form.priority,
        submitUrl: form.submitUrl.trim() || undefined,
        notes: form.notes.trim() || undefined,
      };
      if (editingId) {
        // An edited seed entry stops being a seed entry. "Load starter library"
        // refreshes every entry still marked origin "seed", so without this it
        // silently put back the name, priority, submit URL and notes typed here.
        const was = library.find((e) => e.id === editingId);
        await updateSource(editingId, was?.origin === "seed" ? { ...base, origin: "manual" } : base);
      } else {
        await addSource({ ...base, origin: "manual", active: true });
      }
      setShowForm(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (e) {
      setNote({ tone: "bad", text: "Couldn't save that source. Check it and try again.", raw: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function runLoadStarter() {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const { added, updated, skipped } = await loadStarterLibrary();
      setNote({
        tone: "good",
        text: `Added ${added}${updated ? `, refreshed ${updated}` : ""}, skipped ${skipped} already up to date.`,
      });
    } catch (e) {
      setNote({ tone: "bad", text: "Couldn't load the starter library. Try again.", raw: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function addSuggestion(domainKey: string, displayHost: string) {
    setNote(null);
    try {
      await addSource({
        name: displayHost,
        domainKey: domainKey.toLowerCase(),
        aliases: [],
        category: "directory",
        appliesTo: "both",
        industryTags: [UNIVERSAL],
        priority: "optional",
        origin: "portfolio",
        active: true,
      });
    } catch (e) {
      setNote({ tone: "bad", text: `Couldn't add ${displayHost}. Try again.`, raw: e instanceof Error ? e.message : String(e) });
    }
  }

  // The category filter always applies; the words in the box apply here only for phone cards (the table has its own search).
  const filtered = React.useMemo(() => {
    const q = wide ? "" : search.trim().toLowerCase();
    return library.filter((e) => {
      if (catFilter !== "all" && e.category !== catFilter) return false;
      if (!q) return true;
      if (e.name.toLowerCase().includes(q)) return true;
      if (e.domainKey.toLowerCase().includes(q)) return true;
      return (e.aliases ?? []).some((a) => a.toLowerCase().includes(q));
    });
  }, [library, search, catFilter, wide]);

  const columns = React.useMemo<ColumnDef<SourceLibraryEntry, unknown>[]>(
    () => [
      {
        id: "source",
        accessorFn: (e) => e.name,
        header: "Source",
        size: COL_W.primary,
        meta: { label: "Source" } satisfies ColumnMetaRL,
        cell: ({ row }) => <SourceCell entry={row.original} />,
      },
      {
        id: "category",
        accessorFn: (e) => categoryLabel(e.category),
        header: "Category",
        size: COL_W.status,
        meta: { label: "Category" } satisfies ColumnMetaRL,
        cell: ({ row }) => <span className="truncate">{categoryLabel(row.original.category)}</span>,
      },
      {
        id: "priority",
        accessorFn: (e) => PRIORITY_LABEL[e.priority],
        header: "Priority",
        size: COL_W.status,
        meta: { label: "Priority" } satisfies ColumnMetaRL,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate">{PRIORITY_LABEL[row.original.priority]}</div>
            <div className="truncate text-xs text-muted-foreground">{APPLIES_TO_LABEL[row.original.appliesTo]}</div>
          </div>
        ),
      },
      {
        id: "actions",
        header: "",
        size: COL_W.text,
        enableSorting: false,
        // No meta.label: always on, and out of the Columns menu and the export.
        cell: ({ row }) => <SourceActions entry={row.original} onEdit={openEdit} />,
      },
    ],
    [openEdit],
  );

  const categoryFilter = (
    <Select aria-label="Category" value={catFilter} onChange={(e) => setCatFilter(e.target.value as SourceCategory | "all")} className="min-w-[10rem]">
      <option value="all">All categories</option>
      {CATEGORY_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  const emptyText = library.length === 0 ? "Your library is empty. Load the starter library or add a source." : "No sources match your search.";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Source library</DialogTitle>
          <DialogDescription>
            The checklist of sites every local business should be listed on, shared by every client. Each client's gaps are this
            library minus the sites already linking to them.
          </DialogDescription>
        </DialogHeader>

        {/* Top actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void runLoadStarter()} disabled={busy}>
            <Library />
            Load starter library
          </Button>
          <Button onClick={openAdd} disabled={busy}>
            <Plus />
            Add source
          </Button>
        </div>
        {note && (
          <Note tone={note.tone}>
            <span title={note.raw}>{note.text}</span>
          </Note>
        )}

        {/* Add / edit form */}
        {showForm && (
          <Card className="space-y-3 p-4">
            <h4 className="text-sm font-semibold">{editingId ? "Edit source" : "Add source"}</h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Yelp" />
              </Field>
              <Field label="Website" help="The main address, like yelp.com" required>
                <Input value={form.domainKey} onChange={(e) => set("domainKey", e.target.value)} placeholder="yelp.com" />
              </Field>
              <Field label="Other web addresses" help="Separate with commas">
                <Input value={form.aliases} onChange={(e) => set("aliases", e.target.value)} placeholder="yp.com, yellowpages.com" />
              </Field>
              <Field label="Industry tags" help={`Separate with commas. "${UNIVERSAL}" suits every client.`}>
                <Input value={form.industryTags} onChange={(e) => set("industryTags", e.target.value)} placeholder={UNIVERSAL} />
              </Field>
              <Field label="Category">
                <Select value={form.category} onChange={(e) => set("category", e.target.value as SourceCategory)} className="w-full">
                  {/* A category this form does not offer (PR, News, one you made up) still shows as what it is. */}
                  {!CATEGORY_OPTIONS.some((o) => o.value === form.category) && <option value={form.category}>{categoryLabel(form.category)}</option>}
                  {CATEGORY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Applies to">
                <Select value={form.appliesTo} onChange={(e) => set("appliesTo", e.target.value as SourceAppliesTo)} className="w-full">
                  {APPLIES_TO_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Priority">
                <Select value={form.priority} onChange={(e) => set("priority", e.target.value as SourcePriority)} className="w-full">
                  {PRIORITY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Where to sign up">
                <Input value={form.submitUrl} onChange={(e) => set("submitUrl", e.target.value)} placeholder="https://biz.yelp.com/" />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <Input value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Anything useful to know" />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                }}
              >
                Cancel
              </Button>
              <Button onClick={() => void saveForm()} disabled={!domainKeyValid || busy}>
                {editingId ? "Save changes" : "Add source"}
              </Button>
            </div>
          </Card>
        )}

        {/* Library list: one table in a dialog that scrolls once. */}
        {library.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
        ) : wide ? (
          filtered.length === 0 ? (
            <div className="space-y-3">
              <Toolbar left={categoryFilter} />
              <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
            </div>
          ) : (
            <TableFrame rows={filtered.length} density="twoLine">
              <DataTable<SourceLibraryEntry>
                data={filtered}
                columns={columns}
                getRowId={(e) => e.id}
                searchText={(e) => `${e.name} ${e.domainKey} ${(e.aliases ?? []).join(" ")}`}
                searchPlaceholder="Search name or domain…"
                search={search}
                onSearchChange={setSearch}
                exportName="ranklens-source-library-list"
                totalCount={filtered.length}
                density="twoLine"
                toolbarLeft={categoryFilter}
              />
            </TableFrame>
          )
        ) : (
          <div className="space-y-2">
            <Toolbar left={categoryFilter} />
            <SearchInput value={search} onChange={setSearch} placeholder="Search name or domain…" label="Search the library" className="sm:max-w-none" />
            <PhoneCards<SourceLibraryEntry>
              rows={filtered}
              getId={(e) => e.id}
              title={(e) => <SourceCell entry={e} />}
              stats={(e) => [
                { label: "Category", value: categoryLabel(e.category) },
                { label: "Priority", value: PRIORITY_LABEL[e.priority] },
                { label: "Applies to", value: APPLIES_TO_LABEL[e.appliesTo] },
                { label: "Library", value: <SourceActions entry={e} onEdit={openEdit} /> },
              ]}
              empty={emptyText}
            />
          </div>
        )}

        {/* Portfolio suggestions */}
        <div className="space-y-2 border-t pt-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="h-5 w-5 text-primary" aria-hidden />
            Portfolio suggestions
          </div>
          {suggestions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No suggestions yet. Import links for more clients and sites that show up for several of them will appear here.</p>
          ) : (
            <>
              <ul className="divide-y rounded-lg border">
                {suggestions.slice(0, suggestionsShown).map((s) => (
                  <li key={s.domainKey} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{s.displayHost}</span>
                        {s.anySpam && <Chip variant="bad">Spam flagged</Chip>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        in {s.projectCount} client{s.projectCount === 1 ? "" : "s"}
                        {s.bestDomainRating !== undefined && ` · DR ${s.bestDomainRating}`}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => void addSuggestion(s.domainKey, s.displayHost)}>
                      <Plus />
                      Add to library
                    </Button>
                  </li>
                ))}
              </ul>
              {suggestions.length > suggestionsShown && (
                <Button variant="ghost" size="sm" onClick={() => setSuggestionsShown((n) => n + SUGGESTIONS_PAGE)}>
                  Show more ({suggestions.length - suggestionsShown} left)
                </Button>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --- Small building blocks --------------------------------------------------

/** A library entry's name and, under it, its domain (and how many other addresses it matches). */
function SourceCell({ entry: e }: { entry: SourceLibraryEntry }) {
  const aliases = e.aliases && e.aliases.length > 0 ? ` · +${e.aliases.length} other address${e.aliases.length === 1 ? "" : "es"}` : "";
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="truncate font-medium" title={e.name}>
          {e.name}
        </span>
        {!e.active && <Chip variant="neutral">Archived</Chip>}
      </div>
      <div className="truncate text-xs text-muted-foreground" title={`${e.domainKey}${aliases}`}>
        {e.domainKey}
        {aliases}
      </div>
    </div>
  );
}

/**
 * Edit, archive (or restore), and delete.
 *
 * Delete was a single unguarded click on hand-curated GLOBAL data — one stray tap
 * removed a source for every client, with no undo and nothing on screen to say
 * it had happened. After a bulk paste of a few hundred PR domains, that is a
 * mis-click you would not notice for weeks. It asks first and says "for all clients".
 *
 * Archive is offered right next to it and is almost always what is wanted:
 * it hides the source from the checklist while keeping the row, so a category
 * decision made once is not thrown away to tidy a list.
 */
function SourceActions({ entry, onEdit }: { entry: SourceLibraryEntry; onEdit: (e: SourceLibraryEntry) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button variant="ghost" size="xs" onClick={() => onEdit(entry)} aria-label={`Edit ${entry.name}`} title={`Edit ${entry.name}`}>
        <Pencil /> Edit
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => void setSourceActive(entry.id, !entry.active)}
        title={entry.active ? `Archive ${entry.name}: keeps it, drops it out of every checklist` : `Restore ${entry.name} to the checklists`}
      >
        {entry.active ? <Archive /> : <ArchiveRestore />}
        {entry.active ? "Archive" : "Restore"}
      </Button>
      <ConfirmCost
        label="Delete for all"
        variant="ghost"
        size="xs"
        className="text-bad hover:text-bad"
        icon={<Trash2 />}
        title={`Remove ${entry.name} from the source library, for every client`}
        onConfirm={() => void deleteSource(entry.id)}
      />
    </div>
  );
}
