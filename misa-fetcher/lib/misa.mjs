/**
 * MISA AMIS session + data fetch, driven through a real (headless) Chromium page.
 *
 * Why a browser: the TimeSheet APIs sit behind Cloudflare + F5 + reCAPTCHA which
 * fingerprint the client and mint IP-bound cookies. Plain HTTP from a server IP
 * gets blocked — which is why the old Apps Script version needed cookies pasted
 * by hand, and why a bare POST to /Account/login returns "wrong password" even
 * with valid credentials (reCAPTCHA gate). So we drive the actual login *form*
 * (MISA's own page code runs reCAPTCHA + the device handshake), then make every
 * data call *inside* the page so the browser supplies all cookies automatically.
 * Each run can log in from scratch. The data APIs themselves take the session's
 * cookies from plain HTTP too (2026-12-02), so a caller may keep the session and
 * reuse it without a browser — `cookiePage` — falling back to a login when MISA
 * refuses it.
 *
 * Login: fill username + password → submit → TOTP (Google Authenticator) → land
 * authenticated. Then cookie-authenticated in-page POSTs to the datapaging APIs.
 */

import fs from "node:fs";
import path from "node:path";

const ORIGIN = "https://amisapp.misa.vn";

const URLS = {
  shift: `${ORIGIN}/APIS/g1/TimeSheetAPI/api/ShiftPlanEmployee/v2/datapaging`,
  attendance: `${ORIGIN}/APIS/g1/TimeSheetAPI/api/Attendance/v2/datapaging`,
  timesheets: `${ORIGIN}/APIS/g2/TimeSheetAPI/api/TimeSheet/v2/datapaging`,
  timesheetDetail: `${ORIGIN}/APIS/g2/TimeSheetAPI/api/TimeSheetDetail/paging`,
  overtime: `${ORIGIN}/APIS/g2/TimeSheetAPI/api/OverTime/v2/datapaging`,
  // The approver's own app ("Quản lý đơn") — acts as whoever is logged in.
  appData: `${ORIGIN}/APIS/g1/EmployeeCnBAPI/api/System/app-data`,
  otApp: `${ORIGIN}/APIS/g1/EmployeeCnBAPI/api/Overtime`,
  // "Bảng phân ca tổng hợp" → Nhập khẩu ca: the same three steps as the screen.
  shiftImport: `${ORIGIN}/APIS/g1/TimeSheetAPI/api/BaseImport`,
};

const WRONG_CREDS_TEXT = "Tên đăng nhập hoặc mật khẩu không đúng";

const SHIFT_PAGE_SIZE = 200;
const ATTENDANCE_PAGE_SIZE = 100; // MISA caps this endpoint at 100/page

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function log(msg) {
  console.log(`[misa] ${msg}`);
}

// ---------------------------------------------------------------- session ---

export async function createSession({ chromium, launchOptions={}, headless = true, statePath } = {}) {
  const browser = await chromium.launch({ ...launchOptions, headless });
  const hasState = statePath && fs.existsSync(statePath);
  const context = await browser.newContext({
    userAgent: UA,
    locale: "vi-VN",
    timezoneId: "Asia/Ho_Chi_Minh",
    viewport: { width: 1366, height: 768 },
    ...(hasState ? { storageState: statePath } : {}),
  });
  const page = await context.newPage();
  if (hasState) log(`reusing saved session state from ${statePath}`);
  return { browser, context, page };
}

