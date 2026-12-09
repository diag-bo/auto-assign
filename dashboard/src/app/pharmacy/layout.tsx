import type { Metadata } from "next";

// The browser tab says which page this is; the root layout's title is the dashboard's.
export const metadata: Metadata = { title: "Nhà thuốc Diag" };

export default function PharmacyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
