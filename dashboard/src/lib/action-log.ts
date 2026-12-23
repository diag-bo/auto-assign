import { UUID } from "./master-reconcile";
import { sbInsert, sbSelect } from "./supabase-rest";
import { cartrackHistoryCutoff } from "./time";

/** Audit trails kept in Supabase `master_action_logs`, one action name per log.
 *  Rows older than Cartrack's history cutoff are dropped; a driver id that is not
 *  in the master roster is stored as null rather than refused. */
async function appendLogRows(title: string, headers: string[], rows: (string | number | null)[][]): Promise<void> {
  const retained=rows.filter(r=>String(r[0]).slice(0,10)>=cartrackHistoryCutoff());
  if(!retained.length)return;
  const ids=[...new Set(retained.map(r=>String(r[2]??"")).filter(id=>UUID.test(id)))];
  const linked=new Set(ids.length?(await sbSelect<{driver_id:string}>("master_drivers",`select=driver_id&driver_id=in.(${ids.join(",")})`)).map(r=>r.driver_id):[]);
  const records=retained.map(r=>({
    action:title,occurred_at:String(r[0]).replace(" ","T")+"+07:00",driver_id:linked.has(String(r[2]))?r[2]:null,job_id:r[3]||null,
    details:Object.fromEntries(headers.map((h,i)=>[h,r[i]??null]))}));
  await sbInsert("master_action_logs",records);
}

// ── Nhận Việc (driver self-claim) audit log ──────────────────────────────────

const NV_LOG_ACTION = "Nhận Việc Log";
const NV_LOG_HEADERS = [
  "Thời gian", "Tài xế", "driver_id", "Job ID", "Mã đơn",
  "Điểm lấy", "Điểm giao", "Tài xế trước đó", "Trạng thái lấy hàng",
];

/** Append one audit row for a successful driver self-claim. Order matches
 *  NV_LOG_HEADERS. Caller should treat this as best-effort (don't fail the claim
 *  if it throws). */
export async function appendNhanViecLog(row: (string | number | null)[]): Promise<void> {
  await appendLogRows(NV_LOG_ACTION, NV_LOG_HEADERS, [row]);
}

// ── Geofence bypass log ("Mở geofence 5 phút" in Điều chỉnh job) ──────────
// "Loại" is Lấy mẫu while the pickup stop is not yet completed, Giao mẫu once it is;
// "Điểm mở" is the stop that stage points at.

const GF_LOG_ACTION = "Mở Geofence Log";
const GF_LOG_HEADERS = [
  "Thời gian", "Tài xế", "driver_id", "Job ID", "Mã đơn",
  "Loại", "Điểm mở", "Điểm lấy", "Điểm giao", "Mở đến", "Người mở",
];

/** Rows in GF_LOG_HEADERS order, queued in Redis and flushed by the assign cron. */
export async function appendGeofenceLog(rows: (string | number | null)[][]): Promise<void> {
  await appendLogRows(GF_LOG_ACTION, GF_LOG_HEADERS, rows);
}


// ── Tạo yêu cầu Sapoche (Điều chỉnh job → "Yêu cầu Sapoche") ──────────────
// Who created a Labcenter delivery request from the dashboard: the admin sign-in,
// never a typed name. Labcenter itself only sees the service account.

const SAPOCHE_LOG_ACTION = "Tạo yêu cầu Sapoche Log";
const SAPOCHE_LOG_HEADERS = [
  "Thời gian", "Người tạo", "driver_id", "Job ID", "Email",
  "Mã yêu cầu", "Labcenter ID", "Điểm lấy", "Location ID", "SĐT", "Hẹn giao", "Ghi chú",
];

/** One row in SAPOCHE_LOG_HEADERS order (driver_id and Job ID are null: Labcenter books the job later). */
export async function appendSapocheLog(row: (string | number | null)[]): Promise<void> {
  await appendLogRows(SAPOCHE_LOG_ACTION, SAPOCHE_LOG_HEADERS, [row]);
}

// ── Thao tác admin (Giao ngay, Hẹn giờ, đổi điểm giao, hoàn thành job, danh sách ghi chú) ──
// Cartrack records these as an unnamed API call, and the run log is trimmed daily.

const ADMIN_LOG_ACTION = "Thao tác admin Log";
const ADMIN_LOG_HEADERS = ["Thời gian", "Người thao tác", "driver_id", "Job ID", "Thao tác", "Tuyến"];

/** One row in ADMIN_LOG_HEADERS order. */
export async function appendAdminLog(row: (string | number | null)[]): Promise<void> {
  await appendLogRows(ADMIN_LOG_ACTION, ADMIN_LOG_HEADERS, [row]);
}
