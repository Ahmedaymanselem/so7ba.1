"use strict";
/* Mazen approval + 72h follow-up layer on top of v2 (app2.js).
   Vault/themes/locks/targets already live in v2 (motion.js, prefs.js, app2.js);
   this file only adds: Mazen approval queue + 72h follow-up queue.
   Inert until the extended schema is applied (members carry a "role" key). */
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[<>\"'&]/g, c => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "&": "&amp;" }[c]));
  const members = () => (typeof state !== "undefined" && state?.members) || [];
  const me = () => members().find(m => m.id === memberId) || null;
  const gateReady = () => members().some(m => Object.prototype.hasOwnProperty.call(m, "role"));
  const isMazen = m => !!m && (m.role === "social_sales" || String(m.name || "").includes("مازن"));
  const memberName = id => members().find(m => m.id === id)?.name || "عضو الفريق";
  const chLabel = { whatsapp: "واتساب", telegram: "تيليجرام", instagram: "إنستجرام", snapchat: "سناب شات", x: "إكس", twitter_x: "إكس", tiktok: "تيك توك", facebook: "فيسبوك", email: "إيميل", phone: "تليفون", other: "قناة أخرى" };
  const say = t => { try { notify(t); } catch {} };
  const ding = () => { try { globalThis.so7baSound?.play?.("win"); } catch {} };

  function row(html) {
    const li = document.createElement("li");
    li.className = "review-row";
    li.innerHTML = html;
    return li;
  }
  function emptyRow(text) {
    const li = document.createElement("li");
    li.className = "muted small";
    li.textContent = text;
    return li;
  }

  function renderMazen() {
    const host = $("mazen-queue"); if (!host) return;
    if (!gateReady()) { host.replaceChildren(emptyRow("قائمة الاعتماد هتظهر بعد ما تتجهّز المساحة.")); return; }
    const pending = (state.clients || []).filter(c => c.status === "sent" && !c.mazen_approved && !isMazen(members().find(m => m.id === c.sent_by)));
    if (!pending.length) { host.replaceChildren(emptyRow("لا توجد إرسالات بانتظار الاعتماد الآن.")); return; }
    host.replaceChildren(...pending.map(c => {
      const li = row("<div><strong>" + esc(c.name || "بدون اسم") + "</strong><small>" +
        esc((chLabel[c.sent_channel] || c.sent_channel || "") + " · أرسلها " + memberName(c.sent_by)) + "</small></div>");
      if (isMazen(me())) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "button primary"; b.textContent = "اعتماد";
        b.addEventListener("click", async () => {
          b.disabled = true;
          const ok = await perform("mazen_approve", { id: c.id });
          b.disabled = false;
          if (ok) {
            say("تم اعتماد الإرسال واحتسابه في الهدف.");
            ding();
          }
        });
        li.append(b);
      } else {
        const s = document.createElement("span");
        s.className = "muted small";
        s.textContent = "بانتظار اعتماد مازن";
        li.append(s);
      }
      return li;
    }));
  }

  function lastSentMs(client) {
    if (client.sent_at) return new Date(client.sent_at).getTime() || 0;
    const rows = (state.work || []).filter(w => String(w.client_id) === String(client.id) && w.kind === "outreach");
    if (!rows.length) return 0;
    const last = rows.map(w => w.work_date || "").sort().pop();
    return last ? new Date(last + "T00:00:00").getTime() : 0;
  }

  function renderFollowup() {
    const host = $("followup-queue"); if (!host) return;
    const now = Date.now();
    const due = (state.clients || []).filter(c => {
      if (c.status !== "sent" || c.followup_done_at) return false;
      if (c.followup_due_at) return new Date(c.followup_due_at).getTime() <= now;
      const sent = lastSentMs(c);
      return sent > 0 && now - sent >= 3 * 86400000;
    });
    if (!due.length) { host.replaceChildren(emptyRow("لا توجد متابعات مستحقة الآن.")); return; }
    host.replaceChildren(...due.map(c => {
      const li = row("<div><strong>" + esc(c.name || "بدون اسم") + "</strong><small>مرّت تلات أيام على الإرسال من غير رد مسجل.</small></div>");
      const b = document.createElement("button");
      b.type = "button"; b.className = "button outline"; b.textContent = "سجّل المتابعة";
      b.addEventListener("click", async () => {
        b.disabled = true;
        const ok = await perform("followup_done", { id: c.id });
        b.disabled = false;
        if (ok) say("تم تسجيل المتابعة.");
      });
      li.append(b);
      return li;
    }));
  }

  function renderCRM() {
    if (typeof state === "undefined" || !memberId) return;
    try { renderMazen(); } catch (e) { console.error("mazen queue", e); }
    try { renderFollowup(); } catch (e) { console.error("followup queue", e); }
  }
  window.so7baRenderCRM = renderCRM;

  /* Calm error surface: never leak technical details into toasts. */
  const origNotify = typeof window.notify === "function" ? window.notify : null;
  if (origNotify && !window.__so7baCalmNotify) {
    window.__so7baCalmNotify = true;
    window.notify = function (text) {
      const s = String(text || "");
      if (/supabase|postgres|sql|42501|23505|jwt|http\s*[45]\d\d|failed to fetch|networkerror|typeerror|schema cache/i.test(s)) {
        return origNotify(document.documentElement.lang === "en" ? "Something went wrong. Please try again in a moment." : "حدثت مشكلة بسيطة. جرّب مرة تانية بعد لحظات.");
      }
      return origNotify(text);
    };
  }

  /* Hook into v2 render (app2.js exposes so7baHome.render; renderAll calls it). */
  function hook() {
    const home = globalThis.so7baHome;
    if (home && typeof home.render === "function" && !home.__crmHooked) {
      const prev = home.render;
      home.render = function () { prev(); renderCRM(); };
      home.__crmHooked = true;
      renderCRM();
      return true;
    }
    return false;
  }
  if (!hook()) {
    let tries = 0;
    const iv = setInterval(() => { if (hook() || ++tries > 40) clearInterval(iv); }, 500);
  }
  document.addEventListener("DOMContentLoaded", () => { hook(); renderCRM(); });
})();
