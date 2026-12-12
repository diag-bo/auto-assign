"use client";

import dynamic from "next/dynamic";

/** Leaflet touches `window`, so it loads in the browser only (as FleetMap does). */
export const TrafficMap = dynamic(() => import("./traffic-map-inner"), {
  ssr: false,
  loading: () => <div className="h-56 w-full rounded-md bg-slate-100 animate-pulse" />,
});
