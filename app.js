"use strict";

const core = globalThis.So7baCore;
const importer = globalThis.So7baImport;
const storageKey = "so7ba.team.v2";
const logoKey = "so7ba.chat.logo";
const brandLogoPath = ""; // Example: "./assets/logo.png"
const byId = id => document.getElementById(id);
const message = byId("message");
const target = byId("target");
const country = byId("country");
const countryId = () => country.value || "EG";
const clientName = byId("client-name");
const platformNames = { whatsapp: "واتساب", telegram: "تيليجرام", instagram: "إنستجرام" };
const platformIcons = { whatsapp: "whatsapp", telegram: "plane", instagram: "instagram" };
const pageSize = 20;
let state = { clients: [], review: [], templates: core.seedTemplates };
let currentId = null;
let preferredChannel = "";
let editingClient = null;
let editingTemplate = null;
let clearAction = null;
let toastTimeout;
let installPrompt;
let listPage = 0;
let reviewLimit = 20;
let opening = false;

function element(tag, { text, className, ...attrs } = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", "#" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

function iconButton(name, label, callback, classes = "icon-button") {
  const button = element("button", { className: classes, type: "button", title: label, "aria-label": label });
  button.append(icon(name));
  button.addEventListener("click", callback);
  return button;
}

function notify(text) {
  byId("toast").textContent = text;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { byId("toast").textContent = ""; }, 5500);
}

function readState() {
  const raw = localStorage.getItem(storageKey);
  if (raw) {
    const record = JSON.parse(raw);
    if (Array.isArray(record.clients) && Array.isArray(record.review) && Array.isArray(record.templates)) return record;
    throw new Error("Invalid state");
  }
  const previous = localStorage.getItem("so7ba.chat.v1");
  if (!previous) return { clients: [], review: [], templates: core.seedTemplates };
  const old = core.parseBackup(previous);
  const imported = old.history.map(item => ({ client: importer.newClient({
    name: item.name,
    phone: item.channel === "whatsapp" ? item.number : "",
    telegramPhone: item.channel === "telegram" ? item.number : "",
    status: item.status === "done" ? "sent" : item.status === "followup" ? "followup" : "new"
  }) }));
  return { clients: importer.mergeClients([], imported).clients, review: [], templates: old.templates };
}

function save(transform) {
  try {
    const next = transform(readState());
    if (!next) return false;
    localStorage.setItem(storageKey, JSON.stringify(next));
    state = next;
    return true;
  } catch {
    notify("تعذّر الحفظ. راجع مساحة تخزين المتصفح أو إعدادات الموقع.");
    return false;
  }
}

function setStatusOptions(input) {
  for (const [code, caption] of Object.entries(importer.statuses)) input.add(new Option(caption, code));
}

function workbookSheets(data) {
  const xlsx = globalThis.XLSX;
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4B || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("الملف ليس مصنف XLSX صالحًا.");
  }
  const workbook = xlsx.read(bytes, { type: "array", sheetRows: 5002, cellFormula: false, cellHTML: false, cellNF: false });
  if (workbook.SheetNames.length > 25) throw new Error("الحد الأقصى 25 ورقة في ملف Excel.");
  return workbook.SheetNames.flatMap(name => {
    const sheet = workbook.Sheets[name];
    if (!sheet["!ref"]) return [];
    const range = xlsx.utils.decode_range(sheet["!ref"]);
    const fullRange = xlsx.utils.decode_range(sheet["!fullref"] || sheet["!ref"]);
    if (fullRange.e.r - fullRange.s.r > 5000 || range.e.c - range.s.c >= 80) {
      throw new Error("هذه الورقة أكبر من الحدود المدعومة. استخدم حتى 5000 صف و80 عمودًا.");
    }
    const rows = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[xlsx.utils.encode_cell({ r, c })];
        let text = cell?.v ?? "";
        if (typeof text === "number" && /^0[0-9]+$/.test(cell.w || "")) text = cell.w;
        row.push({ text, link: cell?.l?.Target || "" });
      }
      rows.push(row);
    }
    const reviewHeaders = ["المصدر", "الصف", "البيانات الأصلية", "سبب المراجعة"];
    if (name === "للمراجعة" && reviewHeaders.every((label, index) => rows[0]?.[index]?.text === label)) return [];
    return [{ name, rows, start: range.s.r + 1 }];
  });
}

