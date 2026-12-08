// Run from dashboard: node scripts/apply-pt-plan.test.cjs (no network or writes).
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const load=(file,deps)=>{const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:n=>{if(n in deps)return deps[n];throw Error(n);},Date,Set,Map});return module.exports;};
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const time=load('src/lib/time.ts',{}),labels=load('src/lib/driver-label.ts',{'./display-names':{},'./driver-cell':{}});
(async()=>{
 const {expandPtPatterns}=await import('../../misa-fetcher/lib/sheet-read.mjs');
 let drivers=[{driver_id:id,first_name:'P - C - PTBU',last_name:'No MISA account',roster:{},is_active:true}];
 let patterns=[{id:1,driver_id:id,employee_code:'stale-code',label:'Old name',active:true,active_from:'2026-10-09',active_to:null,review_issues:[],days:[null,...Array(6).fill({start:'17:00',end:'21:00'})]},
  {id:2,driver_id:id,employee_code:'stale-code',label:'Old name',active:true,active_from:'2026-10-20',active_to:null,review_issues:[],days:[null,...Array(6).fill({start:'22:00',end:'02:00'})]}];
 let daily=[{shift_date:'2026-10-10',source:'MISA',slot:1},{shift_date:'2026-10-11',source:'manual',slot:2},{shift_date:'2026-10-12',source:'manual',day_type:'off',driver_id:null},{shift_date:'2026-10-13',source:'PT',slot:1},{shift_date:'2026-10-14',source:'CHƯA CÓ CA',slot:1}];
 let proposed=[],replaced=[],deleted=[],calls=0;
 const api=load('src/lib/driver-shifts.ts',{'./driver-label':labels,'./time':{...time,vnDate:()=>'2026-10-09',cartrackHistoryCutoff:()=>'2026-09-15'},'./master-reconcile':{UUID:/^[0-9a-f-]{36}$/},'./master-store':{assertMasterWritable(){}},'../../../misa-fetcher/lib/sheet-read.mjs':{expandPtPatterns},'./supabase-rest':{
  sbSelectAll:async(table,query)=>{if(table==='master_drivers')return drivers;if(table==='driver_shift_patterns')return patterns;assert.equal(table,'driver_shifts');assert.ok(query.includes('driver_id.eq.'+id));assert.ok(/shift_date=gte\.2026-1[01]-\d\d/.test(query));return daily;},
  sbDelete:async(table,filter)=>{assert.equal(table,'driver_shifts');deleted.push(decodeURIComponent(filter));const days=(/shift_date=in\.\(([^)]*)\)/.exec(filter)||[])[1].split(','),slot=Number(/slot=eq\.(\d+)/.exec(filter)[1]);daily=daily.filter(d=>!(days.includes(d.shift_date)&&d.slot===slot));},
  sbUpsert:async(table,rows,key,batch,ignore)=>{assert.equal(table,'driver_shifts');assert.equal(key,'employee_code,shift_date,slot');if(!ignore){replaced=rows;daily=[...daily.filter(d=>!rows.some(r=>r.shift_date===d.shift_date&&r.slot===(d.slot??1))),...rows];return;}calls++;proposed=rows;daily=[...daily,...rows];}
 }});
 assert.deepEqual(JSON.parse(JSON.stringify(await api.applyPtPlan(id,'2026-10-09'))),{from:'2026-10-09',to:'2026-11-30'});
 assert.equal(proposed.length,48,'Fill 53 dates (to the end of next month) minus three kept schedules, one older-cycle day and one placeholder');
 assert.equal(replaced.length,2,'The day of the older cycle and the CHƯA CÓ CA placeholder are replaced by the plan');assert.equal(replaced[0].day_type,'working');
 assert.ok(proposed.every(r=>r.source==='PT'&&r.driver_id===id&&r.employee_code==='driver:'+id));
 assert.equal(proposed.find(r=>r.shift_date==='2026-10-09').start_time,'17:00');
 assert.equal(proposed.find(r=>r.shift_date==='2026-10-18').day_type,'off');
 assert.equal(proposed.find(r=>r.shift_date==='2026-10-20').end_time,'02:00','Effective-dated overnight plan applies');
 replaced=[];await api.applyPtPlan(id,'2026-10-09');assert.equal(proposed.length,0,'Repeated apply does not duplicate daily shifts');assert.equal(replaced.length,0,'Re-applying the same cycle writes nothing');
 // A NEWER cycle takes over the older cycle's days from its own start, and only from there.
 patterns=[...patterns,{id:3,driver_id:id,employee_code:'stale-code',label:'Old name',active:true,active_from:'2026-11-02',active_to:null,review_issues:[],days:[null,...Array(6).fill({start:'08:00',end:'12:00'})]}];
 replaced=[];proposed=[];await api.applyPtPlan(id,'2026-11-02');
 assert.ok(replaced.length>0&&replaced.every(r=>r.shift_date>='2026-11-02'),'Only days from the new start are replaced');
 assert.equal(replaced.find(r=>r.shift_date==='2026-11-02').start_time,'08:00','The new cycle hours win');
 assert.ok(daily.find(r=>r.shift_date==='2026-10-21').start_time==='22:00','Days before the new cycle keep the old one');
 // A SPLIT day: Ca 2 becomes slot 2 of the same day; dropping Ca 2 later removes it.
 const splitWeek=[null,...Array(6).fill({start:'08:00',end:'11:30',start2:'13:30',end2:'20:30'})];
 patterns=[...patterns,{id:4,driver_id:id,employee_code:'stale-code',label:'Old name',active:true,active_from:'2026-11-09',active_to:null,review_issues:[],days:splitWeek}];
 replaced=[];proposed=[];await api.applyPtPlan(id,'2026-11-09');
 const ca2=[...proposed,...replaced].filter(r=>r.shift_date==='2026-11-09');
 assert.deepEqual(ca2.map(r=>[r.slot,r.start_time,r.end_time]).sort(),[[1,'08:00','11:30'],[2,'13:30','20:30']],'A split day is two rows, slot 1 and slot 2');
 replaced=[];proposed=[];await api.applyPtPlan(id,'2026-11-09');assert.equal(proposed.length+replaced.length,0,'Re-applying a split week writes nothing');
 patterns=[...patterns,{id:5,driver_id:id,employee_code:'stale-code',label:'Old name',active:true,active_from:'2026-11-16',active_to:null,review_issues:[],days:[null,...Array(6).fill({start:'08:00',end:'12:00'})]}];
 deleted=[];await api.applyPtPlan(id,'2026-11-16');
 assert.ok(deleted.length>0&&deleted.every(q=>q.includes('slot=eq.2')&&q.includes('source=in.(PT,')),'A dropped Ca 2 is deleted, PT rows only');
 assert.ok(deleted.every(q=>!/2026-11-(09|1[0-5])/.test(q)),'Days before the new cycle keep their Ca 2');
 assert.equal(api.splitDayError([{start:'08:00',end:'11:30',start2:'11:00',end2:'20:30'}]),'Ca 2 phải bắt đầu sau khi ca 1 kết thúc, trong cùng ngày');
 assert.equal(api.splitDayError([{start:'22:00',end:'02:00',start2:'03:00',end2:'05:00'}]),'Ca 2 phải bắt đầu sau khi ca 1 kết thúc, trong cùng ngày','No overnight split');
 assert.equal(api.splitDayError([{start:'08:00',end:'11:30',start2:'13:30'}]),'Ca 2: nhập đủ giờ bắt đầu và kết thúc');
 assert.equal(api.splitDayError([{start:'08:00',end:'11:30',start2:'13:30',end2:'20:30'},null,{start:'08:00',end:'12:00'}]),null);
 const before=calls;drivers[0].first_name='F - C - DC1001';await assert.rejects(()=>api.applyPtPlan(id,'2026-10-09'),/PT đang hoạt động/);
 drivers[0].first_name='P - C - PTBU';drivers[0].is_active=false;await assert.rejects(()=>api.applyPtPlan(id,'2026-10-09'),/PT đang hoạt động/);drivers[0].is_active=true;
 await assert.rejects(()=>api.applyPtPlan('not-a-uuid','2026-10-09'));await assert.rejects(()=>api.applyPtPlan(id,'2026-02-31'));await assert.rejects(()=>api.applyPtPlan(id,'2000-01-01'));
 drivers[0].roster={employee_code:'PTBU'};drivers.push({...drivers[0],driver_id:other});await assert.rejects(()=>api.applyPtPlan(id,'2026-10-09'),/Mã nhân viên trùng/);drivers.pop();drivers[0].roster={};
 patterns=patterns.map(p=>({...p,active_from:'2026-11-01'}));await assert.rejects(()=>api.applyPtPlan(id,'2026-10-09'),/Chưa có chu kỳ/);
 patterns=patterns.map(p=>({...p,active_from:null,review_issues:['unlinked']}));await assert.rejects(()=>api.applyPtPlan(id,'2026-10-09'),/Chưa có chu kỳ/);assert.equal(calls,before);
 console.log('PASS: PT plan without MISA, month boundary, future versions, overnight/off days, existing schedules preserved, idempotence and identity guards');
})().catch(e=>{console.error(e);process.exitCode=1;});
