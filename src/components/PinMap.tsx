// A small map with draggable pins (Leaflet + OpenStreetMap tiles: free, no Google key). Loaded on demand, so the
// ~150 kB of the map library is only fetched on screens that show a map. Used by Client → Location (the shop's pin)
// and, in phase L2, the local map grid.

import * as React from "react";
import type * as Leaflet from "leaflet";

export interface PinMarker {
  id: string;
  lat: number;
  lng: number;
  /** Text shown on hover and read by screen readers. */
  label?: string;
  /** "shop" is the big red pin; "other" a small grey dot (a candidate listing); "dot" a numbered round dot (the map grid). */
  kind?: "shop" | "other" | "dot";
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
        draw();
      } catch {
        if (!dead) setFailed(true);
      }
    })();
    return () => {
      dead = true;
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

  // Redraw when the pins change; keep the map on them.
  React.useEffect(() => {
    draw();
    const s = state.current;
    if (!s) return;
    if (fitKey && markers.length > 1) s.map.fitBounds(s.L.latLngBounds(markers.map((m) => [m.lat, m.lng] as [number, number])), { padding: [22, 22], animate: false });
    else s.map.setView([center.lat, center.lng], s.map.getZoom() || zoom);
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
