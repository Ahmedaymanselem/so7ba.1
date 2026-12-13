/* SO7BA - the opening moment: the vault dial, the bloom, then the iris opens. */
(function () {
  "use strict";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* the reference clip runs five to seven seconds: dial, bloom, iris */
  var HOLD = 4600, IRIS = 1100, FAILSAFE = 8200;
  var timerA = null, timerB = null, timerC = null;

  function markup(greeting) {
    return '<div class="vault-bloom"></div>' +
      '<div class="vault-inner">' +
      '<div class="vault-greet" id="vault-greet"></div>' +
      '<div class="vault-dial"><div class="vault-ring a"></div><div class="vault-ring b"></div>' +
      '<div class="vault-key"><svg viewBox="0 0 24 24"><path d="M12 3.5c3.6 0 6.5 2.9 6.5 6.5v10.5H5.5V10c0-3.6 2.9-6.5 6.5-6.5z"/>' +
      '<circle cx="12" cy="13.4" r="2.1"/><path d="M12 15.5v3"/></svg></div></div>' +
      '<div class="vault-lab">بيفتح الخزنة</div><div class="vault-bar"><i></i></div>' +
      '<button class="vault-skip" type="button">تخطي</button></div>';
  }

  function clear() {
    clearTimeout(timerA); clearTimeout(timerB); clearTimeout(timerC);
    document.querySelectorAll(".vault").forEach(function (node) { node.remove(); });
  }

  function close(node, instant) {
    if (!node || node.classList.contains("done")) return;
    clearTimeout(timerA);
    node.classList.add("done");
    if (instant) node.classList.add("instant");
    clearTimeout(timerB);
    timerB = setTimeout(function () { node.remove(); }, instant ? 260 : IRIS + 60);
  }

  function start(node) {
    var greet = node.querySelector(".vault-greet");
    if (greet && !greet.textContent) greet.textContent = window.so7baVault.greeting || "أهلًا بيك";
    window.so7baSound?.play("unlock");
    node.addEventListener("click", function () { close(node, true); });
    node.addEventListener("keydown", function (event) {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") close(node, true);
    });
    clearTimeout(timerA);
    timerA = setTimeout(function () { close(node); }, HOLD);
    clearTimeout(timerC);
    /* whatever happens with the animation, the app is never held hostage */
    timerC = setTimeout(function () { clear(); }, FAILSAFE);
  }

  function play() {
    if (reduce) return;
    try {
      clear();
      var node = document.createElement("div");
      node.className = "vault";
      node.id = "vault";
      node.setAttribute("aria-hidden", "true");
      node.innerHTML = markup();
      document.body.append(node);
      start(node);
    } catch (error) {
      if (window.console) console.error("vault", error);
      clear();
    }
  }

  function setGreeting(text) {
    if (!text) return;
    window.so7baVault.greeting = text;
    var node = document.getElementById("vault-greet");
    if (node) node.textContent = text;
  }

  function first() {
    var node = document.getElementById("vault");
    if (!node) { play(); return; }
    if (reduce) { node.remove(); return; }
    if (!node.querySelector(".vault-bloom")) {
      var bloom = document.createElement("div");
      bloom.className = "vault-bloom";
      node.prepend(bloom);
    }
    start(node);
  }

  window.so7baVault = { play: play, clear: clear, setGreeting: setGreeting, greeting: "" };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", first);
  else first();

  /* coming back to the app after a while counts as opening it again */
  var hiddenAt = 0;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!hiddenAt) return;
    var away = Date.now() - hiddenAt;
    hiddenAt = 0;
    if (away < 600000) return;
    if (document.body.classList.contains("locked")) return;
    if (!document.getElementById("top") || document.getElementById("top").hidden) return;
    play();
  });
}());
