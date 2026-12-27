/* ============================================================
   PARKED ORDERS + TABS (Sell → order tickets, Sales → Tabs). In code a tab is called "debt".
   Parked orders: each one shows how long it has waited. Old ones turn amber, ones from an
   earlier day turn red, and the last person out (or the owner at Count & close) has to decide
   each one before counting: ring it up, put it on Debt, or remove it. Online orders can be kept
   for a later pickup.
   Debt: the order is saved as a sale with payment_status "unpaid". Stock goes down now and the
   books put it under "customers owe us" (1100), not cash. It is not in the drawer, the GCash check
   or "Money you can spend" until it's paid. When it's paid, the payment goes in the drawer that is
   open now (or is marked "not in a drawer" when nobody holds the register), and the books record
   the cash or GCash coming in on that day. No new table: the payment day/method/who is kept in the
   sale's note as "[Debt paid YYYY-MM-DD Cash by Name]".
   Loaded before the main script: only declares functions, uses the app's helpers at run time.
   ============================================================ */
const DEBT_PAID_RE = /\[(?:Debt|Tab) paid (\d{4}-\d{2}-\d{2}) (Cash|GCash|Split) by ([^\]]*?)(, not in a drawer)?\]/;
// a tab closed without money: "[Tab closed YYYY-MM-DD free|never paid by Name: reason]"
const TAB_CLOSED_RE = /\[Tab closed (\d{4}-\d{2}-\d{2}) (free|never paid) by ([^:\]]*?)(?:: ([^\]]*))?\]/;
function tabClosedInfo(s){ const m=TAB_CLOSED_RE.exec((s&&s.note)||""); return m ? {day:m[1], how:m[2], by:m[3], why:m[4]||""} : null; }
const PARK_KEPT = new Set();          // online orders kept for a later pickup at tonight's close (this device, this session)
const PARK_OLD_MIN = 120;             // a parked order older than this many minutes turns amber

function dIco(n){ return window.DrawnIcons ? DrawnIcons.icon(n) : document.createTextNode(""); }
const isDebt = s => s && (s.status||"completed")!=="cancelled" && String(s.payment_status||"paid").toLowerCase()==="unpaid";
function debtList(){ return (State.data.sales||[]).filter(isDebt).sort((a,b)=>new Date(a.sold_at||a.created_at)-new Date(b.sold_at||b.created_at)); }
function debtTotal(){ return Math.round(debtList().reduce((a,s)=>a+Number(s.total||0),0)*100)/100; }
function debtWho(s){ return String(s.customer_name||"").trim() || "No name"; }
function debtPaidInfo(s){ const m=DEBT_PAID_RE.exec((s&&s.note)||""); return m ? {day:m[1], method:m[2], by:m[3], offDrawer:!!m[4]} : null; }
// the day the money came in: the payment day for a debt paid later, otherwise the sale's day
function debtPayDay(s){ const i=debtPaidInfo(s); return i ? i.day : saleDay(s); }
const isOffDrawerPaid = s => !!(debtPaidInfo(s)||{}).offDrawer;
// business day of a moment: before noon still counts as the night before (same rule as the owner shift)
function bizDayOf(t){ const d=new Date(t); if(d.getHours()<12) d.setDate(d.getDate()-1); return localISO(d); }
function agoText(t){
  const m=Math.max(0, Math.round((Date.now()-new Date(t))/6e4));
  if(m<1) return "just now"; if(m<60) return `${m} min`;
  const h=Math.floor(m/60); if(h<24) return `${h} hr${h>1?"s":""}${m%60&&h<3?` ${m%60} min`:""}`;
  const d=Math.floor(h/24); return `${d} day${d>1?"s":""}`;
}
function parkAgeLevel(p){
  if(!p.created_at) return "";
  if(bizDayOf(p.created_at) < bizDayOf(Date.now())) return "old";
  return (Date.now()-new Date(p.created_at))/6e4 > PARK_OLD_MIN ? "wait" : "";
}
function cleanParkNote(n){ return typeof pkCleanNote==="function" ? pkCleanNote(n) : String(n||"").replace(/\s*\(Parked by [^)]*\)/g,"").trim(); }
function parkedItemsText(p){ return (p.items||[]).map(i=>`${i.qty}× ${i.name}`).join(", "); }

