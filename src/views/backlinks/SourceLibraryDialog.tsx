import * as React from "react";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import * as Select from "@radix-ui/react-select";
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  ChevronDown,
  Check,
  Library,
  Sparkles,
  ShieldAlert,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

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
  { value: "gmb", label: "GMB / profile" },
  { value: "website", label: "Website" },
];

const PRIORITY_OPTIONS: Array<{ value: SourcePriority; label: string }> = [
  { value: "must-have", label: "Must-have (pre-launch)" },
  { value: "core", label: "Core" },
  { value: "recommended", label: "Recommended" },
  { value: "optional", label: "Optional" },
];


const PRIORITY_VARIANT: Record<SourcePriority, "default" | "secondary" | "muted" | "danger"> = {
  "must-have": "danger",
  core: "default",
  recommended: "secondary",
  optional: "muted",
};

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

export function SourceLibraryDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const library = useSourceLibrary();
  // Only while open: this dialog is mounted (closed) on every Sources visit, and
  // the suggestions read every project's referring domains.
  const suggestions = usePortfolioSuggestions(open);

  const [showForm, setShowForm] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<FormState>(EMPTY_FORM);
  const [search, setSearch] = React.useState("");
  const [catFilter, setCatFilter] = React.useState<SourceCategory | "all">("all");
  const [loadMsg, setLoadMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Fresh slate whenever the dialog is (re)opened.
  React.useEffect(() => {
    if (open) {
      setShowForm(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      setSearch("");
      setCatFilter("all");
      setLoadMsg(null);
      setBusy(false);
    }
  }, [open]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  }

  function openEdit(entry: SourceLibraryEntry) {
    setEditingId(entry.id);
    setForm(formFromEntry(entry));
    setShowForm(true);
  }

  const domainKeyValid = form.domainKey.trim().length > 0;

  async function saveForm() {
    if (!domainKeyValid || busy) return;
    setBusy(true);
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
    } finally {
      setBusy(false);
    }
  }

  async function runLoadStarter() {
    if (busy) return;
    setBusy(true);
    setLoadMsg(null);
    try {
      const { added, updated, skipped } = await loadStarterLibrary();
      setLoadMsg(
        `Added ${added}${updated ? `, refreshed ${updated}` : ""}, skipped ${skipped} already up to date.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function addSuggestion(domainKey: string, displayHost: string) {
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
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return library.filter((e) => {
      if (catFilter !== "all" && e.category !== catFilter) return false;
      if (!q) return true;
      if (e.name.toLowerCase().includes(q)) return true;
      if (e.domainKey.toLowerCase().includes(q)) return true;
      return (e.aliases ?? []).some((a) => a.toLowerCase().includes(q));
    });
  }, [library, search, catFilter]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Source Library</DialogTitle>
          <DialogDescription>
            The global, cross-client checklist of referring domains every local business should
            have. Per client, the gap is this library minus their imported referring domains.
          </DialogDescription>
        </DialogHeader>

        {/* Top actions */}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void runLoadStarter()} disabled={busy}>
            <Library className="h-4 w-4" />
            Load starter library
          </Button>
          <Button size="sm" onClick={openAdd} disabled={busy}>
            <Plus className="h-4 w-4" />
            Add source
          </Button>
          {loadMsg && <span className="text-xs text-muted-foreground">{loadMsg}</span>}
        </div>

        {/* Add / edit form */}
        {showForm && (
          <div className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">
                {editingId ? "Edit source" : "Add source"}
              </h4>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="Yelp"
                />
              </Field>
              <Field label="Domain key" hint="registrable domain, e.g. yelp.com" required>
                <Input
                  value={form.domainKey}
                  onChange={(e) => set("domainKey", e.target.value)}
                  placeholder="yelp.com"
                />
              </Field>
              <Field label="Aliases" hint="comma-separated registrable domains">
                <Input
                  value={form.aliases}
                  onChange={(e) => set("aliases", e.target.value)}
                  placeholder="yp.com, yellowpages.com"
                />
              </Field>
              <Field label="Industry tags" hint="comma-separated; default universal">
                <Input
                  value={form.industryTags}
                  onChange={(e) => set("industryTags", e.target.value)}
                  placeholder={UNIVERSAL}
                />
              </Field>
              <Field label="Category">
                <PickSelect
                  value={form.category}
                  onValueChange={(v) => set("category", v as SourceCategory)}
                  placeholder="Category"
                  className="w-full"
                >
                  {CATEGORY_OPTIONS.map((o) => (
                    <PickItem key={o.value} value={o.value} label={o.label} />
                  ))}
                </PickSelect>
              </Field>
              <Field label="Applies to">
                <PickSelect
                  value={form.appliesTo}
                  onValueChange={(v) => set("appliesTo", v as SourceAppliesTo)}
                  placeholder="Applies to"
                  className="w-full"
                >
                  {APPLIES_TO_OPTIONS.map((o) => (
                    <PickItem key={o.value} value={o.value} label={o.label} />
                  ))}
                </PickSelect>
              </Field>
              <Field label="Priority">
                <PickSelect
                  value={form.priority}
                  onValueChange={(v) => set("priority", v as SourcePriority)}
                  placeholder="Priority"
                  className="w-full"
                >
                  {PRIORITY_OPTIONS.map((o) => (
                    <PickItem key={o.value} value={o.value} label={o.label} />
                  ))}
                </PickSelect>
              </Field>
              <Field label="Submit URL">
                <Input
                  value={form.submitUrl}
                  onChange={(e) => set("submitUrl", e.target.value)}
                  placeholder="https://biz.yelp.com/"
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Notes">
                  <Input
                    value={form.notes}
                    onChange={(e) => set("notes", e.target.value)}
                    placeholder="Optional context"
                  />
                </Field>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                }}
              >
                Cancel
              </Button>
              <Button size="sm" onClick={() => void saveForm()} disabled={!domainKeyValid || busy}>
                {editingId ? "Save changes" : "Add source"}
              </Button>
            </div>
          </div>
        )}

        {/* Search + category filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-48">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or domain…"
              className="pl-8"
            />
          </div>
          <PickSelect
            value={catFilter}
            onValueChange={(v) => setCatFilter(v as SourceCategory | "all")}
            placeholder="All categories"
            className="min-w-40"
          >
            <PickItem value="all" label="All categories" />
            {CATEGORY_OPTIONS.map((o) => (
              <PickItem key={o.value} value={o.value} label={o.label} />
            ))}
          </PickSelect>
        </div>

        {/* Library list */}
        <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-0.5">
          {filtered.length === 0 ? (
            <p className="px-1 py-6 text-center text-sm text-muted-foreground">
              {library.length === 0
                ? "Your library is empty — load the starter library or add a source."
                : "No sources match your search."}
            </p>
          ) : (
            filtered.map((e) => (
              <div
                key={e.id}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm shadow-soft",
                  !e.active && "opacity-60",
                )}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{e.name}</span>
                    {!e.active && <Badge variant="muted">archived</Badge>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {e.domainKey}
                    {e.aliases && e.aliases.length > 0 && ` · +${e.aliases.length} alias${e.aliases.length === 1 ? "" : "es"}`}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline">{categoryLabel(e.category)}</Badge>
                    <Badge variant={PRIORITY_VARIANT[e.priority]}>{e.priority}</Badge>
                    <Badge variant="secondary">{e.appliesTo}</Badge>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void setSourceActive(e.id, !e.active)}
                    title={e.active ? "Archive" : "Restore"}
                  >
                    {e.active ? "Active" : "Archived"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => openEdit(e)}
                    title="Edit"
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <DeleteSourceButton entry={e} />
                </div>
              </div>
            ))
          )}
        </div>

        {/* Portfolio suggestions */}
        <div className="space-y-2 border-t pt-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="h-4 w-4 text-primary" />
            Portfolio suggestions
          </div>
          {suggestions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No cross-client suggestions yet — import more clients.
            </p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
              {suggestions.map((s) => (
                <div
                  key={s.domainKey}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card p-2.5 text-sm shadow-soft"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{s.displayHost}</span>
                      {s.anySpam && (
                        <Badge variant="danger">
                          <ShieldAlert className="mr-1 h-3 w-3" />
                          spam
                        </Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      in {s.projectCount} client{s.projectCount === 1 ? "" : "s"}
                      {s.bestDomainRating !== undefined && ` · DR ${s.bestDomainRating}`}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void addSuggestion(s.domainKey, s.displayHost)}
                  >
                    <Plus className="h-4 w-4" />
                    Add to library
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --- Small building blocks --------------------------------------------------

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-destructive"> *</span>}
        {hint && <span className="ml-1 font-normal opacity-70">({hint})</span>}
      </span>
      {children}
    </label>
  );
}

/** Small styled Radix Select wrapper (matches the app's inline selects). */
function PickSelect({
  value,
  onValueChange,
  placeholder,
  className,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  placeholder: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Select.Root value={value || undefined} onValueChange={onValueChange}>
      <Select.Trigger
        className={cn(
          "inline-flex h-9 items-center justify-between gap-1 rounded-md border border-input bg-card px-3 py-1 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-[60] max-h-64 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md"
        >
          <Select.Viewport className="p-1">{children}</Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function PickItem({ value, label }: { value: string; label: string }) {
  return (
    <Select.Item
      value={value}
      className="relative flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pr-7 text-sm outline-none data-[highlighted]:bg-accent"
    >
      <Select.ItemText>{label}</Select.ItemText>
      <Select.ItemIndicator className="absolute right-2">
        <Check className="h-3.5 w-3.5 text-primary" />
      </Select.ItemIndicator>
    </Select.Item>
  );
}

/**
 * Two-step delete.
 *
 * This was a single unguarded click on hand-curated GLOBAL data — one stray tap
 * removed a source for every client, with no undo and nothing on screen to say
 * it had happened. After a bulk paste of a few hundred PR domains, that is a
 * mis-click you would not notice for weeks.
 *
 * Archive is offered right next to it and is almost always what is wanted:
 * it hides the source from the checklist while keeping the row, so a category
 * decision made once is not thrown away to tidy a list.
 */
function DeleteSourceButton({ entry }: { entry: SourceLibraryEntry }) {
  const [confirming, setConfirming] = React.useState(false);

  // Any click elsewhere abandons the confirm, so it cannot sit armed on a row
  // the operator has moved on from.
  React.useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  if (!confirming) {
    return (
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setConfirming(true)}
        title={`Delete ${entry.name} from the library (asks first)`}
      >
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Button
        size="sm"
        variant="outline"
        className="h-7 border-destructive px-2 text-[11px] text-destructive hover:bg-destructive/10"
        onClick={() => void deleteSource(entry.id)}
        title="This removes it for every client"
      >
        Delete for all clients
      </Button>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  );
}