function decodeText(buffer) {
  const view = new Uint8Array(buffer);
  if (view[0] === 0xFF && view[1] === 0xFE) return new TextDecoder("utf-16le").decode(view);
  if (view[0] === 0xFE && view[1] === 0xFF) return new TextDecoder("utf-16be").decode(view);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(view);
  } catch {
    return new TextDecoder("windows-1256").decode(view);
  }
}

function importFeedback(text, error = false) {
  const report = byId("import-report");
  report.textContent = text;
  report.classList.toggle("bad", error);
  report.hidden = false;
}

function importRows(sheets) {
  const { candidates, review } = importer.scanSheets(sheets, countryId());
  if (!candidates.length && !review.length) throw new Error("لم نجد صفوف عملاء في القائمة.");
  let report;
  const success = save(latest => {
    report = importer.mergeClients(latest.clients, candidates);
    return { ...latest, clients: report.clients, review: [...latest.review, ...review, ...report.review] };
  });
  if (!success) return false;
  listPage = 0;
  renderAll();
  importFeedback(`أضيف ${report.added} · دُمج ${report.duplicates} مكرر · للمراجعة ${review.length + report.review.length}`);
  return true;
}

async function readImport(event) {
  const input = event.target;
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  try {
    const ext = file.name.split(".").pop().toLowerCase();
    if (!["xlsx", "csv", "txt"].includes(ext)) throw new Error("اختر ملف XLSX أو CSV أو TXT.");
    if (file.size > 8 * 1024 * 1024) throw new Error("أقصى حجم للملف 8 ميغابايت.");
    const buffer = await file.arrayBuffer();
    const sheets = ext === "xlsx"
      ? workbookSheets(buffer)
      : [{ name: file.name, rows: importer.textRows(decodeText(buffer)) }];
    importRows(sheets);
  } catch (error) {
    importFeedback("تعذّر استيراد الملف. " + error.message, true);
  }
}

function exportWorkbook() {
  if (!state.clients.length && !state.review.length) return;
  try {
    const xlsx = globalThis.XLSX;
    const data = [["اسم العميل", "رقم واتساب", "رقم تيليجرام", "تيليجرام", "إنستجرام", "الحالة"]];
    const international = number => number ? "+" + number : "";
    for (const item of state.clients) {
      data.push([
        item.name, international(item.phone), international(item.telegramPhone),
        item.telegram, item.instagram, importer.statuses[item.status]
      ]);
    }
    const book = xlsx.utils.book_new();
    book.Workbook = { Views: [{ RTL: true }] };
    const sheet = xlsx.utils.aoa_to_sheet(data);
    sheet["!cols"] = [30, 21, 21, 24, 24, 16].map(wch => ({ wch }));
    sheet["!autofilter"] = { ref: sheet["!ref"] };
    xlsx.utils.book_append_sheet(book, sheet, "العملاء");
    if (state.review.length) {
      const problemRows = state.review.map(item => [item.source, item.row, item.raw, item.issues.join("، ")]);
      const reviewSheet = xlsx.utils.aoa_to_sheet([["المصدر", "الصف", "البيانات الأصلية", "سبب المراجعة"], ...problemRows]);
      reviewSheet["!cols"] = [25, 10, 45, 45].map(wch => ({ wch }));
      xlsx.utils.book_append_sheet(book, reviewSheet, "للمراجعة");
    }
    xlsx.writeFile(book, "SO7BA-Clients-" + new Date().toISOString().slice(0, 10) + ".xlsx", { compression: true });
    notify("تم تجهيز ملف Excel للتنزيل.");
  } catch {
    notify("تعذّر تصدير ملف Excel.");
  }
}

function filteredClients() {
  const text = core.digits(byId("search-input").value.trim()).toLowerCase();
  const query = text.replace(/^@/, "");
  const phoneQuery = /^[+0-9\s().\-]+$/.test(text) ? text.replace(/\D/g, "").replace(/^00/, "") : "";
  const filter = byId("status-filter").value;
  return state.clients.filter(client => {
    if (filter !== "all" && client.status !== filter) return false;
    if (!text || [client.name, client.telegram, client.instagram].some(field => field.toLowerCase().includes(query))) return true;
    return phoneQuery && [client.phone, client.telegramPhone].some(number => number.includes(phoneQuery) ||
      (phoneQuery.length > 1 && phoneQuery.startsWith("0") && number.endsWith(phoneQuery.slice(1))));
  });
}