/* ---------- Sell: the parked strip ---------- */
function drawParkedStrip(wrap, rows){
  const old=rows.filter(p=>parkAgeLevel(p)==="old");
  wrap.append(el("div",{class:"help",style:"margin:10px 0 6px"},"Parked orders · tap a name to ring it up"));
  if(old.length) wrap.append(el("div",{class:"park-warn"}, dIco("alert-triangle"),
    el("span",{}, `${old.length} parked order${old.length>1?"s are":" is"} from an earlier day. Ring ${old.length>1?"them":"it"} up, put ${old.length>1?"them":"it"} on a tab, or remove ${old.length>1?"them":"it"}.`)));
  const strip=el("div",{class:"kbar"});
  rows.forEach(p=>{
    const lvl=parkAgeLevel(p);
    strip.append(el("div",{class:"chip park-chip"+(lvl?" "+lvl:""),title:parkedItemsText(p)},
      el("span",{onclick:canWrite()?()=>resumeParked(p):null,style:canWrite()?"cursor:pointer":""},
        el("b",{},p.label||"Order"), ` · ${peso(parkedTotal(p))}`, p.created_at?el("span",{class:"park-age"}, dIco("clock"), agoText(p.created_at)):null),
      canWrite()?el("button",{class:"btn btn-ghost btn-sm park-debt",title:"Put on a tab: stock goes down, paid later",onclick:()=>debtFromParked(p)},"Tab"):null,
      canWrite()?el("button",{class:"iconbtn",style:"padding:1px 6px",title:"Remove",onclick:()=>confirmDel(p.label||"this parked order",async()=>{await del("parked_orders",p.id);await refresh("parked_orders");refreshParked();})},"✕"):null));
  });
  wrap.append(strip);
}
function refreshParked(){ const pw=$("#parkedWrap"); if(pw) drawParked(pw); if(typeof flagsChanged==="function") try{ flagsChanged(); }catch(_){} }

/* ---------- Sell: the Debt strip under the parked orders ---------- */
function drawDebtStrip(wrap){
  const list=debtList(); if(!list.length) return;
  const people=debtByPerson(list);
  const box=el("div",{class:"debt-strip"});
  box.append(el("div",{class:"debt-head"}, dIco("notebook"),
    el("strong",{}, `Tabs · ${people.length} ${people.length===1?"person owes":"people owe"} ${peso(debtTotal())}`),
    el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("debt")},"Open Tabs")));
  const chips=el("div",{class:"kbar"});
  people.slice(0,8).forEach(g=>chips.append(el("button",{class:"chip debt-chip",type:"button",title:"Mark paid",onclick:()=>openSettleDebt(g.rows)},
    el("b",{},g.name), ` · ${peso(g.total)}`, el("span",{class:"park-age"}, agoText(g.oldest)))));
  if(people.length>8) chips.append(el("button",{class:"chip",type:"button",onclick:()=>openSection("debt")},`+${people.length-8} more`));
  box.append(chips); wrap.append(box);
}
function debtByPerson(list){
  const m=new Map();
  list.forEach(s=>{ const name=debtWho(s), k=name.toLowerCase();
    if(!m.has(k)) m.set(k,{name, rows:[], total:0, oldest:s.sold_at||s.created_at});
    const g=m.get(k); g.rows.push(s); g.total=Math.round((g.total+Number(s.total||0))*100)/100; });
  return [...m.values()].sort((a,b)=>new Date(a.oldest)-new Date(b.oldest));
}

