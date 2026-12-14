/* ============================================================
   SHOPPING LIST (Home → Shopping list, and Products → Shopping list)
   One shop at the end of each week. The list says what to buy:
     - Every week: milk, beans, cups and the other things that run out each week
     - Every 2 weeks: matcha, cocoa
     - Once a month: check the syrups, sauces and bottles that last several weeks
   How much to buy = the amount you want on the shelf after shopping,
   minus what's on the shelf now. "On the shelf now" is only trusted for items
   that have been counted on the Stock count screen at least once, because
   before a first count the POS figures are off (many are below zero).
   The list itself is kept in the café settings (config.shopping_list), so no new table.
   Ticks while shopping stay on the phone that ticked them.
   Loaded before the main script: only declares functions, uses the app's helpers at run time.
   ============================================================ */
const SL_EVERY = [[1,"Every week"],[2,"Every 2 weeks"],[4,"Once a month"]];
const SL_DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
let SL_COUNTED = null;   // Set of ingredient ids that appear in any stock count, or null while loading
let SL_LASTCOUNT = null; // date of the newest stock count
let SL_SHOW_LATER = false;

/* Starting list, from the weekly shopping plan worked out from sales Oct 19 to Dec 12, 2026.
   ing = the POS ingredient it matches (by id), have = amount to have on the shelf after shopping (in that item's unit),
   step = buy in steps of this much, label = what one step is called, price = price of one step when there's no POS item */
