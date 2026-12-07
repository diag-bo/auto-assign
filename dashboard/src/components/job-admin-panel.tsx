"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "sonner";
import { JOB_STATUS } from "@/lib/job-filters";
import { foldName } from "@/lib/driver-cell";
import type { DropoffLocation } from "@/app/api/admin/change-dropoff/route";

type Env = "prod" | "uat";

interface JobSummary {
  job_id: number;
  job_status_id: number | null;
  reference_number: string | null;
  delivery_driver_id: string | null;
  pickup: { stop_id: number | null; customer_id: string | null; customer_name: string | null } | null;
  dropoff: { stop_id: number | null; customer_id: string | null; customer_name: string | null } | null;
  started: boolean;
}

// One row in the search result list. `statusId` is filled in lazily once the row
// is opened (and updated after an action), so the list reflects edits in place.
interface SearchHit {
  job_id: number;
  label: string;
  statusId?: number | null;
}

const TERMINAL = new Set([3, 5, 7]);

const STATUS_BADGE: Record<number, string> = {
  2: "bg-amber-100 text-amber-700",
  3: "bg-red-100 text-red-700",
  4: "bg-blue-100 text-blue-700",
  5: "bg-emerald-100 text-emerald-700",
  7: "bg-slate-100 text-slate-500",
};

