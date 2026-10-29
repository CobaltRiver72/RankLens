// A small map with draggable pins (Leaflet + OpenStreetMap tiles: free, no Google key). Loaded on demand, so the
// ~150 kB of the map library is only fetched on screens that show a map. Used by Client → Location (the shop's pin)
// and, in phase L2, the local map grid.

import * as React from "react";
import type * as Leaflet from "leaflet";
import { fitPadding, shouldFit } from "@/lib/ui/mapFit";

export interface PinMarker {
  id: string;
  lat: number;
  lng: number;
  /** Text shown on hover and read by screen readers. */
  label?: string;
  /** "shop" is the big red pin; "other" a small grey dot (a candidate listing); "dot" a numbered round dot (the map grid); "you" the client's own shop (a
   *  map-pin icon with the label "You" always showing); "business" a competitor's location (a dark square, bigger and amber when `highlight`). */
  kind?: "shop" | "other" | "dot" | "you" | "business";
  /** A label drawn beside the pin all the time (not only on hover): "You", "Rival Detailing · #2". */
  caption?: string;
  /** A pin picked out (the business being looked at): drawn bigger, on top. */
  highlight?: boolean;
  draggable?: boolean;
  /** For kind "dot": the text inside (a rank), its colour, its size in pixels, and whether it is ringed (the shop's own point). */
  text?: string;
  color?: string;
  size?: number;
  ring?: boolean;
}

