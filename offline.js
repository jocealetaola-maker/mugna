/* ============================================================
   OFFLINE MODE
   When the internet drops, the till keeps working:
   - sales, expenses, shifts, counts and stock changes are saved on this tablet (IndexedDB)
     and sent in the same order once the connection is back;
   - every new row gets its id here, so a row sent twice is refused by the database as a copy
     and never counted twice;
   - stock changes made offline are sent as "minus 30 g" (not "set to 970 g"), so they add up
     with what other phones did meanwhile; a stock count stays an exact number;
   - the last data the tablet saw is kept, so the app opens and shows the menu offline;
   - staff who logged in on this tablet before can log in offline with their PIN.
   Loaded before the main script; MugnaOffline.install() runs just before boot().
   ============================================================ */
(function(){
"use strict";

/* ---------- small storage on the tablet ---------- */
const DB_NAME="mugna-offline", DB_VER=1;
let dbp=null;
const rq=r=>new Promise((res,rej)=>{ r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); });
function db(){
  if(!dbp) dbp=new Promise((res,rej)=>{
    const r=indexedDB.open(DB_NAME,DB_VER);
    r.onupgradeneeded=()=>{ const d=r.result;
      if(!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox",{keyPath:"seq",autoIncrement:true});
      if(!d.objectStoreNames.contains("kv")) d.createObjectStore("kv"); };
    r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);
  });
  return dbp;
}
async function store(name,mode){ return (await db()).transaction(name,mode).objectStore(name); }
const kvGet=async k=>{ try{ return await rq((await store("kv","readonly")).get(k)); }catch(_){ return undefined; } };
const kvSet=async (k,v)=>{ try{ await rq((await store("kv","readwrite")).put(v,k)); }catch(e){ console.warn("offline kv",e); } };
const kvDel=async k=>{ try{ await rq((await store("kv","readwrite")).delete(k)); }catch(_){} };
const kvKeys=async ()=>{ try{ return await rq((await store("kv","readonly")).getAllKeys()); }catch(_){ return []; } };
const obAdd=async op=>rq((await store("outbox","readwrite")).add(op));
const obAll=async ()=>rq((await store("outbox","readonly")).getAll());
const obDel=async seq=>rq((await store("outbox","readwrite")).delete(seq));
const obCount=async ()=>{ try{ return await rq((await store("outbox","readonly")).count()); }catch(_){ return 0; } };
const isStockOp=op=> op.k==="upd" && op.stockDelta!=null;
async function countShown(){ try{ O.shown=(await obAll()).filter(op=>!isStockOp(op)).length; }catch(_){ O.shown=O.pending; } }

/* ---------- state ---------- */
const O = { online: navigator.onLine!==false, pending:0, shown:0, failed:0, needLogin:false, sending:null, lastSync:null, fails:0, installed:false };
const forced = ()=>{ try{ return localStorage.getItem("mugna_force_offline")==="1"; }catch(_){ return false; } };
if(forced()) O.online=false;
const uuid = ()=> (crypto.randomUUID ? crypto.randomUUID()
  : "10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16)));
const r2 = n => Math.round((Number(n)||0)*100)/100;
const sbBase = ()=>{ try{ return SUPABASE_URL; }catch(_){ return "https://vnztvasfojliizflrnix.supabase.co"; } };

/* tables that use a uuid id (the tablet can make the id) */
const UUID_TABLES = new Set(["addons","cash_advances","cash_swaps","daily_floats","distributions","documents","expenses","ingredients","menu","notes",
  "owner_cash_draws","owner_pay","parked_orders","partners","pay_periods","payroll_payments","payroll_runs","register_moves","sales","shifts",
  "staff_log","staff_roster","staff_schedule","stock_counts"]);
/* read-only server answers kept for offline (who am I, which café, schema version, reports) */
const CACHE_RPC = new Set(["rpc_acct_status","rpc_schema_version","rpc_device_open","rpc_whoami","rpc_buhat_plan","rpc_buhat_me",
  "rpc_telegram_status","rpc_alarm_status","rpc_list_devices","rpc_payroll_week","rpc_profit_loss","rpc_balance_sheet","rpc_journal",
  "rpc_alerts","rpc_tg_users","rpc_signups_open","rpc_support_list"]);

function isNetErr(e){
  if(!e) return false;
  if(e.name==="AbortError" || e instanceof TypeError) return true;
  if(e.originalError && (e.originalError instanceof TypeError || e.originalError.name==="AbortError")) return true;
  if(e.code && /^[0-9A-Z]{5}$|^PGRST/.test(String(e.code))) return false;       // a real database answer
  const m=String((e.message||"")+" "+(e.details||""));
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|aborted|timed? ?out|err_internet|err_name|err_connection|offline/i.test(m);
}
const isDup = e => !!e && e.code==="23505" && /_pkey/.test(String(e.message||""));
function isAuthErr(e){
  const m=String((e&&e.message)||"")+" "+String((e&&e.code)||"");
  return /42501|PGRST30[0-3]|not signed in|log ?in again|session (has )?expired|invalid session|jwt/i.test(m);
}

/* ---------- network: time limit on database calls, notice drops ---------- */
const _fetch = window.fetch.bind(window);
window.fetch = function(input, init){
  const url=String((input && input.url) || input);
  if(!url.startsWith(sbBase())) return _fetch(input, init);
  if(forced()) return Promise.reject(new TypeError("Failed to fetch (offline)"));
  const method=String((init && init.method) || (input && input.method) || "GET").toUpperCase();
  const ms = /\/storage\/v1\//.test(url) ? 60000 : (method==="GET" ? 15000 : 20000);
  const ctl=new AbortController();
  const outer=(init && init.signal) || (input && input.signal);
  if(outer){ if(outer.aborted) ctl.abort(); else outer.addEventListener("abort",()=>ctl.abort(),{once:true}); }
  const t=setTimeout(()=>ctl.abort(), ms);
  return _fetch(input, {...(init||{}), signal:ctl.signal}).then(
    r=>{ clearTimeout(t); setOnline(true); return r; },
    e=>{ clearTimeout(t); if(!(outer && outer.aborted)) setOnline(false); throw e; });
};
function setOnline(v){
  if(forced()) v=false;
  if(!v) O.fails++;
  if(O.online===v) return;
  O.online=v; paint();
  if(v) flushSoon(300); else startProbe();
}
let probeT=null;
function startProbe(){
  if(probeT) return;
  probeT=setInterval(async ()=>{
    if(O.online){ clearInterval(probeT); probeT=null; return; }
    if(forced() || navigator.onLine===false) return;
    try{
      const r=await _fetch(sbBase()+"/rest/v1/rpc/rpc_schema_version",{method:"POST",
        headers:{"Content-Type":"application/json", apikey:SUPABASE_ANON, Authorization:"Bearer "+SUPABASE_ANON}, body:"{}"});
      if(r.ok) setOnline(true);
    }catch(_){}
  }, 15000);
}
window.addEventListener("online", ()=>{ if(!forced()) setOnline(true); });
window.addEventListener("offline", ()=> setOnline(false));
const mustQueue = ()=> !O.online || O.pending>0 || O.needLogin || !!O.sending;
const needNet = ()=> new Error("No internet right now. This one needs a connection, so try again once you're back online.");

/* ---------- last data seen, for opening the app offline ---------- */
const snapKey = ()=> "snap:" + ((typeof BUHAT!=="undefined" && BUHAT.cafe && BUHAT.cafe.id) || "default");
let snapT=null;
function scheduleSnap(ms){ clearTimeout(snapT); snapT=setTimeout(saveSnap, ms==null?1200:ms); }
async function saveSnap(){
  clearTimeout(snapT);
  try{
    if(typeof State==="undefined" || !State.data) return;
    const v={at:Date.now(), v:State.v, data:State.data};
    await kvSet(snapKey(), v); await kvSet("snap:last", snapKey());
  }catch(e){ console.warn("offline snapshot",e); }
}
async function restoreSnap(){
  let s=await kvGet(snapKey());
  if(!s){ const k=await kvGet("snap:last"); if(k) s=await kvGet(k); }
  if(!s || !s.data) return false;
  Object.assign(State.data, s.data);
  O.snapAt=s.at;
  return true;
}

/* ---------- what the tablet shows right away ---------- */
function localIns(table,row){
  State.data[table]=[row, ...(State.data[table]||[]).filter(x=>x.id!==row.id)]; scheduleSnap(0);
}
function localUpd(table,id,patch){
  State.data[table]=(State.data[table]||[]).map(x=>x.id===id?{...x,...patch}:x); scheduleSnap(0);
}
function localDel(table,id){
  State.data[table]=(State.data[table]||[]).filter(x=>x.id!==id); scheduleSnap(0);
}
async function queue(op){
  op.at=Date.now();
  op.who=(typeof State!=="undefined" && State.currentUser && State.currentUser.name) || "";
  await obAdd(op);
  O.pending=await obCount(); if(!isStockOp(op)) O.shown++;
  paint();
  if(O.online) flushSoon(200);
}
function stamp(row){
  try{ const c=cafeId(); if(c && row.cafe_id==null) row.cafe_id=c; }catch(_){}
  return row;
}

/* ---------- the data layer, wrapped ---------- */
let _ins,_upd,_del,_refresh,_fetchTable,_loadAll,_rpc,_uploadFile;

async function insW(table,row,opt){
  if(Array.isArray(row) || !UUID_TABLES.has(table)){
    if(mustQueue()) throw needNet();
    return _ins(table,row);
  }
  const r=stamp({...row}); if(!r.id) r.id=uuid();
  if(!mustQueue()){
    try{ return await _ins(table,r); }
    catch(e){
      // the browser may resend a request on its own when a connection breaks; this id is brand new,
      // so "already exists" means our own row got in: use it, don't save it twice
      if(isDup(e)){ try{ const {data}=await sb.from(table).select("*").eq("id",r.id).maybeSingle(); if(data) return data; }catch(_){} return {created_at:new Date().toISOString(), ...r}; }
      if(!isNetErr(e)) throw e; setOnline(false);        // maybe saved, maybe not: the same id makes sending it again safe
    }
  }
  const local={created_at:new Date().toISOString(), ...r};
  await queue({k:"ins", table, row:r});
  localIns(table, local);
  return local;
}
async function updW(table,id,row,opt){
  let ambiguous=false;
  if(!mustQueue()){
    try{ return await _upd(table,id,row); }
    catch(e){ if(!isNetErr(e)) throw e; setOnline(false); ambiguous=true; }
  }
  const cur=(State.data[table]||[]).find(x=>x.id===id);
  const op={k:"upd", table, id, row:{...row}};
  if(table==="ingredients" && row.stock_qty!=null && !(opt && opt.absolute) && cur && cur.stock_qty!=null){
    op.stockDelta=Number(row.stock_qty)-Number(cur.stock_qty);
    op.stockTarget=Number(row.stock_qty);
    op.ambiguous=ambiguous;
    delete op.row.stock_qty;
  }
  await queue(op);
  localUpd(table,id,row);
  return {...(cur||{id}), ...row};
}
async function delW(table,id){
  if(!mustQueue()){
    try{ return await _del(table,id); }
    catch(e){ if(!isNetErr(e)) throw e; setOnline(false); }
  }
  await queue({k:"del", table, id});
  localDel(table,id);
}
async function fetchTableW(t){
  if(!O.online || O.pending>0 || O.sending) return {data:State.data[t]||[], error:null};
  const r=await _fetchTable(t);
  if(r && r.error && isNetErr(r.error)){ setOnline(false); return {data:State.data[t]||[], error:null}; }
  if(r && !r.error) scheduleSnap();
  return r;
}
async function refreshW(t){
  if(mustQueue()){ if(O.online && !O.needLogin) flushSoon(200); return; }
  return _refresh(t);
}
async function loadAllW(){
  if(mustQueue()){
    if(await restoreSnap()){ if(O.online) flushSoon(300); return; }
  }
  const before=O.fails;
  await _loadAll();
  if(O.fails>before && !O.online){ await restoreSnap(); return; }   // the connection dropped while loading
  scheduleSnap(0);
}

/* settings: offline, only the parts that changed are sent later and laid over the newest copy,
   so another phone's changes are not wiped (money log entries are merged one by one) */
async function saveSettingsW(patch){
  const cur=State.data.settings||{};
  const row={...cur,...patch};
  let c=null; try{ c=cafeId(); }catch(_){}
  if(c){ row.cafe_id=c; if(!cur.cafe_id) delete row.id; } else row.id = cur.id ?? 1;
  if(!mustQueue()){
    const {data,error}=await sb.from("settings").upsert(row).select().single();
    if(!error){ State.data.settings=data; scheduleSnap(); return true; }
    if(!isNetErr(error)){ toast(error.message,"bad"); return false; }
    setOnline(false);
  }
  if(c && !cur.cafe_id){ toast(needNet().message,"bad"); return false; }
  const oc=cur.config||{}, nc=("config" in patch) ? (patch.config||{}) : oc;
  const keys={};
  for(const k of new Set([...Object.keys(oc),...Object.keys(nc)]))
    if(JSON.stringify(oc[k])!==JSON.stringify(nc[k])) keys[k]= nc[k]===undefined ? null : nc[k];
  const top={}; for(const k in patch) if(k!=="config") top[k]=patch[k];
  let ml=null;
  if("money_log" in keys){
    const before=new Map((Array.isArray(oc.money_log)?oc.money_log:[]).map(x=>[x.id,JSON.stringify(x)]));
    const after=Array.isArray(nc.money_log)?nc.money_log:[];
    const afterIds=new Set(after.map(x=>x.id));
    ml={ changed: after.filter(x=>before.get(x.id)!==JSON.stringify(x)), removed:[...before.keys()].filter(id=>!afterIds.has(id)) };
    delete keys.money_log;
  }
  await queue({k:"settings", top, keys, ml});
  State.data.settings={...cur, ...top, config:{...nc}}; scheduleSnap(0);
  return true;
}

async function uploadFileW(file, folder){
  if(!mustQueue()){
    try{ return await _uploadFile(file, folder); }
    catch(e){ if(!isNetErr(e)) throw e; setOnline(false); }
  }
  let c=null; try{ c=cafeId(); }catch(_){}
  const path=`${c||"no-cafe"}/${folder}/${Date.now()}-${String(file.name||"photo").replace(/[^\w.\-]/g,"_")}`;
  const {data}=sb.storage.from(BUCKET).getPublicUrl(path);
  await queue({k:"upload", path, blob:file, type:file.type||""});
  return {url:data.publicUrl, path, offline:true};
}

/* ---------- server functions ---------- */
const rpcKey=(name,args)=> "rpc:"+name+":"+JSON.stringify(args||{});
async function rpcW(name,args){
  if(name==="rpc_login") return loginW(args);
  if(name==="rpc_logout" && !O.online) return {ok:true};
  if(name==="rpc_shift_count" && mustQueue()) return shiftCountOffline(args,false);
  if(name==="rpc_register_move" && mustQueue()) return registerMoveOffline(args,false);
  if(O.online){
    try{
      const d=await _rpc(name,args);
      if(CACHE_RPC.has(name)) kvSet(rpcKey(name,args), {d, at:Date.now()});
      return d;
    }catch(e){
      if(!isNetErr(e)) throw e;
      setOnline(false);
      if(name==="rpc_shift_count") return shiftCountOffline(args,true);
      if(name==="rpc_register_move") return registerMoveOffline(args,true);
    }
  }
  if(CACHE_RPC.has(name)){
    const c=await kvGet(rpcKey(name,args));
    if(c){
      if(name==="rpc_whoami" && c.d && c.d.expires_at && Date.parse(c.d.expires_at) < Date.now()) return {ok:false};
      return c.d;
    }
  }
  throw needNet();
}

/* PIN check offline: after a good online login, a salted hash of the PIN is kept (never the PIN) */
async function pinHash(pin, salt){
  const key=await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", salt, iterations:120000}, key, 256);
  return [...new Uint8Array(bits)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function loginW(args){
  if(O.online){
    try{
      const r=await _rpc("rpc_login",args);
      if(r && r.ok && args && args.p_pin && crypto.subtle){
        const salt=crypto.getRandomValues(new Uint8Array(16));
        kvSet("pin:"+args.p_who, {salt, hash:await pinHash(args.p_pin,salt), res:r, at:Date.now()});
        if(r.token) kvSet(rpcKey("rpc_whoami",{p_token:r.token}), {d:{ok:true, role:r.role, name:r.name, staff_id:r.staff_id, cafe_id:r.cafe_id,
          expires_at:new Date(Date.now()+12*3600e3).toISOString()}, at:Date.now()});
        if(O.needLogin){ O.needLogin=false; paint(); flushSoon(500); }
      }
      return r;
    }catch(e){ if(!isNetErr(e)) throw e; setOnline(false); }
  }
  const rec=await kvGet("pin:"+(args&&args.p_who));
  if(!rec || !crypto.subtle) return {ok:false, error:"No internet. Log in once on this tablet while online, then the PIN works offline too."};
  if(await pinHash(args.p_pin, rec.salt) !== rec.hash) return {ok:false, error:"Wrong PIN"};
  return {...rec.res, offline:true};
}

/* clock-out count offline: worked out on the tablet now, sent to the books later */
async function shiftCountOffline(args, ambiguous){
  const sh=(State.data.shifts||[]).find(s=>s.id===args.p_shift_id);
  let calc={}; try{ calc=(sh && expectedCashForShift(sh))||{}; }catch(_){}
  const expected=r2(calc.expected), counted=r2(args.p_counted), variance=r2(counted-expected);
  let result; try{ result=resultOf(variance); }catch(_){ result= variance===0?"match":variance>0?"over":"short"; }
  await queue({k:"rpc", name:"rpc_shift_count", args:{...args}, ambiguous});
  localUpd("shifts", args.p_shift_id, {opening_cash:calc.opening, opening_source:calc.opening_source, expected_cash:expected, counted_cash:counted, variance, count_result:result});
  return {ok:true, offline:true, opening:calc.opening, opening_source:calc.opening_source, float:calc.opening,
          cash_sales:calc.cash_sales, cash_expenses:calc.cash_expenses, expected, counted, variance, result};
}
async function registerMoveOffline(args, ambiguous){
  const open=(State.data.shifts||[]).filter(s=>!s.time_out).sort((a,b)=>String(b.time_in).localeCompare(String(a.time_in)))[0];
  const row={id:uuid(), kind:args.p_kind, amount:r2(args.p_amount), staff_name:(args.p_who||State.currentUser.name), note:args.p_note||null,
             shift_id:open?open.id:null, business_date:(typeof todayISO==="function"?todayISO():null), status:"active",
             created_by:State.currentUser.name, created_at:new Date().toISOString()};
  await queue({k:"rpc", name:"rpc_register_move", args:{...args}, ambiguous, localId:row.id});
  localIns("register_moves", row);
  return {ok:true, id:row.id, offline:true};
}

/* ---------- sending what was saved ---------- */
let flushT=null;
function flushSoon(ms){ clearTimeout(flushT); flushT=setTimeout(()=>flush(), ms||0); }
async function flush(){
  if(O.sending) return O.sending;
  if(!O.online || O.needLogin) return;
  if(!(await obCount())){ if(O.pending){ O.pending=0; paint(); } return; }
  if(O.sending) return O.sending;
  O.sending=(async()=>{
    let sent=0;
    paint();
    try{
      for(;;){
        const ops=await obAll(); if(!ops.length) break;
        const op=ops[0];
        try{ await sendOp(op); }
        catch(e){
          if(isNetErr(e)){ setOnline(false); break; }
          if(isAuthErr(e)){ O.needLogin=true; break; }
          // the database refused this one for good: keep it aside so the rest still goes through
          await kvSet("failed:"+op.seq, {...op, error:String((e&&e.message)||e), failedAt:Date.now()});
        }
        await obDel(op.seq); sent++;
        O.pending=ops.length-1; if(!isStockOp(op)) O.shown=Math.max(0,O.shown-1); paint();
      }
    }finally{
      O.pending=await obCount(); await countShown();
      O.failed=(await kvKeys()).filter(k=>String(k).startsWith("failed:")).length;
      O.sending=null; paint();
    }
    if(sent && O.pending===0 && O.online){
      O.lastSync=Date.now();
      await afterSync();
    }
  })();
  return O.sending;
}
async function sendOp(op){
  if(op.k==="ins"){
    const {error}=await sb.from(op.table).insert(op.row);
    if(error && !isDup(error)) throw error;     // already there = sent before
    return;
  }
  if(op.k==="upd"){
    const row={...op.row};
    if(op.stockDelta!=null){
      const {data,error}=await sb.from("ingredients").select("stock_qty").eq("id",op.id).maybeSingle();
      if(error) throw error;
      if(!data) return;
      const now=Number(data.stock_qty||0);
      if(!(op.ambiguous && Math.abs(now-op.stockTarget)<1e-9)) row.stock_qty=Math.round((now+op.stockDelta)*1000)/1000;
    }
    if(!Object.keys(row).length) return;
    const {error}=await sb.from(op.table).update(row).eq("id",op.id);
    if(error) throw error;
    return;
  }
  if(op.k==="del"){
    const {error}=await sb.from(op.table).delete().eq("id",op.id);
    if(error) throw error;
    return;
  }
  if(op.k==="upload"){
    const {error}=await sb.storage.from(BUCKET).upload(op.path, op.blob, {upsert:false, contentType:op.type||undefined});
    if(error && !/exist|duplicate|409/i.test(String(error.message||"")+" "+String(error.statusCode||""))) throw error;
    return;
  }
  if(op.k==="settings"){
    let c=null; try{ c=cafeId(); }catch(_){}
    const q=c ? sb.from("settings").select("*").eq("cafe_id",c).order("id").limit(1).maybeSingle()
              : sb.from("settings").select("*").eq("id",1).maybeSingle();
    const {data:cur,error}=await q; if(error) throw error;
    const base=cur||State.data.settings||{};
    const cfg={...(base.config||{})};
    for(const k in op.keys){ if(op.keys[k]===null) delete cfg[k]; else cfg[k]=op.keys[k]; }
    if(op.ml){
      let list=Array.isArray(cfg.money_log)?cfg.money_log.map(x=>({...x})):[];
      const rm=new Set(op.ml.removed||[]);
      list=list.filter(x=>!rm.has(x.id));
      for(const e of op.ml.changed||[]){ const i=list.findIndex(x=>x.id===e.id); if(i>=0) list[i]=e; else list.push(e); }
      cfg.money_log=list;
    }
    const row={...base, ...op.top, config:cfg};
    const {error:e2}=await sb.from("settings").upsert(row);
    if(e2) throw e2;
    return;
  }
  if(op.k==="rpc"){
    const args={...op.args};
    try{ const t=anyTok(); if(t && "p_token" in args) args.p_token=t; }catch(_){}
    if(op.name==="rpc_shift_count" && op.ambiguous){
      const {data}=await sb.from("shifts").select("counted_cash").eq("id",args.p_shift_id).maybeSingle();
      if(data && data.counted_cash!=null) return;
    }
    if(op.name==="rpc_register_move" && op.ambiguous){
      const from=new Date(op.at-5*60e3).toISOString(), to=new Date(op.at+5*60e3).toISOString();
      const {data}=await sb.from("register_moves").select("id").eq("kind",args.p_kind).eq("amount",r2(args.p_amount))
        .gte("created_at",from).lte("created_at",to).limit(1);
      if(data && data.length) return;
    }
    const {error}=await sb.rpc(op.name,args);
    if(error) throw error;
    return;
  }
}
async function afterSync(){
  try{ await _loadAll(); }catch(_){}
  scheduleSnap(0);
  try{
    const busy=document.querySelector("#modalRoot")?.children.length;
    if(!busy && typeof State!=="undefined" && State.section && typeof go==="function" && !document.querySelector("#appView.hide")) go(State.section);
  }catch(_){}
  try{ toast("Back online. Everything saved on this tablet is now sent.","ok"); }catch(_){}
}

/* ---------- the small status pill ---------- */
const ICON_OFF='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M18 18H7a4.6 4.4 0 0 1-1.4-8.6"/><path d="M8.7 5.6A5 5 0 0 1 16.8 8h.2a4.5 4.5 0 0 1 3.4 7.4"/></svg>';
const ICON_SYNC='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/></svg>';
const ICON_WARN='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>';
function css(){
  if(document.getElementById("offlineCss")) return;
  const s=document.createElement("style"); s.id="offlineCss";
  s.textContent=`
  #netPill{position:fixed;left:50%;top:calc(8px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:9998;display:none;align-items:center;gap:8px;
    padding:8px 14px 8px 11px;border-radius:999px;font:600 13.5px/1.2 "Outfit","Hanken Grotesk",system-ui,sans-serif;letter-spacing:.01em;cursor:pointer;
    color:#2b1f18;background:rgba(255,248,238,.86);border:1px solid rgba(60,40,25,.16);box-shadow:0 6px 22px rgba(36,26,21,.16);
    -webkit-backdrop-filter:blur(14px) saturate(1.3);backdrop-filter:blur(14px) saturate(1.3);max-width:calc(100vw - 24px)}
  #netPill.show{display:inline-flex}
  #netPill.off{background:rgba(52,38,30,.9);color:#fbefe1;border-color:rgba(255,255,255,.12)}
  #netPill.warn{background:rgba(255,236,214,.95);color:#7a3412;border-color:rgba(192,96,58,.35)}
  #netPill .dot{width:8px;height:8px;border-radius:50%;background:#e0a33a;flex:none}
  #netPill.off .dot{background:#e8835a}
  #netPill.sync svg{animation:netspin 1.1s linear infinite}
  @keyframes netspin{to{transform:rotate(360deg)}}
  #netPill span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .net-list{margin:10px 0 0;padding:0;list-style:none;max-height:40vh;overflow:auto}
  .net-list li{padding:8px 0;border-top:1px solid var(--line-soft,#eee);font-size:13.5px}
  .net-list .err{color:var(--clay,#c0603a);font-size:12.5px;margin-top:2px}`;
  document.head.append(s);
}
function plural(n,w){ return `${n} ${w}${n===1?"":"s"}`; }
function paint(){
  if(!document.body) return;
  css();
  let p=document.getElementById("netPill");
  if(!p){ p=document.createElement("div"); p.id="netPill"; p.setAttribute("role","status"); p.addEventListener("click",openPanel); document.body.append(p); }
  let cls="", icon="", text="";
  if(!O.online){ cls="off"; icon=ICON_OFF; text= O.shown ? `Offline · ${plural(O.shown,"item")} saved on this tablet` : "Offline · sales are saved on this tablet"; }
  else if(O.needLogin && O.pending){ cls="warn"; icon=ICON_WARN; text=`${plural(O.shown||O.pending,"saved item")} waiting · log in again to send`; }
  else if(O.sending || O.pending){ cls="sync"; icon=ICON_SYNC; text=`Sending ${plural(O.shown||1,"saved item")}`; }
  else if(O.failed){ cls="warn"; icon=ICON_WARN; text=`${plural(O.failed,"item")} couldn't be sent · tap to see`; }
  p.className = cls ? "show "+cls : "";
  p.innerHTML = cls ? icon+`<span>${text}</span>` : "";
}
async function openPanel(){
  if(typeof openModal!=="function") return;
  const ops=await obAll();
  const failedKeys=(await kvKeys()).filter(k=>String(k).startsWith("failed:"));
  const failed=[]; for(const k of failedKeys){ const f=await kvGet(k); if(f) failed.push([k,f]); }
  const label=op=>{
    const when=new Date(op.at).toLocaleTimeString("en-PH",{hour:"numeric",minute:"2-digit"});
    const what = op.k==="ins" ? ({sales:"Sale",expenses:"Expense",shifts:"Clock-in",stock_counts:"Stock count",parked_orders:"Parked order",daily_floats:"Cash float",cash_swaps:"GCash cash-in/out"}[op.table]||("New "+op.table.replace(/_/g," ")))
      : op.k==="upd" ? (op.table==="ingredients"&&op.stockDelta!=null ? "Stock change" : op.table==="shifts"&&op.row&&op.row.time_out ? "Clock-out" : "Change to "+op.table.replace(/_/g," "))
      : op.k==="del" ? "Removed from "+op.table.replace(/_/g," ")
      : op.k==="upload" ? "Photo" : op.k==="settings" ? "Settings / money log"
      : op.name==="rpc_shift_count" ? "Register count at clock-out" : op.name==="rpc_register_move" ? "Change money" : op.name;
    const amt = op.row && (op.row.total ?? op.row.amount);
    return `${when} · ${what}${amt!=null?" · ₱"+Number(amt).toLocaleString("en-PH",{minimumFractionDigits:2,maximumFractionDigits:2}):""}${op.who?" · "+op.who:""}`;
  };
  const body=el("div",{},
    el("p",{class:"muted",style:"margin-top:0"}, !O.online
      ? "The tablet is offline. Keep selling: everything is saved here and sent by itself, in order, once the internet is back. Nothing gets counted twice."
      : O.needLogin ? "The internet is back, but the login on this tablet ran out. Log out and log in again with your PIN, then the saved items go through."
      : O.pending ? "Sending what was saved while offline." : "Everything saved on this tablet has been sent."),
    (()=>{ const vis=ops.filter(op=>!isStockOp(op)), stockN=ops.length-vis.length; if(!ops.length) return null;
      return el("div",{}, el("strong",{},`Waiting to send (${vis.length})`), el("ul",{class:"net-list"}, ...vis.slice(0,60).map(op=>el("li",{},label(op)))),
        stockN ? el("p",{class:"help",style:"margin:6px 0 0"},`Plus ${plural(stockN,"stock change")} from these sales, sent as "minus" amounts so they add up with other phones.`) : null); })(),
    failed.length ? el("div",{style:"margin-top:14px"}, el("strong",{},`Couldn't be sent (${failed.length})`),
      el("p",{class:"help",style:"margin:4px 0 0"},"The database said no to these. Show this to the owner before removing anything."),
      el("ul",{class:"net-list"}, ...failed.map(([k,f])=>el("li",{}, label(f), el("div",{class:"err"},f.error||""))))) : null);
  openModal({title:"Saved on this tablet", body, footer:bk=>[
    failed.length ? el("button",{class:"btn btn-ghost",onclick:async()=>{
      for(const [k,f] of failed){ const {seq,error,failedAt,...op}=f; await obAdd(op); await kvDel(k); }
      O.failed=0; O.pending=await obCount(); await countShown(); paint(); bk.remove(); flushSoon(0); }},"Try those again") : null,
    el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Close"),
    (O.online && ops.length && !O.needLogin) ? el("button",{class:"btn btn-brass",onclick:()=>{ bk.remove(); flushSoon(0); }},"Send now") : null ]});
}

/* ---------- install ---------- */
async function install(){
  if(O.installed) return;
  O.installed=true;
  _ins=window.ins; _upd=window.upd; _del=window.del; _refresh=window.refresh; _fetchTable=window.fetchTable;
  _loadAll=window.loadAll; _rpc=window.rpc; _uploadFile=window.uploadFile;
  const _saveSettings=window.saveSettings;
  if(!_ins || !_rpc || !_loadAll){ console.warn("offline: data layer not found"); return; }
  window.ins=insW; window.upd=updW; window.del=delW; window.refresh=refreshW; window.fetchTable=fetchTableW;
  window.loadAll=loadAllW; window.rpc=rpcW; if(_uploadFile) window.uploadFile=uploadFileW; if(_saveSettings) window.saveSettings=saveSettingsW;
  try{
    O.pending=await obCount(); await countShown();
    O.failed=(await kvKeys()).filter(k=>String(k).startsWith("failed:")).length;
  }catch(_){}
  if(!O.online) startProbe();
  document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="hidden") saveSnap(); else if(O.online && O.pending) flushSoon(300); });
  window.addEventListener("pagehide", ()=>saveSnap());
  setInterval(()=>{ if(O.online && O.pending && !O.sending) flush(); }, 30000);
  paint();
  document.addEventListener("DOMContentLoaded", paint);
}

window.MugnaOffline = { install, flush, status:()=>({...O, sending:!!O.sending}), _O:O,
  goOffline(on){ try{ if(on) localStorage.setItem("mugna_force_offline","1"); else localStorage.removeItem("mugna_force_offline"); }catch(_){} setOnline(!on); } };
})();
