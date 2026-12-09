/** Shared MISA pipeline for CLI and Vercel. Browser/OTP runtime is supplied by the caller. */
import fs from "node:fs";
import path from "node:path";
import { createSession, ensureLoggedIn, cookiePage, sessionCookie, fetchOvertime, fetchMisaUserId, precheckOvertime, approveOvertime, importShiftFile, fetchAllShifts, fetchAllAttendance, fetchTimesheetList, fetchTimesheetDetail } from "./misa.mjs";
import { monthRange, payPeriodRange, buildLeaveMap, parseShifts, pickTimesheets, parseTimesheetShifts } from "./parse.mjs";
import { pushSupabase, saveOvertimeSnapshot } from "./sinks.mjs";
import {
  loadDrivers,
  driversByEmployeeCode,
  loadPtPatterns,
  loadHolidayMap,
  expandPtPatterns,
  loadSheetLeave,
  PT_PATTERN_SHEET,
} from "./sheet-read.mjs";
import { buildGrid } from "./grid.mjs";
import { buildLeaveSubmissions, pushLeave, withdrawnMisaRows, knownLeaveAccounts, WITHDRAW_CAP } from "./leave-push.mjs";

export async function runMisaSync({creds,chromium,launchOptions,month,flags=[],statePath,outDir,writeDump=true,leaveOnFile,withdrawLeave,session}={}) {
  const args=new Set(flags),DRY_RUN=args.has("--dry-run");
  const STATE_PATH=statePath,OUT_DIR=outDir;
  if (!creds?.username || !creds.password || !creds.totpSecret) {
    throw new Error("MISA_USERNAME / MISA_PASSWORD / MISA_TOTP_SECRET must be set");
  }

  const argv = flags;
  const monthArg = argv.find((a) => a.startsWith("--month="));
  const monthsArg = argv.find((a) => a.startsWith("--months="));
  const offsetArg = argv.find((a) => a.startsWith("--start-offset="));

  // Default: the two pay periods payroll can still touch (payPeriodRange). A
  // month span only when asked for one (--month / --months / a dashboard month).
  const explicit = month || monthArg || monthsArg || offsetArg;
  const span = monthsArg ? Number(monthsArg.split("=")[1]) : 1;
  const startOffset = offsetArg ? Number(offsetArg.split("=")[1]) : 0;
  const startMonth =
    month ?? monthArg?.split("=")[1] ??
    (() => {
      const now = new Date();
      const d = new Date(now.getFullYear(), now.getMonth() + startOffset, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    })();
  const range = explicit ? monthRange(new Date(), startMonth, span) : payPeriodRange();
  // Leave is read ahead to the end of next month whatever the shift range is.
  const leaveRange = { ...range, monthEnd: range.leaveEnd ?? range.monthEnd };
  console.log(`[run] shifts ${range.monthStart} → ${range.monthEnd}, leave to ${leaveRange.monthEnd} (VN)`);

  const drivers = await loadDrivers(); // Fail before MISA login or leave writes when Supabase is unavailable.
  const { browser, context, page } = await createSession({
    chromium,launchOptions,headless: !args.has("--headed"),
    statePath: STATE_PATH,
  });

  try {
    await ensureLoggedIn(page, context, creds, range, STATE_PATH);
    // The day's first login, kept so "Tải lại" and approving start without one.
    await keepSession(session, context);

    // Overtime waiting for approval, saved for the dashboard's Tăng ca tab while
    // the session is open anyway. Never the reason the sync fails.
    if (!DRY_RUN) {
      try { await saveOvertimeSnapshot(await fetchOvertime(page, 1)); }
      catch (e) { console.warn(`[run] ⚠ overtime list not saved: ${e.message}`); }
    }

    // LEAVE FIRST. It is what the engine reads every cycle; shifts only feed pay
    // and Lịch ca. Fetching 3 months of shifts first meant one bad MISA page there
    // lost the morning's leave as well.
    // The attendance endpoint filters by year, so a span crossing Dec→Jan needs
    // one pass per year. Records are deduped on AttendanceID.
    const attendance = [];
    const seenAtt = new Set();
    for (const yr of range.years) {
      for (const a of await fetchAllAttendance(page, yr)) {
        const id = a.AttendanceID ?? JSON.stringify([a.EmployeeCode, a.FromDate, a.ToDate]);
        if (seenAtt.has(id)) continue;
        seenAtt.add(id);
        attendance.push(a);
      }
    }
    const byCode = driversByEmployeeCode(drivers);
    const { leaveResult, submissions, unmatched, ptUnresolved } = await syncLeave({ attendance, byCode, drivers, range: leaveRange, args, DRY_RUN, leaveOnFile, withdrawLeave });

    const shiftData = await fetchAllShifts(page, range);
    const leaveMap = buildLeaveMap(attendance);
    const parsed = parseShifts(shiftData, leaveMap, attendance);
    // Part-timers are rostered ONLY from their PT schedule (weekly pattern or a
    // hand-entered day), never from MISA (supervisor, 2026-10-13): MISA's plan
    // for a PT account said "off" on days they worked, and outranked the pattern.
    // MISA still supplies their LEAVE — that comes from `attendance`, not here.
    const isPt = (code) => /^PT/i.test(String(code ?? ""));
    let records = parsed.records.filter((r) => !isPt(r.employee_code));
    const gaps = parsed.gaps.filter((g) => !isPt(g.employee_code));

    // Full-timers on their DEFAULT shift are missing from Phân ca altogether;
    // Bảng chấm công has them. Only people with no working day in Phân ca take
    // their days from it, so a real Phân ca plan is never overridden. A failed
    // read keeps the sync going on Phân ca alone, as before.
    try {
      const planned = new Set(records.filter((r) => r.day_type === "working").map((r) => r.employee_code));
      const sheets = pickTimesheets(await fetchTimesheetList(page), range.monthStart, range.monthEnd);
      const fill = [];
      for (const t of sheets) {
        const rows = (await fetchTimesheetDetail(page, t.id)).filter((e) => !isPt(e.EmployeeCode) && !planned.has(e.EmployeeCode));
        fill.push(...parseTimesheetShifts(rows, t.from, leaveMap)
          .filter((r) => r.shift_date >= range.monthStart && r.shift_date <= range.monthEnd));
      }
      const filled = new Set(fill.filter((r) => r.day_type === "working").map((r) => r.employee_code));
      const fillKeys = new Set(fill.filter((r) => filled.has(r.employee_code)).map((r) => `${r.employee_code}|${r.shift_date}`));
      records = [
        ...records.filter((r) => !fillKeys.has(`${r.employee_code}|${r.shift_date}`)),
        ...fill.filter((r) => filled.has(r.employee_code)),
      ];
      console.log(`[run] Bảng chấm công: ${sheets.map((t) => t.id).join(", ") || "none"} → ${filled.size} people with no Phân ca plan` +
        (filled.size ? `: ${[...filled].join(", ")}` : ""));
    } catch (e) {
      console.warn(`[run] ⚠ Bảng chấm công not read, Phân ca only: ${e.message}`);
    }

    console.log(
      `[run] parsed: ${shiftData.length} employees, ${records.length} shift rows, ` +
        `${attendance.length} leave records (${Object.keys(leaveMap).length} employee-days on leave)`,
    );

    // Days someone is away on leave but still rostered to work, with no leave
    // window attached — they would otherwise read as available. See findLeaveGaps.
    if (gaps.length) {
      console.warn(`[run] ⚠ ${gaps.length} leave/roster gap day(s) flagged:`);
      for (const g of gaps) {
        console.warn(
          `       ${g.date}  ${g.employee_code} ${g.full_name} — rostered ${g.rostered}, ` +
            `on ${g.leave_type} ${g.leave_from.slice(0, 10)}→${g.leave_to.slice(0, 10)}`,
        );
      }
    } else {
      console.log("[run] no leave/roster gaps found");
    }

    // ── Part-time roster ────────────────────────────────────────────────
    // ~70 active part-timers have no MISA account, so their shifts live in the
    // sheet as a weekly pattern. Anyone already covered by MISA is skipped, so
    // a person in both sources is never rostered twice.
    // Being in MISA is not the same as having a roster there: 30 of 88 people
    // have an AMIS account but no shift plan, so they arrive as a month of
    // blank days. Only someone who actually works a day in MISA is "covered" —
    // anyone else must still be fillable from the part-time tab, or they could
    // never be rostered at all.
    const rosteredInMisa = new Set(
      records.filter((r) => r.day_type === "working").map((r) => r.employee_code),
    );
    // Stamp the canonical Driver-tab label on every record. It is what the
    // Nghỉ phép sheet keys leave by, so leave can only be matched through it —
    // MISA supplies a bare name, which never matches.
    for (const r of records) {
      r.source = "MISA";
      r.driver_id = byCode.get(r.employee_code)?.driver_id ?? null;
      r.label = byCode.get(r.employee_code)?.label || r.full_name;
    }

    const [patterns, holidays] = await Promise.all([loadPtPatterns(), loadHolidayMap()]);
    const ptRecords = expandPtPatterns(patterns, range, rosteredInMisa, holidays);
    const ptPeople = new Set(ptRecords.map((r) => r.employee_code));
    console.log(`[run] part-time: ${patterns.length} pattern(s) → ${ptPeople.size} people, ${ptRecords.length} day rows`);

    // Where the pattern tab now supplies someone who had only blank MISA days,
    // drop those blanks — otherwise the same person appears twice.
    const ptCodes = new Set(ptRecords.map((r) => r.employee_code));
    const allRecords = [
      ...records.filter((r) => {
        // Superseded by a pattern row — would otherwise appear twice.
        if (ptCodes.has(r.employee_code) && !rosteredInMisa.has(r.employee_code)) return false;
        // No shift anywhere AND not an active driver: a former or non-driving
        // employee MISA still lists. They can never take a job, so a blank row
        // for them is noise that buries the people who genuinely need a shift.
        if (!rosteredInMisa.has(r.employee_code) && !byCode.has(r.employee_code)) return false;
        return true;
      }),
      ...ptRecords,
    ];
    const droppedInactive = new Set(
      records
        .filter((r) => !rosteredInMisa.has(r.employee_code) && !byCode.has(r.employee_code))
        .map((r) => r.employee_code),
    );
    if (droppedInactive.size) {
      console.log(`[run] hid ${droppedInactive.size} inactive person/people with no shift`);
    }

    // Anyone left with no working day anywhere needs a pattern entered — flag
    // them, or a blank row just looks like someone who never works.
    const noRoster = new Map();
    for (const r of allRecords) {
      if (r.day_type === "working") noRoster.delete(r.employee_code);
      else if (!noRoster.has(r.employee_code) && !rosteredInMisa.has(r.employee_code) && !ptCodes.has(r.employee_code)) {
        noRoster.set(r.employee_code, r.full_name);
      }
    }
    for (const r of allRecords) {
      if (noRoster.has(r.employee_code)) r.source = "CHƯA CÓ CA";
    }
    if (noRoster.size) {
      console.warn(
        `[run] ⚠ ${noRoster.size} người chưa có ca (no shift in MISA and no pattern row) — ` +
          `add them to "${PT_PATTERN_SHEET}": ` +
          [...noRoster.entries()].map(([c, n]) => `${c} ${n}`).join("; "),
      );
    }

    // ── Build outputs ───────────────────────────────────────────────────
    // The grid overlays leave from the Nghỉ phép tab (read AFTER the push, so it
    // includes what we just wrote) — that covers part-timers MISA knows nothing
    // about and keeps the view aligned with what the engine reads.
    if(writeDump) {
    let sheetLeave = new Map();
    try {
      sheetLeave = await loadSheetLeave();
    } catch (e) {
      console.warn(`[run] ⚠ could not read Nghỉ phép for the grid overlay: ${e.message}`);
    }
    const grid = buildGrid(allRecords, range, sheetLeave);

    // Both outputs derive from the same filtered records, so the flat tab and
    // the grid can never disagree about who is on the roster. (parseShifts also
    // returns sheetRows, but those predate the filtering above.)
    const allSheetRows = allRecords
      .map((r) => [
        r.employee_code,
        r.full_name,
        r.shift_date,
        r.day_type === "holiday" ? r.holiday_name || "" : r.day_type === "off" ? "OFF" : r.start_time || "",
        r.day_type === "working" ? r.end_time || "" : "",
        r.leave_start || "",
        r.leave_end || "",
        r.leave_gap ? "1" : "",
      ])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const dump = path.join(OUT_DIR, `misa-shifts-${range.monthStart.slice(0, 7)}.json`);
    fs.writeFileSync(
      dump,
      JSON.stringify(
        {
          fetched_at: new Date().toISOString(),
          range,
          gaps,
          leaveSubmissions: submissions,
          sheetRows: allSheetRows,
          records: allRecords,
          grid,
          attendance,
        },
        null,
        2,
      ),
    );
    console.log(
      `[run] grid: ${grid.values.length - grid.frozenRows} people × ${grid.values[0].length - 4} days | debug dump → ${dump}`,
    );

    }
    if (DRY_RUN) {
      console.log("[run] dry run — skipping all sinks");
      return;
    }
    if (allRecords.length === 0) {
      throw new Error("parsed 0 rows — refusing to overwrite existing data");
    }

    if (!args.has("--no-supabase")) await pushSupabase(allRecords, range);

    console.log("[run] done ✅");
    return {shiftRows:allRecords.length,leave:leaveResult,gaps:gaps.length,unlinked:unmatched.size,unresolvedPt:ptUnresolved.size};
  } finally {
    await browser.close();
  }
}


/**
 * MISA leave → Nghỉ phép (the engine's source of truth), then the other way:
 * days this sync filed earlier that MISA no longer charges are taken back off
 * (withdrawnMisaRows). A failed push throws before the removal runs, so a run
 * that could not write never deletes.
 */
async function syncLeave({ attendance, byCode, drivers, range, args, DRY_RUN, leaveOnFile, withdrawLeave }) {
  // `roster` is the whole Driver tab, not the code-keyed map: the part-time
  // twin is found by NAME, and a twin need not carry an employee_code at all.
  const { submissions, unmatched, ptUnresolved } = buildLeaveSubmissions(attendance, byCode, range, { roster: drivers });
  if (unmatched.size) {
    console.warn(
      `[run] ⚠ ${unmatched.size} MISA employee(s) on leave have no active Cartrack driver — leave not pushed: ` +
        [...unmatched.entries()].map(([c, n]) => `${c} ${n}`).join("; "),
    );
  }
  // A name matching two part-time accounts is left alone rather than guessed
  // at — but silently leaving it alone is how the twin keeps taking evening
  // work on a day off, so say which people need looking at.
  if (ptUnresolved.size) {
    console.warn(
      `[run] ⚠ ${ptUnresolved.size} người nghỉ có NHIỀU tài khoản PT trùng tên — chưa tạo dòng nghỉ PT: ` +
        [...ptUnresolved.entries()].map(([c, n]) => `${c} ${n}`).join("; "),
    );
  }
  const ptRows = submissions.filter((s) => s.pt_companion).length;
  if (ptRows) console.log(`[run] leave: ${ptRows} dòng nghỉ PT kèm theo`);
  const writing = !args.has("--no-leave") && !DRY_RUN && !args.has("--leave-dry");
  let leaveResult = null;
  if (!args.has("--no-leave") && submissions.length) {
    leaveResult = await pushLeave(submissions, { dryRun: !writing, onFile: leaveOnFile });
    if (writing) {
      console.log(
        `[run] leave push: ${leaveResult.written} written, ${leaveResult.duplicate} already present, ` +
          `${leaveResult.suppressed} suppressed (đã xoá thủ công), ${leaveResult.failed} failed` +
          (leaveResult.aborted ? " — DỪNG SỚM: bảng nghỉ phép chưa đọc được" : ""),
      );
      for (const e of leaveResult.errors) console.error(`       ${e}`);
      if(leaveResult.failed || leaveResult.aborted) throw new Error("MISA leave synchronization incomplete; retained existing shift data");
    }
  }

  // An empty read cannot tell "nobody is on leave" from "MISA said nothing".
  if (writing && withdrawLeave && attendance.length) {
    try {
      const rows = await withdrawLeave.list();
      const gone = withdrawnMisaRows(rows, submissions, { to: range.monthEnd, known: knownLeaveAccounts(byCode, drivers) });
      const label = (r) => `${r.leave_from} ${r.driver_name || r.driver_id}`;
      if (gone.length > WITHDRAW_CAP) {
        console.warn(`[run] ⚠ ${gone.length} ngày nghỉ không còn trong MISA — quá nhiều, KHÔNG xoá (kiểm tra tay): ${gone.slice(0, 5).map(label).join("; ")}…`);
      } else if (gone.length) {
        await withdrawLeave.remove(gone);
        console.log(`[run] leave: xoá ${gone.length} ngày MISA đã huỷ: ${gone.map(label).join("; ")}`);
      }
    } catch (e) {
      // Never the reason the sync fails: the day stays, as it did before this existed.
      console.warn(`[run] ⚠ leave withdrawal check skipped: ${e.message}`);
    }
  }
  return { leaveResult, submissions, unmatched, ptUnresolved };
}

/** Log in and read the overtime requests waiting for approval. Read only. */
export async function readPendingOvertime({ session, ...opts } = {}) {
  return withMisa({ ...opts, session }, async (page) => {
    const rows = await fetchOvertime(page, 1);
    await saveOvertimeSnapshot(rows).catch((e) => console.warn(`[misa] overtime snapshot not saved: ${e.message}`));
    return rows;
  });
}

/** Keep a fresh login for the next caller. Never the reason a run fails. */
const keepSession = async (session, context) => {
  if (session) await sessionCookie(context).then((c) => session.set(c)).catch((e) => console.warn(`[misa] session not kept: ${e.message}`));
};

/**
 * Run `fn(page, userId)` in a MISA session. A kept session (`session.get`) is
 * used over plain HTTP when MISA still takes it — no browser download, no login,
 * which is most of a cold start. Otherwise a browser logs in as before and its
 * session is kept for the next caller.
 */
async function withMisa({ creds, chromium, launchOptions, statePath, session, misa = MISA_CALLS }, fn) {
  if (!creds?.username || !creds.password || !creds.totpSecret) {
    throw new Error("MISA_USERNAME / MISA_PASSWORD / MISA_TOTP_SECRET must be set");
  }
  const kept = session && await session.get().catch(() => null);
  if (kept) {
    const page = cookiePage(kept);
    const me = await misa.fetchMisaUserId(page).catch(() => null);
    if (me) return fn(page, me);
    console.log("[misa] kept session refused — logging in");
  }
  const launch = typeof launchOptions === "function" ? await launchOptions() : launchOptions;
  const { browser, context, page } = await misa.createSession({ chromium, launchOptions: launch, statePath });
  try {
    await misa.ensureLoggedIn(page, context, creds, monthRange(), statePath);
    await keepSession(session, context);
    return await fn(page, await misa.fetchMisaUserId(page));
  } finally {
    await browser.close();
  }
}

const MISA_CALLS = { createSession, ensureLoggedIn, fetchMisaUserId, fetchOvertime, precheckOvertime, approveOvertime, saveOvertimeSnapshot };
/**
 * Approve overtime requests as the logged-in MISA user. `vet(rows, userId,
 * approvedRows)` gets the pending and approved lists read in THIS session and
 * returns Map(id → reason to refuse, or null): every decision is made on what MISA holds now, not on the saved copy.
 *
 * One at a time, and the outcome is what a re-read of MISA says, never the reply
 * to the approve call: "approved", "passed" (on to the next approver), "refused"
 * (nothing was sent, or MISA still has it with us), "unknown" (sent, not seen).
 */
export async function approvePendingOvertime({ ids, vet, deadline = Infinity, misa = MISA_CALLS, ...opts } = {}) {
  return withMisa({ ...opts, misa }, async (page, me) => {
    const waiting = await misa.fetchOvertime(page, 1);
    // Every approved request that could share hours with a waiting one, or be one of
    // ours once sent, ends on or after the earliest waiting day.
    const since = waiting.map((r) => String(r.FromDate).slice(0, 10)).sort()[0];
    // The approved list is read while the dashboard judges the evidence: vet gets
    // it as a promise and awaits it only for the twice-paid check.
    const approvedRows = since ? misa.fetchOvertime(page, 2, since) : Promise.resolve([]);
    approvedRows.catch(() => {}); // vet may throw first; the read's own failure still reaches vet
    const verdicts = await vet(waiting, me, approvedRows);
    const results = new Map(), sent = new Map();
    for (const id of ids) {
      const refuse = (reason) => results.set(id, { id, outcome: "refused", reason });
      if (!verdicts.has(id)) { refuse("Đơn không còn chờ duyệt"); continue; }
      if (verdicts.get(id) !== null) { refuse(verdicts.get(id)); continue; }
      if (Date.now() > deadline) { refuse("Hết giờ — chưa gửi, duyệt lại lượt sau"); continue; }
      let stop;
      try { stop = await misa.precheckOvertime(page, id); }
      catch (e) { stop = `MISA không kiểm được (${e.message.slice(0, 120)})`; }
      if (stop) { refuse(stop); continue; }
      sent.set(id, await misa.approveOvertime(page, id));
    }
    if (sent.size) {
      let pending = null, approved = null;
      try {
        const [p, a] = await Promise.all([misa.fetchOvertime(page, 1), misa.fetchOvertime(page, 2, since)]);
        pending = p;
        approved = new Set(a.map((r) => Number(r.OverTimeID)));
      } catch (e) { console.warn(`[misa] overtime re-read failed: ${e.message}`); }
      for (const [id, said] of sent) {
        const still = pending?.find((r) => Number(r.OverTimeID) === id);
        results.set(id, approved?.has(id) ? { id, outcome: "approved" }
          : still && Number(still.ApprovalToID) !== me ? { id, outcome: "passed", reason: `Đã chuyển tới ${still.ApprovalName ?? "người duyệt sau"}` }
          : still ? { id, outcome: "refused", reason: said ?? "MISA chưa ghi nhận — đơn vẫn chờ duyệt" }
          : { id, outcome: "unknown", reason: said ?? "Đã gửi nhưng chưa đọc lại được — kiểm trong MISA" });
      }
      if (pending) await misa.saveOvertimeSnapshot(pending).catch((e) => console.warn(`[misa] overtime snapshot not saved: ${e.message}`));
    }
    return ids.map((id) => results.get(id));
  });
}

/**
 * Push one month of the full-time year plan into MISA's "Bảng phân ca tổng hợp"
 * through its own import, then read the month back so the caller can compare.
 * `apply` false = MISA checks the file and nothing is written. `beforeSend` runs
 * after a clean check and before the import (the dashboard logs there).
 */
export async function pushShiftPlan({ bytes, fileName, captions, keepBlank, apply, skipConflicts, month, beforeSend, ...opts } = {}) {
  return withMisa(opts, async (page) => {
    const done = await importShiftFile(page, { bytes, fileName, captions, keepBlank, apply, skipConflicts, beforeSend });
    if (!done.imported) return { ...done, records: null };
    let records = null;
    try { records = parseShifts(await fetchAllShifts(page, monthRange(new Date(), month))).records; }
    catch (e) { console.warn(`[misa] shift re-read after import failed: ${e.message}`); }
    return { ...done, records };
  });
}
