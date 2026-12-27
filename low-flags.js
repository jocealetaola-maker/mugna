/* ============================================================
   LOW-STOCK FLAGS (Dec 2026)
   Anyone on shift (or an owner) taps "Mark low" on an ingredient. While it is marked,
   drinks whose recipe uses it can't be rung up until someone counts what's on the shelf.
   The count is saved like any stock count (stock_counts + ingredients.stock_qty), which clears the flag.
   Other drinks keep selling. Past sales (logged with an earlier date) are not blocked, since they don't move stock.
   Stored in settings.config: low_flags [{ing, by, at}] and low_flag_log (last 80: flagged, counted, unmarked).
   No database change.
   ============================================================ */
const LF = { sig:"" };
function lfList(){ const l=cfg().low_flags; return Array.isArray(l)?l:[]; }
function lfLog(){ const l=cfg().low_flag_log; return Array.isArray(l)?l:[]; }
function lfIdSet(){ return new Set(lfList().map(f=>f.ing)); }
function lfIng(id){ return (State.data.ingredients||[]).find(i=>i.id===id); }
function lfName(id){ const i=lfIng(id); return i?i.name:"An item"; }
function lfFlagOf(id){ return lfList().find(f=>f.ing===id)||null; }
function lfNames(ids){ const n=ids.map(lfName); return n.length<=1?n.join(""):n.slice(0,-1).join(", ")+" and "+n[n.length-1]; }
function lfSigOf(list){ return list.map(f=>f.ing).sort().join(","); }

/* fetch only the flags from the database (other phones may have changed them) */
async function lfReload(){
  try{
    const q = cafeId() ? sb.from("settings").select("config").eq("cafe_id",cafeId()).order("id").limit(1).maybeSingle()
                       : sb.from("settings").select("config").eq("id",1).maybeSingle();
    const res = await Promise.race([q, new Promise(r=>setTimeout(()=>r({timeout:true}),2500))]);
    if(res && !res.timeout && !res.error && res.data && State.data.settings){
      const c=res.data.config||{};
      State.data.settings.config={...(State.data.settings.config||{}), low_flags:c.low_flags||[], low_flag_log:c.low_flag_log||[]};
    }
  }catch(_){}
  return lfList();
}
/* change the flags: re-read settings first, so nothing another phone saved is lost */
async function lfSave(mutate){
  try{ await reloadSettingsRow(); }catch(_){}
  const flags=lfList().map(x=>({...x})), log=lfLog().map(x=>({...x}));
  mutate(flags, log);
  const ok=await saveSettings({config:{...cfg(), low_flags:flags, low_flag_log:log.slice(-80)}});
  LF.sig=lfSigOf(lfList());
  return ok;
}
const lfWho = ()=> (State.currentUser&&State.currentUser.name)||"Someone";
async function lfMark(id){
  const ok=await lfSave((flags,log)=>{ if(flags.some(f=>f.ing===id)) return;
    const at=new Date().toISOString(); flags.push({ing:id, by:lfWho(), at}); log.push({kind:"flag", ing:id, name:lfName(id), by:lfWho(), at}); });
  if(ok) toast(`${lfName(id)} marked low. Drinks that use it need a count before they can be sold`,"ok");
  return ok;
}
async function lfUnmark(id){
  const ok=await lfSave((flags,log)=>{ const i=flags.findIndex(f=>f.ing===id); if(i<0) return;
    flags.splice(i,1); log.push({kind:"unflag", ing:id, name:lfName(id), by:lfWho(), at:new Date().toISOString()}); });
  if(ok) toast(`${lfName(id)} is no longer marked low`,"ok");
  return ok;
}
/* called after any stock count is saved: counted items stop being low */
async function lfClearCounted(lines){
  const counted=(lines||[]).filter(l=>l && l.ingredient_id && l.counted!=null);
  if(!counted.some(l=>lfIdSet().has(l.ingredient_id))) return true;
  return lfSave((flags,log)=>{ const at=new Date().toISOString();
    counted.forEach(l=>{ const i=flags.findIndex(f=>f.ing===l.ingredient_id); if(i<0) return; flags.splice(i,1);
      log.push({kind:"count", ing:l.ingredient_id, name:l.name||lfName(l.ingredient_id), by:lfWho(), at, counted:l.counted, unit:l.unit||"", expected:l.expected}); }); });
}

