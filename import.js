(function () {
  "use strict";

  const core = globalThis.So7baCore || (typeof require === "function" && require("./core.js"));
  const fields = ["phone", "telegramPhone", "telegram", "instagram"];
  const statuses = { new: "لسه", sent: "اتبعتله", replied: "رد", followup: "متابعة" };
  const aliases = {
    name: ["name", "fullname", "customer", "customername", "client", "clientname", "contact", "contactname", "اسم", "الاسم", "اسم العميل", "العميل", "اسم المطعم", "اسم النشاط", "الاسم بالكامل"],
    phone: ["phone", "phonenumber", "mobile", "mobilenumber", "number", "whatsapp", "whatsappnumber", "tel", "telephone", "رقم", "الرقم", "رقم العميل", "رقم الهاتف", "رقم الموبايل", "هاتف", "موبايل", "تليفون", "واتساب", "واتس", "واتس اب", "واتساب رقم", "رقم واتساب", "رقم التواصل", "رابط واتساب"],
    telegram: ["telegram", "telegramusername", "telegramlink", "telegramhandle", "tg", "تيليجرام", "تليجرام", "تلجرام", "يوزر تيليجرام", "رابط تيليجرام"],
    telegramPhone: ["telegramphone", "telegramnumber", "رقم تيليجرام", "رقم تليجرام"],
    instagram: ["instagram", "instagramusername", "instagramlink", "instagramhandle", "ig", "insta", "انستجرام", "انستغرام", "انستا", "يوزر انستجرام", "رابط انستجرام"],
    status: ["status", "stage", "state", "الحالة", "حالة", "حالة العميل", "حالة التواصل"],
    social: ["الرابط المدرج للنشاط", "الرابط الاجتماعي", "رابط الحساب", "social", "sociallink"],
    ignore: ["م", "مسلسل", "الرقم المسلسل", "تسلسل", "رقم تسلسلي", "serial", "index", "order", "no", "#", "المدينة", "النوع", "حالة الموقع في الدليل", "مصدر الرقم والفحص", "ملاحظات", "المصدر", "البند", "التوضيح"]
  };
  const normalizeKey = value => value.toLowerCase().normalize("NFKC").replace(/[أإآ]/g, "ا")
    .replace(/[\u064b-\u065fـ]/g, "").replace(/[\s_.-]+/g, "");
  const headings = new Map(Object.entries(aliases).flatMap(([field, names]) => names.map(name => [normalizeKey(name), field])));
  const contactPattern = /(?:(?:https?:\/\/)?(?:www\.)?(?:wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|instagram\.com|ig\.me)(?:\/[^\s|،,;]+))|(?:@[A-Za-z0-9_.]+)|(?:(?:[+＋]?\d|[+＋]?\()[\d\s()\-‐‑–—.]*\d)/gi;
  const phonePattern = /^[+＋\d\s().\-‐‑‒–—−\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+$/;
  const statusMap = new Map(Object.entries(statuses).flatMap(([key, caption]) => [[normalizeKey(caption), key], [key, key]]));
  statusMap.set("تمالارسال", "sent");
  statusMap.set("جديد", "new");
  statusMap.set("تم", "sent");
  statusMap.set("لميتمالتواصل", "new");
  statusMap.set("تمالتواصل", "sent");

  function clean(value) {
    return String(value ?? "").trim().replace(/^\uFEFF/, "");
  }

  function id() {
    return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  function newClient(overrides = {}) {
    return { id: id(), name: "", phone: "", telegramPhone: "", telegram: "", instagram: "", status: "new", ...overrides };
  }

  function heading(text) {
    return headings.get(normalizeKey(text));
  }

  function parseContact(raw, hint = "", country = "EG") {
    const value = core.digits(clean(raw)).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
    if (!value) return { empty: true };
    if (/^(?:https?:\/\/|www\.|(?:wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|instagram\.com|ig\.me)\/)/i.test(value)) {
      let url;
      try {
        url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value);
      } catch {
        return { issue: "الرابط غير صالح" };
      }
      const host = url.hostname.replace(/^www\./, "");
      const path = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
      if (url.username || url.password || url.port) return { issue: "الرابط غير صالح" };
      if (host === "wa.me" || (host === "api.whatsapp.com" && path[0] === "send")) {
        const number = host === "wa.me" ? path[0] : url.searchParams.get("phone");
        if (!number || !/^\+?[0-9]+$/.test(number)) return { issue: "رابط واتساب يحتاج رقمًا دوليًا" };
        return parseContact(number.startsWith("+") ? number : "+" + number, "phone", country);
      }
      if (host === "t.me" || host === "telegram.me") {
        if (path.length !== 1 || (path[0].startsWith("+") && !/^\+\d+$/.test(path[0]))) return { issue: "رابط تيليجرام لا يحدد حساب عميل" };
        const account = /^\d+$/.test(path[0]) ? "+" + path[0] : path[0];
        if (/^(?:share|joinchat|addstickers|proxy|login|s)$/i.test(account)) return { issue: "رابط تيليجرام لا يحدد حساب عميل" };
        return parseContact(account, "telegram", country);
      }
      if ((host === "instagram.com" && path.length === 1) || (host === "ig.me" && path.length === 2 && path[0] === "m")) {
        return parseContact(path.at(-1), "instagram", country);
      }
      return { issue: "الرابط لا يحدد حسابًا على إحدى القنوات المدعومة" };
    }
    // strict email-vs-social: emails never fall through to phone/username guessing
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      if (hint === "instagram" || hint === "telegram") return { issue: "هذا إيميل، مش حساب سوشيال. حدّد القناة صح." };
      return { email: value.toLowerCase() };
    }
    if (value.includes("@") && !value.startsWith("@") && /[.]/.test(value) && hint !== "instagram" && hint !== "telegram") {
      // looks like email but malformed
      if (/^[a-z0-9_.+-]+@[a-z0-9-]+\.[a-z0-9-.]+$/i.test(value)) return { email: value.toLowerCase() };
      return { issue: "صيغة الإيميل غير صالحة." };
    }
    if (phonePattern.test(value) && /\d/.test(value) && hint !== "instagram") {
      const number = core.normalizePhone(value, country).number;
      const target = hint === "telegram" || hint === "telegramPhone" ? "telegramPhone" : "phone";
      return number ? { [target]: number } : { issue: "راجع الرقم وكود الدولة" };
    }
    const username = value.replace(/^@/, "").toLowerCase();
    const instagram = /^(?!\.)(?!.*\.\.)(?:[a-z0-9_.]{1,30})(?<!\.)$/.test(username) &&
      !/^(?:p|reel|reels|stories|explore|accounts|direct)$/.test(username);
    const telegram = /^[a-z][a-z0-9_]{3,30}[a-z0-9]$/.test(username);
    if (hint === "instagram" && instagram) return { instagram: username };
    if (hint === "telegram" && telegram) return { telegram: username };
    if (!hint && value.startsWith("@") && (instagram || telegram)) {
      if (instagram && !telegram) return { instagram: username };
      if (telegram && !instagram) return { telegram: username };
      return { issue: "حدد هل اليوزر لإنستجرام أم تيليجرام" };
    }
    return { issue: (hint === "phone" || hint === "telegramPhone") ? "راجع الرقم وكود الدولة" : "صيغة الحساب تحتاج مراجعة" };
  }

  function quickTargets(value, country) {
    const raw = clean(value);
    if (!raw) return {};
    const parsed = parseContact(raw, "", country);
    if (parsed.phone) return { phone: parsed.phone, telegramPhone: parsed.phone };
    if (!parsed.issue) return parsed;
    if (/^@?[a-z0-9_.]+$/i.test(raw) && (/^[a-z@]/i.test(raw) || /[_.]/.test(raw))) {
      const result = {};
      const telegram = parseContact(raw, "telegram", country);
      const instagram = parseContact(raw, "instagram", country);
      if (telegram.telegram) result.telegram = telegram.telegram;
      if (instagram.instagram) result.instagram = instagram.instagram;
      if (Object.keys(result).length) return result;
    }
    return parsed;
  }

  function routes(record) {
    return {
      whatsapp: record.phone,
      telegram: record.telegram ? "@" + record.telegram : record.telegramPhone ? "+" + record.telegramPhone : record.phone ? "+" + record.phone : "",
      instagram: record.instagram
    };
  }

  function messageUrl(channel, target, text) {
    if (channel === "instagram") return "https://ig.me/m/" + encodeURIComponent(target);
    if (channel === "whatsapp" || target.startsWith("+")) return core.chatUrl(channel, target.replace(/^\+/, ""), text);
    const query = core.chatUrl("telegram", "", text).split("?")[1];
    return "https://t.me/" + encodeURIComponent(target.slice(1)) + "?" + query;
  }

  function readDelimited(input, delimiter) {
    const rows = [];
    let values = [];
    let value = "";
    let quoted = false;
    for (let index = 0; index < input.length; index++) {
      const char = input[index];
      if (char === '"' && (quoted || !value.trim())) {
        if (quoted && input[index + 1] === '"') {
          value += char;
          index++;
        } else {
          quoted = !quoted;
        }
      } else if (!quoted && char === delimiter) {
        values.push(value);
        value = "";
      } else if (!quoted && char === "\n") {
        rows.push([...values, value]);
        values = [];
        value = "";
      } else {
        value += char;
      }
    }
    if (quoted) throw new Error("علامات الاقتباس في الملف غير متوازنة.");
    if (values.length || value) rows.push([...values, value]);
    return rows;
  }

  function textRows(text) {
    const content = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const explicit = content.match(/^sep=(.)\s*\n/i);
    const body = explicit ? content.slice(explicit[0].length) : content;
    if (!body.trim()) return [];
    if (explicit) return readDelimited(body, explicit[1]);
    const sample = body.trimStart().split("\n").slice(0, 20);
    const candidates = ["\t", ",", ";", "|", "،"].map(separator => {
      const counts = sample.map(line => {
        try { return readDelimited(line, separator)[0]?.length || 1; } catch { return 1; }
      });
      return { separator, score: counts.filter(count => count > 1).length };
    }).sort((a, b) => b.score - a.score);
    return candidates[0].score ? readDelimited(body, candidates[0].separator) : body.split("\n").map(line => [line]);
  }

  function contactCandidate(value) {
    return (/^(?:https?:\/\/|www\.|(?:wa\.me|t\.me|telegram\.me|ig\.me|instagram\.com|api\.whatsapp\.com)\/|@)/i.test(value) &&
      !/\s/.test(value)) ||
      (phonePattern.test(core.digits(value)) && /[0-9]/.test(core.digits(value)));
  }

  function supportedLink(text) {
    return /^(?:https?:\/\/)?(?:www\.)?(?:wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|instagram\.com|ig\.me)\//i.test(text);
  }

  function rowCandidate(row, hints, country) {
    const client = newClient();
    const issues = new Set();
    const unknownNames = [];
    let explicitName = "";
    function add(parsed) {
      if (parsed.issue) issues.add(parsed.issue);
      for (const field of fields) {
        if (!parsed[field]) continue;
        if (client[field] && client[field] !== parsed[field]) issues.add("يوجد أكثر من معرّف لنفس القناة");
        else client[field] = parsed[field];
      }
    }
    row.forEach((cell, index) => {
      const text = clean(cell.text);
      const link = clean(cell.link);
      if (!text && !link) return;
      const key = hints[index];
      if (key === "ignore") return;
      if (key === "social") {
        const social = link || text;
        if (/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:p|reel|reels|stories)\//i.test(social)) return;
        if (supportedLink(social) || social.startsWith("@")) add(parseContact(social, "", country));
        return;
      }
      if (link) {
        if (supportedLink(link) || fields.includes(key)) add(parseContact(link, fields.includes(key) ? key : "", country));
        if (key === "name" && text && text !== link) explicitName = text;
        return;
      }
      const caption = statusMap.get(normalizeKey(text));
      if (key === "status") {
        if (caption) client.status = caption;
        return;
      }
      if (key === "name") {
        explicitName = text;
        return;
      }
      if (/^https?:\/\//i.test(text) && !supportedLink(text)) return;
      if (!key && /^[0-9]{1,5}$/.test(core.digits(text))) return;
      if (contactCandidate(text)) {
        add(parseContact(text, fields.includes(key) ? key : "", country));
        return;
      }
      if (fields.includes(key)) {
        const parsed = parseContact(text, key, country);
        if (!parsed.issue) {
          add(parsed);
          return;
        }
        if (key !== "phone" || /[\d٠-٩۰-۹]/.test(text)) issues.add(parsed.issue);
      }
      if (!key && /^[a-z0-9]+(?:[_.][a-z0-9]+)+$/i.test(text)) {
        add(parseContact("@" + text, "", country));
        return;
      }
      const source = core.digits(text);
      let found = false;
      const rest = source.replace(contactPattern, (token, offset) => {
        if (/^[+\d(]/.test(token) && token.replace(/\D/g, "").length < 7) return token;
        const prefix = source.slice(0, offset).match(/([^\s:]+)\s*:\s*$/);
        const implied = prefix ? heading(prefix[1]) : "";
        add(parseContact(token, fields.includes(implied) ? implied : "", country));
        found = true;
        return " ";
      }).replace(/(?:انستجرام|انستغرام|تيليجرام|تليجرام|واتساب|instagram|telegram|whatsapp)\s*:/gi, " ")
        .replace(/^[\s:;|،,.\-–]+|[\s:;|،,.\-–]+$/g, "").replace(/\s{2,}/g, " ").trim();
      if (key === "name" && (found ? rest : text)) explicitName = found ? rest : text;
      else if ((found ? rest : text) && !caption && !contactCandidate(rest) && !fields.includes(key) &&
          !/^(?:n\/a|none|null|—|-)$/i.test(rest)) unknownNames.push(found ? rest : text);
      else if (key === "phone" && !found && !caption && /\p{L}/u.test(text) && !/^(?:n\/a|none|null)$/i.test(text)) unknownNames.push(text);
    });
    client.name = (explicitName || (!hints.includes("name") ? unknownNames[0] : "") || "").slice(0, 120);
    if (!fields.some(field => client[field])) issues.add("لا توجد وسيلة تواصل واضحة");
    return { client, issues: [...issues] };
  }

  function cells(row) {
    return row.map(cell => cell && typeof cell === "object" ? cell : { text: cell });
  }

  function inspectSheet(sheet) {
    const maxColumns = sheet.rows.reduce((largest, row) => Math.max(largest, row.length), 0);
    const headerIndex = sheet.rows.slice(0, 15).findIndex(raw => {
      const row = cells(raw);
      const recognized = row.map(cell => heading(clean(cell.text))).filter(key => key && key !== "ignore");
      return recognized.length > 0 && row.every(cell => !contactCandidate(clean(cell.text)) && !cell.link);
    });
    const header = headerIndex < 0 ? [] : cells(sheet.rows[headerIndex]).map(cell => clean(cell.text));
    return { headerIndex, header, maxColumns, hints: header.map(heading) };
  }

  function scanSheets(sheets, country = "EG") {
    const candidates = [];
    const review = [];
    let read = 0;
    for (const sheet of sheets) {
      const { name, rows, start = 1, mapping = {}, hasHeader } = sheet;
      const plan = inspectSheet(sheet);
      const firstHeader = hasHeader === false ? -1 : hasHeader === true && plan.headerIndex < 0
        ? rows.findIndex(row => cells(row).some(cell => clean(cell.text) || cell.link)) : plan.headerIndex;
      const hints = firstHeader < 0 ? [] : cells(rows[firstHeader]).map(cell => heading(clean(cell.text)));
      for (const [field, column] of Object.entries(mapping)) {
        if (column === "auto") continue;
        for (let index = 0; index < hints.length; index++) {
          if (hints[index] === field) hints[index] = "ignore";
        }
        if (column !== "skip") hints[Number(column)] = field;
      }
      for (let index = firstHeader < 0 ? 0 : firstHeader + 1; index < rows.length; index++) {
        const row = cells(rows[index]);
        if (!row.some(cell => clean(cell.text) || cell.link)) continue;
        if (++read > 5000) throw new Error("الحد الأقصى لكل عملية استيراد 5000 صف.");
        const result = rowCandidate(row, hints, country);
        const entry = {
          id: id(), source: name, row: start + index, client: result.client,
          raw: row.map(cell => clean(cell.link || cell.text)).filter(Boolean).join(" | ").slice(0, 700),
          issues: result.issues
        };
        (result.issues.length ? review : candidates).push(entry);
      }
    }
    return { candidates, review };
  }

  function keys(client) {
    return [
      client.phone && "phone:" + client.phone,
      client.telegramPhone && "phone:" + client.telegramPhone,
      client.telegram && "telegram:" + client.telegram,
      client.instagram && "instagram:" + client.instagram
    ].filter(Boolean);
  }

  function mergeClients(existing, candidates) {
    const map = new Map(existing.map(client => [client.id, client]));
    const index = new Map();
    const review = [];
    let added = 0;
    let duplicates = 0;
    function addIndex(client) {
      for (const key of keys(client)) index.set(key, client.id);
    }
    existing.forEach(addIndex);
    for (const entry of candidates) {
      const incoming = entry.client;
      const matches = [...new Set(keys(incoming).map(key => index.get(key)).filter(Boolean))].map(key => map.get(key));
      if (!matches.length) {
        map.set(incoming.id, incoming);
        addIndex(incoming);
        added++;
        continue;
      }
      const records = [...matches, incoming];
      if (fields.some(field => new Set(records.map(client => client[field]).filter(Boolean)).size > 1)) {
        review.push({ ...entry, issues: ["بيانات متعارضة مع عميل له نفس الرقم أو الحساب"] });
        continue;
      }
      const merged = { ...matches[0] };
      for (const item of records) {
        for (const field of [...fields, "name"]) merged[field] ||= item[field];
        if (merged.status === "new" && item.status !== "new") merged.status = item.status;
      }
      for (const item of matches.slice(1)) map.delete(item.id);
      map.set(merged.id, merged);
      addIndex(merged);
      duplicates++;
    }
    return { clients: [...map.values()], review, added, duplicates };
  }

  const api = { statuses, fields, newClient, parseContact, quickTargets, routes, messageUrl, textRows, inspectSheet, scanSheets, mergeClients };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else globalThis.So7baImport = api;
}());
