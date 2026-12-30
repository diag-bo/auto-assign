"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { LabcenterUser } from "@/components/labcenter-gate";
import { Activity, AlertTriangle, Banknote, Bot, Boxes, Bug, CalendarClock, CalendarDays, CalendarRange, CarTaxiFront, ChevronDown, ClipboardList, Clock3, ClockAlert, Contact, Fuel, Gauge, HatGlasses, Hourglass, Images, Loader2, LogOut, MapPin, NotebookText, PartyPopper, Power, RefreshCw, Route, Search, Star, Settings, SquareParking, Tag, Truck, UserPlus, Wallet } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { RemovedCartrackClients } from "./removed-cartrack-clients";
import { DataSourceIcon } from "./data-source-icon";
import { Button } from "@/components/ui/button";
import { serviceHeartbeat } from "./stats-sidebar";
import { useHoldHint } from "./hold-hint";
import { ActivityLog } from "./activity-log";
import { type HeldJob } from "./note-review-panel";
import { JobAdminPanel, type JobAdminRequest } from "./job-admin-panel";
import { FailedJobsPanel, type ScheduleErrorRow } from "./failed-jobs-panel";
import type { StuckBatch } from "@/lib/batch-arrival";
import { DAYS_IN_WEEK, LeaveStatusPanel, type LeaveWeek } from "./leave-status-panel";
import { ConfigTodoPanel } from "./config-todo-panel";
import { SheetAlarmBanner } from "./sheet-alarm-banner";
import { IssueReporter } from "./issue-reporter";
import { toast } from "sonner";
import type { LogEntry, PickupWarning, FailedJob, ConfigDriver, SheetAlarm, UnfinishedConfigRow, CoverageGap, BranchRule } from "@/lib/types";
import type { DeploymentBeat } from "@/lib/smart-log-kv";
import type { ShiftOverlap } from "@/lib/types";
import { overlapKey } from "@/lib/config-shift";
import type { FtFinding } from "@/lib/ft-plan";
import { findingText } from "@/lib/ft-plan-text";
import { initialPollMemory, nextPoll, type PollStatus } from "@/lib/poll-schedule";
import type { LeaveOnDate, InvalidLeaveRow, SpanningLeaveRow } from "@/lib/leave-config";
import type { LeaveSuppression } from "@/lib/leave-suppression";
import type { LabcenterMetadataReport } from "@/lib/master-sync";

type Env = "prod" | "uat";
type RightTab = "attention" | "live" | "batch" | "batchtrips" | "issues" | "config" | "schedule" | "distance" | "tat" | "idle" | "pay" | "overtime" | "gas" | "ridehail" | "parking" | "holidays" | "drivers" | "locations" | "shifts" | "ftplan" | "sunday" | "tpl" | "bots" | "vip" | "newcustomer";

/** One tab's content: not mounted until first opened, then kept (hidden) while
 *  another tab is shown, so coming back is instant and fetches nothing again. None
 *  of the panels poll on a timer, so a hidden one costs no requests. A panel that
 *  ever adds a timer must pause it while hidden (`hidden` ancestors are display:none). */
function KeepTab({ id, active, visited, children }: { id: RightTab; active: RightTab; visited: ReadonlySet<RightTab>; children: ReactNode }) {
  if (!visited.has(id)) return null;
  return <div className={id === active ? "contents" : "hidden"}>{children}</div>;
}

/** Shown in a tab while its code downloads (first open only). */
function PanelLoading() {
  return <p role="status" className="p-3 text-sm text-slate-500">Đang tải…</p>;
}

// Tabs other than "Cần xử lý" (the landing tab) download their code on first open,
// so the first visit to the dashboard loads one tab's worth of script, not ~25.
const BatchLookupPanel = dynamic(() => import("./batch-lookup-panel").then((m) => m.BatchLookupPanel), { loading: PanelLoading });
const IssueReportsPanel = dynamic(() => import("./issue-reports-panel").then((m) => m.IssueReportsPanel), { loading: PanelLoading });
const BatchTripsPanel = dynamic(() => import("./batch-trips-panel").then((m) => m.BatchTripsPanel), { loading: PanelLoading });
const DistanceTab = dynamic(() => import("./distance-tab").then((m) => m.DistanceTab), { loading: PanelLoading });
const TatTeamPanel = dynamic(() => import("./tat-team-panel").then((m) => m.TatTeamPanel), { loading: PanelLoading });
const IdleTeamPanel = dynamic(() => import("./idle-team-panel").then((m) => m.IdleTeamPanel), { loading: PanelLoading });
const ShiftGrid = dynamic(() => import("./shift-grid").then((m) => m.ShiftGrid), { loading: PanelLoading });
const FtPlanPanel = dynamic(() => import("./ft-plan-panel").then((m) => m.FtPlanPanel), { loading: PanelLoading });
const SundayRosterPanel = dynamic(() => import("./sunday-roster-panel").then((m) => m.SundayRosterPanel), { loading: PanelLoading });
const SalesTool = dynamic(() => import("./sales-tool").then((m) => m.SalesTool), { loading: PanelLoading });
const DriverListPanel = dynamic(() => import("./driver-list-panel").then((m) => m.DriverListPanel), { loading: PanelLoading });
const PayTeamPanel = dynamic(() => import("./pay-team-panel").then((m) => m.PayTeamPanel), { loading: PanelLoading });
const OvertimeReviewPanel = dynamic(() => import("./overtime-review-panel").then((m) => m.OvertimeReviewPanel), { loading: PanelLoading });
const GasAllowancePanel = dynamic(() => import("./gas-allowance-panel").then((m) => m.GasAllowancePanel), { loading: PanelLoading });
const RideHailPanel = dynamic(() => import("./ride-hail-panel").then((m) => m.RideHailPanel), { loading: PanelLoading });
const HolidayPanel = dynamic(() => import("./holiday-panel").then((m) => m.HolidayPanel), { loading: PanelLoading });
const ParkingReviewPanel = dynamic(() => import("./parking-review-panel").then((m) => m.ParkingReviewPanel), { loading: PanelLoading });
const ClientBotsPanel = dynamic(() => import("./client-bots-panel").then((m) => m.ClientBotsPanel), { loading: PanelLoading });
const VipClientsPanel = dynamic(() => import("./vip-clients-panel").then((m) => m.VipClientsPanel), { loading: PanelLoading });
const ConfigBrowserPanel = dynamic(() => import("./config-browser-panel").then((m) => m.ConfigBrowserPanel), { loading: PanelLoading });
const PickupSetupPanel = dynamic(() => import("./pickup-setup-panel").then((m) => m.PickupSetupPanel), { loading: PanelLoading });
const ScheduleListPanel = dynamic(() => import("./schedule-list-panel").then((m) => m.ScheduleListPanel), { loading: PanelLoading });
const LocationsPanel = dynamic(() => import("./locations-panel").then((m) => m.LocationsPanel), { loading: PanelLoading });
const TplMappingsPanel = dynamic(() => import("./locations-panel").then((m) => m.TplMappingsPanel), { loading: PanelLoading });

/** Where a right-click "Báo lỗi" was made, in the menu's own words. */
const TAB_LABEL: Record<RightTab, string> = {
  attention: "Cần xử lý",
  live: "Tra cứu › Nhật ký", batch: "Tra cứu › VID / Batch", batchtrips: "Tra cứu › Batch → chuyến", issues: "Tra cứu › Báo lỗi",
  config: "Master Setup › Config", schedule: "Master Setup › Lịch cố định", shifts: "Master Setup › Bảng ca", ftplan: "Master Setup › Ca làm từ Fleet",
  drivers: "Master Setup › Tài xế", sunday: "Master Setup › Lịch Chủ nhật", locations: "Master Setup › Địa điểm PSC", tpl: "Master Setup › 3PL Mapping",
  bots: "Master Setup › Bot khách hàng", vip: "Master Setup › Khách VIP", newcustomer: "Master Setup › Tạo Mới KH",
  distance: "Khoảng cách & Hiệu suất › Khoảng cách", tat: "Khoảng cách & Hiệu suất › Hiệu suất", idle: "Khoảng cách & Hiệu suất › Thời gian chết",
  pay: "Lương › Lương PT", overtime: "Lương › Tăng ca", gas: "Lương › Phụ cấp xăng", ridehail: "Lương › Xe công nghệ", parking: "Lương › Gửi xe", holidays: "Lương › Ngày lễ",
};

/** 12px at ~1200px wide, 15px from ~1800px. */
const FLUID_TEXT = "text-[clamp(12px,calc(0.5vw+6px),15px)]";

/** Which deploy this page is running (next.config.ts bakes it in at build): the
 *  merged PR's number and the build time, so after a merge a reload shows whether
 *  the new version is live. The full commit title is on hover. */
function BuildTag() {
  const pr = process.env.NEXT_PUBLIC_BUILD_PR;
  const sha = process.env.NEXT_PUBLIC_BUILD_SHA;
  const at = process.env.NEXT_PUBLIC_BUILD_AT;
  const title = process.env.NEXT_PUBLIC_BUILD_TITLE;
  return (
    <span className="flex items-center gap-1 whitespace-nowrap text-xs font-normal text-slate-400 tabular-nums"
      title={`Phiên bản đang chạy\n${title || sha}\nCommit ${sha} · build ${at}`}>
      <Tag aria-hidden="true" className="size-3" />
      <span className="sr-only">Phiên bản</span>{pr ? `#${pr}` : sha} · {at}
    </span>
  );
}

