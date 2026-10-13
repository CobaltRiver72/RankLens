// ---------------------------------------------------------------------------
// Services — what the client sells, and everything that decides whether it is
// working: the page, the keywords, the links pointing at it, and the price.
//
// Link counts and tracking state are DERIVED, never stored: the reconciled
// backlinks and the tracked-keyword roster are the record, and a copied number
// would be wrong the moment either changes.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { seedBrands, allBrands, addBrand, brandId, BRAND_CATEGORY_LABEL, type Brand, type BrandCategory } from "@/lib/schema/brands";
import { createServicesFromPages } from "@/lib/client/services";
import { Sparkles } from "lucide-react";
import { parsePrice, describePrice, priceProblem, currencyForCountry } from "@/lib/schema/price";
import { safeHref } from "@/lib/safeHref";
import { PAGE_KIND_LABEL, type PageKind } from "@/lib/schema/pageKinds";
import type { SitePage } from "@/lib/schema/sitePages";
import { ChevronRight, Plus, Trash2, Wrench, ExternalLink } from "lucide-react";
import { db } from "@/lib/db";
import { useLinkEntities } from "@/lib/useBacklinks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { cn, fmtInt } from "@/lib/utils";
import {
  addService,
  deleteService,
  linkCountsByService,
  upsertService,
  type ServicePage,
  type ServiceTier,
} from "@/lib/client/services";
import { trackKeyword, untrackKeyword, setKeywordTier } from "@/lib/rank/roster";
import type { TrackedKeyword } from "@/lib/rank/types";

