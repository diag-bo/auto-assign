"use client";

import { useState } from "react";
import { BadgeCheck, CircleAlert, CircleCheck, ExternalLink, FileQuestion, Hourglass, Info, Lightbulb, Loader2, Replace, ShieldAlert, ShieldX, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { classifyRegNo, verificationLinks } from "@/lib/pharmacy-decree163";
import { FLAG_LABEL, FLAG_ORDER, type AuditFlag, type AuditRow } from "@/lib/pharmacy-reg-audit";

// Tồn kho → "Kiểm tra SĐK", folded at the bottom: one click reads KiotViet's product list once and checks
// each product's số đăng ký against our DAV copy (/api/pharmacy/reg-audit). No
// timer: the list is only as old as the last click, and says when that was.

interface Result {
  rows: AuditRow[];
  counts: Record<AuditFlag, number>;
  products: number;
  with_reg: number;
  source: "view" | "dav";
  checked_at: string;
}

const MARK: Record<AuditFlag, { icon: LucideIcon; tone: string; why: string }> = {
  EXPIRED: { icon: ShieldX, tone: "text-red-700", why: "DAV (hoặc lần kiểm tra đã lưu) ghi số đăng ký hết hiệu lực. Hỏi nhà cung cấp số mới, tạm ngừng bán." },
  NOT_IN_DAV: { icon: ShieldAlert, tone: "text-red-700", why: "Số đúng mẫu thuốc nhưng không có trong bản sao DAV. Có thể bản sao cũ (Cập nhật DAV) hoặc số sai." },
  MALFORMED: { icon: CircleAlert, tone: "text-amber-700", why: "Không khớp mẫu SĐK nào (thuốc, TPCN, thiết bị y tế, mỹ phẩm). Thường là gõ nhầm." },
  NAME_DIFFERS: { icon: CircleAlert, tone: "text-amber-700", why: "DAV ghi số này cho một tên khác. Kiểm tra lại số trên vỏ hộp." },
  MISSING: { icon: FileQuestion, tone: "text-slate-600", why: "KiotViet không ghi số đăng ký. Thuốc phải có; hàng không phải thuốc có thể không cần." },
  RENEWED: { icon: Replace, tone: "text-sky-700", why: "Giấy đăng ký đã gia hạn dưới số mới. Hộp sản xuất trước đó vẫn in số cũ: KiotViet giữ số in trên hộp, đổi sang số mới khi nhập lô in số mới." },
  RENEWING: { icon: Hourglass, tone: "text-sky-700", why: "Số đã qua ngày hết hạn nhưng công ty đã nộp hồ sơ gia hạn: DAV cho tiếp tục sử dụng (Luật Dược 44/2024, Điều 56 khoản 8 điểm c). Vẫn bán được; nhập mới thì hỏi nhà cung cấp kết quả gia hạn." },
  OK: { icon: CircleCheck, tone: "text-emerald-700", why: "Đúng mẫu, và thuốc thì có trên DAV, còn hiệu lực." },
};

const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const at = (iso: string) => new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });

