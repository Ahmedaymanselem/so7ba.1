/* SO7BA - executive dashboard (Bento + glass). Read-only layer over live state:
   counts come from state.clients / state.work already loaded by app.js + app2.js
   (the same Supabase-backed snapshot), with Mazen-gate counting reused from app2.js. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const home = () => globalThis.so7baHome;
  const st = () => (typeof state !== "undefined" ? state : null);
  const members = () => st()?.members || [];
  const me = () => members().find(m => m.id === memberId) || null;
  const isMazen = m => !!m && (m.role === "social_sales" || String(m.name || "").includes("مازن"));
  const gateReady = () => members().some(m => Object.prototype.hasOwnProperty.call(m, "role"));
  const esc = s => String(s ?? "").replace(/[<>\"'&]/g, c => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "&": "&amp;" }[c]));
  const en = () => document.documentElement.lang === "en";
  const tr = (ar, enText) => window.SO7BA_PREFS?.t ? window.SO7BA_PREFS.t(ar) : (en() ? enText : ar);

  const CHANNELS = [
    ["whatsapp", "واتساب", "WhatsApp"], ["telegram", "تيليجرام", "Telegram"],
    ["instagram", "إنستجرام", "Instagram"], ["snapchat", "سناب شات", "Snapchat"],
    ["x", "إكس", "X"], ["tiktok", "تيك توك", "TikTok"], ["facebook", "فيسبوك", "Facebook"],
    ["email", "إيميل", "Email"], ["phone", "تليفون", "Phone"]
  ];
  const ICONS = { whatsapp: "whatsapp", telegram: "plane", instagram: "instagram", snapchat: "snapchat", x: "x-mark", tiktok: "tiktok", facebook: "facebook", email: "email", phone: "phone" };

  function icon(name) {
    return '<svg aria-hidden="true"><use href="#' + (ICONS[name] || "link") + '"/></svg>';
  }
  function iconNamed(name) {
    return '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
  }
  function pct(done, target) {
    if (!target) return 0;
    return Math.max(0, Math.min(100, Math.round((done / target) * 100)));
  }
  function bar(done, target, tone) {
    const p = pct(done, target);
    const cls = tone === "bad" ? "bad" : tone === "warn" ? "warn" : "";
    return '<div class="bar dash-bar" role="progressbar" aria-valuenow="' + p + '" aria-valuemin="0" aria-valuemax="100"><span class="' + cls + '" style="width:' + p + '%"></span></div>';
  }

  function channelCounts() {
    const counts = new Map(CHANNELS.map(([k]) => [k, 0]));
    const sentCounts = new Map(CHANNELS.map(([k]) => [k, 0]));
    for (const c of st()?.clients || []) {
      const seen = new Set();
      const add = (k) => { if (k && counts.has(k) && !seen.has(k)) { seen.add(k); counts.set(k, counts.get(k) + 1); } };
      if (c.phone || c.telegramPhone) add("phone");
      if (c.phone) add("whatsapp");
      if (c.telegram || c.telegramPhone) add("telegram");
      if (c.instagram) add("instagram");
      if (home()?.channelsOf) {
        try { for (const row of home().channelsOf(c.id)) add(row.kind === "twitter_x" ? "x" : row.kind); } catch (e) {}
      }
      if (c.sent_channel) {
        const k = c.sent_channel === "twitter_x" ? "x" : c.sent_channel;
        if (sentCounts.has(k)) sentCounts.set(k, sentCounts.get(k) + 1);
      }
    }
    return { counts, sentCounts };
  }

  function mazenPending() {
    if (!gateReady()) return [];
    return (st()?.clients || []).filter(c =>
      c.status === "sent" && !c.mazen_approved &&
      !isMazen(members().find(m => m.id === c.sent_by)));
  }
  function followupDue() {
    const now = Date.now();
    return (st()?.clients || []).filter(c => {
      if (c.status !== "sent" || c.followup_done_at) return false;
      if (c.followup_due_at) return new Date(c.followup_due_at).getTime() <= now;
      const rows = (st()?.work || []).filter(w => String(w.client_id) === String(c.id) && w.kind === "outreach");
      if (!rows.length) return false;
      const last = rows.map(w => w.work_date || "").sort().pop();
      return last ? (now - new Date(last + "T00:00:00").getTime() >= 3 * 86400000) : false;
    });
  }

  function renderDashTiles() {
    const host = $("dash-tiles"); if (!host) return;
    const clients = st()?.clients || [];
    const total = clients.length;
    const sent = clients.filter(c => c.status === "sent").length;
    const replied = clients.filter(c => c.status === "replied").length;
    const fresh = clients.filter(c => c.status === "new").length;
    const tiles = [
      { k: tr("إجمالي العملاء", "Total clients"), v: total, s: tr("في القائمة المشتركة", "on the shared list"), icon: "users" },
      { k: tr("اتبعتله", "Sent"), v: sent, s: total ? Math.round(sent / total * 100) + "%" : "—", icon: "plane" },
      { k: tr("رد", "Replied"), v: replied, s: total ? Math.round(replied / total * 100) + "%" : "—", icon: "chat" },
      { k: tr("لسه", "Not yet"), v: fresh, s: total ? Math.round(fresh / total * 100) + "%" : "—", icon: "clock" }
    ];
    host.innerHTML = tiles.map(t =>
      '<article class="dash-tile"><span class="dash-tile-icon">' + iconNamed(t.icon) + '</span>' +
      '<span class="dash-tile-k">' + esc(t.k) + '</span><b class="dash-tile-v">' + t.v + '</b>' +
      '<span class="dash-tile-s">' + esc(t.s) + '</span></article>').join("");
  }
  function renderDashChannels() {
    const host = $("dash-channels"); if (!host) return;
    const { counts, sentCounts } = channelCounts();
    const max = Math.max(1, ...counts.values());
    host.innerHTML = CHANNELS.map(([key, ar, enText]) => {
      const n = counts.get(key) || 0;
      const sent = sentCounts.get(key) || 0;
      const w = Math.round(n / max * 100);
      return '<div class="dash-channel"><span class="dash-channel-icon">' + icon(key) + '</span>' +
        '<span class="dash-channel-name">' + esc(en() ? enText : ar) + '</span>' +
        '<span class="dash-channel-bar" aria-hidden="true"><i style="width:' + w + '%"></i></span>' +
        '<b class="dash-channel-n">' + n + '</b>' +
        '<small class="dash-channel-sent">' + (sent ? sent + " " + esc(tr("مبعتولهم", "sent")) : esc(tr("لسه ما تبعتش", "none sent"))) + '</small></div>';
    }).join("");
  }

  function renderDashTeam() {
    const host = $("dash-team"); if (!host) return;
    const h = home();
    const today = h?.businessDateOf ? h.businessDateOf() : new Date().toISOString().slice(0, 10);
    const weekStart = st()?.week || today;
    const rows = members().map(m => {
      const dTarget = h?.dailyTargetOf ? h.dailyTargetOf(m.id) : 0;
      const wTarget = h?.weeklyTargetOf ? h.weeklyTargetOf(m.id) : 0;
      const dDone = h?.countedDoneOn ? h.countedDoneOn(m.id, today) : 0;
      const wDone = h?.countedDoneBetween ? h.countedDoneBetween(m.id, weekStart, today) : 0;
      const tone = !dTarget ? "" : (dDone / dTarget >= 0.85 ? "" : dDone / dTarget >= 0.5 ? "warn" : "bad");
      return '<div class="dash-member">' +
        '<div class="dash-member-head"><span class="avatar a' + (members().indexOf(m) % 3) + '">' + esc(String(m.name || "؟").slice(0, 1)) + '</span>' +
        '<span class="dash-member-name">' + esc(m.name || "عضو الفريق") + (m.id === memberId ? ' <bdi class="dash-you">' + esc(tr("أنت", "you")) + '</bdi>' : "") + '</span>' +
        (isMazen(m) ? '<span class="chip dash-gate-chip">' + esc(tr("بوابة الاعتماد", "Approval gate")) + '</span>' : "") + '</div>' +
        '<div class="dash-bars">' +
          '<div class="dash-bar-row"><span>' + esc(tr("النهارده", "Today")) + '</span>' + bar(dDone, dTarget, tone) +
          '<bdi>' + dDone + ' / ' + dTarget + ' · ' + pct(dDone, dTarget) + '%</bdi></div>' +
          '<div class="dash-bar-row"><span>' + esc(tr("الأسبوع", "Week")) + '</span>' + bar(wDone, wTarget, "") +
          '<bdi>' + wDone + ' / ' + wTarget + ' · ' + pct(wDone, wTarget) + '%</bdi></div>' +
        '</div></div>';
    });
    host.innerHTML = rows.join("") || '<p class="muted small">' + esc(tr("لا توجد بيانات فريق بعد.", "No team data yet.")) + '</p>';
  }

  function renderDashAlerts() {
    const host = $("dash-alerts"); if (!host) return;
    const pending = mazenPending();
    const due = followupDue();
    const a = [];
    if (!gateReady()) {
      a.push({ tone: "warn", icon: "shield", title: tr("بوابة اعتماد مازن", "Mazen approval gate"), body: tr("قائمة الاعتماد هتظهر بعد ما تتجهّز المساحة.", "The approval queue appears once the workspace is ready."), n: "—" });
    } else if (pending.length) {
      a.push({ tone: "warn", icon: "shield", title: tr("بوابة اعتماد مازن", "Mazen approval gate"), body: tr("إرسال سيمو وأحمد لا يُحتسب في الهدف إلا بعد اعتماد مازن.", "Simo and Ahmed's sends do not count toward the target until Mazen approves."), n: pending.length + " " + tr("بانتظار الاعتماد", "waiting") });
    } else {
      a.push({ tone: "good", icon: "shield", title: tr("بوابة اعتماد مازن", "Mazen approval gate"), body: tr("لا توجد إرسالات بانتظار الاعتماد الآن.", "No sends are waiting for approval."), n: "0" });
    }
    if (due.length) {
      a.push({ tone: "bad", icon: "clock", title: tr("متابعة بعد ٧٢ ساعة", "72-hour follow-up"), body: tr("العميل اللي اتبعتله ومردّش خلال تلات أيام بيظهر هنا للمتابعة.", "Clients sent to who did not reply within three days show up here."), n: due.length + " " + tr("مستحق", "due") });
    } else {
      a.push({ tone: "good", icon: "clock", title: tr("متابعة بعد ٧٢ ساعة", "72-hour follow-up"), body: tr("لا توجد متابعات مستحقة الآن.", "No follow-ups due."), n: "0" });
    }
    host.innerHTML = a.map(x =>
      '<article class="dash-alert ' + x.tone + '"><span class="dash-alert-icon">' + iconNamed(x.icon) + '</span>' +
      '<div class="dash-alert-main"><h3>' + esc(x.title) + '</h3><p>' + esc(x.body) + '</p></div>' +
      '<b class="dash-alert-n">' + esc(x.n) + '</b></article>').join("");
  }  function renderDash() {
    if (typeof state === "undefined" || !memberId) return;
    try { renderDashTiles(); } catch (e) { console.error("dash tiles", e); }
    try { renderDashChannels(); } catch (e) { console.error("dash channels", e); }
    try { renderDashTeam(); } catch (e) { console.error("dash team", e); }
    try { renderDashAlerts(); } catch (e) { console.error("dash alerts", e); }
  }

  window.so7baDashboard = { render: renderDash };

  document.addEventListener("DOMContentLoaded", () => { renderDash(); });
  document.addEventListener("so7ba:lang", () => { renderDash(); });
})();