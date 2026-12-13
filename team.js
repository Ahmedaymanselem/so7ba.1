"use strict";

const weekdays = ["الجمعة","السبت","الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس"];
const dateLabel = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" });
let editingTask;
let manualTask;
let workLimit = 15;

function dayOffset(iso, offset) {
  const date = new Date(iso + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0,10);
}

function dateCaption(iso) {
  return dateLabel.format(new Date(iso + "T00:00:00Z"));
}

function displayMember(id) {
  return state.members.find(member => member.id === id)?.name || "عضو الفريق";
}

function button(text, action, className = "button outline") {
  const node = element("button", { type: "button", text, className });
  node.addEventListener("click", action);
  return node;
}

async function onForm(event, action) {
  event.preventDefault();
  const submit = event.target.querySelector('button[type="submit"]');
  submit.disabled = true;
  try { await action(); }
  finally { submit.disabled = false; }
}

function openTask(task = null) {
  editingTask = task;
  const owner = byId("task-owner");
  owner.replaceChildren(...state.members.map(member => new Option(member.name, member.id)));
  owner.value = task?.owner_id || memberId;
  owner.disabled = Boolean(task);
  byId("task-kind").value = task?.kind || "outreach";
  byId("task-kind").disabled = Boolean(task);
  byId("task-title").value = task?.title || "التواصل مع العملاء";
  byId("task-goal").value = task?.goal ?? "";
  byId("task-days").replaceChildren(...weekdays.map((day, index) => {
    const label = element("label");
    const input = element("input", { type: "checkbox", value: index });
    input.checked = task ? task.days.includes(index) : index > 0 && index < 6;
    label.append(input, day);
    return label;
  }));
  const taskDialog = byId("task-dialog");
  document.querySelectorAll("dialog[open]").forEach(d => { if (d !== taskDialog) d.close(); });
  if (taskDialog && !taskDialog.open) taskDialog.showModal();
}

function openManual(task) {
  manualTask = task;
  const date = byId("work-date");
  date.min = state.week;
  date.max = state.today;
  date.value = state.today;
  byId("work-caption").textContent = task.title + " · مهمة " + displayMember(task.owner_id);
  fillManualAmount();
  const workDialog = byId("work-dialog");
  document.querySelectorAll("dialog[open]").forEach(d => { if (d !== workDialog) d.close(); });
  if (workDialog && !workDialog.open) workDialog.showModal();
}

function fillManualAmount() {
  const match = state.work.find(work => work.actor_id === memberId && work.task_id === manualTask?.id &&
    work.work_date === byId("work-date").value);
  byId("work-amount").value = match?.amount ?? "";
}

