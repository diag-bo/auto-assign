/**
 * Hiệu suất day report (lib/daily-report.ts).
 *
 *   npx tsx scripts/daily-report.test.mts
 */
const { tatByGroup, tatByDriver, tripGroupOf } = await import("../src/lib/daily-report");

let failures = 0;
function check(label: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ok   ${label}`);
  else { failures++; console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`); }
}

// TAT: ungraded legs count nowhere; an unknown account counts only in "all".
const t = tatByGroup([
  { driver_name: "F - C - DC1 A", on_time: true },
  { driver_name: "F - P - DC2 B", on_time: false },
  { driver_name: "P - P - PT1 C", on_time: true },
  { driver_name: "P - P - PT1 C", on_time: null },
  { driver_name: "Proxy", on_time: false },
]);
check("all", JSON.stringify(t.all) === '{"total":4,"pass":2,"fail":2}', JSON.stringify(t.all));
check("FT", JSON.stringify(t.FT) === '{"total":2,"pass":1,"fail":1}', JSON.stringify(t.FT));
check("PT", JSON.stringify(t.PT) === '{"total":1,"pass":1,"fail":0}', JSON.stringify(t.PT));

// Per driver: worst first (most fails, then lower pass share); ungraded drivers left out.
const L = (id: string, ok: boolean | null) => ({ driver_id: id, driver_name: `F - C - ${id}`, on_time: ok });
const per = tatByDriver([L("a", true), L("a", false), L("b", false), L("b", false), L("b", true),
  L("c", true), L("d", null), L("e", false), L("e", true), L("e", true), L("e", true)]);
check("worst first", per.map((d) => d.driver_id).join() === "b,a,e,c", per.map((d) => d.driver_id).join());
check("driver counts", per[0].total === 3 && per[0].fail === 2 && per[0].pass === 1);
check("ungraded driver left out", !per.some((d) => d.driver_id === "d"));

// Trip groups, emoji and all.
check("PSC", tripGroupOf(["🛵 Vận chuyển mẫu PSC"], "x") === "PSC");
check("PSC bare", tripGroupOf(["Vận chuyển mẫu PSC"], "x") === "PSC");
check("PSC ghé", tripGroupOf(["🛵 Vận chuyển mẫu PSC (ghé)"], "x") === "PSC");
check("tỉnh", tripGroupOf(["🛵 Vận chuyển mẫu tỉnh"], "x") === "PSC");
check("Lịch cố định", tripGroupOf(["📅 Lịch cố định"], "x") === "C&H");
check("Lấy mẫu", tripGroupOf(["🩸 Booking - Lấy mẫu"], "x") === "C&H");
check("unlabelled 26…", tripGroupOf([], "26112912024265721362") === "C&H");
check("Corp", tripGroupOf(["Mẫu Corp"], "x") === "AHC");
check("KQ/VT", tripGroupOf(["📄 Giao KQ/VT PSC"], "x") === "KQ/VT");
check("Trả mẫu", tripGroupOf(["🧪 Booking - Trả mẫu"], "x") === "KQ/VT");
check("return leg is not a trip", tripGroupOf(["🛵 Vận chuyển mẫu PSC (về)"], "x") === null);
check("chấm công is not a trip", tripGroupOf(["check_in"], "x") === null);
check("unknown label → Khác", tripGroupOf(["🔁 Something new"], "26x") === "Khác");
check("unlabelled, not 26 → Khác", tripGroupOf(undefined, "99") === "Khác");

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log("\nall passed");