/* ---------- Putting an order on Debt ---------- */
function askDebtName(prefill, next, withKeep){
  const names=[...new Set(debtList().map(debtWho).filter(n=>n!=="No name"))];
  const dl=el("datalist",{id:"debtNames"}, ...names.map(n=>el("option",{value:n})));
  const inp=el("input",{class:"input big-input",placeholder:"Name, for example Belle",maxLength:40,autocomplete:"off",list:"debtNames",value:prefill||""});
  let back=null;
  const keep=withKeep&&typeof pkKeepBox==="function"?pkKeepBox():null;
  if(keep){ const nm=keep.box.querySelector("input.input"); if(nm) nm.parentNode.remove();
    const lb=keep.box.querySelector("label"); if(lb&&lb.lastChild) lb.lastChild.textContent=" Still making it: keep a ticket on Sell until it's handed over"; }
  const ok=()=>{ const v=inp.value.trim(); if(v.length<2) return toast("Add a name so you know whose tab it is","bad"); back.remove(); next(v, keep&&keep.get()?{name:v}:null); };
  inp.addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); ok(); } });
  back=openModal({title:"Whose tab is this?", body:el("div",{},
      el("p",{class:"muted",style:"margin-top:0"},"The order goes on their tab. Stock goes down now. It isn't in the register or the GCash count until it's paid."),
      inp, dl, keep?keep.box:null),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Cancel"), el("button",{class:"btn btn-brass",onclick:ok},"Put on tab")]});
  setTimeout(()=>{ inp.focus(); inp.select(); },60);
}
// from the order being rung up
function debtFromCart(){
  if(!Object.keys(CART).length) return;
  askDebtName(CART_NAME, async name=>{ CART_NAME=name; await completeSale({unpaid:true, debt:true}); refreshParked(); });
}
// from a parked order: it becomes a Debt sale (stock goes down now) and leaves the parked list
async function debtFromParked(p, after){
  if(Object.keys(CART).length) return toast("Finish, park or clear the order on screen first","bad");
  if(shiftTag()===null) return toast("Clock in first: tabs are logged on your shift","bad");
  askDebtName(p.customer_name || (p.label&&!/^(Order|Online:|Self-serve:)/.test(p.label)?p.label:String(p.label||"").replace(/^(Online|Self-serve):\s*/,"").replace(/\s*·.*$/,"")), async name=>{
    loadParkedIntoCart(p); CART_NAME=name;
    const items=p.items||[], allMade=items.length&&items.every(li=>(Number(li.made)||0)>=(Number(li.qty)||1));
    // still being made: it stays on Sell as an "On tab" ticket until it's handed over
    await completeSale({unpaid:true, debt:true});   // a tab order leaves the tickets right away (Cel: tabs on tickets get confusing)
    if(Object.keys(CART).length){ clearCart(); drawCart(); return; }   // the sale didn't save: the parked order stays
    try{ await del("parked_orders",p.id); await refresh("parked_orders"); }catch(e){ toast(e.message,"bad"); }
    refreshParked(); if(after) after();
  });
}
function loadParkedIntoCart(p){
  CART={};
  (p.items||[]).forEach((li,idx)=>{
    const mi=State.data.menu.find(m=>m.id===li.menu_id)||State.data.menu.find(m=>m.name===li.name)||{id:li.menu_id,name:li.name,price:li.price};
    const key=`${mi.id}_${Date.now()}_${idx}`;
    CART[key]={key,item:mi,qty:li.qty,addons:(li.addons||[]).map(a=>a.id).filter(id=>addonById(id)),...(Number(li.made)>0?{made:Number(li.made)}:{})};
  });
  CART_DISC=Number(p.discount||0); CART_TIP=Number(p.tip||0); CART_PAY=p.payment_method||"Cash"; CART_NOTE=cleanParkNote(p.note);
  CART_NAME=p.customer_name||(p.label&&p.label!=="Order"?p.label:"");
}

/* ---------- Paying a debt ---------- */
// rows: one sale or several (one person's debts, paid together)
function openSettleDebt(rows){
  rows=(Array.isArray(rows)?rows:[rows]).filter(isDebt); if(!rows.length) return;
  const reg=registerShift();
  if(!reg && !isOwner()) return toast("Clock in first: the payment goes in your drawer","bad");
  const total=Math.round(rows.reduce((a,s)=>a+Number(s.total||0),0)*100)/100;
  let method="Cash";
  const methods=el("div",{class:"pay-grid two"});
  const gBox=el("div",{class:"hide"});
  const gRef=el("input",{class:"input",placeholder:"Ref no. on the customer's GCash receipt (optional)",inputmode:"numeric",maxLength:13});
  gBox.append(field("GCash ref no.",gRef));
  const drawM=()=>{ methods.innerHTML="";
    [["Cash","cash","Cash"],["GCash","device-mobile","GCash"]].forEach(([v,ic,l])=>methods.append(el("button",{class:"chip"+(method===v?" on":""),type:"button",onclick:()=>{method=v; drawM();}}, dIco(ic), l)));
    gBox.classList.toggle("hide", method!=="GCash"); };
  drawM();
  const list=el("div",{class:"debt-rows"}, ...rows.map(s=>el("div",{class:"debt-row"},
    el("div",{}, el("b",{}, debtWho(s)), el("div",{class:"muted",style:"font-size:13px"}, `${(s.items||[]).map(itemLabel).join(", ")} · ${fmtDate(s.sold_at||s.created_at)} (${agoText(s.sold_at||s.created_at)} ago)`)),
    el("span",{class:"mono"},peso(s.total)))));
  const where = reg ? `It goes in ${reg.name}'s drawer count now.` : "Nobody is clocked in, so this money won't be part of a drawer count. It still goes in the books today.";
  openModal({title:rows.length>1?`${debtWho(rows[0])} pays ${peso(total)}`:`Mark paid · ${peso(total)}`, body:el("div",{},
      list, field("Paid with",methods), gBox,
      el("p",{class:"help"}, `${where} The sale stays on the day it was ordered.`)),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Cancel"),
      el("button",{class:"btn btn-brass",onclick:async ev=>{
        ev.target.disabled=true;
        try{
          for(const s of rows) await settleOne(s, method, (gRef.value||"").replace(/\D/g,"").slice(-6));
          await refresh("sales"); bk.remove();
          toast(`${peso(total)} paid by ${method}${method==="GCash"?" · check it came in":""}`,"ok");
          if(State.section==="debt") go("debt"); else { if(typeof drawSalesTable==="function") drawSalesTable(); refreshParked(); }
        }catch(e){ ev.target.disabled=false; toast(e.message||"Couldn't save the payment","bad"); try{ await refresh("sales"); }catch(_){} }
      }},`Paid ${peso(total)}`)]});
}
async function settleOne(s, method, ref){
  const reg=registerShift(), by=State.currentUser&&State.currentUser.name||"POS";
  // 1. if they pay another way than the order said, change it while it is still on Debt (the books just re-file the debt)
  if((s.payment_method||"Cash")!==method) await upd("sales",s.id,{payment_method:method, gcash_amount:null});
  // 2. then mark it paid: the books record the money coming in today
  const patch={payment_status:"paid", business_date:saleDay(s),
    note:`${s.note||""} [Tab paid ${todayISO()} ${method} by ${by}${reg?"":", not in a drawer"}]`.trim()};
  if(reg && reg.id!==s.shift_id) patch.shift_id=reg.id;            // cash lands in the drawer that's open now
  if(method==="GCash" && ref && State.v>=14) patch.gcash_ref=ref;
  await upd("sales",s.id,patch);
}

