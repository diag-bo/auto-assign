// ── VietQR (NAPAS EMVCo) built locally: no API, no bank sign-up, no third party ──
// A payload is TLV fields (2-digit tag + 2-digit length + value) ending in a
// CRC-16/CCITT-FALSE over everything before it, "6304" included. With an amount it
// is DYNAMIC (field 01 = "12"): a banking app opens the transfer with the account,
// amount and note filled in. Reference string checked in scripts/vietqr.test.mts.

/** Nhà thuốc Diag's receiving account, as read from the printed payment stand
 *  (user, 2026-12-16). Read from a blurry photo: scan a generated QR with a bank
 *  app and compare the name it shows before relying on it. */
export const PHARMACY_ACCOUNT = {
  bank: "Vietcombank",
  bin: "970436",
  account: "1036920804",
  name: "CONG TY TNHH LAB GROUP INTERNATIONAL VIET NAM",
} as const;

export const NOTE_MAX = 25;

const tlv = (tag: string, value: string) => `${tag}${String(value.length).padStart(2, "0")}${value}`;

export function crc16(data: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(data)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Banks cut or refuse accented or long notes: ASCII letters, digits and spaces, ≤25. */
export function asciiNote(s: string): string {
  return s
    .replace(/đ/g, "d").replace(/Đ/g, "D")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ").trim()
    .slice(0, NOTE_MAX).trim();
}

/** A positive whole number of VND, or null. */
export function vndAmount(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[\s.,]/g, ""));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function buildVietQr({ amount, note, bin = PHARMACY_ACCOUNT.bin, account = PHARMACY_ACCOUNT.account }: {
  amount?: number | null; note?: string | null; bin?: string; account?: string;
}): string {
  const amt = amount == null ? null : vndAmount(amount);
  if (amount != null && amt === null) throw new Error("Số tiền phải là số nguyên dương");
  const beneficiary = tlv("00", bin) + tlv("01", account);
  const merchant = tlv("00", "A000000727") + tlv("01", beneficiary) + tlv("02", "QRIBFTTA");
  let p = tlv("00", "01") + tlv("01", amt ? "12" : "11") + tlv("38", merchant) + tlv("53", "704");
  if (amt) p += tlv("54", String(amt));
  p += tlv("58", "VN");
  const n = note ? asciiNote(note) : "";
  if (n) p += tlv("62", tlv("08", n));
  p += "6304";
  return p + crc16(p);
}

/** The day's cash deposit note, as the bảng kê's "Nội dung nộp tiền: Cash Pharma
 *  Ngày dd/mm/yyyy", in the 25 ASCII characters banks accept. */
export const cashDepositNote = (date: string) =>
  asciiNote(`Cash Pharma Ngay ${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(0, 4)}`);
