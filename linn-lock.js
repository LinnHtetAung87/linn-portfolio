(function(){
  var KEY='linnUnlockedAt', TTL=24*60*60*1000;
  try{ var t=+localStorage.getItem(KEY); if(t && Date.now()-t<TTL) return; }catch(e){}
  var CH='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789#@$%&*+=?';
  function rnd(n){var s='';for(var i=0;i<n;i++)s+=CH[Math.floor(Math.random()*CH.length)];return s;}
  function scrambleText(s){return s.replace(/[A-Za-z0-9\u1000-\u109F]/g,function(){return CH[Math.floor(Math.random()*CH.length)];});}
  function walk(root){
    var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
      var p=n.parentNode; if(!p) return NodeFilter.FILTER_REJECT;
      var tag=p.nodeName; if(tag==='SCRIPT'||tag==='STYLE'||tag==='TEXTAREA'||tag==='OPTION') return NodeFilter.FILTER_REJECT;
      if(p.closest && p.closest('#linn-lock')) return NodeFilter.FILTER_REJECT;
      return /\S/.test(n.nodeValue)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT;
    }});
    var nodes=[]; while(w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach(function(n){ n.nodeValue=scrambleText(n.nodeValue); });
  }
  function lock(){
    if(document.getElementById('linn-lock')) return;
    document.title=scrambleText(document.title||'Locked');
    walk(document.body);
    var busy=false;
    var obs=new MutationObserver(function(muts){ if(busy) return; busy=true; try{
      muts.forEach(function(m){
        if(m.type==='characterData'){ var p=m.target.parentNode; if(p&&!(p.closest&&p.closest('#linn-lock'))) m.target.nodeValue=scrambleText(m.target.nodeValue); }
        m.addedNodes&&m.addedNodes.forEach(function(n){ if(n.nodeType===3){var p=n.parentNode; if(p&&!(p.closest&&p.closest('#linn-lock'))) n.nodeValue=scrambleText(n.nodeValue);} else if(n.nodeType===1 && n.id!=='linn-lock') walk(n); });
      }); }finally{ busy=false; }
    });
    obs.observe(document.body,{childList:true,subtree:true,characterData:true});
    var d=document.createElement('div'); d.id='linn-lock';
    d.setAttribute('style','position:fixed;inset:0;z-index:2147483647;background:rgba(10,10,20,.55);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif');
    d.innerHTML='<div style="background:#14142b;color:#fff;padding:28px;border-radius:16px;width:min(340px,90vw);text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5)">'
      +'<div style="font-size:40px">🔒</div>'
      +'<div style="font-size:18px;font-weight:700;margin:8px 0 4px">Password</div>'
      +'<div style="font-size:13px;opacity:.75;margin-bottom:16px">'+rnd(24)+'</div>'
      +'<input id="linn-lock-pw" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Password" inputmode="text" enterkeyhint="go" style="width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #444;background:#0d0d1f;color:#fff;font-size:16px;pointer-events:auto;-webkit-user-select:text;user-select:text;touch-action:manipulation;-webkit-text-security:disc">'
      +'<div id="linn-lock-err" style="color:#ff7b7b;font-size:13px;min-height:18px;margin:8px 0"></div>'
      +'<button id="linn-lock-btn" style="width:100%;padding:12px;border:0;border-radius:10px;background:#6c5ce7;color:#fff;font-size:16px;font-weight:700;cursor:pointer">Unlock</button>'
      +'<button id="linn-lock-prompt" style="width:100%;padding:12px;margin-top:10px;border:1px solid #555;border-radius:10px;background:transparent;color:#fff;font-size:15px;cursor:pointer">⌨️ Password ရိုက်ရန် နှိပ်ပါ</button></div>';
    document.body.appendChild(d);
    document.body.style.overflow='hidden';
    var input=d.querySelector('#linn-lock-pw'), btn=d.querySelector('#linn-lock-btn'), err=d.querySelector('#linn-lock-err'), pbtn=d.querySelector('#linn-lock-prompt');
    function attempt(given){
      var pw=(typeof given==='string')?given:input.value; if(!pw){err.textContent='Password ထည့်ပါ';return;}
      btn.disabled=true; btn.textContent='...'; err.textContent='';
      fetch('https://linn-portfolio-lac.vercel.app/api/unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})})
        .then(function(r){ if(r.ok){ try{localStorage.setItem(KEY,String(Date.now()));}catch(e){} location.reload(); }
          else { err.textContent='Password မှားနေတယ်'; btn.disabled=false; btn.textContent='Unlock'; input.select(); } })
        .catch(function(){ err.textContent='Network error — ထပ်ကြိုးစားပါ'; btn.disabled=false; btn.textContent='Unlock'; });
    }
    btn.addEventListener('click',function(){attempt();});
    pbtn.addEventListener('click',function(){ var v=window.prompt('Password'); if(v) attempt(v); });
    input.addEventListener('keydown',function(e){ if(e.key==='Enter') attempt(); });
    // No autofocus: on Android Chrome a programmatically focused input
    // often will not open the keyboard when tapped. Focus on tap instead.
    input.addEventListener('click',function(){ input.focus(); });
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',lock); else lock();
})();