const SL_DEFAULT = [
  {id:"beans",   name:"Coffee beans",            ing:"cde20363-5add-45e6-a69a-34e7ff63bdc0", every:1, have:1500,  step:500, note:"You've been buying 1 kg every 4 to 7 days"},
  {id:"milk",    name:"Full cream milk",         ing:"69bcac6d-16f2-4006-9627-a9b257575fc6", every:1, have:12000, step:1000, note:"Leftover carries over. A case of 12 is usually cheaper"},
  {id:"oat",     name:"Oat milk (Oatside 1 L)",  ing:"41158388-ce4e-4ab2-85c0-6e50cfd230c2", every:1, have:6000,  step:1000, note:"A box of 6 is 6 L"},
  {id:"cond",    name:"Condensed milk",          ing:"d33cfe24-d1e1-45c9-a740-e01d3a389ea1", every:1, have:1500,  step:100},
  {id:"cream",   name:"Whipping cream",          ing:"1f48629f-b963-44ee-89a9-6ccc13ce5f60", every:1, have:2000,  step:1000, label:"1 L box", note:"Open the 2nd box only when needed"},
  {id:"muffins", name:"Muffins",                 ing:"",                                     every:1, have:6,     step:6,    label:"pack of 6", unit:"pc", price:410, note:"Skip a week if some are left"},
  {id:"orange",  name:"Oranges (Mont Blanc)",    ing:"780bdcb7-05a0-4437-b4c9-7c275debf164", every:1, have:3,     step:1},
  {id:"coldbrew",name:"Cold brew (Mont Blanc)",  ing:"840efab5-9dcb-4020-8871-867ac3474a0a", every:1, have:250,   step:250},
  {id:"cup12",   name:"12 oz cups",              ing:"8b960d92-467d-4bb9-ae89-73c21e3133cb", every:1, have:100,   step:10},
  {id:"lids",    name:"Strawless lids",          ing:"4cd3d2fb-2c02-4fd0-a707-f9fdab7dc8b5", every:1, have:110,   step:10},
  {id:"cup16",   name:"16 oz cups (upsize)",     ing:"db29e6e8-f81d-4bfe-8543-16712c0dcdfd", every:1, have:15,    step:5},
  {id:"hotcup",  name:"8 oz hot cups",           ing:"427c5622-e18e-47aa-b2ff-1147068c3b24", every:1, have:5,     step:5},
  {id:"hotlid",  name:"8 oz hot lids",           ing:"a025655a-11aa-4112-9e19-a759aab8f926", every:1, have:5,     step:5},
  {id:"straw",   name:"Straws",                  ing:"d0b259e7-ab41-4a73-86b2-014480bd59d7", every:1, have:50,    step:10},
  {id:"ice",     name:"Ice",                     ing:"0904c506-3bd2-49a0-99dc-123f6bceaeb0", every:1, have:12000, step:1000, note:"Only if the freezer holds 12 kg. If not, about 5 kg every 2 to 3 days"},
  {id:"matcha",  name:"Matcha",                  ing:"5b5fe35c-a430-4e59-ba7f-7fb4514041cc", every:2, have:100,   step:100},
  {id:"cocoa",   name:"Cocoa powder",            ing:"3ac3af5b-6f6a-4612-ac77-7edb57be2711", every:2, have:250,   step:250},
  {id:"caramel", name:"Salted caramel sauce",    ing:"1c2ae58a-4e2e-44bc-a357-a2dacea6caba", every:4, have:2000,  step:2000, label:"2 L bottle"},
  {id:"butter",  name:"Butterscotch syrup",      ing:"5756e9d8-cdf5-42e7-82a7-76a4401fae14", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"citron",  name:"Honey lemon citron",      ing:"28861204-fdf6-4357-a7ee-159c423362ea", every:4, have:1000,  step:1000, label:"1 L"},
  {id:"tablea",  name:"Tablea",                  ing:"61d2d63c-cf24-4c05-a4b1-f11a16f11951", every:4, have:1000,  step:1000, label:"1 kg"},
  {id:"sjam",    name:"Strawberry jam",          ing:"b32feaff-2e50-4a63-a6bf-400bdc7abc6f", every:4, have:3000,  step:3000, label:"3 L"},
  {id:"biscoff", name:"Biscoff spread",          ing:"f479065c-1a37-4ea3-b5c5-c48f88340531", every:4, have:500,   step:500,  label:"500 g jar"},
  {id:"vanilla", name:"Vanilla syrup",           ing:"7322fb95-8741-4f91-9a6b-b92bef467596", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"yuzu",    name:"Yuzu fruit base",         ing:"370b8b92-a51a-4c0c-9051-8ed97db15004", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"lychee",  name:"Lychee fruit base",       ing:"076290a7-b17d-45e9-bafe-71d5988fdae4", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"agave",   name:"Agave syrup",             ing:"c1aa1ae7-7896-40f2-9864-830e3abd0748", every:4, have:1000,  step:1000, label:"1 L bottle"},
  {id:"soda",    name:"Soda chargers",           ing:"9a328f85-2eeb-4b76-a665-62402be6299a", every:4, have:10000, step:10000,label:"box (makes 10 L)"},
  {id:"honey",   name:"Honey",                   ing:"4c4d61d5-ba37-4ba5-a980-fefe5f5bc44e", every:4, have:250,   step:250,  label:"250 ml bottle"},
  {id:"coco",    name:"Coconut water",           ing:"e0a6b377-41fe-49fe-926f-c00548963ba6", every:4, have:1000,  step:1000, label:"1 L", note:"Goes bad soon after opening, so buy small packs"},
  {id:"crumbs",  name:"Biscoff crumbs",          ing:"73f09aa5-36fe-40a8-9ee2-53cb1b7b860b", every:4, have:500,   step:500,  label:"500 g"},
  {id:"bjam",    name:"Blueberry jam",           ing:"c31d8244-8165-46af-8b27-caf75057211c", every:4, have:2500,  step:2500, label:"2.5 L"},
  {id:"bsyrup",  name:"Blueberry syrup",         ing:"a7940608-5ae4-40e0-9b24-6cc5fecbd7c0", every:4, have:2500,  step:2500, label:"2.5 kg"},
  {id:"rose",    name:"Rose syrup",              ing:"5e5a2a54-1f61-4b14-8472-0771834b7875", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"blych",   name:"Blue lychee",             ing:"f4f30afd-f3d1-40bf-9dd6-e0ae9bf47d90", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"passion", name:"Passion fruit syrup",     ing:"e9c9145f-0b16-4bd0-9a32-e20664989541", every:4, have:750,   step:750,  label:"750 ml bottle"},
  {id:"tonic",   name:"Tonic water",             ing:"d48d5e7c-da86-4234-a70a-80c4d4ae0994", every:4, have:320,   step:320,  label:"320 ml"},
  {id:"whitech", name:"White chocolate (Goya)",  ing:"57994c91-0b03-4070-9292-740b0eb7e368", every:4, have:90,    step:90,   label:"90 g"},
  {id:"salt",    name:"Salt",                    ing:"e18fb9f9-760a-42ba-9fb9-1963d833aab8", every:4, have:500,   step:500,  label:"500 g"},
  {id:"cinn",    name:"Cinnamon",                ing:"5d0b1d54-6778-416c-b400-16dcbde38b79", every:4, have:40,    step:40,   label:"40 g"},
];

