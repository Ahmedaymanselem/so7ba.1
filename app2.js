/* SO7BA workspace v2 - shared dashboard, weekly targets, daily quota with grace, locks, channels, views. */
(function () {
  "use strict";

  const DAY_SHIFT_HOURS = 3;                 // the business day closes at 3 AM Cairo
  // no shared fallback target: a member with no target set has no target and cannot be locked
  const WORK_DAYS = 5;                       // weekly target is spread over 5 work days
  const RULES_TABLE = "so7ba_team_rules";
  const TARGETS_TABLE = "so7ba_weekly_targets";
  const LOCKS_TABLE = "so7ba_day_locks";
  const CHANNELS_TABLE = "so7ba_client_channels";
  const WINDOW_TABLE = "so7ba_week_window";
  const CLAIMS_TABLE = "so7ba_client_claims";
  const PROOFS_TABLE = "so7ba_send_proofs";
  const FOLLOWUP_AFTER_MS = 72 * 3600 * 1000;
  const KINDS = { clients: "عملاء", frontend: "فرونت إند", backend: "باك إند", other: "تاني" };
  const STATUS_NAMES = { new: "لسه", sent: "اتبعتله", replied: "رد", followup: "متابعة" };
  const CHANNEL_PRESETS = [
    ["whatsapp", "واتساب"], ["telegram", "تيليجرام"], ["instagram", "إنستجرام"],
    ["snapchat", "سناب شات"], ["x", "إكس / تويتر"], ["tiktok", "تيك توك"],
    ["facebook", "فيسبوك"], ["email", "إيميل"], ["phone", "تليفون"], ["other", "قناة تانية"]
  ];

  let rules = new Map();
  let targets = [];
  let locks = [];
  let channels = [];
  let claims = [];
  let proofs = [];
  let windowCfg = { open_dow: 4, open_hour: 3, close_dow: 5, close_hour: 3 };
  let windowReady = false;
  let quotaReady = false;
  let quotaError = "";
  let lastReconcile = 0;
  let clockTimer = null;

  /* ---------------- Cairo time ---------------- */
  const cairoDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
  const cairoPartsFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const dateLabel = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  function cairoDate(date = new Date()) {
    const p = cairoDateFmt.formatToParts(date).reduce((a, x) => (a[x.type] = x.value, a), {});
    return `${p.year}-${p.month}-${p.day}`;
  }
  function businessDate(date = new Date()) {
    return cairoDate(new Date(date.getTime() - DAY_SHIFT_HOURS * 3600000));
  }
  function cairoOffsetMs(date) {
    const p = cairoPartsFmt.formatToParts(date).reduce((a, x) => (a[x.type] = x.value, a), {});
    const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return asUTC - (date.getTime() - date.getMilliseconds());
  }
  function cairoInstant(y, m, d, hour) {
    const guess = Date.UTC(y, m - 1, d, hour, 0, 0);
    let t = guess - cairoOffsetMs(new Date(guess));
    t = guess - cairoOffsetMs(new Date(t));
    return new Date(t);
  }
  function deadlineFor(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return cairoInstant(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), DAY_SHIFT_HOURS);
  }
  function previousBusinessDay(isoDate) {
    const [y, m, d] = isoDate.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }
  function dayLabel(iso) {
    if (!iso) return "—";
    return dateLabel.format(new Date(iso + "T00:00:00Z"));
  }
  function clockText() {
    const ms = Math.max(0, deadlineFor(businessDate()).getTime() - Date.now());
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    return `${h}:${String(m).padStart(2, "0")}`;
  }
  function hoursLeftText() {
    const ms = Math.max(0, deadlineFor(businessDate()).getTime() - Date.now());
    const h = Math.floor(ms / 3600000);
    const m = Math.round((ms % 3600000) / 60000);
    return h > 0 ? `${h} ساعة و${m} دقيقة` : `${m} دقيقة`;
  }

  /* ---------------- people, rules, targets ---------------- */
  const members = () => state.members || [];
  const ruleFor = id => rules.get(id) || null;
  function memberName(id) {
    return members().find(member => member.id === id)?.name || "عضو الفريق";
  }
  function isActive(id) {
    const rule = ruleFor(id);
    return rule ? rule.active !== false : true;
  }
  function canUnlock(id) {
    const rule = ruleFor(id);
    if (rule) return Boolean(rule.can_unlock);
    return ![...rules.values()].some(item => item.can_unlock);   // before setup nobody is trapped
  }
  function canLock(id) {
    const rule = ruleFor(id);
    if (rule) return Boolean(rule.can_lock);
    return ![...rules.values()].some(item => item.can_lock);
  }
  function canManage(id) {
    const rule = ruleFor(id);
    if (rule) return Boolean(rule.can_manage);
    return ![...rules.values()].some(item => item.can_manage);
  }
  function graceFor(id) {
    const rule = ruleFor(id);
    return Number.isFinite(rule?.grace) ? Number(rule.grace) : 0;
  }
  function weekTargets(id) {
    return targets.filter(item => item.member_id === id && item.week_start === state.week);
  }
  function roleKind(name) {
    const text = String(name || "");
    if (text.includes("مازن")) return "clients";
    if (text.includes("أحمد")) return "backend";
    if (text.includes("سيمو")) return "frontend";
    return "other";
  }
  async function saveMemberTarget(id, amount) {
    if (!canEditTargets(id)) { notify("وقت تعديل التارجت مقفول دلوقتي."); return false; }
    const week = state.week;
    const value = Math.max(0, Math.min(1000000, Math.round(Number(amount) || 0)));
    const kind = roleKind(memberName(id));
    const { error: clearError } = await cloud.from(TARGETS_TABLE).delete().eq("week_start", week).eq("member_id", id);
    if (clearError) { console.error("inline target clear", clearError); notify("تعذّر حفظ التارجت دلوقتي. جرّب تاني."); return false; }
    if (value > 0) {
      const { error } = await cloud.from(TARGETS_TABLE).insert([{ member_id: id, week_start: week, kind, label: KINDS[kind] || "", amount: value }]);
      if (error) { console.error("inline target", error); notify("تعذّر حفظ التارجت دلوقتي. جرّب تاني."); return false; }
    }
    await loadQuota();
    render();
    notify(value > 0 ? `تارجت ${memberName(id)} بقى ${value} في الأسبوع.` : `شيلنا تارجت ${memberName(id)}.`);
    return true;
  }
  function weeklyTarget(id) {
    const rows = weekTargets(id);
    const total = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    if (total > 0) return total;
    const task = (state.tasks || []).find(item => item.owner_id === id && item.kind === "outreach" && item.week_start === state.week);
    if (task?.goal) return task.goal * WORK_DAYS;
    return 0;                                  // no target set = no target, and no lock
  }
  function dailyTarget(id) {
    return Math.max(0, Math.ceil(weeklyTarget(id) / WORK_DAYS));
  }
  function doneOn(id, isoDate) {
    // Mazen gate: outreach by Simo/Ahmed counts only after Mazen approval.
    // Manual work and Mazen's own sends always count.
    const me = (state.members || []).find(m => m.id === id);
    const isMazen = !!me && (me.role === "social_sales" || String(me.name || "").includes("مازن"));
    const gateReady = (state.members || []).some(m => Object.prototype.hasOwnProperty.call(m, "role"));
    return (state.work || []).filter(work => {
      if (work.actor_id !== id || work.work_date !== isoDate) return false;
      if (!gateReady || work.kind === "manual" || isMazen) return true;
      const client = work.client_id ? (state.clients || []).find(c => c.id === work.client_id) : null;
      return !!client?.mazen_approved;
    }).reduce((sum, work) => sum + (Number(work.amount) || 0), 0);
  }
  function doneBetween(id, first, last) {
    return (state.work || []).filter(work => work.actor_id === id && work.work_date >= first && work.work_date <= last)
      .reduce((sum, work) => sum + (Number(work.amount) || 0), 0);
  }
  const openLockFor = id => locks.find(lock => lock.member_id === id && !lock.unlocked_at) || null;

  async function loadQuota() {
    try {
      const [ruleResult, targetResult, lockResult, channelResult, windowResult, claimResult, proofResult] = await Promise.all([
        cloud.from(RULES_TABLE).select("*"),
        cloud.from(TARGETS_TABLE).select("*"),
        cloud.from(LOCKS_TABLE).select("*").order("work_date", { ascending: false }).limit(200),
        cloud.from(CHANNELS_TABLE).select("*"),
        cloud.from(WINDOW_TABLE).select("*").limit(1),
        cloud.from(CLAIMS_TABLE).select("*").limit(2000),
        cloud.from(PROOFS_TABLE).select("*").order("created_at", { ascending: false }).limit(500)
      ]);
      const failure = [ruleResult, targetResult, lockResult, channelResult].find(result => result.error);
      if (failure) throw failure.error;
      rules = new Map((ruleResult.data || []).map(row => [row.member_id, row]));
      targets = targetResult.data || [];
      locks = lockResult.data || [];
      channels = channelResult.data || [];
      windowReady = !windowResult.error && Array.isArray(windowResult.data) && windowResult.data.length > 0;
      if (windowReady) {
        const row = windowResult.data[0];
        windowCfg = {
          open_dow: Number.isFinite(row.open_dow) ? row.open_dow : 4,
          open_hour: Number.isFinite(row.open_hour) ? row.open_hour : 3,
          close_dow: Number.isFinite(row.close_dow) ? row.close_dow : 5,
          close_hour: Number.isFinite(row.close_hour) ? row.close_hour : 3
        };
      }
      claims = claimResult.error ? [] : (claimResult.data || []);
      proofs = proofResult.error ? [] : (proofResult.data || []);
      quotaReady = true;
      quotaError = "";
    } catch (error) {
      console.error("quota", error);
      quotaReady = false;
      quotaError = "المساحة لسه بتتجهّز. جرّب تاني بعد شوية.";
    }
  }

  /* The day closes at 3 AM: anyone short by more than their grace gets locked. */
  async function reconcileLocks() {
    if (!quotaReady || !members().length || !state.week) return;
    if (Date.now() - lastReconcile < 60000) return;
    lastReconcile = Date.now();
    const today = businessDate();
    const closed = previousBusinessDay(today);
    if (closed < state.week) return;
    const rows = [];
    for (const member of members()) {
      const target = dailyTarget(member.id);
      if (!target) continue;
      const done = doneOn(member.id, closed);
      if (done + graceFor(member.id) >= target) continue;
      if (locks.some(lock => lock.member_id === member.id && lock.work_date === closed)) continue;
      rows.push({ member_id: member.id, work_date: closed, done, target, locked_by: null });
    }
    if (!rows.length) return;
    const { error } = await cloud.from(LOCKS_TABLE).upsert(rows, { onConflict: "member_id,work_date", ignoreDuplicates: true });
    if (!error) await loadQuota();
  }

  async function unlockRow(lockId) {
    const row = locks.find(item => item.id === lockId);
    if (!row || row.member_id === memberId || !canUnlock(memberId)) return;
    const { error } = await cloud.from(LOCKS_TABLE)
      .update({ unlocked_at: new Date().toISOString(), unlocked_by: memberId }).eq("id", lockId);
    if (error) { notify("تعذّر فتح القفل. جرّب تاني."); return; }
    notify("اتفتح القفل لـ " + memberName(row.member_id) + ".");
    await loadQuota();
    render();
  }

  async function lockMember(id) {
    if (id === memberId || !canLock(memberId)) return;
    const today = businessDate();
    const { error } = await cloud.from(LOCKS_TABLE).upsert([{
      member_id: id, work_date: today, done: doneOn(id, today), target: dailyTarget(id),
      locked_by: memberId, locked_at: new Date().toISOString(), unlocked_at: null
    }], { onConflict: "member_id,work_date" });
    if (error) { notify("تعذّر القفل. جرّب تاني."); return; }
    notify("اتقفل " + memberName(id) + " لحد ما حد يفتحه.");
    await loadQuota();
    render();
  }

  /* ---------------- settings ---------------- */
  async function saveRules() {
    if (!canManage(memberId)) return;
    const rows = [...document.querySelectorAll("[data-rule-row]")].map(row => ({
      member_id: row.dataset.ruleRow,
      active: row.querySelector("[data-active]").checked,
      can_lock: row.querySelector("[data-lock]").checked,
      can_unlock: row.querySelector("[data-unlock]").checked,
      can_manage: row.querySelector("[data-manage]").checked,
      grace: Math.max(0, Number(row.querySelector("[data-grace]").value) || 0)
    }));
    const { error } = await cloud.from(RULES_TABLE).upsert(rows, { onConflict: "member_id" });
    if (error) { console.error("rules", error); notify("تعذّر حفظ إعدادات الفريق دلوقتي. جرّب تاني."); return; }
    await loadQuota();
    render();
    notify("اتحفظت إعدادات الفريق.");
  }

  let targetDraft = [];
  function openTargets() {
    targetDraft = members().flatMap(member => weekTargets(member.id).map(row => ({ ...row })));
    for (const member of members()) {
      if (!targetDraft.some(row => row.member_id === member.id)) {
        targetDraft.push({ member_id: member.id, kind: member.name === "مازن" ? "clients" : "other", amount: 0, label: "" });
      }
    }
    renderTargetEditor();
    renderTargetsWindow();
    document.querySelectorAll("dialog[open]").forEach(d => { if (d.id !== "targets-dialog") d.close(); });
    const targetsDialog = document.getElementById("targets-dialog");
    if (targetsDialog && !targetsDialog.open) targetsDialog.showModal();
  }
  function renderTargetEditor() {
    const editable = canEditTargets();
    const host = document.getElementById("targets-editor");
    if (!host) return;
    host.replaceChildren(...members().map(member => {
      const wrap = document.createElement("div");
      wrap.className = "target-member";
      const head = document.createElement("div");
      head.className = "target-head";
      head.innerHTML = `<strong>${member.name}</strong><span class="muted small">المجموع ${targetDraft.filter(r => r.member_id === member.id).reduce((s, r) => s + (Number(r.amount) || 0), 0)}</span>`;
      wrap.append(head);
      const rows = targetDraft.filter(row => row.member_id === member.id);
      for (const row of rows) {
        const line = document.createElement("div");
        line.className = "target-line";
        const kind = document.createElement("select");
        kind.innerHTML = Object.entries(KINDS).map(([key, label]) => `<option value="${key}"${row.kind === key ? " selected" : ""}>${label}</option>`).join("");
        kind.disabled = !editable;
        kind.addEventListener("change", () => { row.kind = kind.value; });
        const amount = document.createElement("input");
        amount.type = "number";
        amount.min = "0";
        amount.max = "1000000";
        amount.value = row.amount || 0;
        amount.setAttribute("aria-label", "هدف " + member.name);
        amount.disabled = !editable;
        amount.addEventListener("input", () => { row.amount = Number(amount.value) || 0; });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon-button";
        remove.innerHTML = '<svg><use href="#trash"/></svg>';
        remove.setAttribute("aria-label", "حذف البند");
        remove.addEventListener("click", () => { targetDraft = targetDraft.filter(item => item !== row); renderTargetEditor(); });
        remove.hidden = !editable;
        line.append(kind, amount, remove);
        wrap.append(line);
      }
      const add = document.createElement("button");
      add.type = "button";
      add.className = "link-button";
      add.textContent = "+ بند تاني";
      add.hidden = !editable;
      add.addEventListener("click", () => {
        targetDraft.push({ member_id: member.id, kind: "other", amount: 0, label: "" });
        renderTargetEditor();
      });
      wrap.append(add);
      return wrap;
    }));
  }
  async function saveTargets() {
    if (!canEditTargets()) { notify("وقت تعديل التارجت مقفول دلوقتي."); return; }
    const week = state.week;
    const rows = targetDraft.filter(row => Number(row.amount) > 0).map(row => ({
      member_id: row.member_id, week_start: week, kind: row.kind,
      label: row.label || KINDS[row.kind] || "", amount: Number(row.amount) || 0
    }));
    const { error: clearError } = await cloud.from(TARGETS_TABLE).delete().eq("week_start", week);
    if (clearError) { console.error("targets clear", clearError); notify("تعذّر حفظ الأهداف دلوقتي. جرّب تاني."); return; }
    if (rows.length) {
      const { error } = await cloud.from(TARGETS_TABLE).insert(rows);
      if (error) { console.error("targets", error); notify("تعذّر حفظ الأهداف دلوقتي. جرّب تاني."); return; }
    }
    document.getElementById("targets-dialog").close();
    await loadQuota();
    render();
    notify("اتحفظت أهداف الأسبوع.");
  }



  /* ---------------- nudges: the site talks to you by name ---------------- */
  const NUDGE_SLOTS = [
    { key: "mid", offset: 600 },    // 13:00 Cairo
    { key: "eve", offset: 960 },    // 19:00 Cairo
    { key: "final", offset: 1350 }  // 01:30 Cairo, before the 3 AM close
  ];
  const NUDGE_LINES = {
    mid: [
      name => `يا ${name}، فاضل لك شوية على هدف النهارده. اليوم بيقفل الساعة 3 الفجر.`,
      name => `${name}، انت ورا شوية بس لسه فيه وقت. كمّل قبل ما اليوم يقفل.`,
      name => `يا ${name}، خليها النهارده. فاضل لك شوية والموقع هيفضل معاك لحد 3 الفجر.`
    ],
    eve: [
      name => `${name}، الوقت بيجري. فاضل لك شوية قبل القفل الساعة 3 الفجر.`,
      name => `يا ${name}، الليل داخلة. لو سيبتها لبكرة هتتراكم عليك.`,
      name => `${name}، فاضل لك شوية والناس بتقفل. خلّصها دلوقتي.`
    ],
    final: [
      name => `${name}، آخر فرصة: اليوم بيقفل الساعة 3 الفجر.`,
      name => `يا ${name}، فاضل أقل من ساعتين على القفل. متسيبهاش.`,
      name => `${name}، لو اليوم ده قفل وانت ناقص، القفل هيتفتح من حد تاني. خلّصها.`
    ]
  };
  let nudgeShown = null;

  function nudgeKey() { return "so7ba.nudge." + businessDate(); }
  function firedSlots() {
    try { return JSON.parse(localStorage.getItem(nudgeKey()) || "[]"); } catch { return []; }
  }
  function markSlot(key) {
    const list = firedSlots();
    if (!list.includes(key)) list.push(key);
    try { localStorage.setItem(nudgeKey(), JSON.stringify(list)); } catch {}
  }
  function minutesIntoDay() {
    let minutes = cairoClock().minutes - DAY_SHIFT_HOURS * 60;
    if (minutes < 0) minutes += 1440;
    return minutes;
  }
  function daysText(count) {
    const value = Number(count) || 0;
    if (value === 1) return "يوم واحد";
    if (value === 2) return "يومين";
    if (value >= 3 && value <= 10) return value + " أيام";
    return value + " يوم";
  }
  function greetingFor(name) {
    const hour = cairoClock().minutes / 60;
    const who = name ? " يا " + name : "";
    if (hour >= 4 && hour < 12) return "صباح الخير" + who;
    if (hour >= 12 && hour < 17) return "نهارك سعيد" + who;
    if (hour >= 17 && hour < 22) return "مساء الخير" + who;
    if (hour >= 22 || hour < 3) return "سهران" + who + "؟ خلّصها ونام";
    return "لسه صاحي" + who + "؟ اليوم بيقفل دلوقتي";
  }
  function firstName(id) {
    return String(memberName(id)).trim().split(/\s+/)[0] || "يا صاحبي";
  }
  function hideNudge() {
    const node = document.getElementById("nudge");
    if (node) { node.hidden = true; node.replaceChildren(); }
    nudgeShown = null;
  }
  function paintNudge(kind, tagText, title, body, actions) {
    const node = document.getElementById("nudge");
    if (!node) return;
    node.className = "nudge" + (kind === "push" ? " push-ask" : "");
    node.hidden = false;
    node.replaceChildren();
    const tag = document.createElement("div");
    tag.className = "nudge-tag";
    tag.innerHTML = "<i></i>";
    tag.append(document.createTextNode(tagText));
    const head = document.createElement("h3");
    head.textContent = title;
    const text = document.createElement("p");
    text.textContent = body;
    const row = document.createElement("div");
    row.className = "nudge-actions";
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button " + (action.style || "outline");
      button.textContent = action.label;
      button.addEventListener("click", action.run);
      row.append(button);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-button close";
    close.setAttribute("aria-label", "إغلاق");
    close.innerHTML = '<svg><use href="#close"/></svg>';
    close.addEventListener("click", hideNudge);
    node.append(close, tag, head, text, row);
    nudgeShown = kind;
  }
  function checkNudges() {
    if (!memberId || !quotaReady) return;
    if (!document.getElementById("top") || document.getElementById("top").hidden) return;
    if (nudgeShown) return;
    const today = businessDate();
    const target = dailyTarget(memberId);
    const done = doneOn(memberId, today);
    const left = Math.max(0, target - done);
    if (!target || !left) { return; }
    const slot = NUDGE_SLOTS.find(item => minutesIntoDay() >= item.offset && !firedSlots().includes(item.key));
    if (!slot) return;
    const lines = NUDGE_LINES[slot.key];
    const variant = lines[(new Date().getDate() + slot.offset) % lines.length];
    const name = firstName(memberId);
    const body = variant(name) + ` باقي لك ${left} من ${target}.`;
    markSlot(slot.key);
    paintNudge("nudge", "تذكير من المساحة", `${name}، لسه فاضل ${left}`, body, [
      { label: "افتح العملاء", style: "primary", run: () => { hideNudge(); go("clients"); } },
      { label: "بعد شوية", style: "outline", run: hideNudge }
    ]);
  }
  function askPush() {
    if (!memberId || !quotaReady) return false;
    if (!("Notification" in window) || Notification.permission !== "default") return false;
    if (localStorage.getItem("so7ba.push") === "done") return false;
    const seen = localStorage.getItem("so7ba.pushAsked");
    if (seen === businessDate()) return false;
    localStorage.setItem("so7ba.pushAsked", businessDate());
    paintNudge("push", "تنبيهات المساحة", "تحب ننبهك قبل ما اليوم يقفل؟",
      "بنبعتلك تنبيه باسمك لو فاضل لك شوية قبل 3 الفجر - تلات مرات في اليوم بالكتير، ومش هتوصلك حاجة تانية.", [
        { label: "شغّل التنبيهات", style: "primary", run: enablePush },
        { label: "لا شكرًا", style: "outline", run: () => { localStorage.setItem("so7ba.push", "declined"); hideNudge(); } }
      ]);
    return true;
  }
  function pushKeyBytes(text) {
    const padding = "=".repeat((4 - (text.length % 4)) % 4);
    const base = (text + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base);
    return Uint8Array.from([...raw].map(char => char.charCodeAt(0)));
  }
  async function enablePush() {
    hideNudge();
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      notify("المتصفح ده مش بيدعم التنبيهات. هينبهك جوه المساحة.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      localStorage.setItem("so7ba.push", "declined");
      notify("تمام، هينبهك جوه المساحة بس.");
      return;
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      const key = globalThis.SO7BA_VAPID || "";
      if (!key) { localStorage.setItem("so7ba.push", "done"); notify("التنبيهات جوه المساحة شغالة."); return; }
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(key) });
      const json = subscription.toJSON();
      const row = {
        member_id: memberId,
        endpoint: json.endpoint,
        p256dh: json.keys?.p256dh || "",
        auth: json.keys?.auth || "",
        updated_at: new Date().toISOString()
      };
      const { error } = await cloud.from("so7ba_push_subs").upsert([row], { onConflict: "endpoint" });
      localStorage.setItem("so7ba.push", "done");
      notify(error ? "التنبيهات جوه المساحة شغالة. بره المساحة محتاجة خطوة أخيرة." : "التنبيهات شغالة.");
    } catch (error) {
      localStorage.setItem("so7ba.push", "done");
      notify("التنبيهات جوه المساحة شغالة.");
    }
  }

  /* ---------------- rewards: streak, badges, trophy, certificate ---------------- */
  const BADGES = [
    { id: "first", title: "أول إرسال", note: "أول عميل تبعته من المساحة", test: (s) => s.total > 0 },
    { id: "ten", title: "10 في يوم", note: "10 عملاء في يوم واحد", test: (s) => s.bestDay >= 10 },
    { id: "fifty", title: "50 في الأسبوع", note: "50 عميل في أسبوع", test: (s) => s.weekDone >= 50 },
    { id: "streak3", title: "3 أيام ورا بعض", note: "تلات أيام هدفك خلص", test: (s) => s.streak >= 3 },
    { id: "streak7", title: "أسبوع كامل", note: "سبعة أيام هدفك خلص", test: (s) => s.streak >= 7 },
    { id: "clean", title: "أسبوع نضيف", note: "خمس أيام هدفك خلص في نفس الأسبوع", test: (s) => s.cleanDays >= 5 },
    { id: "proof", title: "بإثبات", note: "خمس إرسالات بإثبات", test: (s) => s.proofs >= 5 },
    { id: "early", title: "خلّصتها بدري", note: "هدف النهارده خلص قبل 6 المغرب", test: (s) => s.early }
  ];
  function dayMet(id, iso) {
    const target = dailyTarget(id);
    return target > 0 && doneOn(id, iso) >= target;
  }
  function streakFor(id) {
    let count = 0;
    let cursor = businessDate();
    if (!dayMet(id, cursor)) cursor = previousBusinessDay(cursor);
    for (let index = 0; index < 30; index++) {
      if (!dayMet(id, cursor)) break;
      count++;
      cursor = previousBusinessDay(cursor);
    }
    return count;
  }
  function weekDaysSoFar() {
    const days = [];
    let cursor = state.week;
    const today = businessDate();
    for (let index = 0; index < 7 && cursor <= today; index++) {
      days.push(cursor);
      cursor = new Date(Date.parse(cursor + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
    }
    return days;
  }
  function rewardStats(id) {
    const today = businessDate();
    const byDay = new Map();
    for (const work of (state.work || [])) {
      if (work.actor_id !== id || work.kind !== "outreach") continue;
      byDay.set(work.work_date, (byDay.get(work.work_date) || 0) + (Number(work.amount) || 0));
    }
    const weekDone = doneBetween(id, state.week, today);
    const cleanDays = weekDaysSoFar().filter(day => dayMet(id, day)).length;
    const myProofs = proofs.filter(row => String(row.member_id) === String(id)).length;
    return {
      total: [...byDay.values()].reduce((sum, value) => sum + value, 0),
      bestDay: Math.max(0, ...byDay.values()),
      weekDone,
      cleanDays,
      streak: streakFor(id),
      proofs: myProofs,
      early: dayMet(id, today) && cairoClock().minutes < 18 * 60
    };
  }
  function earnedBadges(id) {
    const stats = rewardStats(id);
    return BADGES.map(badge => ({ ...badge, on: badge.test(stats) }));
  }
  function trophyWinner() {
    let best = null;
    for (const member of members()) {
      const stats = rewardStats(member.id);
      if (stats.cleanDays < 5) continue;
      if (!best || stats.weekDone > best.weekDone) best = { name: member.name, weekDone: stats.weekDone };
    }
    return best;
  }
  function renderRewards() {
    const strip = document.getElementById("reward-strip");
    if (!strip || !memberId) return;
    const stats = rewardStats(memberId);
    const earned = earnedBadges(memberId).filter(badge => badge.on).length;
    const trophy = trophyWinner();
    const tiles = [
      { k: "السلسلة", v: `${stats.streak}`, s: stats.streak === 1 ? "يوم" : "يوم ورا بعض", lit: stats.streak > 0 },
      { k: "شاراتك", v: `${earned}`, s: `من ${BADGES.length}`, lit: earned > 0 },
      { k: "أسبوعك", v: `${stats.weekDone}`, s: weeklyTarget(memberId) ? `من ${weeklyTarget(memberId)}` : "من غير هدف", lit: stats.weekDone > 0 },
      { k: "كأس الأسبوع", v: trophy ? trophy.name : "—", s: trophy ? "أسبوع نضيف" : "لسه محدش خلص", trophy: Boolean(trophy) }
    ];
    strip.replaceChildren(...tiles.map(tile => {
      const node = document.createElement("div");
      node.className = "reward-tile" + (tile.trophy ? " trophy" : tile.lit ? " lit" : "");
      node.innerHTML = `<span class="k"></span><span class="v"></span><span class="k"></span>`;
      node.querySelector(".k").textContent = tile.k;
      node.querySelector(".v").textContent = tile.v;
      node.querySelectorAll(".k")[1].textContent = tile.s;
      return node;
    }));
  }
  function celebrate() {
    if (!memberId || !quotaReady) return;
    const today = businessDate();
    if (!dayMet(memberId, today)) return;
    const key = "so7ba.win." + today;
    try {
      if (localStorage.getItem(key) === "1") return;
      localStorage.setItem(key, "1");
    } catch { return; }
    globalThis.so7baSound?.play?.("win");
  }
  function certificateCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d");
    const scene = ctx.createLinearGradient(0, 0, 1080, 1350);
    scene.addColorStop(0, "#3a2b1c");
    scene.addColorStop(.46, "#221a12");
    scene.addColorStop(1, "#120e0a");
    ctx.fillStyle = scene;
    ctx.fillRect(0, 0, 1080, 1350);
    const glow = ctx.createRadialGradient(880, 140, 40, 880, 140, 720);
    glow.addColorStop(0, "rgba(243,217,168,.55)");
    glow.addColorStop(1, "rgba(243,217,168,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1080, 1350);
    const mint = ctx.createRadialGradient(180, 1180, 30, 180, 1180, 620);
    mint.addColorStop(0, "rgba(94,234,212,.34)");
    mint.addColorStop(1, "rgba(94,234,212,0)");
    ctx.fillStyle = mint;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.strokeStyle = "rgba(255,255,255,.22)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(56, 56, 968, 1238, 46);
    ctx.stroke();
    ctx.strokeStyle = "rgba(94,234,212,.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(76, 76, 928, 1198, 38);
    ctx.stroke();
    const name = memberName(memberId);
    const stats = rewardStats(memberId);
    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,.92)";
    ctx.font = "700 44px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText("SO7BA", 540, 210);
    ctx.fillStyle = "rgba(94,234,212,.95)";
    ctx.font = "700 26px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText("شهادة إنجاز", 540, 268);
    ctx.fillStyle = "#fdf8ef";
    ctx.font = "700 76px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText(name, 540, 470);
    ctx.fillStyle = "rgba(238,227,209,.92)";
    ctx.font = "400 34px 'Noto Arabic', Tahoma, sans-serif";
    const line = stats.cleanDays >= 5
      ? "خلّص أسبوع كامل من غير يوم ناقص"
      : "خلّص هدف اليوم قبل ما اليوم يقفل";
    ctx.fillText(line, 540, 560);
    ctx.fillStyle = "rgba(94,234,212,.95)";
    ctx.font = "700 120px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText(stats.cleanDays >= 5 ? daysText(stats.cleanDays) : `${stats.weekDone}`, 540, 740);
    ctx.fillStyle = "rgba(238,227,209,.75)";
    ctx.font = "400 28px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText(stats.cleanDays >= 5 ? "في الأسبوع ده" : "عميل في الأسبوع ده", 540, 790);
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.font = "400 26px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText(dayLabel(businessDate()), 540, 1080);
    ctx.fillStyle = "rgba(94,234,212,.9)";
    ctx.font = "700 26px 'Noto Arabic', Tahoma, sans-serif";
    ctx.fillText("فريق SO7BA · Software & Web Solutions", 540, 1140);
    return canvas;
  }
  function renderRewardsDialog() {
    const body = document.getElementById("rewards-body");
    if (!body || !memberId) return;
    const stats = rewardStats(memberId);
    const badges = earnedBadges(memberId);
    const trophy = trophyWinner();
    body.replaceChildren();
    const head = document.createElement("p");
    head.className = "muted small";
    head.textContent = `سلسلتك: ${stats.streak} يوم · ${daysText(stats.cleanDays)} نضيفة الأسبوع ده · ${stats.proofs} إرسال بإثبات.` +
      (trophy ? ` كأس الأسبوع مع ${trophy.name}.` : "");
    body.append(head);
    const grid = document.createElement("div");
    grid.className = "badge-grid";
    for (const badge of badges) {
      const node = document.createElement("div");
      node.className = "badge" + (badge.on ? " on" : "");
      node.innerHTML = '<span class="bi"><svg><use href="#shield"/></svg></span><b></b><span></span>';
      node.querySelector("b").textContent = badge.title;
      node.querySelector("span:last-child").textContent = badge.note;
      grid.append(node);
    }
    body.append(grid);
    const wrap = document.createElement("div");
    wrap.className = "cert-wrap";
    const eligible = dayMet(memberId, businessDate()) || stats.cleanDays >= 5;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button primary";
    button.textContent = eligible ? "نزّل شهادة الإنجاز" : "الشهادة بتفتح لما تخلّص هدفك";
    button.disabled = !eligible;
    button.addEventListener("click", async () => {
      const canvas = certificateCanvas();
      canvas.toBlob(async blob => {
        if (!blob) return;
        const file = new File([blob], "so7ba-certificate.png", { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file], title: "شهادة SO7BA" }); return; } catch {}
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "so7ba-certificate.png";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      }, "image/png");
    });
    wrap.append(button);
    if (eligible) wrap.append(certificateCanvas());
    body.append(wrap);
  }

  /* ---------------- weekly edit window ---------------- */
  const DOW_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  function cairoClock() {
    const p = cairoPartsFmt.formatToParts(new Date()).reduce((a, x) => (a[x.type] = x.value, a), {});
    const dow = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
    return { dow, minutes: (+p.hour) * 60 + (+p.minute) };
  }
  function hourWord(h) {
    if (h < 5) return "الفجر";
    if (h < 12) return "الصبح";
    if (h < 17) return "بعد الضهر";
    return "بالليل";
  }
  function hourText(h) {
    const text = (h === 0 ? 12 : h) + ":00";
    return text + " " + hourWord(h);
  }
  function windowInfo() {
    const cfg = windowCfg;
    const now = cairoClock();
    const openMin = cfg.open_dow * 1440 + cfg.open_hour * 60;
    let closeMin = cfg.close_dow * 1440 + cfg.close_hour * 60;
    if (closeMin <= openMin) closeMin += 7 * 1440;
    const nowMin = now.dow * 1440 + now.minutes;
    let rel = nowMin - openMin;
    if (rel < 0) rel += 7 * 1440;
    const span = closeMin - openMin;
    const open = rel < span;
    return { open, minutesLeft: open ? span - rel : 7 * 1440 - rel, cfg };
  }
  function windowStatusText() {
    const info = windowInfo();
    const cfg = info.cfg;
    const days = Math.floor(info.minutesLeft / 1440);
    const hours = Math.floor((info.minutesLeft % 1440) / 60);
    const left = days > 0 ? `${days} يوم و${hours} ساعة` : `${hours} ساعة`;
    return info.open
      ? `مفتوح للتعديل · بيقفل ${DOW_NAMES[cfg.close_dow]} ${hourText(cfg.close_hour)} · فاضل ${left}`
      : `مقفول · بيفتح ${DOW_NAMES[cfg.open_dow]} ${hourText(cfg.open_hour)} · فاضل ${left}`;
  }
  function first24hOfWeek() {
    const now = cairoClock();
    const rel = ((now.dow - 5 + 7) % 7) * 1440 + now.minutes;
    return rel < 1440;
  }
  function canEditTargets(id) {
    if (!memberId || !canManage(memberId)) return false;
    if (id && !weeklyTarget(id)) return true;
    return windowInfo().open || first24hOfWeek();
  }
  function renderTargetsWindow() {
    const note = document.getElementById("targets-window");
    const save = document.getElementById("save-targets");
    const editable = canEditTargets();
    if (save) { save.hidden = !editable; save.disabled = !editable; }
    if (!note) return;
    note.hidden = false;
    note.classList.toggle("open", editable);
    if (!canManage(memberId)) {
      note.textContent = "تعديل التارجت للي عنده صلاحية الإدارة بس.";
      return;
    }
    note.textContent = editable
      ? windowStatusText()
      : windowStatusText() + " · لحد ما يفتح، التارجت للقراءة بس.";
  }
  function fillWindowEditor() {
    const openDay = document.getElementById("window-open-day");
    const closeDay = document.getElementById("window-close-day");
    if (!openDay || !closeDay) return;
    const options = DOW_NAMES.map((name, index) => `<option value="${index}">${name}</option>`).join("");
    if (openDay.options.length !== 7) { openDay.innerHTML = options; closeDay.innerHTML = options; }
    openDay.value = String(windowCfg.open_dow);
    closeDay.value = String(windowCfg.close_dow);
    document.getElementById("window-open-hour").value = windowCfg.open_hour;
    document.getElementById("window-close-hour").value = windowCfg.close_hour;
    const node = document.getElementById("window-state");
    if (node) {
      node.textContent = windowStatusText();
      node.classList.toggle("closed", !windowInfo().open);
    }
  }
  async function saveWindow() {
    if (!canManage(memberId)) { notify("تعديل الوقت للي عنده صلاحية الإدارة."); return; }
    const next = {
      id: 1,
      open_dow: Number(document.getElementById("window-open-day").value) || 0,
      open_hour: Math.max(0, Math.min(23, Number(document.getElementById("window-open-hour").value) || 0)),
      close_dow: Number(document.getElementById("window-close-day").value) || 0,
      close_hour: Math.max(0, Math.min(23, Number(document.getElementById("window-close-hour").value) || 0)),
      updated_at: new Date().toISOString()
    };
    if (next.open_dow === next.close_dow && next.open_hour === next.close_hour) {
      notify("وقت الفتح ووقت القفل نفس الحاجة.");
      return;
    }
    const { error } = await cloud.from(WINDOW_TABLE).upsert([next], { onConflict: "id" });
    if (error) { console.error("window", error); notify("تعذّر حفظ وقت التعديل دلوقتي. جرّب تاني."); return; }
    windowCfg = { open_dow: next.open_dow, open_hour: next.open_hour, close_dow: next.close_dow, close_hour: next.close_hour };
    windowReady = true;
    notify("اتحفظ وقت تعديل التارجت.");
    fillWindowEditor();
    renderTargetsWindow();
    render();
  }

  /* ---------------- client claim ---------------- */
  const claimFor = clientId => claims.find(row => String(row.client_id) === String(clientId)) || null;
  function claimState(clientId) {
    const row = claimFor(clientId);
    if (!row) return { text: "", tone: "" };
    if (String(row.member_id) === String(memberId)) return { text: "محجوز لك", tone: "mine" };
    return { text: "مع " + memberName(row.member_id), tone: "other" };
  }
  async function claimClient(clientId) {
    if (!clientId || !memberId) return null;
    const existing = claimFor(clientId);
    if (existing) return existing;
    const row = { client_id: String(clientId), member_id: memberId, claimed_at: new Date().toISOString() };
    const { error } = await cloud.from(CLAIMS_TABLE).insert([row]);
    if (error) {
      if (String(error.code) === "23505") {
        const { data } = await cloud.from(CLAIMS_TABLE).select("*").eq("client_id", String(clientId)).limit(1);
        claims = claims.filter(item => String(item.client_id) !== String(clientId)).concat(data || []);
        render();
        return claimFor(clientId);
      }
      return null;
    }
    claims.push(row);
    render();
    return row;
  }
  async function takeClaim(clientId) {
    if (!clientId || !memberId) return false;
    const row = { client_id: String(clientId), member_id: memberId, claimed_at: new Date().toISOString() };
    const { error } = await cloud.from(CLAIMS_TABLE).upsert([row], { onConflict: "client_id" });
    if (error) { notify("تعذّر حجز العميل. جرّب تاني."); return false; }
    claims = claims.filter(item => String(item.client_id) !== String(clientId)).concat([row]);
    notify("العميل بقى معاك.");
    render();
    return true;
  }

  /* ---------------- send proofs ---------------- */
  const proofKey = (clientId, id, date) => `${clientId}|${id}|${date}`;
  function proofSet() {
    const set = new Set();
    for (const row of proofs) set.add(proofKey(row.client_id, row.member_id, row.work_date));
    return set;
  }
  function unverifiedToday(id, today) {
    const set = proofSet();
    return (state.work || []).filter(work => work.actor_id === id && work.work_date === today &&
      work.kind === "outreach" && work.client_id && !set.has(proofKey(work.client_id, id, today))).length;
  }
  let proofTarget = null;
  function askProof(clientId, channel) {
    if (!clientId) return;
    proofTarget = { clientId: String(clientId), channel: channel || "", date: businessDate() };
    const note = document.getElementById("proof-note");
    if (note) note.value = "";
    const file = document.getElementById("proof-file");
    if (file) file.value = "";
    const preview = document.getElementById("proof-preview");
    if (preview) { preview.hidden = true; preview.removeAttribute("src"); }
    const caption = document.getElementById("proof-caption");
    const client = (state.clients || []).find(item => String(item.id) === String(clientId));
    const label = (CHANNEL_PRESETS.find(item => item[0] === channel) || ["", "إرسال"])[1];
    if (caption) caption.textContent = `${client?.name || "العميل"} · ${label} · ${dayLabel(proofTarget.date)}`;
    const dialog = document.getElementById("proof-dialog");
    document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dialog) d.close(); });
    if (dialog && !dialog.open) dialog.showModal();
  }
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          const max = 900;
          const scale = Math.min(1, max / Math.max(image.width, image.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.72));
        };
        image.onerror = () => reject(new Error("الصورة مش مقروءة."));
        image.src = reader.result;
      };
      reader.onerror = () => reject(new Error("تعذّر قراءة الصورة."));
      reader.readAsDataURL(file);
    });
  }
  async function saveProof() {
    if (!proofTarget) return;
    const button = document.getElementById("proof-save");
    const note = document.getElementById("proof-note").value.trim();
    const file = document.getElementById("proof-file").files[0];
    button.disabled = true;
    try {
      let image = "";
      if (file) {
        try { image = await shrinkImage(file); }
        catch { notify("الصورة مش واضحة. جرّب صورة تانية أو اكتب الإثبات بالكلام."); return; }
      }
      if (!note && !image) { notify("ضيف نص أو صورة، أو اقفل النافذة وخلاص."); return; }
      const row = { client_id: proofTarget.clientId, member_id: memberId, work_date: proofTarget.date,
        channel: proofTarget.channel, note: note.slice(0, 1200), image };
      const { error } = await cloud.from(PROOFS_TABLE).insert([row]);
      if (error) {
        console.error("proof", error);
        notify(error.code === "42P01" || /schema cache/i.test(error.message || "")
          ? "الإثبات محتاج تحديث المساحة الأول. كلّم اللي بيدير المساحة."
          : "تعذّر حفظ الإثبات دلوقتي. جرّب تاني.");
        return;
      }
      proofs.unshift({ ...row, created_at: new Date().toISOString() });
      document.getElementById("proof-dialog").close();
      notify("اتحفظ الإثبات.");
      render();
    } finally {
      button.disabled = false;
    }
  }

  /* ---------------- follow-up + rescue ---------------- */
  function lastSentDate(clientId) {
    const rows = (state.work || []).filter(work => work.client_id && String(work.client_id) === String(clientId) && work.kind === "outreach");
    if (!rows.length) return "";
    return rows.map(work => work.work_date || "").sort().pop();
  }
  function daysSince(iso) {
    if (!iso) return 0;
    const [y, m, d] = iso.split("-").map(Number);
    const today = businessDate().split("-").map(Number);
    return Math.max(0, Math.round((Date.UTC(today[0], today[1] - 1, today[2]) - Date.UTC(y, m - 1, d)) / 86400000));
  }
  function lastSentAt(clientId) {
    const rows = (state.work || []).filter(work => work.client_id && String(work.client_id) === String(clientId) && work.kind === "outreach");
    let max = 0;
    for (const work of rows) {
      const raw = work.sent_at || work.created_at || work.work_date || "";
      let t = raw ? Date.parse(raw) : NaN;
      if (isNaN(t) && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const [y, m, d] = raw.split("-").map(Number);
        t = Date.UTC(y, m - 1, d, 3, 0, 0);
      }
      if (t > max) max = t;
    }
    return max;
  }
  function statusOf(client) {
    if (!client) return "new";
    if (client.status === "sent") {
      const sentAt = lastSentAt(client.id);
      if (sentAt && Date.now() - sentAt >= FOLLOWUP_AFTER_MS) return "followup";
    }
    return client.status;
  }
  function followupDays(input) {
    const client = input && typeof input === "object" ? input : (state.clients || []).find(item => String(item.id) === String(input));
    if (!client || statusOf(client) !== "followup") return 0;
    const sentAt = lastSentAt(client.id);
    return sentAt ? Math.floor((Date.now() - sentAt) / 86400000) : 0;
  }
  function clientRoutes(client) {
    const routes = [];
    if (client.phone) routes.push({ kind: "whatsapp", href: channelHref("whatsapp", client.phone), label: "واتساب" });
    if (client.instagram) routes.push({ kind: "instagram", href: channelHref("instagram", client.instagram), label: "إنستجرام" });
    if (client.telegram) routes.push({ kind: "telegram", href: channelHref("telegram", client.telegram), label: "تيليجرام" });
    for (const row of channelsOf(client.id)) routes.push({ kind: row.kind, href: channelHref(row.kind, row.value), label: channelLabel(row.kind) });
    return routes.filter(route => route.href);
  }
  function rescueCandidates() {
    const list = (state.clients || []).map(client => {
      const status = statusOf(client);
      return { client, status, routes: clientRoutes(client), days: followupDays(client) };
    }).filter(item => item.routes.length && (item.status === "new" || item.status === "followup"));
    list.sort((a, b) => {
      if ((a.status === "new") !== (b.status === "new")) return a.status === "new" ? -1 : 1;
      if (b.days !== a.days) return b.days - a.days;
      return String(a.client.name || "").localeCompare(String(b.client.name || ""), "ar");
    });
    return list.slice(0, 20);
  }
  function renderRescue() {
    const host = document.getElementById("rescue-list");
    if (!host) return;
    if (!quotaReady) {
      host.innerHTML = '<p class="muted small">القائمة هتظهر أول ما الاتصال يرجع.</p>';
      return;
    }
    const list = rescueCandidates();
    if (!list.length) {
      host.innerHTML = '<p class="muted small">مفيش عملاء متاحين دلوقتي. كلّم الفريق يفتحلك القفل.</p>';
      return;
    }
    host.replaceChildren(...list.map(item => {
      const row = document.createElement("div");
      row.className = "rescue-row";
      const route = item.routes[0];
      const meta = route.label + (item.status === "followup" && item.days ? " · متابعة " + item.days + " يوم" : "");
      row.innerHTML = `<span class="nm"></span><span class="muted small"></span>`;
      row.querySelector(".nm").textContent = item.client.name || "بدون اسم";
      row.querySelector(".small").textContent = meta;
      const link = document.createElement("a");
      link.className = "go";
      link.href = route.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "ابعت";
      row.append(link);
      return row;
    }));
  }

  /* ---------------- client channels ---------------- */
  const channelsOf = clientId => channels.filter(row => String(row.client_id) === String(clientId));
  function channelLabel(kind) {
    return (CHANNEL_PRESETS.find(item => item[0] === kind) || ["", kind])[1];
  }
  function channelHref(kind, value) {
    const text = String(value || "").trim();
    const digits = text.replace(/[^0-9]/g, "");
    const handle = text.replace(/^@+/, "").replace(/^https?:\/\/(www\.)?/, "");
    switch (kind) {
      case "whatsapp": return digits ? "https://wa.me/" + digits : "";
      case "telegram": return handle ? "https://t.me/" + handle.replace(/^\+/, "+") : "";
      case "instagram": return handle ? "https://ig.me/m/" + handle.split("/").pop() : "";
      case "snapchat": return handle ? "https://www.snapchat.com/add/" + handle.split("/").pop() : "";
      case "x": return handle ? "https://x.com/" + handle.split("/").pop() : "";
      case "tiktok": return handle ? "https://www.tiktok.com/@" + handle.replace(/^@/, "").split("/").pop() : "";
      case "facebook": return handle ? "https://facebook.com/" + handle.split("/").pop() : "";
      case "email": return text.includes("@") ? "mailto:" + text : "";
      case "phone": return digits ? "tel:+" + digits : "";
      default: return /^https?:\/\//.test(text) ? text : "";
    }
  }

  let channelClient = null;
  function openChannels(client) {
    channelClient = client;
    const title = document.getElementById("channels-title");
    if (title) title.textContent = "قنوات " + (client.name || "العميل");
    renderChannelList();
    document.querySelectorAll("dialog[open]").forEach(d => { if (d.id !== "channels-dialog") d.close(); });
    const channelsDialog = document.getElementById("channels-dialog");
    if (channelsDialog && !channelsDialog.open) channelsDialog.showModal();
  }
  function renderChannelList() {
    const host = document.getElementById("channels-list");
    if (!host || !channelClient) return;
    const rows = channelsOf(channelClient.id);
    if (!rows.length) {
      host.innerHTML = '<p class="muted small">مفيش قنوات مضافة. ضيف أي وسيلة تواصل تحت.</p>';
      return;
    }
    host.replaceChildren(...rows.map(row => {
      const line = document.createElement("div");
      line.className = "channel-line";
      const href = channelHref(row.kind, row.value);
      line.innerHTML = `<span class="chip idle">${channelLabel(row.kind)}</span><bdi dir="ltr">${row.value}</bdi>`;
      if (href) {
        const open = document.createElement("a");
        open.className = "button quiet";
        open.href = href;
        open.target = "_blank";
        open.rel = "noopener noreferrer";
        open.textContent = "فتح";
        line.append(open);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-button";
      remove.innerHTML = '<svg><use href="#trash"/></svg>';
      remove.setAttribute("aria-label", "حذف القناة");
      remove.addEventListener("click", async () => {
        const { error } = await cloud.from(CHANNELS_TABLE).delete().eq("id", row.id);
        if (error) { notify("تعذّر الحذف."); return; }
        await loadQuota();
        renderChannelList();
      });
      line.append(remove);
      return line;
    }));
  }
  async function addChannel() {
    if (!channelClient) return;
    const kind = document.getElementById("channel-kind").value;
    const value = document.getElementById("channel-value").value.trim();
    if (!value) { notify("اكتب قيمة القناة الأول."); return; }
    const { error } = await cloud.from(CHANNELS_TABLE).insert([{ client_id: String(channelClient.id), kind, value }]);
    if (error) { console.error("channel", error); notify("تعذّر إضافة القناة دلوقتي. جرّب تاني."); return; }
    document.getElementById("channel-value").value = "";
    await loadQuota();
    renderChannelList();
    render();
  }
  async function openExtraChannel(client, row) {
    const href = channelHref(row.kind, row.value);
    const message = (document.getElementById("message")?.value || "").trim();
    if (row.kind === "email") {
      const url = href + (message ? "?body=" + encodeURIComponent(message) : "");
      window.open(url, "_blank", "noopener");
    } else if (href) {
      window.open(href, "_blank", "noopener");
    } else if (message) {
      try { await navigator.clipboard.writeText(message); notify("القناة ملهاش رابط مباشر - الرسالة اتنسخت."); }
      catch { notify("انسخ الرسالة من زر النسخ."); }
    } else {
      notify("القناة ملهاش رابط مباشر. ضيف الرسالة الأول.");
    }
    if (typeof showSentQuestion === "function") {
      try { showSentQuestion(client, row.kind); } catch (error) { notify("لو بعت، سجّل الإنجاز من صفحة المهام."); }
    }
  }

  /* ---------------- views ---------------- */
  const VIEWS = { home: "home", clients: "clients", compose: "compose", tasks: "week-tasks", performance: "performance", dashboard: "dashboard", team: "team", ops: "ops" };
  const HASHES = { home: "#home", clients: "#clients", compose: "#compose", tasks: "#week-tasks", performance: "#performance", dashboard: "#dashboard", team: "#team", ops: "#ops" };
  function currentView() {
    const hash = location.hash.replace("#", "");
    return Object.keys(VIEWS).find(key => VIEWS[key] === hash || key === hash) || "home";
  }
  function showView(name, { scroll = true } = {}) {
    for (const [key, id] of Object.entries(VIEWS)) {
      const node = document.getElementById(id);
      if (node) node.classList.toggle("active", key === name);
    }
    document.querySelectorAll("[data-nav]").forEach(link => {
      if (link.dataset.nav === name) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (name === "dashboard") { try { globalThis.so7baDashboard?.render?.(); } catch (e) { console.error("dashboard", e); } }
    if (name === "team") { try { globalThis.so7baTeamRecords?.render?.(); } catch (e) { console.error("team records", e); } }
    if (name === "ops") { try { globalThis.so7baOps?.render?.(); } catch (e) { console.error("ops", e); } }
    if (scroll) window.scrollTo(0, 0);
  }
  function go(name) {
    if (location.hash === HASHES[name]) showView(name);
    else location.hash = HASHES[name];
    if (name === "dashboard") { try { globalThis.so7baDashboard?.render?.(); } catch (e) { console.error("dashboard", e); } }
    if (name === "team") { try { globalThis.so7baTeamRecords?.render?.(); } catch (e) { console.error("team records", e); } }
    if (name === "ops") { try { globalThis.so7baOps?.render?.(); } catch (e) { console.error("ops", e); } }
  }
  window.addEventListener("hashchange", () => showView(currentView()));

  /* ---------------- rendering ---------------- */
  function ringMarkup(percent, tone) {
    const radius = 42;
    const circumference = 2 * Math.PI * radius;
    const value = Math.max(0, Math.min(1, percent));
    return `<svg viewBox="0 0 100 100" aria-hidden="true">
      <circle class="track" cx="50" cy="50" r="${radius}"></circle>
      <circle class="fill ${tone || ""}" cx="50" cy="50" r="${radius}" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${(circumference * (1 - value)).toFixed(1)}"></circle>
    </svg>`;
  }
  function toneFor(done, target) {
    if (!target) return "";
    const ratio = done / target;
    return ratio >= 0.85 ? "" : ratio >= 0.5 ? "warn" : "bad";
  }
  function stateChip(done, target, lock) {
    if (lock && !lock.unlocked_at) return { text: "مقفول", tone: "bad" };
    if (!target) return { text: "من غير هدف", tone: "idle" };
    if (done >= target) return { text: "خلّص هدفه", tone: "" };
    if (done / target >= 0.6) return { text: "قريب", tone: "warn" };
    return { text: "متأخر", tone: "bad" };
  }

  function renderHome() {
    const today = businessDate();
    const myDone = doneOn(memberId, today);
    const myTarget = dailyTarget(memberId);
    const myWeek = doneBetween(memberId, state.week, today);
    const myWeekTarget = weeklyTarget(memberId);
    const myLock = openLockFor(memberId);

    const dateNode = document.getElementById("home-date");
    if (dateNode) dateNode.textContent = dayLabel(today);
    const nameNode = document.getElementById("my-quota-name");
    if (nameNode) nameNode.textContent = memberName(memberId);
    const doneNode = document.getElementById("my-done");
    if (doneNode) doneNode.textContent = myDone;
    const targetNode = document.getElementById("my-target");
    const resetNode = document.getElementById("my-quota-reset");
    if (targetNode) targetNode.textContent = myTarget ? "/ " + myTarget : "من غير تارجت";
    if (resetNode) resetNode.textContent = myTarget
      ? `التصفير اليومي الساعة 3:00 الفجر بتوقيت القاهرة · باقي ${Math.max(0, myTarget - myDone)}`
      : "التصفير اليومي الساعة 3:00 الفجر بتوقيت القاهرة · من غير تارجت";
    const leftNode = document.getElementById("my-left");
    if (leftNode) {
      const remaining = Math.max(0, myTarget - myDone);
      leftNode.textContent = !myTarget
        ? "من غير تارجت — اشتغل على راحتك"
        : remaining ? `باقي ${remaining} على هدف النهارده` : "هدف النهارده خلص";
    }
    const ringNode = document.getElementById("my-ring");
    if (ringNode) {
      ringNode.innerHTML = ringMarkup(myTarget ? myDone / myTarget : 0, toneFor(myDone, myTarget));
      const label = document.createElement("div");
      label.className = "ring-label";
      label.innerHTML = `<b>${myTarget ? Math.round(myDone * 100 / myTarget) : 0}%</b><span>من الهدف</span>`;
      ringNode.append(label);
    }
    const weekFill = document.getElementById("my-week-fill");
    if (weekFill) weekFill.style.width = Math.min(100, myWeekTarget ? myWeek * 100 / myWeekTarget : 0) + "%";
    const weekText = document.getElementById("my-week-text");
    if (weekText) weekText.textContent = myWeekTarget
      ? `الأسبوع: ${myWeek} من ${myWeekTarget}`
      : myWeek ? `الأسبوع: ${myWeek} منجز · من غير تارجت أسبوعي` : "لسه مفيش إنجاز أسبوعي — سجّل هدف الأسبوع من الأزرار تحت";
    const chip = document.getElementById("my-quota-state");
    if (chip) {
      const info = stateChip(myDone, myTarget, myLock);
      chip.textContent = info.text;
      chip.className = "chip " + info.tone;
    }
    const kinds = document.getElementById("my-targets-line");
    if (kinds) {
      const rows = weekTargets(memberId);
      kinds.textContent = rows.length
        ? rows.map(row => `${KINDS[row.kind] || row.kind} ${row.amount}`).join(" · ")
        : "مفيش أهداف متسجلة الأسبوع ده - حددها من زرار الأهداف";
    }
    renderTeam(today);
    renderRisk(today);
    renderPipeline();
    renderFeed(today);
    try { renderWeeklyReview(); } catch (e) { console.error("weekly review", e); }
    try { globalThis.so7baApp?.renderDayBanner?.(); } catch (e) { console.error("day banner", e); }
    renderRules();
  }

  function renderTeam(today) {
    const host = document.getElementById("team-rows");
    if (!host) return;
    let teamDone = 0, teamTarget = 0;
    host.replaceChildren(...members().map((member, index) => {
      const done = doneOn(member.id, today);
      const target = dailyTarget(member.id);
      const weekDone = doneBetween(member.id, state.week, today);
      const weekTarget = weeklyTarget(member.id);
      const lock = openLockFor(member.id);
      const active = isActive(member.id);
      teamDone += done; teamTarget += target;
      const row = document.createElement("div");
      row.className = "team-row" + (member.id === memberId ? " me" : "");
      const info = active ? stateChip(done, target, lock) : { text: "موقوف", tone: "idle" };
      const initials = (member.name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("");
      row.innerHTML = `
        <span class="avatar a${index % 3}">${initials || "?"}</span>
        <div class="team-main">
          <strong>${member.name}${member.id === memberId ? " · أنت" : ""}</strong>
          <div class="bar"><span style="width:${Math.min(100, target ? done * 100 / target : 0)}%"></span></div>
          <p class="muted small">${weekTarget ? `الأسبوع ${weekDone} / ${weekTarget}` : weekDone ? `الأسبوع ${weekDone} منجز · من غير تارجت` : "لسه مفيش إنجاز أسبوعي"} · سماح ${graceFor(member.id)}</p>
          ${unverifiedToday(member.id, today) ? `<span class="verified-pill no">${unverifiedToday(member.id, today)} من غير إثبات</span>` : `<span class="verified-pill">الإرسال كله بإثبات</span>`}
        </div>
        <div class="team-meta"><b>${target ? `${done}/${target}` : `${done}`}</b><span class="chip ${info.tone}">${info.text}</span></div>`;
      const editor = document.createElement("div");
      editor.className = "target-inline";
      if (canEditTargets(member.id)) {
        const label = document.createElement("span");
        label.textContent = "تارجت الأسبوع";
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.max = "1000000";
        input.step = "10";
        input.value = weekTarget;
        input.setAttribute("aria-label", "تارجت " + member.name);
        const commit = async () => {
          if (Number(input.value) === weekTarget) return;
          input.disabled = true;
          const ok = await saveMemberTarget(member.id, input.value);
          input.disabled = false;
          if (!ok) input.value = weekTarget;
        };
        input.addEventListener("change", commit);
        input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); input.blur(); } });
        editor.append(label, input);
      } else {
        editor.innerHTML = `<span class="muted small">تارجت الأسبوع ${weekTarget || "مش متحدد"}${canManage(memberId) ? " · التعديل بيفتح الخميس 3 الفجر" : ""}</span>`;
      }
      row.append(editor);
      if (member.id !== memberId) {
        const actions = document.createElement("div");
        actions.className = "team-actions-inline";
        if (lock && canUnlock(memberId)) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "button outline";
          button.textContent = "افتح القفل عن " + member.name;
          button.addEventListener("click", () => unlockRow(lock.id));
          actions.append(button);
        } else if (!lock && canLock(memberId)) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "button outline";
          button.innerHTML = '<svg><use href="#lock-icon"/></svg>اقفل ' + member.name;
          button.addEventListener("click", () => lockMember(member.id));
          actions.append(button);
        }
        if (actions.children.length) row.append(actions);
      }
      return row;
    }));
    const total = document.getElementById("team-total");
    if (total) total.textContent = `${teamDone} من ${teamTarget} · ${teamTarget ? Math.round(teamDone * 100 / teamTarget) : 0}%`;
  }

  function renderRisk(today) {
    const card = document.getElementById("risk-card");
    const host = document.getElementById("risk-list");
    if (!card || !host) return;
    const short = members().map(member => {
      const done = doneOn(member.id, today);
      const target = dailyTarget(member.id);
      return { member, done, target, remaining: Math.max(0, target - done), grace: graceFor(member.id) };
    }).filter(item => item.remaining > 0 && isActive(item.member.id));
    if (!short.length) { card.hidden = true; return; }
    card.hidden = false;
    host.replaceChildren(...short.map(item => {
      const row = document.createElement("div");
      row.className = "risk-item";
      const risky = item.remaining > item.grace;
      row.innerHTML = `<span>${item.member.name}</span><span class="muted small">باقي <bdi>${item.remaining}</bdi>${risky ? " · هيقفل لو خلص اليوم كده" : " · في حدود السماح"}</span>`;
      if (risky) row.classList.add("risky");
      return row;
    }));
  }

  function renderPipeline() {
    const counts = { new: 0, sent: 0, replied: 0, followup: 0 };
    for (const client of state.clients || []) counts[statusOf(client)] = (counts[statusOf(client)] || 0) + 1;
    const total = (state.clients || []).length || 1;
    const bar = document.getElementById("pipeline-bar");
    if (bar) {
      bar.replaceChildren(...["sent", "replied", "followup"].map(key => {
        const segment = document.createElement("span");
        segment.className = "s-" + key;
        segment.style.width = (counts[key] * 100 / total) + "%";
        return segment;
      }));
    }
    const legend = document.getElementById("pipeline-legend");
    if (legend) {
      const colors = { new: "#dcd9cc", sent: "#4d8f6a", replied: "#0F3B22", followup: "#b98a2f" };
      legend.replaceChildren(...Object.keys(counts).map(key => {
        const item = document.createElement("div");
        item.innerHTML = `<i style="background:${colors[key]}"></i><span>${STATUS_NAMES[key]}</span><b>${counts[key]}</b>`;
        return item;
      }));
    }
    const progress = document.getElementById("progress-count");
    if (progress) progress.textContent = Math.round((total - counts.new) * 100 / total) + "%";
    const hidden = document.getElementById("progress-bar");
    if (hidden) { hidden.max = total; hidden.value = total - counts.new; }
  }

  function renderComposeFeed() {
    const host = document.getElementById("compose-feed");
    if (!host) return;
    const items = (state.work || []).slice().sort((a, b) => (b.work_date || "").localeCompare(a.work_date || ""));
    const count = document.getElementById("compose-achievements-count");
    const note = document.getElementById("compose-achievements-note");
    const mine = items.filter(work => work.actor_id === memberId);
    if (count) count.textContent = `${items.length} إنجاز · ${mine.length} بتاعك`;
    if (note) note.textContent = items.length
      ? "آخر اللي اتعمل في المساحة، من كل الفريق."
      : "لسه مفيش إنجاز مسجل. أول رسالة تأكدها هتظهر هنا.";
    if (!items.length) {
      host.innerHTML = '<p class="empty-line">لسه مفيش إنجاز مسجل. ابعت أول عميل وأكد الإرسال.</p>';
      return;
    }
    host.replaceChildren(...items.slice(0, 10).map(work => {
      const client = (state.clients || []).find(item => item.id === work.client_id);
      const row = document.createElement("div");
      row.className = "feed-item";
      const title = work.kind === "outreach"
        ? `تواصل${client?.name ? " مع " + client.name : ""}`
        : (state.tasks || []).find(task => task.id === work.task_id)?.title || "إنجاز يدوي";
      row.innerHTML = `<span class="feed-dot"></span><span class="feed-text"></span><b class="feed-amount"><bdi dir="ltr"></bdi></b><time></time>`;
      row.querySelector(".feed-text").textContent = `${memberName(work.actor_id)} · ${title}`;
      row.querySelector("bdi").textContent = work.amount;
      row.querySelector("time").textContent = dayLabel(work.work_date);
      return row;
    }));
  }

  function renderFeed(today) {
    const host = document.getElementById("home-feed");
    if (!host) return;
    const items = (state.work || []).slice().sort((a, b) => (b.work_date || "").localeCompare(a.work_date || ""));
    if (!items.length) {
      host.innerHTML = `<p class="empty-line">لسه مفيش إنجاز مسجل. أول ما حد يبعت رسالة ويأكدها هتظهر هنا.</p>`;
      return;
    }
    host.replaceChildren(...items.slice(0, 8).map(work => {
      const client = (state.clients || []).find(item => item.id === work.client_id);
      const row = document.createElement("div");
      row.className = "feed-item";
      const title = work.kind === "outreach"
        ? `تواصل${client?.name ? " مع " + client.name : ""}`
        : (state.tasks || []).find(task => task.id === work.task_id)?.title || "إنجاز يدوي";
      const help = work.goal_owner_id && work.goal_owner_id !== work.actor_id ? ` · ساعد ${memberName(work.goal_owner_id)}` : "";
      row.innerHTML = `<span class="feed-dot"></span><span class="feed-text">${memberName(work.actor_id)} · ${title}${help}</span><b class="feed-amount"><bdi dir="ltr">${work.amount}</bdi></b><time>${dayLabel(work.work_date)}</time>`;
      return row;
    }));
  }

  function renderRules() {
    const host = document.getElementById("rules-editor");
    if (!host) return;
    const note = document.getElementById("rules-note");
    if (!quotaReady) {
      host.replaceChildren();
      if (note) { note.hidden = false; note.textContent = "إعدادات الفريق محتاجة الجداول الجديدة في قاعدة البيانات. " + quotaError; }
      return;
    }
    if (note) note.hidden = true;
    const editable = canManage(memberId);
    host.replaceChildren(...members().map(member => {
      const rule = ruleFor(member.id) || {};
      const row = document.createElement("div");
      row.className = "rule-row";
      row.dataset.ruleRow = member.id;
      row.innerHTML = `
        <strong>${member.name}</strong>
        <label><input data-active type="checkbox" ${rule.active !== false ? "checked" : ""} ${editable ? "" : "disabled"}> يدخل الموقع</label>
        <label><input data-lock type="checkbox" ${rule.can_lock ? "checked" : ""} ${editable ? "" : "disabled"}> يقفل</label>
        <label><input data-unlock type="checkbox" ${rule.can_unlock ? "checked" : ""} ${editable ? "" : "disabled"}> يفتح</label>
        <label><input data-manage type="checkbox" ${rule.can_manage ? "checked" : ""} ${editable ? "" : "disabled"}> يدير</label>
        <label class="grace"><input data-grace type="number" min="0" max="100000" value="${rule.grace ?? 0}" ${editable ? "" : "disabled"}> سماح</label>`;
      return row;
    }));
    if (editable && !document.getElementById("rules-save")) {
      const save = document.createElement("button");
      save.id = "rules-save";
      save.type = "button";
      save.className = "button primary";
      save.textContent = "حفظ إعدادات الفريق";
      save.addEventListener("click", saveRules);
      host.append(save);
    }
  }

  /* ---------------- screens ---------------- */
  function showBlocked() {
    const lock = openLockFor(memberId);
    const suspended = !isActive(memberId);
    const lockShell = document.getElementById("lock");
    const suspendedShell = document.getElementById("suspended");
    const top = document.getElementById("top");
    if (suspendedShell) suspendedShell.hidden = !suspended;
    if (lockShell) lockShell.hidden = suspended || !lock;
    if (top) top.hidden = suspended || Boolean(lock);
    document.body.classList.toggle("locked", suspended || Boolean(lock));
    document.body.classList.toggle("locked-out", suspended || Boolean(lock));
    if (suspended || lock) globalThis.so7baVault?.clear?.();
    if (suspended || !lock) return;
    const detail = document.getElementById("lock-detail");
    if (detail) detail.textContent = `قفلت ${dayLabel(lock.work_date)} على ${lock.done} من ${lock.target}. الشغل هيفضل مقفول لحد ما حد من الفريق يفتحهولك.`;
    const day = document.getElementById("lock-day");
    if (day) day.textContent = dayLabel(lock.work_date);
    const done = document.getElementById("lock-done");
    if (done) done.textContent = lock.done;
    const target = document.getElementById("lock-target");
    if (target) target.textContent = lock.target;
    const who = document.getElementById("lock-who");
    if (who) {
      const unlockers = members().filter(member => member.id !== memberId && canUnlock(member.id)).map(member => member.name);
      who.textContent = unlockers.length
        ? "اللي يقدر يفتحه: " + unlockers.join("، ")
        : "مفيش حد تاني عنده صلاحية الفتح. كلّم سيمو على واتساب.";
    }
    renderRescue();
  }

  function render() {
    if (!memberId) return;
    const clock = document.getElementById("day-clock-left");
    if (clock) clock.textContent = clockText();
    try { renderHome(); } catch (error) { console.error("home", error); }
    try { renderRewards(); } catch (error) { console.error("rewards", error); }
    try { renderComposeFeed(); } catch (error) { console.error("compose feed", error); }
    try { celebrate(); } catch (error) { console.error("celebrate", error); }
    showBlocked();
    try { checkNudges(); } catch (error) { console.error("nudge", error); }
    try { globalThis.so7baDashboard?.render?.(); } catch (e) { console.error("dashboard", e); }
    try { globalThis.so7baTeamRecords?.render?.(); } catch (e) { console.error("team records", e); }
    try { globalThis.so7baOps?.render?.(); } catch (e) { console.error("ops", e); }
  }

  let quotaChannel = null;
  let quotaReloadTimer = null;
  function subscribeQuota() {
    if (quotaChannel || !cloud || typeof cloud.channel !== "function") return;
    quotaChannel = cloud.channel("so7ba-quota");
    for (const table of [RULES_TABLE, TARGETS_TABLE, LOCKS_TABLE, CHANNELS_TABLE, WINDOW_TABLE, CLAIMS_TABLE, PROOFS_TABLE]) {
      quotaChannel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        clearTimeout(quotaReloadTimer);
        quotaReloadTimer = setTimeout(() => { loadQuota().then(render).catch(() => {}); }, 250);
      });
    }
    quotaChannel.subscribe();
  }

  async function afterLogin() {
    await loadQuota();
    await reconcileLocks();
    subscribeQuota();
    render();
    try { globalThis.so7baOps?.afterLogin?.(); } catch (e) { console.error("ops", e); }
    globalThis.so7baVault?.setGreeting?.(greetingFor(firstName(memberId)));
    setTimeout(() => { if (!nudgeShown) askPush(); }, 2600);
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const node = document.getElementById("day-clock-left");
      if (node) node.textContent = clockText();
      if (Date.now() - lastReconcile > 300000) reconcileLocks().then(render).catch(() => {});
      showBlocked();
    }, 30000);
    const node = document.getElementById("day-clock-left");
    if (node) node.textContent = clockText();
  }

  /* ---------------- Excel on demand ---------------- */
  let xlsxPromise = null;
  function ensureXlsx() {
    if (globalThis.XLSX) return Promise.resolve(globalThis.XLSX);
    if (!xlsxPromise) {
      xlsxPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "./vendor/xlsx.full.min.js";
        script.onload = () => resolve(globalThis.XLSX);
        script.onerror = () => { xlsxPromise = null; reject(new Error("تعذّر تحميل أداة Excel.")); };
        document.head.append(script);
      });
    }
    return xlsxPromise;
  }

  /* ---------------- add client ---------------- */
  function openAddClient() {
    for (const id of ["add-name", "add-phone", "add-other"]) {
      const node = document.getElementById(id);
      if (node) node.value = "";
    }
    document.querySelectorAll("dialog[open]").forEach(d => { if (d.id !== "add-client-dialog") d.close(); });
    const addClientDialog = document.getElementById("add-client-dialog");
    if (addClientDialog && !addClientDialog.open) addClientDialog.showModal();
    document.getElementById("add-name").focus();
  }
  async function submitAddClient(event) {
    event.preventDefault();
    const name = document.getElementById("add-name").value.trim();
    const phone = document.getElementById("add-phone").value.trim();
    const other = document.getElementById("add-other").value.trim();
    const kind = document.getElementById("add-kind").value;
    const error = document.getElementById("add-error");
    if (!name) { error.textContent = "اكتب اسم العميل."; return; }
    if (!phone && !other) { error.textContent = "ضيف وسيلة تواصل واحدة على الأقل."; return; }
    error.textContent = "";
    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const client = { name, phone: "", telegram: "", telegramPhone: "", instagram: "", status: "new" };
      if (phone) {
        const parsed = importer.parseContact(phone, "phone", countryId());
        if (parsed.issue || !parsed.phone) { error.textContent = parsed.issue || "راجع رقم الواتساب."; return; }
        client.phone = parsed.phone;
      }
      const result = await perform("import", {
        candidates: [{ id: "manual-" + Date.now(), source: "إضافة يدوية", row: 1, client }],
        review: []
      });
      if (!result) return;
      const added = (state.clients || []).find(item => (item.name || "").trim() === name && !channelsOf(item.id).length && !phone);
      document.getElementById("add-client-dialog").close();
      notify(`اتضاف ${name}.`);
      if (other) {
        const target = (state.clients || []).find(item => (item.name || "").trim() === name);
        if (target) {
          const { error: channelError } = await cloud.from(CHANNELS_TABLE).insert([{ client_id: String(target.id), kind, value: other }]);
          if (channelError) notify("العميل اتضاف بس القناة التانية ما اتسجلتش. افتح قنواته وضيفها.");
          await loadQuota();
        }
      }
      render();
    } finally {
      button.disabled = false;
    }
  }

  /* ---------------- login recovery + wiring ---------------- */
  function wireLoginRecovery() {
    const button = document.getElementById("forgot-password");
    if (!button) return;
    button.addEventListener("click", async () => {
      const message = document.getElementById("auth-message");
      const email = document.getElementById("login-email").value.trim();
      if (!email) {
        message.textContent = "اكتب بريدك في الخانة الأول، وبعدها اضغط نسيت كلمة المرور.";
        document.getElementById("login-email").focus();
        return;
      }
      button.disabled = true;
      try {
        const client = typeof cloud !== "undefined" && cloud ? cloud : window.supabase.createClient(window.SO7BA_SUPABASE.url, window.SO7BA_SUPABASE.key);
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
        message.textContent = error
          ? "تعذّر إرسال رابط الاستعادة. كلّم سيمو على واتساب 01553097676."
          : "بعتنالك رابط استعادة على " + email + ". راجع بريدك (وكمان الـ Spam).";
      } finally {
        button.disabled = false;
      }
    });
  }

  function wireHome() {
    const next = document.getElementById("quick-next");
    if (next) next.addEventListener("click", () => { go("clients"); setTimeout(() => document.getElementById("next-client")?.click(), 60); });
    const log = document.getElementById("quick-log");
    if (log) log.addEventListener("click", () => go("tasks"));
    const targetsButton = document.getElementById("open-targets");
    if (targetsButton) targetsButton.addEventListener("click", openTargets);
    const saveTargetsButton = document.getElementById("save-targets");
    if (saveTargetsButton) saveTargetsButton.addEventListener("click", saveTargets);
    const refresh = document.getElementById("lock-refresh");
    if (refresh) refresh.addEventListener("click", async () => {
      refresh.disabled = true;
      try { await loadQuota(); render(); } finally { refresh.disabled = false; }
    });
    const empty = document.getElementById("empty-import");
    if (empty) empty.addEventListener("click", () => document.getElementById("upload-button")?.click());
    const addClient = document.getElementById("add-client");
    if (addClient) addClient.addEventListener("click", openAddClient);
    const addForm = document.getElementById("add-client-form");
    if (addForm) addForm.addEventListener("submit", submitAddClient);
    const addChannelButton = document.getElementById("channel-add");
    if (addChannelButton) addChannelButton.addEventListener("click", addChannel);
    const channelKind = document.getElementById("channel-kind");
    if (channelKind) channelKind.innerHTML = CHANNEL_PRESETS.map(([key, label]) => `<option value="${key}">${label}</option>`).join("");
    const addKind = document.getElementById("add-kind");
    if (addKind) addKind.innerHTML = CHANNEL_PRESETS.map(([key, label]) => `<option value="${key}">${label}</option>`).join("");
    const suspendedRefresh = document.getElementById("suspended-refresh");
    if (suspendedRefresh) suspendedRefresh.addEventListener("click", async () => {
      suspendedRefresh.disabled = true;
      try { await loadQuota(); render(); } finally { suspendedRefresh.disabled = false; }
    });
  }

  function boot() {
    wireLoginRecovery();
    wireHome();
    const windowSave = document.getElementById("window-save");
    if (windowSave) windowSave.addEventListener("click", saveWindow);
    const proofSave = document.getElementById("proof-save");
    if (proofSave) proofSave.addEventListener("click", saveProof);
    const proofFile = document.getElementById("proof-file");
    if (proofFile) proofFile.addEventListener("change", async () => {
      const file = proofFile.files[0];
      const preview = document.getElementById("proof-preview");
      if (!file || !preview) return;
      try {
        preview.src = await shrinkImage(file);
        preview.hidden = false;
      } catch { preview.hidden = true; }
    });
    for (const id of ["open-rewards", "open-rewards-quick"]) {
      const button = document.getElementById(id);
      if (button) button.addEventListener("click", () => {
        renderRewardsDialog();
        const dialog = document.getElementById("rewards-dialog");
        document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dialog) d.close(); });
        if (dialog && !dialog.open) dialog.showModal();
      });
    }
    const settingsOpen = document.getElementById("settings-open");
    if (settingsOpen) settingsOpen.addEventListener("click", () => setTimeout(fillWindowEditor, 40));
    const rulesHost = document.getElementById("rules-editor");
    if (rulesHost) new MutationObserver(() => fillWindowEditor()).observe(rulesHost, { childList: true });
    if (typeof platformNames === "object") {
      Object.assign(platformNames, { snapchat: "سناب", x: "إكس", tiktok: "تيك توك", facebook: "فيسبوك", email: "إيميل", phone: "تليفون", other: "قناة" });
    }
    showView(currentView(), { scroll: false });
    if (!location.hash) history.replaceState(null, "", "#home");
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && memberId) {
        loadQuota().then(() => reconcileLocks().then(render).catch(() => {})).catch(() => {});
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  async function renderDayBanner(host, cairoMinutes, openOnlyFn) {
    host.hidden = true;
    host.replaceChildren();
    if (!memberId || !quotaReady) return;
    const today = businessDate();
    let dismissed = "";
    try { dismissed = localStorage.getItem("so7ba.dayBanner.dismissed") || ""; } catch (e) {}
    if (dismissed === today) return;
    const unlockable = locks.find(lock => !lock.unlocked_at && String(lock.member_id) !== String(memberId) && canUnlock(memberId));
    const nearCutoff = cairoMinutes >= 120 && cairoMinutes < 180;
    if (!unlockable && !nearCutoff) return;
    const text = document.createElement("span");
    if (unlockable) text.textContent = "في قفل مفتوح على " + memberName(unlockable.member_id) + ". اليوم بيقفل 3:00 الفجر بتوقيت القاهرة؛ تقدر تفتحه دلوقتي.";
    else text.textContent = "قرب قفل اليوم: التصفير الساعة 3:00 الفجر بتوقيت القاهرة. خلّص باقي هدفك قبل القفل.";
    host.append(text);
    if (unlockable) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button outline";
      button.textContent = "افتح القفل";
      button.addEventListener("click", async () => {
        button.disabled = true;
        await unlockRow(unlockable.id);
        button.disabled = false;
      });
      host.append(button);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-button";
    close.setAttribute("aria-label", "إغلاق التذكير اليومي");
    close.innerHTML = '<svg><use href="#close"/></svg>';
    close.addEventListener("click", () => {
      try { localStorage.setItem("so7ba.dayBanner.dismissed", today); } catch (e) {}
      host.hidden = true;
    });
    host.append(close);
    host.hidden = false;
  }
  function openSmartSend() {
    try {
      const wasCompose = document.getElementById("compose")?.classList.contains("active");
      const client = currentId ? (state.clients || []).find(item => String(item.id) === String(currentId)) : null;
      if (!client) {
        go("clients");
        setTimeout(() => document.getElementById("next-client")?.click(), 80);
        notify("اخترنا لك العميل التالي. راجع الرسالة ثم اضغط إرسال ذكي مرة أخرى.");
        return;
      }
      const msg = document.getElementById("message");
      const text = (msg?.value || "").trim();
      if (!text) {
        go("compose");
        setTimeout(() => document.getElementById("target")?.focus(), 60);
        notify("اكتب الرسالة أو اختر قالبًا أولًا.");
        return;
      }
      const selectors = wasCompose
        ? ['[data-channel="whatsapp"]', '[data-channel="telegram"]', '[data-channel="instagram"]']
        : ['[data-channel="whatsapp"]', '[data-channel="telegram"]', '[data-channel="instagram"]'];
      const channelButton = selectors.map(selector => document.querySelector(selector)).find(button => button && !button.disabled && !button.hidden);
      const routes = typeof clientRoutes === "function" ? clientRoutes(client) : [];
      const route = routes.find(item => item.kind === channelButton?.dataset.channel) || routes[0];
      if (!route) { notify("العميل ده مفيش له قناة تواصل جاهزة."); return; }
      if (channelButton && channelButton.dataset.channel === route.kind) channelButton.click();
      else window.open(route.href, "_blank", "noopener");
      const before = (state.work || []).filter(work => String(work.client_id) === String(client.id) && work.actor_id === memberId && work.work_date === businessDate()).length;
      setTimeout(() => {
        const after = (state.work || []).filter(work => String(work.client_id) === String(client.id) && work.actor_id === memberId && work.work_date === businessDate()).length;
        if (after === before && typeof askProof === "function") askProof(client.id, route.kind);
      }, 450);
    } catch (e) { notify("تعذّر فتح الإرسال الذكي."); }
  }
  function renderWeeklyReview() {
    const host = document.getElementById("weekly-review");
    if (!host) return;
    const today = businessDate();
    const cards = members().map(m => {
      const done = doneOn(m.id, today);
      const target = dailyTarget(m.id);
      const weekDone = doneBetween(m.id, state.week, today);
      const weekTarget = weeklyTarget(m.id);
      const next = target ? "التالي: " + target + " اليوم" : "من غير تارجت";
      return `<article class="card mini-review"><h4>${m.name}</h4><p class="muted small">اليوم: ${target ? done + " / " + target : done + " · من غير تارجت"} · الأسبوع: ${weekDone}${weekTarget ? " / " + weekTarget : ""}</p><p class="muted small">${next}</p></article>`;
    }).join("");
    host.innerHTML = cards || '<div class="empty"><span class="empty-icon"><svg><use href="#calendar"/></svg></span><h3>لسه مفيش بيانات أسبوعية</h3><p>أول ما تتسجل إنجازات هتظهر هنا.</p><button type="button" class="button primary" onclick="window.so7baHome.go(\'tasks\')">سجّل هدف الأسبوع</button></div>';
  }
  async function unlockFirstOpenLock() {
    const lock = locks.find(item => !item.unlocked_at && String(item.member_id) !== String(memberId) && canUnlock(memberId));
    if (!lock) return false;
    await unlockRow(lock.id);
    return true;
  }
  globalThis.so7baHome = {
    render, afterLogin, showView, go, ensureXlsx, loadQuota, openTargets, openSmartSend, renderWeeklyReview, renderDayBanner, unlockFirstOpenLock,
    channelsOf, openChannels, openExtraChannel,
    /* read-only helpers for the executive dashboard layer (dashboard.js) */
    countedDoneOn: doneOn, countedDoneBetween: doneBetween,
    weeklyTargetOf: weeklyTarget, dailyTargetOf: dailyTarget, businessDateOf: businessDate,
    canManage,
    demoLock(row) { locks = [row]; quotaReady = true; render(); },
    demoRules(rows) { rules = new Map(rows.map(row => [row.member_id, row])); quotaReady = true; render(); },
    demoTargets(rows) { targets = rows; render(); },
    demoChannels(rows) { channels = rows; },
    statusOf, followupDays, claimClient, claimState, takeClaim, askProof,
    windowInfo, windowStatusText, canEditTargets, renderRescue, clientRoutes,
    renderTargetsWindow, fillWindowEditor,
    demoWindow(row) { if (row) { windowCfg = { open_dow: row.open_dow, open_hour: row.open_hour, close_dow: row.close_dow, close_hour: row.close_hour }; windowReady = true; } render(); },
    demoClaims(rows) { claims = rows; render(); },
    demoProofs(rows) { proofs = rows; render(); },
    enablePush, checkNudges, renderRewards, renderRewardsDialog, rewardStats, earnedBadges,
    demoNudge() { checkNudges(); },
    demoNudgeNow() {
      const today = businessDate();
      const target = dailyTarget(memberId) || 10;
      const done = doneOn(memberId, today);
      const left = Math.max(1, target - done);
      const name = firstName(memberId);
      paintNudge("nudge", "تذكير من المساحة", `${name}، لسه فاضل ${left}`,
        `يا ${name}، الوقت بيجري. فاضل لك ${left} قبل القفل الساعة 3 الفجر. باقي لك ${left} من ${target}.`,
        [{ label: "افتح العملاء", style: "primary", run: () => { hideNudge(); go("clients"); } },
         { label: "بعد شوية", style: "outline", run: hideNudge }]);
    },
    demoAskPush() { return askPush(); }
  };
}());