function renderStats() {
  const count = { new: 0, sent: 0, replied: 0, followup: 0 };
  for (const client of state.clients) count[client.status]++;
  const total = state.clients.length;
  const contacted = total - count.new;
  byId("total").textContent = total;
  byId("remaining").textContent = count.new;
  byId("sent-count").textContent = count.sent;
  byId("replied-count").textContent = count.replied;
  byId("followup-count").textContent = count.followup;
  byId("progress-count").textContent = (total ? Math.round(contacted / total * 100) : 0) + "%";
  byId("progress-bar").max = total || 1;
  byId("progress-bar").value = contacted;
}

function changeStatus(id, status) {
  return save(latest => ({ ...latest, clients: latest.clients.map(client => client.id === id ? { ...client, status } : client) }));
}

function clientRow(client) {
  const row = element("tr", { className: currentId === client.id ? "active" : "", "data-id": client.id });
  const name = element("div", { className: "client-identity" });
  const phone = client.phone || client.telegramPhone;
  const handle = client.instagram || client.telegram;
  name.append(element("strong", { text: client.name || "بدون اسم", dir: "auto" }));
  if (phone) name.append(element("bdi", { text: "+" + phone, dir: "ltr" }));
  if (handle) name.append(element("bdi", { text: "@" + handle, dir: "ltr" }));
  const status = element("select", { "aria-label": "حالة " + (client.name || phone || handle) });
  setStatusOptions(status);
  status.value = client.status;
  status.addEventListener("change", () => {
    if (changeStatus(client.id, status.value)) {
      if (byId("status-filter").value !== "all") renderClients();
      renderStats();
      if (currentId === client.id) byId("selected-status").value = status.value;
    } else status.value = client.status;
  });
  const buttons = element("div", { className: "channels" });
  for (const [channel, value] of Object.entries(importer.routes(client))) {
    if (!value) continue;
    const button = iconButton(platformIcons[channel], "اختيار " + platformNames[channel] + " لـ " + (client.name || value),
      () => selectClient(client, channel), "icon-button channel-icon");
    button.dataset.platform = channel;
    buttons.append(button);
  }
  const actions = iconButton("edit", "تعديل " + (client.name || phone || handle), () => editClient(client));
  for (const [label, content] of [["العميل", name], ["الحالة", status], ["القنوات", buttons], ["", actions]]) {
    const cell = element("td", { "data-label": label });
    cell.append(content);
    row.append(cell);
  }
  return row;
}

function renderClients() {
  const result = filteredClients();
  const pages = Math.max(1, Math.ceil(result.length / pageSize));
  listPage = Math.min(listPage, pages - 1);
  byId("client-list").replaceChildren(...result.slice(listPage * pageSize, (listPage + 1) * pageSize).map(clientRow));
  byId("table-wrapper").hidden = !result.length;
  byId("client-empty").hidden = !!result.length;
  byId("empty-text").textContent = state.clients.length ? "مفيش عملاء مطابقين للبحث أو الفلتر." : "ارفع ملف العملاء أو الصق القائمة عشان تبدأ.";
  byId("page-label").textContent = `${listPage + 1} / ${pages} · ${result.length} عميل`;
  byId("page-prev").disabled = listPage === 0;
  byId("page-next").disabled = listPage + 1 >= pages;
  byId("next-client").disabled = !result.length;
  byId("export-button").disabled = !state.clients.length && !state.review.length;
}

function confirmRemoval(message, action) {
  byId("confirm-detail").textContent = message;
  clearAction = action;
  byId("confirm-dialog").showModal();
}

