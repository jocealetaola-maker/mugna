/* ============================================================
   SAFE (Dec 2026): cash kept at the café outside the register.
   Cel: "when we take out money from register but we didn't spend it yet just for safe keeping".
   Only owners move money in and out (Cel). From the Safe an owner can also pay for something
   (an expense with "Paid from: Safe") or cash out (an owner withdrawal from the Safe).
   In the books the Safe is its own cash account, 1005 "Cash Safe", next to the register (1000).
   Money in the Safe is still Mugnâ's: it shows under "Money you can spend" in Where the money is.
   Moving cash between the register and the Safe is not a sale, an expense or money taken home.
   During a shift the drawer count follows it: cash put in the Safe leaves the drawer, cash brought
   back goes in. At closing, "Kept in the café safe" logs a move into the Safe; staff closings wait for
   an owner to tap "Put in the books", like the owner and bank moves already do.
   Needs migrations/safe.sql on the server. Loaded before the main script: only declares functions.
   ============================================================ */
const SAFE_CODE = "1005";
const SAFE = { bal:null, rows:null, need_db:false };
const isSafeMove = x => x && ["move","owner_took"].includes(x.kind) && (x.from==="Safe" || x.to==="Safe");

function safeIco(n){ return window.DrawnIcons ? DrawnIcons.icon(n) : document.createTextNode(""); }
function safeReady(){ return !!(State.acct.installed && State.acct.start_date); }
/* owners only; asks for the owner PIN once if this device isn't signed in to the books */
function safeAsOwner(fn){
  if(!safeReady()) return toast("Switch on the books first (Money → Where the money is)","bad");
  // staff signed in (the café tablet): an owner types the owner PIN each time
  if(!isOwner()) return promptPIN(tok=>{ State.acct.ownerToken=tok; fn(); });
  if(!ownerTok()) return promptPIN(tok=>{ State.acct.ownerToken=tok; fn(); });
  fn();
}
/* on a staff login the owner PIN counts for this one move only */
function safeDropStaffTok(){ if(!isOwner()) State.acct.ownerToken=null; }
const safeWho = () => isOwner() ? State.currentUser.name : `owner PIN on ${State.currentUser.name}'s login`;
/* the Safe's balance from the books, or null when the server doesn't know the Safe yet */
async function safeLoad(){
  const b=await acctCall("rpc_money_books",{p_as_of:todayISO()});
  SAFE.need_db = !(b && Object.prototype.hasOwnProperty.call(b,"safe"));
  SAFE.bal = SAFE.need_db ? null : Math.round(Number(b.safe||0)*100)/100;
  return SAFE.bal;
}

