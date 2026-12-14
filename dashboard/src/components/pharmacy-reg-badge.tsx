"use client";

import { ExternalLink } from "lucide-react";
import { categoryLabel, classifyRegNo, verificationLinks } from "@/lib/pharmacy-decree163";

// One line under a SĐK box: what the number says (thuốc kê đơn, TPCN, thiết bị y
// tế…) read on the spot by lib/pharmacy-decree163.ts, and a link to the government
// page that confirms it. No request: the classification is pure, the link is opened
// by the person. Warns when the number and the "Kê đơn" tick disagree.

const TONE: Record<string, string> = {
  DRUG: "text-sky-800",
  SUPPLEMENT: "text-emerald-700",
  MEDICAL_DEVICE: "text-violet-700",
  COSMETIC: "text-violet-700",
  UNKNOWN: "text-amber-700",
};

export function RegBadge({ value, rx }: { value: string; rx?: boolean }) {
  if (!value.trim()) return null;
  const c = classifyRegNo(value);
  const link = verificationLinks(c)[0];
  const d = c.drug;
  const clash = d && rx != null && ((d.prescription === "ETC" && !rx) || (d.prescription === "OTC" && rx));
  const details = [
    c.regNo,
    c.category === "DRUG" ? "Thuộc Nghị định 163: giá bán tối đa theo thặng số" : c.category === "UNKNOWN" ? null : "Không phải thuốc: ngoài trần giá Nghị định 163",
    d?.country ? `Nước: ${d.country}` : d?.countryCode ? `Mã nước ${d.countryCode}` : null,
    d?.year ? `Năm cấp: ${d.year}` : null,
    ...c.warnings,
    clash ? `Số đăng ký ghi ${d!.prescription === "ETC" ? "thuốc kê đơn" : "thuốc không kê đơn"}, ô Kê đơn đang ${rx ? "đánh dấu" : "bỏ trống"}` : null,
    link ? `↗ chép số và mở: ${link.label}` : null,
  ].filter(Boolean).join("\n");
  return (
    <span className={`mt-0.5 flex items-center gap-1 whitespace-nowrap text-[11px] leading-tight ${clash ? "text-amber-700" : TONE[c.category]}`} title={details}>
      {categoryLabel(c)}{clash ? " · Kê đơn?" : ""}
      {link && (
        <a href={link.url} target="_blank" rel="noreferrer" aria-label={`${link.label} (mở tab mới)`}
          className="rounded text-slate-400 hover:text-sky-700" onClick={() => navigator.clipboard?.writeText(link.paste).catch(() => {})}>
          <ExternalLink aria-hidden="true" className="size-3" />
        </a>
      )}
    </span>
  );
}