/* ---------- settings ---------- */
function slCfg(){
  const c=cfg().shopping_list||{}, have=new Set((State.data.ingredients||[]).map(i=>i.id));
  let items=Array.isArray(c.items)&&c.items.length ? c.items : SL_DEFAULT;
  // a POS item that was deleted: keep the line, it just stops using POS figures
  items=items.map(it=>({...it, ing: it.ing && have.has(it.ing) ? it.ing : ""}));
  return { items, day: Number.isInteger(c.day) ? c.day : 0, last: c.last||{}, month_check: c.month_check||null, saved: !!(Array.isArray(c.items)&&c.items.length) };
}
async function slSave(patch){
  const cur=cfg().shopping_list||{};
  return saveSettings({config:{...cfg(), shopping_list:{...cur, ...patch}}});
}

/* ---------- numbers ---------- */
const slIng = id => id ? (State.data.ingredients||[]).find(i=>i.id===id) : null;
function slUnit(it){ const i=slIng(it.ing); return (i&&i.unit) || it.unit || "pc"; }
function slAmt(q,u){
  q=Number(q)||0; u=u||"";
  if(u==="g"  && Math.abs(q)>=1000) return `${+(q/1000).toFixed(2)} kg`;
  if(u==="ml" && Math.abs(q)>=1000) return `${+(q/1000).toFixed(2)} L`;
  const n=Math.round(q*10)/10;
  return u==="pc" ? `${n.toLocaleString("en-PH")}` : `${n.toLocaleString("en-PH")} ${u}`.trim();
}
/* how much of each POS item drinks used per week, from the last 4 weeks of sales and recipes */
function slWeeklyUse(){
  const m=ingMap(), days=28, cut=Date.now()-days*864e5, use={};
  let first=Date.now();
  (State.data.sales||[]).forEach(s=>{
    if(s.status==="cancelled") return;
    const t=new Date(s.sold_at||s.created_at).getTime(); if(!(t>=cut)) return;
    if(t<first) first=t;
    (s.items||[]).forEach(li=>{ const mi=(State.data.menu||[]).find(x=>x.id===li.menu_id); if(!mi) return;
      recipeForLine(mi, li, m).forEach(r=>{ if(!m[r.ingredient_id]) return;
        use[r.ingredient_id]=(use[r.ingredient_id]||0)+(Number(r.qty)||0)*(Number(li.qty)||1); }); });
  });
  const span=Math.max(7, Math.min(days, (Date.now()-first)/864e5));   // fewer days of sales loaded: still a per-week figure
  Object.keys(use).forEach(k=>use[k]=use[k]*7/span);
  return use;
}
/* recipes that point at an ingredient that no longer exists (they can't be counted in the list) */
function slBrokenRecipes(){
  const have=new Set((State.data.ingredients||[]).map(i=>i.id)), out=[];
  (State.data.menu||[]).filter(mi=>mi.active!==false).forEach(mi=>{
    const bad=(mi.recipe||[]).filter(r=>r && r.ingredient_id && !have.has(r.ingredient_id));
    if(bad.length) out.push(mi.name);
  });
  return out;
}
const slDaysSince = d => d ? Math.floor((new Date(todayISO()) - new Date(String(d).slice(0,10)))/864e5) : Infinity;
/* the next shop day (today counts) */
function slNextShop(day){
  const d=new Date(todayISO()+"T00:00:00"); const add=(day-d.getDay()+7)%7; d.setDate(d.getDate()+add); return localISO(d);
}