/* register ⇄ Safe. dir "in": register → Safe. dir "back": Safe → register. */
function safeMoveModal(dir, after){
  safeAsOwner(async ()=>{
    try{ await safeLoad(); }catch(e){ safeDropStaffTok(); return toast(e.message,"bad"); }
    if(SAFE.need_db){ safeDropStaffTok(); return toast("The Safe needs a small server update first","bad"); }
    const isIn=dir!=="back";
    const amt=el("input",{class:"input big-input",type:"number",step:"0.01",min:"0",inputmode:"decimal",placeholder:"₱ amount"});
    const note=el("input",{class:"input",placeholder:isIn?"e.g. too much cash in the drawer":"e.g. change for tonight"});
    const sh=registerShift();
    const drawerLine = sh ? `${sh.name}'s drawer count ${isIn?"goes down":"goes up"} by this amount.` : "Nobody is clocked in, so no drawer count changes.";
    openModal({title:isIn?"Put cash in the Safe":"Bring cash back to the register",body:el("div",{},
        el("p",{class:"muted",style:"margin-top:0"}, isIn
          ? "Cash from the register goes into the Safe for safe keeping. Nothing was spent. It's still the café's money."
          : "Cash from the Safe goes back into the register. Nothing was sold."),
        el("div",{class:"safe-now"}, el("span",{},"In the Safe now"), el("b",{class:"mono"},peso(SAFE.bal))),
        field("Amount",amt), field("Note",note,"Optional"),
        el("div",{class:"help"},drawerLine)),
      footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>{ safeDropStaffTok(); bk.remove(); }},"Cancel"),
        el("button",{class:"btn btn-brass",onclick:async ev=>{
          const a=r2m(amt.value); if(!(a>0)) return toast("Enter the amount","bad");
          if(!isIn && a>SAFE.bal+0.004) return toast(`The Safe only has ${peso(SAFE.bal)} in the books`,"bad");
          ev.target.disabled=true;
          const day=sh?shiftDay(sh):todayISO(), who=safeWho();
          const text=note.value.trim()||(isIn?"Put in the Safe":"Back from the Safe");
          try{
            const e=await moneyMoveEntry({kind:"move", from:isIn?"Cash":"Safe", to:isIn?"Safe":"Cash", amount:a, day, shift_id:sh?sh.id:null, note:`${text} (by ${who})`});
            safeDropStaffTok();
            if(e.status!=="booked"){ ev.target.disabled=false; return toast("Couldn't put it in the books: "+(e.book_error||"try again"),"bad"); }
            const ok=await saveMoneyLog(l=>[...l, e]);
            if(!ok){ ev.target.disabled=false; return; }
            bk.remove(); toast(isIn?`${peso(a)} is in the Safe`:`${peso(a)} is back in the register`,"ok");
            after?after():(State.section&&go(State.section));
          }catch(err){ ev.target.disabled=false; toast(err.message,"bad"); }
        }},isIn?"Put in the Safe":"Back to the register")]});
  });
}
/* pay for something with Safe cash: the normal expense form, Paid from Safe (Safe page, owners) */
function safeSpend(){ if(!isOwner()) return toast("Only an owner can pay from the Safe","bad"); safeAsOwner(()=>editExpense(null,{source:"Safe"})); }
/* owner cash out from the Safe: the normal owner withdrawal, taken from the Safe (Safe page, owners) */
function safeCashOut(){ if(!isOwner()) return toast("Only an owner can cash out from the Safe","bad"); safeAsOwner(()=>openOwnerMoneyModal("out",{method:"Safe"})); }

