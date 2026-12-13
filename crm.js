"use strict";
/* Mazen approval layer on top of v2 workspace (app2.js). Non-destructive:
   vault/themes/locks/targets already exist in v2; this only adds the Mazen gate queue. */
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[<>"'&]/g, c => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "&": "&amp;" }[c]));
  const AR = {
    daylight: "النهاري", obsidian: "الداكن", midnight: "الليلي",
    clients: "العملاء", send: "إرسال", goals: "الأهداف", perf: "الأداء",
    followup: "مستحق للمتابعة", approve: "اعتماد", unlock: "فتح القفل",
    rescue: "قائمة الإنقاذ", lockTitle: "شاشة القفل والإنقاذ",
    calm: "حدثت مشكلة بسيطة. جرّب مرة تانية بعد لحظات.",
    unauthorized: "هذا الحساب غير مضاف لفريق العمل.",
    searchDone: "تم العثور على نتائج ووسائل تواصل مستخرجة بالأسفل."
  };
  const EN = {
    daylight: "Daylight", obsidian: "Obsidian", midnight: "Midnight",
    clients: "Clients", send: "Send", goals: "Goals", perf: "Performance",
    followup: "Follow-up due", approve: "Approve", unlock: "Unlock",
    rescue: "Rescue list", lockTitle: "Lockout & Rescue",
    calm: "Something went wrong. Please try again in a moment.",
    unauthorized: "This account is not part of the team.",
    searchDone: "Results found and contacts extracted below."
  };
  const T = () => (document.documentElement.lang === "en" ? EN : AR);

  /* ---------- Web Audio ---------- */
  let actx = null, master = null;
  function audio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC(); master = actx.createGain(); master.gain.value = 0.5; master.connect(actx.destination);
    }
    if (actx.state === "suspended") actx.resume().catch(() => {});
    return actx;
  }
  function tone(freq, t0, dur, type = "sine", vol = 0.15) {
    const a = audio(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, a.currentTime + t0);
    g.gain.linearRampToValueAtTime(vol, a.currentTime + t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + t0 + dur);
    o.connect(g); g.connect(master); o.start(a.currentTime + t0); o.stop(a.currentTime + t0 + dur + 0.05);
  }
  function noise(t0, dur, vol = 0.2, freq = 1800) {
    const a = audio(); if (!a) return;
    const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq;
    const g = a.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(master); src.start(a.currentTime + t0);
  }
  function muted() {
    const m = (typeof state !== "undefined" && state?.members) ? state.members.find(x => x.id === memberId) : null;
    return m ? m.sound_enabled === false : false;
  }
  function sfx(name) {
    if (muted()) return;
    try {
      if (name === "click") { noise(0, 0.06, 0.25, 2400); }
      if (name === "clunk") { tone(72, 0, 0.35, "sine", 0.5); noise(0, 0.18, 0.4, 320); tone(140, 0.02, 0.2, "triangle", 0.25); }
      if (name === "chime") { [659.25, 880, 1318.5].forEach((f, i) => tone(f, i * 0.12, 0.5, "sine", 0.14)); }
    } catch {}
  }
  window.so7baSfx = sfx;

  /* ---------- Themes + language ---------- */
  function applyMemberPrefs(m) {
    if (!m) return;
    document.documentElement.dataset.theme = m.theme || "daylight";
    const lang = m.lang || "ar";
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "en" ? "ltr" : "rtl";
    $("theme-select") && ($("theme-select").value = m.theme || "daylight");
    $("lang-select") && ($("lang-select").value = lang);
    $("sound-select") && ($("sound-select").value = m.sound_enabled === false ? "off" : "on");
    $("grace-input") && ($("grace-input").value = m.grace_buffer ?? 5);
  }
  async function savePrefs(partial) {
    if (typeof perform === "undefined") return;
    await perform("save_prefs", partial);
  }
  ["theme-select", "lang-select", "sound-select", "grace-input"].forEach(id => {
    $(id)?.addEventListener("change", async () => {
      const m = state?.members?.find(x => x.id === memberId);
      await savePrefs({
        theme: $("theme-select").value, lang: $("lang-select").value,
        sound_enabled: $("sound-select").value === "on",
        grace_buffer: Number($("grace-input").value || (m?.grace_buffer ?? 5))
      });
      const fresh = state?.members?.find(x => x.id === memberId);
      if (fresh) applyMemberPrefs(fresh);
      notify(T().calm.includes("حدثت") ? "تم حفظ الإعدادات." : "Preferences saved.");
    });
  });

  /* ---------- Vault intro ---------- */
  let vaultTimer = null, vaultDone = false;
  function greetFor(m) {
    const h = new Date().getHours();
    const name = m?.name || "";
    if (document.documentElement.lang === "en") return (h < 12 ? "Good morning, " : "Good evening, ") + (name || "there");
    if (h >= 5 && h < 12) return "صباح الخير يا " + name;
    if (h >= 12 && h < 18) return "نهارك سعيد يا " + name;
    return "مساء الخير يا " + name;
  }
  function finishVault() {
    if (vaultDone) return; vaultDone = true;
    clearTimeout(vaultTimer);
    $("vault").hidden = true;
    renderCRM();
  }
  function startVault(m) {
    const v = $("vault"); if (!v) { renderCRM(); return; }
    vaultDone = false;
    $("vault-greet").textContent = greetFor(m);
    $("vault-sub").textContent = T() === EN ? "Opening your workspace…" : "جاري فتح مساحة العمل…";
    v.hidden = false;
    $("vault-skip").onclick = finishVault;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (let i = 0; i < 10; i++) setTimeout(() => { if (!vaultDone) sfx("click"); }, i * 420);
    setTimeout(() => { if (!vaultDone) sfx("clunk"); }, reduced ? 0 : 3600);
    vaultTimer = setTimeout(finishVault, reduced ? 400 : 5500);
  }
  window.so7baStartVault = startVault;

  const memberName = id => state?.members?.find(m => m.id === id)?.name || "عضو الفريق";
  const me5 = () => state?.members?.find(m => m.id === memberId) || null;
  function weekWork(mid) {
    const wk = state?.week; if (!wk) return 0;
    return (state.work || []).filter(w => w.actor_id === mid && w.work_date >= wk).reduce((s, w) => s + (w.amount || 0), 0);
  }
  function targetFor(mid) {
    const wk = state?.week;
    const t = (state.targets || []).find(x => x.member_id === mid && x.week_start === wk);
    if (t) return t;
    const task = (state.tasks || []).find(x => x.owner_id === mid && x.week_start === wk && x.kind === "outreach");
    if (task) return { daily_goal: task.goal, weekly_goal: task.goal * (task.days?.length || 7), work_days: task.days, target_locked: false };
    return { daily_goal: 0, weekly_goal: 0, work_days: [0, 1, 2, 3, 4, 5, 6], target_locked: false };
  }
  function expectedByNow(mid) {
    const wk = state?.week, today = state?.today; if (!wk || !today) return 0;
    const t = targetFor(mid);
    const elapsed = Math.min(7, Math.max(0, Math.round((new Date(today) - new Date(wk)) / 86400000) + 1));
    const daysCount = Math.max(1, (t.work_days || []).length || 7);
    const daily = t.daily_goal || (t.weekly_goal ? Math.ceil(t.weekly_goal / daysCount) : 0);
    return daily * Math.min(elapsed, daysCount);
  }

  function renderQueues() {
    const me = me5(); if (!me) return;
    const isMazen = me.role === "social_sales";
    const pending = (state.clients || []).filter(c => c.status === "sent" && !c.mazen_approved);
    const mq = $("mazen-queue");
    mq.replaceChildren(...(pending.length ? pending.map(c => {
      const row = document.createElement("div"); row.className = "review-row";
      const info = document.createElement("div");
      info.innerHTML = "<strong>" + esc(c.name || "بدون اسم") + "</strong><small>" +
        esc((c.sent_channel || "") + " · أرسلها " + memberName(c.sent_by)) + "</small>";
      row.append(info);
      if (isMazen) {
        const b = document.createElement("button"); b.type = "button"; b.className = "button primary"; b.textContent = T().approve;
        b.addEventListener("click", async () => { await perform("mazen_approve", { id: c.id }); notify("تم اعتماد الإرسال واحتسابه في الهدف."); sfx("chime"); });
        row.append(b);
      } else {
        const s = document.createElement("span"); s.textContent = "بانتظار اعتماد مازن"; row.append(s);
      }
      return row;
    }) : [Object.assign(document.createElement("p"), { textContent: "لا توجد إرسالات بانتظار الاعتماد الآن." })]));

    const now = Date.now();
    const due = (state.clients || []).filter(c => c.status === "sent" && c.followup_due_at && new Date(c.followup_due_at).getTime() <= now && !c.followup_done_at);
    $("followup-queue").replaceChildren(...(due.length ? due.map(c => {
      const row = document.createElement("div"); row.className = "review-row";
      const info = document.createElement("div");
      info.innerHTML = "<strong>" + esc(c.name || "بدون اسم") + "</strong><small>مرت ٣ أيام على الإرسال دون رد مسجل.</small>";
      const b = document.createElement("button"); b.type = "button"; b.className = "button outline"; b.textContent = "سجّل المتابعة";
      b.addEventListener("click", async () => { await perform("followup_done", { id: c.id }); notify("تم تسجيل المتابعة."); });
      row.append(info, b); return row;
    }) : [Object.assign(document.createElement("p"), { textContent: "لا توجد متابعات مستحقة الآن." })]));
  }
  let lockSentFor = "", seenBadges = new Set(), badgesInit = false;
  function renderAchievements() {
    const mine = (state.work || []).filter(w => w.actor_id === memberId);
    const n = mine.length; const badges = [];
    if (n >= 1) badges.push("أول إرسال معتمد");
    if (n >= 10) badges.push("١٠ إرسالات معتمدة");
    if (n >= 25) badges.push("٢٥ إرسالاً معتمداً");
    if (n >= 50) badges.push("٥٠ إرسالاً معتمداً");
    $("achievement-list").replaceChildren(...(badges.length
      ? badges.map(b => Object.assign(document.createElement("span"), { textContent: b, className: "button outline" }))
      : [Object.assign(document.createElement("span"), { textContent: "ابدأ الإرسال لتظهر إنجازاتك هنا.", className: "button quiet" })]));
    const fresh = badges.filter(b => !seenBadges.has(b));
    if (badgesInit && fresh.length) { sfx("chime"); notify("إنجاز جديد: " + fresh[0]); }
    badges.forEach(b => seenBadges.add(b)); badgesInit = true;
  }

  function renderLockout() {
    const me = me5(); if (!me) return;
    const rows = (state.members || []).map(m => {
      const done = weekWork(m.id), target = targetFor(m.id).weekly_goal || 0;
      const exp = expectedByNow(m.id), deficit = Math.max(0, exp - done);
      return { m, done, target, exp, deficit, over: deficit > (m.grace_buffer ?? 5), locked: !!m.locked };
    });
    const myRow = rows.find(r => r.m.id === memberId);
    const isLocked = myRow && (myRow.locked || myRow.over);
    const screen = $("lockout-screen");
    if (isLocked) {
      screen.hidden = false;
      $("lockout-reason").textContent = "النقص تجاوز سماحية " + (me.grace_buffer ?? 5) + ". فتح القفل يتم من لوحة زميل لك، ولا يمكنك فتحه عن نفسك.";
      $("lockout-board").replaceChildren(...rows.map(r => {
        const d = document.createElement("div"); d.className = "review-row";
        const info = document.createElement("div");
        info.innerHTML = "<strong>" + esc(r.m.name) + "</strong><small>المنجز " + r.done + " من هدف " + r.target +
          " · المتوقع حتى اليوم " + r.exp + " · النقص " + r.deficit + (r.locked ? " · مقفل" : "") + "</small>";
        d.append(info);
        if (r.m.id !== memberId && (r.locked || r.over)) {
          const b = document.createElement("button"); b.type = "button"; b.className = "button primary"; b.textContent = T().unlock;
          b.addEventListener("click", async () => { await perform("unlock_member", { member_id: r.m.id }); notify("تم فتح القفل عن " + r.m.name + "."); sfx("clunk"); });
          d.append(b);
        }
        return d;
      }));
      const rescue = rows.filter(r => r.over || r.locked).sort((a, b) => b.deficit - a.deficit);
      $("rescue-list").replaceChildren(...(rescue.length ? rescue.map(r =>
        Object.assign(document.createElement("p"), { textContent: "إنقاذ " + r.m.name + ": أكمل " + r.deficit + " عملية تواصل للوصول لهدف اليوم." }))
        : [Object.assign(document.createElement("p"), { textContent: "لا توجد حالات إنقاذ الآن." })]));
      if (myRow.over && !myRow.locked && lockSentFor !== memberId + ":" + state.week) {
        lockSentFor = memberId + ":" + state.week;
        perform("lock_member", { member_id: memberId, reason: "النقص تجاوز السماحية المحددة." }).catch(() => {});
      }
      screen.scrollIntoView({ block: "start" });
    } else {
      screen.hidden = true;
      const warn = rows.find(r => r.m.id === memberId && r.deficit > 0 && r.deficit <= (r.m.grace_buffer ?? 5));
      if (warn) notify("تنبيه هادئ: النقص الحالي " + warn.deficit + " وهو ضمن السماحية. واصل يومك بهدوء.");
    }
  }
  const CH9 = ["whatsapp", "telegram", "instagram", "snapchat", "twitter_x", "tiktok", "facebook", "email", "phone"];
  const CH_LABEL = { whatsapp: "واتساب", telegram: "تيليجرام", instagram: "إنستجرام", snapchat: "سناب شات", twitter_x: "إكس", tiktok: "تيك توك", facebook: "فيسبوك", email: "إيميل", phone: "تليفون" };
  function extractContacts(text) {
    const out = { phones: [], emails: [], handles: [], links: [] };
    const push = (arr, v) => { v = String(v).trim(); if (v && !arr.includes(v)) arr.push(v); };
    (text.match(/[+\d][\d\s().-]{6,}\d/g) || []).forEach(s => {
      const d = s.replace(/\D/g, ""); if (d.length >= 7 && d.length <= 15) push(out.phones, "+" + d.replace(/^00/, ""));
    });
    (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).forEach(e => push(out.emails, e.toLowerCase()));
    (text.match(/(?:https?:\/\/|www\.)[^\s"'<>]+/gi) || []).forEach(l => push(out.links, l));
    (text.match(/@[A-Za-z0-9_.]+/g) || []).forEach(h => push(out.handles, h));
    return out;
  }
  function discoverLinks(q) {
    const e = encodeURIComponent(q);
    return [
      ["Google Maps", "https://www.google.com/maps/search/" + e],
      ["Google", "https://www.google.com/search?q=" + e],
      ["WhatsApp", "https://wa.me/?text=" + e],
      ["Instagram", "https://www.instagram.com/explore/search/keyword/?q=" + e],
      ["TikTok", "https://www.tiktok.com/search?q=" + e],
      ["Facebook", "https://www.facebook.com/search/top?q=" + e],
      ["Snapchat", "https://www.snapchat.com/explore"],
      ["X", "https://x.com/search?q=" + e],
      ["Telegram", "https://t.me/s?q=" + e]
    ];
  }
  function runSmart() {
    const raw = $("smart-text").value.trim();
    const res = $("smart-results"), dl = $("discover-links");
    if (!raw) { res.textContent = "الصق اسماً أو رابطاً أو نصاً فيه وسائل تواصل أولاً."; return; }
    const ex = extractContacts(raw);
    const q = raw.slice(0, 120).toLowerCase();
    const known = (state.clients || []).filter(c =>
      (c.name || "").toLowerCase().includes(q) ||
      ex.phones.some(p => (c.phone || "").includes(p.replace(/\D/g, "").slice(-9)) || (c.telegramPhone || "").includes(p.replace(/\D/g, "").slice(-9))) ||
      ex.emails.some(m => (c.email || "").toLowerCase() === m) ||
      ex.handles.some(h => "@" + (c.instagram || "") === h || "@" + (c.telegram || "") === h));
    let html = "";
    if (ex.phones.length) html += "<p>أرقام مستخرجة: " + ex.phones.map(esc).join(" · ") + "</p>";
    if (ex.emails.length) html += "<p>إيميلات مستخرجة: " + ex.emails.map(esc).join(" · ") + "</p>";
    if (ex.handles.length) html += "<p>حسابات مستخرجة: " + ex.handles.map(esc).join(" · ") + "</p>";
    if (ex.links.length) html += "<p>روابط مستخرجة: " + ex.links.slice(0, 5).map(esc).join(" · ") + "</p>";
    html += known.length ? "<p>موجود مسبقاً في السجلات: " + known.map(c => esc(c.name || "بدون اسم")).join("، ") + "</p>"
      : "<p>غير موجود في السجلات الحالية. يمكنك إضافته كعميل جديد.</p>";
    res.innerHTML = html + "<p>" + esc(T().searchDone) + "</p>";
    dl.replaceChildren(...discoverLinks(raw).map(([label, url]) => {
      const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.className = "button outline"; a.textContent = "بحث في " + label; return a;
    }));
    $("smart-add").onclick = async () => {
      const firstPhone = ex.phones[0] ? ex.phones[0].replace(/\D/g, "").replace(/^00/, "") : "";
      const firstIg = ex.handles.find(h => h.toLowerCase())?.slice(1) || "";
      await perform("client_save", {
        name: raw.slice(0, 120), phone: firstPhone, telegramPhone: "", telegram: "",
        instagram: firstIg, snapchat: "", twitter_x: "", tiktok: "", facebook: "",
        email: ex.emails[0] || "", notes: "أُضيف من البحث الداخلي الذكي.", address: "", status: "new"
      });
      notify("تمت إضافة العميل إلى السجلات.");
    };
  }
  $("smart-search")?.addEventListener("click", runSmart);

  async function saveWeeklyTarget() {
    const me = me5(); if (!me) return;
    const t = targetFor(memberId);
    if (t.target_locked) { notify("تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع."); return; }
    const daily = Number(prompt("الهدف اليومي (عدد عمليات التواصل):", String(t.daily_goal || 10)) || 0);
    if (!daily) return;
    const days = (t.work_days && t.work_days.length) ? t.work_days : [0, 1, 2, 3, 4, 5, 6];
    await perform("set_target", { member_id: memberId, daily_goal: daily, weekly_goal: daily * days.length, work_days: days, lock_now: false });
    notify("تم حفظ الهدف اليومي والأسبوعي.");
  }
  function renderCRM() {
    try { renderQueues(); } catch {}
    try { renderAchievements(); } catch {}
    try { renderLockout(); } catch {}
    const me = me5();
    if (me) applyMemberPrefs(me);
  }
  window.so7baRenderCRM = renderCRM;

  /* Mobile bottom bar */
  document.querySelectorAll("#mobile-bar [data-nav]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#mobile-bar [data-nav]").forEach(b => b.classList.toggle("active", b === btn));
      document.getElementById(btn.dataset.nav)?.scrollIntoView({ behavior: "smooth", block: "start" });
      sfx("click");
    });
  });

  /* Calm error sanitizer: never leak technical details */
  const _notify = window.notify;
  const origNotify = typeof _notify === "function" ? _notify : null;
  if (origNotify) {
    window.notify = function (text) {
      const s = String(text || "");
      if (/supabase|postgres|sql|42501|23505|jwt|http\s*4|http\s*5|failed to fetch|networkerror|typeerror/i.test(s)) {
        return origNotify(T().calm);
      }
      return origNotify(text);
    };
  }

  /* Expose helpers + stamp sent flow (non-destructive) */
  window.so7baCRM = { sfx, saveWeeklyTarget, targetFor, weekWork, expectedByNow, CH9, CH_LABEL, esc };

  /* Boot: hook renderAll (legacy) to also render CRM */
  const hook = () => {
    if (typeof globalThis.so7baRenderTeam === "function" && !globalThis.__crmHooked) {
      const prev = globalThis.so7baRenderTeam;
      globalThis.so7baRenderTeam = function () { try { prev(); } catch {} try { renderCRM(); } catch {} };
      globalThis.__crmHooked = true;
    }
    const me = (typeof state !== "undefined" && state?.members) ? state.members.find(x => x.id === memberId) : null;
    const bar = $("mobile-bar");
    if (bar) bar.hidden = !(me && document.body && !document.body.classList.contains("locked"));
    if (me && !window.__vaultPlayedFor) {
      window.__vaultPlayedFor = me.id;
      applyMemberPrefs(me);
      startVault(me);
    }
  };
  const iv = setInterval(() => { hook(); if (window.__vaultPlayedFor && document.querySelector("#mobile-bar")) clearInterval(iv); }, 600);
  setTimeout(() => clearInterval(iv), 30000);
  document.addEventListener("DOMContentLoaded", hook);
})();

