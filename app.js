"use strict";

const core = globalThis.So7baCore;
const importer = globalThis.So7baImport;
const logoKey = "so7ba.chat.logo";
const brandLogoPath = ""; // Example: "./assets/logo.png"
const byId = id => document.getElementById(id);
const message = byId("message");
const target = byId("target");
const country = byId("country");
const countryId = () => country.value || "EG";
const clientName = byId("client-name");
const platformNames = { whatsapp: "واتساب", telegram: "تيليجرام", instagram: "إنستجرام" };
const platformIcons = { whatsapp: "whatsapp", telegram: "plane", instagram: "instagram",
  snapchat: "snapchat", x: "x-mark", tiktok: "tiktok", facebook: "facebook",
  email: "email", phone: "phone", other: "link" };
const pageSize = 20;
const emptyState = () => ({ clients: [], review: [], templates: [], members: [], tasks: [], work: [] });
let state = emptyState();
let cloud;
let memberId = "";
let liveChannel;
let refreshTimer;
let poll;
let authVersion = 0;
let snapshotRevision = 0;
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
function openOnly(dialog) {
  if (!dialog) return;
  document.querySelectorAll("dialog[open]").forEach(d => { if (d !== dialog) d.close(); });
  if (!dialog.open) dialog.showModal();
}
function cairoMinutesNow() {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
    return Number(map.hour || 0) * 60 + Number(map.minute || 0);
  } catch (e) { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
}
async function renderDayBanner() {
  const host = byId("day-banner");
  if (!host || !memberId || typeof globalThis.so7baHome?.renderDayBanner !== "function") return;
  try { await globalThis.so7baHome.renderDayBanner(host, cairoMinutesNow(), openOnly); }
  catch (e) { host.hidden = true; }
}

function configuredCloud() {
  if (window.SO7BA_DB_CLIENT) return window.SO7BA_DB_CLIENT;
  const db = window.SO7BA_DB;
  const sdk = window["sup" + "abase"];
  return db?.url && db?.key && sdk ? sdk.createClient(db.url, db.key) : null;
}

async function loadSnapshot(version = authVersion) {
  const revision = ++snapshotRevision;
  const { data, error } = await cloud.rpc("so7ba_snapshot");
  if (version !== authVersion) return null;
  if (error) throw error;
  if (revision === snapshotRevision) {
    state = data;
    renderTemplatePicker();
    renderAll();
  }
  return data;
}

function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (memberId) loadSnapshot().catch(() => {});
  }, 300);
}

async function perform(action, payload = {}) {
  if (!memberId) return null;
  const version = authVersion;
  try {
    const { data, error } = await cloud.rpc("so7ba_action", { action, p: payload });
    if (error) throw error;
    if (version !== authVersion) return null;
    try { await loadSnapshot(version); }
    catch { notify("تم الحفظ. جاري انتظار تحديث القائمة."); refreshSoon(); }
    return version === authVersion ? data : null;
  } catch (error) {
    if (version === authVersion) {
      notify(error.code === "23505" ? "فيه مهمة مسجلة بنفس الاسم أو النوع لنفس الشخص." :
        "تعذّر الحفظ دلوقتي. جرّب تاني بعد لحظة.");
    }
    return null;
  }
}

