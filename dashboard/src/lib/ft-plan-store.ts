/** Ca làm từ Fleet: Supabase reads/writes. SERVER ONLY. Rules live in ft-plan.ts. */
import { sbInsert, sbPatch, sbRpc, sbSelectAll, sbUpsert } from "./supabase-rest";
import { loadHolidays } from "./holidays";
import { shiftDrivers } from "./driver-shifts";
import { employmentOf } from "./driver-label";
import { UUID } from "./master-reconcile";
import { cleanWeek, comparePlan, hasMisaCode, matchMisaCodes, weekError, type FtDay, type FtFinding, type FtPlan, type MisaDay } from "./ft-plan";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_COLS = "id,driver_id,employee_code,full_name,unit,position,labor_type,days,active_from,active_to,note,revision,updated_at,updated_by";

export const loadPlans = () => sbSelectAll<FtPlan>("ft_shift_plans", `select=${PLAN_COLS}&active=eq.true`, "employee_code.asc,active_from.asc");
type Drivers = Awaited<ReturnType<typeof shiftDrivers>>;
/**
 * A plan made for a driver who had no MISA code yet sits under `driver:<uuid>`.
 * Once the master sync has read a real code off their Cartrack name, move the plan
 * onto it, so the next change, the MISA file and the check all see one person.
 * One PATCH, only when such a plan meets its code; otherwise nothing is written.
 */
export async function rekeyPlans(plans: FtPlan[], drivers: Drivers): Promise<FtPlan[]> {
  const codeOf = new Map(drivers.filter((d) => d.active && hasMisaCode(d.employee_code)).map((d) => [d.driver_id, d.employee_code]));
  const taken = new Set(plans.map((p) => p.employee_code));
  const moves = new Map<string, string>();
  for (const p of plans) {
    const code = p.driver_id ? codeOf.get(p.driver_id) : undefined;
    if (hasMisaCode(p.employee_code) || !code || taken.has(code)) continue;
    moves.set(p.employee_code, code);
  }
  for (const [old, code] of moves) {
    try { await sbPatch("ft_shift_plans", `employee_code=eq.${encodeURIComponent(old)}&active=eq.true`, { employee_code: code }); }
    catch (e) { console.error(`[ft-plan] rekey ${old} → ${code} failed:`, e); moves.delete(old); }
  }
  return moves.size ? plans.map((p) => (moves.has(p.employee_code) ? { ...p, employee_code: moves.get(p.employee_code)! } : p)) : plans;
}
/**
 * A full-time driver with no staff code whose name matches exactly one unclaimed
 * MISA person gets that code written to master_drivers.roster — the same field the
 * master sync fills from a Cartrack name — so Lịch ca, leave and this plan link to
 * them without waiting for the Cartrack rename (user, 2026-12-15). Only where the
 * roster still has no code; logged to master_action_logs. Returns the drivers with
 * the new codes in place, and the names that matched more than one person.
 */
export async function linkMisaCodes(drivers: Drivers, misa: { employee_code: string; full_name: string }[], by: string) {
  const { links, ambiguous } = matchMisaCodes(drivers, misa);
  const done = new Map<string, string>();
  for (const l of links) {
    try {
      const [cur] = await sbSelectAll<{ roster: Record<string, unknown> | null }>("master_drivers", `select=roster&driver_id=eq.${l.driver_id}`, "driver_id.asc");
      if (!cur || (typeof cur.roster?.employee_code === "string" && cur.roster.employee_code.trim())) continue;
      const out = await sbPatch("master_drivers", `driver_id=eq.${l.driver_id}&or=(roster->>employee_code.is.null,roster->>employee_code.eq.)`,
        { roster: { ...(cur.roster ?? {}), employee_code: l.code } });
      if (!out.length) continue;
      done.set(l.driver_id, l.code);
      await sbInsert("master_action_logs", [{ action: "Gán mã MISA Log", occurred_at: new Date().toISOString(), driver_id: l.driver_id, job_id: null,
        details: { code: l.code, name: l.name, by, why: "Trùng tên với nhân viên MISA chưa gắn tài xế" } }]).catch((e) => console.error("[ft-plan] link log failed:", e));
      console.log(`[ft-plan] linked ${l.name} → ${l.code}`);
    } catch (e) { console.error(`[ft-plan] link ${l.name} → ${l.code} failed:`, e); }
  }
  return { drivers: done.size ? drivers.map((d) => (done.has(d.driver_id) ? { ...d, employee_code: done.get(d.driver_id)! } : d)) : drivers,
    linked: links.filter((l) => done.has(l.driver_id)), ambiguous };
}

/** Plans with placeholder codes re-keyed (rekeyPlans). */
export const loadPlansFor = async (drivers: Drivers) => rekeyPlans(await loadPlans(), drivers);
/** Codes of active full-time drivers. */
export const activeFtCodes = (drivers: Drivers) =>
  new Set(drivers.filter((d) => d.active && employmentOf(d.name) === "full-time").map((d) => d.employee_code));

export const holidayDates = async () => new Set((await loadHolidays(true)).map((h) => h.holiday_date));

/** [id, revision] of a person's active versions — what ft_plan_write checks. */
export const expectedOf = (plans: FtPlan[], code: string) =>
  plans.filter((p) => p.employee_code === code).map((p) => [p.id, p.revision]);

