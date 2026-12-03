"use client";

import { DriverName } from "./driver-name";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ConfigDriver } from "@/lib/types";

/**
 * Search-and-pick driver chooser for the "Gán thủ công" actions in the Cần xử lý
 * panel — shared by failed jobs and note-held jobs so both offer the same list
 * and the same interaction.
 *
 * The result list stays hidden until something is typed: the roster is ~160
 * active drivers, so an always-open list would bury the row it belongs to.
 * `drivers` is already filtered to active accounts (loadDrivers), so
 * every name here is one Cartrack will actually accept.
 *
 * Given a `jobId`, it also reads (once, on open) each driver's distance to the
 * pickup and today's Lịch ca hours, and flags a driver over the distance line or
 * off shift — before the click, where the after-assign warning comes after it.
 * Nothing waits on that read: names show at once and the figures fill in.
 */

type PickInfo = {
  far_km: number;
  gps: boolean;
  shifts: boolean;
  km: Record<string, number>;
  hours: Record<string, { text: string; on: boolean }>;
};
export function DriverPicker({
  drivers,
  onConfirm,
  onCancel,
  confirmLabel = "Gán",
  jobId,
  env = "prod",
}: {
  drivers: ConfigDriver[];
  onConfirm: (driverId: string) => void;
  onCancel: () => void;
  confirmLabel?: string;
  jobId?: number;
  env?: string;
}) {
  const [selectedDriver, setSelectedDriver] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [info, setInfo] = useState<PickInfo | null>(null);

  useEffect(() => {
    if (!jobId || jobId <= 0) return;
    let live = true;
    fetch(`/api/admin/assign?job_id=${jobId}&env=${env}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PickInfo | null) => { if (live && d?.km) setInfo(d); })
      .catch(() => {});
    return () => { live = false; };
  }, [jobId, env]);

  const kmOf = (id: string) => info?.km[id];
  const isFar = (id: string) => info != null && (kmOf(id) ?? 0) > info.far_km;
  const isOff = (id: string) => info?.hours[id]?.on === false;

  // Accent-insensitive, because nobody typing quickly reaches for the diacritics:
  // "quynh" has to find "Nguyễn Hữu Quỳnh", or the search silently returns
  // nothing and the picker looks broken rather than picky. đ is folded on its own
  // line — it is a distinct Vietnamese letter, not a d with a mark, so Unicode
  // decomposition leaves it exactly as it was.
  const fold = (v: string) =>
    v.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
  const needle = fold(searchInput);

  const filteredDrivers = drivers.filter(d =>
    fold(d.name).includes(needle) ||
    d.driver_id.toLowerCase().includes(searchInput.toLowerCase())
  );

  const handleSelectDriver = (driverId: string) => {
    setSelectedDriver(driverId);
    setSearchInput("");
  };

  const selectedDriverName = drivers.find(d => d.driver_id === selectedDriver)?.name;
  const warn = !!selectedDriver && (isFar(selectedDriver) || isOff(selectedDriver));

  // Hours, then distance, right-aligned on each row. Amber marks what deserves a
  // second look; "không rõ vị trí" only when the GPS read itself worked.
  const figures = (id: string) => {
    if (!info) return null;
    const h = info.hours[id];
    const km = kmOf(id);
    return (
      <span className="ml-auto flex shrink-0 items-baseline gap-2 tabular-nums text-[11px]">
        {info.shifts && (
          <span className={h?.on === false ? "font-medium text-amber-700" : "text-slate-500"}>
            {h ? (h.on ? h.text : `${h.text} · ngoài ca`) : "chưa có ca"}
          </span>
        )}
        {info.gps && (
          <span className={isFar(id) ? "font-medium text-amber-700" : "text-slate-500"}>
            {km != null ? `${isFar(id) ? "⚠ " : ""}${km} km` : "không rõ vị trí"}
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="space-y-1.5 mt-1.5">
      <div className="flex items-center gap-1">
        <div className="relative flex-1">
          <input
            type="text"
            placeholder="Tìm tài xế..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
            autoFocus
          />
          {selectedDriver && (
            <button
              aria-label="Xoá tài xế đã chọn"
              onClick={() => {
                setSelectedDriver("");
                setSearchInput("");
              }}
              className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50"
            >
              ✕
            </button>
          )}
        </div>
      </div>
      {selectedDriver && selectedDriverName && (
        <div className={`text-xs px-2 py-1 rounded border ${warn ? "bg-amber-50 border-amber-300 text-amber-900" : "bg-indigo-50 border-indigo-200 text-indigo-800"}`}>
          <div className="flex items-baseline gap-2">Đã chọn: {selectedDriverName}{figures(selectedDriver)}</div>
          {isFar(selectedDriver) && (
            <div>⚠ Cách điểm lấy {kmOf(selectedDriver)} km (ngưỡng {info!.far_km} km). Vẫn gán được.</div>
          )}
          {isOff(selectedDriver) && (
            <div>⚠ Ngoài giờ làm hôm nay ({info!.hours[selectedDriver].text}). Vẫn gán được.</div>
          )}
        </div>
      )}
      {searchInput && filteredDrivers.length > 0 && (
        <div className="border border-slate-300 rounded max-h-32 overflow-y-auto bg-white">
          {filteredDrivers.map((d) => (
            <button
              key={d.driver_id}
              onClick={() => handleSelectDriver(d.driver_id)}
              className="flex w-full flex-wrap items-baseline gap-x-1.5 text-left px-2 py-1.5 text-xs hover:bg-slate-100 border-b border-slate-200 last:border-b-0"
            >
              <DriverName full={d.name} className="text-xs text-slate-800" />
              {figures(d.driver_id)}
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          className="flex-1 h-6 text-[11px] bg-indigo-600 hover:bg-indigo-700"
          disabled={!selectedDriver}
          onClick={() => selectedDriver && onConfirm(selectedDriver)}
        >
          {warn ? `Vẫn ${confirmLabel.toLowerCase()}` : confirmLabel}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="flex-1 h-6 text-[11px]"
          onClick={onCancel}
        >
          Hủy
        </Button>
      </div>
    </div>
  );
}
