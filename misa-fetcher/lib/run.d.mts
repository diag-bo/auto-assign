export function runMisaSync(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:{args:string[],executablePath:string};month?:string;flags?:string[];
  statePath?:string;outDir?:string;writeDump?:boolean;
  leaveOnFile?:()=>Promise<(sub:any)=>boolean>;
  withdrawLeave?:{list:()=>Promise<any[]>;remove:(rows:any[])=>Promise<unknown>};
}):Promise<{shiftRows:number;leave:unknown;gaps:number;unlinked:number;unresolvedPt:number}|undefined>;
export function readPendingOvertime(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:{args:string[],executablePath:string};statePath?:string;
}):Promise<Record<string, unknown>[]>;
export type OvertimeOutcome = {id:number;outcome:"approved"|"passed"|"refused"|"unknown";reason?:string};
export function approvePendingOvertime(options: {
  creds:{username?:string,password?:string,totpSecret?:string,generateTotp:()=>string};
  chromium:unknown;launchOptions?:{args:string[],executablePath:string};statePath?:string;
  ids:number[];vet:(rows:Record<string, unknown>[],userId:number,approved:Promise<Record<string, unknown>[]>)=>Promise<Map<number,string|null>>;deadline?:number;misa?:any;
}):Promise<OvertimeOutcome[]>;
