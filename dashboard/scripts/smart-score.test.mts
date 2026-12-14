/**
 * Smart ranking's score (lib/smart-rank.ts): minutes from OUR OWN ride history
 * over road km, plus what an en-route driver still owes before leaving the stop
 * they are anchored on; and which GPS fix counts as live.
 *
 * Case: 2026-12-14 09:01, jobs 34567956 (Viện Tim PK2 / CMI) and 34567957 (DYM Q1).
 * Lý Chánh Hùng was riding TO CARDIO (D10) and was scored from CARDIO with the
 * cached provider minutes 10 / 12; Nam and Vũ stood at D001 with 11 / 17. Fresh
 * Goong the same morning: CARDIO 17 / 23 min, D001 11 / 17. Hùng won both jobs.
 *
 *   npx tsx scripts/smart-score.test.mts
 */
import { smartRideMins, owedMinsBeforeAnchor, hasFreshFix, SMART_RIDE_CURVE } from "../src/lib/smart-rank";
import { haversineKm } from "../src/lib/distance";

let failures = 0;
function ok(label: string, cond: boolean) {
  console.log(`  ${cond ? "ok  " : "FAIL"}   ${label}`);
  if (!cond) failures++;
}

const CARDIO = { lat: 10.775252, lon: 106.659158 };
const CMI    = { lat: 10.784846, lon: 106.69422 };
const NAM_FIX = { lat: 10.77496, lon: 106.67260 };   // two days old, at D001

console.log("curve");
for (let i = 1; i < SMART_RIDE_CURVE.length; i++) {
  ok(`monotone ${SMART_RIDE_CURVE[i - 1][0]} → ${SMART_RIDE_CURVE[i][0]} km`,
    SMART_RIDE_CURVE[i][0] > SMART_RIDE_CURVE[i - 1][0] && SMART_RIDE_CURVE[i][1] > SMART_RIDE_CURVE[i - 1][1]);
}
ok("nearer by road always scores fewer minutes", smartRideMins(3.1) < smartRideMins(5.0) && smartRideMins(4.0) < smartRideMins(5.8));
ok("past the last point it keeps rising", smartRideMins(25) > smartRideMins(16.2));
ok("D001 → DYM (4.0 km) is near fresh Goong's 17 min", Math.abs(smartRideMins(4.0) - 17) <= 2);
ok("CARDIO → DYM (5.9 km) is near fresh Goong's 23 min", Math.abs(smartRideMins(5.9) - 23) <= 3);

console.log("en route owes the rest of the ride and the stop");
const cardioToCmi = haversineKm(CARDIO.lat, CARDIO.lon, CMI.lat, CMI.lon);
// Hùng's fix was 3.7 km from CMI; say ~1 km short of CARDIO.
const owed = owedMinsBeforeAnchor("En Route", 1.0, cardioToCmi);
ok(`en route 1 km short of the stop owes ride + stop (${owed.toFixed(1)} min)`, owed > 6 && owed < 10);
ok("en route with no fresh fix owes the stop alone", owedMinsBeforeAnchor("En Route", null, cardioToCmi) === 2);
ok("arrived owes the stop", owedMinsBeforeAnchor("Arrived", 0, cardioToCmi) === 2);
ok("riding to the pickup itself owes nothing", owedMinsBeforeAnchor("En Route", 2, 0.01) === 0);
for (const l of ["Available", "Start Location", "Next Stop", "First Stop", null] as const) {
  ok(`${l ?? "no route"} owes nothing`, owedMinsBeforeAnchor(l, 1, cardioToCmi) === 0);
}

console.log("the 2026-12-14 case");
const hung = Math.round(smartRideMins(5.0) + owedMinsBeforeAnchor("En Route", 1.0, cardioToCmi));
const nam  = Math.round(smartRideMins(3.1));
ok(`CMI: Nam ${nam} min beats Hùng ${hung} min`, nam < hung);
const hungDym = Math.round(smartRideMins(5.8) + owedMinsBeforeAnchor("En Route", 1.0, 4.56));
const namDym  = Math.round(smartRideMins(4.0));
ok(`DYM: Nam ${namDym} min beats Hùng ${hungDym} min`, namDym < hungDym);

console.log("fresh fix");
const now = Date.parse("2026-12-14T09:01:00+07:00");
const fix = (ts: string | null | undefined) => ({ latitude: NAM_FIX.lat, longitude: NAM_FIX.lon, position_ts: ts });
ok("a fix from 2 days ago is not live", !hasFreshFix(fix("2026-12-12 16:30:12.123456+07"), now));
ok("a fix from 5 minutes ago is live", hasFreshFix(fix("2026-12-14 08:56:00.5+07"), now));
ok("a fix from 31 minutes ago is not live", !hasFreshFix(fix("2026-12-14 08:30:00+07"), now));
ok("RPC row with no stamp is not live", !hasFreshFix(fix(null), now));
ok("REST row (no age at all) is trusted as before", hasFreshFix(fix(undefined), now));
ok("no position is not a fix", !hasFreshFix({ latitude: null, longitude: 1, position_ts: "2026-12-14 09:00:00+07" }, now));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
