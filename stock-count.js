/* ============================================================
   STOCK COUNT (Products → Stock count)
   Weekly: count the key items (the ones that cost the most or run out fastest).
   Monthly: count everything on the last day of the month (BIR ending inventory),
   then match the books to the shelf.
   Saving a count sets each counted item's stock to what was counted, and keeps
   the old figure, the difference and the reason in the stock_counts table.
   Loaded before the main script: only declares functions, uses the app's helpers at run time.
   ============================================================ */
const SC_REASONS = [
  ["unknown",  "Not sure"],
  ["waste",    "Spoiled, spilled or remade"],
  ["free",     "Free or staff drinks"],
  ["recipe",   "Recipe uses a different amount"],
  ["purchase", "Bought but not logged"],
  ["miscount", "Counted wrong last time"],
];
const scReasonLabel = k => (SC_REASONS.find(r=>r[0]===k)||SC_REASONS[0])[1];
let SC = null;          // the count in progress: {kind, ids, vals:{id:{packs,loose}}, why:{id:reason}, q}
let SC_HISTORY = null;  // rows from stock_counts, or {error}

const scDraftKey = () => "mugna_stockcount_draft_" + (cafeId() || "local");
function scSaveDraft(){ try{ if(SC) localStorage.setItem(scDraftKey(), JSON.stringify({...SC, at:Date.now()})); }catch(_){} }
function scLoadDraft(){ try{ const d=JSON.parse(localStorage.getItem(scDraftKey())||"null"); return d && Date.now()-d.at < 12*36e5 ? d : null; }catch(_){ return null; } }
function scClearDraft(){ try{ localStorage.removeItem(scDraftKey()); }catch(_){} }

const scIng = id => (State.data.ingredients||[]).find(i=>i.id===id);
const scPack = i => Number(i && i.pack_size) > 1 ? Number(i.pack_size) : 0;
const scNum = n => (Math.round((Number(n)||0)*100)/100).toLocaleString("en-PH",{maximumFractionDigits:2});
const scQty = (q,u) => `${scNum(q)} ${u||""}`.trim();

/* What the counter typed for one item, in the item's unit (null = not counted yet) */
function scCounted(id){
  const v=SC && SC.vals[id]; if(!v) return null;
  const p=v.packs===""||v.packs==null?null:Number(v.packs), l=v.loose===""||v.loose==null?null:Number(v.loose);
  if(p==null && l==null) return null;
  const i=scIng(id); return (p||0)*(scPack(i)||0) + (l||0);
}

/* Value of stock used in the last 30 days, per ingredient (from sales and recipes) */
function scUsageValue(days=30){
  const m=ingMap(), cut=Date.now()-days*864e5, use={};
  (State.data.sales||[]).forEach(s=>{
    if(s.status==="cancelled" || s.inventory_deducted===false) return;
    if(new Date(s.sold_at||s.created_at).getTime()<cut) return;
    (s.items||[]).forEach(li=>{ const mi=(State.data.menu||[]).find(x=>x.id===li.menu_id); if(!mi) return;
      recipeForLine(mi, li, m).forEach(r=>{ const ing=m[r.ingredient_id]; if(!ing) return;
        use[r.ingredient_id]=(use[r.ingredient_id]||0) + (Number(r.qty)||0)*(Number(li.qty)||1)*(Number(ing.cost_per_unit)||0); }); });
  });
  return use;
}
function scWeeklyIds(){
  const saved=cfg().stock_count_weekly, have=new Set((State.data.ingredients||[]).map(i=>i.id));
  if(Array.isArray(saved) && saved.length) return saved.filter(id=>have.has(id));
  const use=scUsageValue(30);
  return Object.keys(use).filter(id=>have.has(id)).sort((a,b)=>use[b]-use[a]).slice(0,8);
}

async function scLoadHistory(){
  const {data,error}=await scoped(sb.from("stock_counts").select("*")).order("count_date",{ascending:false}).order("created_at",{ascending:false}).limit(60);
  SC_HISTORY = error ? {error} : (data||[]);
}
const scDaysAgo = d => Math.round((new Date(todayISO()) - new Date(String(d).slice(0,10)))/864e5);
function scLastDayOfMonth(d=new Date()){ return localISO(new Date(d.getFullYear(), d.getMonth()+1, 0)); }