function renderReview() {
  byId("review").hidden = !state.review.length;
  byId("review-count").textContent = state.review.length;
  byId("review-more").hidden = state.review.length <= reviewLimit;
  const items = state.review.slice(0, reviewLimit).map(item => {
    const row = element("div", { className: "review-row" });
    const info = element("div");
    info.append(
      element("strong", { text: `${item.source} · صف ${item.row}` }),
      element("small", { text: item.issues.join("، ") }),
      element("small", { text: item.raw, dir: "auto" })
    );
    const edit = iconButton("edit", "تصحيح صف " + item.row, () => editClient(item.client, item));
    const drop = iconButton("trash", "استبعاد صف " + item.row, () =>
      confirmRemoval("سيتم استبعاد هذا الصف من المراجعة.", () => {
        if (save(latest => ({ ...latest, review: latest.review.filter(entry => entry.id !== item.id) }))) renderAll();
      }), "icon-button danger");
    row.append(info, edit, drop);
    return row;
  });
  byId("review-items").replaceChildren(...items);
}

function editClient(client, review = null) {
  editingClient = { client, review };
  byId("client-dialog-title").textContent = review ? "تصحيح بيانات الصف" : "تعديل العميل";
  byId("client-original").hidden = !review;
  byId("client-remove").hidden = Boolean(review);
  byId("client-original").textContent = review?.raw || "";
  byId("edit-error").textContent = "";
  byId("edit-name").value = client.name;
  byId("edit-status").value = client.status;
  for (const field of importer.fields) {
    const value = client[field];
    byId("edit-" + field).value = value && (field === "phone" || field === "telegramPhone") ? "+" + value : value;
  }
  byId("client-dialog").showModal();
  byId("edit-name").focus();
}

function saveEditedClient(event) {
  event.preventDefault();
  const editor = editingClient;
  const update = { ...editor.client, name: byId("edit-name").value.trim(), status: byId("edit-status").value };
  for (const field of importer.fields) update[field] = "";
  for (const field of importer.fields) {
    const input = byId("edit-" + field);
    const result = importer.parseContact(input.value, field, countryId());
    if (result.empty) continue;
    const actual = field === "telegram" && result.telegramPhone ? "telegramPhone" : field;
    if (result.issue || !result[actual] || (update[actual] && update[actual] !== result[actual])) {
      byId("edit-error").textContent = result.issue || "راجع الخانة. الحساب أو الرقم لا يطابق هذه القناة.";
      input.focus();
      return;
    }
    update[actual] = result[actual];
  }
  if (!importer.fields.some(field => update[field])) {
    byId("edit-error").textContent = "أضف وسيلة تواصل واحدة على الأقل.";
    return;
  }
  let mergedId = update.id;
  const success = save(latest => {
    const original = latest.clients.find(item => item.id === update.id);
    const existing = original ? latest.clients.filter(item => item.id !== update.id) : latest.clients;
    const result = importer.mergeClients(existing, [{ client: update }]);
    if (result.review.length) {
      byId("edit-error").textContent = result.review[0].issues[0] + ". صحّح الرقم أو الحساب قبل الحفظ.";
      return null;
    }
    if (result.duplicates) {
      const duplicate = result.clients.find(client => importer.fields.some(field => update[field] && client[field] === update[field]));
      mergedId = duplicate?.id || update.id;
    } else if (original) {
      result.clients = latest.clients.map(item => item.id === update.id ? update : item);
    }
    return {
      ...latest, clients: result.clients,
      review: editor.review ? latest.review.filter(item => item.id !== editor.review.id) : latest.review
    };
  });
  if (!success) return;
  byId("client-dialog").close();
  if (currentId === update.id) {
    currentId = mergedId;
    const selected = state.clients.find(item => item.id === currentId);
    if (selected) {
      clientName.value = selected.name;
      setTargetFromSelection(selected);
    }
  }
  renderAll();
  notify("تم حفظ العميل.");
}

function setTargetFromSelection(client) {
  const routes = importer.routes(client);
  if (!routes[preferredChannel]) preferredChannel = Object.keys(routes).find(channel => routes[channel]) || "";
  target.value = preferredChannel === "instagram" ? "@" + routes.instagram
    : preferredChannel === "telegram" ? routes.telegram : "+" + routes.whatsapp;
  byId("selected-caption").textContent = "العميل المحدد: " + (client.name || target.value);
  byId("selected-status").value = client.status;
}

function selectClient(client, channel = "") {
  currentId = client.id;
  preferredChannel = channel;
  clientName.value = client.name;
  setTargetFromSelection(client);
  renderAll();
  refreshMessage();
  byId("compose").scrollIntoView({ block: "nearest" });
  byId("compose-title").focus({ preventScroll: true });
}

