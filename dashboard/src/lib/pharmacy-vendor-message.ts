// ── What "Zalo" and "Email" on a vendor group of Thuốc mới send ──────────────
// (user, 2026-12-21). Nothing is sent by the server: the page writes the text and
// opens Zalo / the mail program, and a PERSON presses send. /pharmacy has no login,
// so a send route would let anyone with the link write to the vendors in Diag's
// name; it would also need a paid Zalo or mail service. Pure helpers only, so
// scripts/pharmacy-vendor-message.test.mts can pin them offline.
//
// The text carries the vendor's OWN box price, never Diag's selling price.

import { packOptions } from "@/lib/pharmacy-drugs";
import { isBlank, type ImportRow } from "@/lib/pharmacy-import";

const digits = (s: string) => Number(String(s ?? "").replace(/\D/g, ""));
const money = (n: number) => `${n.toLocaleString("vi-VN")}đ`;
/** "22/12/2026", Vietnam's date. */
const vnDay = (at: Date) => at.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });

export const vendorSubject = (at: Date) => `Nhà thuốc Diag - xác nhận hàng và báo giá ngày ${vnDay(at)}`;

/** One product, as the vendor reads it. A line with nothing to say is left out. */
function item(r: ImportRow, n: number): string {
  const active = r.active.trim(), strength = r.strength.trim();
  // DAV writes the amounts inside the ingredient; say the strength only when it adds something
  const has = strength && active.toLowerCase().replace(/\s/g, "").includes(strength.toLowerCase().replace(/\s/g, ""));
  const cost = digits(r.box_cost);
  return [
    `${n}. ${r.name.trim() || "(chưa có tên)"}`,
    active && `   Hoạt chất: ${active}`,
    strength && !has && `   Hàm lượng: ${strength}`,
    // DAV's text naming several boxes is not a box yet: ask which one
    r.packaging.trim() && `   Quy cách: ${r.packaging.trim()}${packOptions(r.packaging).length > 1 ? " (nhờ xác nhận loại hộp)" : ""}`,
    r.reg_no.trim() && `   SĐK: ${r.reg_no.trim()}`,
    cost > 0 && `   Giá 1 hộp (gồm VAT): ${money(cost)}`,
  ].filter(Boolean).join("\n");
}

/** The whole message for one vendor, ready to edit before it goes. */
export function vendorMessage(vendorName: string, rows: ImportRow[]): string {
  const list = rows.filter((r) => !isBlank(r));
  return [
    `Kính gửi ${vendorName},`,
    "",
    `Nhà thuốc Diag dự kiến nhập ${list.length} sản phẩm dưới đây. Nhờ anh/chị xác nhận giúp: còn hàng, giá 1 hộp gồm VAT, hạn dùng và thời gian giao.`,
    "",
    list.map((r, i) => item(r, i + 1)).join("\n\n"),
    "",
    "Cảm ơn anh/chị.",
    "Nhà thuốc Diag",
  ].join("\n");
}

/** Where a vendor's Zalo opens: its group link, a phone number's chat, else Zalo
 *  itself (a group kept by NAME has no address; the person finds it there). */
export function zaloUrl(contact: string): { url: string; direct: boolean } {
  const t = contact.trim();
  if (/^https:\/\/([a-z0-9-]+\.)*zalo\.me\//i.test(t)) return { url: t, direct: true };
  if (/^([a-z0-9-]+\.)*zalo\.me\//i.test(t)) return { url: `https://${t}`, direct: true };
  const phone = t.replace(/[\s.()-]/g, "").replace(/^\+?84/, "0");
  if (/^0\d{9}$/.test(phone)) return { url: `https://zalo.me/${phone}`, direct: true };
  return { url: "https://chat.zalo.me/", direct: false };
}

/** "a@x.vn, b@y.vn" cleaned and lower-cased; null when any address is wrong. "" is allowed. */
export function cleanEmails(text: string): string | null {
  const list = text.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.every((s) => /^[^\s@<>"?&]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s)) ? [...new Set(list)].join(", ") : null;
}

/** Longest address each program opens whole. Vietnamese letters take 6-9 characters
 *  once encoded, so a long list goes past it: the mail then opens with a line saying
 *  to paste, and the text is already on the clipboard. */
export const MAX_MAILTO = 1900;
export const MAX_GMAIL = 7500;
const PASTE_HERE = "(Nhấn Ctrl+V để dán nội dung)";
export function mailUrl(via: "gmail" | "app", to: string, subject: string, body: string): { url: string; whole: boolean } {
  const e = encodeURIComponent;
  const list = to.split(/,\s*/).filter(Boolean).map(e).join(",");
  const make = (b: string) => (via === "gmail"
    ? `https://mail.google.com/mail/?view=cm&fs=1&to=${list}&su=${e(subject)}&body=${e(b)}`
    : `mailto:${list}?subject=${e(subject)}&body=${e(b.replace(/\n/g, "\r\n"))}`);
  const url = make(body);
  return url.length <= (via === "gmail" ? MAX_GMAIL : MAX_MAILTO) ? { url, whole: true } : { url: make(PASTE_HERE), whole: false };
}