/* ---------- Safe page (Money → Safe) ---------- */
function renderSafe(root){
  root.append(topbar("Safe","Cash kept at the café, outside the register. Still the café's money."));
  if(!isOwner()){ root.append(el("div",{class:"notice"},"The Safe is for the owners.")); return; }
  if(!acctGate(root)) return;
  if(!safeReady()){ root.append(el("div",{class:"notice"},"Switch on the books first (Money → Where the money is).")); return; }
  const card=el("div",{class:"card safe-card"});
  const big=el("div",{class:"safe-big mono"},"…");
  const sub=el("div",{class:"muted"},"");
  const btn=(emo,label,fn,cls)=>el("button",{class:"btn "+(cls||"btn-ghost"),type:"button",onclick:fn},el("span",{class:"safe-bi"},emo)," ",label);
  const re=()=>go("safe");
  card.append(
    el("div",{class:"safe-head"}, el("span",{class:"safe-ico","aria-hidden":"true"},"🔒"), el("div",{}, el("div",{class:"eyebrow"},"In the Safe"), big, sub)),
    el("div",{class:"safe-btns"},
      btn("💵","Put cash in",()=>safeMoveModal("in",re),"btn-brass"),
      btn("🔁","Back to the register",()=>safeMoveModal("back",re))),
    el("div",{class:"safe-btns"},
      btn("🧾","Pay for something",safeSpend),
      btn("👛","Owner cash out",safeCashOut),
      btn("🔢","Count the Safe",()=>safeAsOwner(()=>countMoneyModal({},re)))),
    el("p",{class:"muted",style:"margin:12px 0 0;font-size:13px"},"Moving cash between the register and the Safe is not a sale, not an expense and not money taken home. The Safe shows under Money you can spend in Where the money is."));
  root.append(card);
  const waitBox=moneyWaitingCard(re); if(waitBox) root.append(waitBox);
  const listBox=el("div",{class:"card"}, el("h3",{style:"margin-top:0"},"Last 30 days"), el("div",{class:"muted"},"Loading…"));
  root.append(listBox);
  if(!ownerTok()){
    big.textContent="—"; sub.textContent="Sign in as owner to see the Safe.";
    listBox.lastChild.replaceWith(el("button",{class:"btn btn-brass",onclick:()=>promptPIN(t=>{ State.acct.ownerToken=t; re(); })},"Sign in as owner"));
    return;
  }
  (async()=>{
    try{ await safeLoad(); }catch(e){ big.textContent="—"; sub.textContent=e.message; return; }
    if(SAFE.need_db){ big.textContent="—"; sub.textContent="The Safe needs a small server update before it can be used.";
      card.querySelectorAll(".safe-btns button").forEach(b=>b.disabled=true); listBox.remove(); return; }
    big.textContent=peso(SAFE.bal);
    sub.textContent = SAFE.bal<-0.004 ? "Below zero in the books. Count the Safe to fix it." : "From the books, as of now.";
    const from=localISO(new Date(Date.now()-30*864e5));
    let data=null; try{ data=await acctCall("rpc_account_ledger",{p_codes:[SAFE_CODE],p_from:from,p_to:todayISO()}); }catch(_){}
    const body=el("div",{});
    const rows=((data&&data.rows)||[]).filter(r=>!(r.status==="void"||r.reversal)).reverse().slice(0,12);
    if(!rows.length) body.append(el("div",{class:"empty"},"Nothing in or out of the Safe yet."));
    rows.forEach(r=>body.append(el("div",{class:"bs-row safe-row"},
      el("span",{style:"flex:1;min-width:0"}, el("b",{},r.desc||TXN_LABEL[r.type]||r.type),
        el("div",{class:"muted",style:"font-size:12.5px"}, `${fmtDate(String(r.date).slice(0,10))}${r.by?` · ${r.by}`:""}`)),
      el("span",{class:"mono "+(Number(r.amount)>=0?"good-text":"bad-text")},(Number(r.amount)>=0?"+":"−")+peso(Math.abs(r.amount))))));
    listBox.lastChild.replaceWith(body);
    listBox.append(el("button",{class:"btn btn-ghost btn-sm",style:"margin-top:10px",onclick:()=>accountLedgerModal([SAFE_CODE],"Safe")},"See every entry"));
  })();
}
/* Home tile for owners */
function safeHomeTile(i){
  const t=dhTile("t-safe","🔒","Safe", SAFE.bal==null?"Cash kept outside the register":`${"₱"+Math.round(SAFE.bal).toLocaleString("en-PH")} in the Safe`, ()=>openSection("safe"),{i});
  if(SAFE.bal==null && ownerTok() && safeReady()) safeLoad().then(()=>{ const s=$(".dh-s",t); if(s && SAFE.bal!=null) s.textContent=`${"₱"+Math.round(SAFE.bal).toLocaleString("en-PH")} in the Safe`; }).catch(()=>{});
  return t;
}
/* look */
(function(){
  if(typeof document==="undefined" || document.getElementById("safe-css")) return;
  const st=document.createElement("style"); st.id="safe-css";
  st.textContent=`.safe-card{margin-bottom:14px;border-left:4px solid var(--brass,#b8955b)}
.safe-head{display:flex;gap:14px;align-items:center;margin-bottom:14px}
.safe-ico{font-size:30px;line-height:1;display:inline-flex;width:52px;height:52px;align-items:center;justify-content:center;border-radius:14px;background:rgba(184,149,91,.14)}
.safe-big{font-size:34px;font-weight:700;line-height:1.1}
.safe-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.safe-btns .btn{flex:1 1 180px;justify-content:center}
.safe-now{display:flex;justify-content:space-between;padding:10px 12px;border-radius:10px;background:rgba(184,149,91,.12);margin-bottom:12px}
.safe-row{gap:10px;align-items:center}
.tag.safe{background:rgba(184,149,91,.18)}`;
  document.head.appendChild(st);
})();

