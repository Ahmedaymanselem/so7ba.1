"use strict";

const core = globalThis.So7baCore;
const storageKey = "so7ba.chat.v1";
const logoKey = "so7ba.chat.logo";
const brandLogoPath = ""; // Set to "./assets/logo.png" to display your original logo on every device.
const byId = id => document.getElementById(id);
const phone = byId("phone");
const country = byId("country");
const customCountry = byId("custom-country");
const message = byId("message");
const client = byId("client-name");
const employee = byId("employee-name");
const service = byId("service-name");
const templateDialog = byId("template-dialog");
const confirmDialog = byId("confirm-dialog");
const dateFormat = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
const numberFormat = new Intl.NumberFormat("ar-EG");
let selectedTemplate = null;
let editingTemplate = null;
let confirmCallback = null;
let toastTimeout;
let installPrompt;
let phoneTouched = false;
let state = { templates: core.seedTemplates, history: [] };

function element(tag, { text, className, ...attributes } = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  for (const [attribute, value] of Object.entries(attributes)) node.setAttribute(attribute, value);
  return node;
}

function icon(id) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const use = document.createElementNS(namespace, "use");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

function iconButton(id, label, callback, className = "icon-button") {
  const button = element("button", { className, type: "button", title: label, "aria-label": label });
  button.append(icon(id));
  button.addEventListener("click", callback);
  return button;
}

function notify(text) {
  const toast = byId("toast");
  toast.textContent = text;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.textContent = ""; }, 4500);
}

function readState() {
  const previous = localStorage.getItem(storageKey);
  if (previous === null) return { templates: core.seedTemplates, history: [] };
  return core.parseBackup(previous);
}

try {
  state = readState();
} catch {
  notify("تعذّر قراءة البيانات المحلية. يمكنك استيراد نسخة احتياطية من السجل والقوالب.");
}

function updateState(transform) {
  let latest;
  try {
    latest = readState();
  } catch {
    latest = state;
  }
  const next = transform(latest);
  try {
    localStorage.setItem(storageKey, JSON.stringify({ format: "so7ba-chat", version: 1, ...next }));
  } catch {
    notify("تعذّر الحفظ على هذا المتصفح. راجع مساحة التخزين أو إعدادات الموقع.");
    return false;
  }
  state = next;
  return true;
}

function values() {
  return { "اسم_العميل": client.value.trim(), "اسم_الموظف": employee.value.trim(), "الخدمة": service.value.trim() };
}

function showFieldError(field, target, text) {
  byId(target).textContent = text;
  if (text) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
}

function refreshPhone() {
  const result = core.normalizePhone(phone.value, country.value, customCountry.value);
  byId("international").textContent = result.number ? "+" + result.number : "—";
  const error = phoneTouched || phone.value.trim() ? result.error || "" : "";
  showFieldError(phone, "phone-error", error);
  return result;
}

function refreshMessage() {
  const result = core.replaceTokens(message.value, values());
  byId("message-count").textContent = String(message.value.length);
  byId("resolved").hidden = !result.missing.length && result.text === message.value;
  byId("resolved-body").textContent = result.text;
  return result;
}

function checkedMessage() {
  const result = refreshMessage();
  const error = result.missing.length ? "استكمل بيانات الرسالة: " + result.missing.join("، ") + "." : "";
  showFieldError(message, "message-error", error);
  if (error) {
    const matchingField = { "اسم العميل": client, "اسم الموظف": employee, "الخدمة": service };
    matchingField[result.missing[0]].focus();
    return null;
  }
  return result.text.trim();
}

function setCountryVisibility() {
  byId("custom-country-field").hidden = country.value !== "custom";
  refreshPhone();
}