async function connectSession(session) {
  if (session?.user.id === memberId && !byId("top").hidden) return;
  const version = ++authVersion;
  clearTimeout(refreshTimer);
  clearInterval(poll);
  if (liveChannel) cloud.removeChannel(liveChannel);
  liveChannel = null;
  memberId = "";
  document.body.classList.add("locked");
  byId("top").hidden = true;
  byId("auth").hidden = false;
  document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
  state = emptyState();
  currentId = null;
  preferredChannel = "";
  target.value = "";
  message.value = "";
  clientName.value = "";
  byId("employee-name").value = "";
  byId("service-name").value = "";
  byId("account-name").textContent = "";
  byId("import-report").hidden = true;
  for (const id of ["paste-text","copy-text","edit-name","edit-phone","edit-telegram",
    "edit-telegramPhone","edit-instagram","template-name","template-body","task-title","work-amount"]) {
    byId(id).value = "";
  }
  for (const id of ["template-list","preview-rows","preview-sheet","column-map","client-original",
    "sent-caption","sent-owner","work-caption","resolved-body"]) byId(id).replaceChildren();
  byId("copy-open").removeAttribute("href");
  editingClient = null;
  editingTemplate = null;
  clearAction = null;
  pendingPreview = [];
  pendingSend = null;
  pendingInstagram = null;
  renderTemplatePicker();
  renderAll();
  refreshMessage();
  if (!session) {
    byId("login-form").hidden = false;
    return;
  }
  byId("auth-message").textContent = "جاري تحميل بيانات الفريق…";
  try {
    const data = await loadSnapshot(version);
    if (!data || version !== authVersion) return;
    const member = data.members.find(item => item.id === session.user.id);
    if (!member) throw Error("هذا الحساب غير مضاف لفريق SO7BA.");
    memberId = member.id;
    byId("employee-name").value = member.name;
    byId("account-name").textContent = member.name;
    byId("auth-message").textContent = "";
    byId("auth").hidden = true;
    byId("top").hidden = false;
    document.body.classList.remove("locked");
    renderAll();
    globalThis.so7baHome?.afterLogin?.();
    const channel = cloud.channel("so7ba-team");
    for (const table of ["so7ba_clients","so7ba_review","so7ba_templates","so7ba_tasks","so7ba_work"]) {
      for (const event of ["INSERT","UPDATE"]) channel.on("postgres_changes", { event, schema: "public", table }, refreshSoon);
    }
    liveChannel = channel.subscribe(status => { if (status === "SUBSCRIBED") refreshSoon(); });
    poll = setInterval(refreshSoon, 180000);
  } catch (error) {
    if (version !== authVersion) return;
    console.error("session", error);
    byId("auth-message").textContent = error.code === "42501"
      ? "الحساب ده مش مسموح له يدخل المساحة. كلّم سيمو."
      : error.message && /غير مضاف/.test(error.message)
        ? error.message
        : "تعذّر الدخول دلوقتي. راجع الاتصال وجرّب تاني.";
    byId("login-form").hidden = false;
    if (error.code === "42501") {
      const text = byId("auth-message").textContent;
      await cloud.auth.signOut();
      byId("auth-message").textContent = text;
    }
  }
}

function startCloud() {
  try { cloud = configuredCloud(); }
  catch { byId("auth-message").textContent = "تعذّر الاتصال دلوقتي. جرّب تاني بعد شوية."; return; }
  if (!cloud) {
    byId("auth-message").textContent = "إعدادات الدخول مش مكتملة على الجهاز ده. كلّم سيمو على واتساب.";
    return;
  }
  byId("login-form").hidden = false;
  cloud.auth.onAuthStateChange((event, session) => {
    if (["INITIAL_SESSION","SIGNED_IN","SIGNED_OUT","USER_UPDATED"].includes(event)) setTimeout(() => connectSession(session),0);
  });
  byId("login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = event.target.querySelector("button");
    button.disabled = true;
    byId("auth-message").textContent = "";
    try {
      const { error } = await cloud.auth.signInWithPassword({
        email: byId("login-email").value.trim().toLowerCase(), password: byId("login-password").value
      });
      if (error) {
        console.error("login", error);
        const retryable = error.status === 0 || error.status >= 500 || /fetch|network|load failed/i.test(String(error.message || ""));
        byId("auth-message").textContent = retryable
          ? "تعذّر الاتصال بالخادم. راجع الإنترنت وجرّب تاني."
          : "تعذّر الدخول. راجع البريد وكلمة المرور.";
      }
      else byId("login-password").value = "";
    } finally { button.disabled = false; }
  });
  byId("logout").addEventListener("click", async () => {
    const { error } = await cloud.auth.signOut({ scope: "local" });
    if (error) notify("تعذّر تسجيل الخروج. جرّب مرة تانية.");
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && memberId) refreshSoon(); });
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
  const workbook = xlsx.read(bytes, { type: "array", sheetRows: 5002, cellFormula: true, cellHTML: false, cellNF: false });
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
        const formulaLink = typeof cell?.f === "string"
          ? cell.f.match(/^(?:_xlfn\.)?HYPERLINK\(\s*"((?:[^"]|"")*)"\s*[,;)]/i)?.[1]?.replaceAll('""','"')
          : "";
        row.push({ text, link: cell?.l?.Target || formulaLink || "" });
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

