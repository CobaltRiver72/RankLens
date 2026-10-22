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
import { Loader2, Sparkles, Check } from "lucide-react";
import { parsePrice, describePrice, priceProblem, currencyForCountry } from "@/lib/schema/price";
import { safeHref } from "@/lib/safeHref";
import { PAGE_KIND_LABEL, type PageKind } from "@/lib/schema/pageKinds";
import type { SitePage } from "@/lib/schema/sitePages";
import { ChevronRight, Plus, Trash2, Wrench, ExternalLink, X } from "lucide-react";
import { db } from "@/lib/db";
import { useLinkEntities } from "@/lib/useBacklinks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Textarea } from "@/components/ui/textarea";
import { Toolbar } from "@/components/ui/toolbar";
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
import { KeywordLink } from "@/views/keyword/KeywordLink";
import { KeywordStateChip, useScheduledKeys } from "@/components/KeywordStateChip";
import { keywordState } from "@/lib/rank/keywordState";
import { rosterKey } from "@/lib/rank/types";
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
  const [note, setNote] = React.useState<{ tone: "info" | "bad"; text: string } | null>(null);
  const [crawling, setCrawling] = React.useState(false);
  React.useEffect(() => { setNote(null); }, [projectId]);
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
    setCrawling(true);
    setNote(null);
    try {
      const r = await createServicesFromPages(projectId);
      setNote({
        tone: "info",
        text:
          r.created === 0
            ? "Every crawled service page already has a service."
            : `Added ${r.created}. Their names are proposed from the page URLs: confirm or correct each one and it starts publishing.`,
      });
    } catch {
      setNote({ tone: "bad", text: "Couldn't add the services from the crawl. Try again." });
    } finally {
      setCrawling(false);
    }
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
      <Toolbar
        left={
          <>
            <Input
              value={newName}
              placeholder="Add a service, like Ceramic Coating"
              aria-label="New service name"
              className="w-full sm:w-72"
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void add()}
            />
            <Button onClick={() => void add()} disabled={!newName.trim()}>
              <Plus aria-hidden /> Add service
            </Button>
          </>
        }
        right={
          unmapped > 0 && (
            <Button
              variant="outline"
              disabled={crawling}
              onClick={() => void addFromCrawl()}
              title="The crawl already knows which pages sell something. This maps them; you name them."
            >
              {crawling ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} Add {unmapped} from the crawl
            </Button>
          )
        }
      />

      {note && <Note tone={note.tone}>{note.text}</Note>}

      {sorted.length === 0 ? (
        <EmptyState
          icon={Wrench}
          title="No services yet"
          description="Add what this client sells. Each one holds its page, its keywords, the brands and tiers they offer, and the links pointing at it."
        />
      ) : (
        <div className="space-y-3">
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
  const tierCount = service.tiers?.length ?? 0;
  const nameId = `svc-name-${service.id}`;
  const proposed = service.nameConfirmed === false;

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-muted/30", open && "bg-muted/30")}
        onClick={onToggle}
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1 basis-48">
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn("min-w-0 truncate font-medium", proposed && "italic text-muted-foreground")}
              title={proposed ? "Proposed from the page URL. Correct it below, or press Confirm, and it starts publishing." : undefined}
            >
              {service.name}
            </span>
            {proposed && <Chip variant="warning">proposed</Chip>}
            {service.core && <Chip title={service.mainKeyword ? `Main keyword: ${service.mainKeyword}` : "Core service"}>Core</Chip>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{service.url ? service.url.replace(/^https?:\/\//, "") : "No page yet"}</span>
        </span>
        <span className="basis-full pl-7 text-xs tabular-nums text-muted-foreground sm:basis-auto sm:pl-0 sm:text-right">
          {fmtInt(counts.links)} {counts.links === 1 ? "link" : "links"}
          {counts.refDomains > 0 && ` from ${fmtInt(counts.refDomains)} ${counts.refDomains === 1 ? "site" : "sites"}`}
          {" · "}
          {fmtInt(kws.length)} {kws.length === 1 ? "keyword" : "keywords"}
          {money > 0 && ` (${fmtInt(money)} money)`}
          {tierCount > 0 && ` · ${tierCount} ${tierCount === 1 ? "tier" : "tiers"}`}
        </span>
      </button>

      {open && (
        <div className="space-y-4 border-t p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Service name"
              htmlFor={nameId}
              help={proposed ? "Proposed from the page URL. Nothing is published under it until you agree." : "What the client calls it. This is the name that reaches the markup."}
            >
              <div id={`${nameId}-row`} className="flex items-center gap-2">
                <Input
                  id={nameId}
                  defaultValue={service.name}
                  placeholder="Ceramic Coating"
                  // Editing IS agreeing: a name somebody has read and changed, or
                  // read and left alone, is no longer this app's guess.
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v) save({ name: v, nameConfirmed: true });
                  }}
                />
                {proposed && (
                  <Button variant="outline" className="shrink-0" onClick={() => save({ nameConfirmed: true })}>
                    Confirm
                  </Button>
                )}
              </div>
            </Field>

            <PagePicker
              id={`svc-page-${service.id}`}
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

          <div className="grid gap-3 sm:grid-cols-2">
            <CheckRow
              checked={!!service.core}
              onChange={(v) => save({ core: v || undefined })}
              label={<span className="font-medium">Core service</span>}
              help="One the client most wants to win. LinkMap and Market read it."
            />
            <Field label="Main keyword" help="The tracked keyword this service's competitors are chosen on.">
              <Select className="w-full" value={service.mainKeyword ?? ""} onChange={(e) => save({ mainKeyword: e.target.value || undefined })}>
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
              </Select>
            </Field>
          </div>

          <KeywordField
            projectId={projectId}
            pageUrl={service.url}
            keywords={kws}
            mainKeyword={service.mainKeyword}
            trackedByQuery={trackedByQuery}
            onChange={(v) => save({ keywords: v })}
          />

          <TierEditor tiers={service.tiers ?? []} currency={currency} onChange={(t) => save({ tiers: t })} />

          <Field label="Notes">
            <Textarea defaultValue={service.notes ?? ""} rows={2} onBlur={(e) => save({ notes: e.target.value.trim() || undefined })} />
          </Field>

          <div className="flex justify-end border-t pt-3">
            {/* Asked first: one click took the tiers, brands and keywords
                with it, with nothing to bring them back. */}
            <ConfirmCost
              variant="destructive"
              size="sm"
              icon={<Trash2 aria-hidden />}
              label="Remove service"
              title={`Remove ${service.name}. Its tiers, brands and keywords go with it.`}
              onConfirm={() => deleteService(service.id)}
            />
          </div>
        </div>
      )}
    </Card>
  );
}