function resetSelection() {
  currentId = null;
  preferredChannel = "";
  target.value = "";
  clientName.value = "";
  renderAll();
  refreshMessage();
  target.focus();
}

function nextClient() {
  const visible = filteredClients();
  const filter = byId("status-filter").value;
  const queue = filter === "all"
    ? visible.filter(client => client.status === "new" || client.status === "followup") : visible;
  const position = queue.findIndex(client => client.id === currentId);
  const next = queue[(position + 1) % queue.length];
  if (!next || (next.id === currentId && queue.length === 1)) {
    notify("مفيش عميل تالي في قائمة العمل الحالية.");
    return;
  }
  listPage = Math.floor(visible.indexOf(next) / pageSize);
  selectClient(next);
}

function targetRoutes() {
  const selected = state.clients.find(client => client.id === currentId);
  if (selected) return importer.routes(selected);
  const detected = importer.quickTargets(target.value, countryId());
  return detected.issue ? { issue: detected.issue } : (detected.telegramPhone || detected.phone || detected.telegram || detected.instagram)
    ? importer.routes(detected) : {};
}

function refreshTarget() {
  const routes = targetRoutes();
  const selected = state.clients.find(client => client.id === currentId);
  byId("selection-tools").hidden = !selected;
  if (selected) byId("selected-status").value = selected.status;
  else byId("selected-caption").textContent = "افتح محادثة برقم أو يوزر أو رابط.";
  const normalized = routes.whatsapp ? "+" + routes.whatsapp : routes.telegram || (routes.instagram ? "@" + routes.instagram : "");
  byId("target-preview").textContent = normalized || "";
  byId("target-error").textContent = routes.issue || "";
  if (routes.issue) target.setAttribute("aria-invalid", "true");
  else target.removeAttribute("aria-invalid");
  document.querySelectorAll("[data-channel]").forEach(button => {
    const channel = button.dataset.channel;
    button.hidden = Boolean(selected && !routes[channel]);
    button.disabled = !routes[channel] || opening;
    button.classList.toggle("preferred", channel === preferredChannel);
  });
  return routes;
}

function renderedMessage() {
  return core.replaceTokens(message.value, {
    "اسم_العميل": clientName.value.trim(),
    "اسم_الموظف": byId("employee-name").value.trim(),
    "الخدمة": byId("service-name").value.trim()
  });
}

function refreshMessage() {
  const rendered = renderedMessage();
  byId("message-error").textContent = "";
  byId("resolved").hidden = !rendered.missing.length && rendered.text === message.value;
  byId("resolved-body").textContent = rendered.text;
}

function checkedMessage(requireText = false) {
  const rendered = renderedMessage();
  if (rendered.missing.length) {
    byId("message-error").textContent = "استكمل بيانات الرسالة: " + rendered.missing.join("، ") + ".";
    const inputs = { "اسم العميل": clientName, "اسم الموظف": byId("employee-name"), "الخدمة": byId("service-name") };
    inputs[rendered.missing[0]].focus();
    return null;
  }
  if (requireText && !rendered.text.trim()) {
    byId("message-error").textContent = "اكتب رسالة أو اختر قالبًا.";
    message.focus();
    return null;
  }
  return rendered.text.trim();
}

function manualCopy(text, url = "") {
  const field = byId("copy-text");
  field.value = text;
  const link = byId("copy-open");
  link.hidden = !url;
  if (url) link.href = url;
  else link.removeAttribute("href");
  byId("copy-dialog").showModal();
  field.focus();
  field.select();
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Some browsers block the clipboard API. Try the legacy copy action.
    }
  }
  const field = element("textarea", { "aria-label": "الرسالة", className: "visually-hidden" });
  field.value = text;
  const origin = document.activeElement;
  document.body.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    // A manual copy dialog is available when both browser methods fail.
  } finally {
    field.remove();
    origin?.focus({ preventScroll: true });
  }
  return copied;
}

