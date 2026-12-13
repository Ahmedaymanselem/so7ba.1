/* ============================================================
   SO7BA preferences - theme + language, remembered per member
   ============================================================ */
(function () {
  var THEMES = ["daylight", "obsidian", "midnight"];
  var ALIAS = { light: "daylight", dark: "obsidian", night: "midnight", daylight: "daylight", obsidian: "obsidian", midnight: "midnight" };
  var LANGS = ["ar", "en"];
  var META = { daylight: "#f4efe6", obsidian: "#2a231c", midnight: "#0e0b08" };
  var AR = /[\u0600-\u06FF]/;
  var EN = window.SO7BA_EN || {};
  var lang = "ar";
  var theme = "dark";
  var memberKey = null;
  var textOrigin = new WeakMap();
  var attrOrigin = new WeakMap();
  var running = false;

  /* ---------- single words: safe to swap anywhere ---------- */
  var FRAG = {
    "السبت": "Saturday", "الأحد": "Sunday", "الاثنين": "Monday", "الثلاثاء": "Tuesday",
    "الأربعاء": "Wednesday", "الخميس": "Thursday", "الجمعة": "Friday",
    "يناير": "January", "فبراير": "February", "مارس": "March", "أبريل": "April", "مايو": "May",
    "يونيو": "June", "يوليو": "July", "أغسطس": "August", "سبتمبر": "September",
    "أكتوبر": "October", "نوفمبر": "November", "ديسمبر": "December",
    "الفجر": "AM", "الصبح": "morning", "بالليل": "at night", "بعد الضهر": "afternoon",
    "يومين": "two days", "يوم": "day", "أيام": "days", "ساعة": "hour", "ساعات": "hours",
    "دقيقة": "minute", "دقائق": "minutes", "إلى": "to",
    "يبدأ الجمعة": "starts Friday", "يبدأ": "starts", "يقفل": "locks",
    "مفتوح": "open", "مقفول": "locked", "عميل": "client", "عملاء": "clients",
    "مهمة": "task", "مهام": "tasks", "الأسبوع": "week", "سماح": "grace", "فاضل": "left",
    "تسجيل يدوي": "Manual entry", "تسجيل الإنجاز": "Achievement",
    "تواصل": "Contact", "متابعة": "Follow-up", "مهمتي": "Mine"
  };

  /* ---------- strings built with values ---------- */
  var PAT = [
    [/^· ساعد (.+)$/, "· helped $1"],
    [/^باقي لك (\S+) من (\S+)\.$/, "$1 left of $2."],
    [/^كأس الأسبوع مع (.+)\.$/, "The week's cup with $1."],
    [/^(\S+) يوم و(\S+) ساعة$/, "$1 days and $2 hours"],
    [/^(\S+) ساعة و(\S+) دقيقة$/, "$1 hours and $2 minutes"],
    [/^(\S+) ساعة$/, "$1 hours"],
    [/^(\S+) دقيقة$/, "$1 minutes"],
    [/^(\S+) إنجاز · (\S+) بتاعك$/, "$1 achievements · $2 yours"],
    [/^(\S+) \/ (\S+) · (\S+) عميل$/, "$1 / $2 · $3 clients"],
    [/^(\S+) عميل، و(\S+) مهمة\.?$/, "$1 clients, and $2 tasks"],
    [/^باقي (\S+) على هدف النهارده$/, "$1 left on today's target"],
    [/^الأسبوع: (\S+) · مفيش هدف أسبوعي متسجل$/, "Week: $1 · no weekly target set"],
    [/^الأسبوع: (\S+) من (\S+)$/, "Week: $1 of $2"],
    [/^تارجت (.+) بقى (\S+) في الأسبوع\.$/, "$1's target is now $2 a week."],
    [/^شيلنا تارجت (.+)\.$/, "$1's target was removed."],
    [/^اتضاف (.+)\.$/, "$1 added."],
    [/^قفلت (.+) على (\S+) من (\S+)\. الشغل هيفضل مقفول لحد ما حد من الفريق يفتحهولك\.$/,
      "Locked $1 at $2 of $3. Work stays locked until someone on the team unlocks it for you."],
    [/^مفتوح للتعديل · بيقفل (.+) (\S+) · فاضل (.+)$/, "Open for editing · closes $1 $2 · $3 left"],
    [/^مقفول · بيفتح (.+) (\S+) · فاضل (.+)$/, "Locked · opens $1 $2 · $3 left"],
    [/^(\S+) من (\S+) · (\S+)%$/, "$1 of $2 · $3%"],
    [/^(\S+) من (\S+)$/, "$1 of $2"],
    [/^من (\S+)$/, "of $1"],
    [/^الأسبوع (\S+) \/ (\S+) · سماح (\S+)$/, "Week $1 / $2 · grace $3"],
    [/^(.+) · صف (\S+)$/, "$1 · row $2"],
    [/^صف (\S+)$/, "row $1"],
    [/^(\S+) من غير إثبات$/, "$1 without proof"],
    [/^المطلوب يوميًا (\S+) · المنجز أسبوعيًا (\S+) \/ (\S+)$/, "Daily target $1 · done this week $2 / $3"],
    [/^تارجت الأسبوع (\S+) · التعديل بيفتح الخميس 3 الفجر$/, "Weekly target $1 · editing opens Thursday 3 AM"],
    [/^تارجت الأسبوع (.+)$/, "Weekly target $1"],
    [/^(.+) · أنت$/, "$1 · you"],
    [/^(.+?) \((\u200e\+\d+\u200e)\)$/, "__COUNTRY__"],
    [/^(.+)، آخر فرصة: اليوم بيقفل الساعة 3 الفجر\.$/, "$1, last chance: the day locks at 3 AM."],
    [/^(.+)، الوقت بيجري\. فاضل لك شوية قبل القفل الساعة 3 الفجر\.$/, "$1, time is running. A little left before the 3 AM lock."],
    [/^(.+)، انت ورا شوية بس لسه فيه وقت\. كمّل قبل ما اليوم يقفل\.$/, "$1, you're a bit behind but there's still time. Finish before the day locks."],
    [/^(.+)، فاضل لك شوية والناس بتقفل\. خلّصها دلوقتي\.$/, "$1, a little left and people are closing. Do it now."],
    [/^(.+)، لسه فاضل (\S+)$/, "$1, $2 still to go"],
    [/^(.+)، لو اليوم ده قفل وانت ناقص، القفل هيتفتح من حد تاني\. خلّصها\.$/, "$1, if the day locks while you're short, someone else has to unlock you. Finish it."],
    [/^يا (.+)، الليل داخلة\. لو سيبتها لبكرة هتتراكم عليك\.$/, "$1, night is here. Leave it to tomorrow and it piles up."],
    [/^يا (.+)، الوقت بيجري\. فاضل لك (\S+) قبل القفل الساعة 3 الفجر\. باقي لك (\S+) من (\S+)\.$/, "$1, time is running. $2 left before the 3 AM lock. $3 left of $4."],
    [/^يا (.+)، خليها النهارده\. فاضل لك شوية والموقع هيفضل معاك لحد 3 الفجر\.$/, "$1, do it today. A little left and the site stays open for you until 3 AM."],
    [/^يا (.+)، فاضل أقل من ساعتين على القفل\. متسيبهاش\.$/, "$1, less than two hours to the lock. Don't leave it."],
    [/^يا (.+)، فاضل لك شوية على هدف النهارده\. اليوم بيقفل الساعة 3 الفجر\.$/, "$1, a little left on today's target. The day locks at 3 AM."],
    [/^(\S+)، (\S+) (\S+)$/, "$1, $2 $3"],
    [/^(\S+)، (\S+)$/, "$1, $2"]
  ];

  /* ---------- storage ---------- */
  function read(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ---------- theme ---------- */
  function applyTheme(t, persist) {
    t = ALIAS[t] || "obsidian";
    theme = t;
    document.documentElement.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", META[t]);
    document.querySelectorAll("[data-theme-set]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-theme-set") === t ? "true" : "false");
    });
    if (persist) {
      write("so7ba.theme", t);
      if (memberKey) write("so7ba.theme:" + memberKey, t);
    }
  }

  /* ---------- translation ---------- */
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  function fragPass(text) {
    var out = text;
    Object.keys(FRAG).sort(function (a, b) { return b.length - a.length; }).forEach(function (ar) {
      if (out.indexOf(ar) < 0) return;
      var re = new RegExp("(^|[^\u0600-\u06FF])" + escapeRe(ar) + "(?![\u0600-\u06FF])", "g");
      out = out.replace(re, function (m, pre) { return pre + FRAG[ar]; });
    });
    return out;
  }

  function segment(text) {
    var parts = text.split(/( \u00b7 |\u060c )/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p || /^ (\u00b7|\u060c) $/.test(p)) continue;
      var trimmed = p.trim();
      if (!trimmed || !AR.test(trimmed)) continue;
      var hit = EN[trimmed];
      if (hit != null) { parts[i] = p.replace(trimmed, hit); continue; }
      var done = false;
      for (var k = 0; k < PAT.length; k++) {
        if (!PAT[k][0].test(trimmed)) continue;
        var out = trimmed.replace(PAT[k][0], PAT[k][1]);
        if (out === "__COUNTRY__") {
          var cm = trimmed.match(/^(.+?) \((\u200e\+\d+\u200e)\)$/);
          out = (cm && EN[cm[1]] ? EN[cm[1]] : (cm ? cm[1] : trimmed)) + (cm ? " (" + cm[2] + ")" : "");
        }
        parts[i] = p.replace(trimmed, out);
        done = true;
        break;
      }
      if (!done) parts[i] = p.replace(trimmed, fragPass(trimmed));
    }
    return parts.join("");
  }

  function translateText(value) {
    if (lang !== "en" || !value) return value;
    var trimmed = value.trim();
    if (!trimmed || !AR.test(trimmed)) return value;
    var hit = EN[trimmed];
    if (hit != null) return value.replace(trimmed, hit);
    for (var k = 0; k < PAT.length; k++) {
      if (!PAT[k][0].test(trimmed)) continue;
      var whole = trimmed.replace(PAT[k][0], PAT[k][1]);
      if (whole === "__COUNTRY__") break;
      return value.replace(trimmed, whole);
    }
    return value.replace(trimmed, segment(trimmed));
  }

  var ATTRS = ["placeholder", "aria-label", "title", "alt", "label"];
  function translateNode(node) {
    if (node.nodeType === 3) {
      var parent = node.parentNode;
      if (parent && /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.nodeName)) return;
      if (lang === "en") {
        var next = translateText(node.nodeValue);
        if (next !== node.nodeValue) {
          if (!textOrigin.has(node)) textOrigin.set(node, node.nodeValue);
          node.nodeValue = next;
        }
      } else if (textOrigin.has(node)) {
        node.nodeValue = textOrigin.get(node);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var name = ATTRS[i];
      if (!node.hasAttribute(name)) continue;
      var store = attrOrigin.get(node) || {};
      if (lang === "en") {
        var raw = node.getAttribute(name);
        var out = translateText(raw);
        if (out !== raw) { store[name] = raw; node.setAttribute(name, out); }
      } else if (store[name] != null) {
        node.setAttribute(name, store[name]);
      }
      attrOrigin.set(node, store);
    }
  }

  function walk(root) {
    if (!root) return;
    translateNode(root);
    var kids = root.childNodes;
    for (var i = 0; i < kids.length; i++) walk(kids[i]);
  }

  function translateAll() {
    if (running) return;
    running = true;
    try {
      walk(document.body);
      if (document.title && AR.test(document.title) && lang === "en") {
        document.title = translateText(document.title);
      }
    } catch (e) {
      if (window.console) console.error("i18n", e);
    }
    running = false;
  }

  function applyLang(l, persist) {
    if (LANGS.indexOf(l) < 0) l = "ar";
    lang = l;
    var h = document.documentElement;
    h.setAttribute("lang", l);
    h.setAttribute("dir", l === "en" ? "ltr" : "rtl");
    document.querySelectorAll("[data-lang-set]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-lang-set") === l ? "true" : "false");
    });
    var lt = document.querySelector("#lang-toggle b");
    if (lt) lt.textContent = l === "en" ? "ع" : "EN";
    if (persist) {
      write("so7ba.lang", l);
      if (memberKey) write("so7ba.lang:" + memberKey, l);
    }
    translateAll();
    try { document.dispatchEvent(new CustomEvent("so7ba:lang", { detail: { lang: l } })); } catch (e) {}
  }

  /* ---------- member scope ---------- */
  function useMember(id) {
    if (!id || id === memberKey) return;
    memberKey = id;
    var t = read("so7ba.theme:" + id, null) || read("so7ba.theme", "dark");
    var l = read("so7ba.lang:" + id, null) || read("so7ba.lang", "ar");
    applyTheme(t, false);
    applyLang(l, false);
  }

  /* ---------- wiring ---------- */
  function stamp() {
    var tag = document.getElementById("build-tag");
    if (tag && window.SO7BA_BUILD) tag.textContent = "build " + window.SO7BA_BUILD;
  }

  function bind() {
    stamp();
    setTimeout(stamp, 600);
    document.addEventListener("click", function (event) {
      var t = event.target.closest && event.target.closest("[data-theme-set]");
      if (t) { applyTheme(t.getAttribute("data-theme-set"), true); return; }
      var l = event.target.closest && event.target.closest("[data-lang-set]");
      if (l) { applyLang(l.getAttribute("data-lang-set"), true); return; }
    });
    var cycle = document.getElementById("theme-cycle");
    if (cycle) cycle.addEventListener("click", function () {
      var next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      applyTheme(next, true);
      var use = cycle.querySelector("use");
      if (use) use.setAttribute("href", next === "daylight" ? "#sun" : next === "obsidian" ? "#moon" : "#moonstar");
    });
    var toggle = document.getElementById("lang-toggle");
    if (toggle) toggle.addEventListener("click", function () {
      applyLang(lang === "en" ? "ar" : "en", true);
    });
    var pending = false;
    var mo = new MutationObserver(function () {
      if (running || pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; translateAll(); });
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    translateAll();
  }

  theme = read("so7ba.theme", "dark");
  lang = read("so7ba.lang", "ar");
  applyTheme(theme, false);
  applyLang(lang, false);

  window.SO7BA_PREFS = {
    get theme() { return theme; },
    get lang() { return lang; },
    setTheme: function (t) { applyTheme(t, true); },
    setLang: function (l) { applyLang(l, true); },
    useMember: useMember,
    translate: translateAll,
    t: function (ar) { return lang === "en" ? (EN[ar] || translateText(ar)) : ar; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})();