let pendingPreview = [];
const mappingLabels = { name: "اسم العميل", phone: "رقم واتساب", instagram: "إنستجرام", telegram: "تيليجرام" };

function beginPreview(sheets) {
  if (!sheets.some(sheet => sheet.rows.some(row => row.length))) throw new Error("لم نجد صفوف عملاء في الملف.");
  pendingPreview = sheets.map(sheet => {
    const plan = importer.inspectSheet(sheet);
    return { ...sheet, plan, enabled: !/^(عن القائمة|تعليمات|نبذة|للمراجعة|about|readme)$/i.test(sheet.name.trim()),
      hasHeader: plan.headerIndex >= 0, mapping: {} };
  });
  const picker = byId("preview-sheet");
  picker.replaceChildren(...pendingPreview.map((sheet, index) => new Option(sheet.name, index)));
  picker.value = String(Math.max(0, pendingPreview.findIndex(sheet => sheet.enabled)));
  renderPreview();
  openOnly(byId("preview-dialog"));
}

function renderPreview() {
  const sheet = pendingPreview[Number(byId("preview-sheet").value)];
  if (!sheet) return;
  byId("preview-include").checked = sheet.enabled;
  byId("preview-header").checked = sheet.hasHeader;
  const headers = sheet.hasHeader ? sheet.plan.header.length ? sheet.plan.header :
    (sheet.rows.find(row => row.length) || []).map(cell => String(cell?.text ?? cell ?? "")) : [];
  const map = byId("column-map");
  map.replaceChildren(...Object.entries(mappingLabels).map(([field, caption]) => {
    const label = element("label", { text: caption, className: "field" });
    const input = element("select", { "aria-label": caption });
    const detected = sheet.plan.hints.findIndex(hint => hint === field);
    input.add(new Option(detected >= 0 && sheet.hasHeader ? "تلقائي · " + headers[detected] : "تلقائي", "auto"));
    input.add(new Option("تجاهل", "skip"));
    for (let index = 0; index < sheet.plan.maxColumns; index++) {
      const letter = globalThis.XLSX.utils.encode_col(index);
      const sample = sheet.rows.slice(0, 8).slice(sheet.hasHeader ? 1 : 0).map(row => row[index]).find(cell => cell?.text || cell);
      const label = headers[index] || String(sample?.text ?? sample ?? "").slice(0, 32);
      input.add(new Option(label ? letter + " · " + label : letter, index));
    }
    input.value = sheet.mapping[field] ?? "auto";
    input.addEventListener("change", () => {
      for (const sibling of Object.keys(sheet.mapping)) {
        if (sibling !== field && input.value !== "auto" && input.value !== "skip" && sheet.mapping[sibling] === input.value) {
          sheet.mapping[sibling] = "skip";
        }
      }
      sheet.mapping[field] = input.value;
      renderPreview();
      map.querySelector('select[aria-label="' + caption + '"]')?.focus();
    });
    label.append(input);
    return label;
  }));
  const firstRows = sheet.rows.slice(0, Math.max(0,sheet.plan.headerIndex) + 10);
  const result = importer.scanSheets([{ ...sheet, rows: firstRows }], countryId());
  const preview = [...result.candidates, ...result.review].sort((a,b) => a.row-b.row).slice(0,8);
  byId("preview-summary").textContent = sheet.enabled ? "معاينة أول " + preview.length + " صف · راجع اختيار الأعمدة قبل الحفظ." : "الورقة مستبعدة. فعّل استيرادها إذا كانت فيها بيانات عملاء.";
  byId("preview-rows").replaceChildren(...preview.map(item => {
    const row = element("div", { className: "preview-row" });
    const values = item.client;
    const contacts = [values.phone && "+" + values.phone,values.telegramPhone && "+" + values.telegramPhone,
      values.telegram && "@" + values.telegram,values.instagram && "@" + values.instagram].filter(Boolean);
    row.append(element("span",{text: values.name || item.raw.slice(0,140),dir:"auto"}),
      element("small",{text: item.issues.length ? item.issues.join("، ") : contacts.join(" · "),dir:item.issues.length ? "rtl" : "ltr"}));
    return row;
  }));
}