function openChat(channel) {
  phoneTouched = true;
  const normalized = refreshPhone();
  if (!normalized.number) {
    phone.focus();
    return;
  }
  const rendered = checkedMessage();
  if (rendered === null) return;
  if (!navigator.onLine) {
    notify("اتصل بالإنترنت لفتح المحادثة.");
    return;
  }

  const popup = window.open("about:blank", "_blank");
  if (!popup) {
    notify("المتصفح منع فتح التبويب. اسمح بالنوافذ المنبثقة ثم اضغط فتح مرة أخرى.");
    return;
  }
  popup.opener = null;
  popup.location.replace(core.chatUrl(channel, normalized.number, rendered));

  const time = Date.now();
  const entry = {
    channel, number: normalized.number, name: client.value.trim(),
    employee: employee.value.trim(), service: service.value.trim(),
    message: message.value, openedAt: time, updatedAt: time
  };
  const key = core.historyKey(entry);
  const saved = updateState(current => {
    const previous = current.history.find(item => core.historyKey(item) === key);
    return {
      ...current,
      history: [
        { ...entry, name: entry.name || previous?.name || "", status: previous?.status || "new" },
        ...current.history.filter(item => core.historyKey(item) !== key)
      ]
    };
  });
  if (saved) renderHistory();
}

function requestConfirmation(title, description, buttonText, callback) {
  byId("confirm-title").textContent = title;
  byId("confirm-detail").textContent = description;
  byId("confirm-action").textContent = buttonText;
  confirmCallback = callback;
  confirmDialog.showModal();
  confirmDialog.querySelector("[data-close]").focus();
}

function renderTemplates() {
  const list = byId("template-list");
  const rows = state.templates.map(template => {
    const active = template.id === selectedTemplate;
    const row = element("div", { className: active ? "template-row active" : "template-row" });
    const choice = element("button", { className: "template-choice", type: "button", "aria-pressed": String(active) });
    choice.append(element("strong", { text: template.name }), element("small", { text: template.body }));
    choice.addEventListener("click", () => {
      selectedTemplate = template.id;
      message.value = template.body;
      showFieldError(message, "message-error", "");
      refreshMessage();
      renderTemplates();
      message.focus({ preventScroll: true });
      byId("compose").scrollIntoView({ block: "nearest" });
    });
    const edit = iconButton("edit", "تعديل قالب " + template.name, () => openTemplateEditor(template));
    const remove = iconButton("trash", "حذف قالب " + template.name, () => {
      requestConfirmation("حذف القالب", `سيتم حذف «${template.name}» من القوالب على هذا المتصفح.`, "حذف القالب", () => {
        if (updateState(current => ({ ...current, templates: current.templates.filter(item => item.id !== template.id) }))) {
          if (selectedTemplate === template.id) selectedTemplate = null;
          renderTemplates();
          byId("template-add-secondary").focus();
          notify("تم حذف القالب.");
        }
      });
    }, "icon-button danger");
    row.append(choice, edit, remove);
    return row;
  });
  list.replaceChildren(...rows);
  if (!rows.length) list.append(element("p", { className: "history-empty", text: "لا توجد قوالب محفوظة." }));
}

function openTemplateEditor(template) {
  editingTemplate = template?.id ?? null;
  byId("template-dialog-title").textContent = template ? "تعديل القالب" : "إضافة قالب";
  byId("template-name").value = template?.name ?? "";
  byId("template-body").value = template?.body ?? "";
  templateDialog.showModal();
  byId("template-name").focus();
}

function saveTemplate(event) {
  event.preventDefault();
  const name = byId("template-name").value.trim();
  const body = byId("template-body").value.trim();
  if (!name || !body) {
    (name ? byId("template-body") : byId("template-name")).focus();
    return;
  }
  const template = {
    id: editingTemplate || globalThis.crypto?.randomUUID?.() || "template-" + Date.now() + "-" + Math.random().toString(36).slice(2),
    name, body, updatedAt: Date.now()
  };
  const success = updateState(current => {
    const templates = current.templates.some(item => item.id === template.id)
      ? current.templates.map(item => item.id === template.id ? template : item)
      : [...current.templates, template];
    return { ...current, templates };
  });
  if (success) {
    templateDialog.close();
    renderTemplates();
    byId("template-add").focus();
    notify("تم حفظ القالب.");
  }
}