/* One line of the list: what to buy, and whether it's due this week */
function slLine(it, S, use){
  const ing=slIng(it.ing), u=slUnit(it), weekly=ing?(use[ing.id]||0):0;
  const counted = !!(ing && SL_COUNTED && SL_COUNTED.has(ing.id));
  const onHand = counted ? Math.max(0, Number(ing.stock_qty)||0) : null;
  const step = Number(it.step)>0 ? Number(it.step) : 0, target=Number(it.have)||0;
  const roundUp = q => step ? Math.ceil(q/step - 1e-9)*step : Math.ceil(q);
  const every=Number(it.every)||1;
  let due=true, why="", qty=0, next=null;
  if(every===2){
    const ds=slDaysSince(S.last[it.id]);
    due = ds>=11; if(!due){ next=new Date(String(S.last[it.id]).slice(0,10)); next.setDate(next.getDate()+14); }
  } else if(every===4){
    const ds=slDaysSince(S.month_check);
    due = ds>=25; if(!due){ next=new Date(String(S.month_check).slice(0,10)); next.setDate(next.getDate()+28); }
  }
  if(every===4){
    if(onHand!=null){
      const weeksLeft = weekly>0 ? onHand/weekly : Infinity;
      if(weeksLeft<2){ due=true; why=`About ${weeksLeft<1?"less than a week":Math.floor(weeksLeft)+" week"+(Math.floor(weeksLeft)===1?"":"s")} left`; }
      const want=Math.max(target, weekly*5);
      qty = weeksLeft>=5 ? 0 : roundUp(Math.max(step||1, want-onHand));
      if(!qty) why = weekly>0 ? `Enough for about ${Math.floor(weeksLeft)} weeks` : "Enough on the shelf";
    } else { qty = roundUp(step||target||1); why="Check the shelf: buy one if it's running low"; }
  } else {
    qty = roundUp(Math.max(0, target-(onHand||0)));
    if(!qty) why="Enough on the shelf";
  }
  const unitCost = ing ? Number(ing.cost_per_unit)||0 : 0;
  const cost = it.price!=null && it.price!=="" && step ? (qty/step)*Number(it.price) : qty*unitCost;
  const buyText = !qty ? "Nothing to buy" : it.label && step ? `${Math.round(qty/step)} × ${it.label}` : slAmt(qty,u);
  const total = it.label && step && qty ? ` (${slAmt(qty,u)})` : "";
  return {it, ing, u, weekly, counted, onHand, qty, cost, due, why, next, buyText: buyText+(total && !/^1 × /.test(buyText) ? total : ""), check: every===4 && onHand==null};
}

/* ---------- ticks (on this phone only) ---------- */
const slTickKey = () => "mugna_shopping_ticks_" + (cafeId()||"local");
function slTicks(week){ try{ const t=JSON.parse(localStorage.getItem(slTickKey())||"null"); return t && t.week===week ? new Set(t.ids||[]) : new Set(); }catch(_){ return new Set(); } }
function slSetTicks(week, set){ try{ localStorage.setItem(slTickKey(), JSON.stringify({week, ids:[...set]})); }catch(_){} }

async function slLoadCounts(){
  const {data,error}=await scoped(sb.from("stock_counts").select("count_date,lines")).order("count_date",{ascending:false}).limit(60);
  const set=new Set(); let last=null;
  if(!error) (data||[]).forEach(r=>{ if(!last) last=r.count_date; (r.lines||[]).forEach(l=>{ if(l && l.ingredient_id && l.counted!=null) set.add(l.ingredient_id); }); });
  SL_COUNTED=set; SL_LASTCOUNT=last;
}