async function approveImport() {
  const included = pendingPreview.filter(sheet => sheet.enabled);
  const button = byId("import-confirm");
  button.disabled = true;
  try {
    const { candidates, review } = importer.scanSheets(included, countryId());
    if (!candidates.length && !review.length) throw new Error("اختر ورقة فيها بيانات عملاء.");
    const report = await perform("import", { candidates, review });
    if (!report) return;
    listPage = 0;
    renderClients();
    byId("preview-dialog").close();
    importFeedback(`أضيف ${report.added} · دُمج ${report.duplicates} مكرر · للمراجعة ${report.review}`);
  } catch (error) { console.error("import", error); notify("تعذّر قراءة الملف. راجع صيغته وجرّب تاني."); }
  finally { button.disabled = false; }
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
    if (ext === "xlsx") await globalThis.so7baHome.ensureXlsx();
    const sheets = ext === "xlsx"
      ? workbookSheets(buffer)
      : [{ name: file.name, rows: importer.textRows(decodeText(buffer)) }];
    beginPreview(sheets);
  } catch (error) {
    console.error("import", error);
    importFeedback("تعذّر استيراد الملف. راجع صيغته وجرّب تاني.", true);
  }
}

async function exportWorkbook() {
  if (!state.clients.length && !state.review.length) return;
  try {
    const xlsx = await globalThis.so7baHome.ensureXlsx();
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

const statusOf = client => globalThis.so7baHome?.statusOf?.(client) || client.status;

function filteredClients() {
  const text = core.digits(byId("search-input").value.trim()).toLowerCase();
  const query = text.replace(/^@/, "");
  const phoneQuery = /^[+0-9\s().\-]+$/.test(text) ? text.replace(/\D/g, "").replace(/^00/, "") : "";
  const filter = byId("status-filter").value;
  return state.clients.filter(client => {
    if (filter !== "all" && statusOf(client) !== filter) return false;
    if (!text || [client.name, client.telegram, client.instagram].some(field => field.toLowerCase().includes(query))) return true;
    return phoneQuery && [client.phone, client.telegramPhone].some(number => number.includes(phoneQuery) ||
      (phoneQuery.length > 1 && phoneQuery.startsWith("0") && number.endsWith(phoneQuery.slice(1))));
  });
}

function renderStats() {
  const count = { new: 0, sent: 0, replied: 0, followup: 0 };
  for (const client of state.clients) count[statusOf(client)] = (count[statusOf(client)] || 0) + 1;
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
  return perform("status", { id, status });
}

function clientRow(client) {
  const row = element("div", { className: "client-row" + (currentId === client.id ? " active" : ""), "data-id": client.id, role: "listitem" });
  const name = element("div", { className: "client-identity" });
  const phone = client.phone || client.telegramPhone;
  const handle = client.instagram || client.telegram;
  name.append(element("strong", { text: client.name || "بدون اسم", dir: "auto" }));
  if (phone) name.append(element("bdi", { text: "+" + String(phone).replace(/^\++/, ""), dir: "ltr" }));
  if (handle) name.append(element("bdi", { text: "@" + String(handle).replace(/^@+/, ""), dir: "ltr" }));
  const claim = globalThis.so7baHome?.claimState?.(client.id);
  if (claim?.text) {
    const tag = element("span", { className: "claim-chip " + (claim.tone || ""), text: claim.text });
    name.append(tag);
  }
  const followDays = globalThis.so7baHome?.followupDays?.(client.id) || 0;
  if (followDays) name.append(element("span", { className: "claim-chip other", text: "متابعة " + followDays + " يوم" }));
  const status = element("select", { "aria-label": "حالة " + (client.name || phone || handle) });
  setStatusOptions(status);
  status.value = statusOf(client);
  status.addEventListener("change", async () => {
    status.disabled = true;
    if (await changeStatus(client.id, status.value)) {
      if (byId("status-filter").value !== "all") renderClients();
      renderStats();
      if (currentId === client.id) byId("selected-status").value = status.value;
    } else status.value = client.status;
    status.disabled = false;
  });
  const buttons = element("div", { className: "channels" });
  for (const [channel, value] of Object.entries(listRoutes(client))) {
    if (!value) continue;
    const button = iconButton(platformIcons[channel], "اختيار " + platformNames[channel] + " لـ " + (client.name || value),
      () => selectClient(client, channel), "icon-button channel-icon");
    button.dataset.platform = channel;
    buttons.append(button);
  }
  for (const extra of (globalThis.so7baHome?.channelsOf(client.id) || [])) {
    const button = iconButton(platformIcons[extra.kind] || "link", "فتح " + extra.kind + " لـ " + (client.name || extra.value),
      () => globalThis.so7baHome.openExtraChannel(client, extra), "icon-button channel-icon");
    button.dataset.platform = extra.kind;
    buttons.append(button);
  }
  const actions = element("div", { className: "cell-actions-inner" });
  actions.append(
    iconButton("plus", "قنوات " + (client.name || phone || handle), () => globalThis.so7baHome.openChannels(client)),
    iconButton("edit", "تعديل " + (client.name || phone || handle), () => editClient(client))
  );
  const nameCell = element("div", { className: "cell cell-name" });
  nameCell.append(name);
  const statusCell = element("div", { className: "cell cell-status" });
  statusCell.append(status);
  const channelCell = element("div", { className: "cell cell-channels" });
  channelCell.append(buttons);
  const actionCell = element("div", { className: "cell cell-actions" });
  actionCell.append(actions);
  row.append(nameCell, statusCell, channelCell, actionCell);
  return row;
}

function renderClients() {
  const result = filteredClients();
  document.querySelectorAll("[data-filter]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.filter === byId("status-filter").value));
  });
  const pages = Math.max(1, Math.ceil(result.length / pageSize));
  listPage = Math.min(listPage, pages - 1);
  byId("client-list").replaceChildren(...result.slice(listPage * pageSize, (listPage + 1) * pageSize).map(clientRow));
  byId("table-wrapper").hidden = !result.length;
  byId("client-empty").hidden = !!result.length;
  byId("empty-text").textContent = state.clients.length ? "مفيش عميل بالاسم ده" : "ارفع ملف العملاء أو الصق القائمة عشان تبدأ.";
  const clearBtn = byId("clear-search");
  if (clearBtn) clearBtn.hidden = !(state.clients.length && (byId("search-input").value.trim() || byId("status-filter").value !== "all"));
  byId("page-label").textContent = `${listPage + 1} / ${pages} · ${result.length} عميل`;
  byId("page-prev").disabled = listPage === 0;
  byId("page-next").disabled = listPage + 1 >= pages;
  byId("next-client").disabled = !result.length;
  byId("export-button").disabled = !state.clients.length && !state.review.length;
}

function confirmRemoval(message, action) {
  byId("confirm-detail").textContent = message;
  clearAction = action;
  openOnly(byId("confirm-dialog"));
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
      confirmRemoval("سيتم استبعاد هذا الصف من المراجعة.", async () => {
        await perform("review_drop", { id: item.id });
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
  openOnly(byId("client-dialog"));
  byId("edit-name").focus();
}

async function saveEditedClient(event) {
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
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const client = { ...update };
    if (!editor.review && update.status === editor.client.status) delete client.status;
    const result = await perform(editor.review ? "review_fix" : "edit_client", {
      id: editor.review?.id || update.id, client
    });
    if (!result) return;
    byId("client-dialog").close();
    if (currentId === update.id) {
      const selected = state.clients.find(item => item.id === currentId);
      if (selected) {
        clientName.value = selected.name;
        setTargetFromSelection(selected);
      }
    }
    renderAll();
    notify("تم حفظ العميل.");
  } finally { button.disabled = false; }
}

function listRoutes(client) {
  const routes = importer.routes(client);
  return { ...routes, telegram: client.telegram || client.telegramPhone ? routes.telegram : "" };
}

function setTargetFromSelection(client) {
  const routes = listRoutes(client);
  if (!routes[preferredChannel]) preferredChannel = Object.keys(routes).find(channel => routes[channel]) || "";
  target.value = preferredChannel === "instagram" ? "@" + routes.instagram
    : preferredChannel === "telegram" ? routes.telegram : "+" + routes.whatsapp;
  byId("selected-caption").textContent = "العميل المحدد: " + (client.name || target.value);
  byId("selected-status").value = statusOf(client);
}

function selectClient(client, channel = "") {
  currentId = client.id;
  preferredChannel = channel;
  clientName.value = client.name;
  setTargetFromSelection(client);
  paintClaim(client);
  globalThis.so7baHome?.claimClient?.(client.id);
  renderAll();
  refreshMessage();
  globalThis.so7baHome?.showView?.("compose", { scroll: false });
  byId("compose").scrollIntoView({ block: "nearest" });
  byId("compose-title").focus({ preventScroll: true });
}

function paintClaim(client) {
  const chip = byId("claim-chip");
  if (!chip) return;
  const state = client && globalThis.so7baHome?.claimState?.(client.id);
  if (!state?.text) { chip.hidden = true; chip.textContent = ""; return; }
  chip.hidden = false;
  chip.className = "claim-chip " + (state.tone || "");
  if (state.tone === "other") {
    chip.textContent = state.text + " · خد العميل";
    chip.title = "اضغط لتحويل العميل عليك";
    chip.onclick = async () => {
      if (await globalThis.so7baHome.takeClaim(client.id)) paintClaim(client);
    };
  } else {
    chip.textContent = state.text;
    chip.onclick = null;
  }
}

function resetSelection() {
  currentId = null;
  preferredChannel = "";
  target.value = "";
  clientName.value = "";
  paintClaim(null);
  renderAll();
  refreshMessage();
  target.focus();
}

function nextClient() {
  const visible = filteredClients();
  const filter = byId("status-filter").value;
  const queue = filter === "all"
    ? visible.filter(client => statusOf(client) === "new" || statusOf(client) === "followup") : visible;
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
  if (selected) return listRoutes(selected);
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
  openOnly(byId("copy-dialog"));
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

let pendingSend;
let pendingInstagram;

function matchedSendClient(channel, destination) {
  if (currentId) return state.clients.find(client => client.id === currentId);
  const matches = state.clients.filter(client => listRoutes(client)[channel] === destination);
  return matches.length === 1 ? matches[0] : null;
}

function showSentQuestion(client, channel) {
  if (!client || !memberId) return;
  pendingSend = { id: client.id, channel };
  byId("sent-caption").textContent = (client.name || "العميل المحدد") + " · " + platformNames[channel];
  const owner = byId("sent-owner");
  owner.replaceChildren(new Option("مهمتي", memberId), ...state.members.filter(member => member.id !== memberId &&
    state.tasks.some(task => task.kind === "outreach" && task.week_start === state.week && task.owner_id === member.id))
    .map(member => new Option("مساعدة " + member.name, member.id)));
  openOnly(byId("sent-dialog"));
}

async function confirmSent() {
  if (!pendingSend) return;
  const button = byId("sent-yes");
  button.disabled = true;
  try {
    const sent = { ...pendingSend };
    const result = await perform("confirm_sent", { ...sent, owner_id: byId("sent-owner").value });
    if (!result) return;
    byId("sent-dialog").close();
    pendingSend = null;
    notify(result.credited ? "اتسجل الإرسال باسمك." : "الإرسال للعميل ده محسوب بالفعل.");
    if (result.credited && sent.id) globalThis.so7baHome?.askProof?.(sent.id, sent.channel);
  } finally { button.disabled = false; }
}

async function openChannel(channel) {
  if (opening || !memberId) return;
  const destination = refreshTarget()[channel];
  if (!destination) { target.focus(); return; }
  const text = checkedMessage();
  if (text === null) return;
  if (!navigator.onLine) { notify("اتصل بالإنترنت لفتح المحادثة."); return; }
  const url = importer.messageUrl(channel, destination, text);
  const client = matchedSendClient(channel, destination);
  const version = authVersion;
  const copyResult = channel === "instagram" && text ? writeClipboard(text) : null;
  const popup = window.open("about:blank", "_blank");
  if (popup) popup.opener = null;
  opening = true;
  refreshTarget();
  try {
    const copied = copyResult ? await copyResult : true;
    if (version !== authVersion) { popup?.close(); return; }
    if (copyResult && copied) notify("الرسالة اتنسخت، الصقها.");
    if (copyResult && (!copied || !popup || popup.closed)) {
      popup?.close();
      pendingInstagram = { client, channel };
      manualCopy(text, url);
      return;
    }
    if (!popup || popup.closed) { notify("المتصفح منع فتح التبويب. اسمح بفتح النوافذ وجرّب تاني."); return; }
    popup.location.replace(url);
    showSentQuestion(client, channel);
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
      confirmRemoval("سيتم حذف قالب «" + template.name + "».", async () => {
        if (await perform("drop_template", { id: template.id })) {
          byId("template-form").hidden = true;
          renderTemplatePicker();
          renderTemplateList();
        }
      }), "icon-button danger");
    row.append(choice, edit, remove);
    return row;
  }));
}