type WriteInput = {
  employee_code?: unknown; driver_id?: unknown; from?: unknown; days?: unknown; note?: unknown;
  expected?: unknown; handoff?: { employee_code?: unknown; expected?: unknown } | null;
};

/**
 * Change one person's week from a date (days), or end it the day before (days null).
 * With `handoff`, that other person's week ends the day before in the same
 * transaction — "B takes A's shift". The person must be an active full-time driver
 * for a new week; ending needs only the code (a driver who left is exactly the one
 * whose plan must end).
 */
export async function writePlan(input: WriteInput, by: string) {
  const code = typeof input.employee_code === "string" ? input.employee_code.trim() : "";
  const from = typeof input.from === "string" && DATE.test(input.from) ? input.from : null;
  if (!code || !from) throw new Error("Thiếu tài xế hoặc ngày áp dụng");
  const okExpected = (v: unknown) => Array.isArray(v) && v.every((x) => Array.isArray(x) && x.length === 2 && x.every(Number.isSafeInteger));
  if (!okExpected(input.expected)) throw new Error("Thiếu phiên bản lịch — tải lại");
  const data: Record<string, unknown> = { employee_code: code, from, expected: input.expected, by, days: null,
    note: typeof input.note === "string" ? input.note.slice(0, 300) : "" };
  if (input.days !== null && input.days !== undefined) {
    const bad = weekError(input.days);
    if (bad) throw new Error(bad);
    const driverId = typeof input.driver_id === "string" && UUID.test(input.driver_id) ? input.driver_id : null;
    const driver = (await shiftDrivers()).find((d) => d.active && (driverId ? d.driver_id === driverId : d.employee_code === code));
    if (!driver || driver.employee_code !== code || employmentOf(driver.name) !== "full-time")
      throw new Error("Chỉ lập Ca làm từ Fleet cho tài xế FT đang hoạt động");
    // Unit / position / labour type ride along from the person's latest version, or
    // the handoff source's (a new driver takes over the outgoing one's columns).
    const plans = await loadPlans();
    const src = [...plans.filter((p) => p.employee_code === code)].pop()
      ?? (typeof input.handoff?.employee_code === "string" ? [...plans.filter((p) => p.employee_code === input.handoff!.employee_code)].pop() : undefined);
    Object.assign(data, { days: cleanWeek(input.days as FtDay[]), driver_id: driver.driver_id,
      full_name: driver.name.replace(/^.*?\b(DC|PT)\w*\s+/, "") || driver.name,
      unit: src?.unit ?? "", position: src?.position ?? "", labor_type: src?.labor_type ?? "" });
  }
  if (input.handoff) {
    const h = input.handoff;
    if (typeof h.employee_code !== "string" || !h.employee_code.trim() || !okExpected(h.expected)) throw new Error("Thiếu lịch của tài xế được thay — tải lại");
    data.handoff = { employee_code: h.employee_code.trim(), expected: h.expected };
  }
  try { return await sbRpc<{ id: number | null }>("ft_plan_write", { data }); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(/stale/.test(msg) ? "Ca làm từ Fleet vừa được sửa ở nơi khác — tải lại rồi làm lại" : msg);
  }
}

/** The pay periods the morning MISA sync reads (15th → 14th, previous + current). */
export async function checkRange(): Promise<{ from: string; to: string }> {
  const { payPeriodRange } = await import("../../../misa-fetcher/lib/parse.mjs");
  const r = payPeriodRange() as { monthStart: string; monthEnd: string };
  return { from: r.monthStart, to: r.monthEnd };
}

/** Plan vs what MISA returned, over the sync's pay periods. Supabase only. */
export async function comparePlanWithMisa(by = "đồng bộ MISA"): Promise<{ from: string; to: string; findings: FtFinding[] }> {
  const { from, to } = await checkRange();
  const [rawPlans, holidays, rawDrivers, misa] = await Promise.all([
    loadPlans(), holidayDates(), shiftDrivers(),
    sbSelectAll<MisaDay>("driver_shifts",
      `select=employee_code,full_name,shift_date,slot,day_type,start_time,end_time&source=eq.MISA&employee_code=like.DC*&shift_date=gte.${from}&shift_date=lte.${to}`,
      "employee_code.asc,shift_date.asc,slot.asc"),
  ]);
  // A new hire HR has since added to MISA: link the code first, so the same pass re-keys their plan.
  const { drivers, ambiguous } = await linkMisaCodes(rawDrivers, misa, by);
  const plans = await rekeyPlans(rawPlans, drivers);
  const ftCodes = activeFtCodes(drivers);
  const unsure = new Map(ambiguous.map((a) => [`driver:${a.driver_id}`, a.candidates.join(", ")]));
  const findings = comparePlan(plans, misa, holidays, from, to, ftCodes)
    .map((f) => (f.kind === "no_code" && unsure.has(f.employee_code) ? { ...f, misa: unsure.get(f.employee_code)! } : f));
  return { from, to, findings };
}

/** Run after every MISA sync (morning and manual): the result feeds Cần xử lý. */
export async function saveMisaCheck() {
  const { from, to, findings } = await comparePlanWithMisa();
  await sbUpsert("ft_plan_check", [{ id: 1, checked_at: new Date().toISOString(), range_from: from, range_to: to, findings }], "id");
  return findings.length;
}