/* which marked items a drink (or a cart line, with its add-ons) uses */
function lfIdsForMenu(mi){
  const set=lfIdSet(); if(!set.size||!mi) return [];
  let rec=[]; try{ rec=effectiveRecipe(mi, null); }catch(_){ rec=mi.recipe||[]; }
  return [...new Set(rec.filter(r=>set.has(r.ingredient_id) && Number(r.qty)>0).map(r=>r.ingredient_id))];
}
function lfIdsForItems(items){
  const set=lfIdSet(); if(!set.size) return [];
  const m=ingMap(), out=new Set();
  (items||[]).forEach(li=>{ const mi=(State.data.menu||[]).find(x=>x.id===li.menu_id); if(!mi) return;
    let rec=[]; try{ rec=recipeForLine(mi, li, m); }catch(_){ rec=mi.recipe||[]; }
    rec.forEach(r=>{ if(set.has(r.ingredient_id) && Number(r.qty)>0) out.add(r.ingredient_id); }); });
  return [...out];
}
const lfPastSale = ()=> !!(typeof CART_DATE!=="undefined" && CART_DATE && !isToday(new Date(CART_DATE).toISOString()));

/* before Pay / Save unpaid: fresh flags, then count anything the order needs */
async function lfGuard(next){
  if(lfPastSale()) return next();
  await lfReload();
  const ids=lfIdsForItems(cartToItems());
  if(!ids.length) return next();
  lfCountModal(ids, next, "order");
}
/* tapping a drink on Sell */
function lfTapDrink(it, add){
  const ids=lfPastSale()?[]:lfIdsForMenu(it);
  if(!ids.length) return add();
  lfCountModal(ids, add, "drink", it.name);
}

