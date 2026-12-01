/**
 * Overtime review checks (lib/overtime.ts), on the shapes of real requests from
 * the 17/11/2026 pending list.
 *
 *   npx tsx scripts/overtime.test.mts
 */
const { checkOvertime, overlappingRequests, otKind } = await import("../src/lib/overtime");
type Req = Parameters<typeof checkOvertime>[0];
type Ev = Parameters<typeof checkOvertime>[1];

let failures = 0;
function check(label: string, cond: boolean, detail = "") {
  if (!cond) failures++;
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${!cond && detail ? ` — ${detail}` : ""}`);
}
const TODAY = "2026-11-17";
const req = (o: Partial<Req>): Req => ({
  id: 1, code: "DC1", name: "A", date: "2026-10-19", from: "17:00", to: "19:40", hours: 2.667,
  kind: "after", kindLabel: "Sau ca", shiftCode: "08001700", shiftName: null, taps: ["07:24", "19:40"],
  reason: "", appliedAt: "", approver: "B", lateFiled: false, multiDay: false, typeLabel: "Hưởng lương", approverId: 7, forOthers: false, ...o,
});
const ev = (o: Partial<Ev>): Ev => ({ ftFound: true, dayArchived: true, legs: [], twins: [], sunday: null, leave: [], ...o });
const texts = (v: ReturnType<typeof checkOvertime>) => v.checks.map((c) => `${c.level}:${c.text}`).join(" | ");

// After-shift, trips run to 19:38 and clock-out 19:40 — matches.
let v = checkOvertime(req({}), ev({ legs: [{ dep: "16:31", arr: "17:20" }, { dep: "18:10", arr: "18:30" }, { dep: "19:00", arr: "19:38" }] }), TODAY);
check("after-shift ending with the work is ok", v.status === "ok", texts(v));
check("mid-trip at the start is not a short start", v.coveredMins === 158, String(v.coveredMins));

// 16/10: claimed to 21:00, last trip 20:37, no clock-out after 19:00.
v = checkOvertime(req({ from: "19:00", to: "21:00", shiftCode: "06001900", taps: ["05:53"] }),
  ev({ legs: [{ dep: "18:12", arr: "19:30" }, { dep: "20:00", arr: "20:37" }] }), TODAY);
check("claim past the last trip warns", v.checks.some((c) => c.level === "warn" && c.text.includes("20:37")), texts(v));
check("no clock-out after the start warns", v.checks.some((c) => c.text.includes("không chấm ra")), texts(v));

// Few minutes of rounding past the clock-out stay ok (17:15 claimed, 17:12 tapped).
v = checkOvertime(req({ from: "16:30", to: "17:15", shiftCode: "07301630", taps: ["07:29", "17:12"] }),
  ev({ legs: [{ dep: "16:14", arr: "17:10" }] }), TODAY);
check("3-minute rounding is ok", v.status === "ok", texts(v));

// Sunday day off: on Lịch CN 08–15, clocked 07:49–15:00, last trip 12:24.
v = checkOvertime(req({ date: "2026-10-18", from: "08:00", to: "15:00", kind: "dayoff", kindLabel: "Ngày nghỉ", shiftCode: null, taps: ["07:49", "15:00"] }),
  ev({ legs: [{ dep: "08:34", arr: "10:00" }, { dep: "11:00", arr: "12:24" }], sunday: ["08:00 - 15:00"] }), TODAY);
check("rostered Sunday with idle hours is flagged, not failed", v.status === "warn", texts(v));
check("roster line is reported ok", v.checks.some((c) => c.level === "ok" && c.text.includes("Lịch Chủ nhật")), texts(v));
check("start 34 min late is flagged on a day off", v.checks.some((c) => c.text.includes("chuyến đầu 08:34")), texts(v));
v = checkOvertime(req({ date: "2026-10-18", from: "08:00", to: "15:00", kind: "dayoff", shiftCode: null }),
  ev({ legs: [{ dep: "08:00", arr: "15:00" }], sunday: [] }), TODAY);
check("Sunday not on the roster warns", v.checks.some((c) => c.text.includes("Không có tên")), texts(v));

// The part-time twin drove in the overtime hours: the time was not FT work.
v = checkOvertime(req({}), ev({ legs: [{ dep: "16:00", arr: "17:05" }], twins: [{ code: "PT9", legs: [{ dep: "17:20", arr: "19:30" }] }] }), TODAY);
check("PT twin trip in the window fails", v.status === "bad" && v.checks.some((c) => c.text.includes("PT9")), texts(v));
v = checkOvertime(req({}), ev({ legs: [{ dep: "16:50", arr: "18:30" }, { dep: "19:00", arr: "19:38" }], twins: [{ code: "PT9", legs: [{ dep: "06:00", arr: "07:00" }] }] }), TODAY);
check("PT twin outside the window is fine", v.status === "ok", texts(v));

check("no trips at all fails", checkOvertime(req({}), ev({}), TODAY).status === "bad");
check("no FT account fails", checkOvertime(req({}), ev({ ftFound: false }), TODAY).status === "bad");
check("future day is unchecked", checkOvertime(req({ date: "2026-11-22" }), ev({}), TODAY).status === "unchecked");
check("today is unchecked", checkOvertime(req({ date: TODAY }), ev({}), TODAY).status === "unchecked");
check("day not archived is unchecked", checkOvertime(req({}), ev({ dayArchived: false }), TODAY).status === "unchecked");
check("whole-day leave fails", checkOvertime(req({}), ev({ legs: [{ dep: "19:00", arr: "19:38" }], leave: [{ label: "Nghỉ nguyên buổi", wholeDay: true }] }), TODAY).status === "bad");
check("starting before the shift ends warns",
  checkOvertime(req({ from: "16:00" }), ev({ legs: [{ dep: "19:00", arr: "19:38" }] }), TODAY).checks.some((c) => c.text.includes("trước giờ hết ca")));

// 21/11, #46497: two trips 3 h 19 apart read as a match until 2026-12-01.
v = checkOvertime(req({ from: "15:00", to: "19:00", shiftCode: "06001500", taps: ["05:55", "19:09"] }),
  ev({ legs: [{ dep: "18:43", arr: "19:08", from: "BRA - D033" }, { dep: "15:02", arr: "15:24" }] }), TODAY);
check("a 3 h 19 hole is flagged, with its place", v.status === "warn" && v.checks.some((c) => c.text.includes("15:24–18:43 (3 giờ 19)") && c.text.includes("D033")), texts(v));
check("the hole is taken off the worked time", v.coveredMins === 39, String(v.coveredMins));
v = checkOvertime(req({}), ev({ legs: [{ dep: "18:00", arr: "19:38" }] }), TODAY);
check("no trip for the first hour after the shift is flagged", v.checks.some((c) => c.text.includes("17:00–18:00")), texts(v));
v = checkOvertime(req({}), ev({ legs: [{ dep: "16:30", arr: "17:10" }, { dep: "18:09", arr: "19:38" }] }), TODAY);
check("59 minutes is an ordinary wait", v.status === "ok", texts(v));
v = checkOvertime(req({}), ev({ legs: [{ dep: "16:30", arr: "19:35" }, { dep: "17:10", arr: "17:30" }] }), TODAY);
check("a trip inside another leaves no hole", v.status === "ok", texts(v));

// What may be approved from the dashboard.
const { approveBlock } = await import("../src/lib/overtime");
check("khớp and waiting on me → approvable", approveBlock(req({}), "ok", 7, false) === null);
check("waiting on someone else → not", !!approveBlock(req({}), "ok", 8, true));
check("cần xem needs its own tick", !!approveBlock(req({}), "warn", 7, false) && approveBlock(req({}), "warn", 7, true) === null);
check("không khớp / chưa kiểm are never approvable", !!approveBlock(req({}), "bad", 7, true) && !!approveBlock(req({}), "unchecked", 7, true));
check("multi-day and for-others are not", !!approveBlock(req({ multiDay: true }), "ok", 7, true) && !!approveBlock(req({ forOthers: true }), "ok", 7, true));

const { alreadyApproved } = await import("../src/lib/overtime-review");
const row = (id: number, emp: number, a: string, b: string) => ({ OverTimeID: id, EmployeeID: emp, FromDate: `2026-11-21T${a}:00.000+07:00`, ToDate: `2026-11-21T${b}:00.000+07:00` });
const tw = alreadyApproved([row(1, 5, "17:00", "19:00"), row(2, 6, "17:00", "19:00"), row(3, 5, "20:00", "21:00")], [row(9, 5, "18:00", "20:00")]);
check("hours already approved for the same person are caught", tw.has(1) && !tw.has(2) && !tw.has(3), [...tw].join());

// The approver's code: right one, neighbours in time, wrong ones.
const { authenticator } = await import("otplib");
const { codeStep } = await import("../src/lib/approve-code");
const secret = authenticator.generateSecret(), now = Date.parse("2026-12-01T03:00:10Z");
const codeAt = (t: number) => authenticator.clone({ epoch: t }).generate(secret);
check("current code passes", codeStep(codeAt(now), secret, now) === Math.floor(now / 30_000));
check("previous code passes as its OWN step (so it is used up once)", codeStep(codeAt(now - 30_000), secret, now) === Math.floor(now / 30_000) - 1);
check("a code two minutes old fails", codeStep(codeAt(now - 120_000), secret, now) === null);
check("not six digits fails", [codeStep("", secret, now), codeStep("12345", secret, now), codeStep("abcdef", secret, now)].every((x) => x === null));

const { checkApproverCode } = await import("../src/lib/approve-code");
const fakeRedis = () => { const m = new Map<string, number>(); return {
  incr: async (k: string) => { m.set(k, (m.get(k) ?? 0) + 1); return m.get(k)!; }, ttl: async () => 900, expire: async () => 1,
  set: async (k: string) => (m.has(k) ? null : (m.set(k, 1), "OK")), del: async (k: string) => Number(m.delete(k)) } as never; };
process.env.MISA_TOTP_SECRET = secret;
const good = () => authenticator.generate(secret), bad = () => String((Number(good()) + 500_000) % 1_000_000).padStart(6, "0");
let rd = fakeRedis();
const first = await checkApproverCode(good(), rd), again = await checkApproverCode(good(), rd);
check("a right code opens the gate once, not twice", first.ok && !again.ok, JSON.stringify([first, again]));
rd = fakeRedis();
for (let i = 0; i < 5; i++) check(`wrong code ${i + 1} is refused`, (await checkApproverCode(bad(), rd)).ok === false);
const locked = await checkApproverCode(good(), rd);
check("after 5 wrong ones even the right code is refused", !locked.ok && locked.status === 429, JSON.stringify(locked));
check("no Redis → closed", (await checkApproverCode(good(), null)).ok === false);
delete process.env.MISA_TOTP_SECRET;
check("no secret → closed", (await checkApproverCode("123456", fakeRedis())).ok === false);

const clash = overlappingRequests([req({ id: 1 }), req({ id: 2, from: "19:00", to: "20:00" }), req({ id: 3, from: "19:40", to: "20:30", code: "DC2" })]);
check("same person, meeting hours, same day = overlap", clash.has(1) && clash.has(2) && !clash.has(3), JSON.stringify([...clash.keys()]));
check("touching end-to-start is not an overlap", !overlappingRequests([req({ id: 1 }), req({ id: 2, from: "19:40", to: "20:00" })]).size);

check("kinds", otKind("Sau ca") === "after" && otKind("Ngày nghỉ") === "dayoff" && otKind("Trước ca") === "before" && otKind("") === "other");

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log("\nall passed");