async function saveTemplate(event) {
  event.preventDefault();
  const name = byId("template-name").value.trim();
  const body = byId("template-body").value.trim();
  if (!name || !body) {
    (name ? byId("template-body") : byId("template-name")).focus();
    return;
  }
  const id = editingTemplate || importer.newClient().id;
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  const saved = await perform("template", { id, name, body });
  button.disabled = false;
  if (saved) {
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
  globalThis.so7baRenderTeam?.();
  globalThis.so7baHome?.render();
}

function init() {
  for (const option of core.countries) country.add(new Option(`${option.name} (\u200e+${option.code}\u200e)`, option.id));
  country.value = "EG";
  setStatusOptions(byId("selected-status"));
  setStatusOptions(byId("edit-status"));
  byId("selected-status").addEventListener("change", async event => {
    if (currentId && await changeStatus(currentId, event.target.value)) renderAll();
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
  byId("clear-search")?.addEventListener("click", () => {
    byId("search-input").value = "";
    byId("status-filter").value = "all";
    listPage = 0;
    renderClients();
  });
  byId("page-prev").addEventListener("click", () => { listPage--; renderClients(); });
  byId("page-next").addEventListener("click", () => { listPage++; renderClients(); });

  byId("upload-button").addEventListener("click", () => byId("import-file").click());
  byId("import-file").addEventListener("change", readImport);
  byId("paste-button").addEventListener("click", () => {
    openOnly(byId("paste-dialog"));
    byId("paste-text").focus();
  });
  byId("paste-form").addEventListener("submit", event => {
    event.preventDefault();
    const text = byId("paste-text").value;
    const errNode = byId("paste-error");
    try {
      if (new Blob([text]).size > 8 * 1024 * 1024) throw new Error("القائمة أكبر من 8 ميغابايت.");
      if (!text.trim()) throw new Error("الصق قائمة أولًا.");
      const dialog = byId("paste-dialog");
      if (dialog && dialog.open) dialog.close();
      beginPreview([{ name: "قائمة ملصوقة", rows: importer.textRows(text) }]);
    } catch (error) {
      // keep paste modal OPEN with specific error (Phase 2)
      console.error("import", error);
      const msg = (error && error.message) ? error.message : "تعذّر قراءة القائمة. راجع صيغتها وجرّب تاني.";
      if (errNode) { errNode.textContent = msg; errNode.hidden = false; }
      else importFeedback(msg, true);
      const dialog = byId("paste-dialog");
      if (dialog && !dialog.open) { try { dialog.showModal(); } catch (e) {} }
    }
  });
  byId("export-button").addEventListener("click", exportWorkbook);
  byId("client-form").addEventListener("submit", saveEditedClient);
  byId("client-remove").addEventListener("click", () => {
    const { id, name } = editingClient.client;
    confirmRemoval("سيتم حذف " + (name ? "«" + name + "»" : "هذا العميل") + " من قائمة الفريق.", async () => {
      if (!await perform("drop_client", { id })) return;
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
    openOnly(byId("template-dialog"));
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
    try { byId("migrate-local").hidden = !localStorage.getItem("so7ba.team.v2"); }
    catch { byId("migrate-local").hidden = true; }
    openOnly(settings);
  });
  byId("migrate-local").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const old = JSON.parse(localStorage.getItem("so7ba.team.v2") || "{}");
      const clients = Array.isArray(old.clients) ? old.clients : [];
      const templates = Array.isArray(old.templates) ? old.templates : [];
      const work = await perform("migrate", {
        candidates: clients.map((client,index) => ({ client, row:index+1, source:"النسخة السابقة", raw:client.name })),
        review: [], templates
      });
      if (work) {
        settings.close();
        notify("اتنقلت البيانات. أضيف " + work.added + " عميل، و" + work.templates + " قالب.");
      }
    } catch { notify("تعذّرت قراءة بيانات النسخة السابقة."); }
    finally { button.disabled = false; }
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
    openOnly(settings);
  });
  if ("serviceWorker" in navigator && window.isSecureContext && location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      try { reg.update().catch(() => {}); } catch (e) {}
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        try { sessionStorage.setItem("so7ba.sw.reload", String(Date.now())); } catch (e) {}
        location.reload();
      });
      if (reg.waiting) { try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) {} }
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener("statechange", () => {
          if (w.state === "installed" && reg.waiting) { try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) {} }
        });
      });
    }).catch((err) => { console.warn("sw register failed", err); });
    window.addEventListener("message", (e) => {
      if (e.data && e.data.type === "SKIP_WAITING") location.reload();
    });
  }
  window.addEventListener("storage", event => {
    if (event.key === logoKey || event.key === null) renderLogo();
  });

  byId("preview-sheet").addEventListener("change", renderPreview);
  for (const [id, key] of [["preview-include","enabled"],["preview-header","hasHeader"]]) {
    byId(id).addEventListener("change", event => {
      pendingPreview[Number(byId("preview-sheet").value)][key] = event.target.checked;
      renderPreview();
    });
  }
  byId("import-confirm").addEventListener("click", approveImport);
  document.querySelectorAll("[data-filter]").forEach(button => button.addEventListener("click", () => {
    const filter = byId("status-filter");
    filter.value = button.dataset.filter;
    listPage = 0;
    renderClients();
    byId("clients").scrollIntoView({ block: "nearest" });
  }));
  byId("sent-yes").addEventListener("click", confirmSent);
  byId("copy-open").addEventListener("click", () => {
    const pending = pendingInstagram;
    if (!pending) return;
    byId("copy-dialog").close();
    showSentQuestion(pending.client, pending.channel);
    pendingInstagram = null;
  });
  startCloud();

  renderLogo();
  renderTemplatePicker();
  refreshMessage();
  renderAll();
  renderDayBanner();
  const smart = id => { const b = byId(id); if (b) b.addEventListener("click", () => globalThis.so7baHome?.openSmartSend?.()); };
  smart("smart-send"); smart("smart-send-compose");
}

init();
