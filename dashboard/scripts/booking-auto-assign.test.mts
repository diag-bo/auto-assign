/**
 * Which "Booking" labels hold a job for the dispatcher (lib/job-filters.ts).
 *
 *   npx tsx scripts/booking-auto-assign.test.mts
 */
const { isHandDispatchedBooking } = await import("../src/lib/job-filters");

let failures = 0;
function check(label: string, cond: boolean) {
  if (cond) console.log(`  ok   ${label}`);
  else { failures++; console.error(`  FAIL ${label}`); }
}

check("Lấy mẫu is auto-assigned", !isHandDispatchedBooking(["🩸 Booking - Lấy mẫu"]));
check("Lấy mẫu, other emoji", !isHandDispatchedBooking(["🧫 Booking - Lấy mẫu"]));
check("Lấy mẫu, no emoji", !isHandDispatchedBooking(["Booking - Lấy mẫu"]));
check("Vật tư still held", isHandDispatchedBooking(["📦 Booking - Vật tư"]));
check("Kết quả still held", isHandDispatchedBooking(["Booking - Kết quả"]));
check("Trả mẫu still held", isHandDispatchedBooking(["🧪 Booking - Trả mẫu"]));
check("mixed labels: any held Booking holds", isHandDispatchedBooking(["🩸 Booking - Lấy mẫu", "📦 Booking - Vật tư"]));
check("no labels", !isHandDispatchedBooking(undefined) && !isHandDispatchedBooking([]));
check("non-booking label", !isHandDispatchedBooking(["📅 Lịch cố định"]));

if (failures) { console.error(`\n${failures} failed`); process.exit(1); }
console.log("\nall passed");