function renderTasks() {
  byId("week-range").textContent = dateCaption(state.week) + " إلى " + dateCaption(dayOffset(state.week,6)) + " · يبدأ الجمعة";
  const tasks = state.tasks.filter(task => task.week_start === state.week);
  const taskList = byId("task-list");
  taskList.replaceChildren(...tasks.map(task => {
    const card = element("article", { className: "task-item" });
    const done = state.work.filter(work => work.work_date >= state.week &&
      (work.task_id === task.id || (task.kind === "outreach" && work.kind === "outreach" && work.goal_owner_id === task.owner_id)))
      .reduce((sum, work) => sum + work.amount,0);
    card.append(
      element("h3", { text: task.title }),
      element("p", { text: displayMember(task.owner_id) + " · " + (task.kind === "manual" ? "تسجيل يدوي" : "من تأكيد الإرسال") }),
      element("p", { text: "المطلوب يوميًا " + task.goal + " · المنجز أسبوعيًا " + done + " / " + task.goal * task.days.length }),
      element("p", { text: task.days.map(index => weekdays[index]).join("، ") }),
      iconButton("edit","تعديل " + task.title, () => openTask(task))
    );
    if (task.kind === "manual") card.append(button("سجّل إنجازك", () => openManual(task)));
    return card;
  }));
  if (!tasks.length) {
    const empty = element("div", { text: "", className: "empty" });
    empty.innerHTML = '<span class="empty-icon"><svg><use href="#calendar"/></svg></span><h3>لسه مفيش مهام الأسبوع ده</h3><p>أضف أول مهمة أو انسخ مهام الأسبوع اللي فات عشان تبدأوا الشغل.</p>';
    const cta = element("button", { type: "button", text: "أضف أول مهمة", className: "button primary" });
    cta.addEventListener("click", () => openTask());
    empty.append(cta);
    taskList.append(empty);
  }
  const logs = state.work.filter(work => work.work_date >= state.week).slice().reverse();
  byId("work-list").replaceChildren(...logs.slice(0,workLimit).map(work => {
    const task = state.tasks.find(item => item.id === work.task_id);
    const client = state.clients.find(item => item.id === work.client_id);
    const title = work.kind === "outreach" ? "تواصل" + (client?.name ? " مع " + client.name : "") : task?.title || "إنجاز يدوي";
    const help = work.goal_owner_id !== work.actor_id ? " · ساعد " + displayMember(work.goal_owner_id) : "";
    return element("p", { text: dateCaption(work.work_date) + " · " + displayMember(work.actor_id) + " · " + title + " × " + work.amount + help });
  }));
  if (!logs.length) {
    const empty = element("div", { text: "", className: "empty" });
    empty.innerHTML = '<span class="empty-icon"><svg><use href="#check"/></svg></span><h3>لسه مفيش إنجازات هذا الأسبوع</h3><p>أول إنجاز تسجله هيظهر هنا على طول.</p>';
    const cta = element("button", { type: "button", text: "سجّل أول إنجاز", className: "button primary" });
    cta.addEventListener("click", () => { document.getElementById("quick-log")?.click(); });
    empty.append(cta);
    byId("work-list").append(empty);
  }
  byId("work-more").hidden = logs.length <= workLimit;
}

function requested(person, week, days) {
  return state.tasks.filter(task => task.owner_id === person && task.week_start === week)
    .reduce((sum,task) => sum + task.goal * task.days.filter(day => days.includes(day)).length,0);
}

function completed(person, firstDay, lastDay) {
  return state.work.filter(work => work.actor_id === person && work.work_date >= firstDay && work.work_date <= lastDay)
    .reduce((sum,work) => sum + work.amount,0);
}

function percentage(done, goal) {
  return goal ? Math.round(done * 100 / goal) : null;
}