/* ---------- the screen ---------- */
function renderStockCount(root){
  root.append(topbar("Stock count","Count what's on the shelf and compare it with what the POS expects"));
  if(SC) return scRenderSheet(root);
  const draft=scLoadDraft();
  if(draft){
    root.append(el("div",{class:"notice",style:"margin-bottom:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"},
      el("span",{},`You have a ${draft.kind==="full"?"full":"weekly"} count that isn't saved yet.`),
      el("button",{class:"btn btn-brass btn-sm",onclick:()=>{ SC=draft; delete SC.at; go("stockcount"); }},"Carry on counting"),
      el("button",{class:"btn btn-ghost btn-sm",onclick:()=>{ scClearDraft(); go("stockcount"); }},"Throw it away")));
  }
  const box=el("div",{}); root.append(box);
  const draw=()=>{
    box.innerHTML="";
    const hist=Array.isArray(SC_HISTORY)?SC_HISTORY:[];
    const lastW=hist.find(h=>h.kind==="weekly"), lastF=hist.find(h=>h.kind==="full");
    const wIds=scWeeklyIds(), allN=(State.data.ingredients||[]).length;
    const wSub = lastW||lastF ? (()=>{ const d=[lastW,lastF].filter(Boolean).map(h=>h.count_date).sort().pop(), n=scDaysAgo(d); return n>=7?`Due: last count was ${fmtDate(d)}, ${n} days ago`:`Last done ${fmtDate(d)}`; })() : "Not done yet";
    const fSub = lastF ? `Last done ${fmtDate(lastF.count_date)}. Next: ${fmtDate(scLastDayOfMonth())}` : `Not done yet. Next: ${fmtDate(scLastDayOfMonth())}`;
    box.append(el("div",{class:"grid cols-2",style:"margin-bottom:16px"},
      el("div",{class:"card"},
        el("h3",{},"Weekly count"),
        el("p",{class:"muted",style:"margin:4px 0 10px"},`Count the ${wIds.length} items that cost the most or run out fastest. Best on Monday before opening.`),
        el("div",{class:"help",style:"margin-bottom:10px"},wSub),
        el("div",{class:"kbar"},
          el("button",{class:"btn btn-brass",disabled:wIds.length?null:"",onclick:()=>scStart("weekly",wIds)},"Start weekly count"),
          isOwner()?el("button",{class:"btn btn-ghost btn-sm",onclick:scPickWeekly},"Choose items"):null)),
      el("div",{class:"card"},
        el("h3",{},"Full count"),
        el("p",{class:"muted",style:"margin:4px 0 10px"},`Count all ${allN} items on the last day of the month. This is your ending inventory for BIR.`),
        el("div",{class:"help",style:"margin-bottom:10px"},fSub),
        el("button",{class:"btn btn-brass",disabled:allN?null:"",onclick:()=>scStart("full",(State.data.ingredients||[]).map(i=>i.id))},"Start full count"))));
    box.append(el("div",{class:"help",style:"margin:-4px 0 16px"},"Log spilled, spoiled or remade drinks when they happen, so they don't show up as missing at the next count."));
    box.append(el("div",{class:"section-head"}, el("h2",{},"Past counts")));
    if(SC_HISTORY==null){ box.append(el("div",{class:"card muted"},"Loading…")); return; }
    if(SC_HISTORY.error){ box.append(el("div",{class:"card notice"},"Count history isn't switched on for this café yet. Counts can't be saved until it is.")); return; }
    if(!hist.length){ box.append(el("div",{class:"card empty"},el("div",{class:"big"},"📋"),"No counts yet. Your first count sets the starting point.")); return; }
    const t=el("table");
    t.append(el("thead",{},el("tr",{},el("th",{},"Date"),el("th",{},"Count"),el("th",{},"By"),el("th",{class:"num"},"Items counted"),el("th",{class:"num"},"Different"),el("th",{class:"num"},"Value difference"),el("th",{},""))));
    const tb=el("tbody");
    hist.forEach(h=>tb.append(el("tr",{},
      el("td",{},fmtDate(h.count_date)),
      el("td",{},h.kind==="full"?"Full":"Weekly", h.kind==="full"&&h.books_matched_at?el("span",{class:"tag consumables",style:"margin-left:6px"},"Books matched"):null),
      el("td",{class:"muted"},h.counted_by||""),
      el("td",{class:"num"},String(h.items_counted||0)),
      el("td",{class:"num"},String(h.items_off||0)),
      el("td",{class:"num",style:`color:${Number(h.value_diff)<0?"var(--clay,#b54a1c)":"inherit"}`},money(h.value_diff)),
      el("td",{},el("button",{class:"btn btn-ghost btn-sm",onclick:()=>scShowCount(h)},"View")))));
    t.append(tb);
    box.append(el("div",{class:"card",style:"padding:0;overflow:hidden"},el("div",{class:"tbl-wrap"},t)));
  };
  draw();
  if(SC_HISTORY==null || !draft) scLoadHistory().then(()=>{ if(State.section==="stockcount" && !SC) draw(); });
}

