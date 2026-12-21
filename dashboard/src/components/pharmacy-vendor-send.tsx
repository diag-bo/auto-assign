"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Dialog } from "radix-ui";
import { Copy, Mail, MessagesSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { vendorsChanged, type ImportRow, type Vendor } from "@/lib/pharmacy-import";
import { cleanEmails, mailUrl, vendorMessage, vendorSubject, zaloUrl } from "@/lib/pharmacy-vendor-message";

// "Zalo" / "Email" on a vendor group of Thuốc mới (user, 2026-12-21): the message is
// shown to read and edit, then Zalo or the mail program opens and the PERSON sends
// it there (lib/pharmacy-vendor-message.ts says why nothing is sent from here).
// A contact typed here is kept on the vendor for next time.

export type SendVia = "zalo" | "email";
const box = "w-full rounded border border-slate-300 bg-white px-2 text-xs outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";

export function VendorSend({ via, vendor, rows, onClose }: { via: SendVia; vendor: Vendor; rows: ImportRow[]; onClose: () => void }) {
  const email = via === "email";
  const kept = (email ? vendor.email : vendor.zalo_group) ?? "";
  const [contact, setContact] = useState(kept);
  const [subject, setSubject] = useState(() => vendorSubject(new Date()));
  const [text, setText] = useState(() => vendorMessage(vendor.name, rows));
  const to = email ? cleanEmails(contact) : contact.trim();

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  };
  /** Keep a contact typed here; the message opens whether or not this works. */
  const keep = async () => {
    if (!to || to === kept) return;
    try {
      const res = await fetch("/api/pharmacy/vendors", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: vendor.id, [email ? "email" : "zalo_group"]: to }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
      vendorsChanged();
    } catch (e) { toast.warning(`Chưa lưu được liên hệ của ${vendor.name}: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const openTab = (url: string) => {
    const w = window.open(url, "_blank");
    if (w) w.opener = null;
    else toast.error("Trình duyệt chặn cửa sổ mới. Cho phép cửa sổ bật lên của trang này rồi bấm lại.");
    return Boolean(w);
  };

  const sendZalo = async () => {
    const copied = await copy();
    const { url, direct } = zaloUrl(contact);
    if (!openTab(url)) return;
    if (!copied) toast.error("Không chép được tin. Chọn và chép nội dung trong ô rồi dán vào Zalo.");
    else toast.success("Đã chép tin. Dán vào Zalo (Ctrl+V) rồi gửi.", { description: direct ? undefined : contact.trim() ? `Tìm "${contact.trim()}" trong Zalo` : "Chưa có link Zalo của nhà cung cấp này" });
    void keep();
    if (copied) onClose();
  };
  const sendMail = async (app: "gmail" | "app") => {
    if (to === null) return;
    const copied = await copy();
    const { url, whole } = mailUrl(app, to, subject, text);
    if (app === "gmail") { if (!openTab(url)) return; } else window.location.href = url;
    if (!whole) {
      if (copied) toast.message("Danh sách dài: nội dung đã chép, dán vào thư (Ctrl+V) rồi gửi.", { duration: 10000 });
      else toast.error("Danh sách dài và không chép được. Chép nội dung trong ô rồi dán vào thư.", { duration: 10000 });
    }
    void keep();
    if (whole || copied) onClose();
  };

  const Icon = email ? Mail : MessagesSquare;
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-900/40" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-2rem)] w-[40rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 text-slate-900 shadow-xl">
          <div className="flex items-start gap-2">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-sky-700" />
            <Dialog.Title className="min-w-0 flex-1 text-sm font-semibold">{email ? "Email" : "Zalo"} cho {vendor.name}</Dialog.Title>
            <Dialog.Close asChild><Button type="button" size="xs" variant="ghost" aria-label="Đóng"><X aria-hidden="true" /></Button></Dialog.Close>
          </div>
          <label className="text-xs font-medium text-slate-600">{email ? "Đến" : "Zalo của nhà cung cấp"}
            <input className={`${box} mt-1 h-8`} value={contact} onChange={(e) => setContact(e.target.value)} inputMode={email ? "email" : undefined}
              aria-invalid={to === null} placeholder={email ? "email@nhacungcap.vn, …" : "Link nhóm zalo.me/g/…, số điện thoại hoặc tên nhóm"} />
            {to === null && <span className="mt-0.5 block font-normal text-red-700">Email chưa đúng</span>}
          </label>
          {email && (
            <label className="text-xs font-medium text-slate-600">Tiêu đề
              <input className={`${box} mt-1 h-8`} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
          )}
          <label className="flex min-h-0 flex-1 flex-col text-xs font-medium text-slate-600">Nội dung
            <textarea className={`${box} mt-1 min-h-40 flex-1 py-1.5 leading-relaxed`} rows={16} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" className="mr-auto"
              onClick={async () => { if (await copy()) toast.success("Đã chép nội dung"); else toast.error("Không chép được"); }}><Copy aria-hidden="true" /> Chép</Button>
            {email ? (
              <>
                <Button type="button" size="sm" variant="outline" disabled={to === null} title="Outlook hoặc ứng dụng email mặc định của máy" onClick={() => void sendMail("app")}>Mở ứng dụng email</Button>
                <Button type="button" size="sm" disabled={to === null} onClick={() => void sendMail("gmail")}><Mail aria-hidden="true" /> Mở Gmail</Button>
              </>
            ) : (
              <Button type="button" size="sm" onClick={() => void sendZalo()}><MessagesSquare aria-hidden="true" /> Chép tin và mở Zalo</Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