export function Services({ projectId }: { projectId: string }) {
  const services =
    useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const tracked =
    useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]) ?? [];
  const links = useLinkEntities(projectId);
  const counts = React.useMemo(() => linkCountsByService(services, links), [services, links]);
  const trackedByQuery = React.useMemo(
    () => new Map(tracked.map((t) => [t.query.toLowerCase(), t])),
    [tracked],
  );
  const [note, setNote] = React.useState("");
  React.useEffect(() => { setNote(""); }, [projectId]);
  // The currency a bare "$" means for THIS business, so the reading shown
  // under each price box is the one the markup will publish.
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const currency = currencyForCountry(project?.business?.addressCountry);

  const [openId, setOpenId] = React.useState<string | null>(null);
  const [newName, setNewName] = React.useState("");

  const sorted = React.useMemo(
    () => [...services].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)),
    [services],
  );

  // The pages this client actually publishes, so a service is mapped to a real
  // URL rather than one typed from memory. Service-ish kinds first because that
  // is what is nearly always wanted, but every page stays reachable — a service
  // sold from an unusual page is a real thing, and hiding it would just send the
  // operator back to typing.
  const inventory = useLiveQuery(
    () => db.sitePage.where("projectId").equals(projectId).toArray(),
    [projectId],
  );
  const pageChoices = React.useMemo(() => {
    const rank = (k?: PageKind) => (k === "service" ? 0 : k === "serviceshub" ? 1 : k === "home" ? 2 : 3);
    return (inventory ?? [])
      .slice()
      .sort((a, b) => rank(a.kind) - rank(b.kind) || a.url.localeCompare(b.url));
  }, [inventory]);

  // Create-only, so a corrected URL or a hand-added brand survives. Cheap enough
  // to run on mount; it does nothing at all once the catalogue is in place.
  React.useEffect(() => { void seedBrands(); }, []);
  const brands = useLiveQuery(() => allBrands(), []);

  // How many crawled service pages still have no service record. The number is
  // the whole point of the button: it is the gap between what the crawl found
  // and what the markup can say.
  const unmapped = React.useMemo(() => {
    const taken = new Set(services.map((s) => s.urlKey).filter(Boolean));
    return (inventory ?? []).filter(
      (p) => p.kindConfirmed && (p.kind === "service" || p.kind === "serviceshub") && !taken.has(p.urlKey),
    ).length;
  }, [inventory, services]);

  async function addFromCrawl() {
    const r = await createServicesFromPages(projectId);
    setNote(
      r.created === 0
        ? "Every crawled service page already has a service."
        : `Added ${r.created}. Their names are proposed from the page URLs — confirm or correct each one and it starts publishing.`,
    );
  }

  async function add() {
    const n = newName.trim();
    if (!n) return;
    const id = await addService(projectId, n);
    setNewName("");
    setOpenId(id);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={newName}
          placeholder="Add a service — e.g. Ceramic Coating"
          className="h-9 max-w-xs"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <Button size="sm" onClick={() => void add()} disabled={!newName.trim()}>
          <Plus className="h-4 w-4" /> Add service
        </Button>
        {unmapped > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void addFromCrawl()}
            title="The crawl already knows which pages sell something. This maps them; you name them."
          >
            <Sparkles className="h-4 w-4" /> Add {unmapped} from the crawl
          </Button>
        )}
      </div>

      {note && <p className="text-xs text-muted-foreground">{note}</p>}

      {sorted.length === 0 ? (
        <EmptyState
          icon={Wrench}
          title="No services yet"
          description="Add what this client sells. Each one holds its page, its keywords, the brands and tiers they offer, and the links pointing at it."
        />
      ) : (
        <div className="space-y-2">
          {sorted.map((s) => (
            <ServiceCard
              pageChoices={pageChoices}
              brandCatalogue={brands ?? []}
              key={s.id}
              service={s}
              projectId={projectId}
              currency={currency}
              counts={counts.get(s.id) ?? { links: 0, refDomains: 0 }}
              trackedByQuery={trackedByQuery}
              open={openId === s.id}
              onToggle={() => setOpenId(openId === s.id ? null : s.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ServiceCard({
  service,
  projectId,
  currency,
  counts,
  trackedByQuery,
  pageChoices,
  brandCatalogue,
  open,
  onToggle,
}: {
  service: ServicePage;
  projectId: string;
  currency: string;
  counts: { links: number; refDomains: number };
  trackedByQuery: Map<string, TrackedKeyword>;
  pageChoices: SitePage[];
  brandCatalogue: Brand[];
  open: boolean;
  onToggle: () => void;
}) {
  const save = (p: Partial<ServicePage>) => void upsertService({ ...service, ...p });
  const kws = service.keywords ?? [];
  const money = kws.filter((k) => trackedByQuery.get(k.toLowerCase())?.tier === "money").length;

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-soft">
      <button
        className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30", open && "bg-muted/30")}
        onClick={onToggle}
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1">
          <span
            className={"block truncate font-medium " + (service.nameConfirmed === false ? "italic text-muted-foreground" : "")}
            title={service.nameConfirmed === false ? "Proposed from the page URL — correct it below, or press Confirm, and it starts publishing" : undefined}
          >
            {service.name}
            {service.nameConfirmed === false && <span className="ml-1 text-[10px] not-italic">proposed</span>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {service.url ? service.url.replace(/^https?:\/\//, "") : "No page yet"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          <span title="Backlinks pointing at this page">
            <span className="font-semibold text-foreground">{fmtInt(counts.links)}</span> links
            {counts.refDomains > 0 && ` / ${fmtInt(counts.refDomains)} dom`}
          </span>
          <span title="Keywords on this page">
            <span className="font-semibold text-foreground">{kws.length}</span> kw
            {money > 0 && <span className="ml-1 text-primary">· {money} money</span>}
          </span>
          {service.core && <Badge title={service.mainKeyword ? `Main keyword: ${service.mainKeyword}` : "Core service"}>Core</Badge>}
          {(service.tiers?.length ?? 0) > 0 && <Badge variant="muted">{service.tiers!.length} tiers</Badge>}
        </span>
      </button>

      {open && (
        <div className="space-y-4 border-t px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Service name</span>
              <span className="flex items-center gap-1">
                <Input
                  className="h-9"
                  defaultValue={service.name}
                  placeholder="Ceramic Coating"
                  // Editing IS agreeing: a name somebody has read and changed, or
                  // read and left alone, is no longer this app's guess.
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v) save({ name: v, nameConfirmed: true });
                  }}
                />
                {service.nameConfirmed === false && (
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => save({ nameConfirmed: true })}>
                    Confirm
                  </Button>
                )}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {service.nameConfirmed === false
                  ? "Proposed from the page URL. Nothing is published under it until you agree."
                  : "What the client calls it — this is the name that reaches the markup."}
              </span>
            </label>

            <PagePicker
              value={service.url}
              valueKey={service.urlKey}
              choices={pageChoices}
              onChange={(url) => save({ url })}
            />
            <BrandPicker
              chosen={service.brands ?? []}
              catalogue={brandCatalogue}
              onChange={(v) => save({ brands: v })}
            />
          </div>

          <div className="flex flex-wrap items-end gap-4 rounded-md border bg-muted/20 px-3 py-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={!!service.core} onChange={(e) => save({ core: e.target.checked || undefined })} />
              <span>
                <span className="font-medium">Core service</span>
                <span className="block text-[11px] text-muted-foreground">One the client most wants to win. LinkMap and Market read it.</span>
              </span>
            </label>
            <label className="min-w-0 flex-1 space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Main keyword</span>
              <select
                className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm"
                value={service.mainKeyword ?? ""}
                onChange={(e) => save({ mainKeyword: e.target.value || undefined })}
              >
                <option value="">None picked</option>
                {[...trackedByQuery.values()]
                  .filter((k) => k.status === "active")
                  .sort((a, b) => Number(!kws.some((x) => x.toLowerCase() === a.query.toLowerCase())) - Number(!kws.some((x) => x.toLowerCase() === b.query.toLowerCase())) || a.query.localeCompare(b.query))
                  .map((k) => (
                    <option key={k.id} value={k.query}>
                      {k.query}
                      {k.tier === "money" ? " · money" : ""}
                    </option>
                  ))}
              </select>
              <span className="block text-[11px] text-muted-foreground">The tracked keyword this service's competitors are chosen on.</span>
            </label>
          </div>

          <KeywordField
            projectId={projectId}
            pageUrl={service.url}
            keywords={kws}
            trackedByQuery={trackedByQuery}
            onChange={(v) => save({ keywords: v })}
          />

          <TierEditor tiers={service.tiers ?? []} currency={currency} onChange={(t) => save({ tiers: t })} />

          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Notes</span>
            <textarea
              defaultValue={service.notes ?? ""}
              rows={2}
              onBlur={(e) => save({ notes: e.target.value.trim() || undefined })}
              className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-ring"
            />
          </label>

          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-destructive"
              // Asked first: one click took the tiers, brands and keywords
              // with it, with nothing to bring them back.
              onClick={() => {
                if (!window.confirm(`Remove ${service.name}? Its tiers, brands and keywords go with it.`)) return;
                void deleteService(service.id);
              }}
            >
              <Trash2 className="h-4 w-4" /> Remove service
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A comma-or-newline list edited as one field, stored as an array. */

/**
 * Keywords for this page, each a chip that can be pushed into the SERP Tracker
 * roster and flagged as money.
 *
 * The chip writes trackedKeyword directly, so a keyword named here is tracked
 * everywhere — there is no second keyword list to keep in step.
 */
function KeywordField({
  projectId,
  pageUrl,
  keywords,
  trackedByQuery,
  onChange,
}: {
  projectId: string;
  pageUrl?: string;
  keywords: string[];
  trackedByQuery: Map<string, TrackedKeyword>;
  onChange: (v: string[]) => void;
}) {
  const [draft, setDraft] = React.useState("");

  function addMany(raw: string) {
    const next = [...keywords];
    for (const k of raw.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
      if (!next.some((e) => e.toLowerCase() === k.toLowerCase())) next.push(k);
    }
    onChange(next);
    setDraft("");
  }

  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">Target keywords</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {keywords.map((k) => {
          const t = trackedByQuery.get(k.toLowerCase());
          const isMoney = t?.tier === "money";
          const isTracked = t?.status === "active";
          return (
            <span
              key={k}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
                isMoney ? "border-primary bg-primary/10" : "bg-card",
              )}
            >
              <span>{k}</span>
              <button
                type="button"
                title={isMoney ? "Money keyword — click to unmark" : "Mark as a money keyword"}
                className={cn("px-0.5 font-semibold", isMoney ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                onClick={() => {
                  if (isMoney) void setKeywordTier(projectId, k, undefined);
                  else void trackKeyword(projectId, k, { tier: "money", pageUrl });
                }}
              >
                $
              </button>
              <button
                type="button"
                title={isTracked ? "Tracked in SERP Tracker — click to retire" : "Track rankings for this keyword"}
                className={cn("px-0.5", isTracked ? "text-emerald-600" : "text-muted-foreground hover:text-foreground")}
                onClick={() => {
                  if (isTracked) void untrackKeyword(projectId, k);
                  else void trackKeyword(projectId, k, { pageUrl });
                }}
              >
                ●
              </button>
              <button
                type="button"
                title="Remove from this page"
                className="px-0.5 text-muted-foreground hover:text-destructive"
                onClick={() => onChange(keywords.filter((x) => x !== k))}
              >
                ×
              </button>
            </span>
          );
        })}
      </div>
      <Input
        className="h-8 max-w-md"
        value={draft}
        placeholder="Add keywords — comma separated, Enter to add"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            addMany(draft);
          }
        }}
      />
      <p className="text-[11px] text-muted-foreground">
        ● tracks rankings in SERP Tracker · $ marks it a money keyword. Both write the same roster,
        so nothing has to be kept in step by hand.
      </p>
    </div>
  );
}

/**
 * A box that writes when you leave it, not on every keystroke.
 *
 * The tier fields were bound straight to the stored record and wrote it on
 * each key. React puts a controlled box back to its value until the database
 * round trip comes home, so the caret jumped to the end on every keystroke and
 * a fast typist lost letters — and each letter was a write, a re-render of
 * every card and a recount of every backlink.
 */
function BlurInput({
  value,
  onCommit,
  ...rest
}: { value: string; onCommit: (v: string) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "onBlur">) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  return (
    <Input
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

function TierEditor({
  tiers,
  currency,
  onChange,
}: {
  tiers: ServiceTier[];
  currency: string;
  onChange: (t: ServiceTier[]) => void;
}) {
  function set(i: number, patch: Partial<ServiceTier>) {
    onChange(tiers.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Tiers &amp; pricing</span>
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => onChange([...tiers, { name: "" }])}>
          + add tier
        </button>
      </div>
      {tiers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No tiers yet.</p>
      ) : (
        <div className="space-y-1.5">
          {tiers.map((t, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <BlurInput className="h-8 w-40" value={t.name} placeholder="Tier name" onCommit={(v) => set(i, { name: v })} />
              <PriceField value={t.price ?? ""} currency={currency} onChange={(v) => set(i, { price: v })} />
              <BlurInput className="h-8 w-32" value={t.warranty ?? ""} placeholder="Warranty" onCommit={(v) => set(i, { warranty: v })} />
              <BlurInput className="h-8 min-w-[10rem] flex-1" value={t.notes ?? ""} placeholder="Notes" onCommit={(v) => set(i, { notes: v })} />
              <button type="button" className="p-1 text-muted-foreground hover:text-destructive" onClick={() => onChange(tiers.filter((_, idx) => idx !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Pick the page from what the site actually publishes.
 *
 * A typed URL is a guess that looks like a fact, and the audit of the old
 * generator found breadcrumbs and isPartOf links pointing at 264 URLs that
 * simply did not exist. Choosing from the crawled inventory makes that whole
 * class impossible here rather than caught later.
 *
 * A URL set before the crawl existed is kept and shown as such — it is still
 * the operator's answer, just one nothing has corroborated yet.
 */
function PagePicker({
  value,
  valueKey,
  choices,
  onChange,
}: {
  value?: string;
  valueKey?: string;
  choices: SitePage[];
  onChange: (url: string | undefined) => void;
}) {
  // Matched on urlKey, not on the URL as typed. The app already has one answer
  // to "is this the same page" — the canonical key that backlinks, services and
  // the inventory all join on — and a second, stricter answer here would report
  // a page as missing over a trailing slash. Which it did, on real data, within
  // a minute of this field existing.
  const match = React.useMemo(
    () => choices.find((c) => (valueKey ? c.urlKey === valueKey : c.url === value)),
    [choices, value, valueKey],
  );
  const known = !!match;
  return (
    <label className="space-y-1">
      <span className="text-xs font-medium text-muted-foreground">Page</span>
      <span className="flex items-center gap-1">
        <select
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          value={match ? match.url : value ? "__unlisted__" : ""}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "__unlisted__") return;
            onChange(v || undefined);
          }}
        >
          <option value="">— no page yet —</option>
          {value && !known && <option value="__unlisted__">{value.replace(/^https?:\/\//, "")} (not in the crawl)</option>}
          {choices.map((c) => (
            <option key={c.id} value={c.url}>
              {pathOnly(c.url)}
              {c.kind ? `  ·  ${PAGE_KIND_LABEL[c.kind]}${c.kindConfirmed ? "" : "?"}` : ""}
            </option>
          ))}
        </select>
        {/* http(s) only: a service's URL can arrive from an import or a vault
            sync, and React renders a javascript: href as given. */}
        {safeHref(value) && (
          <a href={safeHref(value)} target="_blank" rel="noopener noreferrer" className="shrink-0 p-1 text-muted-foreground hover:text-primary">
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
      </span>
      <span className="block text-[11px] text-muted-foreground">
        {choices.length === 0
          ? "Crawl the site on the Schema view and these fill in."
          : value && !known
            ? "This URL is not in the crawled inventory — re-crawl, or pick the real page."
            : "Set this and the link count above fills itself from your imported backlinks."}
      </span>
    </label>
  );
}

/**
 * Brands from the catalogue, with anything already typed kept.
 *
 * Stored as NAMES rather than ids so the existing free-text entries keep working
 * untouched and remain readable in an export. A name that matches the catalogue
 * gains an official URL and, once looked up, a Wikidata entry; one that does not
 * is still a perfectly good brand and simply carries less.
 */
function BrandPicker({
  chosen,
  catalogue,
  onChange,
}: {
  chosen: string[];
  catalogue: Brand[];
  onChange: (v: string[]) => void;
}) {
  const known = React.useMemo(() => new Map(catalogue.map((b) => [b.id, b])), [catalogue]);
  const unlisted = chosen.filter((c) => !known.has(brandId(c)));
  const available = React.useMemo(
    () => catalogue.filter((b) => !chosen.some((c) => brandId(c) === b.id)),
    [catalogue, chosen],
  );
  const uncategorised = available.filter((b) => (b.categories ?? []).length === 0);
  const [adding, setAdding] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newUrl, setNewUrl] = React.useState("");
  const [newCat, setNewCat] = React.useState<BrandCategory | "">("");
  return (
    <div className="space-y-1">
      <span className="text-xs font-medium text-muted-foreground">Brands used</span>
      <div className="flex flex-wrap gap-1.5 rounded-md border bg-background p-2">
        {chosen.length === 0 && <span className="text-xs text-muted-foreground">None yet.</span>}
        {chosen.map((name) => {
          const b = known.get(brandId(name));
          return (
            <span
              key={name}
              title={b ? b.url : "Not in the catalogue — kept as you typed it"}
              className={
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs " +
                (b ? "bg-primary/10 text-primary" : "border border-dashed text-muted-foreground")
              }
            >
              {name}
              <button
                type="button"
                className="hover:text-destructive"
                onClick={() => onChange(chosen.filter((c) => c !== name))}
              >
                ×
              </button>
            </span>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5">
        <select
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
          value=""
          onChange={(e) => {
            const b = known.get(e.target.value);
            if (b && !chosen.some((c) => brandId(c) === b.id)) onChange([...chosen, b.name]);
          }}
        >
          <option value="">Add a brand…</option>
          {/* Grouped, because the catalogue outgrew a flat list the moment it
              stopped being fixed at 35 rows — and because grouping is the one
              read that gives Brand.categories, and its multiEntry index, a
              job. */}
          {GROUPS.map(([cat, label]) => {
            const rows = available.filter((b) => b.categories.includes(cat));
            return rows.length === 0 ? null : (
              <optgroup key={cat} label={label}>
                {rows.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </optgroup>
            );
          })}
          {uncategorised.length > 0 && (
            <optgroup label="Other">
              {uncategorised.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <Button
          size="sm"
          variant="ghost"
          className="h-8 shrink-0 px-2 text-xs"
          onClick={() => setAdding((v) => !v)}
          title="Add a film line or product the catalogue does not have yet"
        >
          <Plus className="h-3.5 w-3.5" /> New
        </Button>
      </div>

      {/* The catalogue is not a fixed list. Film lines are discontinued,
          manufacturers rename, and a shop takes on something new — and until
          this existed a brand outside the 35 shipped rows could not be entered
          at all, because the only way in was a dropdown over the catalogue.
          No Wikidata id is asked for or invented: a name and the official site
          are both checkable by looking, and a guessed identifier is a false
          claim about a company. */}
      {adding && (
        <div className="space-y-1.5 rounded-md border border-dashed p-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              className="h-8 w-40"
              placeholder="Brand or film line"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Input
              className="h-8 w-48"
              placeholder="Official site (optional)"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
            />
            <select
              className="h-8 rounded-md border bg-background px-2 text-xs"
              value={newCat}
              onChange={(e) => setNewCat(e.target.value as BrandCategory | "")}
            >
              <option value="">What is it? (optional)</option>
              {GROUPS.map(([cat, label]) => (
                <option key={cat} value={cat}>
                  {label}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              className="h-8"
              disabled={!newName.trim()}
              onClick={() => {
                const name = newName.trim();
                void addBrand(name, {
                  url: newUrl.trim() || undefined,
                  categories: newCat ? [newCat] : [],
                }).then(() => {
                  if (!chosen.some((c) => brandId(c) === brandId(name))) onChange([...chosen, name]);
                  setNewName("");
                  setNewUrl("");
                  setNewCat("");
                  setAdding(false);
                });
              }}
            >
              Add
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Added to the catalogue for every client, and used in this service straight away. It
            publishes its name and official site; no Wikidata link is invented for it.
          </p>
        </div>
      )}

      {unlisted.length > 0 && (
        <span className="block text-[11px] text-muted-foreground">
          {unlisted.join(", ")} {unlisted.length === 1 ? "is" : "are"} not in the catalogue — kept as typed, with no official link. Use New to add {unlisted.length === 1 ? "it" : "them"}.
        </span>
      )}
    </div>
  );
}

/** The catalogue's own groupings, in the order a shop thinks about them. */
const GROUPS: [BrandCategory, string][] = (
  ["ppf", "window-film", "ceramic-coating", "vinyl-wrap", "audio", "detailing-chemical"] as BrandCategory[]
).map((c) => [c, BRAND_CATEGORY_LABEL[c]]);

/**
 * A price field that says what it understood.
 *
 * The old editor accepted anything and silently discarded whatever it could not
 * parse at emit time — five of seven ordinary formats vanished between the field
 * and the markup. Here the interpretation is shown next to the box while it is
 * being typed, so "Call for pricing" is visibly kept-but-not-a-number rather
 * than appearing to have worked and then disappearing.
 */
function PriceField({ value, currency, onChange }: { value: string; currency: string; onChange: (v: string) => void }) {
  // Written on blur like the other tier boxes (see BlurInput); the reading
  // below follows what is being typed, so it still says what it understood
  // before anything is stored — in the currency the markup will use.
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const parsed = parsePrice(draft, currency);
  const said = describePrice(parsed);
  const problem = priceProblem(parsed);
  return (
    <span className="flex flex-col">
      <Input
        className="h-8 w-28"
        value={draft}
        placeholder="Price"
        title={
          draft.trim() && !parsed.ok
            ? parsed.ambiguous
              ? "Several numbers here and no way to tell which is the price — nothing will be published until there is one price per tier"
              : "Kept as written — no Offer will be published for it"
            : said
        }
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== value) onChange(draft);
        }}
      />
      {draft.trim() && (
        <span className={"mt-0.5 text-[10px] " + (parsed.ok ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400")}>
          {parsed.ok ? said : problem}
        </span>
      )}
    </span>
  );
}

/** Just the path, so a dropdown of 60 URLs stays readable. */
function pathOnly(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + (u.search || "");
  } catch {
    return url;
  }
}