/* ---------- Closing a tab without money (forgotten or given away) ---------- */
// Owner only (staff need the owner's PIN, like cancelling a sale). Stock already went down and stays down.
// The sale stays on the day it was ordered; the whole amount becomes a discount, so it adds ₱0 to sales,
// nothing to the drawer or GCash, and leaves the Tabs list.
function closeTab(rows){
  rows=(Array.isArray(rows)?rows:[rows]).filter(isDebt); if(!rows.length) return;
  const open=approver=>openCloseTabModal(rows, approver);
  if(isOwner()) return open(State.currentUser.name);
  promptPIN(async tok=>{ if(tok){ try{ await rpc("rpc_logout",{p_token:tok}); }catch(_){} } open("Owner"); },
    {title:"Owner approval needed", sub:"Closing a tab without payment needs the owner's PIN."});
}
function openCloseTabModal(rows, approver){
  const total=Math.round(rows.reduce((a,s)=>a+Number(s.total||0),0)*100)/100;
  let how="never paid", okBtn=null;
  const pick=el("div",{class:"pay-grid two"});
  const help=el("p",{class:"help"});
  const why=el("input",{class:"input",placeholder:"Reason, e.g. forgotten, nobody remembers who",maxLength:80});
  const draw=()=>{ pick.innerHTML="";
    [["never paid","circle-x","Never paid"],["free","gift","Free"]].forEach(([v,ic,l])=>pick.append(el("button",{class:"chip"+(how===v?" on":""),type:"button",onclick:()=>{how=v; draw();}}, dIco(ic), l)));
    help.textContent = how==="free"
      ? "Free: it was given away on purpose. It counts like a free drink."
      : "Never paid: the money won't come in, for example a forgotten tab. It's kept as a lost sale.";
    help.append(el("br"), "Either way the stock stays used, nothing goes in the drawer or the GCash count, and it leaves the Tabs list.");
    if(okBtn) okBtn.textContent = how==="free"?"Mark free":"Close as never paid"; };
  draw();
  const list=el("div",{class:"debt-rows"}, ...rows.map(s=>el("div",{class:"debt-row"},
    el("div",{}, el("b",{}, debtWho(s)), el("div",{class:"muted",style:"font-size:13px"}, `${(s.items||[]).map(itemLabel).join(", ")} · ${fmtDate(s.sold_at||s.created_at)}`)),
    el("span",{class:"mono"},peso(s.total)))));
  openModal({title:`Close without payment · ${peso(total)}`, body:el("div",{}, list, field("How",pick), field("Reason",why), help,
      el("p",{class:"muted",style:"font-size:12.5px"},`Approved by ${approver}`)),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Back"),
      okBtn=el("button",{class:"btn btn-danger",onclick:async ev=>{
        const r=why.value.trim(); if(r.length<3) return toast("Add a reason","bad");
        ev.target.disabled=true;
        try{
          for(const s of rows) await closeTabOne(s, how, r, approver);
          await refresh("sales"); bk.remove();
          toast(how==="free"?`${peso(total)} marked free`:`${peso(total)} closed as never paid`,"ok");
          if(State.section==="debt") go("debt"); else { if(typeof drawSalesTable==="function") drawSalesTable(); refreshParked(); }
        }catch(e){ ev.target.disabled=false; toast(e.message||"Couldn't close the tab","bad"); try{ await refresh("sales"); }catch(_){} }
      }}, how==="free"?"Mark free":"Close as never paid")]});
}
async function closeTabOne(s, how, why, approver){
  const by=State.currentUser&&State.currentUser.name||"POS";
  const sub=Number(s.subtotal!=null?s.subtotal:(Number(s.total||0)+Number(s.discount||0)-Number(s.tip||0)));
  const who=approver&&approver!==by?`${by}, approved by ${approver}`:by;
  await upd("sales",s.id,{payment_status:"paid", payment_method:"Free", discount:Math.round(sub*100)/100, tip:0, total:0, gcash_amount:null,
    business_date:saleDay(s),
    note:`${s.note||""} [Tab closed ${todayISO()} ${how} by ${who.replace(/[:\]]/g,"")}: ${why.replace(/[\]]/g,"")} (was ${peso(s.total)})]`.trim()});
}