async function openChannel(channel) {
  if (opening) return;
  const destination = refreshTarget()[channel];
  if (!destination) {
    target.focus();
    return;
  }
  const text = checkedMessage();
  if (text === null) return;
  if (!navigator.onLine) {
    notify("اتصل بالإنترنت لفتح المحادثة.");
    return;
  }
  const url = importer.messageUrl(channel, destination, text);
  if (channel !== "instagram" || !text) {
    const link = element("a", { href: url, target: "_blank", rel: "noopener noreferrer" });
    document.body.append(link);
    link.click();
    link.remove();
    return;
  }

  // Start copying while the composer is focused and reserve a tab in the same click.
  const copyResult = writeClipboard(text);
  const popup = window.open("about:blank", "_blank");
  if (popup) popup.opener = null;
  opening = true;
  refreshTarget();
  try {
    const copied = await copyResult;
    if (!copied) {
      popup?.close();
      manualCopy(text, url);
      return;
    }
    notify("الرسالة اتنسخت، الصقها.");
    if (!popup || popup.closed) {
      manualCopy(text, url);
      return;
    }
    popup.location.replace(url);
  } finally {
    opening = false;
    refreshTarget();
  }
}

function renderTemplatePicker() {
  const picker = byId("template-select");
  const selected = picker.value;
  picker.replaceChildren(new Option("اختر قالبًا", ""));
  for (const item of state.templates) picker.add(new Option(item.name, item.id));
  picker.value = state.templates.some(item => item.id === selected) ? selected : "";
}

function templateEditor(template = null) {
  editingTemplate = template?.id || null;
  byId("template-name").value = template?.name || "";
  byId("template-body").value = template?.body || "";
  byId("template-form").hidden = false;
  byId("template-name").focus();
}

function renderTemplateList() {
  byId("template-list").replaceChildren(...state.templates.map(template => {
    const row = element("div", { className: "template-row" });
    const choice = element("button", { type: "button", className: "template-choice" });
    choice.append(element("strong", { text: template.name }), element("small", { text: template.body }));
    choice.addEventListener("click", () => {
      byId("template-select").value = template.id;
      message.value = template.body;
      byId("template-dialog").close();
      refreshMessage();
      message.focus();
    });
    const edit = iconButton("edit", "تعديل قالب " + template.name, () => templateEditor(template));
    const remove = iconButton("trash", "حذف قالب " + template.name, () =>
      confirmRemoval("سيتم حذف قالب «" + template.name + "».", () => {
        if (save(latest => ({ ...latest, templates: latest.templates.filter(item => item.id !== template.id) }))) {
          byId("template-form").hidden = true;
          renderTemplatePicker();
          renderTemplateList();
        }
      }), "icon-button danger");
    row.append(choice, edit, remove);
    return row;
  }));
}