function fillDraft(entry) {
  const selected = core.countries.find(item => entry.number.startsWith(item.code));
  country.value = selected?.id ?? "EG";
  phone.value = "+" + entry.number;
  client.value = entry.name;
  employee.value = entry.employee;
  service.value = entry.service;
  message.value = entry.message;
  selectedTemplate = null;
  showFieldError(message, "message-error", "");
  setCountryVisibility();
  refreshMessage();
  renderTemplates();
  byId("compose").scrollIntoView({ block: "start" });
  phone.focus({ preventScroll: true });
  notify("تم تحميل المحادثة. راجع المسودة واختر قناة الفتح.");
}

function historyRow(entry) {
  const row = document.createElement("tr");
  const key = core.historyKey(entry);
  const cell = (label, content) => {
    const node = element("td", { "data-label": label });
    node.append(content);
    return node;
  };
  const name = element("div");
  name.append(element("strong", { text: entry.name || "بدون اسم", dir: "auto" }),
    element("small", { text: entry.channel === "telegram" ? "تيليجرام" : "واتساب" }));
  const status = element("select", { "aria-label": "حالة محادثة " + (entry.name || "+" + entry.number) });
  for (const [code, label] of Object.entries(core.labels)) status.add(new Option(label, code));
  status.value = entry.status;
  status.addEventListener("change", () => {
    const success = updateState(current => ({
      ...current,
      history: current.history.map(item => core.historyKey(item) === key
        ? { ...item, status: status.value, updatedAt: Date.now() } : item)
    }));
    if (!success) status.value = entry.status;
    else {
      entry.status = status.value;
      notify("تم تحديث الحالة.");
    }
  });

  const reopen = element("button", { className: "button quiet", type: "button", text: "إعادة فتح" });
  reopen.prepend(icon("refresh"));
  reopen.addEventListener("click", () => fillDraft(entry));
  const remove = iconButton("trash", "حذف محادثة " + (entry.name || "+" + entry.number), () => {
    requestConfirmation("حذف المحادثة", "سيتم إزالة هذه المحادثة من السجل على هذا المتصفح.", "حذف المحادثة", () => {
      if (updateState(current => ({ ...current, history: current.history.filter(item => core.historyKey(item) !== key) }))) {
        renderHistory();
        byId("search-input").focus();
        notify("تم حذف المحادثة.");
      }
    });
  }, "icon-button danger");
  const actions = element("div", { className: "row-actions" });
  actions.append(reopen, remove);
  row.append(cell("العميل", name), cell("الرقم الدولي", element("bdi", { dir: "ltr", text: "+" + entry.number })),
    cell("آخر فتح", element("time", { datetime: new Date(entry.openedAt).toISOString(), text: dateFormat.format(entry.openedAt) })),
    cell("الحالة", status), cell("الإجراءات", actions));
  return row;
}

function renderHistory() {
  const query = core.digits(byId("search-input").value.trim()).toLocaleLowerCase("ar");
  const phoneQuery = /^[+0-9\s().\-–]+$/.test(query) ? query.replace(/[^\d]/g, "").replace(/^00/, "") : "";
  const result = state.history.filter(item => {
    const localQuery = phoneQuery.replace(/^0/, "");
    return !query || item.name.toLocaleLowerCase("ar").includes(query) ||
      (phoneQuery && (item.number.includes(phoneQuery) || (phoneQuery.startsWith("0") && localQuery && item.number.endsWith(localQuery))));
  }).sort((a, b) => b.openedAt - a.openedAt);
  byId("history-list").replaceChildren(...result.map(historyRow));
  byId("history-total").textContent = numberFormat.format(result.length) + " في السجل";
  byId("table-wrapper").hidden = !result.length;
  byId("history-empty").hidden = !!result.length;
  byId("history-clear").hidden = !state.history.length;
  byId("history-empty-text").textContent = query ? "لا توجد نتائج مطابقة." : "سيظهر هنا أول رقم تفتح له محادثة.";
}

