import { sbDelete, sbPatch, sbRpc, sbSelect, sbSelectAll, sbUpsert } from "./supabase-rest";
import { cartrackHistoryCutoff, vnDate } from "./time";
import { UUID } from "./master-reconcile";
import { employmentOf } from "./driver-label";
import type { MasterRule } from "./master-store";
import { checkDayWindows, cleanWindows, type DayWindow } from "./shift-day";
import { loadHolidays } from "./holidays";

export type DriverShift = {employee_code:string;full_name:string;driver_id:string|null;shift_date:string;slot:number;
 day_type:"working"|"off"|"holiday";start_time:string|null;end_time:string|null;holiday_name:string|null;
 leave_start:string|null;leave_end:string|null;leave_gap:boolean;source:string;revision:number;synced_at:string};
/** One weekday of a weekly shift. start2/end2 = a SPLIT day's second shift, after an
 *  unpaid break (08:00–11:30 + 13:30–20:30); written to Lịch ca as slot 2. */
export type PatternDay = {start:string;end:string;start2?:string;end2?:string};
export type ShiftPattern = {id:number;driver_id:string|null;employee_code:string;label:string;days:(PatternDay|null)[];
 active_from:string|null;active_to:string|null;active:boolean;note:string;revision:number;review_issues:string[]};
export type ShiftDriver = {driver_id:string;name:string;employee_code:string;active:boolean};
export type RuleShiftSuggestion = {start:string;end:string;days:number[];sources:string[]};
export const validShiftDate=(v:unknown):v is string=>typeof v==="string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
const hhmm=(v:unknown)=>typeof v==="string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function configShiftSuggestions(ruleGroups:MasterRule[][]) {
 const suggestions:Record<string,RuleShiftSuggestion[]>={};
 ruleGroups.forEach((rules,group)=>{for(const rule of rules){
  const start=rule.shift_start?.slice(0,5)??"",end=rule.shift_end?.slice(0,5)??"";
  if(!rule.pickup_customer_id||rule.review_issues.length||!hhmm(start)||!hhmm(end)||start===end)continue;
  const days=group===0?[1,2,3,4,5,6]:[0],source=rule.row_data["Điểm Pick-up"]||rule.pickup_customer_id;
  for(const id of rule.driver_ids){
   const choices=suggestions[id]??=[];
   let choice=choices.find(s=>s.start===start&&s.end===end);
   if(!choice){choice={start,end,days:[],sources:[]};choices.push(choice);}
   choice.days=[...new Set([...choice.days,...days])];
   if(!choice.sources.includes(source))choice.sources.push(source);
  }
 }});
 return suggestions;
}
export async function shiftDrivers():Promise<ShiftDriver[]> {
 const rows=await sbSelectAll<{driver_id:string;first_name:string|null;last_name:string|null;roster:{employee_code?:string};is_active:boolean}>("master_drivers","select=driver_id,first_name,last_name,roster,is_active","driver_id.asc");
 return rows.map(r=>({driver_id:r.driver_id,name:`${r.first_name??""} ${r.last_name??""}`.trim()||r.driver_id,
   employee_code:r.roster?.employee_code||`driver:${r.driver_id}`,active:r.is_active!==false})).sort((a,b)=>a.name.localeCompare(b.name,"vi"));
}
export async function dailyDriverShifts(date:string):Promise<DriverShift[]> {
 if(!validShiftDate(date)||date<cartrackHistoryCutoff())throw new Error("Ngày nằm ngoài kỳ lưu dữ liệu lương");
 return sbSelectAll<DriverShift>("driver_shifts",`select=employee_code,full_name,driver_id,shift_date,slot,day_type,start_time,end_time,holiday_name,leave_start,leave_end,leave_gap,source,revision,synced_at&shift_date=eq.${date}`,"employee_code.asc,shift_date.asc,slot.asc");
}
/** A split day's second shift: both times or neither, and it starts after the
 *  first shift ends (a break between them), all on the same day. Null = fine. */