function saveTemplate(event) {
  event.preventDefault();
  const name = byId("template-name").value.trim();
  const body = byId("template-body").value.trim();
  if (!name || !body) {
    (name ? byId("template-body") : byId("template-name")).focus();
    return;
  }
  const id = editingTemplate || importer.newClient().id;
  const template = { id, name, body, updatedAt: Date.now() };
  if (save(latest => ({
    ...latest, templates: latest.templates.some(item => item.id === id)
      ? latest.templates.map(item => item.id === id ? template : item) : [...latest.templates, template]
  }))) {
    byId("template-form").hidden = true;
    renderTemplatePicker();
    renderTemplateList();
    byId("template-add").focus();
    notify("تم حفظ القالب.");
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

function renderAll() {
  renderStats();
  renderClients();
  renderReview();
  refreshTarget();
}

function init() {
  try {
    state = readState();
  } catch {
    notify("تعذّرت قراءة البيانات المحلية.");
  }
  for (const option of core.countries) country.add(new Option(`${option.name} (\u200e+${option.code}\u200e)`, option.id));
  country.value = "EG";
  setStatusOptions(byId("selected-status"));
  setStatusOptions(byId("edit-status"));
  byId("selected-status").addEventListener("change", event => {
    if (currentId && changeStatus(currentId, event.target.value)) renderAll();
    else refreshTarget();
  });
  target.addEventListener("input", () => {
    if (currentId) {
      currentId = null;
      preferredChannel = "";
      clientName.value = "";
      renderClients();
      refreshMessage();
    }
    refreshTarget();
  });
  country.addEventListener("change", refreshTarget);
  byId("reset-selection").addEventListener("click", resetSelection);
  byId("next-client").addEventListener("click", nextClient);
  byId("review-more").addEventListener("click", () => { reviewLimit += 20; renderReview(); });
  for (const id of ["search-input", "status-filter"]) {
    byId(id).addEventListener("input", () => { listPage = 0; renderClients(); });
  }
  byId("page-prev").addEventListener("click", () => { listPage--; renderClients(); });
  byId("page-next").addEventListener("click", () => { listPage++; renderClients(); });

  byId("upload-button").addEventListener("click", () => byId("import-file").click());
  byId("import-file").addEventListener("change", readImport);
  byId("paste-button").addEventListener("click", () => {
    byId("paste-dialog").showModal();
    byId("paste-text").focus();
  });
  byId("paste-form").addEventListener("submit", event => {
    event.preventDefault();
    const text = byId("paste-text").value;
    try {
      if (new Blob([text]).size > 8 * 1024 * 1024) throw new Error("القائمة أكبر من 8 ميغابايت.");
      if (importRows([{ name: "قائمة ملصوقة", rows: importer.textRows(text) }])) {
        byId("paste-dialog").close();
        byId("paste-text").value = "";
      }
    } catch (error) {
      byId("paste-dialog").close();
      importFeedback(error.message, true);
    }
  });
  byId("export-button").addEventListener("click", exportWorkbook);
  byId("client-form").addEventListener("submit", saveEditedClient);
  byId("client-remove").addEventListener("click", () => {
    const { id, name } = editingClient.client;
    confirmRemoval("سيتم حذف " + (name ? "«" + name + "»" : "هذا العميل") + " من القائمة المحلية.", () => {
      if (!save(latest => ({ ...latest, clients: latest.clients.filter(item => item.id !== id) }))) return;
      byId("client-dialog").close();
      if (currentId === id) resetSelection();
      else renderAll();
      notify("تم حذف العميل.");
    });
  });
  byId("template-form").addEventListener("submit", saveTemplate);
  byId("templates-open").addEventListener("click", () => {
    renderTemplateList();
    byId("template-form").hidden = true;
    byId("template-dialog").showModal();
  });
  byId("template-add").addEventListener("click", () => templateEditor());
  byId("template-cancel").addEventListener("click", () => { byId("template-form").hidden = true; });
  byId("template-select").addEventListener("change", event => {
    const template = state.templates.find(item => item.id === event.target.value);
    if (template) message.value = template.body;
    refreshMessage();
  });
  [message, clientName, byId("service-name"), byId("employee-name")].forEach(field => {
    field.addEventListener("input", refreshMessage);
  });
  document.querySelectorAll("[data-token]").forEach(button => button.addEventListener("click", () => {
    const field = button.closest("#template-dialog") ? byId("template-body") : message;
    const token = "{" + button.dataset.token + "}";
    if (field.value.length - (field.selectionEnd - field.selectionStart) + token.length > field.maxLength) return;
    field.setRangeText(token, field.selectionStart, field.selectionEnd, "end");
    if (field === message) refreshMessage();
    field.focus();
  }));
  document.querySelectorAll("[data-channel]").forEach(button => button.addEventListener("click", () => openChannel(button.dataset.channel)));
  byId("copy-button").addEventListener("click", async () => {
    const text = checkedMessage(true);
    if (text === null) return;
    if (await writeClipboard(text)) notify("تم نسخ الرسالة.");
    else manualCopy(text);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.ctrlKey && !event.repeat && !event.isComposing && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      openChannel("whatsapp");
    }
  });
  document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  byId("confirm-action").addEventListener("click", () => {
    const action = clearAction;
    clearAction = null;
    byId("confirm-dialog").close();
    action?.();
  });
  byId("confirm-dialog").addEventListener("close", () => { clearAction = null; });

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
  window.addEventListener("appinstalled", () => { byId("install").hidden = true; });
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
    navigator.serviceWorker.register("./sw.js").catch(() => notify("تعذّر تجهيز التطبيق للعمل دون اتصال."));
  }
  window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) {
      try {
        state = readState();
        renderTemplatePicker();
        renderAll();
      } catch {
        notify("تعذّر تحديث البيانات من التبويب الآخر.");
      }
    }
    if (event.key === logoKey || event.key === null) renderLogo();
  });

  renderLogo();
  renderTemplatePicker();
  refreshMessage();
  renderAll();
}

init();
