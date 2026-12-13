/* SO7BA - team performance scorecard, rewards log and official documents.
   Read-only over live state (state.work / state.achievements / state.rewards),
   same safe pattern as dashboard.js. Reward writes go through so7ba_action
   (grant_reward / delete_reward — supabase/rewards.sql); until that SQL is
   applied they fall back to this device's localStorage so nothing is lost. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const home = () => globalThis.so7baHome;
  const st = () => (typeof state !== "undefined" ? state : null);
  const members = () => st()?.members || [];
  const me = () => members().find(m => m.id === memberId) || null;
  const esc = s => String(s ?? "").replace(/[<>"'&]/g, c => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "&": "&amp;" }[c]));
  const en = () => document.documentElement.lang === "en";
  const tr = (ar, enText) => window.SO7BA_PREFS?.t ? window.SO7BA_PREFS.t(ar) : (en() ? enText : ar);
  const num = n => Math.max(0, Math.round(Number(n) || 0));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const KIND_ICON = { badge: "shield", gift: "gift", appreciation: "check", speed_bonus: "clock", certificate: "file" };
  const LOCAL_KEY = "so7ba.rewards.local.v1";
  const ROLE_LABEL = {
    frontend: ["مطور واجهات أمامية", "Frontend Developer"],
    social_sales: ["مسؤول التواصل الاجتماعي", "Social Sales"],
    backend: ["مطور خلفي", "Backend Developer"]
  };
  function roleLabel(m) {
    const pair = ROLE_LABEL[m?.role] ||
      (String(m?.name || "").includes("مازن") ? ROLE_LABEL.social_sales :
       String(m?.name || "").includes("أحمد") ? ROLE_LABEL.backend :
       String(m?.name || "").includes("سيمو") ? ROLE_LABEL.frontend : ["عضو فريق", "Team member"]);
    return en() ? pair[1] : pair[0];
  }
  const kindLabel = k => ({
    badge: tr("شارة", "Badge"), gift: tr("هدية", "Gift"),
    appreciation: tr("تقدير", "Appreciation"), speed_bonus: tr("مكافأة سرعة", "Speed bonus"),
    certificate: tr("شهادة", "Certificate")
  }[k] || k);

  /* ---------------- rewards: server rows + device fallback ---------------- */
  function localRewards() {
    try { const rows = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); return Array.isArray(rows) ? rows : []; }
    catch (e) { return []; }
  }
  function saveLocal(rows) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(rows)); } catch (e) {} }
  function allRewards() {
    const server = (st()?.rewards || []).map(r => ({ ...r, local: false }));
    const ids = new Set(server.map(r => String(r.id)));
    const local = localRewards().filter(r => !ids.has(String(r.id)))
      .map(r => ({ ...r, local: true }));
    return [...local, ...server].sort((a, b) => String(b.granted_at || "").localeCompare(String(a.granted_at || "")));
  }
  const rewardsOf = id => allRewards().filter(r => String(r.member_id) === String(id));
  const rewardPoints = id => rewardsOf(id).reduce((s, r) => s + num(r.points), 0);
  function canManageMe() {
    const h = home();
    if (h?.canManage) { try { return !!h.canManage(memberId); } catch (e) { return false; } }
    return !!me();
  }

  /* ---------------- scorecard ---------------- */
  function speedOf(id) {
    const rows = (st()?.work || [])
      .filter(w => String(w.actor_id) === String(id) && w.created_at)
      .map(w => new Date(w.created_at).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
    if (rows.length < 2) return { medianMin: null, count: rows.length };
    const gaps = [];
    for (let i = 1; i < rows.length; i++) gaps.push((rows[i] - rows[i - 1]) / 60000);
    gaps.sort((a, b) => a - b);
    return { medianMin: gaps[Math.floor(gaps.length / 2)], count: rows.length };
  }
  function speedPoints(medianMin) {
    if (medianMin == null) return 0;
    return medianMin <= 10 ? 20 : medianMin <= 20 ? 16 : medianMin <= 30 ? 12 :
           medianMin <= 45 ? 8 : medianMin <= 60 ? 5 : 2;
  }
  function scorecard(m) {
    const h = home(), s = st();
    const today = h?.businessDateOf ? h.businessDateOf() : (s?.today || "");
    const weekStart = s?.week || today;
    const dTarget = h?.dailyTargetOf ? num(h.dailyTargetOf(m.id)) : 0;
    const wTarget = h?.weeklyTargetOf ? num(h.weeklyTargetOf(m.id)) : 0;
    const dDone = h?.countedDoneOn ? num(h.countedDoneOn(m.id, today)) : 0;
    const wDone = h?.countedDoneBetween ? num(h.countedDoneBetween(m.id, weekStart, today)) : 0;
    const stats = h?.rewardStats ? h.rewardStats(m.id) : { total: 0, bestDay: 0, cleanDays: 0, streak: 0, proofs: 0 };
    const badges = h?.earnedBadges ? h.earnedBadges(m.id) : [];
    const badgesOn = badges.filter(b => b.on).length;
    const elapsed = weekStart && today
      ? clamp(Math.round((Date.parse(today + "T00:00:00Z") - Date.parse(weekStart + "T00:00:00Z")) / 86400000) + 1, 1, 7) : 0;
    const speed = speedOf(m.id);
    const parts = {
      completion: wTarget ? clamp(Math.round(wDone / wTarget * 100), 0, 100) / 100 * 35 : 0,
      consistency: elapsed ? clamp(stats.cleanDays / elapsed, 0, 1) * 25 : 0,
      speed: speedPoints(speed.medianMin),
      badges: badges.length ? badgesOn / badges.length * 10 : 0,
      proofs: clamp(num(stats.proofs), 0, 5),
      rewards: clamp(rewardPoints(m.id) / 40, 0, 5)
    };
    return {
      member: m, today, weekStart, dDone, wDone, dTarget, wTarget,
      dPct: dTarget ? clamp(Math.round(dDone / dTarget * 100), 0, 100) : 0,
      wPct: wTarget ? clamp(Math.round(wDone / wTarget * 100), 0, 100) : 0,
      stats, badges, badgesOn, speed, elapsed,
      points: rewardPoints(m.id), total: Math.round(Object.values(parts).reduce((a, b) => a + b, 0)),
      parts
    };
  }
  /* ---------------- rendering ---------------- */
  const icon = n => '<svg aria-hidden="true"><use href="#' + n + '"/></svg>';
  const memberName = id => members().find(m => String(m.id) === String(id))?.name || "";
  const avatar = m => '<span class="avatar a' + (Math.max(0, members().indexOf(m)) % 3) + '">' + esc(String(m.name || "?").slice(0, 1)) + '</span>';
  const bar = (done, target, label) => {
    const p = target ? clamp(Math.round(done / target * 100), 0, 100) : 0;
    return '<div class="trec-bar-row"><span>' + esc(label) + '</span>' +
      '<div class="bar" role="progressbar" aria-valuenow="' + p + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + p + '%"></span></div>' +
      '<bdi>' + num(done) + ' / ' + num(target) + ' · ' + p + '%</bdi></div>';
  };
  function dateText(iso) {
    if (!iso) return "—";
    const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
    if (!Number.isFinite(d.getTime())) return "—";
    try {
      return new Intl.DateTimeFormat(en() ? "en-GB" : "ar-EG-u-nu-latn",
        { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Cairo" }).format(d);
    } catch (e) { return String(iso).slice(0, 10); }
  }
  function tenureOf(sc) {
    const stamps = [...(st()?.work || []).filter(w => String(w.actor_id) === String(sc.member.id)).map(w => w.created_at),
      ...(st()?.achievements || []).filter(a => String(a.member_id) === String(sc.member.id)).map(a => a.earned_at),
      ...rewardsOf(sc.member.id).map(r => r.granted_at)].filter(Boolean).sort();
    const first = stamps[0] ? String(stamps[0]).slice(0, 10) : null;
    const days = first && sc.today ? Math.max(0, Math.round((Date.parse(sc.today + "T00:00:00Z") - Date.parse(first)) / 86400000)) : 0;
    return { first, days, text: !first ? "—" : days < 1 ? tr("اليوم", "Today") :
      days < 30 ? days + " " + tr("يوم", "days") :
      Math.round(days / 30) + " " + (en() ? "months" : "شهر") + " · " + days + " " + tr("يوم", "days") };
  }
  function partRow(label, value, max) {
    const p = max ? clamp(Math.round(value / max * 100), 0, 100) : 0;
    return '<div class="trec-part"><span>' + esc(label) + '</span>' +
      '<div class="bar" aria-hidden="true"><span style="width:' + p + '%"></span></div>' +
      '<bdi>' + Math.round(value) + ' / ' + max + '</bdi></div>';
  }
  function rewardRow(r) {
    return '<li class="trec-reward">' + icon(KIND_ICON[r.kind] || "shield") +
      '<span class="trec-reward-main"><b>' + esc(r.title || "—") + '</b>' +
      '<small>' + esc(kindLabel(r.kind)) + (r.note ? ' · ' + esc(r.note) : '') +
      ' · ' + esc(dateText(r.granted_at)) + (r.granted_by ? ' · ' + esc(tr("بواسطة ", "by ") + (memberName(r.granted_by) || "—")) : '') + '</small></span>' +
      (num(r.points) ? '<b class="trec-pts">+' + num(r.points) + '</b>' : '') +
      (canManageMe() ? '<button type="button" class="icon-button trec-del" data-reward-del="' + esc(r.id) + '" aria-label="' + esc(tr("حذف المكافأة", "Delete reward")) + '">' + icon("trash") + '</button>' : '') + '</li>';
  }
  function renderTeam() {
    const host = $("team-board"); if (!host) return;
    const note = $("team-records-note");
    const rows = members().map(scorecard).sort((a, b) => b.total - a.total);
    host.innerHTML = rows.map((sc, i) => {
      const m = sc.member, t = tenureOf(sc), mine = String(m.id) === String(memberId);
      const rewards = rewardsOf(m.id);
      return '<article class="card trec-card' + (mine ? " is-me" : "") + '">' +
        '<header class="trec-head">' + avatar(m) +
        '<div class="trec-id"><h3>' + esc(m.name) + (mine ? ' <bdi class="dash-you">' + esc(tr("أنت", "you")) + '</bdi>' : "") + '</h3>' +
        '<p class="muted small">' + esc(roleLabel(m)) + ' · ' + esc(tr("منذ ", "since ") + (t.first ? dateText(t.first) : "—")) + ' · ' + esc(t.text) + '</p></div>' +
        '<div class="trec-score"><b>' + sc.total + '</b><small>' + esc(tr("نقطة أداء", "score")) + '</small></div></header>' +
        '<div class="trec-bars">' + bar(sc.dDone, sc.dTarget, tr("اليوم", "Today")) + bar(sc.wDone, sc.wTarget, tr("الأسبوع", "Week")) + '</div>' +
        '<div class="trec-parts">' +
          partRow(tr("إتمام الهدف الأسبوعي", "Weekly completion"), sc.parts.completion, 35) +
          partRow(tr("انتظام الأيام", "Consistency"), sc.parts.consistency, 25) +
          partRow(tr("سرعة التنفيذ", "Speed"), sc.parts.speed, 20) +
          partRow(tr("الشارات", "Badges"), sc.parts.badges, 10) +
          partRow(tr("إثباتات الإرسال", "Send proofs"), sc.parts.proofs, 5) +
          partRow(tr("نقاط المكافآت", "Reward points"), sc.parts.rewards, 5) + '</div>' +
        '<p class="trec-meta muted small">' + esc(tr("إجمالي الإرسال", "Total sends")) + ' <bdi>' + num(sc.stats.total) + '</bdi>' +
          ' · ' + esc(tr("أفضل يوم", "Best day")) + ' <bdi>' + num(sc.stats.bestDay) + '</bdi>' +
          ' · ' + esc(tr("سلسلة", "Streak")) + ' <bdi>' + num(sc.stats.streak) + '</bdi>' +
          ' · ' + esc(tr("شارات مكتسبة", "Badges earned")) + ' <bdi>' + sc.badgesOn + '/' + sc.badges.length + '</bdi>' +
          (sc.speed.medianMin == null ? '' : ' · ' + esc(tr("متوسط زمن الإرسال", "Median send gap")) + ' ≈ <bdi>' + Math.round(sc.speed.medianMin) + ' ' + tr("دقيقة", "min") + '</bdi>') + '</p>' +
        (sc.badges.length ? '<div class="trec-badges">' + sc.badges.map(b =>
          '<span class="trec-chip' + (b.on ? " on" : "") + '">' + icon("shield") + esc(b.title) + '</span>').join("") + '</div>' : "") +
        '<div class="trec-rewards"><h4>' + icon("trophy") + esc(tr("المكافآت والهدايا", "Rewards & gifts")) +
          ' <bdi>' + rewards.length + '</bdi></h4>' +
          (rewards.length ? '<ul>' + rewards.map(rewardRow).join("") + '</ul>'
            : '<p class="muted small">' + esc(tr("لا توجد مكافآت مسجلة بعد.", "No rewards recorded yet.")) + '</p>') + '</div>' +
        '<div class="trec-actions">' +
          (canManageMe() ? '<button type="button" class="button outline" data-grant="' + esc(m.id) + '">' + icon("plus") + esc(tr("منح مكافأة", "Grant reward")) + '</button>' : "") +
          '<button type="button" class="button primary" data-cert="' + esc(m.id) + '">' + icon("file") + esc(tr("شهادة خبرة وإخلاء طرف", "Experience certificate")) + '</button>' +
          '<button type="button" class="button quiet" data-cv="' + esc(m.id) + '">' + icon("chart") + esc(tr("سيرة ذاتية (CV)", "CV")) + '</button>' +
          (i === 0 && rows.length > 1 ? '<span class="trec-top">' + icon("trophy") + esc(tr("الأعلى هذا الأسبوع", "Top this week")) + '</span>' : "") +
        '</div></article>';
    }).join("") || '<p class="muted small">' + esc(tr("لا توجد بيانات فريق بعد.", "No team data yet.")) + '</p>';
    if (note) note.hidden = true;
  }
  /* ---------------- documents ---------------- */
  function docRows(sc) {
    const t = tenureOf(sc), rewards = rewardsOf(sc.member.id);
    const rows = [
      [tr("الاسم", "Name"), sc.member.name],
      [tr("المسمى الوظيفي", "Job title"), roleLabel(sc.member)],
      [tr("تاريخ بداية العمل", "Start of service"), t.first ? dateText(t.first) : "—"],
      [tr("مدة الخدمة", "Length of service"), t.text],
      [tr("إجمالي الإرسالات الموثقة", "Documented sends"), num(sc.stats.total)],
      [tr("أفضل يوم", "Best day"), num(sc.stats.bestDay)],
      [tr("نقاط الأداء", "Performance score"), sc.total + " / 100"],
      [tr("نقاط المكافآت", "Reward points"), sc.points],
      [tr("الشارات المكتسبة", "Badges earned"), sc.badgesOn + " / " + sc.badges.length],
      [tr("الأيام النظيفة هذا الأسبوع", "Clean days this week"), num(sc.stats.cleanDays)],
      [tr("المكافآت المسجلة", "Recorded rewards"), rewards.length]
    ];
    return rows.map(([k, v]) => '<div class="doc-row"><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>').join("");
  }
  function docBadges(sc) {
    const on = sc.badges.filter(b => b.on);
    return on.length ? '<p class="doc-badges">' + on.map(b => '<span>' + esc(b.title) + '</span>').join(" ") + '</p>' : "";
  }
  function docRewards(sc) {
    const rewards = rewardsOf(sc.member.id);
    if (!rewards.length) return '<p class="muted">' + esc(tr("لا توجد مكافآت مسجلة.", "No rewards recorded.")) + '</p>';
    return '<ul class="doc-rewards">' + rewards.map(r =>
      '<li><b>' + esc(r.title) + '</b> · ' + esc(kindLabel(r.kind)) + ' · ' + esc(dateText(r.granted_at)) +
      (num(r.points) ? ' · +' + num(r.points) : '') + (r.note ? '<br>' + esc(r.note) : '') + '</li>').join("") + '</ul>';
  }
  function buildCertificate(m) {
    const sc = scorecard(m), t = tenureOf(sc), issue = sc.today || new Date().toISOString().slice(0, 10);
    return '<div class="doc doc-cert">' +
      '<header class="doc-head"><span class="doc-brand" dir="ltr">SO<span>7</span>BA</span>' +
      '<small>Software &amp; Web Solutions</small>' +
      '<h2>' + esc(tr("شهادة خبرة وإخلاء طرف", "Experience & Clearance Certificate")) + '</h2></header>' +
      '<p class="doc-lead">' + esc(tr("تشهد شركة SO7BA بأن", "SO7BA certifies that")) + ' <strong>' + esc(m.name) + '</strong> ' +
      esc(tr("عمل ضمن فريق خدمة العملاء والتواصل", "served on the customer service & outreach team")) +
      ' <span dir="ltr">(' + esc(roleLabel(m)) + ')</span>', +
      '</p><dl class="doc-meta">' + docRows(sc) + '</dl>' + docBadges(sc) +
      '<p class="doc-body">' + esc(tr("وقد أثبت التزامًا وانضباطًا في تنفيذ المهام الموكلة إليه، ولا توجد عليه أي التزامات معلقة تجاه الشركة. وقد مُنحت هذه الشهادة بناءً على سجل الأداء الموثق داخل مساحة عمل الفريق.",
        "He consistently met assigned targets with discipline, and has no outstanding obligations toward the company. This certificate is based on his documented record in the team workspace.")) + '</p>' +
      '<p class="doc-body"><strong>' + esc(tr("شهادة رقم:", "Certificate no.:")) + ' </strong><bdi dir="ltr">SO7BA-EXP-' +
      esc(String(m.id || "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase() || "TEAM") + '</bdi></p>' +
      '<div class="doc-sign"><span>' + esc(tr("إدارة فريق SO7BA", "SO7BA Team Management")) + '</span>' +
      '<span>' + esc(tr("تاريخ الإصدار:", "Issued:")) + ' ' + esc(dateText(issue)) + '</span></div>' +
      '<footer class="doc-foot"><span dir="ltr">All Rights Reserved © 2026 | By : Team so7ba</span>' +
      '<span>' + esc(tr("مدة الخدمة:", "Service length:")) + ' ' + esc(t.text) + '</span></footer></div>';
  }
  function buildCV(m) {
    const sc = scorecard(m), t = tenureOf(sc), rewards = rewardsOf(m.id);
    const skills = [...new Set([
      tr("تواصل مع العملاء عبر واتساب وتيليجرام وإنستجرام", "Customer outreach via WhatsApp, Telegram and Instagram"),
      tr("إدارة قوائم عملاء مشتركة ومتابعة الإرسال", "Shared client-list management and send tracking"),
      tr("التزام بأهداف يومية وأسبوعية موثقة", "Meeting documented daily and weekly targets"),
      ...(sc.stats.proofs >= 5 ? [tr("توثيق الإرسال بالإثبات", "Proof-documented sending")] : [])
    ])];
    return '<div class="doc doc-cv">' +
      '<header class="doc-head"><span class="doc-brand" dir="ltr">SO<span>7</span>BA</span>' +
      '<h2>' + esc(m.name) + '</h2><p class="doc-role">' + esc(roleLabel(m)) + ' · SO7BA</p></header>' +
      '<section><h3>' + esc(tr("نبذة مهنية", "Professional summary")) + '</h3>' +
      '<p class="doc-body">' + esc(tr("عضو في فريق خدمة العملاء والتواصل بشركة SO7BA (Software & Web Solutions) منذ ", "Team member at SO7BA (Software & Web Solutions) since ")) +
      esc(t.first ? dateText(t.first) : "—") + esc(tr("، مع سجل موثق من الإنجاز والالتزام بالأهداف اليومية والأسبوعية.",
        ", with a documented record of achievement against daily and weekly targets.")) + '</p></section>' +
      '<section><h3>' + esc(tr("الخبرة والإنجازات", "Experience & achievements")) + '</h3><dl class="doc-meta">' + docRows(sc) + '</dl></section>' +
      '<section><h3>' + esc(tr("المهارات", "Skills")) + '</h3><ul class="doc-skills">' +
      skills.map(s => '<li>' + esc(s) + '</li>').join("") + '</ul></section>' +
      docBadges(sc) +
      '<section><h3>' + esc(tr("المكافآت والتكريمات", "Rewards & honors")) + '</h3>' + docRewards(sc) + '</section>' +
      '<footer class="doc-foot"><span dir="ltr">All Rights Reserved © 2026 | By : Team so7ba</span>' +
      '<span>' + esc(tr("أُنشئت آليًا من سجل أداء فريق SO7BA — ", "Generated from the SO7BA team record — ")) + esc(dateText(sc.today)) + '</span></footer></div>';
  }
  function openDocument(kind, m) {
    const host = $("doc-body"); if (!host || !m) return;
    host.innerHTML = kind === "cv" ? buildCV(m) : buildCertificate(m);
    const dialog = $("doc-dialog");
    document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dialog) d.close(); });
    if (dialog && !dialog.open) dialog.showModal();
  }

  /* ---------------- grant / delete ---------------- */
  async function act(action, payload) {
    if (typeof perform === "function") {
      const r = await perform(action, payload);
      if (r) return r;
    }
    if (typeof cloud !== "undefined" && cloud?.rpc) {
      const { data, error } = await cloud.rpc("so7ba_action", { action, p: payload });
      if (!error) return data;
      throw error;
    }
    throw new Error("offline");
  }
  let grantFor = null;
  function openGrant(id) {
    if (!canManageMe()) return;
    grantFor = members().find(m => String(m.id) === String(id)) || null;
    const who = $("grant-who"); if (who && grantFor) who.textContent = grantFor.name;
    const dialog = $("grant-reward-dialog");
    document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dialog) d.close(); });
    if (dialog && !dialog.open) dialog.showModal();
    setTimeout(() => $("grant-title-input")?.focus(), 60);
  }
  async function submitGrant(event) {
    event.preventDefault();
    if (!grantFor || !canManageMe()) return;
    const title = ($("grant-title-input")?.value || "").trim().slice(0, 120);
    const kind = $("grant-kind")?.value || "badge";
    const note = ($("grant-note")?.value || "").trim().slice(0, 500);
    const points = clamp(num($("grant-points")?.value), 0, 100000);
    const error = $("grant-error");
    if (!title) { if (error) error.textContent = tr("اكتب عنوان المكافأة.", "Enter a reward title."); return; }
    const submit = event.target.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await act("grant_reward", { member_id: grantFor.id, kind, title, note, points });
      if (error) error.textContent = "";
    } catch (e) {
      const row = { id: "local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
        member_id: grantFor.id, kind, title, note, points,
        granted_by: memberId, granted_at: new Date().toISOString() };
      saveLocal([row, ...localRewards()]);
    } finally { if (submit) submit.disabled = false; }
    $("grant-reward-dialog")?.close();
    renderTeam();
    if (typeof notify === "function") notify(tr("اتسجلت المكافأة لـ " + grantFor.name + ".", "Reward recorded for " + grantFor.name + "."));
  }
  async function deleteReward(id) {
    if (!canManageMe()) return;
    const isLocal = localRewards().some(r => String(r.id) === String(id));
    if (isLocal) { saveLocal(localRewards().filter(r => String(r.id) !== String(id))); renderTeam(); return; }
    try { await act("delete_reward", { id }); }
    catch (e) { if (typeof notify === "function") notify(tr("تعذّر حذف المكافأة دلوقتي.", "Could not delete the reward right now.")); return; }
    renderTeam();
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    const board = $("team-board");
    if (board && !board.dataset.wired) {
      board.dataset.wired = "1";
      board.addEventListener("click", event => {
        const grant = event.target.closest("[data-grant]");
        if (grant) { openGrant(grant.dataset.grant); return; }
        const cert = event.target.closest("[data-cert]");
        if (cert) { const m = members().find(x => String(x.id) === String(cert.dataset.cert)); if (m) openDocument("cert", m); return; }
        const cv = event.target.closest("[data-cv]");
        if (cv) { const m = members().find(x => String(x.id) === String(cv.dataset.cv)); if (m) openDocument("cv", m); return; }
        const del = event.target.closest("[data-reward-del]");
        if (del) deleteReward(del.dataset.rewardDel);
      });
    }
    const form = $("grant-reward-form");
    if (form && !form.dataset.wired) { form.dataset.wired = "1"; form.addEventListener("submit", submitGrant); }
    const printBtn = $("doc-print");
    if (printBtn && !printBtn.dataset.wired) {
      printBtn.dataset.wired = "1";
      printBtn.addEventListener("click", () => window.print());
    }
  }
  document.addEventListener("DOMContentLoaded", () => { wire(); renderTeam(); });
  document.addEventListener("so7ba:lang", () => renderTeam());

  window.so7baTeamRecords = { render: renderTeam, scorecardOf(id) {
    const m = members().find(x => String(x.id) === String(id));
    return m ? scorecard(m) : null;
  } };
})();
