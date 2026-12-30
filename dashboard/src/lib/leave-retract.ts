/**
 * A driver retracting their own đơn nghỉ (Đơn Nghỉ tab, /cham-cong).
 *
 * A leave row is live the moment it is filed — there is no approval step — so
 * "retracting" means switching the row off before the leave starts. The rules,
 * in one place so the list the driver sees and the server's check agree:
 *
 *  - Only the person's OWN rows (both accounts of a DC/PT pair): never a "Thay
 *    ca" row (that is them covering someone, a supervisor's arrangement) and
 *    never a resignation's per-date cover.
 *  - A row the MISA sync wrote (note "MISA auto…") is SHOWN but not retractable:
 *    MISA is the truth for it and would write it back at the next sync. It is
 *    cancelled in MISA.
 *  - Only what has not started: a whole day from TOMORROW on, a half day later
 *    today whose start time has not come, a resignation whose last working day
 *    is today or later. Anything already under way is điều phối's call.
 *  - A day with a substitute already named CAN be retracted; the Zalo message to
 *    điều phối names the substitute so they can be told. Their "Thay ca" rows
 *    go with it (`reconcileThayCa`).
 *
 * A whole-day request is stored one row per day, so consecutive whole days are
 * shown (and retracted) as one request.
 */
import type { LeaveEntry } from "./leave-config";
import { THAY_CA_LABEL, THAY_CA_NOTE_PREFIX, SWAP_NOTE_PREFIX, isResignCover } from "./thay-ca";
import { addDays, timeToMins } from "./time";

export type MyLeaveKind = "nguyen_buoi" | "nua_buoi" | "nghi_viec";

export interface MyLeave {
  key: string;
  kind: MyLeaveKind;
  /** The account the rows are on (a DC/PT pair shows both). */
  account: string;
  /** Whole/half day: first and last day off. Resignation: the LAST WORKING DAY, `to` null. */
  from: string;
  to: string | null;
  hours: string | null;
  subs: string[];
  misa: boolean;
  retractable: boolean;
  /** Why not, in the driver's words, when it cannot be retracted. */
  blocked: string | null;
  items: { leave_id: number; revision: number }[];
}

const isMisa = (e: LeaveEntry) => /^MISA auto\b/.test((e.note ?? "").trim());
const kindOf = (e: LeaveEntry): MyLeaveKind =>
  e.loai_nghi === "Nghỉ việc" ? "nghi_viec"
  : e.gio_bat_dau && e.gio_ket_thuc && timeToMins(e.gio_ket_thuc) > timeToMins(e.gio_bat_dau) ? "nua_buoi"
  : "nguyen_buoi";

/** The person's leave from today on, grouped into requests. `nowMins` = minutes since midnight, VN. */
export function myLeaves(entries: readonly LeaveEntry[], ids: readonly string[], today: string, nowMins: number): MyLeave[] {
  const mine = entries.filter((e) =>
    ids.includes(e.driver_id) && e.leave_id && e.revision &&
    e.loai_nghi !== THAY_CA_LABEL && !isResignCover(e) &&
    !(e.note ?? "").startsWith(THAY_CA_NOTE_PREFIX) && !(e.note ?? "").startsWith(SWAP_NOTE_PREFIX));

  const out: MyLeave[] = [];
  for (const e of mine) {
    const kind = kindOf(e);
    const last = kind === "nghi_viec" ? e.leave_to : (e.leave_to || e.leave_from);
    if (last && last < today) continue; // over
    const misa = isMisa(e);
    let retractable: boolean;
    let blocked: string | null = null;
    if (kind === "nghi_viec") {
      retractable = e.leave_from > today; // leave_from = the day AFTER the last working day
      if (!retractable) blocked = "Đã nghỉ việc từ ngày này — liên hệ Đội điều phối.";
    } else if (kind === "nua_buoi") {
      retractable = e.leave_from > today || (e.leave_from === today && timeToMins(e.gio_bat_dau) > nowMins);
      if (!retractable) blocked = "Đã đến giờ nghỉ — liên hệ Đội điều phối.";
    } else {
      retractable = e.leave_from > today;
      if (!retractable) blocked = "Đang trong ngày nghỉ — liên hệ Đội điều phối.";
    }
    if (misa) { retractable = false; blocked = "Đơn từ MISA — huỷ trên MISA."; }
    out.push({
      key: `${e.leave_id}`,
      kind,
      account: e.driver_name,
      from: kind === "nghi_viec" ? addDays(e.leave_from, -1) : e.leave_from,
      to: kind === "nghi_viec" ? null : (e.leave_to || e.leave_from),
      hours: kind === "nua_buoi" ? `${e.gio_bat_dau}–${e.gio_ket_thuc}` : null,
      subs: e.subs.map((s) => s.name || "Người thay").filter(Boolean),
      misa, retractable, blocked,
      items: [{ leave_id: e.leave_id!, revision: e.revision! }],
    });
  }

  out.sort((a, b) => a.account.localeCompare(b.account) || a.from.localeCompare(b.from) || (a.hours ?? "").localeCompare(b.hours ?? ""));

  // Consecutive whole days on one account, same source and same answer, are one request.
  const merged: MyLeave[] = [];
  for (const l of out) {
    const prev = merged[merged.length - 1];
    if (prev && l.kind === "nguyen_buoi" && prev.kind === "nguyen_buoi" && prev.account === l.account &&
        prev.misa === l.misa && prev.retractable === l.retractable && prev.to && addDays(prev.to, 1) === l.from) {
      prev.to = l.to;
      prev.items.push(...l.items);
      prev.key += `-${l.key}`;
      for (const s of l.subs) if (!prev.subs.includes(s)) prev.subs.push(s);
      continue;
    }
    merged.push({ ...l, subs: [...l.subs], items: [...l.items] });
  }
  return merged.sort((a, b) => a.from.localeCompare(b.from) || a.account.localeCompare(b.account));
}

/** Does this request take the person off on `date`? (Lịch Chủ Nhật shows only that one.) */
export function leaveCovers(l: Pick<MyLeave, "kind" | "from" | "to">, date: string): boolean {
  // A resignation's `from` is the last WORKING day.
  return l.kind === "nghi_viec" ? date > l.from : l.from <= date && date <= (l.to ?? l.from);
}

/** The Sundays inside a request, for the "your Sunday line may be gone" check. */
export function sundaysIn(from: string, to: string | null): string[] {
  const out: string[] = [];
  for (let d = from; d <= (to ?? from) && out.length < 6; d = addDays(d, 1)) {
    if (new Date(d + "T00:00:00Z").getUTCDay() === 0) out.push(d);
  }
  return out;
}

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** One line for the driver and for điều phối's Zalo message. */
export function describeMyLeave(l: Pick<MyLeave, "kind" | "from" | "to" | "hours">): string {
  if (l.kind === "nghi_viec") return `đơn nghỉ việc (ngày làm cuối ${dm(l.from)})`;
  if (l.kind === "nua_buoi") return `nghỉ nửa buổi ${dm(l.from)} ${l.hours ?? ""}`.trim();
  return l.to && l.to !== l.from ? `nghỉ nguyên buổi ${dm(l.from)}–${dm(l.to)}` : `nghỉ nguyên buổi ${dm(l.from)}`;
}
