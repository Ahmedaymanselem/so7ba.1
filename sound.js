/* SO7BA - two quiet sounds: the unlock, and a win. Off until the first tap, and mute is remembered. */
(function () {
  "use strict";
  var KEY = "so7ba.sound";
  var TAPPED = "so7ba.tapped";

  function preference() {
    try { return localStorage.getItem(KEY) || "auto"; } catch { return "auto"; }
  }
  function tapped() {
    try { return localStorage.getItem(TAPPED) === "1"; } catch { return false; }
  }
  function allowed() {
    var pref = preference();
    if (pref === "off") return false;
    if (pref === "on") return true;
    return tapped();
  }
  function play(name) {
    if (!allowed()) return;
    try {
      var audio = new Audio("./assets/" + name + ".mp3");
      audio.preload = "auto";
      audio.volume = name === "unlock" ? 0.24 : 0.32;
      var result = audio.play();
      if (result && result.catch) result.catch(function () {});
    } catch (error) {}
  }
  function paint() {
    var button = document.getElementById("sound-toggle");
    if (!button) return;
    var on = preference() !== "off";
    button.setAttribute("aria-pressed", String(on));
    button.setAttribute("aria-label", on ? "الصوت شغال، اضغط لتصميته" : "الصوت مقفول، اضغط لتشغيله");
    button.title = on ? "الصوت شغال" : "الصوت مقفول";
    var use = button.querySelector("use");
    if (use) use.setAttribute("href", on ? "#sound-on" : "#sound-off");
    button.classList.toggle("muted-sound", !on);
  }
  function toggle() {
    var next = preference() === "off" ? "on" : "off";
    try { localStorage.setItem(KEY, next); } catch (error) {}
    try { localStorage.setItem(TAPPED, "1"); } catch (error) {}
    paint();
    if (next === "on") play("unlock");
  }

  window.addEventListener("pointerdown", function mark() {
    try { localStorage.setItem(TAPPED, "1"); } catch (error) {}
  }, { once: true, passive: true });

  window.so7baSound = { play: play, toggle: toggle, allowed: allowed, paint: paint };

  function boot() {
    var button = document.getElementById("sound-toggle");
    if (button) button.addEventListener("click", toggle);
    paint();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
}());