export function JobAdminPanel({ env }: { env: Env }) {
  // ── Search ────────────────────────────────────────────────────────────────
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searched, setSearched] = useState(false);

  // ── Active (opened) job ─────────────────────────────────────────────────────
  const [activeId, setActiveId] = useState<number | null>(null);
  const [job, setJob] = useState<JobSummary | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");

  const [completing, setCompleting] = useState(false);
  const [changing, setChanging] = useState(false);

  // Change-dropoff location picker (scoped to the active job)
  const [locations, setLocations] = useState<DropoffLocation[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [locationsError, setLocationsError] = useState("");
  const [locationsRetry, setLocationsRetry] = useState(0);
  const [locationId, setLocationId] = useState("");
  const [locationName, setLocationName] = useState("");
  const [locationSearch, setLocationSearch] = useState("");
  const [showLocationList, setShowLocationList] = useState(false);

  const clearLocation = useCallback(() => {
    setLocationId("");
    setLocationName("");
    setLocationSearch("");
    setShowLocationList(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLocations([]);
    setLocationsLoading(true);
    setLocationsError("");
    async function loadLocations() {
      try {
        const res = await fetch(`/api/admin/change-dropoff?env=${env}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Không tải được danh sách địa điểm");
        if (!controller.signal.aborted) setLocations(data.locations);
      } catch {
        if (!controller.signal.aborted) setLocationsError("Không tải được địa điểm. Vui lòng thử lại.");
      } finally {
        if (!controller.signal.aborted) setLocationsLoading(false);
      }
    }
    loadLocations();
    return () => controller.abort();
  }, [env, locationsRetry]);

  // A looked-up job belongs to one environment — reset everything on env flip.
  useEffect(() => {
    setResults([]);
    setSearched(false);
    setActiveId(null);
    setJob(null);
    setLookupError("");
    clearLocation();
  }, [env, clearLocation]);

  const setHitStatus = useCallback((id: number, statusId: number | null) => {
    setResults((prev) => prev.map((h) => (h.job_id === id ? { ...h, statusId } : h)));
  }, []);

  const fetchJob = useCallback(
    async (id: number) => {
      setLookupLoading(true);
      setLookupError("");
      try {
        const res = await fetch(`/api/admin/job?job_id=${id}&env=${env}`);
        const data = await res.json();
        if (!res.ok) {
          setJob(null);
          setLookupError(data.error ?? "Không tìm thấy job");
          return;
        }
        setJob(data);
        setHitStatus(id, data.job_status_id ?? null);
      } catch {
        setJob(null);
        setLookupError("Lỗi kết nối, vui lòng thử lại");
      } finally {
        setLookupLoading(false);
      }
    },
    [env, setHitStatus],
  );

  // Open / collapse a result row. Opening fetches its live details + guards.
  const openHit = useCallback(
    (id: number) => {
      clearLocation();
      if (activeId === id) {
        setActiveId(null);
        setJob(null);
        setLookupError("");
        return;
      }
      setActiveId(id);
      setJob(null);
      fetchJob(id);
    },
    [activeId, clearLocation, fetchJob],
  );

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setActiveId(null);
    setJob(null);
    setSearching(true);
    setSearchError("");
    setSearched(true);
    try {
      // All digits → treat as a direct Job ID; otherwise search the activity log.
      if (/^\d+$/.test(q)) {
        const id = Number(q);
        setResults([{ job_id: id, label: `Job ${id}` }]);
        clearLocation();
        setActiveId(id);
        setJob(null);
        fetchJob(id);
      } else {
        const res = await fetch(`/api/admin/search-jobs?q=${encodeURIComponent(q)}&env=${env}`);
        const data = await res.json();
        setResults(Array.isArray(data.results) ? data.results : []);
      }
    } catch {
      setResults([]);
      setSearchError("Lỗi tìm kiếm, vui lòng thử lại");
    } finally {
      setSearching(false);
    }
    // fetchJob/clearLocation omitted from deps — stable enough for this one-shot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, env]);

  const doComplete = useCallback(async () => {
    if (!job) return;
    if (!window.confirm(`Hoàn thành Job ${job.job_id}?\n\nThao tác này đánh dấu job đã xong và không thể hoàn tác.`)) return;
    setCompleting(true);
    try {
      const res = await fetch(`/api/admin/complete-job?env=${env}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: job.job_id }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Hoàn thành job thất bại");
        return;
      }
      toast.success(`Đã hoàn thành Job ${job.job_id}`);
      setJob((prev) => (prev ? { ...prev, job_status_id: 5 } : prev));
      setHitStatus(job.job_id, 5);
    } catch {
      toast.error("Lỗi kết nối, vui lòng thử lại");
    } finally {
      setCompleting(false);
    }
  }, [job, env, setHitStatus]);

  const doChangeDropoff = useCallback(async () => {
    if (!job || !locationId) return;
    if (!window.confirm(`Đổi điểm giao của Job ${job.job_id}\nsang ${locationName}?`)) return;
    setChanging(true);
    try {
      const res = await fetch(`/api/admin/change-dropoff?env=${env}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_id: job.job_id,
          new_dropoff_customer_id: locationId,
          job_status_id: job.job_status_id,
          pickup_stop_id: job.pickup?.stop_id,
          pickup_customer_id: job.pickup?.customer_id,
          dropoff_stop_id: job.dropoff?.stop_id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Đổi điểm giao thất bại");
        return;
      }
      const newName = data.dropoff_name ?? locationName;
      toast.success(`Đã đổi điểm giao Job ${job.job_id} → ${newName}`);
      clearLocation();
      setJob((prev) =>
        prev
          ? { ...prev, dropoff: { stop_id: prev.dropoff?.stop_id ?? null, customer_id: locationId, customer_name: newName } }
          : prev,
      );
    } catch {
      toast.error("Lỗi kết nối, vui lòng thử lại");
    } finally {
      setChanging(false);
    }
  }, [job, locationId, locationName, env, clearLocation]);

  const filteredLocations = useMemo(() => {
    const words = foldName(locationSearch).trim().split(/\s+/).filter(Boolean);
    return locations.filter((l) => {
      const text = foldName(`${l.customer_name} ${l.address_line_1 ?? ""} ${l.customer_id}`);
      return words.every((word) => text.includes(word));
    }).slice(0, 100);
  }, [locationSearch, locations]);

  const statusId = job?.job_status_id ?? null;
  const isTerminal = statusId != null && TERMINAL.has(statusId);

  return (
    <Card className="flex flex-col h-full py-4">
      <CardHeader className="pb-2 shrink-0 space-y-2">
        <CardTitle className="text-sm">Quản trị job</CardTitle>
        <div className="flex gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
            placeholder="Job ID hoặc tên khách hàng…"
            className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
          />
          <Button size="sm" onClick={runSearch} disabled={!query.trim() || searching}>
            {searching ? "Đang tìm…" : "Tìm"}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex-1 min-h-0">
        <ScrollArea className="h-full">
          <div className="space-y-1.5 pr-3">
            {searchError && <p className="text-xs text-red-600">{searchError}</p>}
            {searched && !searching && results.length === 0 && !searchError && (
              <p className="text-sm text-slate-400 text-center py-6">
                Không tìm thấy job nào khớp.
              </p>
            )}

            {results.map((hit) => {
              const isActive = activeId === hit.job_id;
              return (
                <div key={hit.job_id} className={`rounded-lg border ${isActive ? "border-slate-400" : "border-slate-200"}`}>
                  {/* Result row — click to open this job's editor */}
                  <button
                    type="button"
                    onClick={() => openHit(hit.job_id)}
                    className="w-full text-left px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 rounded-lg"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold text-slate-800">#{hit.job_id}</div>
                      {hit.label && (
                        <div className="text-xs text-slate-600 break-words leading-snug">{hit.label}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {hit.statusId != null && (
                        <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${STATUS_BADGE[hit.statusId] ?? "bg-slate-100 text-slate-600"}`}>
                          {JOB_STATUS[hit.statusId] ?? hit.statusId}
                        </span>
                      )}
                      <span className="text-slate-400 text-xs">{isActive ? "▾" : "▸"}</span>
                    </div>
                  </button>

                  {/* Inline editor for the opened job */}
                  {isActive && (
                    <div className="border-t px-3 py-3 space-y-3">
                      {lookupLoading && <p className="text-xs text-slate-400">Đang tải chi tiết…</p>}
                      {lookupError && <p className="text-xs text-red-600">{lookupError}</p>}

                      {job && (
                        <>
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <a
                                href={`https://fleetweb-vn.cartrack.com/delivery/map?job=${job.job_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-xs font-semibold text-indigo-600 underline hover:text-indigo-800"
                              >
                                #{job.job_id}
                              </a>
                              {statusId != null && (
                                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_BADGE[statusId] ?? "bg-slate-100 text-slate-600"}`}>
                                  {JOB_STATUS[statusId] ?? `Trạng thái ${statusId}`}
                                </span>
                              )}
                            </div>
                            <div className="space-y-1 text-sm">
                              <div className="flex gap-2">
                                <span className="text-[10px] font-bold uppercase text-slate-400 pt-0.5 w-9 shrink-0">LẤY</span>
                                <span className="text-slate-800 font-medium">{job.pickup?.customer_name ?? "—"}</span>
                              </div>
                              <div className="flex gap-2">
                                <span className="text-[10px] font-bold uppercase text-slate-400 pt-0.5 w-9 shrink-0">GIAO</span>
                                <span className="text-slate-800 font-medium">{job.dropoff?.customer_name ?? "—"}</span>
                              </div>
                            </div>
                          </div>

                          {/* Complete */}
                          {isTerminal ? (
                            <p className="text-xs text-slate-500">
                              {statusId === 5 ? "Job đã hoàn thành rồi." : `Không thể thao tác: job ${(JOB_STATUS[statusId!] ?? "").toLowerCase()}.`}
                            </p>
                          ) : (
                            <div className="space-y-2.5">
                              {job.delivery_driver_id ? (
                                <Button
                                  onClick={doComplete}
                                  disabled={completing}
                                  className="w-full h-8 bg-emerald-600 hover:bg-emerald-700"
                                >
                                  {completing ? "Đang hoàn thành…" : "Hoàn thành job"}
                                </Button>
                              ) : (
                                <p className="text-[11px] text-slate-400">Chỉ hoàn thành được job đã giao cho tài xế.</p>
                              )}

                              {/* Change dropoff */}
                              <div className="space-y-1.5">
                                {job.started && (
                                  <p className="flex items-center gap-1.5 text-[11px] text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                    <AlertTriangle className="size-3.5 shrink-0" strokeWidth={2} />
                                    Giao Nhận Mẫu đã bắt đầu — đổi điểm giao sẽ thay đổi lộ trình giữa chuyến.
                                  </p>
                                )}
                                <div className="relative" onBlur={(e) => {
                                  if (!e.currentTarget.contains(e.relatedTarget)) setShowLocationList(false);
                                }}>
                                  <input
                                    type="text"
                                    value={locationSearch}
                                    onChange={(e) => { setLocationSearch(e.target.value); setLocationId(""); setLocationName(""); setShowLocationList(true); }}
                                    onFocus={() => setShowLocationList(true)}
                                    aria-label="Tìm điểm giao theo tên, địa chỉ hoặc mã địa điểm"
                                    placeholder="Đổi điểm giao → tìm địa điểm…"
                                    className="w-full border border-slate-300 rounded-lg px-3 py-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
                                  />
                                  {locationSearch && (
                                    <button
                                      aria-label="Xoá điểm giao đã tìm"
                                      className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50"
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={clearLocation}
                                    >
                                      ×
                                    </button>
                                  )}
                                  {showLocationList && !locationId && filteredLocations.length > 0 && (
                                    <ul className="absolute z-10 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-52 overflow-y-auto mt-1">
                                      {filteredLocations.map((l) => (
                                        <li key={l.customer_id}>
                                          <button
                                            type="button"
                                            className="w-full px-3 py-2 text-left hover:bg-indigo-50 focus-visible:bg-indigo-50"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => {
                                              setLocationId(l.customer_id);
                                              setLocationName(l.customer_name);
                                              setLocationSearch(l.customer_name);
                                              setShowLocationList(false);
                                            }}
                                          >
                                            <div className="text-sm font-medium text-slate-800">{l.customer_name}</div>
                                            <div className="text-xs text-slate-400 truncate">{l.address_line_1}</div>
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                                {locationsLoading && <p role="status" className="text-xs text-slate-500">Đang tải địa điểm…</p>}
                                {locationsError && (
                                  <p role="alert" className="text-xs text-red-600">
                                    {locationsError} <button type="button" className="underline" onClick={() => setLocationsRetry((n) => n + 1)}>Thử lại</button>
                                  </p>
                                )}
                                {showLocationList && !locationId && !locationsLoading && !locationsError && (
                                  <p role="status" className="text-xs text-slate-500">
                                    {filteredLocations.length === 0 ? "Không tìm thấy địa điểm." : filteredLocations.length === 100 ? "Hiển thị tối đa 100 địa điểm — gõ thêm để thu hẹp." : ""}
                                  </p>
                                )}
                                <Button
                                  onClick={doChangeDropoff}
                                  disabled={!locationId || changing}
                                  className="w-full h-8 bg-indigo-600 hover:bg-indigo-700"
                                >
                                  {changing ? "Đang đổi…" : locationId ? `Đổi điểm giao → ${locationName}` : "Đổi điểm giao"}
                                </Button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