export function splitDayError(days:(PatternDay|null)[]):string|null {
 for(const d of days){
  if(!d||(!d.start2&&!d.end2))continue;
  if(!hhmm(d.start2)||!hhmm(d.end2))return "Ca 2: nhập đủ giờ bắt đầu và kết thúc";
  if(!(d.start<d.end&&d.end<d.start2!&&d.start2!<d.end2!))return "Ca 2 phải bắt đầu sau khi ca 1 kết thúc, trong cùng ngày";
 }
 return null;
}
export const shiftPatterns=()=>sbSelectAll<ShiftPattern>("driver_shift_patterns","select=id,driver_id,employee_code,label,days,active_from,active_to,active,note,revision,review_issues","id.asc");
export function visiblePtPatterns(patterns:ShiftPattern[],drivers:ShiftDriver[]) {
 const ids=new Set(drivers.filter(d=>d.active&&employmentOf(d.name)==="part-time").map(d=>d.driver_id));
 return patterns.filter(p=>p.active&&p.driver_id&&ids.has(p.driver_id)&&!p.review_issues.length);
}
export async function applyPtPlan(driverId:unknown,date:unknown) {
 if(typeof driverId!=="string"||!UUID.test(driverId)||!validShiftDate(date)||date<cartrackHistoryCutoff())throw new Error("Tài xế hoặc ngày áp dụng không hợp lệ");
 const [drivers,patterns]=await Promise.all([shiftDrivers(),shiftPatterns()]);
 const driver=drivers.find(d=>d.driver_id===driverId&&d.active&&employmentOf(d.name)==="part-time");
 if(!driver)throw new Error("Chỉ áp dụng chu kỳ cho tài xế PT đang hoạt động");
 if(drivers.filter(d=>d.employee_code===driver.employee_code).length!==1)throw new Error("Mã nhân viên trùng giữa nhiều tài xế — cần kiểm tra liên kết");
 const versions=visiblePtPatterns(patterns,drivers).filter(p=>p.driver_id===driverId).map(p=>({...p,employee_code:driver.employee_code,label:driver.name}));
 if(!versions.some(p=>(!p.active_from||p.active_from<=date)&&(!p.active_to||p.active_to>=date)))throw new Error("Chưa có chu kỳ PT áp dụng cho ngày này");
 // A cycle runs until a newer cycle takes over — it has no end of its own. Days
 // are written as far ahead as the daily MISA sync looks (end of NEXT month from
 // today, or from the start date if later), and that sync extends them every
 // morning from the same patterns; expandPtPatterns hands each day to the newest
 // version that has started.
 const horizon=date>vnDate()?date:vnDate();
 const to=new Date(Date.UTC(Number(horizon.slice(0,4)),Number(horizon.slice(5,7))+1,0)).toISOString().slice(0,10);
 const existing=await sbSelectAll<DriverShift>("driver_shifts",`select=shift_date,slot,source,day_type,start_time,end_time&shift_date=gte.${date}&shift_date=lte.${to}&or=(driver_id.eq.${driverId},employee_code.eq.${encodeURIComponent(driver.employee_code)})`,"employee_code.asc,shift_date.asc,slot.asc");
 // REPLACED: a day an older cycle wrote ('PT') and MISA's "CHƯA CÓ CA" placeholder
 // — so a new cycle takes over from its start. KEPT: every other row (a hand edit,
 // payroll's file, a day off entered by hand).
 const replaceable=(s:DriverShift)=>s.source==="PT"||s.source==="CHƯA CÓ CA";
 // Keyed by day AND slot: a split day is two rows (slot 1 and 2).
 const at=(d:string,slot:number)=>`${d}|${slot}`;
 const replace=new Set(existing.filter(replaceable).map(s=>at(s.shift_date,s.slot)));
 const covered=new Set(existing.filter(s=>!replaceable(s)).map(s=>s.shift_date));
 const {expandPtPatterns}=await import("../../../misa-fetcher/lib/sheet-read.mjs");
 const holidays=new Map((await loadHolidays(true)).map(h=>[h.holiday_date,h.name]));
 const planned=(expandPtPatterns(versions,{monthStart:date,monthEnd:to},new Set(),holidays) as {shift_date:string;slot:number;day_type:string;start_time:string|null;end_time:string|null}[])
  .filter(r=>!covered.has(r.shift_date));
 // A day already holding exactly this shift is left alone, so re-applying writes nothing.
 const same=new Set(existing.filter(s=>s.source==="PT").map(s=>`${at(s.shift_date,s.slot)}|${s.day_type}|${(s.start_time??"").slice(0,5)}|${(s.end_time??"").slice(0,5)}`));
 const rows=planned.filter(r=>!same.has(`${at(r.shift_date,r.slot)}|${r.day_type}|${r.start_time??""}|${r.end_time??""}`)).map(r=>({
  employee_code:driver.employee_code,full_name:driver.name,driver_id:driverId,shift_date:r.shift_date,slot:r.slot,
  day_type:r.day_type,start_time:r.start_time,end_time:r.end_time,source:"PT"}));
 // New days ignore conflicts, so a daily edit made a moment ago is never overwritten.
 await sbUpsert("driver_shifts",rows.filter(r=>!replace.has(at(r.shift_date,r.slot))),"employee_code,shift_date,slot",500,true);
 await sbUpsert("driver_shifts",rows.filter(r=>replace.has(at(r.shift_date,r.slot))),"employee_code,shift_date,slot",500,false);
 // A split day's second shift that the new cycle no longer has (or a placeholder in a
 // slot it does not use) goes, or the day would still read as two shifts.
 const keep=new Set(planned.map(r=>at(r.shift_date,r.slot))),plannedDays=new Set(planned.map(r=>r.shift_date));
 const stale=existing.filter(s=>replaceable(s)&&plannedDays.has(s.shift_date)&&!keep.has(at(s.shift_date,s.slot)));
 for(const slot of [...new Set(stale.map(s=>s.slot))]){
  const days=stale.filter(s=>s.slot===slot).map(s=>s.shift_date);
  await sbDelete("driver_shifts",`or=(driver_id.eq.${driverId},employee_code.eq.${encodeURIComponent(driver.employee_code)})&slot=eq.${slot}&source=in.(PT,${encodeURIComponent('"CHƯA CÓ CA"')})&shift_date=in.(${days.join(",")})`);
 }
 return {from:date,to};
}
export async function saveDriverShift(input:unknown,pattern=false) {
 if(!input||typeof input!=="object")throw new Error("Ca không hợp lệ");
 const data={...input} as Record<string,unknown>;
 if(typeof data.employee_code!=="string"||!data.employee_code.trim()||data.employee_code.length>200 ||
   !Number.isSafeInteger(data.revision)||Number(data.revision)<0 || (data.driver_id!==null && (typeof data.driver_id!=="string"||!UUID.test(data.driver_id))))throw new Error("Tài xế hoặc phiên bản không hợp lệ");
 if(pattern&&!data.driver_id)throw new Error("Chọn tài xế PT đang hoạt động");
 if(data.driver_id && (pattern||data.revision===0)) {
  const driver=(await sbSelect<{driver_id:string;first_name:string|null;last_name:string|null;roster:{employee_code?:string};is_active:boolean}>("master_drivers",`select=driver_id,first_name,last_name,roster,is_active&driver_id=eq.${data.driver_id}`))[0];
  if(!driver || ((pattern||data.revision===0) && !driver.is_active))throw new Error("Chọn tài xế đang hoạt động");
  if(pattern&&employmentOf(`${driver.first_name??""} ${driver.last_name??""}`)!=="part-time")throw new Error("Mẫu ca chỉ dành cho tài xế PT; ca FT lấy từ MISA");
  data.employee_code=driver.roster?.employee_code||`driver:${driver.driver_id}`;
  if(pattern)data.label=`${driver.first_name??""} ${driver.last_name??""}`.trim();
  else data.full_name=`${driver.first_name??""} ${driver.last_name??""}`.trim();
 }
 if(pattern){
  if((data.id!==undefined&&(!Number.isSafeInteger(data.id)||Number(data.id)<1))||typeof data.active!=="boolean"||typeof data.note!=="string"||typeof data.label!=="string" ||
    (data.active_from!==null&&!validShiftDate(data.active_from))||(data.active_to!==null&&!validShiftDate(data.active_to)) ||
    (data.active_from&&data.active_to&&String(data.active_to)<String(data.active_from)))throw new Error("Ngày hiệu lực không hợp lệ");
  if(!Array.isArray(data.days)||data.days.length!==7||data.days.some(d=>d!==null&&(!d||!hhmm(d.start)||!hhmm(d.end)||d.start===d.end)))throw new Error("Nhập đủ giờ bắt đầu và kết thúc cho từng ngày làm việc");
  // A day with no second shift carries no start2/end2 keys at all (the database
  // check reads any key as a split day).
  data.days=(data.days as (PatternDay|null)[]).map(d=>!d||(!d.start2&&!d.end2)?(d&&{start:d.start,end:d.end}):d);
  const bad=splitDayError(data.days as (PatternDay|null)[]);
  if(bad)throw new Error(bad);
  return sbRpc("master_write_shift_pattern",{data});
 }
 if(!validShiftDate(data.shift_date)||data.shift_date<cartrackHistoryCutoff()||!Number.isSafeInteger(data.slot)||Number(data.slot)<1||Number(data.slot)>20 ||typeof data.full_name!=="string")throw new Error("Ngày hoặc số ca không hợp lệ");
 if(!["working","off","holiday"].includes(String(data.day_type)) ||
  (data.day_type==="working"?(!hhmm(data.start_time)||!hhmm(data.end_time)||data.start_time===data.end_time):(!!data.start_time||!!data.end_time)))throw new Error("Ca phải đủ giờ bắt đầu và kết thúc");
 return sbRpc("master_write_shift",{data});
}

