"use client";

import { Cloud, CircleX, Loader2, TriangleAlert } from "lucide-react";
import type { SharedSync } from "@/lib/use-shared-state";

const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Where a shared /pharmacy value is kept: shared and when, saving, or why not (lib/use-shared-state.ts). */
export function SharedNote({ sync, what, migration }: { sync: SharedSync; what: string; migration: string }) {
  if (sync.state === "loading") return <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> Đang tải bản chung…</span>;
  if (sync.state === "saving") return <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> Đang lưu…</span>;
  if (sync.state === "local") return (
    <span className="inline-flex cursor-help items-center gap-1 text-xs text-amber-800" title={`Chạy migration ${migration} trong Supabase nhà thuốc để mọi người cùng thấy`}>
      <TriangleAlert aria-hidden="true" className="size-3.5" /> {what}: chỉ lưu trên máy này
    </span>
  );
  if (sync.state === "error") return <span role="alert" className="inline-flex items-center gap-1 text-xs text-red-700"><CircleX aria-hidden="true" className="size-3.5" /> {sync.error}</span>;
  return (
    <span className="inline-flex cursor-help items-center gap-1 text-xs text-slate-500" title="Mọi người mở trang này đều thấy cùng một bản. Tự cập nhật khi bạn quay lại cửa sổ này.">
      <Cloud aria-hidden="true" className="size-3.5" /> {what}: bản chung{sync.at ? ` · lưu ${when(sync.at)}${sync.by ? ` · ${sync.by}` : ""}` : ""}
    </span>
  );
}
