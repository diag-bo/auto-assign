type LaunchOptions = {args:string[],executablePath:string};
/** Where a logged-in MISA session is kept between runs (its Cookie header). */
export type MisaSession = {get:()=>Promise<string|null>;set:(cookie:string)=>Promise<unknown>};
export function runMisaSync(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:{args:string[],executablePath:string};month?:string;flags?:string[];
  statePath?:string;outDir?:string;writeDump?:boolean;
  leaveOnFile?:()=>Promise<(sub:any)=>boolean>;
  withdrawLeave?:{list:()=>Promise<any[]>;remove:(rows:any[])=>Promise<unknown>};
  session?:MisaSession;
}):Promise<{shiftRows:number;leave:unknown;gaps:number;unlinked:number;unresolvedPt:number}|undefined>;
export function readPendingOvertime(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:LaunchOptions|(()=>Promise<LaunchOptions>);statePath?:string;session?:MisaSession;
}):Promise<Record<string, unknown>[]>;
export type OvertimeOutcome = {id:number;outcome:"approved"|"passed"|"refused"|"unknown";reason?:string};
export function approvePendingOvertime(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:LaunchOptions|(()=>Promise<LaunchOptions>);statePath?:string;
  session?:MisaSession;ids:number[];vet:(rows:Record<string, unknown>[],userId:number,approved:Promise<Record<string, unknown>[]>)=>Promise<Map<number,string|null>>;deadline?:number;misa?:any;
}):Promise<OvertimeOutcome[]>;
export type ShiftImportConflict = {code:string;blocking:boolean;employees:{code:string|null;name:string|null}[];more:number;hours?:number;message?:string|null;duplicates?:number;overlaps?:number};
export type ShiftImportCheck = {Success?:number;Error?:number;Total?:number;Data?:Record<string, unknown>[]};
export function pushShiftPlan(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:LaunchOptions|(()=>Promise<LaunchOptions>);statePath?:string;session?:MisaSession;
  bytes:Uint8Array;fileName:string;captions:string[];keepBlank:boolean;apply:boolean;skipConflicts?:boolean;month:string;
  beforeSend?:(check:ShiftImportCheck)=>Promise<void>;
}):Promise<{check:ShiftImportCheck|null;imported:boolean;error?:string|null;result?:unknown;conflicts?:ShiftImportConflict[];passed?:string[];raw?:string;
  records:{employee_code:string;full_name:string;shift_date:string;slot:number;day_type:"working"|"off"|"holiday";start_time:string|null;end_time:string|null}[]|null}>;
