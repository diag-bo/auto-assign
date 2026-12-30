/**
 * What the "Ca trong MISA khác Ca làm từ Fleet" box and its banner say. Every line answers
 * three things, in order (user, 2026-12-30): which day, what is wrong, what to do.
 * Apart from ft-plan.ts so the dashboard's first page does not load the workbook code.
 */
import type { FtFinding } from "./ft-plan";

const WEEKDAY = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];

/** "Chủ nhật 03/01/2027". */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split("-");
  return `${WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${d}/${m}/${y}`;
}

type Said = Pick<FtFinding, "kind" | "date" | "plan" | "misa">;

/** The day and what is wrong on it: "Chủ nhật 03/01/2027: MISA có ca …, nhưng …". */
export function findingText(f: Said): string {
  const wrong = {
    missing: `Ca làm từ Fleet là ${f.plan}, nhưng MISA không có ca.`,
    // "không có ca", not "nghỉ": a plan that has ended reads the same way.
    extra: `MISA có ca ${f.misa}, nhưng Ca làm từ Fleet không có ca ngày này.`,
    hours: `Sai giờ. Ca trong MISA là ${f.misa}, Ca làm từ Fleet là ${f.plan}.`,
    not_in_plan: "MISA có ca, nhưng Ca làm từ Fleet chưa có tài xế này.",
    not_in_misa: "Ca làm từ Fleet có ca, nhưng MISA không có ca nào của tài xế này.",
    no_code: "Chưa có mã nhân viên MISA (DC…), nên chưa gửi ca được.",
  }[f.kind];
  return f.date ? `${dayLabel(f.date)}: ${wrong}` : wrong;
}

// Ca làm từ Fleet is a weekly pattern: "fixing" it for one odd day changes that weekday for good.
const ONE_OFF = "để nguyên nếu chỉ hôm đó, còn tuần nào cũng vậy thì sửa Ca làm từ Fleet bên dưới.";

/** What to do about it, one step per line. The same for every day of one kind. */
export function findingSteps(kind: FtFinding["kind"]): string[] {
  switch (kind) {
    case "extra": return ["Tài xế nghỉ: bấm “Ghi lên MISA” để xoá ca này.", `Tài xế có đi làm: ${ONE_OFF}`];
    case "missing": return ["Tài xế có đi làm: bấm “Ghi lên MISA” để thêm ca.", `Tài xế nghỉ: ${ONE_OFF}`];
    case "hours": return ["Giờ trong Ca làm từ Fleet đúng: bấm “Ghi lên MISA”.", `Giờ trong MISA đúng: ${ONE_OFF}`];
    case "not_in_plan": return ["Bấm “Thêm tài xế” bên dưới để xếp lịch cho tài xế này."];
    case "not_in_misa": return ["Bấm “Ghi lên MISA”. Nếu MISA từ chối, nhờ HR kiểm tra tài xế này trong MISA."];
    case "no_code": return ["Nhờ HR tạo tài xế này trong MISA. Lần đồng bộ MISA sau sẽ tự gán mã theo tên.", "Đã có mã rồi: ghi mã đó vào tên tài xế trên Cartrack."];
  }
}

/** One person's findings, days of the same kind together so the steps are said once. */
export function byKind<T extends { kind: FtFinding["kind"] }>(fs: readonly T[]): { kind: FtFinding["kind"]; items: T[] }[] {
  const out: { kind: FtFinding["kind"]; items: T[] }[] = [];
  for (const f of fs) {
    const g = out.find((x) => x.kind === f.kind);
    if (g) g.items.push(f); else out.push({ kind: f.kind, items: [f] });
  }
  return out;
}
