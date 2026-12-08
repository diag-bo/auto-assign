import { PharmacyPriceCalc } from "@/components/pharmacy-price-calc";

// /pharmacy/gia — Procurement's selling-price calculator. Open without a login
// for now (supervisor, 2026-12-08): it reads and writes nothing — no API call,
// no database — every number is worked out in the browser from the rule in
// lib/pharmacy-pricing.ts (Nghị định 163/2025 ceiling). The rest of /pharmacy stays behind the dashboard login.
export default function PharmacyPricePage() {
  return <PharmacyPriceCalc />;
}
