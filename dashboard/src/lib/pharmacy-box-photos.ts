// /pharmacy → "Chụp hộp" (user, 2026-12-23): photos of the boxes whose số đăng ký on
// KiotViet could not be confirmed from DAV, so the number can be read off the box.
// Pure and client-safe. The list is fixed: the 42 products held back from the
// KiotViet correction of that day. There is no table: a photo's product code and time
// are in its object name, so one Storage listing is the whole state.

export type BoxGroup = "A" | "B" | "C";
export interface BoxItem { code: string; name: string; /** SĐK on KiotViet, the one in doubt. */ reg: string; group: BoxGroup }
export interface BoxPhoto { path: string; code: string; at: string; url: string }

export const BOX_GROUPS: { id: BoxGroup; label: string }[] = [
  { id: "A", label: "Làm trước: số trên KiotViet không đúng hoặc không tìm thấy" },
  { id: "B", label: "Số cũ, có thể vẫn đúng với hộp" },
  { id: "C", label: "Hết hàng: chụp khi nhập lô mới" },
];

export const BOX_BUCKET = "pharmacy-box-photos";
export const BOX_MAX_BYTES = 3 * 1024 * 1024;   // the bucket's own limit (migration 20261223090000)
export const BOX_MAX_PHOTOS = 8;                // per product: the page has no login, so keep the free 1 GB safe

export const BOX_ITEMS: BoxItem[] = [
  { code: "EMANE-001", name: "Emanera", reg: "VN-21711-19", group: "A" },
  { code: "FORVI-001", name: "Forvibest", reg: "894110132124", group: "A" },
  { code: "HAGIM-001", name: "Hagimox 500 (đỏ-cam)", reg: "VD-12865-10", group: "A" },
  { code: "RUTIN-001", name: "Rutin-C STELLA", reg: "VD-14501-11", group: "A" },
  { code: "LIPAN-002", name: "Lipanthyl Supra 160mg", reg: "VN-3671-07", group: "A" },
  { code: "STEBA-001", name: "Stebastin 10", reg: "893110272423", group: "A" },
  { code: "CONCO-002", name: "CONCOR 5", reg: "VN-7748-09", group: "A" },
  { code: "LIPIT-001", name: "LIPITOR 10", reg: "VN-10243-10", group: "A" },
  { code: "CREST-001", name: "CRESTOR 10", reg: "VD-23856-15", group: "A" },
  { code: "EXFOR-001", name: "EXFORGE 10/160", reg: "VN-5690-08", group: "A" },
  { code: "FORXI-002", name: "FORXIGA 5", reg: "893110208323", group: "A" },
  { code: "FORXI-001", name: "FORXIGA 10", reg: "893110217723", group: "A" },
  { code: "JANUM-002", name: "JANUMET 50/850", reg: "893110325900", group: "A" },
  { code: "JANUM-001", name: "JANUMET 50/500", reg: "893110325800", group: "A" },
  { code: "ASPIR-001", name: "Aspirin STELLA 81", reg: "VD-12617-10", group: "B" },
  { code: "HAFIX-001", name: "Hafixim 200", reg: "VD-13280-10", group: "B" },
  { code: "STADN-001", name: "Stadnex 20 CAP", reg: "VD-23980-15", group: "B" },
  { code: "KETOS-001", name: "Ketosteril", reg: "VN-16484-13", group: "B" },
  { code: "CETIR-001", name: "Cetirizine STELLA 10", reg: "VD-10722-10", group: "B" },
  { code: "BISOP-001", name: "Bisoprolol 2.5", reg: "GC-280-17", group: "B" },
  { code: "CLORP-001", name: "Clorpheniramin 4", reg: "VD-17846-12", group: "B" },
  { code: "BARUD-001", name: "Barudon Susp.", reg: "VN-19092-15", group: "B" },
  { code: "NEWBU-001", name: "Newbutin SR", reg: "VN-10328-10", group: "B" },
  { code: "ACYCL-002", name: "Acyclovir STELLA 800", reg: "VD-10720-10", group: "B" },
  { code: "CELEC-001", name: "Celecoxib STELLA 200", reg: "VD-22009-14", group: "B" },
  { code: "AMLOR-001", name: "AMLOR 5 TAB", reg: "VN-9352-05, VN-9794-10", group: "B" },
  { code: "GLUCO-006", name: "GLUCOBAY 100", reg: "VN-10757-10", group: "B" },
  { code: "CAPTO-001", name: "Captopril STELLA 25", reg: "VD-22668-15", group: "B" },
  { code: "GALVU-002", name: "GALVUS MET 50/850", reg: "VN-18651-15", group: "B" },
  { code: "HAGIN-002", name: "Haginir 300", reg: "VD-26071-17", group: "B" },
  { code: "BETAH-001", name: "Betahistine 16", reg: "VD-14655-11", group: "B" },
  { code: "GALVU-004", name: "GALVUS 50", reg: "VN-16003-12", group: "B" },
  { code: "VIHAC-001", name: "Vihacaps 600", reg: "VN-22018-19", group: "B" },
  { code: "GLUCO-007", name: "GLUCOPHAGE 850", reg: "VN-14744-12", group: "B" },
  { code: "CEGAR-001", name: "Cegaric 80", reg: "VD-35087-21", group: "C" },
  { code: "JANUM-003", name: "JANUMET 50/1000", reg: "893110325700", group: "C" },
  { code: "FEBUR-001", name: "FEBURIC 80", reg: "890110776724", group: "C" },
  { code: "LIVER-001", name: "Liverton Care 70", reg: "VN-32770-19", group: "C" },
  { code: "METEO-001", name: "Meteospasmyl", reg: "VN-22269-19", group: "C" },
  { code: "EXFOR-002", name: "EXFORGE 5/80", reg: "VN-5692-08", group: "C" },
  { code: "MAGNE-001", name: "Magne B6 Corbiere", reg: "VD-21889-14", group: "C" },
  { code: "IMDUR-001", name: "IMDUR 30", reg: "VN-11458-10", group: "C" },
];

const CODES = new Set(BOX_ITEMS.map((i) => i.code));
export const isBoxCode = (code: string) => CODES.has(code);

/** "EMANE-001__1798000000000-ab12cd.jpg": flat, so one listing returns every product. */
export function boxPath(code: string, now = Date.now(), rand = Math.random()): string {
  return `${code}__${now}-${rand.toString(36).slice(2, 8).padEnd(6, "0")}.jpg`;
}

/** The product and time in an object name; null for anything this page did not name. */
export function parseBoxPath(path: string): { code: string; at: string } | null {
  const m = /^([A-Z]+-\d{3})__(\d{13})-[a-z0-9]{6}\.jpg$/.exec(path);
  return m && isBoxCode(m[1]) ? { code: m[1], at: new Date(Number(m[2])).toISOString() } : null;
}