/* ---------- the screen ---------- */
function renderShoppingList(root){
  const S=slCfg(), use=slWeeklyUse(), week=slNextShop(S.day), ticks=slTicks(week);
  const shopDate=new Date(week+"T00:00:00");
  const isToday = week===todayISO();
  root.append(topbar("Shopping list", `One shop a week, on ${SL_DAYS[S.day]}. ${isToday?"That's today.":"Next one: "+shopDate.toLocaleDateString("en-PH",{weekday:"short",month:"short",day:"numeric"})+"."}`));
  const box=el("div",{class:"sl-wrap"}); root.append(box);

  const draw=()=>{
    box.innerHTML="";
    const lines=S.items.map(it=>slLine(it,S,use));
    const now=lines.filter(l=>l.due && (l.qty>0)), enough=lines.filter(l=>l.due && !l.qty), later=lines.filter(l=>!l.due);
    const left=now.filter(l=>!ticks.has(l.it.id));
    const est=now.filter(l=>!l.check).reduce((a,l)=>a+l.cost,0), nCheck=now.filter(l=>l.check).length, nBuy=now.length-nCheck;

    // summary
    box.append(el("div",{class:"card sl-sum"},
      el("div",{class:"sl-sum-n"},
        el("div",{}, el("strong",{}, String(nBuy)), el("span",{}, nBuy===1?"thing to buy":"things to buy")),
        nCheck?el("div",{}, el("strong",{}, String(nCheck)), el("span",{}, "bottles to check")):null,
        el("div",{}, el("strong",{}, money(Math.round(est))), el("span",{}, "about, from past prices")),
        el("div",{}, el("strong",{}, String(now.length-left.length)), el("span",{}, "ticked"))),
      el("div",{class:"kbar"},
        el("button",{class:"btn btn-brass",disabled:ticks.size?null:"",onclick:()=>slDone(now.filter(l=>ticks.has(l.it.id)), lines, week)},"Done shopping"),
        el("button",{class:"btn btn-ghost btn-sm",onclick:()=>slCopy(now, ticks)},"Copy list"),
        isOwner()?el("button",{class:"btn btn-ghost btn-sm",onclick:slEdit},"Edit list"):null)));

    // notices
    if(SL_COUNTED && !SL_COUNTED.size){
      box.append(el("div",{class:"notice sl-note"},
        el("span",{},"Nothing has been counted yet, so this list shows the full amounts. Count the shelf before you shop and the list takes off what you still have."),
        canSee(sectById("stockcount"))?el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("stockcount")},"Count stock"):null));
    } else if(SL_LASTCOUNT && slDaysSince(SL_LASTCOUNT)>7){
      box.append(el("div",{class:"notice sl-note"},
        el("span",{},`Last stock count was ${fmtDate(SL_LASTCOUNT)}. A fresh count before you shop makes the amounts more exact.`),
        canSee(sectById("stockcount"))?el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("stockcount")},"Count stock"):null));
    }
    const broken=isOwner()?slBrokenRecipes():[];
    if(broken.length){
      box.append(el("div",{class:"notice sl-note sl-warn"},
        el("span",{},`${broken.length} drink${broken.length===1?"":"s"} use an ingredient that was deleted from the POS, so that ingredient isn't on this list: ${broken.join(", ")}. Pick the right ingredient in each recipe and it will show up here.`),
        el("button",{class:"btn btn-ghost btn-sm",onclick:()=>openSection("menu")},"Open Menu")));
    }

    const group=(title, sub, ls)=>{
      if(!ls.length) return;
      box.append(el("div",{class:"section-head sl-head"}, el("h2",{},title), sub?el("span",{class:"muted"},sub):null));
      const list=el("div",{class:"sl-list"});
      ls.forEach(l=>list.append(slRow(l, ticks.has(l.it.id), on=>{ on?ticks.add(l.it.id):ticks.delete(l.it.id); slSetTicks(week,ticks); draw(); })));
      box.append(list);
    };
    group("Buy every week", null, now.filter(l=>(Number(l.it.every)||1)===1));
    group("Every 2 weeks", "Due this week", now.filter(l=>Number(l.it.every)===2));
    group("Monthly check", "Bottles and jars that last several weeks", now.filter(l=>Number(l.it.every)===4));
    if(!now.length) box.append(el("div",{class:"card empty"},el("div",{class:"big"},"🛒"),"Nothing to buy this week."));

    const rest=[...enough, ...later];
    if(rest.length){
      box.append(el("button",{class:"btn btn-ghost btn-sm sl-later",onclick:()=>{ SL_SHOW_LATER=!SL_SHOW_LATER; draw(); }},
        SL_SHOW_LATER?"Hide what's not needed this week":`Not needed this week (${rest.length})`));
      if(SL_SHOW_LATER){
        const list=el("div",{class:"sl-list sl-dim"});
        rest.forEach(l=>list.append(el("div",{class:"card sl-row"},
          el("div",{class:"sl-main"}, el("strong",{},l.it.name),
            el("div",{class:"muted sl-sub"}, l.due ? l.why : `Next: ${l.next?l.next.toLocaleDateString("en-PH",{month:"short",day:"numeric"}):"later"}`)))));
        box.append(list);
      }
    }
    box.append(el("div",{class:"help",style:"margin:14px 2px 0"},"After the shop, log the receipt in Log expense with each item, so the POS adds it to stock and next week's list stays right."));
  };
  draw();
  if(SL_COUNTED==null) slLoadCounts().then(()=>{ if(State.section==="shopping") draw(); });
}

