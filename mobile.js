/* SO7BA - phone header, menu sheet, page title. Desktop never sees any of it. */
(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }

  function syncTitle() {
    var title = $("m-title");
    if (!title) return;
    var view = document.querySelector(".view.active") || document.querySelector(".view:not([hidden])");
    var head = view && view.querySelector("h1, h2");
    var text = head ? head.textContent.trim() : "";
    if (!text) return;
    if (title.textContent !== text) title.textContent = text;
  }

  function openMenu() {
    var dialog = $("menu-dialog");
    if (!dialog) return;
    document.querySelectorAll("dialog[open]").forEach(function (d) { if (d !== dialog) d.close(); });
    if (typeof dialog.showModal === "function") { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute("open", "");
    var name = $("account-name");
    var label = $("menu-account");
    if (label && name) label.textContent = name.textContent || "";
  }

  function closeMenu() {
    var dialog = $("menu-dialog");
    if (!dialog || !dialog.open) return;
    dialog.close();
  }

  function proxy(sourceId) {
    var source = $(sourceId);
    if (!source) return;
    if (source.tagName === "BUTTON") source.click();
    else source.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }

  function wire() {
    var open = $("menu-open");
    if (open) open.addEventListener("click", openMenu);
    var close = $("menu-close");
    if (close) close.addEventListener("click", closeMenu);
    var dialog = $("menu-dialog");
    if (dialog) {
      dialog.addEventListener("click", function (event) {
        if (event.target === dialog) closeMenu();
        var link = event.target.closest && event.target.closest("[data-nav]");
        if (link) { closeMenu(); setTimeout(syncTitle, 80); }
      });
    }
    [["menu-settings", "settings-open"], ["menu-sound", "sound-toggle"], ["menu-logout", "logout"]].forEach(function (pair) {
      var button = $(pair[0]);
      if (button) button.addEventListener("click", function () { closeMenu(); setTimeout(function () { proxy(pair[1]); }, 60); });
    });
    var observer = new MutationObserver(syncTitle);
    document.querySelectorAll(".view").forEach(function (view) {
      observer.observe(view, { attributes: true, attributeFilter: ["class", "hidden"] });
    });
    window.addEventListener("hashchange", function () { setTimeout(syncTitle, 80); });
    document.addEventListener("so7ba:lang", function () { setTimeout(syncTitle, 120); });
    setTimeout(syncTitle, 120);
    setTimeout(syncTitle, 900);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
}());