/* the quick count: one box per marked item, saved as a stock count */
function lfCountModal(ids, after, why, drinkName){
  ids=[...new Set(ids)].filter(id=>lfIng(id));
  if(!ids.length) return after&&after();
  const inputs={};
  const rows=el("div",{class:"lf-rows"});
  ids.forEach(id=>{ const i=lfIng(id), f=lfFlagOf(id), st=i.stock_qty==null?null:Number(i.stock_qty);
    const inp=el("input",{class:"input lf-in",type:"number",min:"0",step:"any",inputmode:"decimal",placeholder:"0","aria-label":"Count of "+i.name}); inputs[id]=inp;
    rows.append(el("div",{class:"lf-row"},
      el("span",{class:"xw-pic sm"}, xwIcon(XW_ING_ICON,i.name)),
      el("div",{class:"lf-n"}, el("b",{},i.name),
        el("small",{}, (f?`Marked low by ${String(f.by||"someone").split(/\s+/)[0]}${f.at?", "+lfWhen(f.at):""}`:"Marked low")+(st==null?"":` · POS says ${fmtQty(st,i.unit)}`))),
      el("label",{class:"lf-q"}, inp, el("span",{class:"lf-u"}, i.unit||"units"))));
  });
  const lead = why==="drink"
    ? `${drinkName||"This drink"} uses ${lfNames(ids)}, which ${ids.length===1?"is":"are"} marked low. Count what's on the shelf now, then it goes in the order.`
    : `This order uses ${lfNames(ids)}, which ${ids.length===1?"is":"are"} marked low. Count what's on the shelf now, then you can charge it.`;
  const body=el("div",{},
    el("p",{class:"lf-lead"}, lead),
    rows,
    el("p",{class:"help",style:"margin-top:10px"},"Count opened packs too. If there's none left, enter 0 and let the customer know."),
    el("div",{class:"muted",style:"margin-top:8px;font-size:13px"},`Counted by: ${lfWho()}`));
  const bk=openModal({title:"Count before you sell", body, footer:bk=>[
    el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Not now"),
    el("button",{class:"btn btn-brass",onclick:async ev=>{
      const vals={}; for(const id of ids){ const v=parseFloat(inputs[id].value); if(isNaN(v)||v<0){ inputs[id].focus(); return toast(`Enter the count for ${lfName(id)}`,"bad"); } vals[id]=v; }
      const b=ev.currentTarget; b.disabled=true; b.textContent="Saving…";
      try{ await lfSaveCount(vals); bk.remove(); toast(ids.length===1?`${lfName(ids[0])} counted. Thanks!`:`${ids.length} items counted. Thanks!`,"ok"); lfAfterChange(); if(after) after(); }
      catch(e){ b.disabled=false; b.textContent="Save count"; toast(e.message||String(e),"bad"); }
    }},"Save count")]});
  bk.classList.add("lf-modal");
  setTimeout(()=>{ const f=inputs[ids[0]]; if(f) f.focus(); },60);
  return bk;
}
function lfWhen(iso){
  const d=new Date(iso), today=new Date().toDateString()===d.toDateString();
  const t=d.toLocaleTimeString("en-PH",{hour:"numeric",minute:"2-digit"});
  return today?t:`${d.toLocaleDateString("en-PH",{month:"short",day:"numeric"})} ${t}`;
}
async function lfSaveCount(vals){
  try{ await refresh("ingredients"); }catch(_){}
  const lines=[];
  Object.keys(vals).forEach(id=>{ const i=lfIng(id); if(!i) return; const c=Math.round(vals[id]*10000)/10000;
    const exp=i.stock_qty==null?null:Number(i.stock_qty), d=Math.round((c-(exp||0))*10000)/10000, cpu=Number(i.cost_per_unit)||0;
    lines.push({ingredient_id:id, name:i.name, unit:i.unit||"", expected:exp, counted:c, diff:d, cost_per_unit:cpu, value_diff:Math.round(d*cpu*100)/100, reason:Math.abs(d)<0.005?null:"unknown"}); });
  const off=lines.filter(l=>l.reason), val=Math.round(off.reduce((a,l)=>a+l.value_diff,0)*100)/100;
  await ins("stock_counts",{count_date:todayISO(), kind:"weekly", counted_by:lfWho(), note:"Low-stock count before a sale",
    lines, items_counted:lines.length, items_off:off.length, value_diff:val});
  const failed=[];
  for(const l of lines){ if(l.expected!=null && Math.abs(l.diff)<0.005) continue;
    try{ await upd("ingredients", l.ingredient_id, {stock_qty:l.counted}); }catch(e){ failed.push(l.name); } }
  await refresh("ingredients");
  try{ if(typeof INV!=="undefined"){ INV.counts=null; INV.loading=null; } if(typeof SC_HISTORY!=="undefined") SC_HISTORY=null; }catch(_){}
  if(failed.length) throw new Error(`Saved the count, but these items didn't update: ${failed.join(", ")}. Try again or edit them in Inventory.`);
  if(!(await lfClearCounted(lines))) throw new Error("Saved the count, but the low mark didn't clear. Try again.");
}