function slRow(l, ticked, onTick){
  const subs=[];
  if(l.onHand!=null) subs.push(`On the shelf: ${slAmt(l.onHand,l.u)}`);
  if(l.weekly>0) subs.push(`Drinks use about ${slAmt(l.weekly,l.u)} a week`);
  if(l.why && l.qty) subs.push(l.why);
  if(l.it.note) subs.push(l.it.note);
  const cb=el("input",{type:"checkbox",class:"sl-cb",checked:ticked?"":null,"aria-label":`Bought ${l.it.name}`,onchange:e=>onTick(e.target.checked)});
  return el("label",{class:"card sl-row"+(ticked?" sl-done":"")},
    cb,
    el("div",{class:"sl-main"},
      el("div",{class:"sl-top"}, el("strong",{},l.it.name), el("span",{class:"sl-buy"}, l.check?"Check":l.buyText)),
      subs.length?el("div",{class:"muted sl-sub"},subs.join(" · ")):null),
    el("div",{class:"sl-cost mono"}, l.cost?money(Math.round(l.cost)):""));
}

/* plain text to paste into a chat (no emoji) */
function slCopy(now, ticks){
  const S=slCfg(), wk=slNextShop(S.day);
  const out=[`Shopping list for ${new Date(wk+"T00:00:00").toLocaleDateString("en-PH",{weekday:"short",month:"short",day:"numeric"})}`];
  [[1,"Every week"],[2,"Every 2 weeks"],[4,"Monthly check"]].forEach(([e,t])=>{
    const ls=now.filter(l=>(Number(l.it.every)||1)===e && !ticks.has(l.it.id)); if(!ls.length) return;
    out.push("", t+":"); ls.forEach(l=>out.push(`- ${l.it.name}: ${l.check?"check, buy one if low":l.buyText}`));
  });
  out.push("", `About ${money(Math.round(now.filter(l=>!ticks.has(l.it.id) && !l.check).reduce((a,l)=>a+l.cost,0)))}`);
  const txt=out.join("\n");
  const done=()=>toast("List copied. Paste it in a chat.","ok");
  if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done,()=>slShowText(txt)); else slShowText(txt);
}
function slShowText(txt){
  openModal({title:"Shopping list", body:el("textarea",{class:"input",rows:"14",style:"width:100%;font-size:14px",readonly:""},txt),
    footer:bk=>[el("button",{class:"btn btn-brass",onclick:()=>bk.remove()},"Close")]});
}

/* Finish the shop: remember what was bought (for the every-2-weeks items and the monthly check) */
function slDone(bought, lines, week){
  const monthlyOpen=lines.some(l=>Number(l.it.every)===4 && l.due);
  openModal({title:"Done shopping?", body:el("div",{},
      el("p",{style:"margin-top:0"},`${bought.length} item${bought.length===1?"":"s"} ticked as bought.`),
      el("p",{class:"muted"},"Next, log the receipt in Log expense and add each item, so the POS puts it into stock. Untick anything you couldn't find and it stays on next week's list.")),
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Not yet"),
      el("button",{class:"btn btn-brass",onclick:async()=>{
        const S=slCfg(), last={...S.last}, today=todayISO();
        bought.forEach(l=>{ last[l.it.id]=today; });
        const patch={last};
        if(monthlyOpen) patch.month_check=today;
        const ok=await slSave(patch); if(!ok) return;
        slSetTicks(week,new Set()); bk.remove(); toast("Saved. See you next week.","ok");
        if(canSee(sectById("quicklog"))) openSection("quicklog"); else go("shopping");
      }}, canSee(sectById("quicklog"))?"Save and log the receipt":"Save")]});
}

