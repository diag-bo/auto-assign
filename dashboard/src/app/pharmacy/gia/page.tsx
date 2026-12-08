import { redirect } from "next/navigation";

// /pharmacy/gia was Procurement's calculator on its own page. It is now the
// price block of /pharmacy's add-drug form (supervisor 2026-12-08), behind the
// dashboard sign-in; old links and bookmarks land there.
export default function PharmacyPricePage() {
  redirect("/pharmacy#add-drug");
}
