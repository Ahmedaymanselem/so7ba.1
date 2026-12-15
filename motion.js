/* hotfix 2026-12-15.2 — vault intro owned solely by phase3.js (Three.js 5s).
   No session suppression, no #vault removal, no competing canvas. */
(() => {
  "use strict";
  window.so7baVault = window.so7baVault || {};
  if (!window.so7baVault.setGreeting) window.so7baVault.setGreeting = function () {};
  if (!window.so7baVault.clear) window.so7baVault.clear = function () {};
  if (!window.so7baVault._reveal) window.so7baVault._reveal = function () {};
})();
