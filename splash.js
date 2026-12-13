/* build .9 — install prompts only; the vault intro lives in motion.js */
(() => {
  "use strict";
  const hide = () => document.querySelectorAll("#splash,.splash").forEach(el => el.remove());
  const narrow = () => matchMedia("(max-width: 760px)").matches;
  let deferred = null;
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; });
  function showInstall(anchor, label) {
    if (!anchor || document.querySelector(".install-pop")) return;
    const pop = document.createElement("div");
    pop.className = "install-pop";
    pop.innerHTML = '<button type="button" class="button primary">' + label + '</button>';
    pop.querySelector("button").addEventListener("click", async () => {
      pop.remove();
      if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (e) {} deferred = null; }
    });
    anchor.appendChild(pop);
  }
  function wire() {
    hide();
    const m = document.getElementById("install-mobile");
    const d = document.getElementById("install-dash");
    if (m) showInstall(m, "ثبّت التطبيق");
    if (d) showInstall(d, "ثبّت التطبيق");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire, { once: true });
  else wire();
})();
