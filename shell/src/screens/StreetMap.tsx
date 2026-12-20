import { LngLatBounds, Map as MapLibre, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import MAP_WORKER from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";

// The street map of a map screen: its style, tiles, glyphs and sprites come from VersaTiles, as on the platform's
// own map (the platform's frontend src/features/overview-map.tsx); the app's content security policy allows that host for
// them (core/app.py MAP_TILES) and nothing more. The map's worker comes from the shell's own address.
const MAP_STYLE = "https://tiles.versatiles.org/assets/styles/gray/style.json";
const GERMANY: [[number, number], [number, number]] = [
  [5.9, 47.3],
  [15.0, 55.0],
];
const SOURCE = "pins";
const GROUPS = "pin-groups";
const COUNTS = "pin-counts";
const ROOM = "pin-room";
const CLUSTER_RADIUS = 40;
const CLOSEST_ZOOM = 14;
// a single pin is shown with its streets around it, not its house
const ONE_PIN_ZOOM = 12;
const PIN_RADIUS = 7;
const CHOSEN_RADIUS = PIN_RADIUS + 2;
const STROKE = 2;
const CHOSEN_STROKE = 3;
const GROUP_RADIUS = ["step", ["get", "point_count"], 13, 10, 16, 50, 19];
const FIT_PADDING = 56;
// An empty square as wide as each pin or group with its ring: circles take no part in the placement of the map's
// labels, this does, so a place name that would run under a pin gives way instead of being cut.
const ROOM_PX = 8;
const ROOM_SIZE = ["/", ["case", ["has", "point_count"], ["*", 2, ["+", GROUP_RADIUS, STROKE]], ["get", "chosen"], 2 * (CHOSEN_RADIUS + CHOSEN_STROKE), 2 * (PIN_RADIUS + STROKE)], ROOM_PX];

setWorkerUrl(MAP_WORKER);

// A record on the map: where it is, and the shell's classes of its dot (the tone of its `color_by` option).
export type Pin = { id: string; lat: number; lng: number; dot: string };

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// A dot's colour, read from the shell's own classes (ui/tones), so a pin has the colour its option has everywhere.
function colorOf(host: HTMLElement, dot: string, known: Map<string, string>): string {
  const found = known.get(dot);
  if (found) return found;
  const probe = document.createElement("span");
  probe.className = dot;
  host.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  known.set(dot, color);
  return color;
}

function featuresOf(pins: Pin[], chosen: string | null, color: (dot: string) => string) {
  return {
    type: "FeatureCollection" as const,
    features: pins.map((pin, index) => ({
      type: "Feature" as const,
      id: index,
      geometry: { type: "Point" as const, coordinates: [pin.lng, pin.lat] },
      properties: { id: pin.id, color: color(pin.dot), chosen: pin.id === chosen },
    })),
  };
}

// Pins on a gray street map of Germany, fitted to them once they are there; pins close together stand as one circle
// with their count until one zooms in (a click on it does). A click on a pin picks it, elsewhere drops the pick;
// while `placing`, a click says where instead.
export function StreetMap({ pins, chosen, placing, label, onPick, onPlace }: { pins: Pin[]; chosen: string | null; placing: boolean; label: string; onPick: (id: string | null) => void; onPlace: (lat: number, lng: number) => void }) {
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const colors = useRef(new Map<string, string>());
  const fitted = useRef(false);
  // until the person moves the map, a change of its size fits it to the pins again (a page settling its rows)
  const touched = useRef(false);
  const refit = useRef<(() => void) | null>(null);
  const latest = useRef({ placing, onPick, onPlace });
  const [ready, setReady] = useState(false);
  // while tiles, glyphs or pins are still coming the map says so (aria-busy)
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    latest.current = { placing, onPick, onPlace };
  });

  useEffect(() => {
    if (!canvas.current) return;
    const created = new MapLibre({ container: canvas.current, style: MAP_STYLE, bounds: GERMANY, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxZoom: 18 });
    // a mouse gets buttons to zoom; fingers pinch
    if (window.matchMedia("(pointer: fine)").matches) created.addControl(new NavigationControl({ showCompass: false }), "top-right");
    created.touchZoomRotate.disableRotation();
    created.on("movestart", (event) => {
      if ("originalEvent" in event && event.originalEvent) touched.current = true;
    });
    created.on("dataloading", () => setBusy(true));
    created.on("idle", () => setBusy(false));
    created.on("load", () => {
      created.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: CLUSTER_RADIUS, clusterMaxZoom: CLOSEST_ZOOM - 1 });
      created.addLayer({ id: GROUPS, type: "circle", source: SOURCE, filter: ["has", "point_count"], paint: { "circle-radius": GROUP_RADIUS as unknown as number, "circle-color": token("--color-navy"), "circle-stroke-width": STROKE, "circle-stroke-color": token("--color-surface-raised") } });
      created.addLayer({ id: COUNTS, type: "symbol", source: SOURCE, filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["noto_sans_bold"], "text-size": 12, "text-allow-overlap": true }, paint: { "text-color": token("--color-surface-raised") } });
      created.addLayer({
        id: SOURCE,
        type: "circle",
        source: SOURCE,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-radius": ["case", ["get", "chosen"], CHOSEN_RADIUS, PIN_RADIUS],
          "circle-color": ["get", "color"],
          "circle-stroke-width": ["case", ["get", "chosen"], CHOSEN_STROKE, STROKE],
          "circle-stroke-color": ["case", ["get", "chosen"], token("--color-ink"), token("--color-surface-raised")],
        },
      });
      created.addImage(ROOM, { width: ROOM_PX, height: ROOM_PX, data: new Uint8Array(ROOM_PX * ROOM_PX * 4) });
      created.addLayer({ id: ROOM, type: "symbol", source: SOURCE, layout: { "icon-image": ROOM, "icon-size": ROOM_SIZE as unknown as number, "icon-allow-overlap": true, "icon-ignore-placement": false } });
      created.on("click", async (event: MapMouseEvent) => {
        const { placing: now, onPick: pick, onPlace: place } = latest.current;
        if (now) return place(Number(event.lngLat.lat.toFixed(6)), Number(event.lngLat.lng.toFixed(6)));
        const [group] = created.queryRenderedFeatures(event.point, { layers: [GROUPS] });
        if (group) {
          touched.current = true;
          const zoom = await (created.getSource(SOURCE) as GeoJSONSource).getClusterExpansionZoom(Number(group.properties.cluster_id));
          return void created.easeTo({ center: (group.geometry as unknown as { coordinates: [number, number] }).coordinates, zoom });
        }
        const [pin] = created.queryRenderedFeatures(event.point, { layers: [SOURCE] });
        pick(pin ? String(pin.properties.id) : null);
      });
      for (const layer of [GROUPS, SOURCE]) {
        created.on("mouseenter", layer, () => !latest.current.placing && (created.getCanvas().style.cursor = "pointer"));
        created.on("mouseleave", layer, () => !latest.current.placing && (created.getCanvas().style.cursor = ""));
      }
      setReady(true);
    });
    map.current = created;
    const resize = new ResizeObserver(() => {
      created.resize();
      if (!touched.current) refit.current?.();
    });
    resize.observe(canvas.current);
    return () => {
      resize.disconnect();
      created.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const shown = map.current;
    const host = canvas.current;
    if (!shown || !ready || !host) return;
    (shown.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(featuresOf(pins, chosen, (dot) => colorOf(host, dot, colors.current)));
  }, [ready, pins, chosen]);

  // fitted once to the pins that are there: a pin set later does not move the map away from where one works
  useEffect(() => {
    const shown = map.current;
    const [first] = pins;
    if (!shown || !ready || !first || fitted.current) return;
    fitted.current = true;
    const bounds = pins.reduce((box, pin) => box.extend([pin.lng, pin.lat]), new LngLatBounds([first.lng, first.lat], [first.lng, first.lat]));
    refit.current = () => shown.fitBounds(bounds, { padding: FIT_PADDING, maxZoom: pins.length === 1 ? ONE_PIN_ZOOM : CLOSEST_ZOOM, duration: 0 });
    refit.current();
  }, [ready, pins]);

  useEffect(() => {
    if (map.current) map.current.getCanvas().style.cursor = placing ? "crosshair" : "";
  }, [placing]);

  // MapLibre's own style makes its element `position: relative`: the box that fills the place is around it
  return (
    <div role="region" aria-label={label} aria-busy={busy} className="absolute inset-0">
      <div ref={canvas} className="size-full bg-surface-tint" />
    </div>
  );
}