/** Navigate to the MISA origin and wait out any Cloudflare interstitial. */
async function landOnOrigin(page, pathname = "/") {
  await page.goto(`${ORIGIN}${pathname}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  for (let i = 0; i < 30; i++) {
    const title = (await page.title().catch(() => "")) || "";
    if (!/just a moment|attention required|đang kiểm tra/i.test(title)) break;
    log(`cloudflare interstitial ("${title}") — waiting...`);
    await page.waitForTimeout(2000);
  }
}

/**
 * Park the page on a static same-origin document before making in-page API
 * calls. Landing on "/" loads the SPA, which keeps client-side routing while our
 * fetches run and tears the execution context out from under page.evaluate
 * ("Execution context was destroyed"). robots.txt is inert, and same-origin is
 * all that matters for cookies.
 */
async function landOnStaticPage(page) {
  await landOnOrigin(page, "/robots.txt");
}

/** Waits before each retry of a MISA 5xx/429. MISA answers the odd page with a
 *  500 that is fine a moment later, and one such page used to fail the whole
 *  morning run ("HTTP 500: …null…" on the dashboard, gone on a re-run). */
const RETRY_WAITS_MS = [3000, 10000];

/** Run a fetch inside the page so the browser attaches cookies + fingerprint. */
async function pageFetch(page, url, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    const resp = await pageFetchOnce(page, url, opts);
    if ((resp.status < 500 && resp.status !== 429) || attempt >= RETRY_WAITS_MS.length) return resp;
    log(`HTTP ${resp.status} from ${new URL(url).pathname} — retry in ${RETRY_WAITS_MS[attempt] / 1000}s`);
    await page.waitForTimeout(RETRY_WAITS_MS[attempt]);
  }
}

/** A stand-in for a page that sends the calls over plain HTTP with a saved
 *  session's cookies: no browser, no login. MISA refusing it (401, an HTML
 *  page) shows up as a failed call, so the caller can log in instead. */
export const cookiePage = (cookie) => ({ cookie, waitForTimeout: (ms) => new Promise((r) => setTimeout(r, ms)) });

/** The MISA cookies of a logged-in browser, as one Cookie header. */
export const sessionCookie = async (context) =>
  (await context.cookies(ORIGIN)).map((c) => `${c.name}=${c.value}`).join("; ");

async function pageFetchOnce(page, url, { method = "GET", body } = {}) {
  const result = page.cookie ? await (async () => {
    const resp = await fetch(url, { method, body: body != null ? JSON.stringify(body) : undefined,
      headers: { Accept: "application/json, text/plain, */*", ...(body != null ? { "Content-Type": "application/json" } : {}),
        Cookie: page.cookie, "User-Agent": UA, Origin: ORIGIN, Referer: `${ORIGIN}/` } });
    return { status: resp.status, text: await resp.text() };
  })() : await page.evaluate(
    async ({ url, method, body }) => {
      const headers = { Accept: "application/json, text/plain, */*" };
      if (body != null) headers["Content-Type"] = "application/json";
      const resp = await fetch(url, {
        method,
        headers,
        credentials: "include",
        body: body != null ? JSON.stringify(body) : undefined,
      });
      return { status: resp.status, text: await resp.text() };
    },
    { url, method, body },
  );
  let data = null;
  try {
    data = result.text ? JSON.parse(result.text) : null;
  } catch {
    /* non-JSON body (e.g. an HTML error/login page) — caller inspects status */
  }
  return { status: result.status, data, text: result.text };
}

/** Cheap probe: does the current session get real data from the shift API? */
async function sessionIsAlive(page, range) {
  if (!page.url().startsWith(ORIGIN)) return false;
  const resp = await pageFetch(page, URLS.shift, {
    method: "POST",
    body: shiftPayload(range.fromDate, range.toDate, 1, 1),
  });
  return resp.status === 200 && resp.data && resp.data.Success === true;
}

/** Drive the real login form: username + password → TOTP → authenticated. */
async function login(page, context, { username, password, totpSecret, generateTotp }) {
  await landOnOrigin(page);

  const user = page.locator('input[name="username"]:visible, input[placeholder="Số điện thoại/email"]:visible');
  try {
    await user.waitFor({ timeout: 30_000 });
  } catch {
    // No login form: cookies are good enough for the SPA even though the API
    // probe failed. Let the caller re-probe rather than fail here.
    if (!(await page.evaluate(() => location.pathname.startsWith("/login")))) {
      log("no login form shown — already authenticated at app level");
      return;
    }
    throw new Error("MISA login form did not appear");
  }

  log("filling credentials...");
  if (new URL(page.url()).origin !== ORIGIN) throw new Error("Unexpected MISA login origin");
  await user.fill(username);
  const pass = page.locator('input[type="password"]:visible');
  // The new form asks for the account first. Older forms show both fields.
  if (!(await pass.isVisible())) {
    await page.getByRole("button", { name: /^(Tiếp tục|Continue)$/i }).click();
    await pass.waitFor({ timeout: 30_000 });
  }
  if (new URL(page.url()).origin !== ORIGIN) throw new Error("Unexpected MISA password origin");
  await pass.fill(password);
  await page.getByRole("button", { name: /^(Đăng nhập|Log in|Sign in)$/i }).click();

  // Three possible outcomes: the OTP prompt, a credential error, or straight
  // through (when MISA still remembers this device from a previous run).
  await page.waitForFunction(
    (errText) =>
      !!document.querySelector('input[name="otp"]') ||
      document.querySelectorAll('input[type="text"][maxlength="1"]').length === 6 ||
      // No body for a moment while MISA navigates away from the form; reading it
      // then threw and lost the login (2026-12-01).
      (document.body?.innerText || "").includes(errText) ||
      !location.pathname.startsWith("/login"),
    WRONG_CREDS_TEXT,
    { timeout: 45_000 },
  );

  if (!(await page.evaluate(() => location.pathname.startsWith("/login")))) {
    log("device remembered — logged in without an OTP prompt");
  } else {
    if (await page.evaluate((t) => (document.body?.innerText || "").includes(t), WRONG_CREDS_TEXT)) {
      throw new Error("MISA rejected credentials — wrong username or password");
    }

    const digits = page.locator('input[type="text"][maxlength="1"]:visible');
    const split = (await digits.count()) === 6;
    const otpField = split ? digits.first() : page.locator('input[name="otp"]');
    await otpField.waitFor({ timeout: 15_000 });
    if (new URL(page.url()).origin !== ORIGIN) throw new Error("Unexpected MISA OTP origin");
    const otp = generateTotp();
    log("entering TOTP...");
    if (split) await otpField.pressSequentially(otp);
    else await otpField.fill(otp);

    // "Không hỏi lại trên thiết bị này" — remember device to cut future prompts.
    const remember = page.locator('input[name="remember"]');
    if (await remember.count()) await remember.check().catch(() => {});

    const cont = page.getByRole("button", { name: /^(Tiếp tục|Xác thực|Verify|Continue)$/i });
    if (await cont.count().catch(() => 0)) {
      await cont.click().catch(() => otpField.press("Enter"));
    } else {
      await otpField.press("Enter");
    }

    await page
      .waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 45_000 })
      .catch(() => {});
    await page.waitForTimeout(3000);
  }
  log("login flow completed");
}

/**
 * Ensure the page holds a working MISA session, reusing saved state when valid
 * and logging in from scratch otherwise. Auth lives entirely in the browser
 * context's cookies afterwards.
 */
export async function ensureLoggedIn(page, context, creds, range, statePath) {
  await landOnStaticPage(page);

  if (await sessionIsAlive(page, range)) {
    log("saved session still valid — skipping login");
    return;
  }

  await login(page, context, creds);
  await landOnStaticPage(page);

  if (!(await sessionIsAlive(page, range))) {
    // Some tenants only mint the session cookie once the SPA boots; nudge it.
    log("session probe failed after login — loading /timesheet/ once and retrying...");
    await page
      .goto(`${ORIGIN}/timesheet/`, { waitUntil: "networkidle", timeout: 60_000 })
      .catch(() => {});
    await page.waitForTimeout(3000);
    await landOnStaticPage(page);
    if (!(await sessionIsAlive(page, range))) {
      throw new Error("MISA session probe still failing after full login — see logs");
    }
  }

  if (statePath) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    await context.storageState({ path: statePath });
    log(`session state saved to ${statePath}`);
  }
}

// ------------------------------------------------------------ shift fetch ---

// base64 of [{"selector":"EmployeeCode","desc": false}]
const SHIFT_SORT = "W3sic2VsZWN0b3IiOiJFbXBsb3llZUNvZGUiLCJkZXNjIjogZmFsc2V9XQ==";

function shiftPayload(fromDate, toDate, pageIndex, pageSize = SHIFT_PAGE_SIZE) {
  return {
    PageSize: pageSize,
    PageIndex: pageIndex,
    Sort: SHIFT_SORT,
    CustomParam: {
      FromDate: fromDate,
      ToDate: toDate,
      OrganizationUnitID: null,
      Status: 0,
      Inactive: false,
      IsGroup: false,
      FieldGroup: 1,
      IsShowTotalWorkingRate: false,
    },
    QuickSearch: { SearchValue: "", Columns: ["FullName", "EmployeeCode", "OtherName"] },
  };
}

export async function fetchAllShifts(page, range) {
  const all = [];
  for (let pageIndex = 1; ; pageIndex++) {
    const resp = await pageFetch(page, URLS.shift, {
      method: "POST",
      body: shiftPayload(range.fromDate, range.toDate, pageIndex),
    });
    if (resp.status !== 200 || !resp.data?.Success) {
      throw new Error(
        `shift fetch page ${pageIndex} failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.text?.slice(0, 200)}`,
      );
    }
    const rows = resp.data.Data?.PageData || [];
    log(`shift page ${pageIndex}: ${rows.length} employees`);
    all.push(...rows);
    if (rows.length < SHIFT_PAGE_SIZE) break;
    await page.waitForTimeout(300);
  }
  return all;
}

// ------------------------------------------------------- attendance fetch ---

// Full column list from the proven working request — MISA rejects shorter lists.
const ATTENDANCE_COLUMNS =
  "AttendanceID,EmployeeID,EmployeeCode,FullName,JobPositionID,JobPositionName,OrganizationUnitID,OrganizationUnitName,JobTitleID,RequestDate,DictionaryKey,FromDate,ToDate,LeaveDay,NumberOfHourLeave,AttendanceTypeID,AttendanceTypeName,AttendanceTypeName_EN,Reason,ApprovalName,Status,SubstituteName,RelationShipNames,Description,SalaryRate,DataSourceID,ApprovalToID,Step,NextStep,IsProcess,ProcessApprovalOldID,StepOld,NextStepOld,IsApplyProcessNew,UpdateWorkingProcess,SubstituteID,NoteAttendanceDay,RelationShipIDs,TotalLeaved,NumRemain,NumLeave,ThisMonth,NextMonth,AttendanceData,JobTitleName,ProcessApprovalOldValue,IsApply,EmployeeAttendance,EmployeeAttendanceIDs,EmployeeAttendanceCodes,EmployeeAttendanceNames,ShowEmployeeAttendance,WorkLocationName,TimeZone,SyncID,ProcessDetail";

/**
 * Attendance `Status` is a lifecycle marker, not an approval flag — every value
 * carries approved leave (IsApply=true, workflow at step 6, balance deducted):
 *
 *   1  upcoming — starts after today. THIS is where future leave lives.
 *   2  current  — everything up to today. Alone, it can never see a future day.
 *   3  closed   — older records, largely superseded by 2.
 *   4  genuinely mid-approval (one stale record from March at time of writing).
 *
 * We fetch 1 + 2: today's leave plus everything already booked ahead, so cover
 * can be arranged in advance rather than discovered on the morning.
 */
const ATTENDANCE_STATUSES = [1, 2];

function attendancePayload(year, pageIndex, status) {
  // Server-side filter: FromDate > Jan 1 of the current year. Per-month narrowing
  // happens client-side when leave rows are joined onto shift dates.
  const filter = Buffer.from(
    JSON.stringify([["FromDate", ">", `${year}-01-01 23:59:59`]]),
  ).toString("base64");
  return {
    PageSize: ATTENDANCE_PAGE_SIZE,
    PageIndex: pageIndex,
    Filter: filter,
    CustomFilter: null,
    QuickSearch: null,
    CustomParam: {
      OrganizationUnitID: null,
      Status: status,
      SaveUserOption: {
        AttendanceWatchFilter: [
          {
            valueField: "FromDate",
            showInput: true,
            toDate: `${year}-01-01T16:59:59.059Z`,
            fromDate: `${year - 1}-12-31T17:00:00.000Z`,
            inputValue: "",
            isChecked: true,
            operator: ">",
            initText: null,
            initItems: null,
          },
        ],
      },
    },
    Sort: null,
    Columns: ATTENDANCE_COLUMNS,
  };
}

export async function fetchAllAttendance(page, year, statuses = ATTENDANCE_STATUSES) {
  const all = [];
  const seen = new Set(); // a record can surface under more than one status view

  for (const status of statuses) {
    let kept = 0;
    for (let pageIndex = 1; ; pageIndex++) {
      const resp = await pageFetch(page, URLS.attendance, {
        method: "POST",
        body: attendancePayload(year, pageIndex, status),
      });
      if (resp.status !== 200 || !resp.data?.Success) {
        throw new Error(
          `attendance fetch status ${status} page ${pageIndex} failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.text?.slice(0, 200)}`,
        );
      }
      // This endpoint returns Data as the array directly (unlike the shift API).
      const rows = Array.isArray(resp.data.Data)
        ? resp.data.Data
        : resp.data.Data?.PageData || [];

      for (const r of rows) {
        const id = r.AttendanceID ?? `${r.EmployeeCode}|${r.FromDate}|${r.ToDate}`;
        if (seen.has(id)) continue;
        seen.add(id);
        all.push(r);
        kept++;
      }
      if (rows.length < ATTENDANCE_PAGE_SIZE) break;
      await page.waitForTimeout(300);
    }
    log(`attendance status ${status}: ${kept} new leave record(s)`);
  }
  return all;
}

// ------------------------------------------------- Bảng chấm công fetch ---
// Phân ca (ShiftPlanEmployee) leaves out anyone working only their DEFAULT
// shift — Ngô Minh Quang DC102114 had no row there, yet Bảng chấm công shows
// 08001700 every weekday. The timesheet is where that default shift lives.

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64");
const TIMESHEET_PAGE_SIZE = 50; // what MISA's own page asks for

/** Newest timesheets first; 50 covers ~2 years, far past the sync range. */
export async function fetchTimesheetList(page) {
  const resp = await pageFetch(page, URLS.timesheets, {
    method: "POST",
    body: {
      PageSize: 50, PageIndex: 1, Filter: "", CustomFilter: null, QuickSearch: null,
      CustomParam: { OrganizationUnitIDs: null, InActive: false, JobPositionID: null },
      Sort: b64([{ selector: "FromDate", desc: true }]), Columns: null,
    },
  });
  if (resp.status !== 200 || !resp.data?.Success) {
    throw new Error(`timesheet list failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.text?.slice(0, 200)}`);
  }
  return Array.isArray(resp.data.Data) ? resp.data.Data : resp.data.Data?.PageData || [];
}

export async function fetchTimesheetDetail(page, timeSheetId) {
  const all = [];
  for (let pageIndex = 1; ; pageIndex++) {
    const param = { OrganizationUnitID: null, TimeSheetID: timeSheetId, Inactive: true, IsSub: false };
    const resp = await pageFetch(page, URLS.timesheetDetail, {
      method: "POST",
      body: {
        ...param, CustomParam: param, PageIndex: pageIndex, PageSize: TIMESHEET_PAGE_SIZE,
        Filter: b64([["TimeSheetID", "=", timeSheetId]]),
        Sort: b64([{ selector: "EmployeeCode", desc: false }]),
        IsGroup: false, FieldGroup: 1, QuickSearch: { SearchValue: "", Columns: [] },
      },
    });
    if (resp.status !== 200 || !resp.data?.Success) {
      throw new Error(`timesheet ${timeSheetId} page ${pageIndex} failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.text?.slice(0, 200)}`);
    }
    const rows = resp.data.Data?.PageData || [];
    all.push(...rows);
    if (rows.length < TIMESHEET_PAGE_SIZE) break;
    await page.waitForTimeout(300);
  }
  log(`timesheet ${timeSheetId}: ${all.length} employees`);
  return all;
}

// ---------------------------------------------------------- overtime fetch ---
// "Đăng ký làm thêm" as the approver's page lists it. CustomParam.Status is the
// view: 1 = waiting for approval (every row comes back Status 1), 2 approved,
// 3 rejected, 4 mid-approval, 0 = all. Each row carries MISA's own clock-ins for
// the day (TimeAttendanceData, "07:55; 15:07") and the shift (WorkingShiftCode
// "07301630"), which is what the dashboard checks the hours against.

// The column list MISA's own page sends; like the attendance endpoint it is kept whole.
const OVERTIME_COLUMNS =
  "OverTimeID,EmployeeID,EmployeeCode,FullName,JobPositionName,ApprovalName,OrganizationUnitID,OrganizationUnitName,ApplyDate,BreakTimeFrom,BreakTimeTo,FromDate,ToDate,Reason,Status,WorkingShiftName,OverTimeInWorkingShiftName,Description,DataSourceID,ApprovalToID,Step,NextStep,IsProcess,ProcessApprovalOldID,StepOld,NextStepOld,IsApplyProcessNew,JobPositionID,JobTitleID,WorkingShiftID,OverTimeInWorkingShift,RelationShipNames,OvertimeType,OvertimeTypeName,TotalTime,EmployeeOverTimeNames,EmployeeOverTimeCodes,EmployeeOverTimeIDs,WorkingShiftCode,JobTitleName,ProcessApprovalOldValue,IsApply,WorkLocationName,ShowEmployeeOverTime,IsAttachedFile,TimeZone,IsMultipleDate,BreakTimeStart,BreakTimeEnd,RelationShipIDs,FromTime,ToTime,ProcessDetail,IsViolateDeadline,ViolateDeadlineType,ViolateDeadlineValue";
const OVERTIME_PAGE_SIZE = 100;

/** `since` (YYYY-MM-DD) keeps only requests ENDING on or after that day: newest
 *  first, stopping at the first page that goes past it. The whole approved list is
 *  20 MB and ~40 s, and this list ignores filters (tried 2026-12-01). Stops early
 *  only while the rows really do come newest first; otherwise it reads everything. */
export async function fetchOvertime(page, status = 1, since = null) {
  const all = [];
  let ordered = true;
  const end = (r) => String(r.ToDate ?? "");
  // A row is ~34 KB, so a 100-row page is 3.4 MB and ~2 s. Newest-first reads
  // usually need a dozen rows: small pages stop sooner.
  const size = since ? 20 : OVERTIME_PAGE_SIZE;
  for (let pageIndex = 1; ; pageIndex++) {
    const resp = await pageFetch(page, URLS.overtime, {
      method: "POST",
      body: {
        PageSize: size, PageIndex: pageIndex, Filter: null, CustomFilter: null, QuickSearch: null,
        CustomParam: { OrganizationUnitID: null, Inactive: false, Status: status },
        // One sort column is not unique: equal rows swap places between pages, so
        // some come twice and others never (2026-11-19: 14 of 597 lost). The id
        // tie-break makes the order stable; the dedupe below is the backstop.
        Sort: b64([since ? { selector: "ToDate", desc: true } : { selector: "FullName", desc: false }, { selector: "OverTimeID", desc: false }]),
        Columns: OVERTIME_COLUMNS,
      },
    });
    if (resp.status !== 200 || !resp.data?.Success) {
      throw new Error(`overtime page ${pageIndex} failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.text?.slice(0, 200)}`);
    }
    const rows = Array.isArray(resp.data.Data) ? resp.data.Data : resp.data.Data?.PageData || [];
    ordered &&= [all.at(-1), ...rows].filter(Boolean).every((r, i, a) => !i || end(a[i - 1]) >= end(r));
    all.push(...rows);
    if (rows.length < size) break;
    if (since && ordered && end(rows.at(-1)).slice(0, 10) < since) break;
    await page.waitForTimeout(300);
  }
  const unique = [...new Map(all.map((r) => [r.OverTimeID, r])).values()].filter((r) => !since || end(r).slice(0, 10) >= since);
  log(`overtime status ${status}${since ? ` since ${since}` : ""}: ${unique.length} request(s)`);
  return unique;
}

// -------------------------------------------------------- overtime approve ---
// The calls MISA's approve page makes, in its order (read from its page code,
// 2026-12-01): hour limits, locked timesheet, approval deadline, then
// approve-request. Whether approve-request repeats those checks is not known, so
// all three run here and anything but a clear pass refuses.

/** EmployeeID of the logged-in person — the approver everything is done as. */
export async function fetchMisaUserId(page) {
  const r = await pageFetch(page, URLS.appData);
  const id = Number(r.data?.Data?.UserInfo?.EmployeeID);
  if (r.status !== 200 || !id) throw new Error(`MISA user unknown (HTTP ${r.status})`);
  return id;
}

/** Why MISA's own pre-checks stop this approval, or null when all three pass. */
export async function precheckOvertime(page, id) {
  const post = (path, body) => pageFetch(page, `${URLS.otApp}/${path}`, { method: "POST", body });
  const ok = (r) => r.status === 200 && r.data?.Success === true;
  // All three read only, so they go at once; the answers are still judged in MISA's order.
  const [exceed, lock, due] = await Promise.all([
    post("validate-overtime-exceed", { OverTimeIDs: String(id) }),
    post("check-requests-warnings", { RequestIDs: String(id), CheckRequestWarningType: "ValidateTimesheetLock" }),
    post("check-overdue", { SubSystemCode: "OverTime", ListRequestID: String(id) }),
  ]);
  if (!ok(exceed) || !Array.isArray(exceed.data.Data)) return "MISA không kiểm được giới hạn giờ làm thêm";
  if (exceed.data.Data.length) return "Vượt giới hạn giờ làm thêm của MISA — duyệt trong MISA";
  if (!ok(lock)) {
    return lock.data?.ValidateInfo?.some?.((v) => v.Code === "TimesheetPeriodLocked")
      ? "Bảng công của kỳ này đã khoá trong MISA" : "MISA không kiểm được khoá bảng công";
  }
  if (!ok(due) || !due.data.Data) return "MISA không kiểm được hạn duyệt";
  if (due.data.Data.IsAllValid !== true) return "Đã quá hạn duyệt của MISA";
  return null;
}

const REFUSALS = {
  NO_DATA_EXIST: "MISA không còn đơn này", Disable_Edit_Approval_Request: "MISA không cho sửa đơn này",
  Invalid_Approver_Request: "MISA: không phải người duyệt của đơn này",
  APPROVAL_DATE_OVERDUE: "Đã quá hạn duyệt của MISA", APPROVAL_DATE_OVERDUE_MULTIPLE: "Đã quá hạn duyệt của MISA",
};

/**
 * Approve ONE request (Status 2). Returns null when MISA took it, else its reason.
 * "Success" alone is not a yes: a refusal comes back 200/Success with ValidateInfo
 * filled, at either level. Sent ONCE — never retried, so a 5xx after MISA already
 * saved cannot send it twice; the caller re-reads the request to know the truth.
 */
export async function approveOvertime(page, id) {
  let r;
  try {
    r = await pageFetchOnce(page, `${URLS.otApp}/approve-request`, { method: "POST", body: { RequestIDs: String(id), Status: 2, Message: "" } });
  } catch (e) { return `không rõ kết quả gửi (${e.message.slice(0, 120)})`; }
  const info = [...(r.data?.Data?.ValidateInfo ?? []), ...(r.data?.ValidateInfo ?? [])];
  if (r.status === 200 && r.data?.Success === true && !info.length) return null;
  return REFUSALS[info[0]?.Code] ?? (info[0]?.ErrorMessage || r.data?.UserMessage || `MISA từ chối (HTTP ${r.status})`);
}

// ------------------------------------------------------------ shift import ---

/** Upload one file as MISA's import screen does (multipart field "Files"). */
async function uploadFile(page, url, bytes, fileName) {
  const b64 = Buffer.from(bytes).toString("base64");
  const send = async ({ url, b64, fileName, cookie, headers }) => {
    const form = new FormData();
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    form.append("Files", new Blob([bin], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName);
    const resp = await fetch(url, { method: "POST", body: form, ...(cookie ? { headers: { ...headers, Cookie: cookie } } : { credentials: "include" }) });
    return { status: resp.status, text: await resp.text() };
  };
  const result = page.cookie
    ? await send({ url, b64, fileName, cookie: page.cookie, headers: { Accept: "application/json, text/plain, */*", "User-Agent": UA, Origin: ORIGIN, Referer: `${ORIGIN}/` } })
    : await page.evaluate(send, { url, b64, fileName });
  let data = null;
  try { data = JSON.parse(result.text); } catch { /* HTML = not logged in */ }
  return { status: result.status, data, text: result.text };
}

const okData = (resp, step) => {
  if (resp.status !== 200 || !resp.data?.Success) {
    throw new Error(`MISA ${step} failed (HTTP ${resp.status}): ${resp.data?.UserMessage || resp.data?.SystemMessage || resp.text?.slice(0, 200)}`);
  }
  return resp.data.Data;
};

const MAPPING_RETRY_WAITS_MS = [20_000, 30_000];

const shiftImportBody = (SUB, serverFileName, captions, keepBlank) => ({
  ImportType: 0, SheetIndex: 0, FileName: serverFileName, HeaderIndex: 5, SubsystemCode: SUB, EntityTypeName: SUB,
  CustomParam: { CheckValidateImport: true, IsNotUpdateEmptyValue: !!keepBlank },
  ColumnMappings: [
    { DatabaseField: "EmployeeCode", DatabaseFieldCaption: "Mã nhân viên (*)", ImportFieldIndex: 1, ImportFieldCaption: "Mã nhân viên", ImportFields: [] },
    { DatabaseField: "ListDate", DatabaseFieldCaption: "Danh sách ngày (*)", ImportFieldIndex: null, ImportFieldCaption: null,
      ImportFields: captions.map((c, i) => ({ ImportFieldCaption: c, ImportFieldIndex: 6 + i })) },
  ],
});

/**
 * Put a "Bảng phân ca tổng hợp" file through MISA's own import: upload → map →
 * validate, and only with `apply` the import itself. The file must have its
 * header on row 5, the staff code in column B and one column per date from
 * column G, captioned dd/MM/yyyy (`captions`). `keepBlank` = MISA's "Không cập
 * nhật dữ liệu trống" box: true leaves a shift in place where the cell is blank.
 * Returns MISA's validation ({Success, Error, Total, Data: rows}) and whether
 * the import was sent. `beforeSend(check)` runs between a clean check and the
 * import; throwing stops it. The import is sent once and never retried.
 *
 * The import itself can answer 200 with Success false and a ValidateInfo list:
 * the plan meets something already in MISA (a shift already assigned, too little
 * rest between shifts, over the standard hours). NOTHING is written then (checked
 * in MISA after the first February push, 2026-12-09). MISA's own screen shows
 * those as a popup and, on "Tiếp tục", sends the same body again: with
 * SkipConflictCheck for shifts already there (proceedImportAfterConflict), and with
 * CheckValidateImport false for "vượt công chuẩn" (onContinue, typeWarning 4) —
 * read from MISA's TimeWorking page 2026-12-16. SkipConflictCheck alone does NOT
 * pass OVER_RANGE_STANDARD: April 2027 was refused that way on every push.
 *
 * So the import is sent again only after MISA answered Success false with a
 * ValidateInfo list (nothing written), at most twice, as its screen would:
 * - shifts identical to what MISA already has (IMPORT_EXISTING_OVERLAP with no
 *   overlap, only duplicates) always go on — writing the same shift again changes
 *   nothing, and asking for a code each month for it was the clunk (user 2026-12-16);
 * - with `skipConflicts` (the person's "Vẫn đẩy"), every NON-blocking conflict goes
 *   on too. A blocking one never does. `passed` lists what was gone past.
 */
export async function importShiftFile(page, { bytes, fileName, captions, keepBlank, apply, skipConflicts = false, beforeSend, retryWaitsMs = MAPPING_RETRY_WAITS_MS }) {
  const SUB = "ShiftPlanEmployee";
  // MISA's mapping step now and then answers Success false "Có lỗi trong quá trình
  // xử lý" for about a minute (2026-12-09, twice; a press a minute later passed).
  // Upload + mapping write nothing, so they are simply tried again on a fresh upload.
  let body;
  for (let attempt = 0; ; attempt++) {
    const up = okData(await uploadFile(page, `${URLS.shiftImport}/load-info?subsystemCode=${SUB}`, bytes, fileName), "upload");
    body = shiftImportBody(SUB, up.FileName, captions, keepBlank);
    const mapped = await pageFetch(page, `${URLS.shiftImport}/mapping`, { method: "POST", body });
    if (mapped.status === 200 && mapped.data?.Success) break;
    if (attempt >= retryWaitsMs.length) okData(mapped, "mapping");
    log(`mapping refused (${mapped.data?.UserMessage || mapped.status}) — retry in ${retryWaitsMs[attempt] / 1000}s`);
    await page.waitForTimeout(retryWaitsMs[attempt]);
  }
  const check = okData(await pageFetch(page, `${URLS.shiftImport}/validate`, { method: "POST", body }), "validate");
  if (!apply || Number(check?.Error) > 0 || !Number(check?.Success)) return { check, imported: false };
  if (beforeSend) await beforeSend(check);
  let param = skipConflicts ? { ...body.CustomParam, SkipConflictCheck: true } : body.CustomParam;
  const passed = [];
  for (let send = 0; ; send++) {
    const done = await pageFetchOnce(page, URLS.shiftImport, { method: "POST", body: { ...body, CustomParam: param } });
    if (done.status === 200 && done.data?.Success === true) return { check, imported: true, conflicts: [], passed, result: done.data.Data ?? null };
    const conflicts = importConflicts(done.data?.ValidateInfo);
    const next = done.status === 200 && send < 2 ? nextImportParam(param, conflicts, skipConflicts) : null;
    if (next) { passed.push(...conflicts.map((c) => c.code)); param = next; continue; }
    const said = done.data?.UserMessage || done.data?.SystemMessage;
    return { check, imported: false, conflicts, passed, raw: String(done.text ?? "").slice(0, 4000),
      error: said || (conflicts.length ? null : `HTTP ${done.status}, MISA không nói lý do: ${String(done.text ?? "").slice(0, 300)}`) };
  }
}

/** MISA's "Tiếp tục" for an import it answered with `conflicts`, or null = stop and
 *  ask. Duplicates of what MISA already holds always go on; anything else only with
 *  the person's go-ahead (`skip`), and never a blocking one. */
export function nextImportParam(param, conflicts, skip) {
  if (!conflicts.length || conflicts.some((c) => c.blocking)) return null;
  const dupOnly = (c) => c.code === "IMPORT_EXISTING_OVERLAP" && c.duplicates > 0 && !c.overlaps;
  if (!skip && !conflicts.every(dupOnly)) return null;
  if (conflicts.some((c) => c.code === "IMPORT_EXISTING_OVERLAP") && !param.SkipConflictCheck) return { ...param, SkipConflictCheck: true };
  if (conflicts.every((c) => c.code === "OVER_RANGE_STANDARD" || c.code === "IMPORT_EXISTING_OVERLAP") && param.CheckValidateImport !== false)
    return { ...param, CheckValidateImport: false };
  return null;
}

const people = (list) => (Array.isArray(list) ? list : []).map((e) => ({
  code: e?.EmployeeCode ?? null, name: e?.FullName ?? e?.EmployeeName ?? null }));

/**
 * MISA's import ValidateInfo → what it objected to, as its screen reads it. The
 * screen lets the import go on past every code below unless it says it blocks
 * (MIN_REST_HOURS Action 1, OVER_RANGE_STANDARD IsBlockSave). A self-overlap
 * (two shifts in our own file meeting) and any code it does not handle are
 * treated as blocking: one shift per cell cannot produce them, so they mean a bug.
 */
export function importConflicts(validateInfo) {
  return (Array.isArray(validateInfo) ? validateInfo : []).map((v) => {
    const info = v?.AdditionInfo ?? {};
    const code = String(v?.Code ?? "");
    if (code === "IMPORT_EXISTING_OVERLAP") {
      const c = info.ExistingConflicts ?? {};
      return { code, blocking: false, employees: people(c.EmployeeConflicts), more: Number(c.RemainingEmployeesCount) || 0,
        duplicates: Number(c.DuplicateCount) || 0, overlaps: Number(c.OverlapCount) || 0 };
    }
    if (code === "IMPORT_MIN_REST_HOURS") {
      const c = info.MinRestHoursViolation ?? {};
      const action = c.Action ?? c.action ?? 0;
      return { code, blocking: Number(action) === 1, employees: people(c.EmployeeViolations ?? c.employeeViolations),
        more: Number(c.RemainingEmployeesCount ?? c.remainingEmployeesCount) || 0, hours: Number(c.MinRestHours ?? c.minRestHours) || 12 };
    }
    if (code === "OVER_RANGE_STANDARD") {
      return { code, blocking: !!info.IsBlockSave, employees: people(info.Data), more: 0 };
    }
    return { code: code || "UNKNOWN", blocking: true, employees: people(info.SelfOverlaps),
      more: 0, message: String(v?.Message ?? v?.ErrorMessage ?? v?.UserMessage ?? "").slice(0, 300) || null };
  });
}
