(function () {
  "use strict";

  // Each rule matches the national number without the international prefix.
  const countries = [
    { id: "EG", name: "مصر", code: "20", trunk: "0", rule: /^(?:1[0125][0-9]{8}|2[0-9]{8}|3[0-9]{7}|(?:1[3-689]|4[05768]|5[057]|6[245689]|8[2468]|9[235679])[0-9]{7})$/ },
    { id: "SA", name: "السعودية", code: "966", trunk: "0", rule: /^(?:5[0-9]|1[1-467])[0-9]{7}$/ },
    { id: "AE", name: "الإمارات", code: "971", trunk: "0", rule: /^(?:5[024568][0-9]{7}|[234679][0-9]{7})$/ },
    { id: "KW", name: "الكويت", code: "965", trunk: "", rule: /^[2569][0-9]{7}$/ },
    { id: "QA", name: "قطر", code: "974", trunk: "", rule: /^[34567][0-9]{7}$/ },
    { id: "OM", name: "عُمان", code: "968", trunk: "", rule: /^[279][0-9]{7}$/ },
    { id: "BH", name: "البحرين", code: "973", trunk: "", rule: /^[1367][0-9]{7}$/ },
    { id: "JO", name: "الأردن", code: "962", trunk: "0", rule: /^(?:7[0-9]{8}|[2356][0-9]{7})$/ },
    { id: "IQ", name: "العراق", code: "964", trunk: "0", rule: /^(?:7[0-9]{9}|[1-6][0-9]{7,8})$/ },
    { id: "LB", name: "لبنان", code: "961", trunk: "0", rule: /^[1-9][0-9]{6,7}$/ },
    { id: "MA", name: "المغرب", code: "212", trunk: "0", rule: /^[5678][0-9]{8}$/ },
    { id: "DZ", name: "الجزائر", code: "213", trunk: "0", rule: /^(?:[567][0-9]{8}|[1-4][0-9]{7})$/ },
    { id: "TN", name: "تونس", code: "216", trunk: "", rule: /^[2-9][0-9]{7}$/ },
    { id: "LY", name: "ليبيا", code: "218", trunk: "0", rule: /^[1-9][0-9]{7,8}$/ },
    { id: "SD", name: "السودان", code: "249", trunk: "0", rule: /^[1-9][0-9]{8}$/ },
    { id: "PS", name: "فلسطين", code: "970", trunk: "0", rule: /^(?:5[0-9]{8}|[2489][0-9]{7})$/ },
    { id: "TR", name: "تركيا", code: "90", trunk: "0", rule: /^[2-589][0-9]{9}$/ },
    { id: "GB", name: "المملكة المتحدة", code: "44", trunk: "0", rule: /^[1-9][0-9]{8,9}$/ },
    { id: "US", name: "أمريكا / كندا", code: "1", trunk: "", rule: /^[2-9][0-9]{2}[2-9][0-9]{6}$/ },
    { id: "DE", name: "ألمانيا", code: "49", trunk: "0", rule: /^[1-9][0-9]{4,13}$/ },
    { id: "FR", name: "فرنسا", code: "33", trunk: "0", rule: /^[1-9][0-9]{8}$/ }
  ];
  const labels = { new: "جديد", followup: "متابعة", done: "تم" };
  const tokenNames = ["اسم_العميل", "اسم_الموظف", "الخدمة"];
  const seedTemplates = [
    { id: "welcome", name: "ترحيب", body: "أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. يسعدنا نساعدك في {الخدمة}. تحب تحكي لنا عن اللي محتاجه؟" },
    { id: "followup", name: "متابعة", body: "أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. بنتابع معك بخصوص {الخدمة}. هل عندك أي استفسار نقدر نساعدك فيه؟" },
    { id: "quote", name: "عرض سعر", body: "أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. بخصوص عرض سعر {الخدمة}، ممكن تبعت لنا تفاصيل المشروع علشان نجهّز لك عرض مناسب؟" },
    { id: "appointment", name: "تأكيد ميعاد", body: "أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. بنأكد معك ميعاد مناقشة {الخدمة}. هل الميعاد المتفق عليه ما زال مناسبًا لك؟" },
    { id: "thanks", name: "شكر", body: "شكرًا يا {اسم_العميل} على تواصلك مع SO7BA. معك {اسم_الموظف}، ولو احتجت أي مساعدة بخصوص {الخدمة} إحنا في خدمتك." }
  ].map(template => ({ ...template, updatedAt: 0 }));

  const digits = value => value.replace(/[٠-٩۰-۹]/g, char =>
    String(char.charCodeAt(0) - (char <= "٩" ? 0x660 : 0x6F0)));
  const marks = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  const basicDigits = /^[1-9][0-9]{6,14}$/;
  const countryCode = /^[1-9][0-9]{0,2}$/;
  const compactPhone = value => digits(value).replace(marks, "").replace(/[\s().\-‐‑‒–—−]/g, "").replace(/^＋/, "+");
  const knownCountry = code => countries.find(country => country.code === code);
  const nationalWithoutTrunk = (number, country) =>
    country.trunk && number.startsWith(country.trunk) ? number.slice(country.trunk.length) : number;

  function normalizePhone(raw, countryId = "EG", customRaw = "") {
    const value = compactPhone(raw);
    const selected = countries.find(country => country.id === countryId);
    if (!value) return { error: "أدخل رقم العميل." };
    if (!/^(?:\+|00)?[0-9]+$/.test(value)) {
      return { error: "اكتب رقم هاتف واحد. يمكنك استخدام المسافات والشرط وعلامة + في البداية." };
    }

    if (value.startsWith("+") || value.startsWith("00")) {
      const international = value.replace(/^(?:\+|00)/, "");
      const matched = countries.find(country => international.startsWith(country.code));
      if (matched) {
        const national = nationalWithoutTrunk(international.slice(matched.code.length), matched);
        return matched.rule.test(national)
          ? { number: matched.code + national }
          : { error: `رقم الهاتف غير صالح لكود ${matched.name}. راجع طول الرقم وبدايته.` };
      }
      return basicDigits.test(international) && !/^([0-9])\1+$/.test(international)
        ? { number: international }
        : { error: "راجع كود الدولة وطول الرقم الدولي. الرقم الدولي يصل إلى 15 خانة." };
    }

    if (selected) {
      const national = nationalWithoutTrunk(value, selected);
      if (selected.rule.test(national)) return { number: selected.code + national };
      if (value.startsWith(selected.code)) {
        const afterCode = nationalWithoutTrunk(value.slice(selected.code.length), selected);
        if (selected.rule.test(afterCode)) return { number: selected.code + afterCode };
      }
      return { error: selected.id === "EG"
        ? "راجع الرقم المصري. مثال للموبايل: 01012345678."
        : `رقم الهاتف غير صالح لكود ${selected.name}. راجع طول الرقم وبدايته.` };
    }

    const code = compactPhone(customRaw).replace(/^(?:\+|00)/, "");
    if (!countryCode.test(code)) return { error: "أدخل كود دولة صحيحًا أو الصق الرقم كاملًا مسبوقًا بعلامة +." };
    const matched = knownCountry(code);
    if (matched) return normalizePhone(value, matched.id);
    if (value.startsWith("0")) return { error: "اكتب الرقم الدولي كاملًا بعلامة + حتى تُحفظ الأصفار الصحيحة لهذا البلد." };
    const international = code + value;
    return basicDigits.test(international) && value.length >= 4 && !/^([0-9])\1+$/.test(international)
      ? { number: international }
      : { error: "راجع طول الرقم مع كود الدولة." };
  }

  function replaceTokens(message, values) {
    const missing = new Set();
    const text = message.replace(/\{([^{}]+)\}/g, (whole, name) => {
      if (!tokenNames.includes(name)) return whole;
      if (!values[name]) {
        missing.add(name.replaceAll("_", " "));
        return whole;
      }
      return values[name];
    });
    return { text, missing: [...missing] };
  }

  function chatUrl(channel, number, message) {
    const base = channel === "telegram" ? "https://t.me/+" : "https://wa.me/";
    const text = typeof message.toWellFormed === "function"
      ? message.toWellFormed()
      : new TextDecoder().decode(new TextEncoder().encode(message));
    return `${base}${number}?text=${encodeURIComponent(text)}`;
  }

  function isText(value, limit) {
    return typeof value === "string" && value.length <= limit;
  }

  function validTime(value) {
    return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
  }

  function parseBackup(raw) {
    const parsed = JSON.parse(raw);
    if (parsed?.format !== "so7ba-chat" || parsed.version !== 1 ||
        !Array.isArray(parsed.templates) || !Array.isArray(parsed.history)) {
      throw new Error("صيغة النسخة الاحتياطية غير مدعومة.");
    }
    const templates = parsed.templates.map(item => {
      if (!item || !isText(item.id, 100) || !item.id || !isText(item.name, 80) ||
          !item.name.trim() || !isText(item.body, 2500) || !item.body.trim() || !validTime(item.updatedAt)) {
        throw new Error("ملف النسخة يحتوي على قالب غير صالح.");
      }
      return { id: item.id, name: item.name, body: item.body, updatedAt: item.updatedAt };
    });
    const history = parsed.history.map(item => {
      if (!item || typeof item.number !== "string" || !basicDigits.test(item.number) ||
          normalizePhone("+" + item.number).number !== item.number ||
          !["whatsapp", "telegram"].includes(item.channel) || !Object.hasOwn(labels, item.status) ||
          !isText(item.name, 100) || !isText(item.employee, 100) || !isText(item.service, 150) ||
          !isText(item.message, 2500) || !validTime(item.openedAt) || !validTime(item.updatedAt)) {
        throw new Error("ملف النسخة يحتوي على سجل محادثة غير صالح.");
      }
      return {
        number: item.number, channel: item.channel, status: item.status, name: item.name,
        employee: item.employee, service: item.service, message: item.message,
        openedAt: item.openedAt, updatedAt: item.updatedAt
      };
    });
    return { templates, history };
  }

  const historyKey = item => `${item.channel}:${item.number}`;
  function mergeNewest(existing, incoming, key) {
    const merged = new Map(existing.map(item => [key(item), item]));
    for (const item of incoming) {
      const old = merged.get(key(item));
      if (!old || item.updatedAt > old.updatedAt) merged.set(key(item), item);
    }
    return [...merged.values()];
  }

  const core = { countries, labels, seedTemplates, digits, normalizePhone, replaceTokens, chatUrl, parseBackup, historyKey, mergeNewest };
  if (typeof module !== "undefined" && module.exports) module.exports = core;
  else globalThis.So7baCore = core;
}());