function clearHistory() {
  requestConfirmation("مسح سجل المحادثات", "سيتم حذف سجل المحادثات من هذا المتصفح. ستظل قوالب الرسائل متاحة.", "مسح السجل", () => {
    if (updateState(current => ({ ...current, history: [] }))) {
      renderHistory();
      byId("search-input").focus();
      notify("تم مسح سجل المحادثات.");
    }
  });
}

function exportBackup() {
  const backup = {
    format: "so7ba-chat", version: 1, exportedAt: new Date().toISOString(),
    templates: state.templates, history: state.history
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = element("a", { href: url, download: "so7ba-backup-" + backup.exportedAt.slice(0, 10) + ".json" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify("تم تجهيز ملف القوالب والسجل للتنزيل.");
}

async function importBackup(event) {
  const input = event.target;
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  if (file.size > 12 * 1024 * 1024) {
    notify("ملف النسخة الاحتياطية أكبر من 12 ميغابايت.");
    return;
  }
  try {
    const backup = core.parseBackup((await file.text()).replace(/^\uFEFF/, ""));
    requestConfirmation("استيراد القوالب والسجل",
      `الملف يضم ${numberFormat.format(backup.templates.length)} قالب و${numberFormat.format(backup.history.length)} محادثة. سيتم دمج البيانات والاحتفاظ بأحدث نسخة من كل عنصر متكرر.`,
      "استيراد", () => {
        const success = updateState(current => ({
          templates: core.mergeNewest(current.templates, backup.templates, item => item.id),
          history: core.mergeNewest(current.history, backup.history, core.historyKey)
        }));
        if (success) {
          renderTemplates();
          renderHistory();
          notify("تم استيراد القوالب وسجل المحادثات.");
        }
      });
  } catch (error) {
    notify(error instanceof SyntaxError ? "الملف ليس نسخة JSON صالحة." : "تعذّر استيراد الملف. " + error.message);
  }
}

async function copyMessage() {
  const rendered = checkedMessage();
  if (rendered === null) return;
  if (!rendered) {
    showFieldError(message, "message-error", "اكتب رسالة أو اختر قالبًا أولًا.");
    message.focus();
    return;
  }
  try {
    await navigator.clipboard.writeText(rendered);
    notify("تم نسخ الرسالة.");
  } catch {
    const dialog = byId("copy-dialog");
    const field = byId("copy-text");
    field.value = rendered;
    dialog.showModal();
    field.select();
  }
}

function renderLogo() {
  const image = byId("brand-logo");
  let localLogo = "";
  try {
    localLogo = localStorage.getItem(logoKey) || "";
  } catch {
    // The text wordmark remains usable when storage is blocked.
  }
  const source = localLogo || brandLogoPath;
  byId("logo-remove").hidden = !localLogo;
  image.hidden = true;
  if (source) {
    image.onload = () => { image.hidden = false; };
    image.onerror = () => { image.hidden = true; };
    image.src = source;
  } else image.removeAttribute("src");
}

function uploadLogo(event) {
  const input = event.target;
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(file.type) || file.size > 1024 * 1024) {
    byId("install-help").textContent = "اختر صورة PNG أو JPEG أو WebP أو SVG بحجم 1 ميغابايت أو أقل.";
    byId("install-help").hidden = false;
    return;
  }
  const reader = new FileReader();
  const feedback = text => {
    byId("install-help").textContent = text;
    byId("install-help").hidden = false;
  };
  reader.onerror = () => feedback("تعذّرت قراءة ملف الشعار.");
  reader.onload = async () => {
    try {
      const image = new Image();
      image.src = reader.result;
      await image.decode();
      localStorage.setItem(logoKey, reader.result);
      renderLogo();
      byId("settings-dialog").close();
      notify("تم حفظ الشعار الأصلي لهذا المتصفح.");
    } catch {
      feedback("تعذّر عرض الشعار أو حفظه على هذا المتصفح.");
    }
  };
  reader.readAsDataURL(file);
}

function init() {
  for (const item of core.countries) {
    country.add(new Option(`${item.name} (\u200e+${item.code}\u200e)`, item.id));
  }
  country.add(new Option("كود دولة آخر", "custom"));
  country.value = "EG";
  setCountryVisibility();

  for (const field of [phone, customCountry]) field.addEventListener("input", refreshPhone);
  country.addEventListener("change", setCountryVisibility);

  for (const field of [message, client, employee, service]) {
    field.addEventListener("input", () => {
      showFieldError(message, "message-error", "");
      refreshMessage();
    });
  }

  document.querySelectorAll("[data-token]").forEach(button => button.addEventListener("click", () => {
    const field = button.closest("dialog") ? byId("template-body") : message;
    const token = "{" + button.dataset.token + "}";
    const { selectionStart, selectionEnd } = field;
    if (field.value.length - (selectionEnd - selectionStart) + token.length > field.maxLength) return;
    field.setRangeText(token, selectionStart, selectionEnd, "end");
    field.dispatchEvent(new Event("input"));
    field.focus();
  }));

  byId("compose-form").addEventListener("submit", event => event.preventDefault());
  byId("whatsapp-button").addEventListener("click", () => openChat("whatsapp"));
  document.addEventListener("keydown", event => {
    if (event.ctrlKey && event.key === "Enter" && !event.isComposing && !event.repeat && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      openChat("whatsapp");
    }
  });
  byId("telegram-button").addEventListener("click", () => openChat("telegram"));
  byId("copy-button").addEventListener("click", copyMessage);
  byId("template-add").addEventListener("click", () => openTemplateEditor());
  byId("template-add-secondary").addEventListener("click", () => openTemplateEditor());
  byId("template-form").addEventListener("submit", saveTemplate);
  byId("search-input").addEventListener("input", renderHistory);
  byId("history-clear").addEventListener("click", clearHistory);
  byId("export-button").addEventListener("click", exportBackup);
  byId("import-button").addEventListener("click", () => byId("import-file").click());
  byId("import-file").addEventListener("change", importBackup);

  document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  byId("confirm-action").addEventListener("click", () => {
    const callback = confirmCallback;
    confirmCallback = null;
    confirmDialog.close();
    callback?.();
  });
  confirmDialog.addEventListener("close", () => { confirmCallback = null; });

  const settings = byId("settings-dialog");
  byId("settings-open").addEventListener("click", () => {
    byId("install-help").hidden = true;
    settings.showModal();
  });
  byId("logo-upload").addEventListener("click", () => byId("logo-file").click());
  byId("logo-file").addEventListener("change", uploadLogo);
  byId("logo-remove").addEventListener("click", () => {
    try {
      localStorage.removeItem(logoKey);
      renderLogo();
    } catch {
      notify("تعذّر حذف الشعار المحلي.");
    }
  });

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    byId("install").hidden = true;
  });
  byId("install").hidden = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  byId("install").addEventListener("click", async () => {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null;
      await prompt.prompt();
      return;
    }
    byId("install-help").textContent = location.protocol === "file:"
      ? "افتح التطبيق من رابط HTTPS أو localhost لتفعيل التثبيت."
      : /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
        ? "في Safari، افتح قائمة المشاركة واختر «إضافة إلى الشاشة الرئيسية»."
        : "من قائمة المتصفح، اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إذا ظهر الخيار.";
    byId("install-help").hidden = false;
    settings.showModal();
  });
  if ("serviceWorker" in navigator && window.isSecureContext && location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      notify("تعذّر تجهيز ملفات التطبيق للعمل بدون إنترنت.");
    });
  }

  window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) {
      try {
        state = readState();
        renderTemplates();
        renderHistory();
      } catch {
        notify("تعذّر تحديث البيانات من التبويب الآخر.");
      }
    }
    if (event.key === logoKey || event.key === null) renderLogo();
  });

  renderLogo();
  renderTemplates();
  renderHistory();
  refreshMessage();
}

init();