export function PinMap({
  center,
  zoom = 16,
  markers,
  onMove,
  onPick,
  height = 260,
  label,
  fitKey,
}: {
  center: { lat: number; lng: number };
  zoom?: number;
  markers: PinMarker[];
  /** A draggable pin was dropped here. */
  onMove?: (id: string, p: { lat: number; lng: number }) => void;
  /** A pin was clicked. */
  onPick?: (id: string) => void;
  height?: number;
  /** What the map shows, for screen readers. */
  label?: string;
  /** When this changes, the map zooms to fit all the markers (the map grid). */
  fitKey?: string;
}) {
  const host = React.useRef<HTMLDivElement | null>(null);
  const state = React.useRef<{ L: typeof Leaflet; map: Leaflet.Map; layer: Leaflet.LayerGroup } | null>(null);
  const cb = React.useRef({ onMove, onPick });
  cb.current = { onMove, onPick };
  const [failed, setFailed] = React.useState(false);

  // Make the map once.
  React.useEffect(() => {
    let dead = false;
    let ro: ResizeObserver | null = null;
    (async () => {
      try {
        const [L] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
        if (dead || !host.current) return;
        const map = L.map(host.current, { center: [center.lat, center.lng], zoom, scrollWheelZoom: false, zoomControl: true, attributionControl: true });
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "© OpenStreetMap",
          // The site sends no referrer by default; OpenStreetMap's tile policy asks for one, so tiles send just the origin.
          referrerPolicy: "strict-origin-when-cross-origin",
        }).addTo(map);
        state.current = { L, map, layer: L.layerGroup().addTo(map) };
        placeRef.current();
        // The page settles after the map opens (a table above it, a scrollbar, the sidebar, two maps side by side): when the box changes size, keep the
        // map true to it and, until the person moves or zooms it, fit the pins again so the whole grid stays centred. (A two-second window used to
        // end before the side-by-side maps had their width: they stayed fitted to a narrow box, zoomed far out, the dots piled on each other.)
        const touch = () => (touched.current = true);
        host.current.addEventListener("pointerdown", touch);
        host.current.addEventListener("wheel", touch, { passive: true });
        host.current.addEventListener("keydown", touch);
        if (typeof ResizeObserver !== "undefined" && host.current) {
          ro = new ResizeObserver(() => {
            const st = state.current;
            if (!st) return;
            st.map.invalidateSize({ animate: false });
            if (fitted.current.n > 0 && !touched.current) {
              fitted.current = { key: fitted.current.key, n: 0 };
              placeRef.current();
            }
          });
          ro.observe(host.current);
        }
      } catch {
        if (!dead) setFailed(true);
      }
    })();
    return () => {
      dead = true;
      ro?.disconnect();
      state.current?.map.remove();
      state.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaflet sets a string tooltip as innerHTML, and a label can be a business name from Google Maps: hand it a text node instead.
  const tipOf = (t: string) => Object.assign(document.createElement("span"), { textContent: t });
  function draw() {
    const s = state.current;
    if (!s) return;
    s.layer.clearLayers();
    for (const m of markers) {
      if (m.kind === "dot") {
        const d = m.size ?? 34;
        const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
        const dot = s.L.divIcon({
          className: "",
          html: `<span style="display:flex;align-items:center;justify-content:center;width:${d}px;height:${d}px;border-radius:50%;background:${m.color ?? "#94a3b8"};color:#fff;font:700 ${d > 30 ? 13 : 11}px/1 system-ui,sans-serif;border:${m.ring ? "3px solid #dc2626" : "2px solid #fff"};box-shadow:0 1px 4px rgba(0,0,0,.45)">${esc(m.text ?? "")}</span>`,
          iconSize: [d, d],
          iconAnchor: [d / 2, d / 2],
        });
        const dm = s.L.marker([m.lat, m.lng], { icon: dot, title: m.label, keyboard: true }).addTo(s.layer);
        if (m.label) dm.bindTooltip(tipOf(m.label));
        dm.on("click", () => cb.current.onPick?.(m.id));
        continue;
      }
      if (m.kind === "you" || m.kind === "business") {
        const you = m.kind === "you";
        const w = you ? 30 : m.highlight ? 22 : 14;
        const html = you
          ? `<svg width="30" height="38" viewBox="0 0 30 38" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 1px 3px rgba(0,0,0,.55))"><path d="M15 1C7.8 1 2 6.8 2 14c0 9.5 13 23 13 23s13-13.5 13-23C28 6.8 22.2 1 15 1z" fill="#dc2626" stroke="#fff" stroke-width="2.5"/><path d="M15 8l1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#fff"/></svg>`
          : `<span style="display:block;width:${w}px;height:${w}px;border-radius:3px;transform:rotate(45deg);background:${m.highlight ? "#f59e0b" : "#1e293b"};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.55)"></span>`;
        const icon = s.L.divIcon({ className: "", html, iconSize: you ? [30, 38] : [w, w], iconAnchor: you ? [15, 38] : [w / 2, w / 2] });
        const mk = s.L.marker([m.lat, m.lng], { icon, title: m.label, keyboard: true, zIndexOffset: you ? 1200 : m.highlight ? 1000 : 600 }).addTo(s.layer);
        if (m.caption) mk.bindTooltip(tipOf(m.caption), { permanent: true, direction: you ? "right" : "top", offset: you ? [8, -18] : [0, -w / 2], className: you ? "ranklens-pin-you" : "ranklens-pin-biz" });
        else if (m.label) mk.bindTooltip(tipOf(m.label));
        mk.on("click", () => cb.current.onPick?.(m.id));
        continue;
      }
      const shop = m.kind !== "other";
      const icon = s.L.divIcon({
        className: "",
        html: `<span style="display:block;width:${shop ? 22 : 14}px;height:${shop ? 22 : 14}px;border-radius:50%;background:${shop ? "#dc2626" : "#64748b"};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)"></span>`,
        iconSize: shop ? [22, 22] : [14, 14],
        iconAnchor: shop ? [11, 11] : [7, 7],
      });
      const mk = s.L.marker([m.lat, m.lng], { icon, draggable: !!m.draggable, title: m.label, keyboard: true }).addTo(s.layer);
      if (m.label) mk.bindTooltip(tipOf(m.label));
      mk.on("dragend", () => {
        const ll = mk.getLatLng();
        cb.current.onMove?.(m.id, { lat: ll.lat, lng: ll.lng });
      });
      mk.on("click", () => cb.current.onPick?.(m.id));
    }
  }

  // Draw the pins and, when the map is told to (`fitKey`), zoom out to the WHOLE set of them: when the map first opens (it is built a moment after
  // the pins arrive, so this also runs once it exists), when `fitKey` changes (another scan, another keyword), and when the pins first appear.
  // A pin change inside one scan (picking a competitor to look at) redraws and leaves the view where the person put it.
  const fitted = React.useRef<{ key: string | undefined; n: number }>({ key: undefined, n: 0 });
  // Has the person moved or zoomed the map since it was last fitted? Then a resize no longer refits it.
  const touched = React.useRef(false);
  function place() {
    const s = state.current;
    if (!s) return;
    draw();
    if (shouldFit(fitted.current, fitKey, markers.length)) {
      if (fitted.current.key !== fitKey) touched.current = false;
      fitted.current = { key: fitKey, n: markers.length };
      s.map.invalidateSize({ animate: false });
      const pad = fitPadding(markers.map((m) => m.size));
      s.map.fitBounds(s.L.latLngBounds(markers.map((m) => [m.lat, m.lng] as [number, number])), { padding: [pad, pad], animate: false });
    } else if (!fitKey || markers.length < 2) s.map.setView([center.lat, center.lng], s.map.getZoom() || zoom);
  }
  const placeRef = React.useRef(place);
  placeRef.current = place;
  React.useEffect(() => {
    placeRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, center.lat, center.lng, fitKey]);

  if (failed) {
    return (
      <div className="flex items-center justify-center rounded-md border bg-muted/40 p-4 text-center text-xs text-muted-foreground" style={{ height }}>
        The map couldn't load (it needs a connection to OpenStreetMap). The pin is {center.lat.toFixed(5)}, {center.lng.toFixed(5)}.
      </div>
    );
  }
  return <div ref={host} role="application" aria-label={label ?? "Map"} className="w-full overflow-hidden rounded-md border" style={{ height }} />;
}