function scStart(kind, ids){
  const order=new Map((State.data.ingredients||[]).map(i=>[i.id,String(i.name||"").toLowerCase()]));
  SC={kind, ids:[...ids].sort((a,b)=>(order.get(a)||"").localeCompare(order.get(b)||"")), vals:{}, why:{}, q:"", started:new Date().toISOString(), by:State.currentUser&&State.currentUser.name||""};
  go("stockcount");
}

function scRenderSheet(root){
  const isFull=SC.kind==="full";
  root.append(el("div",{class:"notice",style:"margin-bottom:12px"},
    isFull?"Count every item. Leave a box empty if you can't count it today; it keeps the POS figure."
          :"Count only these items. Type what's really on the shelf, opened packs included.",
    " Your typing is kept on this phone until you save."));
  const search=el("input",{class:"input",placeholder:"Find an item…",value:SC.q||"",style:"margin-bottom:10px"});
  const list=el("div",{class:"sc-list"}), foot=el("div",{class:"sc-foot card"});
  if(isFull) root.append(search);
  root.append(list, foot);
  search.addEventListener("input",()=>{ SC.q=search.value; drawList(); });

  const rowFor=id=>{
    const i=scIng(id); if(!i) return null;
    const pack=scPack(i), exp=i.stock_qty==null?null:Number(i.stock_qty);
    const v=SC.vals[id]||(SC.vals[id]={packs:"",loose:""});
    const diffEl=el("div",{class:"sc-diff"}), whyWrap=el("div",{class:"sc-why"});
    const refreshRow=()=>{
      scSaveDraft(); drawFoot();
      const c=scCounted(id); diffEl.innerHTML=""; whyWrap.innerHTML="";
      if(c==null){ diffEl.append(el("span",{class:"muted"},"Not counted yet")); return; }
      const d=c-(exp||0), val=d*(Number(i.cost_per_unit)||0);
      // what the stock becomes is the number they typed; the difference is only a note under it
      diffEl.append(el("div",{class:"sc-new"}, el("span",{class:"muted"},"Stock becomes "), el("b",{},scQty(c,i.unit))));
      if(Math.abs(d)<0.005){ diffEl.append(el("div",{class:"sc-ok sc-sub"},"Same as the POS")); return; }
      diffEl.append(el("div",{class:"sc-sub "+(d<0?"sc-less":"sc-more")}, (exp!=null&&exp<0)
        ? `The POS had ${scQty(exp,i.unit)}, which can't be right`
        : `${scQty(Math.abs(d),i.unit)} ${d<0?"less":"more"} than the POS (${d<0?"−":"+"}${peso(Math.abs(val))})`));
      if(!SC.why[id]) SC.why[id]= d>0 && (exp||0)<0 ? "purchase" : "unknown";
      const sel=el("select",{class:"input","aria-label":"Why is it different",onchange:e=>{ SC.why[id]=e.target.value; scSaveDraft(); }},
        ...SC_REASONS.map(([k,l])=>el("option",{value:k,selected:SC.why[id]===k?"":null},l)));
      whyWrap.append(el("span",{class:"muted"},"Why?"), sel);
    };
    const num=(key,ph)=>{ const x=el("input",{class:"input",type:"number",inputmode:"decimal",step:"any",min:"0",placeholder:ph,value:v[key]??""});
      x.addEventListener("input",()=>{ if(/-/.test(x.value) || Number(x.value)<0){ x.value=String(x.value).replace(/-/g,""); toast("Type what's on the shelf. A count can't be below zero.","bad"); }
        v[key]=x.value; refreshRow(); }); return x; };
    const inputs = pack
      ? el("div",{class:"sc-inputs"}, el("label",{},num("packs","0"),el("span",{},`full packs (${scNum(pack)} ${i.unit||""})`)), el("label",{},num("loose","0"),el("span",{},`${i.unit||"units"} loose`)))
      : el("div",{class:"sc-inputs"}, el("label",{},num("loose","0"),el("span",{},i.unit||"units")));
    const expText = exp==null ? "POS isn't tracking this yet"
      : exp<0 ? `POS has ${scQty(exp,i.unit)}, which can't be right. Type what's on the shelf and it becomes the stock.`
      : `POS expects ${scQty(exp,i.unit)}`;
    const r=el("div",{class:"sc-row card"},
      el("div",{class:"sc-name"}, el("strong",{},i.name), el("div",{class:"muted sc-exp"},expText)),
      inputs, diffEl, whyWrap);
    refreshRow(); return r;
  };
  function drawList(){
    list.innerHTML=""; const q=(SC.q||"").trim().toLowerCase();
    const ids=SC.ids.filter(id=>{ const i=scIng(id); return i && (!q || String(i.name||"").toLowerCase().includes(q)); });
    if(!ids.length) list.append(el("div",{class:"card muted"},"Nothing by that name."));
    ids.forEach(id=>{ const r=rowFor(id); if(r) list.append(r); });
  }
  function drawFoot(){
    foot.innerHTML="";
    let n=0, off=0, val=0;
    SC.ids.forEach(id=>{ const c=scCounted(id); if(c==null) return; n++; const i=scIng(id); const d=c-Number(i&&i.stock_qty||0);
      if(Math.abs(d)>=0.005){ off++; val+=d*(Number(i.cost_per_unit)||0); } });
    foot.append(
      el("div",{class:"sc-tot"},
        el("div",{},el("span",{class:"muted"},"Counted"),el("strong",{},`${n} of ${SC.ids.length}`)),
        el("div",{},el("span",{class:"muted"},"Different"),el("strong",{},String(off))),
        el("div",{},el("span",{class:"muted"},"Value difference"),el("strong",{style:val<0?"color:var(--clay,#b54a1c)":""},money(val)))),
      el("div",{class:"kbar"},
        el("button",{class:"btn btn-ghost",onclick:()=>{ const stop=()=>{ SC=null; scClearDraft(); go("stockcount"); };
          if(!n) return stop();
          openModal({title:"Stop counting?", body:el("p",{class:"muted",style:"margin-top:0"},"What you typed is thrown away."),
            footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Keep counting"), el("button",{class:"btn btn-danger",onclick:()=>{ bk.remove(); stop(); }},"Stop")]}); }},"Cancel"),
        el("button",{class:"btn btn-brass",disabled:n?null:"",onclick:scReview},"Review and save")));
  }
  drawList(); drawFoot();
}

/* Check the figures against fresh stock (sales may have moved it), then save */
async function scReview(){
  try{ await refresh("ingredients"); }catch(_){}
  const lines=[];
  const neg=SC.ids.filter(id=>{ const c=scCounted(id); return c!=null && c<0; });
  if(neg.length) return toast(`A count can't be below zero: ${neg.map(id=>(scIng(id)||{}).name).join(", ")}`,"bad");
  SC.ids.forEach(id=>{ const c=scCounted(id); if(c==null) return; const i=scIng(id); if(!i) return;
    const exp=i.stock_qty==null?null:Number(i.stock_qty), d=Math.round((c-(exp||0))*10000)/10000, cpu=Number(i.cost_per_unit)||0;
    lines.push({ingredient_id:id, name:i.name, unit:i.unit||"", expected:exp, counted:Math.round(c*10000)/10000, diff:d, cost_per_unit:cpu,
      value_diff:Math.round(d*cpu*100)/100, reason:Math.abs(d)<0.005?null:(SC.why[id]||"unknown")}); });
  const off=lines.filter(l=>l.reason), val=Math.round(off.reduce((a,l)=>a+l.value_diff,0)*100)/100;
  const skipped=SC.ids.length-lines.length;
  const byWhy={}; off.forEach(l=>{ byWhy[l.reason]=(byWhy[l.reason]||0)+l.value_diff; });
  const body=el("div",{},
    el("p",{class:"muted",style:"margin-top:0"},`Stock for the ${lines.length} items you counted becomes what you counted. The old figures and the reasons are kept in Past counts.`),
    el("div",{class:"card",style:"padding:12px 14px;margin-bottom:12px"},
      ...Object.keys(byWhy).map(k=>el("div",{class:"bs-row"},el("span",{},scReasonLabel(k)),el("span",{class:"mono"},money(byWhy[k])))),
      el("div",{class:"bs-row total"},el("span",{},"Value difference"),el("span",{class:"mono"},money(val)))),
    skipped && SC.kind==="full" ? el("div",{class:"notice",style:"margin-bottom:10px"},`${skipped} items weren't counted. They keep the POS figure.`) : null,
    SC.kind==="weekly" ? el("div",{class:"help"},"Weekly counts fix the amounts on hand. The books get matched at the full count at the end of the month.") : null);
  openModal({title:`Save ${SC.kind==="full"?"full":"weekly"} count`, body, footer:bk=>[
    el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Back"),
    el("button",{class:"btn btn-brass",onclick:async ev=>{ ev.currentTarget.disabled=true; ev.currentTarget.textContent="Saving…";
      try{ const row=await scSave(lines, off.length, val); bk.remove(); scAfterSave(row); }
      catch(e){ ev.currentTarget.disabled=false; ev.currentTarget.textContent="Save count"; toast(e.message||String(e),"bad"); } }},"Save count")]});
}

async function scSave(lines, offN, val){
  // 1) keep the record first, so nothing is lost if a stock update fails
  const row=await ins("stock_counts",{count_date:todayISO(), kind:SC.kind, counted_by:SC.by||State.currentUser&&State.currentUser.name||null,
    lines, items_counted:lines.length, items_off:offN, value_diff:val});
  // 2) set each counted item to what was counted
  const failed=[];
  for(const l of lines){ if(l.expected!=null && Math.abs(l.diff)<0.005) continue;
    try{ await upd("ingredients", l.ingredient_id, {stock_qty:l.counted}); }catch(e){ failed.push(l.name); } }
  await refresh("ingredients");
  try{ if(typeof lfClearCounted==="function") await lfClearCounted(lines); }catch(_){}   // counted items stop being marked low
  if(failed.length) throw new Error(`Saved the count, but these items didn't update: ${failed.join(", ")}. Try editing them in Inventory.`);
  SC=null; scClearDraft(); SC_HISTORY=null;
  return row;
}

function scAfterSave(row){
  go("stockcount");
  if(row.kind!=="full"){ toast(`Count saved · ${row.items_off} items were different`,"ok"); return; }
  const doMatch=()=>matchStockModal(async()=>{ try{ await upd("stock_counts",row.id,{books_matched_at:new Date().toISOString()}); }catch(_){} SC_HISTORY=null; go("stockcount"); });
  openModal({title:"Full count saved", body:el("div",{},
      el("p",{style:"margin-top:0"},"Stock on hand now matches your count."),
      el("p",{class:"muted"},"Next, match the books, so Stock on the shelf in the Balance Sheet equals this count. That figure is your ending inventory for BIR.")),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Later"),
      el("button",{class:"btn btn-brass",onclick:()=>{ bk.remove(); if(ownerTok()) doMatch(); else promptPIN(tok=>{ State.acct.ownerToken=tok||State.acct.ownerToken; doMatch(); }); }},"Match the books")]});
}

function scShowCount(h){
  const lines=Array.isArray(h.lines)?h.lines:[];
  const off=lines.filter(l=>l.reason), same=lines.length-off.length;
  const t=el("table");
  t.append(el("thead",{},el("tr",{},el("th",{},"Item"),el("th",{class:"num"},"POS said"),el("th",{class:"num"},"Counted"),el("th",{class:"num"},"Difference"),el("th",{},"Why"))));
  const tb=el("tbody");
  off.sort((a,b)=>a.value_diff-b.value_diff).forEach(l=>tb.append(el("tr",{},
    el("td",{},l.name),
    el("td",{class:"num"},l.expected==null?"—":scQty(l.expected,l.unit)),
    el("td",{class:"num"},scQty(l.counted,l.unit)),
    el("td",{class:"num"},`${l.diff<0?"−":"+"}${scQty(Math.abs(l.diff),l.unit)}`, el("div",{class:"muted",style:"font-size:12px"},money(l.value_diff))),
    el("td",{},scReasonLabel(l.reason)))));
  t.append(tb);
  const footer=bk=>[
    isOwner()&&h.kind==="full"&&!h.books_matched_at?el("button",{class:"btn btn-ghost",onclick:()=>{ bk.remove(); scAfterSave(h); }},"Match the books"):null,
    el("button",{class:"btn btn-brass",onclick:()=>bk.remove()},"Close")];
  openModal({title:`${h.kind==="full"?"Full":"Weekly"} count · ${fmtDate(h.count_date)}`, body:el("div",{},
      el("p",{class:"muted",style:"margin-top:0"},`Counted by ${h.counted_by||"someone"}. ${lines.length} items counted, ${same} matched the POS.`),
      off.length?el("div",{class:"tbl-wrap"},t):el("p",{},"Everything matched."),
      h.note?el("p",{class:"muted"},h.note):null), footer});
}

function scPickWeekly(){
  const chosen=new Set(scWeeklyIds()), use=scUsageValue(30);
  const ings=[...(State.data.ingredients||[])].sort((a,b)=>(use[b.id]||0)-(use[a.id]||0) || String(a.name).localeCompare(String(b.name)));
  const list=el("div",{class:"sc-pick"});
  ings.forEach(i=>{ const cb=el("input",{type:"checkbox",checked:chosen.has(i.id)?"":null,onchange:e=>{ e.target.checked?chosen.add(i.id):chosen.delete(i.id); }});
    list.append(el("label",{class:"check"},cb," ",i.name, use[i.id]?el("span",{class:"muted",style:"margin-left:6px;font-size:12px"},`${peso(use[i.id])} used in 30 days`):null)); });
  openModal({title:"Items for the weekly count", body:el("div",{},
      el("p",{class:"muted",style:"margin-top:0"},"Pick 5 to 10 items: the ones that cost the most or run out fastest. The list is sorted by how much was used in the last 30 days."), list),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Cancel"),
      el("button",{class:"btn btn-brass",onclick:async()=>{ const ok=await saveSettings({config:{...cfg(), stock_count_weekly:[...chosen]}}); if(ok){ bk.remove(); toast("Weekly list saved","ok"); go("stockcount"); } }},"Save list")]});
}

/* styles for this screen (kept here so index.html stays almost untouched) */
(function(){ if(typeof document==="undefined") return; const st=document.createElement("style"); st.textContent=`
.sc-list{display:flex;flex-direction:column;gap:10px;margin-bottom:12px}
.sc-row{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1.3fr) minmax(0,1fr);gap:8px 14px;align-items:center;padding:12px 14px}
.sc-name strong{font-size:15px}.sc-exp{font-size:12.5px;margin-top:2px}
.sc-inputs{display:flex;gap:8px}.sc-inputs label{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.sc-inputs .input{font-size:17px;padding:8px 10px}.sc-inputs span{font-size:11.5px;color:var(--muted,#7a6f62)}
.sc-diff{font-weight:600;font-size:14px}.sc-new{font-size:16px}.sc-new b{font-size:20px}.sc-sub{font-size:12.5px;font-weight:500;margin-top:2px}.sc-ok{color:var(--sage,#4f7a52)}.sc-less{color:var(--clay,#b54a1c)}.sc-more{color:#1d6fb8}
.sc-why{grid-column:1/-1;display:flex;gap:8px;align-items:center}.sc-why:empty{display:none}.sc-why select{max-width:320px}
.sc-foot{position:sticky;bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;box-shadow:0 6px 24px rgba(0,0,0,.12);z-index:5}
.sc-tot{display:flex;gap:22px}.sc-tot>div{display:flex;flex-direction:column;font-size:13px}.sc-tot strong{font-size:17px}
.sc-pick{display:flex;flex-direction:column;gap:6px;max-height:55vh;overflow:auto}
@media(max-width:640px){.sc-row{grid-template-columns:1fr}.sc-diff{order:3}.sc-tot{gap:14px}}
`; document.head.append(st); })();
