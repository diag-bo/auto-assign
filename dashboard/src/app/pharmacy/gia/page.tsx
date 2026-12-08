import { redirect } from "next/navigation";

// /pharmacy/gia was Procurement's calculator on its own page. It is now the top
// of /pharmacy (one screen, supervisor 2026-12-08), still open without a login;
// old links and bookmarks land there.
export default function PharmacyPricePage() {
  redirect("/pharmacy#tinh-gia");
}