/**
 * Set ONE PT driver-day in Lịch ca by hand: Bảng ca's cell editor, and an approved
 * holiday sign-up. `windows` = 1–2 shifts, [] = a day off, null = back to the
 * weekly shift. The day's rows are replaced by `manual` ones (write_shift_day),
 * which the MISA refresh and a later weekly shift both keep. PT only, like the
 * weekly shift: an FT day is MISA's.
 */
export async function writeShiftDay(driverId: unknown, date: unknown, windows: DayWindow[] | null): Promise<{ slots: number }> {
 if(typeof driverId!=="string"||!UUID.test(driverId)||!validShiftDate(date)||date<cartrackHistoryCutoff())throw new Error("Tài xế hoặc ngày không hợp lệ");
 if(windows!==null){const bad=checkDayWindows(windows,true);if(bad)throw new Error(bad);}
 const driver=(await sbSelect<{driver_id:string;first_name:string|null;last_name:string|null;roster:{employee_code?:string}|null;is_active:boolean}>("master_drivers",`select=driver_id,first_name,last_name,roster,is_active&driver_id=eq.${driverId}`))[0];
 const name=`${driver?.first_name??""} ${driver?.last_name??""}`.trim();
 if(!driver||!driver.is_active||employmentOf(name)!=="part-time")throw new Error("Chỉ sửa ca ngày cho tài xế PT đang hoạt động; ca FT lấy từ MISA");
 const code=driver.roster?.employee_code||`driver:${driver.driver_id}`;
 const slots=await sbRpc<number>("write_shift_day",{p_driver:driverId,p_code:code,p_name:name,p_day:date,p_windows:windows===null?null:cleanWindows(windows)});
 if(windows===null){
  // Hand the day back to the weekly shift. No weekly shift in force → the day stays empty.
  try{await applyPtPlan(driverId,date);}catch(e){if(!(e instanceof Error&&e.message.startsWith("Chưa có chu kỳ")))throw e;}
 }
 return {slots};
}

