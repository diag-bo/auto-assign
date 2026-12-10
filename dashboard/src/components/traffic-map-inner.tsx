"use client";

/**
 * The "picture" of a Báo kẹt xe: the leg's two stops and where the driver stood at the
 * tap, on OpenStreetMap tiles (the same free tiles as the fleet map). Drawn from the
 * stored coordinates on click — no map API is called, nothing is billed.
 * The straight dashed lines are the leg's shape, not the road taken.
 */
import { MapContainer, TileLayer, CircleMarker, Polyline, Tooltip } from "react-leaflet";
import "leaflet/dist/leaflet.css";

export type MapPt = { lat: number; lon: number; label: string };

export default function TrafficMapInner({ from, to, driver }: { from: MapPt | null; to: MapPt | null; driver: MapPt | null }) {
  const pts = [from, driver, to].filter((p): p is MapPt => !!p);
  if (!pts.length) return null;
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  const pad = 0.004;
  const bounds: [[number, number], [number, number]] = [
    [Math.min(...lats) - pad, Math.min(...lons) - pad],
    [Math.max(...lats) + pad, Math.max(...lons) + pad],
  ];
  const dot = (p: MapPt, fill: string, key: string) => (
    <CircleMarker key={key} center={[p.lat, p.lon]} radius={key === "driver" ? 9 : 7}
      pathOptions={{ color: "white", weight: 2, fillColor: fill, fillOpacity: 0.95 }}>
      <Tooltip permanent direction="top" offset={[0, -8]}>{p.label}</Tooltip>
    </CircleMarker>
  );
  return (
    <MapContainer bounds={bounds} scrollWheelZoom={false} className="h-56 w-full rounded-md" style={{ minHeight: 224 }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {pts.length > 1 && (
        <Polyline positions={pts.map((p) => [p.lat, p.lon] as [number, number])} pathOptions={{ color: "#64748b", weight: 2, dashArray: "6 6" }} />
      )}
      {from && dot(from, "#16a34a", "from")}
      {to && dot(to, "#dc2626", "to")}
      {driver && dot(driver, "#f59e0b", "driver")}
    </MapContainer>
  );
}