/* "Low items" picker: mark or unmark */
function lfManageModal(){
  const owner=isOwner();
  const q=el("input",{class:"input",placeholder:"Search an ingredient",autocomplete:"off"});
  const list=el("div",{class:"lf-pick"});
  const draw=()=>{ list.innerHTML="";
    const set=lfIdSet(), t=q.value.trim().toLowerCase();
    const all=[...(State.data.ingredients||[])].filter(i=>!t||String(i.name||"").toLowerCase().includes(t))
      .sort((a,b)=>(set.has(b.id)-set.has(a.id)) || String(a.name).localeCompare(String(b.name)));
    if(!all.length) list.append(el("p",{class:"muted"},"No ingredient by that name."));
    all.forEach(i=>{ const on=set.has(i.id), f=on?lfFlagOf(i.id):null, st=i.stock_qty==null?null:Number(i.stock_qty);
      const btn = on
        ? (owner ? el("button",{class:"btn btn-ghost btn-sm",onclick:async ev=>{ ev.currentTarget.disabled=true; await lfUnmark(i.id); draw(); lfAfterChange(); }},"Unmark")
                 : el("span",{class:"lf-on"},"Marked low"))
        : el("button",{class:"btn btn-ghost btn-sm",onclick:async ev=>{ ev.currentTarget.disabled=true; await lfMark(i.id); draw(); lfAfterChange(); }},"🚩 Mark low");
      list.append(el("div",{class:"lf-row"+(on?" is-on":"")},
        el("span",{class:"xw-pic sm"}, xwIcon(XW_ING_ICON,i.name)),
        el("div",{class:"lf-n"}, el("b",{},i.name),
          el("small",{}, on?`Marked by ${String(f.by||"someone").split(/\s+/)[0]}, ${lfWhen(f.at)}`:(st==null?"Not tracked":`POS says ${fmtQty(st,i.unit)}`))),
        btn)); });
  };
  q.addEventListener("input",draw);
  const recent=lfLog().slice(-6).reverse();
  const body=el("div",{},
    el("p",{class:"muted",style:"margin-top:0"},"Mark an item low and the POS asks for a count of it before any drink that uses it can be sold. Other drinks keep selling."),
    q, list,
    owner && recent.length ? el("div",{class:"lf-recent"}, el("h4",{},"Recent"),
      ...recent.map(r=>el("div",{class:"lf-rec"}, el("span",{}, r.kind==="count"?`${r.by} counted ${r.name}: ${fmtQty(r.counted,r.unit)}`:r.kind==="flag"?`${r.by} marked ${r.name} low`:`${r.by} unmarked ${r.name}`), el("small",{class:"muted"}, lfWhen(r.at))))) : null);
  openModal({title:"Low items", body, footer:bk=>[
    lfList().length?el("button",{class:"btn btn-ghost",onclick:()=>{ bk.remove(); lfCountModal(lfList().map(f=>f.ing), null, "order"); }},"Count them now"):null,
    el("button",{class:"btn btn-primary",onclick:()=>bk.remove()},"Done")]});
  draw(); lfReload().then(draw);
  setTimeout(()=>q.focus(),60);
}

/* Sell: the button in the till row and the banner over the drinks */
function lfButton(){
  const n=lfList().length;
  const b=el("button",{class:"btn btn-ghost btn-med lf-btn",type:"button",onclick:lfManageModal},"🚩 Low items");
  if(n) b.append(el("span",{class:"inv-badge"},String(n)));
  return b;
}
function lfBanner(){
  const box=el("div",{id:"lfBanner"}); lfFillBanner(box); return box;
}
function lfFillBanner(box){
  box=box||$("#lfBanner"); if(!box) return; box.innerHTML="";
  const ids=lfList().map(f=>f.ing).filter(id=>lfIng(id)); box.className=ids.length?"lf-banner":"";
  if(!ids.length) return;
  const drinks=(State.data.menu||[]).filter(m=>m.active!==false && lfIdsForMenu(m).length).length;
  box.append(el("span",{class:"lf-b-ico","aria-hidden":"true"},"🚩"),
    el("div",{class:"lf-b-t"}, el("b",{},`Low: ${lfNames(ids)}`),
      el("small",{}, `${drinks} drink${drinks===1?"":"s"} can't be sold until ${ids.length===1?"it's":"they're"} counted. Other drinks sell as usual.`)),
    el("button",{class:"btn btn-brass btn-sm",onclick:()=>lfCountModal(ids, ()=>{ if(State.section==="pos") go("pos"); }, "order")},"Count now"));
}
function lfTileTag(it){ return lfIdsForMenu(it).length ? el("span",{class:"lf-tag"},"Count first") : null; }
/* after a mark, unmark or count: redraw what shows it */
function lfAfterChange(){
  LF.sig=lfSigOf(lfList());
  if(State.section==="pos" && !$(".modal-back")) { go("pos"); return; }
  if(State.section==="invcheck" && !$(".modal-back")) { go("invcheck"); return; }
  lfFillBanner(); const b=$(".lf-btn"); if(b){ const nb=lfButton(); b.replaceWith(nb); }
}
/* Inventory check: what's marked low, at the top */
function lfInvCard(){
  const flags=lfList().filter(f=>lfIng(f.ing));
  const c=el("div",{class:"card inv-card lf-inv"});
  c.append(el("div",{class:"inv-h"}, el("h3",{},"Marked low"),
    el("div",{class:"kbar"},
      flags.length?el("button",{class:"btn btn-brass btn-sm",onclick:()=>lfCountModal(flags.map(f=>f.ing), ()=>go("invcheck"), "order")},`Count ${flags.length===1?"it":"these "+flags.length} now`):null,
      el("button",{class:"btn btn-ghost btn-sm",onclick:lfManageModal},"🚩 Mark items low"))));
  if(!flags.length) c.append(el("p",{class:"muted"},"Nothing is marked low. Tap Mark items low when something is running out, and staff will be asked to count it before they sell drinks that use it."));
  flags.forEach(f=>{ const i=lfIng(f.ing), st=i.stock_qty==null?null:Number(i.stock_qty);
    c.append(el("div",{class:"inv-row"}, el("span",{class:"xw-pic sm"}, xwIcon(XW_ING_ICON,i.name)),
      el("div",{class:"inv-n"}, el("b",{},i.name), el("small",{class:"neg"}, `Marked by ${String(f.by||"someone").split(/\s+/)[0]}, ${lfWhen(f.at)} · ${(State.data.menu||[]).filter(m=>m.active!==false && lfIdsForMenu(m).includes(i.id)).length} drinks wait for a count`)),
      el("span",{class:"inv-q mono"+(st<0?" neg":"")}, st==null?"Not tracked":`POS says ${fmtQty(st,i.unit)}`))); });
  return c;
}