/* ---------- Closing: decide every parked order before counting ---------- */
// resolves true when nothing is left (or only online orders kept for a later pickup), false when cancelled
function parkedGate(title){
  const left=()=>(State.data.parked_orders||[]).filter(p=>!PARK_KEPT.has(p.id) && !(typeof isTabTicket==="function" && isTabTicket(p)));
  return new Promise(async resolve=>{
    try{ await refresh("parked_orders"); }catch(_){}
    if(!left().length) return resolve(true);
    let done=false; const finish=v=>{ if(done) return; done=true; try{ obs.disconnect(); }catch(_){} if(bk.isConnected) bk.remove(); resolve(v); };
    const body=el("div",{});
    const go_=el("button",{class:"btn btn-brass"},"Continue");
    go_.onclick=()=>{ if(left().length) return toast("Decide each order ticket first","bad"); finish(true); };
    const draw=()=>{
      const rows=left(); body.innerHTML="";
      body.append(el("p",{class:"muted",style:"margin-top:0"}, rows.length
        ? "These order tickets are still open. Decide each one before closing, so nothing sits there overnight."
        : "All order tickets are cleared."));
      rows.forEach(p=>{
        if(typeof isPaidTicket==="function" && isPaidTicket(p)){
          const onTab=typeof isTabTicket==="function" && isTabTicket(p);
          body.append(el("div",{class:"gate-row"},
            el("div",{class:"gate-txt"}, el("b",{},p.label||"Order"), el("span",{class:"muted"}, onTab?" · on their tab":" · paid"),
              el("div",{class:"muted",style:"font-size:13px"}, `${parkedItemsText(p)} · already in the sales, only the ticket is left`)),
            el("div",{class:"kbar"},
              el("button",{class:"btn btn-ghost btn-sm",onclick:async()=>{ try{ await del("parked_orders",p.id); await refresh("parked_orders"); refreshParked(); draw(); }catch(e){ toast(e.message,"bad"); } }},"Handed over"))));
          return;
        }
        const online=typeof isOnlineOrder==="function" && isOnlineOrder(p), lvl=parkAgeLevel(p);
        body.append(el("div",{class:"gate-row"+(lvl?" "+lvl:"")},
          el("div",{class:"gate-txt"}, el("b",{},p.label||"Order"), el("span",{class:"mono"}," · "+peso(parkedTotal(p))),
            el("div",{class:"muted",style:"font-size:13px"}, `${parkedItemsText(p)}${p.created_at?` · parked ${agoText(p.created_at)} ago`:""}`)),
          el("div",{class:"kbar"},
            el("button",{class:"btn btn-ghost btn-sm",onclick:()=>{ finish(false); resumeParked(p); if(State.section!=="pos") go("pos"); }},"Ring up"),
            el("button",{class:"btn btn-ghost btn-sm",onclick:()=>debtFromParked(p, draw)},"Tab"),
            online?el("button",{class:"btn btn-ghost btn-sm",title:"The customer picks it up later",onclick:()=>{ PARK_KEPT.add(p.id); draw(); }},"Keep for pickup"):null,
            el("button",{class:"btn btn-ghost btn-sm",onclick:()=>confirmDel(p.label||"this parked order",async()=>{ await del("parked_orders",p.id); await refresh("parked_orders"); refreshParked(); draw(); })},"Remove"))));
      });
      go_.disabled=!!rows.length;
    };
    const bk=openModal({title:title||"Clear the order tickets first", body, footer:b=>[el("button",{class:"btn btn-ghost",onclick:()=>finish(false)},"Cancel"), go_]});
    const obs=new MutationObserver(()=>{ if(!bk.isConnected) finish(false); });
    obs.observe($("#modalRoot"),{childList:true});
    draw();
  });
}