/* ---------- owner: edit the list ---------- */
function slEdit(){
  const S=slCfg(), use=slWeeklyUse();
  let items=S.items.map(it=>({...it})), day=S.day;
  const ings=[...(State.data.ingredients||[])].sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  const body=el("div",{class:"sl-edit"});
  const draw=()=>{
    body.innerHTML="";
    body.append(el("div",{class:"sl-edit-top"},
      el("label",{},"Shopping day ",
        el("select",{class:"input",onchange:e=>{ day=Number(e.target.value); }}, ...SL_DAYS.map((d,i)=>el("option",{value:String(i),selected:i===day?"":null},d)))),
      el("span",{class:"muted"},"Amount = how much you want on the shelf after shopping. The list buys the difference.")));
    [[1,"Every week"],[2,"Every 2 weeks"],[4,"Once a month"]].forEach(([e,title])=>{
      const grp=items.filter(it=>(Number(it.every)||1)===e); if(!grp.length) return;
      body.append(el("h4",{class:"sl-edit-h"},title));
      grp.forEach(it=>{
        const ing=slIng(it.ing), u=slUnit(it), w=ing?use[ing.id]||0:0, idx=items.indexOf(it);
        const set=(k,v)=>{ items[idx]={...items[idx],[k]:v}; };
        const hint = w>0 ? `Drinks use about ${slAmt(w,u)} a week` : (ing ? "Not used in drinks lately" : "Not linked to a POS item");
        body.append(el("div",{class:"sl-edit-row"},
          el("input",{class:"input sl-e-name",value:it.name,"aria-label":"Name",oninput:e=>set("name",e.target.value)}),
          el("select",{class:"input sl-e-ing","aria-label":"POS item",onchange:e=>{ set("ing",e.target.value); draw(); }},
            el("option",{value:""},"No POS item"), ...ings.map(i=>el("option",{value:i.id,selected:i.id===it.ing?"":null},`${i.name} (${i.unit})`))),
          el("select",{class:"input sl-e-every","aria-label":"How often",onchange:e=>{ set("every",Number(e.target.value)); draw(); }},
            ...SL_EVERY.map(([v,t])=>el("option",{value:String(v),selected:v===(Number(it.every)||1)?"":null},t))),
          el("label",{class:"sl-e-num"}, el("span",{},`Amount (${u})`), el("input",{class:"input",type:"number",min:"0",step:"any",value:String(it.have??""),oninput:e=>set("have",Number(e.target.value)||0)})),
          el("label",{class:"sl-e-num"}, el("span",{},`Buy in steps of`), el("input",{class:"input",type:"number",min:"0",step:"any",value:String(it.step??""),oninput:e=>set("step",Number(e.target.value)||0)})),
          el("label",{class:"sl-e-num"}, el("span",{},"Step is called"), el("input",{class:"input",value:it.label||"",placeholder:"e.g. 1 L box",oninput:e=>set("label",e.target.value)})),
          !ing?el("label",{class:"sl-e-num"}, el("span",{},"Price per step"), el("input",{class:"input",type:"number",min:"0",step:"any",value:String(it.price??""),oninput:e=>set("price",e.target.value===""?null:Number(e.target.value))})):null,
          el("div",{class:"muted sl-e-hint"}, hint,
            w>0?el("button",{class:"btn btn-ghost btn-sm",type:"button",onclick:()=>{
              const st=Number(items[idx].step)||0, want=w*(Number(items[idx].every)||1)*1.15;
              set("have", st? Math.ceil(want/st)*st : Math.ceil(want)); draw(); }},"Use this"):null,
            el("button",{class:"btn btn-ghost btn-sm",type:"button",onclick:()=>{ items.splice(idx,1); draw(); }},"Remove"))));
      });
    });
    body.append(el("div",{class:"kbar",style:"margin-top:12px"},
      el("button",{class:"btn btn-ghost btn-sm",type:"button",onclick:()=>{ items.push({id:"i"+Date.now().toString(36),name:"New item",ing:"",every:1,have:1,step:1,unit:"pc"}); draw(); }},"Add an item"),
      S.saved?el("button",{class:"btn btn-ghost btn-sm",type:"button",onclick:()=>{ items=SL_DEFAULT.map(it=>({...it})); draw(); }},"Start over from the first plan"):null));
  };
  draw();
  openModal({title:"Edit the shopping list", body,
    footer:bk=>[el("button",{class:"btn btn-ghost",onclick:()=>bk.remove()},"Cancel"),
      el("button",{class:"btn btn-brass",onclick:async()=>{
        const clean=items.filter(it=>String(it.name||"").trim()).map(it=>({...it,name:String(it.name).trim()}));
        const ok=await slSave({items:clean, day}); if(ok){ bk.remove(); toast("Shopping list saved","ok"); go("shopping"); } }},"Save list")]});
}