export function Dashboard({ user, onLogout }: { user: LabcenterUser; onLogout: () => void }) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  /** False until the first status poll answers: the switch shows a neutral "…"
   *  rather than flashing red TẮT on every page load. */
  const [statusKnown, setStatusKnown] = useState(false);
  /** An arm/disarm request is in flight: the switch is disabled and spins. */
  const [armBusy, setArmBusy] = useState(false);
  const [armUntil, setArmUntil] = useState<number | null>(null);
  const [armedBy, setArmedBy] = useState<string>("");
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [deployments, setDeployments] = useState<DeploymentBeat[]>([]);
  const [held, setHeld] = useState<HeldJob[]>([]);
  // "Điều chỉnh" on a Cần xử lý row → open that job in the Điều chỉnh job panel.
  const [adminRequest, setAdminRequest] = useState<JobAdminRequest | null>(null);
  const openInAdmin = useCallback(
    (jobId: number) => setAdminRequest((prev) => ({ jobId, seq: (prev?.seq ?? 0) + 1 })),
    [],
  );
  const [warnings, setWarnings] = useState<PickupWarning[]>([]);
  const [warningsAt, setWarningsAt] = useState<string | null>(null);
  const [batchArrivals, setBatchArrivals] = useState<StuckBatch[]>([]);
  /** The week open in the leave panel: which one, and its days from the last reload.
   *  One request reads both days AND that week; it used to be two or three a write. */
  const leaveWeekRef = useRef<string | null>(null);
  const [leaveWeek, setLeaveWeek] = useState<LeaveWeek | null>(null);
  const onLeaveWeekShown = useCallback((from: string | null) => { leaveWeekRef.current = from; }, []);
  const [leavePanelOpen, setLeavePanelOpen] = useState(false);
  const [configRefreshKey, setConfigRefreshKey] = useState(0);
  const [syncingSource, setSyncingSource] = useState<"cartrack" | "labcenter" | null>(null);
  const [metadataReport, setMetadataReport] = useState<(LabcenterMetadataReport & {state:"running"|"complete"|"failed"; error?:string; morningAt?:string}) | null>(null);
  const ignoreIssue = async (issue: LabcenterMetadataReport["issues"][number]) => {
    try {
      const res = await fetch("/api/morning-issues", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({customer_id:issue.customer_id, kind:issue.kind, detail:issue.detail})});
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
      setMetadataReport((prev) => {
        if (!prev) return prev;
        const issues = prev.issues.filter((i) => !(i.customer_id === issue.customer_id && i.kind === issue.kind && i.detail === issue.detail));
        // The morning panel exists only to list findings; with none left it goes, as it does on load.
        return !issues.length && prev.morningAt !== undefined ? null : {...prev, issues};
      });
    } catch (e) { toast.error(`Không bỏ qua được: ${e instanceof Error ? e.message : e}`); }
  };
  const [syncingMisa, setSyncingMisa] = useState(false);
  const [failed, setFailed] = useState<FailedJob[]>([]);
  const [sheetAlarms, setSheetAlarms] = useState<SheetAlarm[]>([]);
  /** Ca làm từ Fleet vs MISA, from the last MISA sync (morning-issues). */
  const [shiftCheck, setShiftCheck] = useState<FtFinding[]>([]);
  const [syncFailure, setSyncFailure] = useState<{at:string; daily:boolean; phase:string|null; misaDone:boolean; error:string} | null>(null);
  const [unfinished, setUnfinished] = useState<UnfinishedConfigRow[]>([]);
  const [gaps, setGaps] = useState<CoverageGap[]>([]);
  const [overlaps, setOverlaps] = useState<ShiftOverlap[]>([]);
  const [parsedAt, setParsedAt] = useState("");
  const [branchRules, setBranchRules] = useState<Record<string, BranchRule[]>>({});
  // Rows the user has just finished, hidden until the engine catches up.
  //
  // The lists come from a snapshot the assign CYCLE publishes, so a save is not
  // reflected until the next one — up to three minutes of a row sitting there
  // looking untouched after a success message said otherwise. The save itself is
  // already confirmed by then (the sheet write returned, and the config was
  // invalidated), so hiding it immediately states what is true.
  //
  // Self-healing on purpose: a key is dropped as soon as the engine stops
  // reporting that row, so this can only ever hide something briefly. If a save
  // somehow did not take, the row comes back on the next poll rather than being
  // suppressed for ever — the failure mode that has bitten this dashboard twice
  // today.
  const [doneKeys, setDoneKeys] = useState<Set<string>>(new Set());
  const markDone = useCallback((key: string) => {
    setDoneKeys((prev) => new Set(prev).add(key));
  }, []);
  const [mappingCount, setMappingCount] = useState(0);
  const [pscRouteCount, setPscRouteCount] = useState(0);
  const [drivers, setDrivers] = useState<ConfigDriver[]>([]);
  const env: Env = "prod";
  const [rightTab, setRightTab] = useState<RightTab>("attention");
  // Tabs opened at least once stay mounted (KeepTab). Updated during render, not in
  // an effect, so a first open shows its panel in the same frame.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<RightTab>>(() => new Set<RightTab>(["attention"]));
  if (!visitedTabs.has(rightTab)) setVisitedTabs(new Set(visitedTabs).add(rightTab));
  const [scheduleErrors, setScheduleErrors] = useState<ScheduleErrorRow[]>([]);
  const [retryingSchedule, setRetryingSchedule] = useState(false);
  const [leave, setLeave] = useState<{
    today: LeaveOnDate[];
    tomorrow: LeaveOnDate[];
    invalid: InvalidLeaveRow[];
    spanning: SpanningLeaveRow[];
    suppressed: LeaveSuppression[];
    suppressedUnreadable: boolean;
    error: boolean;
  }>({
    today: [],
    tomorrow: [],
    invalid: [],
    spanning: [],
    suppressed: [],
    suppressedUnreadable: false,
    error: false,
  });

  // Single source of truth: one KV read returns switch state, live log, held
  // jobs, and pickup warnings — all updated by the cron cycle, zero extra calls.
  // After the first full fetch, polls send ?since=<newest ts we have> and merge
  // the few new entries instead of re-downloading the same 100 every 90s. The
  // boundary second is requested inclusively, so dedupe by ts|level|msg.
  const lastLogTsRef = useRef<string | null>(null);
  // Jobs just approved/scheduled via the panel, mapped to a dismissal expiry. We
  // hide them only during the background-write window (~15s) — covering the
  // immediate refresh and any cron cycle that re-writes the pre-mark job. After
  // it expires we reconcile with the server, so a job whose background work FAILED
  // (server puts it back, with an error) reappears instead of staying hidden.
  const HELD_DISMISS_MS = 30_000;
  const dismissedHeldRef = useRef<Map<number, number>>(new Map());
  // Same optimistic-hide trick for manually-assigned failed jobs ("Gán thủ công"):
  // hide on click, don't wait on the Cartrack assign. The failed snapshot is only
  // rewritten each assign cycle (~3 min), so the window must outlast one cycle or a
  // successful assign would flicker back from the stale snapshot. On error we
  // re-emerge the row immediately (handleManualAssign), independent of this window.
  const FAILED_DISMISS_MS = 4 * 60_000;
  const dismissedFailedRef = useRef<Map<number, number>>(new Map());

  // The status poll says when leave changed (`leaveGen`), so coming back to the tab only
  // re-reads after this long, for what the stamp does not cover (routes, Bảng ca).
  // Without a stamp (Redis down) it is the old 5 minutes.
  const LEAVE_CACHE_MS = 30 * 60_000;
  const LEAVE_NO_STAMP_MS = 5 * 60_000;
  /** The stamp the leave on screen was read under; null = unknown. */
  const leaveGenRef = useRef<string | null>(null);
  const lastLeaveAtRef = useRef(0);
  const lastLeaveDayRef = useRef("");
  const syncStatus = useCallback(async () => {
    try {
      const since = lastLogTsRef.current;
      const qs = new URLSearchParams();
      if (since) qs.set("since", since);
      const res = await fetch(`/api/assign/status?${qs}`);
      const data = await res.json();
      setIsRunning(!!data.armed);
      setStatusKnown(true);
      setArmUntil(data.state?.armedUntil ?? null);
      setArmedBy(data.state?.armedBy ?? "");
      setLastChecked(data.lastChecked ?? null);
      setWarningsAt(data.warningsAt ?? null);
      setDeployments(Array.isArray(data.deployments) ? data.deployments : []);
      if (Array.isArray(data.logs)) {
        const incoming = data.logs as LogEntry[];
        if (!since) {
          setLogs(incoming);
          if (incoming.length) lastLogTsRef.current = incoming[incoming.length - 1].ts;
        } else if (incoming.length) {
          setLogs((prev) => {
            const seen = new Set(
              prev.filter((l) => l.ts >= since).map((l) => `${l.ts}|${l.level}|${l.msg}`)
            );
            const fresh = incoming.filter((l) => !seen.has(`${l.ts}|${l.level}|${l.msg}`));
            if (fresh.length === 0) return prev;
            const merged = [...prev, ...fresh].slice(-300);
            lastLogTsRef.current = merged[merged.length - 1].ts;
            return merged;
          });
        }
      }
      if (Array.isArray(data.held)) {
        const dismissed = dismissedHeldRef.current;
        const now = Date.now();
        for (const [id, exp] of dismissed) if (exp <= now) dismissed.delete(id);
        setHeld((data.held as HeldJob[]).filter((j) => !dismissed.has(j.job_id)));
      }
      if (Array.isArray(data.warnings)) setWarnings(data.warnings);
      if (Array.isArray(data.batchArrivals)) setBatchArrivals(data.batchArrivals as StuckBatch[]);
      if (Array.isArray(data.sheetAlarms)) setSheetAlarms(data.sheetAlarms as SheetAlarm[]);
      if (Array.isArray(data.failed)) {
        const dismissed = dismissedFailedRef.current;
        const now = Date.now();
        for (const [id, exp] of dismissed) if (exp <= now) dismissed.delete(id);
        setFailed((data.failed as FailedJob[]).filter((j) => !dismissed.has(j.job_id)));
      }
      return data as PollStatus & { now?: number; leaveGen?: string | null };
    } catch {
      /* transient network error — keep last known state */
      return null;
    }
  }, []);

  // Fixed-schedule run errors → surfaced in the Cần xử lý tab. The schedule runs
  // once a day, so this only needs loading on mount + manual refresh (not polled).
  const loadScheduleErrors = useCallback(async () => {
    try {
      const res = await fetch("/api/schedule-job/log", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const errs = (data.record?.results ?? []).filter(
        (r: { status?: string }) => r.status === "ERROR",
      ) as ScheduleErrorRow[];
      setScheduleErrors(errs);
    } catch {
      /* leave last known */
    }
  }, []);

  // Leave status (today + tomorrow) for the Cần xử lý tab. Read on mount, after a write
  // here, and when the status poll's stamp says someone else changed leave.
  // `fresh` skips the guard below, so an edit shows at once. On failure we flag an error but keep the
  // last-known lists — the panel shows an error line only when it has nothing,
  // so a transient blip never renders as a false "nobody's on leave".
  // Callers that have just WRITTEN to the leave sheet (a substitute filled, a row
  // deleted) must pass fresh=true: the skip-guard below would otherwise
  // swallow the reload entirely and leave the panel showing the row that was
  // just removed. A supervisor then clicks Xoá a second time, and the second
  // click either takes a duplicate they meant to keep or fails as "not found".
  const loadLeaveStatus = useCallback(async (fresh = false) => {
    // Skip an automatic reload that could not show anything new. This fires on every
    // visibility resume: 255 calls in 12h bought 30s of CPU re-parsing an unchanged value.
    // Two things still always go through: `fresh`, and a change of VN date,
    // so a tab left open past midnight still drops yesterday's roster from "Hôm nay".
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 10);
    if (!fresh && today === lastLeaveDayRef.current && Date.now() - lastLeaveAtRef.current < (leaveGenRef.current ? LEAVE_CACHE_MS : LEAVE_NO_STAMP_MS)) return true;
    lastLeaveAtRef.current = Date.now();
    lastLeaveDayRef.current = today;
    try {
      const week = leaveWeekRef.current;
      const res = await fetch(`/api/leave-status${week ? `?date=${week}&days=${DAYS_IN_WEEK}` : ""}`, { cache: "no-store" });
      if (!res.ok) {
        setLeave((prev) => ({ ...prev, error: true }));
        return false;
      }
      const data = await res.json();
      leaveGenRef.current = typeof data.gen === "string" ? data.gen : null;
      setLeave({
        today: Array.isArray(data.today) ? data.today : [],
        tomorrow: Array.isArray(data.tomorrow) ? data.tomorrow : [],
        invalid: Array.isArray(data.invalid) ? data.invalid : [],
        spanning: Array.isArray(data.spanning) ? data.spanning : [],
        suppressed: Array.isArray(data.suppressed) ? data.suppressed : [],
        suppressedUnreadable: !!data.suppressed_unreadable,
        error: false,
      });
      if (Array.isArray(data.picked?.days)) setLeaveWeek({ from: String(data.picked.from), days: data.picked.days });
      return true;
    } catch {
      setLeave((prev) => ({ ...prev, error: true }));
      return false;
    }
  }, []);

  // The one Cartrack assign call behind every "Gán thủ công" picker. Throws with
  // the server's message so each caller can put its own row back — except a 409
  // (the job was cancelled, finished or given a driver since the list was built), whose row stays
  // hidden: it is gone from the next snapshot anyway, and back on screen it only
  // invites a second click.
  const postManualAssign = useCallback(
    async (jobId: number, driverId: string) => {
      const res = await fetch("/api/admin/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId, driver_id: driverId, env }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { closed: res.status === 409 });
      // The assign went through; a driver far from the pickup is still worth a look.
      if (data.warning) toast.warning(`Đã gán Job ${jobId} — ${data.warning}`, { duration: Infinity, closeButton: true });
      else toast.success(`Đã gán Job ${jobId}`);
    },
    [env],
  );

  // Manual assign from the Cần xử lý panel. Like "Giao ngay": hide the row at
  // once and fire the Cartrack assign in the background — don't make the user wait
  // on the round trip. If the assign errors, re-emerge the exact same row
  // immediately (drop the dismissal + re-add the job object) and toast why.
  const handleManualAssign = useCallback(
    (job: FailedJob, driverId: string) => {
      dismissedFailedRef.current.set(job.job_id, Date.now() + FAILED_DISMISS_MS);
      setFailed((prev) => prev.filter((j) => j.job_id !== job.job_id));

      (async () => {
        try {
          await postManualAssign(job.job_id, driverId);
          // Reconcile after the cycle that clears the snapshot, so a success stays gone.
          setTimeout(() => syncStatus(), FAILED_DISMISS_MS + 500);
        } catch (err) {
          if (!(err as { closed?: boolean }).closed) {
            dismissedFailedRef.current.delete(job.job_id);
            setFailed((prev) =>
              prev.some((j) => j.job_id === job.job_id) ? prev : [...prev, job],
            );
          }
          toast.error(`Gán Job ${job.job_id} thất bại: ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    },
    [postManualAssign, syncStatus],
  );

  // Same picker, same contract, for a job held on its note: name the driver and
  // assign now, instead of handing the job back to the engine ("Giao ngay") or
  // parking it ("Hẹn giờ"). The dismissal uses the 4-minute window, NOT
  // HELD_DISMISS_MS — an approval mark is visible to the server within seconds,
  // but a direct assign only leaves the held snapshot when the next cycle
  // rebuilds it (~3 min), so a shorter hide would flicker the row back.
  const handleHeldManualAssign = useCallback(
    (job: HeldJob, driverId: string) => {
      dismissedHeldRef.current.set(job.job_id, Date.now() + FAILED_DISMISS_MS);
      setHeld((prev) => prev.filter((j) => j.job_id !== job.job_id));

      (async () => {
        try {
          await postManualAssign(job.job_id, driverId);
          setTimeout(() => syncStatus(), FAILED_DISMISS_MS + 500);
        } catch (err) {
          if (!(err as { closed?: boolean }).closed) {
            dismissedHeldRef.current.delete(job.job_id);
            setHeld((prev) =>
              prev.some((j) => j.job_id === job.job_id) ? prev : [...prev, job],
            );
          }
          toast.error(`Gán Job ${job.job_id} thất bại: ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    },
    [postManualAssign, syncStatus],
  );

  // "Đã xử lý" on a "Batch chưa nhận tại D001" row, with one tap to take it back.
  const handleBatchResolve = useCallback(async (batch: StuckBatch) => {
    const post = async (undo: boolean) => {
      try {
        const res = await fetch("/api/admin/batch-resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: batch.code, undo }),
        });
        if (res.ok) return true;
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Không lưu được, vui lòng thử lại");
      } catch {
        toast.error("Mất kết nối, vui lòng thử lại");
      }
      return false;
    };
    if (!(await post(false))) return;
    setBatchArrivals((prev) => prev.filter((b) => b.code !== batch.code));
    toast.success(`Đã xử lý batch ${batch.code}`, {
      duration: 8000,
      action: { label: "Hoàn tác", onClick: () => { void post(true).then((ok) => { if (ok) void syncStatus(); }); } },
    });
  }, [syncStatus]);

  // "Hẹn giờ" on an unconfigured-customer row. Same endpoint and same parking
  // machinery as the note-held scheduler: /api/assign/held validates, answers at
  // once, and does the slow Cartrack writes in the background. Optimistically
  // hide for FAILED_DISMISS_MS — the row only really leaves the snapshot once the
  // next cycle rebuilds it, and a parked job is no longer unassigned so it will
  // not come back. On a rejected request, re-emerge the exact row and say why.
  const handleScheduleFailed = useCallback(
    (job: FailedJob, scheduledAt: string, label: string) => {
      dismissedFailedRef.current.set(job.job_id, Date.now() + FAILED_DISMISS_MS);
      setFailed((prev) => prev.filter((j) => j.job_id !== job.job_id));

      (async () => {
        try {
          const res = await fetch(`/api/assign/held?env=${env}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: job.job_id, scheduledAt }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
          toast.success(`Đang lên lịch Job ${job.job_id} — ${label}…`);
          setTimeout(() => syncStatus(), FAILED_DISMISS_MS + 500);
        } catch (err) {
          dismissedFailedRef.current.delete(job.job_id);
          setFailed((prev) =>
            prev.some((j) => j.job_id === job.job_id) ? prev : [...prev, job],
          );
          toast.error(
            `Không lên lịch được Job ${job.job_id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
    },
    [env, syncStatus],
  );

  const retrySchedule = useCallback(async () => {
    setRetryingSchedule(true);
    try {
      const res = await fetch(`/api/schedule-job?mode=retry&env=${env}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) toast.error(`Lịch cố định: ${data.error ?? `HTTP ${res.status}`}`);
      else if (data.counts) {
        const { ok, error } = data.counts;
        toast.success(`Lịch cố định: ${ok} tạo / ${error} lỗi còn lại`);
      }
      await loadScheduleErrors();
    } catch (e) {
      toast.error(`Lịch cố định lỗi: ${String(e)}`);
    } finally {
      setRetryingSchedule(false);
    }
  }, [env, loadScheduleErrors]);

  // Load config once, then poll status just after each engine cycle should have
  // finished (lib/poll-schedule.ts: once per ~3-min beat, not every 90 s) — and only
  // while the tab is visible. A backgrounded tab pauses (and resumes + refreshes on
  // return), so it stops firing pointless invocations when nobody's looking.
  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((d) => {
        setMappingCount(d.mappingCount ?? 0);
        setPscRouteCount(d.pscRouteCount ?? 0);
        setDrivers(d.drivers ?? []);
      })
      .catch(() => {});
    loadScheduleErrors();
    loadLeaveStatus();
    // The morning sync's Labcenter findings, in the same panel a manual sync fills.
    fetch("/api/morning-issues", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setSyncFailure(d.sync_failure ?? null);
        setShiftCheck(Array.isArray(d.shift_check?.findings) ? d.shift_check.findings : []);
        if (!Array.isArray(d.issues) || !d.issues.length) return;
        setMetadataReport((prev) => prev ?? {matched:0, owners:0, errors:0, totalCodes:0, processed:0, nextCursor:null,
          issues:d.issues, state:"complete", morningAt:d.checked_at ?? ""});
      })
      .catch(() => {});

    // One chain of timeouts. `gen` retires a chain when the tab hides or a new one
    // starts on return, so a poll already in flight cannot start a second chain.
    let timer: ReturnType<typeof setTimeout> | null = null;
    let gen = 0;
    let memory = initialPollMemory();
    const stop = () => { gen++; if (timer) { clearTimeout(timer); timer = null; } };
    const poll = async () => {
      const mine = ++gen;
      timer = null;
      const data = await syncStatus();
      // Someone else changed leave since the rows on screen were read (a driver filed,
      // another admin named a substitute): read it now, not on the next visit to the tab.
      if (data?.leaveGen && leaveGenRef.current && data.leaveGen !== leaveGenRef.current) void loadLeaveStatus(true);
      if (mine !== gen || document.hidden) return;
      // Server time: the heartbeat stamps are the server's, a phone's clock may not be.
      const now = typeof data?.now === "number" ? data.now : Date.now();
      const next = nextPoll(memory, data, now);
      memory = next.memory;
      timer = setTimeout(poll, next.delay);
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      // Refetch leave on resume too: a tab left open past midnight would
      // otherwise keep yesterday's roster under the "Hôm nay" header.
      else { stop(); poll(); loadLeaveStatus(); }
    };

    poll();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [syncStatus, loadScheduleErrors, loadLeaveStatus]);

  // "Cần tạo config" lists: only while the Config tab is open, and again after a
  // save or refresh (configRefreshKey). Not on the status poll — ~150 KB looked at
  // about once a week.
  const configTabOpen = rightTab === "config";
  useEffect(() => {
    if (!configTabOpen) return;
    let live = true;
    fetch("/api/config/todo", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!live || !data) return;
        const nextUnfinished = (data.unfinished ?? []) as UnfinishedConfigRow[];
        const nextGaps = (data.gaps ?? []) as CoverageGap[];
        const nextOverlaps = (data.overlaps ?? []) as ShiftOverlap[];
        setUnfinished(nextUnfinished);
        setGaps(nextGaps);
        setOverlaps(nextOverlaps);
        setBranchRules((data.branchRules ?? {}) as Record<string, BranchRule[]>);
        setParsedAt(typeof data.parsedAt === "string" ? data.parsedAt : "");
        // Forget a row the config no longer reports: it has caught up, and keeping
        // the key would hide the row if it ever legitimately came back.
        setDoneKeys((prev) => {
          if (prev.size === 0) return prev;
          const keep = new Set<string>([
            ...nextUnfinished.map((u) => `u:${u.rule_id}`),
            ...nextGaps.map((g) => `g:${g.customer_id}|${g.dropoff_name ?? ""}|${g.at}`),
            ...nextOverlaps.map((o) => `o:${overlapKey(o)}`),
          ]);
          const next = new Set([...prev].filter((k) => keep.has(k)));
          return next.size === prev.size ? prev : next;
        });
      })
      .catch(() => { /* keep what is shown */ });
    return () => { live = false; };
  }, [configTabOpen, configRefreshKey]);

  // Turn the switch ON — arm the server-side engine until the next 22:00 VN.
  const arm = useCallback(async () => {
    setArmBusy(true);
    try {
      const res = await fetch("/api/assign/arm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ env }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.armed) {
        toast.error(data.error ?? "Không thể bật tự động");
        return;
      }
      setIsRunning(true);
      setArmUntil(data.state?.armedUntil ?? null);
      setArmedBy(data.state?.armedBy ?? "");
      toast.success("Đã bật — System tự động chạy đến 22:00");
    } catch {
      toast.error("Không thể bật tự động");
    } finally {
      setArmBusy(false);
    }
  }, [env]);

  // Turn the switch OFF immediately. `reason` is set for auto-disarm (env/mode
  // switch); a manual off leaves it empty. Both record who, for the alert email.
  // A manual off now STAYS off — the server holds it until someone arms again.
  const disarm = useCallback(async (reason?: string) => {
    try {
      const qs = new URLSearchParams();
      if (reason) qs.set("reason", reason);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      setArmBusy(true);
      const res = await fetch(`/api/assign/arm${suffix}`, { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      // Not flipped: the switch must not say TẮT while the engine still runs.
      toast.error("Không tắt được tự động — thử lại");
      return;
    } finally {
      setArmBusy(false);
    }
    setIsRunning(false);
    setArmUntil(null);
    setArmedBy("");
    if (reason) toast.info("Đã tắt tự động");
    // A manual off is sticky and one click from Đồng bộ — so it carries its undo.
    else toast.info("Đã tắt — vẫn TẮT cho tới khi bật lại", { action: { label: "Bật lại", onClick: () => void arm() } });
  }, [arm]);

  const toggleService = useCallback((next: boolean) => {
    if (next) arm(); else disarm();
  }, [arm, disarm]);

  const syncSettings = useCallback(async () => {
    const configRes = await fetch("/api/config?refresh=1", { cache: "no-store" });
    if (!configRes.ok) throw new Error(`Config returned ${configRes.status}`);
    const configData = await configRes.json();
    if (configData.status === "error") throw new Error(configData.error);
    setMappingCount(configData.mappingCount ?? 0);
    setPscRouteCount(configData.pscRouteCount ?? 0);
    setDrivers(configData.drivers ?? []);
    const [leaveLoaded] = await Promise.all([loadLeaveStatus(true), syncStatus()]);
    if (!leaveLoaded) throw new Error("Không tải được lịch nghỉ phép");
  }, [loadLeaveStatus, syncStatus]);

  const handleRefresh = useCallback(async () => {
    try { await syncSettings(); }
    catch (error) { toast.error(`Không tải lại được cài đặt: ${error instanceof Error ? error.message : String(error)}`); }
  }, [syncSettings]);

  const handleSourceSync = useCallback(async (source: "cartrack" | "labcenter") => {
    setSyncingSource(source);
    let report: LabcenterMetadataReport | null = null;
    try {
      if (source === "cartrack") {
        const res = await fetch("/api/master-client-info/sync?phase=profiles", {method:"POST", cache:"no-store"});
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok !== true) throw new Error(data.error || `Cartrack returned ${res.status}`);
      } else {
        report = {matched:0, owners:0, errors:0, totalCodes:0, processed:0, nextCursor:null, issues:[]};
        let after = "";
        do {
          setMetadataReport({...report, state:"running"});
          const res = await fetch(`/api/master-client-info/sync?phase=metadata&limit=100&after=${encodeURIComponent(after)}`, {method:"POST", cache:"no-store"});
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.ok !== true || !data.labcenter) throw new Error(data.error || `Labcenter returned ${res.status}`);
          const batch = data.labcenter as LabcenterMetadataReport;
          if (batch.nextCursor && batch.nextCursor <= after) throw new Error("Labcenter không chuyển sang trang tiếp theo");
          report = {...batch, matched:report.matched+batch.matched, owners:report.owners+batch.owners, errors:report.errors+batch.errors,
            processed:report.processed+batch.processed, issues:[...report.issues,...batch.issues]};
          after = batch.nextCursor ?? "";
        } while (after);
        setMetadataReport({...report, state:"complete"});
      }
      await syncSettings();
      if (report?.issues.length) toast.warning(`Đã đồng bộ Labcenter; ${report.issues.length} mục cần kiểm tra`);
      else toast.success(`Đã đồng bộ ${source === "cartrack" ? "Cartrack" : "Labcenter"} vào Supabase và tải lại cài đặt`);
    } catch (err) {
      if (report) setMetadataReport({...report, state:"failed", error:err instanceof Error ? err.message : String(err)});
      toast.error(`Đồng bộ ${source === "cartrack" ? "Cartrack" : "Labcenter"} thất bại: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // A partial Labcenter run may have saved completed batches; show those too.
      setConfigRefreshKey(key => key + 1);
      setSyncingSource(null);
    }
  }, [syncSettings]);

  const handleMisaRefresh = useCallback(async () => {
    // Vercel runs MISA; wait for Supabase writes before refreshing cached configuration.
    setSyncingMisa(true);
    try {
      const res = await fetch("/api/misa-sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.status === "error") throw new Error(data.error ?? `HTTP ${res.status}`);
      if (data.status === "disabled") throw new Error("Chưa cấu hình đồng bộ MISA trên Vercel");
      if (data.status === "cooldown") {
        // Not an error and not silence: the click was deliberately skipped, so
        // say when it will go again, while still loading the last synced sheets.
        toast.info(
          `Đồng bộ MISA vừa chạy — chờ thêm ${data.cooldown_remaining} phút ` +
            `(giãn cách ${data.cooldown_minutes} phút)`,
        );
        if (data.conclusion !== "success") throw new Error("Lần chạy MISA gần nhất chưa thành công");
      } else if (data.status === "dispatched" || data.status === "already_running") {
        toast.info("Đang lấy dữ liệu MISA; cài đặt sẽ tự đồng bộ khi hoàn tất");
        const previousRunId = data.status === "dispatched" ? data.previous_run_id : null;
        const targetRunId = data.status === "already_running" ? data.id : null;
        const deadline = Date.now() + 20 * 60_000;
        let completed = false;
        while (Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 15_000));
          let status: { id?: number; status?: string; conclusion?: string | null; error?:string; month?: string | null };
          try {
            const statusRes = await fetch("/api/misa-sync", { cache: "no-store" });
            if (!statusRes.ok) continue;
            status = await statusRes.json();
          } catch {
            // A transient status check should not discard a still-running workflow.
            continue;
          }
          if (!status.id || status.id === previousRunId || (targetRunId && status.id !== targetRunId)) continue;
          // MISA is written once the run has no month left; a morning run still has
          // Labcenter ahead of it, which can outlast this wait and is not what was asked for.
          if (status.status !== "completed" && status.month === null) { completed = true; break; }
          if (status.status !== "completed") continue;
          if (status.conclusion !== "success") throw new Error(status.error ?? `Lần chạy MISA kết thúc: ${status.conclusion ?? "không rõ"}`);
          completed = true;
          break;
        }
        if (!completed) throw new Error("Quá thời gian chờ MISA; hãy thử lại trong Đồng Bộ Thông Tin sau khi đồng bộ hoàn tất");
      } else {
        throw new Error(`Trạng thái MISA không rõ: ${data.status ?? "trống"}`);
      }
      await syncSettings();
      setConfigRefreshKey(key => key + 1);
      setSyncFailure(null);
      toast.success("Đã đồng bộ MISA, cài đặt auto-assign và lịch nghỉ phép");
    } catch (err) {
      toast.error(`Đồng bộ MISA thất bại: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSyncingMisa(false);
    }
  }, [syncSettings]);

  const visibleUnfinished = unfinished.filter((u) => !doneKeys.has(`u:${u.rule_id}`));
  const visibleGaps = gaps.filter((g) => !doneKeys.has(`g:${g.customer_id}|${g.dropoff_name ?? ""}|${g.at}`));
  const visibleOverlaps = overlaps.filter((o) => !doneKeys.has(`o:${overlapKey(o)}`));

  // What is going wrong RIGHT NOW, and nothing else.
  //
  // The badge used to count everything the tab renders, which put config to-dos
  // and unfilled leave — both of which sit until a person edits a sheet, neither
  // of which gets worse while you read — beside stuck jobs and late pickups. On
  // an ordinary morning those two swamped the rest, so a badge of 14 said
  // nothing about whether anything was actually on fire, and a badge that is
  // never near zero stops being read at all.
  //
  // Both still render in the tab, under their own headings and their own counts;
  // they are just no longer what the badge is measuring. So the badge is now
  // deliberately LOWER than the number of rows below it — it counts the work the
  // engine is blocked on, not the work waiting on a person.
  const attentionCount =
    held.length + failed.length + warnings.length + scheduleErrors.length +
    batchArrivals.length + sheetAlarms.length + (syncFailure ? 1 : 0) +
    // Only rows the engine still cannot see. A recovered row is already being
    // honoured, so it is a tidy-up, not something to handle today.
    leave.invalid.filter((r) => !r.recovered).length;

  const setupActive = ["config", "schedule", "shifts", "ftplan", "drivers", "sunday", "locations", "tpl", "bots", "vip", "newcustomer"].includes(rightTab);
  const investigateActive = rightTab === "live" || rightTab === "batch" || rightTab === "batchtrips" || rightTab === "issues";
  const operationsActive = rightTab === "distance" || rightTab === "tat" || rightTab === "idle";
  const payActive = rightTab === "pay" || rightTab === "overtime" || rightTab === "gas" || rightTab === "ridehail" || rightTab === "parking" || rightTab === "holidays";

  /** Main menu, on the dark header bar. Text and icons SCALE with the screen
   *  (FLUID_TEXT, icons at 1.25em) instead of the icons being dropped below 2xl:
   *  12px at ~1200px wide up to 15px at ~1800px (supervisor, 2026-12-08). Below
   *  1200px the menu has a row of its own and wraps, so 12px is the floor. */
  const navBtn = (active: boolean) =>
    `min-h-9 px-[0.75em] ${FLUID_TEXT} font-semibold rounded transition-colors flex items-center gap-[0.4em] whitespace-nowrap [&>svg]:size-[1.25em] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
      active ? "bg-white text-slate-900" : "text-slate-300 hover:bg-slate-800 hover:text-white"
    }`;
  /** Sub-menus (Master Setup, Khoảng cách & Hiệu suất): the main menu's height,
   *  icon rule and focus ring; the active item wears the header bar's colour so
   *  it reads as a child of the dark menu above. */
  const tabBtn = (active: boolean) =>
    `min-h-9 px-[0.75em] ${FLUID_TEXT} font-semibold rounded transition-colors border flex items-center gap-[0.4em] whitespace-nowrap [&>svg]:size-[1.25em] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 ${
      active
        ? "bg-slate-900 text-white border-slate-900"
        : "text-slate-600 border-transparent hover:bg-slate-100 hover:text-slate-900"
    }`;
  // Engine switch colour: red only when it is OFF during the hours the engine
  // runs by itself (05:00–22:00, WINDOW_START_MIN/WINDOW_END_MIN in
  // lib/auto-arm.ts) — inside those hours off means someone is holding it off,
  // which is the case that leaves jobs unassigned. Off overnight is routine: grey.
  const vnNowMin = (() => {
    const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":").map(Number);
    return h * 60 + m;
  })();
  const offInRunHours = statusKnown && !isRunning && vnNowMin >= 5 * 60 + 30 && vnNowMin < 22 * 60;
  const armUntilLabel = armUntil
    ? new Date(armUntil).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })
    : "22:00";
  const beat = serviceHeartbeat({ mappingCount, pscRouteCount, lastChecked, deployments });
  const switchTitle = !statusKnown ? "Đang kiểm tra trạng thái tự động gán…"
    : isRunning ? `Tự động gán đang bật đến ${armUntilLabel} — bấm để tắt`
    : offInRunHours ? "Tự động gán đang TẮT trong giờ chạy (05:30–22:00) — job mới không được gán. Bấm để bật"
    : "Tự động gán đang tắt ngoài giờ chạy — bấm để bật";
  // Compact header (supervisor, 2026-12-08): state by knob side + colour, the
  // words and the last-run time on hover / long press.
  const switchHintText = `${!statusKnown ? "…" : isRunning ? "BẬT" : "TẮT"}${beat.label ? ` · chạy lúc ${beat.label}` : ""}\n${switchTitle}\n${beat.tooltip}`;
  const switchHint = useHoldHint(switchHintText);
  const accountHint = useHoldHint(`${user.name || user.email}\n${user.email}\nBấm để đăng xuất`);

  return (
    <div className="flex flex-col min-h-screen lg:h-screen">
      {/* Right-click anywhere → screenshot + drawing → "Báo lỗi" (Shift = browser menu). */}
      <IssueReporter where={TAB_LABEL[rightTab]} />

      {/* Header — wraps to multiple rows on narrow screens */}
      <header className="bg-slate-900 text-white px-3 sm:px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-2 justify-between shrink-0">
        <div className="shrink-0 flex items-baseline gap-2">
          <h1 className="text-base 2xl:text-lg font-semibold" title="Fleet Auto-Assign">Fleet</h1>
          <BuildTag />
        </div>

        {/* Below 1200px the menu WRAPS onto as many rows as it needs: as one
            sideways-scrolling row, phones showed the last tabs cut off at the
            edge with nothing to say there was more (2026-12-08). */}
        {/* The main menu lives IN the header bar: as a row of its own under it, it
            cost every tab ~55px of height before any content. One line from 1200px
            (not xl: a 1920px laptop at 150% scaling is ~1278px wide); below that the menu takes the bar's SECOND line, under the
            title and controls — letting the controls wrap instead left them alone
            on a line of their own with an empty half-bar beside them. From 1200px
            the menu's flex-basis is 0, so on a tight bar it scrolls sideways
            instead of pushing the controls onto a second line (basis-auto let the
            menu's full width decide, and the controls wrapped at ~1500px). */}
        <nav aria-label="Điều hướng chính" className="order-last basis-full min-[1200px]:order-none min-[1200px]:basis-0 min-[1200px]:flex-1 min-w-0 flex flex-wrap min-[1200px]:flex-nowrap items-center gap-1 min-[1200px]:overflow-x-auto min-[1200px]:overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button aria-pressed={rightTab === "attention"} onClick={() => setRightTab("attention")} className={navBtn(rightTab === "attention")}>
              <AlertTriangle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              Cần xử lý
              {attentionCount > 0 && (
                <span className="rounded-full bg-red-600 text-white px-1.5 leading-none py-0.5 text-[11px] font-bold">
                  {attentionCount}
                </span>
              )}
            </button>
            {/* Nhật ký and Tra cứu VID / Batch are both for looking into what
                happened, so they are one menu entry with a sub-menu. */}
            <button aria-pressed={investigateActive} onClick={() => { if (!investigateActive) setRightTab("live"); }} className={navBtn(investigateActive)}
              title="Nhật ký chạy và tra cứu VID / Batch">
              {/* Incognito hat + glasses = investigation: Nhật ký and VID / Batch. */}
              <HatGlasses aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Tra cứu
            </button>
            <button aria-pressed={setupActive} onClick={() => { if (!setupActive) setRightTab("config"); }} className={navBtn(setupActive)}>
              <Settings aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Master Setup
            </button>
            <button aria-pressed={operationsActive} onClick={() => { if (!operationsActive) setRightTab("distance"); }} className={navBtn(operationsActive)}>
              <Gauge aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Khoảng cách &amp; Hiệu suất
            </button>
            <button aria-pressed={payActive} onClick={() => { if (!payActive) setRightTab("pay"); }} className={navBtn(payActive)}>
              <Banknote aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Lương
            </button>
        </nav>
        {/* Wraps on a phone: the four controls are ~460px wide unwrapped and ran
            off the right edge of a 390px screen. The account name gives way first. */}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 sm:gap-4 ml-auto">
          {/* The engine as ONE control: the switch carries its own heartbeat (the
              last cycle's time under BẬT/TẮT), so "is it on and alive?" is one
              glance. A red dot flags a running engine that has stopped beating;
              off, no beat is expected, so no dot. */}
          <div className="relative flex items-center gap-2" {...switchHint.bind}>
            {/* One pill switch — green "BẬT" knob right while running; red "TẮT"
                knob left when held off during run hours; grey "TẮT" off overnight;
                grey "…" until the first poll. Word + knob side carry the state, not
                colour alone. Disabled and spinning while its request runs. */}
            <button
              type="button"
              role="switch"
              aria-checked={statusKnown ? isRunning : "mixed"}
              aria-busy={armBusy || undefined}
              aria-label={`Tự động gán${statusKnown && isRunning ? `, đến ${armUntilLabel}` : offInRunHours ? ", đang tắt trong giờ chạy" : ""}${beat.label ? `, chạy lúc ${beat.label}` : ""}${statusKnown && isRunning && !beat.fresh ? ", mất tín hiệu" : ""}`}
              title={switchHintText}
              disabled={!statusKnown || armBusy}
              onClick={() => { if (switchHint.swallowClick()) return; toggleService(!isRunning); }}
              className={`relative h-9 w-[3.75rem] shrink-0 rounded-full border shadow-[inset_0_2px_4px_rgba(0,0,0,0.3)] transition-colors motion-reduce:transition-none disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                !statusKnown ? "border-slate-600 bg-slate-700"
                : isRunning ? "border-emerald-500 bg-emerald-700 hover:bg-emerald-800"
                : offInRunHours ? "border-red-400 bg-red-600 hover:bg-red-700"
                : "border-slate-500 bg-slate-700 hover:bg-slate-600"}`}
            >
              {statusKnown && isRunning && !beat.fresh && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-red-500 ring-2 ring-slate-900 motion-safe:animate-pulse" />}
              <span
                aria-hidden="true"
                className={`absolute left-[3px] top-[3px] grid size-7 place-items-center rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.45)] transition-transform duration-200 ease-out motion-reduce:transition-none ${
                  statusKnown && isRunning ? "translate-x-[1.5rem]" : "translate-x-0"}`}
              >
                {armBusy || !statusKnown
                  ? <Loader2 className="size-4 text-slate-500 motion-safe:animate-spin" strokeWidth={2.5} />
                  : <Power className={`size-4 ${isRunning ? "text-emerald-700" : offInRunHours ? "text-red-600" : "text-slate-500"}`} strokeWidth={2.5} />}
              </span>
            </button>
            {switchHint.bubble}
          </div>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              {/* Quiet on the dark bar: the rarest action (it already runs at 05:00)
                  was the loudest block on it. The label stays put while syncing —
                  the icon spins — so the one-line bar never reflows. */}
              <Button variant="outline" size="sm" className="h-9 gap-2 border-slate-600 bg-transparent text-slate-200 shadow-none hover:bg-slate-800 hover:text-white focus-visible:ring-sky-400/60" disabled={!!syncingSource || syncingMisa} aria-busy={!!syncingSource || syncingMisa || undefined} title={syncingSource || syncingMisa ? "Đang đồng bộ…" : "Kéo dữ liệu mới từ Cartrack / MISA / Labcenter về Supabase (tự chạy 05:00 mỗi ngày)"}>
                <RefreshCw aria-hidden="true" className={`size-4 ${syncingSource || syncingMisa ? "motion-safe:animate-spin" : ""}`} />
                {/* Icon only (supervisor, 2026-12-08): the label cost the menu its room. */}
                <span className="sr-only">Đồng bộ thông tin</span>
                {(syncingSource || syncingMisa) && <span className="sr-only">: đang đồng bộ</span>}
                <ChevronDown aria-hidden="true" className="size-3.5 text-slate-400" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-64 max-w-[calc(100vw-24px)] rounded-lg border border-slate-200 bg-white p-1.5 text-sm text-slate-900 shadow-md">
                {(["cartrack", "misa", "labcenter"] as const).map(source => <DropdownMenu.Item key={source}
                  onSelect={() => { if (source === "misa") void handleMisaRefresh(); else void handleSourceSync(source); }}
                  className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 outline-none data-[highlighted]:bg-slate-100 data-[highlighted]:text-slate-950">
                  <DataSourceIcon source={source} />
                  <span className="flex-1">{source === "cartrack" ? "Cartrack" : source === "misa" ? "MISA" : "Labcenter (Sapoche)"}</span>
                  <RefreshCw aria-hidden="true" className="size-3.5 text-slate-500" />
                </DropdownMenu.Item>)}
                <p className="mt-1 border-t border-slate-200 px-2.5 pt-2 pb-1 text-xs leading-5 text-slate-600">Nguồn → Supabase → cài đặt đã lưu<br />Tự động mỗi ngày lúc 05:00</p>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <span className="relative" {...accountHint.bind}>
          <Button variant="outline" size="sm" onClick={() => { if (accountHint.swallowClick()) return; onLogout(); }} title={`${user.name || user.email} · ${user.email}\nBấm để đăng xuất`}
            className="h-9 w-9 gap-2 border-slate-600 bg-transparent text-slate-200 shadow-none hover:bg-slate-800 hover:text-white focus-visible:ring-sky-400/60">
            <LogOut aria-hidden="true" className="size-4" />
            <span className="sr-only">Đăng xuất {user.name || user.email}</span>
          </Button>
          {accountHint.bubble}
          </span>
        </div>
      </header>

      {/* Body — single full-width column now (the sidebar is gone; Cần xử lý is
          the landing tab, Live Log is just the log). */}
      <div className="flex flex-col lg:flex-1 lg:min-h-0 p-2 sm:p-3">
        <div className="min-w-0 flex flex-col gap-1.5 lg:flex-1 lg:min-h-0">
          {/* Sub-menus sit right under the bar, ABOVE the warning banners — below
              them a banner pushed the sub-menu away from the menu it belongs to. */}
          {setupActive && <nav aria-label="Master Setup" className="flex flex-wrap items-center gap-1 shrink-0">
            {([
              ["config", ClipboardList, "Config"], ["schedule", CalendarClock, "Lịch cố định"],
              ["shifts", Clock3, "Bảng ca"], ["ftplan", CalendarRange, "Ca làm từ Fleet"], ["drivers", Contact, "Tài xế"], ["sunday", CalendarDays, "Lịch Chủ nhật"], ["locations", MapPin, "Địa điểm PSC"],
              ["tpl", Truck, "3PL Mapping"], ["bots", Bot, "Bot khách hàng"], ["vip", Star, "Khách VIP"], ["newcustomer", UserPlus, "Tạo Mới KH"],
            ] as const).map(([tab, Icon, label]) => <button key={tab} aria-pressed={rightTab === tab} onClick={() => setRightTab(tab)} className={tabBtn(rightTab === tab)}>
              <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> {label}
            </button>)}
          </nav>}
          {investigateActive && <nav aria-label="Tra cứu" className="flex flex-wrap items-center gap-1 shrink-0">
            <button aria-pressed={rightTab === "live"} onClick={() => setRightTab("live")} className={tabBtn(rightTab === "live")}>
              <NotebookText aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Nhật ký
            </button>
            <button aria-pressed={rightTab === "batch"} onClick={() => setRightTab("batch")} className={tabBtn(rightTab === "batch")}>
              <Search aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> VID / Batch
            </button>
            <button aria-pressed={rightTab === "batchtrips"} onClick={() => setRightTab("batchtrips")} className={tabBtn(rightTab === "batchtrips")}>
              <Boxes aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Batch → chuyến
            </button>
            {/* Its own page (phone-sized, one job at a time), same sign-in as this dashboard. */}
            <a href="/picture" target="_blank" rel="noopener" title="Chấm Đạt / Không đạt ảnh giao nhận của chuyến đã xong hôm nay" className={tabBtn(false)}>
              <Images aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Duyệt ảnh
            </a>
            <button aria-pressed={rightTab === "issues"} onClick={() => setRightTab("issues")} className={tabBtn(rightTab === "issues")}
              title="Báo lỗi đã gửi. Chuột phải ở bất kỳ đâu để báo lỗi mới (Shift + chuột phải = menu trình duyệt)">
              <Bug aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Báo lỗi
            </button>
          </nav>}
          {operationsActive && <nav aria-label="Khoảng cách và Hiệu suất" className="flex flex-wrap items-center gap-1 shrink-0">
            <button aria-pressed={rightTab === "distance"} onClick={() => setRightTab("distance")} className={tabBtn(rightTab === "distance")}><Route aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Khoảng cách</button>
            <button aria-pressed={rightTab === "tat"} onClick={() => setRightTab("tat")} className={tabBtn(rightTab === "tat")}><Activity aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Hiệu suất</button>
            <button aria-pressed={rightTab === "idle"} onClick={() => setRightTab("idle")} className={tabBtn(rightTab === "idle")}><Hourglass aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Thời gian chết</button>
          </nav>}
          {payActive && <nav aria-label="Lương" className="flex flex-wrap items-center gap-1 shrink-0">
            <button aria-pressed={rightTab === "pay"} onClick={() => setRightTab("pay")} className={tabBtn(rightTab === "pay")}><Wallet aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Lương PT</button>
            <button aria-pressed={rightTab === "overtime"} onClick={() => setRightTab("overtime")} className={tabBtn(rightTab === "overtime")}><ClockAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Tăng ca</button>
            <button aria-pressed={rightTab === "gas"} onClick={() => setRightTab("gas")} className={tabBtn(rightTab === "gas")}><Fuel aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Phụ cấp xăng</button>
            <button aria-pressed={rightTab === "ridehail"} onClick={() => setRightTab("ridehail")} className={tabBtn(rightTab === "ridehail")}><CarTaxiFront aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Xe công nghệ</button>
            <button aria-pressed={rightTab === "parking"} onClick={() => setRightTab("parking")} className={tabBtn(rightTab === "parking")}><SquareParking aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Gửi xe</button>
            <button aria-pressed={rightTab === "holidays"} onClick={() => setRightTab("holidays")} className={tabBtn(rightTab === "holidays")}><PartyPopper aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /> Ngày lễ</button>
          </nav>}
          {syncFailure && (
            <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-900 shrink-0">
              <span className="font-semibold">
                {syncFailure.daily ? "Đồng bộ buổi sáng" : "Đồng bộ MISA"}{" "}
                {new Date(syncFailure.at).toLocaleString("vi-VN", {timeZone:"Asia/Ho_Chi_Minh", hour:"2-digit", minute:"2-digit", day:"2-digit", month:"2-digit"})} không hoàn tất
              </span>
              {` ở bước ${({profiles:"Cartrack", misa:"MISA", metadata:"Labcenter", cache:"cập nhật cài đặt"} as Record<string,string>)[syncFailure.phase ?? ""] ?? "không rõ"} (${syncFailure.error}). `}
              {syncFailure.misaDone
                ? "Lịch ca và ngày nghỉ MISA đã cập nhật; "
                : "Lịch ca và ngày nghỉ từ MISA chưa được cập nhật — "}
              chọn Đồng Bộ Thông Tin → MISA để chạy lại.
            </p>
          )}
          {shiftCheck.length > 0 && (
            <button onClick={() => setRightTab("ftplan")} className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-left text-xs leading-relaxed text-amber-900 shrink-0 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-blue-600">
              <span className="font-semibold">Ca trong MISA khác Ca làm từ Fleet</span>
              <span className="block"><b>{shiftCheck[0].full_name}</b> · {findingText(shiftCheck[0])}</span>
              {shiftCheck.length > 1 && <span className="block">… và {shiftCheck.length - 1} chỗ khác.</span>}
              <span className="block underline">Bấm để xem cần làm gì.</span>
            </button>
          )}
          <RemovedCartrackClients refreshKey={configRefreshKey} onDeleted={async()=>{await syncSettings();setConfigRefreshKey(key=>key+1);}} />
          {metadataReport && (
            <details className={`rounded-md border px-3 py-2 text-xs shrink-0 ${metadataReport.issues.length || metadataReport.state === "failed" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-700"}`}>
              <summary className="cursor-pointer leading-relaxed focus-visible:outline-2 focus-visible:outline-blue-600">
                <span className="font-semibold">
                  Labcenter · {metadataReport.morningAt !== undefined ? `Kiểm tra buổi sáng${metadataReport.morningAt ? ` ${new Date(metadataReport.morningAt).toLocaleString("vi-VN", {timeZone:"Asia/Ho_Chi_Minh", hour:"2-digit", minute:"2-digit", day:"2-digit", month:"2-digit"})}` : ""} · ${metadataReport.issues.length} mục cần kiểm tra · Xem chi tiết` : metadataReport.state === "running" ? metadataReport.totalCodes > 0 ? `Đã kiểm tra ${metadataReport.processed}/${metadataReport.totalCodes} mã khách hàng` : "Đang lấy danh sách khách hàng và điểm giao…" : metadataReport.state === "failed" ? "Đồng bộ chưa hoàn tất" : `Đồng bộ hoàn tất · Đã kiểm tra ${metadataReport.processed} mã khách hàng`}
                </span>
                {metadataReport.morningAt === undefined && (metadataReport.processed > 0 || metadataReport.state === "complete") && <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-normal">
                  <span>{metadataReport.matched} địa điểm khớp liên kết</span>
                  <span>{metadataReport.owners} địa điểm có thông tin sales / supervisor</span>
                  {metadataReport.state !== "failed" || metadataReport.issues.length > 0 ? <span className="font-semibold">{metadataReport.issues.length > 0 ? `${metadataReport.issues.length} mục cần kiểm tra · Xem chi tiết` : metadataReport.state === "complete" ? "Không có vấn đề cần kiểm tra" : "Chưa phát hiện vấn đề"}</span> : null}
                </span>}
                {metadataReport.state === "failed" && <span className="mt-1 block font-normal">{metadataReport.error}. Chọn Đồng Bộ Thông Tin → Labcenter để thử lại.</span>}
              </summary>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-current/15 pt-2">
                <span className="max-w-prose leading-relaxed">Đối chiếu điểm giao mặc định, ETA và người phụ trách từ Labcenter. Các số trên là kết quả kiểm tra, không phải số hồ sơ thay đổi. Giá trị chưa xác minh được giữ nguyên. {metadataReport.morningAt !== undefined ? "Mỗi sáng kiểm tra lại toàn bộ khách hàng; mục đã xử lý sẽ tự biến mất sau lần kiểm tra kế tiếp; \"Bỏ qua\" ẩn một mục đến khi nội dung của nó thay đổi." : "Báo cáo hiển thị đến khi tải lại trang."}</span>
                <button className="shrink-0 text-blue-700 underline" onClick={() => {
                  const url = URL.createObjectURL(new Blob([JSON.stringify(metadataReport,null,2)], {type:"application/json"}));
                  const link = document.createElement("a"); link.href=url; link.download="labcenter-refresh-report.json"; link.click(); URL.revokeObjectURL(url);
                }}>Tải báo cáo</button>
              </div>
              {metadataReport.issues.length > 0 && <div className="mt-2 max-h-56 overflow-auto">
                <table className="w-full text-left"><thead><tr><th className="p-1">Mã KH</th><th className="p-1">Địa điểm</th><th className="p-1">Cần kiểm tra</th><th className="p-1"><span className="sr-only">Bỏ qua</span></th></tr></thead>
                  <tbody>{metadataReport.issues.map((issue,i) => <tr key={`${issue.customer_id}:${issue.kind}:${i}`} className="border-t border-amber-200/70">
                    <td className="p-1 align-top">{issue.client_code}</td><td className="p-1 align-top"><span>{issue.name}</span><span className="block text-[10px] opacity-70">{issue.customer_id}</span></td><td className="p-1 align-top">{issue.detail}</td>
                    <td className="p-1 align-top text-right"><button className="whitespace-nowrap text-blue-700 underline" title="Ẩn mục này ở các lần kiểm tra sau, đến khi nội dung thay đổi" onClick={() => void ignoreIssue(issue)}>Bỏ qua</button></td>
                  </tr>)}</tbody>
                </table>
              </div>}
            </details>
          )}

          {/* Tab content. On mobile the page flows + scrolls (definite heights so
              each panel's ScrollArea renders); on lg it's a fixed flex-fill. */}
          <div className="lg:flex-1 lg:min-h-0">
            {/* Every tab opened once stays mounted (hidden while another is shown), so
                going back to it is instant and does not fetch again; each panel keeps
                its own refresh. A tab never opened is never mounted, and its code is
                only downloaded on first open (the dynamic() imports at the top). */}
            <KeepTab id="attention" active={rightTab} visited={visitedTabs}>
                {/* Two columns on a wide screen: the list on the left, the Điều chỉnh
                    job panel beside it (the list is capped at max-w-5xl, so this
                    used to be empty space). On a phone the panel stacks below. */}
                <div className="flex flex-col gap-1.5 lg:flex-row lg:h-full">
                  <div className="flex flex-col gap-1.5 h-[72vh] lg:h-full lg:min-w-0 lg:flex-1">
                    {/* Above the job list on purpose: a refused tab means the engine
                        is running on an older copy of the config than the sheet
                        shows, which changes how you read everything below it. */}
                    <SheetAlarmBanner alarms={sheetAlarms} />
                    {/* Cần xử lý tab — note tasks + unassignable + late + schedule errors */}
                    <div className="flex-1 min-h-0">
                      <FailedJobsPanel
                        held={held}
                        env={env}
                        onNoteRefresh={syncStatus}
                        onNoteAssigned={(jobId) => {
                          dismissedHeldRef.current.set(jobId, Date.now() + HELD_DISMISS_MS);
                          setHeld((prev) => prev.filter((j) => j.job_id !== jobId));
                          // After the background-write window, re-check the server so a
                          // failed job (which the server puts back) reappears promptly.
                          setTimeout(() => syncStatus(), HELD_DISMISS_MS + 500);
                        }}
                        onNoteManualAssign={handleHeldManualAssign}
                        failed={failed}
                        warnings={warnings}
                        warningsAt={warningsAt}
                        batchArrivals={batchArrivals}
                        onBatchResolve={handleBatchResolve}
                        scheduleErrors={scheduleErrors}
                        drivers={drivers}
                        onAssign={handleManualAssign}
                        onConfigSaved={(jobId) => {
                          // Hide the row until a cycle has run on the new config: the
                          // snapshot is stale until then. Still failing → it comes back.
                          dismissedFailedRef.current.set(jobId, Date.now() + FAILED_DISMISS_MS);
                          setFailed((prev) => prev.filter((j) => j.job_id !== jobId));
                          setConfigRefreshKey(k => k + 1);
                          void handleRefresh();
                        }}
                        onScheduleFailed={handleScheduleFailed}
                        leaveToday={leave.today}
                        leaveTomorrow={leave.tomorrow}
                        leaveMinimized={leavePanelOpen}
                        onLeaveRefresh={async () => { await loadLeaveStatus(true); }}
                        onRetrySchedule={retrySchedule}
                        retryingSchedule={retryingSchedule}
                        onOpenJob={openInAdmin}
                      />
                    </div>
                    {/* Leave status — reference, below the actionable list; collapsed
                        to counts by default but flags uncovered drivers in amber. */}
                    <LeaveStatusPanel
                      today={leave.today}
                      tomorrow={leave.tomorrow}
                      invalid={leave.invalid}
                      spanning={leave.spanning}
                      suppressed={leave.suppressed}
                      suppressedUnreadable={leave.suppressedUnreadable}
                      error={leave.error}
                      drivers={drivers}
                      onRefresh={async () => { await loadLeaveStatus(true); }}
                      week={leaveWeek}
                      onWeekShown={onLeaveWeekShown}
                      open={leavePanelOpen}
                      onOpenChange={setLeavePanelOpen}
                    />
                  </div>
                  {/* Job admin (complete / geofence bypass / change dropoff) —
                      the tool you reach for when fixing a row in the list. It
                      fetches nothing until someone searches or presses
                      "Điều chỉnh" on a row, so living on the landing tab costs no
                      requests. */}
                  <div className="lg:h-full lg:w-[26rem] lg:shrink-0">
                    <JobAdminPanel env={env} drivers={drivers} openRequest={adminRequest} />
                  </div>
                </div>
            </KeepTab>
            <KeepTab id="batch" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <BatchLookupPanel />
                </div>
            </KeepTab>
            <KeepTab id="issues" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><IssueReportsPanel /></div>
            </KeepTab>
            <KeepTab id="batchtrips" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <BatchTripsPanel />
                </div>
            </KeepTab>
            <KeepTab id="config" active={rightTab} visited={visitedTabs}>
                {/* Mounted on first open, so the ~1,700-row fetch happens when
                    someone asks for it and not before. */}
                <div className="h-[72vh] lg:h-full overflow-y-auto flex flex-col gap-2">
                  {/* ETA review first but collapsed (it fetches on first open),
                      then the to-dos, then the table they are edits to.
                      A column, so the table takes whatever height the two panels
                      above leave: it has its own scroller with a sticky header,
                      and a fixed 28rem box inside an outer scroller was two
                      scrollbars for one list. The min-height keeps it usable
                      when the to-do list is open, at the cost of an outer
                      scroll only then. */}
                  <PickupSetupPanel />
                  <ConfigBrowserPanel drivers={drivers} refreshKey={configRefreshKey} beforeTable={renderProfile => <ConfigTodoPanel
                    gaps={visibleGaps}
                    overlaps={visibleOverlaps}
                    unfinished={visibleUnfinished}
                    branchRules={branchRules}
                    drivers={drivers}
                    parsedAt={parsedAt}
                    onSaved={(key?: string) => { if (key) markDone(key); setConfigRefreshKey(value => value + 1); void handleRefresh(); }}
                    renderProfile={renderProfile}
                  />} />
                </div>
            </KeepTab>
            <KeepTab id="live" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <ActivityLog logs={logs} />
                </div>
            </KeepTab>
            <KeepTab id="schedule" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <ScheduleListPanel env={env} drivers={drivers} />
                </div>
            </KeepTab>
            <KeepTab id="tat" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <TatTeamPanel />
                </div>
            </KeepTab>
            <KeepTab id="idle" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <IdleTeamPanel />
                </div>
            </KeepTab>
            <KeepTab id="shifts" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] min-h-0 lg:h-full"><ShiftGrid /></div>
            </KeepTab>
            <KeepTab id="ftplan" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] min-h-0 lg:h-full"><FtPlanPanel /></div>
            </KeepTab>
            <KeepTab id="sunday" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><SundayRosterPanel drivers={drivers} /></div>
            </KeepTab>
            <KeepTab id="pay" active={rightTab} visited={visitedTabs}>
                {/* Mounted on first open, like the config browser: a month of
                    punches across the fleet is not something to fetch on every
                    dashboard load for the days nobody opens it. */}
                <div className="h-[72vh] lg:h-full">
                  <PayTeamPanel />
                </div>
            </KeepTab>
            <KeepTab id="overtime" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><OvertimeReviewPanel /></div>
            </KeepTab>
            <KeepTab id="gas" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><GasAllowancePanel /></div>
            </KeepTab>
            <KeepTab id="ridehail" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><RideHailPanel /></div>
            </KeepTab>
            <KeepTab id="parking" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><ParkingReviewPanel /></div>
            </KeepTab>
            <KeepTab id="holidays" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><HolidayPanel /></div>
            </KeepTab>
            <KeepTab id="drivers" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><DriverListPanel /></div>
            </KeepTab>
            <KeepTab id="newcustomer" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full overflow-y-auto"><SalesTool /></div>
            </KeepTab>
            <KeepTab id="tpl" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><TplMappingsPanel /></div>
            </KeepTab>
            <KeepTab id="bots" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><ClientBotsPanel /></div>
            </KeepTab>
            <KeepTab id="vip" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full"><VipClientsPanel /></div>
            </KeepTab>
            <KeepTab id="locations" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full overflow-y-auto">
                  <LocationsPanel />
                </div>
            </KeepTab>
            <KeepTab id="distance" active={rightTab} visited={visitedTabs}>
                <div className="h-[72vh] lg:h-full">
                  <DistanceTab env={env} />
                </div>
            </KeepTab>
          </div>
        </div>
      </div>
    </div>
  );
}
