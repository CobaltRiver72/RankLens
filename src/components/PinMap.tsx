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
  /** "shop" is the big red pin; "other" a small grey dot (a candidate listing). */
  kind?: "shop" | "other";
  draggable?: boolean;
}

export function PinMap({
  center,
  zoom = 16,
  markers,
  onMove,
  onPick,
  height = 260,
  label,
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

  function draw() {
    const s = state.current;
    if (!s) return;
    s.layer.clearLayers();
    for (const m of markers) {
      const shop = m.kind !== "other";
      const icon = s.L.divIcon({
        className: "",
        html: `<span style="display:block;width:${shop ? 22 : 14}px;height:${shop ? 22 : 14}px;border-radius:50%;background:${shop ? "#dc2626" : "#64748b"};border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)"></span>`,
        iconSize: shop ? [22, 22] : [14, 14],
        iconAnchor: shop ? [11, 11] : [7, 7],
      });
      const mk = s.L.marker([m.lat, m.lng], { icon, draggable: !!m.draggable, title: m.label, keyboard: true }).addTo(s.layer);
      if (m.label) mk.bindTooltip(m.label);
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
    if (s) s.map.setView([center.lat, center.lng], s.map.getZoom() || zoom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers, center.lat, center.lng]);

  if (failed) {
    return (
      <div className="flex items-center justify-center rounded-md border bg-muted/40 p-4 text-center text-xs text-muted-foreground" style={{ height }}>
        The map couldn't load (it needs a connection to OpenStreetMap). The pin is {center.lat.toFixed(5)}, {center.lng.toFixed(5)}.
      </div>
    );
  }
  return <div ref={host} role="application" aria-label={label ?? "Map"} className="w-full overflow-hidden rounded-md border" style={{ height }} />;
}
