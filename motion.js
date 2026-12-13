/* build v11 — 4.5s vault intro, once per session */
(() => {
  if (window.__so7baIntro) return;
  window.__so7baIntro = true;
  try {
    if (sessionStorage.getItem("so7ba_intro_seen")) {
      const v = document.querySelector(".vault") || document.getElementById("vault");
      if (v) v.remove();
      window.so7baVault = window.so7baVault || {};
      window.so7baVault.setGreeting = function () {};
      window.so7baVault.clear = function () {};
      window.so7baVault._reveal = function () {};
      return;
    }
    sessionStorage.setItem("so7ba_intro_seen", "1");
  } catch (e) {}
  const TOTAL = 4500;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  function pickVault(){ return document.querySelector(".vault") || document.getElementById("vault"); }
  let vault = pickVault();
  if (!vault) {
    vault = document.createElement("div");
    vault.className = "vault"; vault.id = "vault"; vault.setAttribute("aria-hidden","true");
    vault.innerHTML = '<canvas class="vault-canvas" aria-hidden="true"></canvas><div class="vault-inner"></div>';
    document.body.appendChild(vault);
  }
  const inner = vault.querySelector(".vault-inner");
  if (!inner) { const d = document.createElement("div"); d.className="vault-inner"; vault.appendChild(d); }
  const canvas = vault.querySelector(".vault-canvas");
  if (!canvas) { const c = document.createElement("canvas"); c.className="vault-canvas"; vault.prepend(c); }
  const cv = vault.querySelector(".vault-canvas");
  if (!vault.querySelector(".vault-skip")) {
    vault.insertAdjacentHTML("beforeend", '<button type="button" class="vault-skip" aria-label="تخطي">تخطي</button>');
  }
  const skipBtn = vault.querySelector(".vault-skip");
  let done = false, raf = 0, parts = [], ctx = null, cw = 0, ch = 0;
  function resize(){ if (!cv) return; const dpr = Math.min(2, devicePixelRatio || 1);
    cw = innerWidth; ch = innerHeight; cv.width = cw * dpr; cv.height = ch * dpr;
    const c = cv.getContext("2d"); if (c) { c.setTransform(dpr,0,0,dpr,0,0); ctx = c; } }
  function seed(){ parts = [];
    for (let i = 0; i < (reduced ? 0 : 70); i++) parts.push({
      x: Math.random() * cw, y: Math.random() * ch,
      r: .8 + Math.random() * 2.2, vy: .25 + Math.random() * .8,
      vx: (Math.random() - .5) * .5, a: .25 + Math.random() * .55 }); }
  function draw(){
    if (!ctx || done) return;
    ctx.clearRect(0, 0, cw, ch);
    for (const p of parts) {
      p.x += p.vx; p.y -= p.vy;
      if (p.y < -4) { p.y = ch + 4; p.x = Math.random() * cw; }
      if (p.x < -4) p.x = cw + 4; if (p.x > cw + 4) p.x = -4;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832);
      ctx.fillStyle = "rgba(94,234,212," + p.a + ")"; ctx.fill();
    }
    raf = requestAnimationFrame(draw);
  }
  function stop(){ cancelAnimationFrame(raf); }
  function finish(){
    if (done) return; done = true; stop();
    removeEventListener("resize", resize);
    vault.classList.remove("open");
    vault.classList.add("done");
    vault.setAttribute("aria-hidden","true");
    setTimeout(() => { if (vault.parentNode) vault.remove(); }, 1200);
    if (window.so7baVault && window.so7baVault._reveal) window.so7baVault._reveal();
  }
  function start(){
    if (done) return;
    resize(); seed(); draw();
    addEventListener("resize", resize, { once: true });
    vault.classList.add("open");
    vault.setAttribute("aria-hidden","false");
    const ticks = vault.querySelector(".vault-ticks");
    if (ticks && !ticks.children.length) {
      let html = "";
      for (let i = 0; i < 36; i++) html += '<span style="--a:' + (i * 10) + 'deg"></span>';
      ticks.innerHTML = html;
    }
    const greet = vault.querySelector("#vault-greet");
    if (greet) greet.textContent = "Welcome back · SO7BA";
    try { if (window.so7baSound && window.so7baSound.unlock) window.so7baSound.unlock(); } catch (e) {}
    setTimeout(finish, reduced ? 400 : TOTAL);
  }
  vault.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest(".vault-skip")) { finish(); return; }
    if (!done) finish();
  }, { once: false });
  if (skipBtn) skipBtn.addEventListener("click", (e) => { e.stopPropagation(); finish(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  window.so7baVault = window.so7baVault || {};
  window.so7baVault.setGreeting = function (t) {
    const el = vault.querySelector("[data-vault-label]");
    if (el && t) el.textContent = esc(t);
  };
  window.so7baVault.clear = function () { done = true; stop(); };
  window.so7baVault._reveal = function () {};
})();