/* for the Home tile: how many things to buy this week */
function slHomeCount(){
  try{ const S=slCfg(), use=slWeeklyUse(); return S.items.map(it=>slLine(it,S,use)).filter(l=>l.due && l.qty>0 && !l.check).length; }catch(_){ return null; }
}

/* styles for this screen (kept here so index.html stays almost untouched) */
(function(){ if(typeof document==="undefined") return; const st=document.createElement("style"); st.textContent=`
.fun-hero.h-shop{background:linear-gradient(135deg,#6a9f5b,#3f7a3a)}
.sl-sum{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;padding:16px 18px;margin-bottom:14px}
.sl-sum-n{display:flex;gap:26px}.sl-sum-n>div{display:flex;flex-direction:column}.sl-sum-n strong{font-size:22px;font-family:var(--disp)}.sl-sum-n span{font-size:12.5px;color:var(--bean)}
.sl-note{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:14px}
.sl-warn{border-color:var(--clay,#b54a1c)}
.sl-head{display:flex;align-items:baseline;gap:10px;margin-top:8px}.sl-head .muted{font-size:13px}
.sl-list{display:flex;flex-direction:column;gap:8px;margin-bottom:16px}
.sl-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 14px;cursor:pointer;margin:0}
.sl-cb{width:26px;height:26px;accent-color:var(--brass,#d35e2a);cursor:pointer;margin:0}
.sl-top{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline}
.sl-top strong{font-size:15.5px}.sl-buy{font-weight:700;font-size:15px;color:var(--brass-deep,#a6421a)}
.sl-sub{font-size:12.5px;margin-top:3px;line-height:1.35}
.sl-cost{font-size:13.5px;color:var(--bean);white-space:nowrap}
.sl-done{opacity:.55}.sl-done .sl-top strong,.sl-done .sl-buy{text-decoration:line-through}
.sl-dim .sl-row{cursor:default;grid-template-columns:1fr;opacity:.75}
.sl-later{margin:4px 0 10px}
.sl-edit-top{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:6px}.sl-edit-top select{width:auto;display:inline-block}
.sl-edit-h{margin:16px 0 6px}
.sl-edit-row{display:grid;grid-template-columns:1.3fr 1.5fr 1fr .8fr .8fr 1fr .8fr;gap:6px 8px;align-items:end;padding:8px 0;border-bottom:1px solid var(--line-soft,#eee)}
.sl-e-num{display:flex;flex-direction:column;gap:2px;font-size:11.5px;color:var(--bean)}
.sl-e-hint{grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px}
@media(max-width:760px){.sl-edit-row{grid-template-columns:1fr 1fr}.sl-e-name,.sl-e-ing{grid-column:1/-1}}
@media(max-width:640px){.sl-sum-n{gap:16px}.sl-row{padding:12px}.sl-cost{display:none}}
`; document.head.append(st); })();