/**
 * Ngày lễ added: every PT day the weekly pattern (or MISA's "CHƯA CÓ CA"
 * placeholder) put on that date becomes a holiday — nobody is rostered on a
 * public holiday by default. Hand-entered days stay, which is exactly where an
 * approved holiday sign-up lives. Full-time days are MISA's and are not touched.
 */
export async function markPtHoliday(date:string,name:string):Promise<number> {
 if(!validShiftDate(date)||date<cartrackHistoryCutoff())return 0;
 const src=`source=in.(PT,${encodeURIComponent('"CHƯA CÓ CA"')})&shift_date=eq.${date}`;
 await sbDelete("driver_shifts",`${src}&slot=gt.1`);
 const rows=await sbPatch<unknown>("driver_shifts",`${src}&slot=eq.1`,{day_type:"holiday",start_time:null,end_time:null,holiday_name:name||null});
 return rows.length;
}

/** Ngày lễ removed: the PT days it blanked go back to each driver's weekly pattern.
 *  Only rows the holiday wrote (source PT, day_type holiday) are replaced. */
export async function restorePtDay(date:string):Promise<number> {
 if(!validShiftDate(date)||date<cartrackHistoryCutoff())return 0;
 const [drivers,patterns,blanked]=await Promise.all([shiftDrivers(),shiftPatterns(),
  sbSelectAll<{employee_code:string}>("driver_shifts",`select=employee_code&source=eq.PT&day_type=eq.holiday&shift_date=eq.${date}`,"employee_code.asc")]);
 if(!blanked.length)return 0;
 const codes=new Set(blanked.map(r=>r.employee_code)),byId=new Map(drivers.map(d=>[d.driver_id,d]));
 const versions=visiblePtPatterns(patterns,drivers).flatMap(p=>{const d=byId.get(p.driver_id!);return d&&codes.has(d.employee_code)?[{...p,employee_code:d.employee_code,label:d.name}]:[];});
 const {expandPtPatterns}=await import("../../../misa-fetcher/lib/sheet-read.mjs");
 const rows=(expandPtPatterns(versions,{monthStart:date,monthEnd:date}) as {employee_code:string;full_name:string;driver_id:string|null;shift_date:string;slot:number;day_type:string;start_time:string|null;end_time:string|null}[])
  .map(r=>({employee_code:r.employee_code,full_name:r.full_name,driver_id:r.driver_id,shift_date:r.shift_date,slot:r.slot,day_type:r.day_type,start_time:r.start_time,end_time:r.end_time,holiday_name:null,source:"PT"}));
 await sbDelete("driver_shifts",`source=eq.PT&day_type=eq.holiday&shift_date=eq.${date}`);
 // Ignore conflicts: a day someone set by hand since then is never overwritten.
 await sbUpsert("driver_shifts",rows,"employee_code,shift_date,slot",500,true);
 return rows.length;
}