/* other phones: pick up new marks every 30 seconds on Sell and Inventory check */
setInterval(async ()=>{
  if(document.visibilityState!=="visible" || !State.currentUser || !["pos","invcheck"].includes(State.section)) return;
  const before=lfSigOf(lfList()); await lfReload(); const now=lfSigOf(lfList());
  if(now===before) return;
  const busy=$(".modal-back") || (document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName));
  if(busy){ lfFillBanner(); return; }
  lfAfterChange();
}, 30000);

(function(){
  const st=document.createElement("style");
  st.textContent=`
.lf-banner{display:flex;align-items:center;gap:12px;margin:0 0 14px;padding:12px 14px;border-radius:14px;border:1.5px solid var(--clay);background:var(--clay-soft,#fbe9e1);color:var(--bean)}
.lf-banner .lf-b-ico{font-size:22px;color:var(--clay);flex:none}
.lf-banner .lf-b-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.lf-banner .lf-b-t small{color:var(--bean-soft,var(--bean));opacity:.85}
html.glass .lf-banner{background:color-mix(in srgb,var(--clay) 14%,transparent);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.prod .lf-tag{position:absolute;top:8px;right:8px;background:var(--clay);color:#fff;font-size:10.5px;font-weight:700;padding:3px 8px;border-radius:999px;z-index:2}
.prod.lf-blocked{outline:2px dashed var(--clay);outline-offset:-3px}
.prod.lf-blocked .ph,.prod.lf-blocked .pd{opacity:.55}
.lf-btn{position:relative}
.lf-lead{margin-top:0;font-size:14.5px;line-height:1.45}
.lf-rows{display:flex;flex-direction:column}
.lf-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line-soft)}
.lf-row:first-child{border-top:0}
.lf-row .lf-n{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.lf-row .lf-n small{color:var(--bean-soft,var(--bean));opacity:.8;font-size:12px}
.lf-q{display:flex;align-items:center;gap:6px;flex:none}
.lf-q .lf-in{width:96px;font-size:18px;text-align:right}
.lf-q .lf-in::-webkit-outer-spin-button,.lf-q .lf-in::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.lf-q .lf-in{-moz-appearance:textfield}
.lf-q .lf-u{font-size:13px;opacity:.75;min-width:28px}
.lf-pick{max-height:52vh;overflow:auto;margin-top:8px}
.lf-row.is-on b{color:var(--clay)}
.lf-on{font-size:12px;font-weight:700;color:var(--clay)}
.lf-recent{margin-top:12px;border-top:1px solid var(--line);padding-top:8px}
.lf-recent h4{margin:0 0 6px;font-size:13px}
.lf-rec{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:3px 0}
.lf-inv{margin-bottom:14px}
@media (max-width:600px){ .lf-banner{flex-wrap:wrap} .lf-banner .btn{width:100%} .lf-q .lf-in{width:78px} }
`;
  document.head.appendChild(st);
})();