/**
 * Keywords for this page, one row each, with two labelled switches: Money (this keyword brings the leads) and Tracked (its rankings are
 * checked in SERP Tracker).
 *
 * The switches write trackedKeyword directly, so a keyword named here is tracked everywhere: there is no second keyword list to keep in step.
 */
function KeywordField({
  projectId,
  pageUrl,
  keywords,
  mainKeyword,
  trackedByQuery,
  onChange,
}: {
  projectId: string;
  pageUrl?: string;
  keywords: string[];
  mainKeyword?: string;
  trackedByQuery: Map<string, TrackedKeyword>;
  onChange: (v: string[]) => void;
}) {
  const [draft, setDraft] = React.useState("");
  const scheduled = useScheduledKeys(projectId);

  function addMany(raw: string) {
    const next = [...keywords];
    for (const k of raw.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
      if (!next.some((e) => e.toLowerCase() === k.toLowerCase())) next.push(k);
    }
    onChange(next);
    setDraft("");
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Target keywords</p>
      {keywords.length > 0 && (
        <ul className="divide-y">
          {keywords.map((k) => {
            const t = trackedByQuery.get(k.toLowerCase());
            const isMoney = t?.tier === "money";
            const isTracked = t?.status === "active";
            return (
              <li key={k} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
                  <span className="min-w-0 truncate text-sm" title={k}>
                    <KeywordLink query={k} className="hover:text-primary hover:underline">
                      {k}
                    </KeywordLink>
                  </span>
                  {mainKeyword && mainKeyword.toLowerCase() === k.toLowerCase() && <Chip variant="main">Main</Chip>}
                  {/* The Tracked button says "tracking"; a filed keyword is the plain case. Only a retired one (tracking stopped) is named. */}
                  {t && keywordState(t, scheduled.has(rosterKey(t.query))) === "retired" && <KeywordStateChip state="retired" />}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant={isMoney ? "secondary" : "outline"}
                  aria-pressed={isMoney}
                  title={isMoney ? "Money keyword. Click to unmark it." : "Mark as a money keyword (one that brings leads). It does not start tracking."}
                  onClick={() => {
                    // Only a label: it never starts tracking (the Tracked button does).
                    if (isMoney) void setKeywordTier(projectId, k, undefined);
                    else void trackKeyword(projectId, k, { tier: "money", pageUrl }, { track: false });
                  }}
                >
                  {isMoney && <Check aria-hidden />}
                  Money
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={isTracked ? "secondary" : "outline"}
                  aria-pressed={isTracked}
                  title={isTracked ? "Tracked in SERP Tracker. Click to stop." : "Track rankings for this keyword in SERP Tracker"}
                  onClick={() => {
                    if (isTracked) void untrackKeyword(projectId, k);
                    else void trackKeyword(projectId, k, { pageUrl });
                  }}
                >
                  {isTracked && <Check aria-hidden />}
                  {isTracked ? "Tracked" : "Track"}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="text-muted-foreground hover:text-bad"
                  aria-label={`Remove ${k} from this page`}
                  title="Remove from this page"
                  onClick={() => onChange(keywords.filter((x) => x !== k))}
                >
                  <X aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Input
        className="sm:max-w-md"
        value={draft}
        aria-label="Add keywords"
        placeholder="Add keywords, separated by commas. Press Enter to add."
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            addMany(draft);
          }
        }}
      />
      <p className="text-xs text-muted-foreground">Tracked checks its rankings in SERP Tracker; Money marks a keyword that brings leads. Both write the same list, so nothing has to be kept in step by hand.</p>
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
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Tiers and pricing</p>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...tiers, { name: "" }])}>
          <Plus aria-hidden /> Add tier
        </Button>
      </div>
      {tiers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No tiers yet.</p>
      ) : (
        <div className="space-y-3">
          {tiers.map((t, i) => (
            <div key={i} className="grid items-start gap-2 sm:grid-cols-2 lg:grid-cols-[10rem_9rem_9rem_minmax(0,1fr)_auto]">
              <BlurInput aria-label="Tier name" value={t.name} placeholder="Tier name" onCommit={(v) => set(i, { name: v })} />
              <PriceField value={t.price ?? ""} currency={currency} onChange={(v) => set(i, { price: v })} />
              <BlurInput aria-label="Warranty" value={t.warranty ?? ""} placeholder="Warranty" onCommit={(v) => set(i, { warranty: v })} />
              <BlurInput aria-label="Tier notes" value={t.notes ?? ""} placeholder="Notes" onCommit={(v) => set(i, { notes: v })} />
              <ConfirmCost
                variant="ghost"
                icon={<Trash2 aria-hidden />}
                label="Remove"
                title={`Remove the ${t.name || "new"} tier`}
                onConfirm={() => onChange(tiers.filter((_, idx) => idx !== i))}
              />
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
  id,
  value,
  valueKey,
  choices,
  onChange,
}: {
  id: string;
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
    <Field
      label="Page"
      htmlFor={id}
      help={
        choices.length === 0
          ? "Crawl the site on the Schema view and these fill in."
          : value && !known
            ? "This URL is not in the crawled inventory. Re-crawl, or pick the real page."
            : "Set this and the link count above fills itself from your imported backlinks."
      }
    >
      <div id={`${id}-row`} className="flex items-center gap-2">
        <Select
          id={id}
          className="w-full"
          value={match ? match.url : value ? "__unlisted__" : ""}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "__unlisted__") return;
            onChange(v || undefined);
          }}
        >
          <option value="">No page yet</option>
          {value && !known && <option value="__unlisted__">{value.replace(/^https?:\/\//, "")} (not in the crawl)</option>}
          {choices.map((c) => (
            <option key={c.id} value={c.url}>
              {pathOnly(c.url)}
              {c.kind ? `  ·  ${PAGE_KIND_LABEL[c.kind]}${c.kindConfirmed ? "" : "?"}` : ""}
            </option>
          ))}
        </Select>
        {/* http(s) only: a service's URL can arrive from an import or a vault
            sync, and React renders a javascript: href as given. */}
        {safeHref(value) && (
          <a
            href={safeHref(value)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open this page in a new tab"
            title="Open this page in a new tab"
            className="shrink-0 p-1 text-muted-foreground hover:text-primary"
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        )}
      </div>
    </Field>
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
    <div className="space-y-2 sm:col-span-2">
      <p className="text-sm font-medium">Brands used</p>
      <div className="flex flex-wrap items-center gap-2">
        {chosen.length === 0 && <span className="text-xs text-muted-foreground">None yet.</span>}
        {chosen.map((name) => {
          const b = known.get(brandId(name));
          return (
            <Chip key={name} variant="tag" className="py-1 pr-1" title={b ? b.url : "Not in the catalogue. Kept as you typed it."}>
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                title={`Remove ${name}`}
                className="ml-1 rounded-full p-0.5 hover:text-bad"
                onClick={() => onChange(chosen.filter((c) => c !== name))}
              >
                <X className="inline h-3 w-3" aria-hidden />
              </button>
            </Chip>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Add a brand"
          className="w-full sm:w-72"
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
        </Select>
        <Button
          type="button"
          variant="ghost"
          onClick={() => setAdding((v) => !v)}
          title="Add a film line or product the catalogue does not have yet"
        >
          <Plus aria-hidden /> New brand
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
        <div className="space-y-3 border-t pt-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Brand or film line">
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} />
            </Field>
            <Field label="Official site (optional)">
              <Input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} />
            </Field>
            <Field label="What is it? (optional)">
              <Select className="w-full" value={newCat} onChange={(e) => setNewCat(e.target.value as BrandCategory | "")}>
                <option value="">Not sure</option>
                {GROUPS.map(([cat, label]) => (
                  <option key={cat} value={cat}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button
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
            Add brand
          </Button>
          <p className="text-xs text-muted-foreground">
            Added to the catalogue for every client, and used in this service straight away. It
            publishes its name and official site; no Wikidata link is invented for it.
          </p>
        </div>
      )}

      {unlisted.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {unlisted.join(", ")} {unlisted.length === 1 ? "is" : "are"} not in the catalogue, so {unlisted.length === 1 ? "it is" : "they are"} kept as typed, with no official link. Use New brand to add {unlisted.length === 1 ? "it" : "them"}.
        </p>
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
    <span className="flex min-w-0 flex-col">
      <Input
        aria-label="Price"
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
      {draft.trim() && <span className={"mt-1 text-[11px] " + (parsed.ok ? "text-muted-foreground" : "text-warning")}>{parsed.ok ? said : problem}</span>}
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