function renderPerformance() {
  const week = state.week;
  const today = state.today;
  const days = weekdays.map((_,index) => index);
  const elapsed = days.filter(day => dayOffset(week,day) <= today);
  const priorWeek = dayOffset(week,-7);
  const priorToday = dayOffset(today,-7);
  if (!state.members.length) {
    const empty = element("div", { text: "", className: "empty" });
    empty.innerHTML = '<span class="empty-icon"><svg><use href="#chart"/></svg></span><h3>لسه مفيش بيانات أداء</h3><p>لما تتسجل إنجازات وأهداف هتظهر هنا.</p>';
    const cta = element("button", { type: "button", text: "سجّل هدف الأسبوع", className: "button primary" });
    cta.addEventListener("click", () => document.getElementById("open-targets")?.click());
    empty.append(cta);
    byId("performance-list").replaceChildren(empty);
    return;
  }
  byId("performance-list").replaceChildren(...state.members.map(member => {
    const card = element("article", { className: "performance-item" });
    const daily = requested(member.id,week,[elapsed.at(-1)]);
    const weekly = requested(member.id,week,days);
    const todayDone = completed(member.id,today,today);
    const weekDone = completed(member.id,week,today);
    const currentPct = percentage(weekDone,requested(member.id,week,elapsed));
    const priorPct = percentage(completed(member.id,priorWeek,priorToday),requested(member.id,priorWeek,elapsed));
    const delta = currentPct === null || priorPct === null ? null : currentPct-priorPct;
    const detail = element("dl");
    const value = (done,target) => done + " / " + target + " · " + (target ? percentage(done,target) + "%" : "—");
    detail.append(element("dt",{text:"اليوم"}),element("dd",{text:value(todayDone,daily)}),
      element("dt",{text:"الأسبوع"}),element("dd",{text:value(weekDone,weekly)}));
    const deltaText = delta === null ? "لا توجد أهداف كافية للمقارنة"
      : delta === 0 ? "↔ نفس نسبة الأسبوع السابق"
      : (delta > 0 ? "↑ +" : "↓ −") + Math.abs(delta) + " نقطة مئوية";
    card.append(element("h3",{text:member.name}),detail,
      element("p",{text:deltaText,className:delta > 0 ? "delta up" : delta < 0 ? "delta down" : "delta"}));
    return card;
  }));

  const shownDays = days.filter(day => dayOffset(week,day) <= today);
  const series = shownDays.map(day => state.members.map(member => {
    const date = dayOffset(week,day);
    return completed(member.id,date,date);
  }));
  const maxTotal = Math.max(1,...series.map(counts => counts.reduce((sum,value) => sum+value,0)));
  const bars = element("div",{className:"daily-bars",role:"list","aria-label":"الإنجازات اليومية لكل شخص"});
  bars.append(...series.map((counts,index) => {
    const total = counts.reduce((sum,count) => sum+count,0);
    const description = weekdays[shownDays[index]] + " · " + counts.map((count,i)=>state.members[i].name + " " + count).join("، ");
    const column = element("div",{className:"daily-column",role:"listitem","aria-label":description,title:description});
    const track = element("div",{className:"bar-track","aria-hidden":"true"});
    for (const [i,count] of counts.entries()) {
      if (!count) continue;
      const segment = element("span",{className:"bar-segment series-" + i});
      segment.style.height = (count * 100 / maxTotal) + "%";
      track.append(segment);
    }
    column.append(element("bdi",{text:total}),track,element("span",{text:weekdays[shownDays[index]]}));
    return column;
  }));
  byId("daily-chart").replaceChildren(bars);
  byId("chart-legend").replaceChildren(...state.members.map((member,index) => {
    const entry = element("span");
    entry.append(element("i",{className:"legend-dot series-" + index}),member.name);
    return entry;
  }));
}

globalThis.so7baRenderTeam = () => {
  if (!state.today || !state.week) {
    for (const id of ["week-range","task-list","work-list","performance-list","daily-chart","chart-legend"]) byId(id).replaceChildren();
    return;
  }
  renderTasks();
  renderPerformance();
};

byId("add-task").addEventListener("click", () => openTask());
byId("work-date").addEventListener("change", fillManualAmount);
byId("work-more").addEventListener("click", () => { workLimit += 15; renderTasks(); });
byId("copy-week").addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await perform("copy_week");
    if (result) notify(result.copied ? "اتنسخ " + result.copied + " مهمة للأسبوع الحالي." : "مفيش مهام إضافية للنسخ.");
  } finally { button.disabled = false; }
});
byId("task-kind").addEventListener("change", () => {
  const title = byId("task-title");
  if (byId("task-kind").value === "manual" && title.value === "التواصل مع العملاء") title.value = "";
  if (byId("task-kind").value === "outreach" && !title.value) title.value = "التواصل مع العملاء";
});
byId("task-form").addEventListener("submit", event => onForm(event, async () => {
  const days = [...byId("task-days").querySelectorAll("input:checked")].map(input => Number(input.value));
  if (!days.length) { notify("اختار يوم عمل على الأقل."); return; }
  const result = await perform("task", {
    id: editingTask?.id, title: byId("task-title").value.trim(), owner_id: byId("task-owner").value,
    kind: byId("task-kind").value, goal: Number(byId("task-goal").value), days
  });
  if (result) { byId("task-dialog").close(); notify("تم حفظ المهمة."); }
}));
byId("work-form").addEventListener("submit", event => onForm(event, async () => {
  const result = await perform("manual", {
    task_id: manualTask.id, date: byId("work-date").value, amount: Number(byId("work-amount").value)
  });
  if (result) { byId("work-dialog").close(); notify("تم حفظ إجمالي إنجازك لهذا اليوم."); }
}));
globalThis.so7baRenderTeam();
