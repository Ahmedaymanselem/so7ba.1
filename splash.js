/* SO7BA - cinematic intro splash + prominent install experience.
   Layered on top of v2 (motion.js vault, app.js install). Safe to remove:
   deleting this file and its <script> tag leaves the app fully working. */
(function () {
  "use strict";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var HOLD = 2500; /* ~2.5s cinematic intro */

  function lang() {
    return (document.documentElement.lang || "ar") === "en" ? "en" : "ar";
  }
  function t(ar, en) { return lang() === "en" ? en : ar; }

  /* ---------------- cinematic splash ---------------- */
  var splash = null, splashTimer = null, splashDone = false;

  function dismissSplash(instant) {
    if (!splash || splashDone) return;
    splashDone = true;
    clearTimeout(splashTimer);
    var done = splash;
    splash.classList.add("done");
    if (instant) done.classList.add("instant");
    setTimeout(function () { done.remove(); }, instant ? 260 : 520);
    splash = null;
    try { window.so7baVault && window.so7baVault.clear && window.so7baVault.clear(); } catch (e) {}
  }

  function startParticles(ctx, W, H) {
    var dots = [], i;
    var N = Math.min(90, Math.max(24, Math.floor(W * H / 16000)));
    for (i = 0; i < N; i++) {
      dots.push({
        x: Math.random() * W, y: Math.random() * H,
        r: Math.random() * 2 + 0.6,
        vx: (Math.random() - 0.5) * 0.35, vy: -(Math.random() * 0.45 + 0.12),
        a: Math.random() * 0.55 + 0.15
      });
    }
    var raf = 0, last = performance.now();
    function frame(now) {
      var dt = Math.min(50, now - last); last = now;
      ctx.clearRect(0, 0, W, H);
      for (var j = 0; j < dots.length; j++) {
        var d = dots[j];
        d.x += d.vx * dt / 16; d.y += d.vy * dt / 16;
        if (d.y < -4) { d.y = H + 4; d.x = Math.random() * W; }
        if (d.x < -4) d.x = W + 4; else if (d.x > W + 4) d.x = -4;
        ctx.globalAlpha = d.a;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return function stop() { cancelAnimationFrame(raf); };
  }

  function showSplash() {
    if (splashDone || reduce) return;
    var node = document.createElement("div");
    node.className = "splash";
    node.id = "splash";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "SO7BA");
    node.innerHTML =
      '<canvas class="splash-canvas" aria-hidden="true"></canvas>' +
      '<div class="splash-inner">' +
        '<div class="splash-mark" aria-hidden="true"><img src="./assets/icon-192.png" alt="">' +
          '<span class="splash-ring r1"></span><span class="splash-ring r2"></span></div>' +
        '<div class="splash-brand" dir="ltr">SO<span>7</span>BA</div>' +
        '<div class="splash-sub">Software &amp; Web Solutions</div>' +
        '<div class="splash-line"><i></i></div>' +
      '</div>' +
      '<button type="button" class="splash-skip">' + t("تخطي", "Skip") + '</button>';
    document.body.append(node);
    splash = node;

    var canvas = node.querySelector(".splash-canvas");
    var stop = null;
    function sizeCanvas() {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var W = node.clientWidth || window.innerWidth, H = node.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
      canvas.style.width = W + "px"; canvas.style.height = H + "px";
      var ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#a7f3e8";
      if (stop) stop();
      stop = startParticles(ctx, W, H);
    }
    sizeCanvas();
    window.addEventListener("resize", sizeCanvas, { passive: true });
    node.addEventListener("click", function (e) { if (!e.target.closest(".splash-skip")) dismissSplash(true); });

    var skip = node.querySelector(".splash-skip");
    skip.addEventListener("click", function (e) { e.stopPropagation(); dismissSplash(true); });

    /* sound: reuse the existing unlock sound, only when the user already interacted
       (sound.js gates autoplay: muted by default until first tap) */
    try { window.so7baSound && window.so7baSound.play && window.so7baSound.play("unlock"); } catch (e) {}

    splashTimer = setTimeout(function () { dismissSplash(false); }, HOLD);
    setTimeout(function () { /* hard failsafe: never trap the app behind the splash */
      if (splash) { splash.remove(); splash = null; }
    }, HOLD + 1500);
  }
  /* ---------------- install experience ---------------- */
  var deferredPrompt = null;
  var installed = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  var ios = /iphone|ipad|ipod/i.test(window.navigator.userAgent) && !window.MSStream;
  var buttons = [];

  function refreshInstallButtons() {
    var show = !installed;
    buttons.forEach(function (b) { b.hidden = !show; });
  }

  function openIosGuide() {
    var guide = document.getElementById("ios-install-dialog");
    if (!guide) return;
    if (typeof guide.showModal === "function") { if (!guide.open) guide.showModal(); }
    else guide.setAttribute("open", "");
  }

  async function installNow() {
    if (deferredPrompt) {
      var prompt = deferredPrompt;
      deferredPrompt = null;
      try { await prompt.prompt(); } catch (e) {}
      refreshInstallButtons();
      return;
    }
    if (ios) { openIosGuide(); return; }
    var help = document.getElementById("install-help");
    if (help) {
      help.hidden = false;
      help.textContent = t(
        "من قائمة المتصفح، اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إذا ظهر الخيار.",
        "From the browser menu choose Install app or Add to Home Screen if the option appears.");
    }
    var settings = document.getElementById("settings-dialog");
    if (settings && !settings.open) {
      try { settings.showModal(); } catch (e) {}
    }
  }

  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
    refreshInstallButtons();
  });
  window.addEventListener("appinstalled", function () {
    installed = true;
    refreshInstallButtons();
  });

  function bindInstall() {
    /* #install already has its own handler in app.js (which also handles iOS);
       we only bind the new mobile-menu and dashboard buttons here. */
    ["install-mobile", "install-dash"].forEach(function (id) {
      var btn = document.getElementById(id);
      if (btn && buttons.indexOf(btn) < 0 && !btn.dataset.splashBound) {
        btn.dataset.splashBound = "1";
        buttons.push(btn);
        btn.addEventListener("click", function (e) { e.preventDefault(); installNow(); });
      }
    });
    var headerBtn = document.getElementById("install");
    if (headerBtn && buttons.indexOf(headerBtn) < 0) buttons.push(headerBtn);
    refreshInstallButtons();
    var header = document.getElementById("install");
    if (header && !header.textContent.trim()) header.textContent = t("تثبيت التطبيق", "Install App");
  }

  function boot() {
    bindInstall();
    showSplash();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  document.addEventListener("so7ba:lang", function () {
    var skip = document.querySelector(".splash-skip");
    if (skip) skip.textContent = t("تخطي", "Skip");
    refreshInstallButtons();
  });

  window.so7baSplash = { dismiss: dismissSplash, install: installNow };
})();