/* ---------- Opening count (Cel, Dec 28): "an alert by start of the day to bryan saying Lorenz counted xx amount
   from previous shift ... compare it with how much money is on the register the next day. It must match right?"
   When the first shift of a business day clocks in, they count the register (blind: the app doesn't show the
   number it expects). The app compares it with what the last closing left in the drawer, plus or minus any
   owner moves in between (Safe, owner took), saves it in the money log, and the owners' phones get the result
   (rpc_count_check → owner reminders). A match is sent once; a difference repeats until someone taps Done. */
function lastClosingEntry(){ return moneyLog().filter(x=>x.kind==="closing").sort((a,b)=>(a.at||"").localeCompare(b.at||"")).pop()||null; }
function cashMovesSince(t0){
  return r2m(moneyLog().filter(x=>["move","owner_took"].includes(x.kind) && !x.closing && x.status!=="dismissed" && (x.at||"")>t0 && (x.from==="Cash"||x.to==="Cash"))
    .reduce((a,x)=>a+(x.to==="Cash"?Number(x.amount||0):0)-(x.from==="Cash"?Number(x.amount||0):0),0));
}
function safeOpeningCount(name, handed){
  try{
    const sh=(State.data.shifts||[]).filter(s=>!s.time_out && s.name===name).pop(); if(!sh) return;
    if((State.data.shifts||[]).some(s=>!s.time_out && s.id!==sh.id)) return;        // someone else already holds the register
    const day=shiftDay(sh), cl=lastClosingEntry();
    if(!cl || !(cl.day<day)) return;                                                   // no closing saved before today
    if(moneyLog().some(x=>x.kind==="opening_count" && x.day===day)) return;             // already counted today
    const left = handed ? r2m(handed.calc.expected) : r2m(cl.float);
    const leftBy = handed ? "The owner shift" : (cl.by||"The last shift");
    const moves = handed ? 0 : cashMovesSince(cl.at||"");
    const amt=el("input",{class:"input big-input",type:"number",step:"0.01",min:"0",inputmode:"decimal",placeholder:"₱ cash in the register"});
    openModal({title:"Count the register before you start",body:el("div",{},
        el("p",{class:"muted",style:"margin-top:0"},"Count all the cash in the drawer now and type the total. The owner gets the count."),
        field("Cash in the register",amt)),
      footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Later"),
        el("button",{class:"btn btn-brass",onclick:async ev=>{
          const v=parseFloat(amt.value); if(isNaN(v)||v<0) return toast("Type the amount you counted","bad");
          ev.target.disabled=true;
          const exp=r2m(left+moves), diff=r2m(v-exp);
          const e={id:newLid(), kind:"opening_count", day, at:new Date().toISOString(), by:State.currentUser.name||name, shift_id:sh.id, status:"done",
                   counted:r2m(v), left, left_by:leftBy, moves, expected:exp, diff, closing_id:cl.id||null};
          let sent=false;
          try{ await rpc("rpc_count_check",{p_token:State.acct.token||ownerTok(),p_day:day,p_left:left,p_counted:r2m(v),p_left_by:leftBy,p_moves:moves}); sent=true; }catch(_){}
          e.sent=sent;
          const ok=await saveMoneyLog(l=>[...l, e]);
          bk.remove();
          toast(Math.abs(diff)<0.01 ? "Count saved. It matches what was left at closing." : "Count saved. It doesn't match what was left at closing, so the owner will check.", Math.abs(diff)<0.01&&ok?"ok":"bad");
        }},"Save count")]});
  }catch(_){}
}
(function(){
  if(typeof document==="undefined" || document.getElementById("pms-css")) return;
  const st=document.createElement("style"); st.id="pms-css";
  st.textContent=`.pms-list{display:flex;flex-direction:column;gap:8px}
.pms-row{display:flex;gap:12px;align-items:center;text-align:left;width:100%;padding:12px 14px;border-radius:14px;border:1px solid rgba(0,0,0,.08);background:rgba(255,255,255,.6);cursor:pointer;font:inherit;color:inherit}
.pms-row:hover{background:rgba(184,149,91,.12)}
.pms-ico{font-size:22px;display:inline-flex;width:36px;justify-content:center}
.pms-t{display:flex;flex-direction:column;gap:2px}`;
  document.head.appendChild(st);
})();