function Rows({ rows }: { rows: AuditRow[] }) {
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-slate-600">
        <tr><th className="py-1 pr-2 font-medium">Mã</th><th className="py-1 pr-2 font-medium">Tên</th><th className="py-1 pr-2 text-right font-medium">Tồn</th><th className="py-1 pr-2 font-medium">SĐK</th><th className="py-1 pr-2 font-medium">Loại</th><th className="py-1 font-medium">Vấn đề</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const m = MARK[r.flag];
          const link = r.normalized ? verificationLinks(classifyRegNo(r.normalized))[0] : undefined;
          return (
            <tr key={r.code} className="border-t border-slate-100 align-top">
              <td className="py-1 pr-2 font-mono text-xs">{r.code}</td>
              <td className="py-1 pr-2">{r.name}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{r.onHand.toLocaleString("vi-VN")}</td>
              <td className="py-1 pr-2 font-mono text-xs">
                <span className="inline-flex items-center gap-1">
                  {r.regNo || "—"}
                  {link && (
                    <a href={link.url} target="_blank" rel="noreferrer" title={`↗ chép số và mở: ${link.label}`} aria-label={`${link.label} (mở tab mới)`}
                      className="text-slate-400 hover:text-sky-700" onClick={() => navigator.clipboard?.writeText(link.paste).catch(() => {})}>
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  )}
                </span>
              </td>
              <td className="py-1 pr-2 text-xs text-slate-600">{r.regNo ? r.label : ""}</td>
              <td className={`py-1 text-xs ${m.tone}`}>
                <span className="inline-flex items-start gap-1" title={m.why}><m.icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{r.detail || FLAG_LABEL[r.flag]}</span>
                {r.suggest?.map((g) => (
                  <button key={g.regNo} type="button" onClick={() => navigator.clipboard?.writeText(g.regNo).catch(() => {})}
                    title={`DAV có số còn hiệu lực cho "${g.product}". Bấm để chép số, đối chiếu vỏ hộp rồi sửa trong KiotViet.`}
                    className="mt-0.5 flex items-center gap-1 text-left text-emerald-800 hover:underline">
                    <Lightbulb aria-hidden="true" className="size-3.5 shrink-0" />
                    <span><span className="font-mono">{g.regNo}</span> · {g.product}{g.expires ? `, đến ${dmy(g.expires)}` : ""}</span>
                  </button>
                ))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function RegAudit() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/pharmacy/reg-audit", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setRes(j as Result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const problems = res?.rows.filter((r) => r.flag !== "OK" && r.flag !== "MISSING") ?? [];
  const missing = res?.rows.filter((r) => r.flag === "MISSING") ?? [];
  const ok = res?.rows.filter((r) => r.flag === "OK") ?? [];

  return (
    <details className="mt-4 rounded-lg border border-slate-200 bg-white">
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold"><BadgeCheck aria-hidden="true" className="mr-1.5 inline size-4 text-sky-700" />Kiểm tra SĐK</summary>
      <div className="border-t border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span title="Đọc danh sách hàng trên KiotViet một lần, xếp loại từng số đăng ký và so với bản sao DAV (hiệu lực, tên). Không gọi cổng nhà nước, không chạy tự động."
          className="inline-flex cursor-help text-slate-400 hover:text-slate-600"><Info aria-hidden="true" className="size-3.5" /></span>
        <Button size="sm" variant="outline" onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <BadgeCheck aria-hidden="true" className="size-4" />}
          {res ? "Kiểm tra lại" : "Kiểm tra"}
        </Button>
        {res && (
          <span className="text-xs text-slate-600">
            {res.products} sản phẩm KiotViet · {res.with_reg} có SĐK · lúc {at(res.checked_at)}
            {res.source === "dav" && <span className="text-amber-700"> · chỉ dùng bản sao DAV (chưa chạy migration tra cứu)</span>}
          </span>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      {res && (
        <>
          <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {FLAG_ORDER.map((f) => {
              const m = MARK[f];
              return (
                <li key={f} title={m.why} className={`inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 ${res.counts[f] && f !== "OK" && f !== "MISSING" ? m.tone : "text-slate-600"}`}>
                  <m.icon aria-hidden="true" className="size-3.5" />{FLAG_LABEL[f]} <span className="tabular-nums font-semibold">{res.counts[f]}</span>
                </li>
              );
            })}
          </ul>
          {res.with_reg === 0 && res.products > 0 && (
            <p className="mt-2 text-sm text-amber-700">KiotViet không trả số đăng ký cho sản phẩm nào: danh sách hàng có thể không chứa trường này. Báo lại để sửa cách đọc.</p>
          )}
          {problems.length > 0 && <div className="mt-2"><Rows rows={problems} /></div>}
          {problems.length === 0 && res.with_reg > 0 && <p className="mt-2 text-sm text-emerald-700">Không có số nào hết hiệu lực, sai mẫu hay lệch tên.</p>}
          {missing.length > 0 && (
            <details className="mt-3 rounded border border-slate-200">
              <summary className="cursor-pointer px-2 py-1 text-sm">Chưa có SĐK <span className="text-slate-500">({missing.length})</span></summary>
              <div className="border-t border-slate-200 p-2"><Rows rows={missing} /></div>
            </details>
          )}
          {ok.length > 0 && (
            <details className="mt-2 rounded border border-slate-200">
              <summary className="cursor-pointer px-2 py-1 text-sm">Đạt <span className="text-slate-500">({ok.length})</span></summary>
              <div className="border-t border-slate-200 p-2"><Rows rows={ok} /></div>
            </details>
          )}
        </>
      )}
      </div>
    </details>
  );
}
