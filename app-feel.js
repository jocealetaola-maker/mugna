/* App feel: small motion and feedback touches so the POS feels like a phone app.
   Based on 10 UI/UX tips Cel shared (Dec 28):
   1 pulse to confirm, 2 expand the same element, 3 crossfade icons with blur, 4 rubber-band past the edge,
   5 reveal with masks, 6 stage the focus, 7 frequency of use, 8 Fitts's law, 9 Hick's law, 10 Doherty threshold.
   Only transform, opacity and clip-path move, so it stays light on the staff tablet.
   Everything that moves is off when the device asks for reduced motion.
   Turn it all off on one device: localStorage.setItem("af_off","1") and reload. */
(function(){
  if (window.AppFeel) return;
  var off = false; try { off = localStorage.getItem("af_off") === "1"; } catch (_) {}
  var RM = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  function calm(){ return off || RM.matches; }
  function phone(){ return window.innerWidth <= 640; }
  var SPRING = "cubic-bezier(.2,1.1,.3,1)", OUT = "cubic-bezier(.2,.8,.2,1)";

  /* ---------------- styles ---------------- */
  var css = ""
  /* 8 Fitts's law: bigger targets for fingers */
  + "@media (pointer:coarse){"
  + " .qtybtn{width:40px;height:40px;border-radius:12px;font-size:18px}"
  + " .x{width:40px;height:40px}"
  + " .btn-sm{min-height:40px}"
  + " .chip{min-height:40px}"
  + " .pk-acts .btn{min-height:44px}"
  + "}"
  + ".modal .change-out + * .chip,.modal .kbar .chip{min-height:44px;padding:0 16px;font-size:15px;justify-content:center}"
  /* cart: Pay stays in view (sticky foot), item count, More */
  + ".cart-foot{position:sticky;bottom:0;margin:10px -18px -18px;padding:12px 18px 18px;background:#fcf9f5;box-shadow:0 -12px 22px -18px rgba(70,44,24,.45);border-top:1px solid var(--line);border-radius:0 0 var(--radius) var(--radius);z-index:2}"
  + "@media (max-width:640px){ .cart-foot{bottom:calc(-16px - env(safe-area-inset-bottom));padding-bottom:calc(16px + env(safe-area-inset-bottom));border-radius:0} }"
  + ".cart-foot.af-unstick{position:relative;box-shadow:none}"
  + ".cart-foot .btn-pay{margin-top:10px}"
  + ".btn-pay{position:relative;display:flex;align-items:center;justify-content:center;gap:12px}"
  + ".btn-pay .pay-amt{font-weight:700;opacity:.95}"
  + ".btn-pay .pay-amt::before{content:'·';margin-right:12px;opacity:.6}"
  + ".cart-count{display:inline-grid;place-items:center;min-width:24px;height:24px;padding:0 7px;margin-left:8px;border-radius:12px;background:var(--ink);color:#fff;font-size:13px;vertical-align:3px}"
  + ".cart-more{margin:10px 0 2px;border:1px solid var(--line);border-radius:12px;padding:0 12px;background:rgba(255,255,255,.45)}"
  + ".cart-more>summary{list-style:none;display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;font-weight:600;font-size:14px}"
  + ".cart-more>summary::-webkit-details-marker{display:none}"
  + ".cart-more>summary .muted{font-weight:400;font-size:12.5px;flex:1}"
  + ".cart-more>summary::after{content:'';width:8px;height:8px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin:-4px 4px 0 0;transition:transform .2s}"
  + ".cart-more[open]>summary::after{transform:rotate(-135deg);margin-top:4px}"
  + ".cart-more[open]{padding-bottom:10px}"
  /* 10 Doherty: busy buttons and the sale that is saving */
  + ".af-busy{pointer-events:none;color:transparent!important;position:relative}"
  + ".af-busy .di{opacity:0}"
  + ".af-busy::after,body.sale-saving .btn-pay::after{content:'';position:absolute;left:50%;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2.5px solid rgba(36,26,21,.25);border-top-color:#3a2a20;animation:afSpin .7s linear infinite}"
  + ".btn-brass.af-busy::after,.btn-primary.af-busy::after,.btn-danger.af-busy::after,body.sale-saving .btn-pay::after{border-color:rgba(255,255,255,.35);border-top-color:#fff}"
  + "body.sale-saving .btn-pay{pointer-events:none}"
  + "body.sale-saving .btn-pay>span{opacity:0;filter:blur(6px);transform:scale(.9)}"
  + ".btn-pay>span{transition:opacity .18s,filter .18s,transform .18s}"
  + "body.sale-saving .cart-acts,body.sale-saving #cartCard .lines,body.sale-saving #cartBar .btn{pointer-events:none;opacity:.55}"
  + "body.sale-saving #cartCard .cart-head h3::after{content:'Saving sale…';margin-left:10px;font:600 13px var(--ui);color:var(--bean)}"
  + "@keyframes afSpin{to{transform:rotate(360deg)}}"
  /* the sheet grab bar (phone) */
  + ".af-grab{display:none}"
  + "@media (max-width:640px){ .af-grab{display:block;position:sticky;top:0;z-index:3;height:22px;margin-bottom:-14px;touch-action:none;cursor:grab}"
  + " .af-grab::before{content:'';position:absolute;left:50%;top:8px;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:rgba(60,40,28,.25)}"
  + " .modal-head,#cartCard .cart-head{touch-action:pan-x} }"
  + "@media (prefers-reduced-motion:no-preference){"
  /* 6 stage the focus: dim first, then the card, then its parts one after another */
  + " html:not(.af-off) .modal-back{animation:afFade .2s ease-out backwards}"
  + " html:not(.af-off) .modal{animation:afPop .28s " + SPRING + " backwards}"
  + " html:not(.af-off) .modal-body>*{animation:afUp .3s " + OUT + " backwards}"
  + " html:not(.af-off) .modal-body>*:nth-child(2){animation-delay:.04s} html:not(.af-off) .modal-body>*:nth-child(3){animation-delay:.08s}"
  + " html:not(.af-off) .modal-body>*:nth-child(4){animation-delay:.11s} html:not(.af-off) .modal-body>*:nth-child(n+5){animation-delay:.14s}"
  + " html:not(.af-off) .modal-foot .btn-brass,html:not(.af-off) .modal-foot .btn-primary{animation:afSettle .42s " + SPRING + " .12s backwards}"
  + " @media (max-width:640px){ html:not(.af-off) .modal{animation:afSheet .34s " + SPRING + " backwards} }"
  /* 1 pulse to confirm */
  + " .af-pulse{animation:afPulse .42s " + SPRING + "}"
  + " .af-ring{animation:afRing .6s ease-out}"
  + " .af-in{animation:afIn .32s " + SPRING + " backwards}"
  /* 3 crossfade icons with blur */
  + " .af-tick .di,.fun-tabbar button.on .di{animation:afIcon .3s " + OUT + " backwards}"
  /* 5 reveal with masks */
  + " .af-reveal{animation:afMask .42s " + OUT + " backwards}"
  + " .af-reveal-x{animation:afMaskX .5s " + OUT + " backwards}"
  + " .af-page>*{animation:afFade .26s ease-out backwards}"
  + " .af-page>*:nth-child(2){animation-delay:.03s} .af-page>*:nth-child(3){animation-delay:.06s} .af-page>*:nth-child(4){animation-delay:.09s} .af-page>*:nth-child(n+5){animation-delay:.12s}"
  + " html:not(.af-off) .toast{animation:afToast .34s " + SPRING + " backwards}"
  + " html:not(.af-off) .toast.ok{animation:afToast .34s " + SPRING + " backwards,afRing .7s ease-out .25s}"
  + "}"
  + "@keyframes afFade{from{opacity:0}to{opacity:1}}"
  + "@keyframes afPop{from{opacity:0;transform:translateY(10px) scale(.96)}to{opacity:1;transform:none}}"
  + "@keyframes afSheet{from{transform:translateY(100%)}to{transform:none}}"
  + "@keyframes afUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}"
  + "@keyframes afSettle{0%{transform:scale(.92);opacity:.6}60%{transform:scale(1.03);opacity:1}100%{transform:none}}"
  + "@keyframes afPulse{0%{transform:scale(1)}35%{transform:scale(1.08)}100%{transform:scale(1)}}"
  + "@keyframes afRing{0%{box-shadow:0 0 0 0 rgba(194,96,40,.45)}100%{box-shadow:0 0 0 14px rgba(194,96,40,0)}}"
  + "@keyframes afIn{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}"
  + "@keyframes afIcon{from{opacity:0;filter:blur(4px);transform:scale(.6)}to{opacity:1;filter:none;transform:none}}"
  + "@keyframes afMask{from{clip-path:inset(0 0 100% 0);transform:translateY(40%)}to{clip-path:inset(0 0 0 0);transform:none}}"
  + "@keyframes afMaskX{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}"
  + "@keyframes afToast{from{opacity:0;transform:translateY(14px) scale(.94);clip-path:inset(0 40% 0 40% round 10px)}to{opacity:1;transform:none;clip-path:inset(0 0 0 0 round 10px)}}"
  /* sale done mark */
  + ".af-done{position:fixed;z-index:210;width:104px;height:104px;margin:-52px 0 0 -52px;border-radius:50%;background:rgba(92,128,88,.94);display:grid;place-items:center;pointer-events:none;box-shadow:0 18px 40px -16px rgba(40,60,36,.6)}"
  + ".af-done svg{width:58px;height:58px;fill:none;stroke:#fff;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}"
  + ".af-done path{stroke-dasharray:40;stroke-dashoffset:40;animation:afDraw .34s .12s ease-out forwards}"
  + "@keyframes afDraw{to{stroke-dashoffset:0}}"
  + ".af-ghost{position:absolute!important;margin:0!important;pointer-events:none!important;z-index:1}"
  + "@media (prefers-reduced-motion:reduce){ .af-done{display:none} .cart-more>summary::after{transition:none} .btn-pay>span{transition:none} }"
  + "html.af-off .af-done{display:none}";
  function addStyle(){ if (document.getElementById("af-style")) return; var st = document.createElement("style"); st.id = "af-style"; st.textContent = css; document.head.appendChild(st); }
  addStyle();
  if (off) document.documentElement.classList.add("af-off");

  /* ---------------- helpers ---------------- */
  function retrigger(node, cls){ if (!node || calm()) return; node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls);
    node.addEventListener("animationend", function h(e){ if (e.target !== node) return; node.classList.remove(cls); node.removeEventListener("animationend", h); }); }
  function pulse(node){ retrigger(node, "af-pulse"); }
  function anim(node, frames, opts){ if (!node || !node.animate || calm()) return null; try { return node.animate(frames, opts); } catch (_) { return null; } }

  /* 3 crossfade with blur: swap what a node shows (icon or label) */
  function swap(node, content){
    if (!node) return;
    var put = function(){ if (typeof content === "string") node.textContent = content; else { node.innerHTML = ""; node.append(content); } };
    if (calm() || !node.animate) return put();
    var a = node.animate([{ opacity: 1, filter: "blur(0)" }, { opacity: 0, filter: "blur(5px)" }], { duration: 110, easing: "ease-in" });
    a.onfinish = function(){ put(); node.animate([{ opacity: 0, filter: "blur(5px)", transform: "scale(.85)" }, { opacity: 1, filter: "blur(0)", transform: "none" }], { duration: 200, easing: OUT }); };
  }

  /* ---------------- 10 Doherty: answer every tap at once ---------------- */
  var busy = new Set();
  function clearBusy(node){ node._afBusy = false; node.classList.remove("af-busy"); node.removeAttribute("aria-busy"); busy.delete(node); }
  function wrapClick(fn, node){
    if (!node || node.tagName !== "BUTTON") return fn;
    return function(e){
      if (node._afBusy) { e && e.preventDefault && e.preventDefault(); return; }   // a second tap while it's still saving
      var r = fn.apply(this, arguments);
      if (r && typeof r.then === "function") {
        node._afBusy = true; busy.add(node);
        var t = setTimeout(function(){ if (node._afBusy && node.isConnected) { node.classList.add("af-busy"); node.setAttribute("aria-busy", "true"); } }, 160);
        var cap = setTimeout(function(){ clearBusy(node); }, 10000);
        var done = function(){ clearTimeout(t); clearTimeout(cap); clearBusy(node); };
        r.then(done, done);
      }
      return r;
    };
  }

  /* where the last tap was, so a new window can grow out of it */
  var lastTap = null;
  document.addEventListener("pointerdown", function(e){
    var t = e.target && e.target.closest && e.target.closest("button,.prod,.dh-tile,.app-ico,.fun-hero,.xw-tile,[role=button],a");
    if (!t) return; var r = t.getBoundingClientRect();
    lastTap = { el: t, rect: r, at: Date.now() };
  }, true);

  /* ---------------- 2 + 6: new windows grow out of what you tapped, focus staged ---------------- */
  function onModal(back){
    var m = back.querySelector(".modal"); if (!m) return;
    // whatever started this window is now waiting on it, so it isn't "busy" any more
    busy.forEach(function(b){ if (!back.contains(b)) clearBusy(b); });
    if (phone()) { addGrab(m, function(){ var x = m.querySelector(".modal-head .x"); if (x) { x.click(); return true; } return false; }); return; }
    if (calm() || !lastTap || Date.now() - lastTap.at > 700 || !lastTap.el.isConnected || back.contains(lastTap.el)) return;
    var r = lastTap.rect, f = m.getBoundingClientRect(); if (!f.width || !r.width) return;
    var dx = (r.left + r.width / 2) - (f.left + f.width / 2), dy = (r.top + r.height / 2) - (f.top + f.height / 2);
    var s = Math.max(.15, Math.min(.6, r.width / f.width));
    m.style.animation = "none";
    anim(m, [{ transform: "translate(" + dx + "px," + dy + "px) scale(" + s + ")", opacity: 0, borderRadius: "28px" },
             { opacity: 1, offset: .35 },
             { transform: "none", opacity: 1, borderRadius: "18px" }], { duration: 340, easing: SPRING });
  }

  /* ---------------- 4 rubber-band: pull a sheet down to close, it resists past the top ---------------- */
  function addGrab(sheet, close){
    if (sheet.querySelector(":scope > .af-grab")) return;
    var g = document.createElement("div"); g.className = "af-grab"; g.setAttribute("aria-hidden", "true");
    sheet.insertBefore(g, sheet.firstChild);
    var handles = [g]; var h = sheet.querySelector(".modal-head,.cart-head"); if (h) handles.push(h);
    handles.forEach(function(hd){ dragSheet(hd, sheet, close); });
  }
  function dragSheet(handle, sheet, close){
    var y0 = null, t0 = 0, dy = 0, id = null;
    handle.addEventListener("pointerdown", function(e){
      if (!phone() || e.button > 0) return;
      if (e.target.closest("button,input,select,textarea,a") ) return;
      y0 = e.clientY; t0 = Date.now(); dy = 0; id = e.pointerId;
      try { handle.setPointerCapture(id); } catch (_) {}
      sheet.style.transition = "none"; sheet.style.animation = "none";
    });
    handle.addEventListener("pointermove", function(e){
      if (y0 == null || e.pointerId !== id) return;
      var raw = e.clientY - y0;
      dy = raw >= 0 ? raw : -Math.pow(-raw, .62);       // past the top edge it stretches less and less
      sheet.style.transform = "translateY(" + dy + "px)";
    });
    var end = function(e){
      if (y0 == null || (e && e.pointerId !== id)) return;
      var v = dy / Math.max(1, Date.now() - t0); y0 = null;
      var shut = dy > 110 || (dy > 40 && v > .6);
      if (shut) {
        var a = anim(sheet, [{ transform: "translateY(" + dy + "px)" }, { transform: "translateY(110%)" }], { duration: 180, easing: "ease-in", fill: "forwards" });
        var go = function(){
          sheet.style.transition = "none"; sheet.style.transform = "";
          var closed = close(); void sheet.offsetWidth;
          if (a) try { a.cancel(); } catch (_) {}
          requestAnimationFrame(function(){ sheet.style.transition = ""; });
          if (!closed) back();
        };
        if (a) a.onfinish = go; else go();
      } else back();
      function back(){
        var from = sheet.style.transform; sheet.style.transform = ""; sheet.style.transition = "";
        if (from && dy !== 0) anim(sheet, [{ transform: from }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,1.4,.4,1)" });
      }
    };
    handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
  }

  /* ---------------- 2 expand: a Home tile grows into the page it opens ---------------- */
  function homeExpand(tile){
    if (calm() || !tile || !tile.isConnected) return;
    var sq = tile.querySelector(".ai-sq") || tile;
    var r = sq.getBoundingClientRect(); if (!r.width) return;
    var cs = getComputedStyle(sq);
    var bg = cs.backgroundImage && cs.backgroundImage !== "none" ? cs.backgroundImage : cs.backgroundColor;
    if (!bg || bg === "rgba(0, 0, 0, 0)") bg = "rgba(253,250,246,.98)";
    setTimeout(function(){
      if (!window.State || State.section === "apphome") return;     // it opened a window, not a page
      var W = window.innerWidth, H = window.innerHeight;
      var o = document.createElement("div"); o.setAttribute("aria-hidden", "true");
      o.style.cssText = "position:fixed;left:0;top:0;width:" + W + "px;height:" + H + "px;z-index:95;pointer-events:none;transform-origin:0 0;border-radius:0";
      o.style.background = bg;
      document.body.appendChild(o);
      var a = anim(o, [{ transform: "translate(" + r.left + "px," + r.top + "px) scale(" + (r.width / W) + "," + (r.height / H) + ")", opacity: 1, borderRadius: "40px" },
                       { transform: "none", opacity: .9, offset: .55, borderRadius: "0" },
                       { transform: "none", opacity: 0, borderRadius: "0" }], { duration: 420, easing: OUT });
      if (a) a.onfinish = function(){ o.remove(); }; else o.remove();
      setTimeout(function(){ if (o.isConnected) o.remove(); }, 900);
    }, 0);
  }
  document.addEventListener("click", function(e){
    if (!window.State || State.section !== "apphome") return;
    var t = e.target && e.target.closest && e.target.closest(".dh-tile,.app-ico,.fun-hero,.xw-tile");
    if (t) homeExpand(t);
  }, true);

  /* ---------------- 1 pulse: the sale is done ---------------- */
  function saleDone(){
    if (calm()) return;
    var c = document.getElementById("cartCard"), x = window.innerWidth / 2, y = window.innerHeight / 2;
    if (c && !phone()) { var r = c.getBoundingClientRect(); if (r.width) { x = r.left + r.width / 2; y = Math.min(window.innerHeight - 90, r.top + Math.min(r.height, window.innerHeight) / 2); } }
    var d = document.createElement("div"); d.className = "af-done"; d.setAttribute("aria-hidden", "true");
    d.style.left = x + "px"; d.style.top = y + "px";
    d.innerHTML = '<svg viewBox="0 0 24 24"><g filter="url(#di-r1)"><path d="M5 12.5l4.5 4.5L19 7.5"/></g></svg>';
    document.body.appendChild(d);
    var a = anim(d, [{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.08)", opacity: 1, offset: .3 }, { transform: "scale(1)", opacity: 1, offset: .75 }, { transform: "scale(.9)", opacity: 0 }], { duration: 900, easing: "ease-out" });
    if (a) a.onfinish = function(){ d.remove(); }; setTimeout(function(){ if (d.isConnected) d.remove(); }, 1400);
  }

  /* ---------------- 2 expand: order tickets move smoothly, a handed-over ticket folds away ---------------- */
  var tixMemo = new WeakMap();
  function ticketsFlip(wrap){
    var grid = wrap.querySelector(".pk-grid");
    var now = {}; var wr = wrap.getBoundingClientRect();
    if (grid) Array.prototype.forEach.call(grid.querySelectorAll(".pk-ticket[data-pk]"), function(t){
      var r = t.getBoundingClientRect(); now[t.getAttribute("data-pk")] = { el: t, x: r.left - wr.left, y: r.top - wr.top, w: r.width, h: r.height };
    });
    var before = tixMemo.get(wrap);
    if (before && !calm()) {
      Object.keys(now).forEach(function(k){
        var a = now[k], b = before[k];
        if (!b) { retrigger(a.el, "af-in"); return; }
        var dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) anim(a.el, [{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], { duration: 320, easing: OUT });
      });
      Object.keys(before).forEach(function(k){
        if (now[k] || !before[k].clone) return;
        var b = before[k], g = b.clone;
        if (getComputedStyle(wrap).position === "static") wrap.style.position = "relative";
        g.className = "card af-ghost"; g.removeAttribute("data-pk"); g.setAttribute("aria-hidden", "true"); g.inert = true;
        g.style.left = b.x + "px"; g.style.top = b.y + "px"; g.style.width = b.w + "px"; g.style.height = b.h + "px";
        wrap.appendChild(g);
        var a = anim(g, [{ transform: "none", opacity: 1 }, { transform: "scale(.86) translateY(-8px)", opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" });
        if (a) a.onfinish = function(){ g.remove(); }; else g.remove();
      });
    }
    Object.keys(now).forEach(function(k){ now[k].clone = now[k].el.cloneNode(true); delete now[k].el; });
    tixMemo.set(wrap, now);
  }
  var lastTick = null;

  /* 8 Fitts: the order's Pay stays at the bottom of the screen, but only once enough of the order is in view
     (otherwise it would float over the order's own title) */
  var footRaf = 0;
  function footFit(){
    footRaf = 0;
    var c = document.getElementById("cartCard"), f = c && c.querySelector(".cart-foot"); if (!f) return;
    if (phone()) { f.classList.remove("af-unstick"); return; }
    var top = c.getBoundingClientRect().top;
    f.classList.toggle("af-unstick", top > window.innerHeight - f.offsetHeight - 120);
  }
  function footSoon(){ if (!footRaf) footRaf = requestAnimationFrame(footFit); }
  window.addEventListener("scroll", footSoon, { passive: true }); window.addEventListener("resize", footSoon);

  /* ---------------- install once the app's own script has run ---------------- */
  function install(){
    // 1 pulse: a tapped drink and the order count both answer
    if (typeof window.addToCart === "function" && !window.addToCart._af) {
      var add = window.addToCart;
      window.addToCart = function(it){
        var r = add.apply(this, arguments);
        if (lastTap && Date.now() - lastTap.at < 1500 && lastTap.el.classList && lastTap.el.classList.contains("prod")) retrigger(lastTap.el, "af-ring");
        pulse(document.getElementById("cartCount"));
        var bar = document.getElementById("cartBar"); if (bar && phone()) pulse(bar.querySelector("strong"));
        var lines = document.querySelectorAll("#cartCard .cline"); retrigger(lines[lines.length - 1], "af-in");
        return r;
      };
      window.addToCart._af = true;
    }
    // 3 + 1: a ticked item's check fades in sharp out of a blur
    if (typeof window.pkTick === "function" && !window.pkTick._af) {
      var tick = window.pkTick;
      window.pkTick = function(p, idx){ lastTick = { id: String(p && p.id), idx: idx, at: Date.now() }; return tick.apply(this, arguments); };
      window.pkTick._af = true;
    }
    if (typeof window.drawParked === "function" && !window.drawParked._af) {
      var dp = window.drawParked;
      window.drawParked = function(wrap){
        var r = dp.apply(this, arguments);
        try {
          ticketsFlip(wrap);
          // the list is drawn twice (at once, then when the server answers): the check carries on where it was
          if (lastTick && Date.now() - lastTick.at < 700 && !calm()) {
            var t = wrap.querySelector('.pk-ticket[data-pk="' + lastTick.id + '"] .pk-line[data-i="' + lastTick.idx + '"]');
            if (t && t.classList.contains("made")) {
              var gone = Date.now() - lastTick.at; t.classList.add("af-tick");
              var di = t.querySelector(".pk-box .di"); if (di) di.style.animationDelay = (-gone) + "ms";
              var bx = t.querySelector(".pk-box"); if (bx && gone < 60) pulse(bx);
            }
          }
        } catch (_) {}
        return r;
      };
      window.drawParked._af = true;
    }
    // 5 reveal + 6 stage: a page fades in part by part, its title slides up out of a mask
    if (typeof window.go === "function" && !window.go._af) {
      var g0 = window.go;
      window.go = function(id){
        var same = window.State && State.section === id;
        busy.forEach(function(b){ clearBusy(b); });
        var r = g0.apply(this, arguments);
        try {
          var sc = document.getElementById("screen");
          if (sc && !same && !calm()) {
            sc.classList.remove("af-page"); void sc.offsetWidth; sc.classList.add("af-page");
            clearTimeout(sc._afT); sc._afT = setTimeout(function(){ sc.classList.remove("af-page"); }, 700);
            var h = sc.querySelector(".fun-sub"); h = h && h.previousElementSibling;
            if (h) retrigger(h, "af-reveal");
            var tb = sc.querySelector(".topbar h1,.topbar h2"); if (tb) retrigger(tb, "af-reveal");
          }
          var cc = document.getElementById("cartCard"); if (cc && phone()) addGrab(cc, function(){ document.body.classList.remove("cart-open"); return true; });
        } catch (_) {}
        return r;
      };
      window.go._af = true;
    }
    // the phone order sheet is drawn again on every change: keep its grab bar
    if (typeof window.drawCart === "function" && !window.drawCart._af) {
      var dc = window.drawCart;
      window.drawCart = function(){ var r = dc.apply(this, arguments); footFit(); try { var cc = document.getElementById("cartCard"); if (cc && phone()) addGrab(cc, function(){ document.body.classList.remove("cart-open"); return true; }); } catch (_) {} return r; };
      window.drawCart._af = true;
    }
    // new windows
    var root = document.getElementById("modalRoot");
    if (root && !root._af) {
      root._af = true;
      new MutationObserver(function(list){
        list.forEach(function(m){
          Array.prototype.forEach.call(m.addedNodes, function(n){ if (n.nodeType === 1 && n.classList.contains("modal-back")) onModal(n); });
        });
      }).observe(root, { childList: true });
      // a full-screen overlay (customer menu, PIN pad) also means the tapped button is now waiting on someone
      new MutationObserver(function(list){
        list.forEach(function(m){ Array.prototype.forEach.call(m.addedNodes, function(n){
          if (n.nodeType !== 1 || /af-|toast/.test(n.className || "")) return;
          busy.forEach(function(b){ if (!n.contains(b)) clearBusy(b); });
        }); });
      }).observe(document.body, { childList: true });
      // 5 reveal: the change amount wipes in each time it changes
      new MutationObserver(function(list){
        list.forEach(function(m){
          var t = m.target; if (!(t.classList && t.classList.contains("change-out"))) return;
          var f = t.firstElementChild; if (f) retrigger(f.querySelector("strong") || f, "af-reveal");
        });
      }).observe(root, { childList: true, subtree: true });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install); else setTimeout(install, 0);

  window.AppFeel = { wrapClick: wrapClick, pulse: pulse, swap: swap, saleDone: saleDone, install: install };
})();