/* ---------- Red flags ---------- */
function debtFlags(add){
  const stale=(State.data.parked_orders||[]).filter(p=>parkAgeLevel(p) && !(typeof isPaidTicket==="function" && isPaidTicket(p)));
  if(stale.length) add(stale.some(p=>parkAgeLevel(p)==="old")?"bad":"warn", `${stale.length} parked order${stale.length>1?"s":""} waiting`,
    stale.slice(0,3).map(p=>`${p.label||"Order"} · ${agoText(p.created_at)}`).join(" · "),
    el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("pos")},"Open Sell"));
  const list=debtList();
  if(list.length){ const people=debtByPerson(list);
    add("info",`Tabs: ${peso(debtTotal())} still to collect`, `${people.length} ${people.length===1?"person":"people"} · oldest ${people[0].name}, ${agoText(people[0].oldest)}`,
      el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("debt")},"Open Tabs")); }
}

/* ---------- Sales → Debt page ---------- */
let DEBT_SHOW_PAID=30;
function renderDebt(root){
  root.append(topbar("Tabs","Orders taken now and paid later"));
  const list=debtList(), people=debtByPerson(list);
  const oldest=people[0];
  root.append(el("div",{class:"grid cols-3 kpis"},
    kpiCard("Still to collect", peso(debtTotal())),
    kpiCard("People with a tab", String(people.length)),
    kpiCard("Oldest", oldest?oldest.name:"None", "", oldest?`${agoText(oldest.oldest)} ago`:"")));
  root.append(el("p",{class:"help"},"Stock already went down for these orders. The money isn't in the register, the GCash count or \"Money you can spend\" until it's paid. When it's paid, it goes in the drawer that's open then."));
  const card=el("div",{class:"card",style:"margin-top:12px"});
  if(!people.length) card.append(el("div",{class:"empty"},"No open tabs right now."));
  people.forEach(g=>{
    card.append(el("div",{class:"debt-person"},
      el("div",{class:"debt-person-head"}, el("strong",{},g.name), el("span",{class:"muted"},` · ${g.rows.length} order${g.rows.length>1?"s":""} · oldest ${agoText(g.oldest)}`),
        el("span",{class:"mono",style:"margin-left:auto;font-weight:700"},peso(g.total)),
        canWrite()?el("button",{class:"btn btn-brass btn-sm",onclick:()=>openSettleDebt(g.rows)},g.rows.length>1?"Paid all":"Paid"):null,
        canWrite()?el("button",{class:"btn btn-ghost btn-sm",title:"Free or never paid: owner only",onclick:()=>closeTab(g.rows)},"Close without payment"):null),
      ...g.rows.map(s=>el("div",{class:"debt-line"},
        el("span",{class:"muted"},new Date(s.sold_at||s.created_at).toLocaleString("en-PH",{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})),
        el("span",{},(s.items||[]).map(itemLabel).join(", "), s.staff_name?el("span",{class:"muted"},` · by ${s.staff_name}`):null),
        el("span",{class:"mono"},peso(s.total)),
        g.rows.length>1&&canWrite()?el("span",{class:"kbar"}, el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSettleDebt(s)},"Paid"), el("button",{class:"btn btn-ghost btn-sm",title:"Free or never paid",onclick:()=>closeTab(s)},"Close")):el("span",{})))));
  });
  root.append(card);
  // paid lately
  const since=localISO(new Date(Date.now()-DEBT_SHOW_PAID*864e5));
  const paid=(State.data.sales||[]).filter(s=>{ const i=debtPaidInfo(s); return i && i.day>=since && (s.status||"completed")!=="cancelled"; })
    .sort((a,b)=>debtPaidInfo(b).day.localeCompare(debtPaidInfo(a).day));
  const pc=el("div",{class:"card",style:"margin-top:14px"}, el("h3",{style:"margin-top:0"},`Paid in the last ${DEBT_SHOW_PAID} days`));
  if(!paid.length) pc.append(el("div",{class:"empty"},"No tabs paid yet."));
  else pc.append(el("div",{class:"tbl-wrap"}, el("table",{},
    el("thead",{},el("tr",{},el("th",{},"Paid"),el("th",{},"Who"),el("th",{},"Ordered"),el("th",{},"How"),el("th",{class:"num"},"Amount"))),
    el("tbody",{},...paid.map(s=>{ const i=debtPaidInfo(s); return el("tr",{},
      el("td",{},fmtDate(i.day+"T12:00:00")), el("td",{},debtWho(s)), el("td",{class:"muted"},fmtDate(s.sold_at||s.created_at)),
      el("td",{},`${i.method} · ${i.by}${i.offDrawer?" · not in a drawer":""}`), el("td",{class:"num mono"},peso(s.total))); })))));
  root.append(pc);
  const closed=(State.data.sales||[]).filter(s=>{ const i=tabClosedInfo(s); return i && i.day>=since && (s.status||"completed")!=="cancelled"; })
    .sort((a,b)=>tabClosedInfo(b).day.localeCompare(tabClosedInfo(a).day));
  if(closed.length){
    const cc=el("div",{class:"card",style:"margin-top:14px"}, el("h3",{style:"margin-top:0"},`Closed without payment in the last ${DEBT_SHOW_PAID} days`));
    cc.append(el("div",{class:"tbl-wrap"}, el("table",{},
      el("thead",{},el("tr",{},el("th",{},"Closed"),el("th",{},"Who"),el("th",{},"Ordered"),el("th",{},"How"),el("th",{},"Reason"))),
      el("tbody",{},...closed.map(s=>{ const i=tabClosedInfo(s); return el("tr",{},
        el("td",{},fmtDate(i.day+"T12:00:00")), el("td",{},debtWho(s)), el("td",{class:"muted"},fmtDate(s.sold_at||s.created_at)),
        el("td",{},`${i.how==="free"?"Free":"Never paid"} · ${i.by}`), el("td",{class:"muted"},i.why)); })))));
    root.append(cc);
  }
}
