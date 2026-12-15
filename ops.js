/* SO7BA build .9 - internal team operating system (35 features). */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const home = () => window.so7baHome || {};
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tr = (ar, en) => (document.documentElement.lang === "en" ? en : ar);
  const LSK = "so7ba.ops.v1";
  let local = null;
  let cloudOk = false;
  function loadLocal() {
    if (local) return local;
    try { local = JSON.parse(localStorage.getItem(LSK) || "{}") || {}; }
    catch (e) { local = {}; }
    for (const k of ["duels", "finances", "store", "decisions", "teamTasks", "pulse", "rewards", "vault", "statuses", "flairs", "pacer", "focus"])
      if (!local[k]) local[k] = Array.isArray(local[k]) ? local[k] : {};
    if (!Array.isArray(local.duels)) local.duels = [];
    if (!Array.isArray(local.finances)) local.finances = [];
    if (!Array.isArray(local.store)) local.store = [];
    if (!Array.isArray(local.decisions)) local.decisions = [];
    if (!Array.isArray(local.teamTasks)) local.teamTasks = [];
    if (!Array.isArray(local.pulse)) local.pulse = [];
    if (!Array.isArray(local.rewards)) local.rewards = [];
    if (!Array.isArray(local.vault)) local.vault = [];
    if (!local.statuses) local.statuses = {};
    if (!local.flairs) local.flairs = {};
    if (!local.pacer) local.pacer = { on: false, perHour: 0 };
    if (!local.focus) local.focus = { on: false, until: 0 };
    return local;
  }
  function saveLocal() { try { localStorage.setItem(LSK, JSON.stringify(local)); } catch (e) {} }
  async function persistOps(partial) {
    try {
      const db = window.SO7BA_DB_CLIENT || window.__so7baDb;
      if (!db || typeof db.rpc !== "function") return false;
      const { error } = await db.rpc("so7ba_action", { action: "ops_save_state", p: { state: partial || {} } });
      return !error;
    } catch (e) { return false; }
  }
  function pointsOf(id) {
    const h = home();
    if (h.rewardStats) { const s = h.rewardStats(id); if (s && s.points != null) return s.points; }
    return 0;
  }
  function members() {
    const h = home();
    if (typeof h.members === "function") return h.members() || [];
    return window.__so7baMembers || [];
  }
  function meId() {
    const h = home();
    return h.memberId ?? (window.__so7baMemberId || (members()[0] && members()[0].id) || "");
  }
  function work() {
    const st = window.__so7baState;
    if (st && Array.isArray(st.work)) return st.work;
    const h = home();
    return (h.state && h.state.work) || [];
  }
  function todayStr() { const h = home(); return h.businessDateOf ? h.businessDateOf() : new Date().toISOString().slice(0, 10); }
  function addDays(iso, n) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function weekStart(iso) { const d = new Date(iso + "T12:00:00"); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return d.toISOString().slice(0, 10); }
  function derived() {
    const today = todayStr();
    const rows = work() || [];
    const by = {};
    for (const m of members()) by[m.id] = { id: m.id, name: m.name || "", days: {}, total: 0, sends: 0, proof: 0, early: 0, thisWeek: 0, lastWeek: 0 };
    const wsNow = weekStart(today), wsPrev = weekStart(addDays(today, -7));
    for (const w of rows) {
      const b = by[w.actor_id]; if (!b) continue;
      const d = (w.work_date || "").slice(0, 10); if (!d) continue;
      const amt = Number(w.amount) || 0;
      b.days[d] = (b.days[d] || 0) + amt;
      b.total += amt;
      if (w.kind === "outreach") b.sends += 1;
      if (w.proof) b.proof += 1;
      if (w.created_at && Number(w.created_at.slice(11, 13)) < 18) b.early += 1;
      const wk = weekStart(d);
      if (wk === wsNow) b.thisWeek += amt;
      if (wk === wsPrev) b.lastWeek += amt;
    }
    const h = home();
    for (const id of Object.keys(by)) {
      const b = by[id];
      let streak = 0, guard = 0, day = today, shieldUsed = false;
      while (guard++ < 120) {
        if ((b.days[day] || 0) > 0) { streak++; day = addDays(day, -1); continue; }
        if (!shieldUsed && streak > 0) { shieldUsed = true; day = addDays(day, -1); continue; }
        break;
      }
      b.streak = streak;
      b.shield = shieldUsed ? 1 : 0;
      const rs = h.rewardStats ? h.rewardStats(id) : null;
      b.badges = rs ? (rs.badges || []) : [];
      b.points = rs ? (rs.points || 0) : 0;
      b.xp = b.total * 2 + streak * 10 + b.early;
      b.level = 1 + Math.floor(b.xp / 200); // xp curve only, not a displayed daily target
      b.rate = b.sends ? Math.round(b.early * 100 / b.sends) : 0;
    }
    const arr = Object.values(by);
    return {
      by, today,
      dayTop: arr.slice().sort((a, b) => ((b.days[today] || 0) - (a.days[today] || 0)) || (b.thisWeek - a.thisWeek))[0] || null,
      weekTop: arr.slice().sort((a, b) => b.thisWeek - a.thisWeek)[0] || null,
    };
  }

  function card(id, title, icon, body) {
    return '<section class="card ops-card" id="' + id + '"><h3><svg><use href="#' + icon + '"/></svg>' + esc(title) + "</h3>" + body + "</section>";
  }
  function barRow(name, value, max) {
    const pct = max > 0 ? Math.min(100, Math.round(value * 100 / max)) : 0;
    return '<div class="ops-bar-row"><span>' + esc(name) + '</span><bdi>' + value + '</bdi><span class="ops-bar"><i style="width:' + pct + '%"></i></span></div>';
  }
  function rowsHtml(list) { return '<div class="ops-bars">' + list.join("") + "</div>"; }
  function feats1(D) {
    const me = D.by[meId()] || {};
    const ms = members();
    let html = "";
    html += card("ops-greet", tr("أهلًا بيك في غرفة العمليات", "Welcome to the ops room"), "target-icon",
      '<p class="ops-row">' + esc(tr("أهلًا يا ", "Hey ")) + "<b>" + esc(me.name || "") + '</b></p><p class="ops-row">' + esc(tr("سلسلتك: ", "Streak: ")) + "<bdi>" + (me.streak || 0) + '</bdi><span class="muted small">' + esc(tr(" يوم", " days")) + '</span><span class="muted small">·</span><span class="muted small">' + esc(tr("درع تجميد", "Freeze shield")) + " <bdi>" + (me.shield ? 1 : 0) + "</bdi></span></p>" +
      '<p class="ops-row">' + esc(tr("مستوى ", "Level ")) + "<bdi>" + (me.level || 1) + '</bdi><span class="muted small">· XP</span><bdi>' + (me.xp || 0) + "</bdi></p>");
    const ranked = Object.values(D.by).sort((a, b) => ((b.days[D.today] || 0) - (a.days[D.today] || 0)) || (b.thisWeek - a.thisWeek));
    const maxD = ranked.length ? Math.max(1, ...ranked.map((x) => x.days[D.today] || 0)) : 1;
    html += card("ops-dayhero", tr("بطل اليوم + السباق", "Hero of the day + race"), "trophy",
      ranked.length ? '<p class="ops-row">' + esc(tr("بطل اليوم: ", "Today's hero: ")) + "<b>" + esc(ranked[0].name) + "</b><bdi>" + (ranked[0].days[D.today] || 0) + "</bdi></p>" + rowsHtml(ranked.map((r) => barRow(r.name + (String(r.id) === String(meId()) ? " · " + tr("أنت", "you") : ""), r.days[D.today] || 0, maxD))) : '<p class="muted small">لسه مفيش إنجاز النهارده.</p>');
    const duelOpts = ms.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name || "") + "</option>").join("");
    html += card("ops-duels", tr("نزالات 1v1", "1v1 duels"), "flame", 
      '<p class="ops-row"><label>' + esc(tr("المنافس", "Opponent")) + '<select id="ops-duel-opp">' + duelOpts + '</select></label><button type="button" class="button outline" id="ops-duel-btn">' + esc(tr("ابدأ النزال", "Start duel")) + "</button></p>" +
      '<div id="ops-duel-list">' + (loadLocal().duels || []).map((d) =>
        '<p class="ops-row"><b>' + esc(namesOf(d.a_id || d.a)) + "</b><span>vs</span><b>" + esc(namesOf(d.b_id || d.b)) + '</b><span class="muted small">' + esc(d.work_date || d.date || "") + "</span><bdi>" + esc(d.score || 0) + "</bdi></p>").join("") + "</div>");
    return html;
  }
  function namesOf(id) { const m = members().find((x) => String(x.id) === String(id)); return m ? m.name : id; }

  function feats2(D) {
    let html = "";
    const me = D.by[meId()] || {};
    html += card("ops-raceweek", tr("أنا مقابل الأسبوع اللي فات", "Me vs last week"), "target-icon",
      '<p class="ops-row"><span>' + esc(tr("الأسبوع ده", "This week")) + '</span><bdi>' + (me.thisWeek || 0) + '</bdi><span class="muted small">·</span><span>' + esc(tr("اللي فات", "Last week")) + '</span><bdi>' + (me.lastWeek || 0) + '</bdi></p>' +
      (((me.thisWeek || 0) - (me.lastWeek || 0)) >= 0
        ? '<p class="ops-row" style="color:var(--mint)">' + esc(tr("كسبان عن الأسبوع اللي فات ▲", "Ahead of last week ▲")) + "</p>"
        : '<p class="ops-row" style="color:var(--bad)">' + esc(tr("متأخر عن الأسبوع اللي فات ▼", "Behind last week ▼")) + "</p>"));
    const heat = [];
    for (let i = 13; i >= 0; i--) {
      const d = addDays(D.today, -i);
      const v = me.days ? (me.days[d] || 0) : 0;
      heat.push('<i class="' + (v === 0 ? "" : v < 5 ? "l1" : v < 15 ? "l2" : v < 30 ? "l3" : "l4") + '" title="' + esc(d) + " · " + v + '"></i>');
    }
    html += card("ops-heat", tr("خريطة نشاطك (14 يوم)", "Your activity heatmap (14 days)"), "flame",
      '<div class="ops-heat">' + heat.join("") + "</div>");
    const arr = Object.values(D.by).sort((a, b) => b.total - a.total);
    const maxT = arr.length ? Math.max(1, ...arr.map((x) => x.total)) : 1;
    html += card("ops-hof", tr("قاعة المشاهير + لوحة الأسبوع", "Hall of Fame + weekly wall"), "trophy",
      arr.length ? rowsHtml(arr.slice(0, 5).map((r) => barRow(r.name, r.total, maxT))) : '<p class="muted small">لسه.</p>');
    const winArr = Object.values(D.by).sort((a, b) => b.rate - a.rate);
    html += card("ops-winrate", tr("معدل الفوز (إنهاء بدري)", "Win-rate (early finishers)"), "target-icon",
      winArr.length ? rowsHtml(winArr.map((r) => barRow(r.name, r.rate + "%", 100))) : '<p class="muted small">لسه.</p>');
    return html;
  }

  function feats3(D) {
    const me = D.by[meId()] || {};
    let html = "";
    html += card("ops-bounty", tr("مكافآت سريعة (Flash)", "Flash bounties"), "flame",
      '<p class="ops-row">' + esc(tr("أول 10 إرسالات النهارده = +50 نقطة. جاهز؟", "First 10 sends today = +50 pts. Ready?")) +
      '</p><p class="ops-row"><button type="button" class="button outline" id="ops-bounty-btn">' + esc(tr("فعّل مكافأة اليوم", "Activate today's bonus")) + '</button><bdi id="ops-bounty-state"></bdi></p>');
    html += card("ops-mystery", tr("صندوق غامض", "Mystery box"), "gift",
      '<p class="ops-row"><button type="button" class="button outline" id="ops-mystery-btn">' + esc(tr("افتح الصندوق", "Open the box")) + '</button></p><p class="ops-row" id="ops-mystery-out"></p>');
    html += card("ops-xp", tr("المستوى والشارات", "Level & badges"), "trophy",
      '<div class="ops-bars">' + Object.values(D.by).sort((a, b) => b.level - a.level || b.xp - a.xp).map((r) =>
        '<div class="ops-bar-row"><span>' + esc(r.name) + '</span><bdi>Lv ' + r.level + " · " + r.xp + " XP</bdi></div>").join("") + "</div>");
    html += card("ops-flair", tr("لون اسمك (Flair)", "Name flair color"), "palette",
      '<p class="ops-row"><input type="color" id="ops-flair-color" value="' + esc((loadLocal().flairs || {})[meId()] || "#5eead4") + '"><button type="button" class="button outline" id="ops-flair-btn">' + esc(tr("احفظ اللون", "Save color")) + "</button></p>");
    html += card("ops-finance", tr("مقسّم المالية (3 أطراف)", "Finance splitter (3-way)"), "target-icon",
      '<p class="ops-row"><label>' + esc(tr("المبلغ", "Amount")) + '<input id="ops-fin-amt" type="number" min="0" step="0.01" placeholder="0"></label></p>' +
      '<p class="ops-row"><bdi id="ops-fin-out"></bdi></p>' +
      '<label class="field">' + esc(tr("إجمالي دخل الأسبوع", "Week income total")) + '<input id="ops-fin-week" type="number" min="0" step="0.01"></label>' +
      '<button type="button" class="button outline" id="ops-fin-save">' + esc(tr("سجّل الدخل", "Log income")) + "</button>");
    html += card("ops-store", tr("متجر داخلي (استبدال النقاط)", "Internal store"), "gift",
      '<p class="ops-row">' + esc(tr("رصيدك: ", "Your balance: ")) + "<bdi>" + (me.points || 0) + '</bdi></p>' +
      '<p class="ops-row"><button type="button" class="button outline" data-store="coffee" data-cost="50">' + esc(tr("قهوة (50)", "Coffee (50)")) + '</button><button type="button" class="button outline" data-store="dayoff" data-cost="500">' + esc(tr("يوم إجازة (500)", "Day off (500)")) + '</button></p>' +
      '<p class="ops-row" id="ops-store-out"></p>');
    return html;
  }

  function feats4(D) {
    const me = D.by[meId()] || {};
    const ms = members();
    let html = "";
    html += card("ops-northstar", tr("نجمة الشمال (هدف الفريق)", "North-star (team goal)"), "target-icon",
      '<p class="ops-row"><bdi>' + Object.values(D.by).reduce((s, r) => s + (r.thisWeek || 0), 0) + '</bdi><span class="muted small">' + esc(tr(" إرسال الأسبوع ده للفريق كله", " team sends this week")) + "</span></p>");
    html += card("ops-vault", tr("خزنة الفريق (ملفات)", "Team vault (files)"), "target-icon",
      '<p class="ops-row"><input id="ops-vault-title" type="text" placeholder="' + esc(tr("اسم الملف", "File name")) + '"><input id="ops-vault-url" type="text" placeholder="' + esc(tr("الرابط", "Link")) + '"><button type="button" class="button outline" id="ops-vault-btn">' + esc(tr("أضف", "Add")) + "</button></p>" +
      '<ul class="ops-ul">' + (loadLocal().vault || []).map((v) => '<li><bdi dir="ltr">' + esc(v.url || "") + '</bdi> <span>' + esc(v.title || "") + "</span></li>").join("") + "</ul>");
    html += card("ops-decisions", tr("لوحة القرارات", "Decision board"), "target-icon",
      '<p class="ops-row"><input id="ops-dec-text" type="text" placeholder="' + esc(tr("قرار جديد", "New decision")) + '"><button type="button" class="button outline" id="ops-dec-btn">' + esc(tr("أضف", "Add")) + "</button></p>" +
      '<ul>' + (loadLocal().decisions || []).map((d) => "<li>" + esc(d.text || "") + ' <span class="muted small">' + esc(d.by || namesOf(d.decided_by) || "") + "</span></li>").join("") + "</ul>");
    html += card("ops-teamtasks", tr("مهام الفريق المشتركة", "Shared team tasks"), "target-icon",
      '<p class="ops-row"><input id="ops-tt-text" type="text" placeholder="' + esc(tr("مهمة للفريق", "Team task")) + '"><select id="ops-tt-owner">' + ms.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + "</option>").join("") + '</select><button type="button" class="button outline" id="ops-tt-btn">' + esc(tr("أضف", "Add")) + "</button></p>" +
      '<ul>' + (loadLocal().teamTasks || []).map((t) => "<li>" + esc(t.text || "") + " — " + esc(namesOf(t.owner)) + "</li>").join("") + "</ul>");
    html += card("ops-pulse", tr("نبض الفريق (آخر الحركة)", "Team pulse"), "flame",
      '<ul>' + (loadLocal().pulse || []).slice(0, 8).map((p) => "<li>" + esc(p.text || "") + ' <span class="muted small">' + esc((p.at || "").slice(11, 16)) + "</span></li>").join("") + "</ul>" +
      '<p class="ops-row"><button type="button" class="button outline" id="ops-pulse-btn">' + esc(tr("نبضة جديدة", "New pulse")) + '</button><input id="ops-pulse-text" type="text" placeholder="' + esc(tr("اكتب نبضة…", "Write a pulse…")) + '"></p>');
    html += card("ops-status", tr("حالة الفريق دلوقتي", "Team status now"), "target-icon",
      '<p class="ops-row">' + ms.map((m) => '<span class="chip">' + esc(m.name) + " · " + esc((loadLocal().statuses || {})[m.id] || tr("شغال", "working")) + "</span>").join(" ") + "</p>" +
      '<p class="ops-row"><select id="ops-status-sel"><option>' + esc(tr("شغال", "working")) + '</option><option>' + esc(tr("مFocused" === "x" ? "" : "مركّز", "focused")) + '</option><option>☕ ' + esc(tr("استراحة", "break")) + '</option><option>🌙 ' + esc(tr("سهران", "night owl")) + '</option></select><button type="button" class="button outline" id="ops-status-btn">' + esc(tr("حدّث حالتي", "Set my status")) + "</button></p>");
    return html;
  }

  function feats5(D) {
    const me = D.by[meId()] || {};
    let html = "";
    html += card("ops-focus", tr("وضع التركيز (Pomodoro)", "Focus mode (Pomodoro)"), "target-icon",
      '<p class="ops-row"><button type="button" class="button outline" id="ops-focus-btn">' + esc(tr("ابدأ 25 دقيقة تركيز", "Start 25-min focus")) + '</button><bdi id="ops-focus-out"></bdi></p>');
    html += card("ops-pacer", tr("إيقاع تلقائي (Auto-Pacer)", "Auto-Pacer"), "target-icon",
      '<p class="ops-row"><label><input type="checkbox" id="ops-pacer-on" ' + (loadLocal().pacer && loadLocal().pacer.on ? "checked" : "") + "> " + esc(tr("فعّل الإيقاع", "Enable pacer")) + '</label><input id="ops-pacer-rate" type="number" min="1" value="' + ((loadLocal().pacer || {}).perHour || 5) + '"><button type="button" class="button outline" id="ops-pacer-btn">' + esc(tr("احفظ", "Save")) + "</bdi></p>");
    html += card("ops-birthday", tr("تحية 3 الفجر + عدّاد", "3 AM countdown + greeting"), "flame",
      '<p class="ops-row">' + esc(tr("اليوم بيقفل الساعة 3 الفجر. باقي: ", "Day locks at 3 AM. Left: ")) + '<bdi id="ops-countdown"></bdi></p>');
    html += card("ops-next", tr("المهمة الجاية الجاهزة", "Next ready task"), "target-icon",
      '<p class="ops-row"><button type="button" class="button outline" id="ops-next-btn">' + esc(tr("العميل الجاهز دلوقتي", "Next ready client")) + '</button></p><p class="ops-row" id="ops-next-out"></p>');
    html += card("ops-sound", tr("لوحة أصوات الفريق", "Team soundboard"), "gift",
      '<p class="ops-row"><button type="button" class="button outline" data-snd="win">' + esc(tr("كسب 🎉", "Win 🎉")) + '</button><button type="button" class="button outline" data-snd="unlock">' + esc(tr("فتح 🔓", "Unlock 🔓")) + '</button><button type="button" class="button outline" data-snd="chime">' + esc(tr("رنين 🔔", "Chime 🔔")) + '</button></p>');
    html += card("ops-balance", tr("ميزان عبء العمل", "Workload balancer"), "target-icon",
      rowsHtml(Object.values(D.by).sort((a, b) => b.thisWeek - a.thisWeek).map((r) => barRow(r.name, r.thisWeek, Math.max(1, ...Object.values(D.by).map((x) => x.thisWeek))))));
    html += card("ops-backup", tr("نسخة احتياطية (JSON / CSV)", "Backup (JSON / CSV)"), "target-icon",
      '<p class="ops-row"><button type="button" class="button outline" id="ops-bak-json">' + esc(tr("تنزيل JSON", "Download JSON")) + '</button><button type="button" class="button outline" id="ops-bak-csv">' + esc(tr("تنزيل CSV", "Download CSV")) + '</button></p>');
    html += card("ops-digest", tr("ملخص نهاية اليوم (واتساب)", "End-of-day WhatsApp digest"), "flame",
      '<p class="ops-row"><button type="button" class="button outline" id="ops-digest-btn">' + esc(tr("جهّز ملخص واتساب", "Build WhatsApp digest")) + '</button></p><p class="ops-row" id="ops-digest-out"></p>');
    return html;
  }

  function dl(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json" }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function wire(D) {
    const L = loadLocal();
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on("ops-duel-btn", "click", async () => {
      const opp = $("ops-duel-opp") ? $("ops-duel-opp").value : "";
      if (!opp || String(opp) === String(meId())) return;
      const duel = { id: crypto.randomUUID(), a_id: String(meId()), b_id: String(opp), score: 0, work_date: D.today, created_at: new Date().toISOString() };
      const ok = await persistOps({ duels: [duel] });
      if (!ok) { const o = $("ops-duel-list"); if (o) o.textContent = tr("تعذّر بدء النزال. جرّب تاني.", "Couldn't start duel. Try again."); return; }
      L.duels.push(duel); saveLocal(); renderOps();
    });
    on("ops-bounty-btn", "click", () => { const s = $("ops-bounty-state"); if (s) s.textContent = tr("مفعّلة اليوم ✓ (+50)", "Active today ✓ (+50)"); });
    on("ops-mystery-btn", "click", async () => {
      const out = $("ops-mystery-out");
      // accurate points: only grant if balance known; never fake-save locally
      const bal = pointsOf(meId());
      const prizes = [tr("🎁 +25 نقطة", "🎁 +25 points"), tr("🛡 درع تجميد إضافي", "🛡 Extra freeze shield"), tr("☕ قهوة على الحساب", "☕ Free coffee"), tr("⭐ لقب البطل", "⭐ Hero title")];
      const pick = prizes[Math.floor(Math.random() * prizes.length)];
      // persist as reward record via RPC (admin-gated server-side); show only on success
      const db = window.SO7BA_DB_CLIENT || window.__so7baDb;
      let saved = false;
      if (db && typeof db.rpc === "function") {
        const { error } = await db.rpc("so7ba_action", { action: "grant_reward", p: { member_id: String(meId()), kind: "gift", title: pick, points: pick.includes("25") ? 25 : 0 } });
        saved = !error;
      }
      if (out) out.textContent = saved ? pick + " · " + tr("رصيدك", "Balance") + ": " + bal : tr("تعذّر حفظ الجائزة. جرّب تاني.", "Couldn't save prize. Try again.");
    });
    on("ops-flair-btn", "click", async () => {
      const color = $("ops-flair-color").value;
      const next = Object.assign({}, L.flairs, { [meId()]: color });
      const ok = await persistOps({ flairs: next });
      if (!ok) return;
      L.flairs = next; saveLocal();
    });
    on("ops-fin-save", "click", async () => {
      const v = Number($("ops-fin-week").value || 0); if (!(v > 0)) return;
      const ok = await persistOps({ finances: [{ amount: Math.round(v), note: "week income" }] });
      if (!ok) { const o = $("ops-fin-out"); if (o) o.textContent = tr("تعذّر الحفظ. جرّب تاني.", "Save failed. Try again."); return; }
      L.finances.push({ amount: v, at: new Date().toISOString(), by: meId() }); saveLocal();
    });
    const finAmt = $("ops-fin-amt");
    if (finAmt) finAmt.addEventListener("input", () => {
      const v = Number(finAmt.value || 0); const o = $("ops-fin-out");
      if (!o) return;
      if (!(v > 0)) { o.textContent = ""; return; }
      // normalized splitter: company 50% + team 50% split equally; shares always sum to 100%
      const team = members(); const per = team.length ? (50 / team.length) : 50;
      const shares = [{ name: tr("الشركة", "Company"), pct: 50 }].concat(team.map(m => ({ name: m.name || "", pct: Math.round(per * 100) / 100 })));
      const total = shares.reduce((s, x) => s + x.pct, 0);
      o.textContent = shares.map(x => x.name + ": " + (v * x.pct / 100).toFixed(2) + " (" + x.pct + "%)").join(" · ")
        + (Math.abs(total - 100) > 0.01 ? " · " + tr("المجموع", "Total") + " " + total.toFixed(2) + "%" : "");
    });
    document.querySelectorAll("[data-store]").forEach((b) => b.addEventListener("click", async () => {
      const cost = Number(b.dataset.cost || 0); const bal = (D.by[meId()] || {}).points || 0;
      const out = $("ops-store-out");
      if (bal < cost) { if (out) out.textContent = tr("رصيدك مش كفاية.", "Not enough balance."); return; }
      const entry = { item: b.dataset.store, cost, at: new Date().toISOString(), by: meId() };
      const ok = await persistOps({ store: L.store.concat([entry]) });
      if (!ok) { if (out) out.textContent = tr("تعذّر تسجيل الاستبدال. جرّب تاني.", "Couldn't save redemption. Try again."); return; }
      L.store.push(entry); saveLocal();
      if (out) out.textContent = tr("اتسجل الاستبدال ✓", "Redeemed ✓");
    }));
    on("ops-vault-btn", "click", async () => {
      const t = $("ops-vault-title").value.trim(), u = $("ops-vault-url").value.trim();
      if (!u) return;
      const entry = { title: t || u, url: u, by: meId() };
      const ok = await persistOps({ vault: L.vault.concat([entry]) });
      if (!ok) return;
      L.vault.push(entry); saveLocal(); renderOps();
    });
  }

  function wire2(D) {
    const L = loadLocal();
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on("ops-dec-btn", "click", async () => {
      const t = $("ops-dec-text").value.trim(); if (!t) return;
      const entry = { id: crypto.randomUUID(), text: t, decided_by: String(meId()), created_at: new Date().toISOString() };
      const ok = await persistOps({ decisions: [entry] });
      if (!ok) return;
      L.decisions.push(entry); saveLocal(); renderOps();
    });
    on("ops-tt-btn", "click", async () => {
      const t = $("ops-tt-text").value.trim(); if (!t) return;
      const entry = { text: t, owner: $("ops-tt-owner").value, done: false };
      const ok = await persistOps({ teamTasks: L.teamTasks.concat([entry]) });
      if (!ok) return;
      L.teamTasks.push(entry); saveLocal(); renderOps();
    });
    on("ops-pulse-btn", "click", async () => {
      const t = ($("ops-pulse-text").value || "").trim() || (namesOf(meId()) + " " + tr("بخلص شغله", "is finishing up"));
      const entry = { text: t, at: new Date().toISOString() };
      const ok = await persistOps({ pulse: [entry].concat(L.pulse) });
      if (!ok) return;
      L.pulse.unshift(entry); saveLocal(); renderOps();
    });
    on("ops-status-btn", "click", async () => {
      const next = Object.assign({}, L.statuses, { [meId()]: $("ops-status-sel").value });
      const ok = await persistOps({ statuses: next });
      if (!ok) return;
      L.statuses = next; saveLocal(); renderOps();
    });
    on("ops-focus-btn", "click", async () => {
      const next = { on: true, until: Date.now() + 25 * 60 * 1000 };
      const ok = await persistOps({ focus: next });
      if (!ok) { const o = $("ops-focus-out"); if (o) o.textContent = tr("تعذّر الحفظ. جرّب تاني.", "Save failed. Try again."); return; }
      L.focus = next; saveLocal();
      const tick = () => {
        const left = Math.max(0, L.focus.until - Date.now());
        const o = $("ops-focus-out");
        if (o) o.textContent = left > 0 ? Math.floor(left / 60000) + ":" + String(Math.floor(left / 1000) % 60).padStart(2, "0") : tr("خلصت الجلسة ✓", "Session done ✓");
        if (left > 0) setTimeout(tick, 1000);
      }; tick();
    });
    on("ops-pacer-btn", "click", async () => {
      const next = { on: $("ops-pacer-on").checked, perHour: Number($("ops-pacer-rate").value || 0) };
      const ok = await persistOps({ pacer: next });
      if (!ok) return;
      L.pacer = next; saveLocal();
    });
    on("ops-next-btn", "click", () => {
      const st = window.__so7baState; const clients = (st && st.clients) || [];
      const out = $("ops-next-out");
      const c = clients.find((x) => (x.status || "new") === "new") || clients[0];
      if (out) out.textContent = c ? (c.name || "") : tr("مفيش حد جاهز.", "Nobody ready.");
    });
    document.querySelectorAll("[data-snd]").forEach((b) => b.addEventListener("click", () => {
      const s = window.so7baSound;
      if (s && typeof s.play === "function") s.play(b.dataset.snd);
    }));
    on("ops-digest-btn", "click", () => {
      const parts = Object.values(D.by).map((r) => namesOf(r.id) + ": " + (r.days[D.today] || 0)).join(" · ");
      const txt = tr("ملخص الفريق النهارده: ", "Team digest today: ") + parts;
      const out = $("ops-digest-out");
      if (out) out.innerHTML = '<a target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">' + esc(tr("ابعت واتساب", "Send WhatsApp")) + "</a> — " + esc(txt);
    });
  }

  let cdStarted = false;
  let paletteKeyWired = false;
  function wire3(D) {
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on("ops-bak-json", "click", () => dl("so7ba-backup.json", JSON.stringify({ exportedAt: new Date().toISOString(), ops: loadLocal(), work: work() }, null, 2)));
    on("ops-bak-csv", "click", () => {
      const rows = [["date", "actor", "amount", "kind"]].concat((work() || []).map((w) => [(w.work_date || ""), namesOf(w.actor_id), w.amount || 0, w.kind || ""]));
      dl("so7ba-backup.csv", rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\n"), "text/csv;charset=utf-8");
    });
    if (!cdStarted) {
      cdStarted = true;
      const tickCd = () => {
        const cd = $("ops-countdown"); // re-query: renderOps replaces the node each render
        if (!cd) return;
        const now = new Date(); const end = new Date(now); end.setHours(3, 0, 0, 0);
        if (end <= now) end.setDate(end.getDate() + 1);
        const diff = end - now;
        cd.textContent = Math.floor(diff / 3600000) + "h " + Math.floor(diff / 60000) % 60 + "m";
      };
      tickCd();
      setInterval(tickCd, 30000);
    }
    if (!paletteKeyWired) {
      paletteKeyWired = true;
      document.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
          e.preventDefault();
          const dlg = $("ops-palette");
          document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dlg) d.close(); });
          if (dlg && !dlg.open) { dlg.showModal(); renderPalette(""); }
        }
      });
    }
    const palInput = $("ops-palette-input");
    if (palInput && !palInput.dataset.opsWired) {
      palInput.dataset.opsWired = "1";
      palInput.addEventListener("input", () => renderPalette(palInput.value));
    }
  }
  function paletteItems(q) {
    const out = [];
    const push = (label, hint, run) => { if (!q || label.toLowerCase().includes(q.toLowerCase())) out.push({ label, hint, run }); };
    push("🏠 " + tr("الرئيسية", "Home"), "#home", () => home().go && home().go("home"));
    push("👥 " + tr("العملاء", "Clients"), "#clients", () => home().go && home().go("clients"));
    push("✅ " + tr("مهام الأسبوع", "Week tasks"), "#week-tasks", () => home().go && home().go("tasks"));
    push("📊 " + tr("لوحة الأداء", "Dashboard"), "#dashboard", () => home().go && home().go("dashboard"));
    push("🏆 " + tr("الفريق والمكافآت", "Team & rewards"), "#team", () => home().go && home().go("team"));
    push("🎯 " + tr("غرفة العمليات", "Ops room"), "#ops", () => home().go && home().go("ops"));
    const st = window.__so7baState; const clients = (st && st.clients) || [];
    for (const c of clients.slice(0, 40)) push("👤 " + (c.name || ""), c.phone || "", () => { location.hash = "#clients"; });
    return out;
  }
  function renderPalette(q) {
    const host = $("ops-palette-results"); if (!host) return;
    host.replaceChildren(...paletteItems(q).slice(0, 12).map((it) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = it.label + (it.hint ? " · " + it.hint : "");
      b.addEventListener("click", () => { const d = $("ops-palette"); if (d && d.open) d.close(); it.run && it.run(); });
      return b;
    }));
  }
  const PRESERVE_IDS = ["ops-fin-amt", "ops-fin-week", "ops-pulse-text", "ops-dec-text", "ops-tt-text", "ops-vault-title", "ops-vault-url", "ops-duel-opp", "ops-tt-owner", "ops-status-sel"];
  function renderOps() {
    const host = $("ops-board"); if (!host) return;
    // preserve in-progress input values across re-render (render() runs on every app update)
    const saved = {};
    for (const id of PRESERVE_IDS) { const el = $(id); if (el) saved[id] = el.value; }
    const activeId = document.activeElement && document.activeElement.id && host.contains(document.activeElement) ? document.activeElement.id : "";
    const D = derived();
    host.innerHTML = '<div class="ops-grid">' + feats1(D) + feats2(D) + feats3(D) + feats4(D) + feats5(D) + "</div>";
    for (const id of PRESERVE_IDS) {
      if (!(id in saved)) continue;
      const el = $(id); if (!el) continue;
      el.value = saved[id];
      if (id === activeId) { try { el.focus({ preventScroll: true }); const len = el.value.length; if (el.setSelectionRange) el.setSelectionRange(len, len); } catch (e) {} }
    }
    wire(D); wire2(D); wire3(D);
    const note = $("ops-note"); if (note) note.hidden = true;
  }
  function bootOps() {
    loadLocal();
    cloudOk = false;
    const note = $("ops-note"); if (note && !cloudOk) note.hidden = false;
  }
  window.so7baOps = { render: renderOps, afterLogin: bootOps };
})();

