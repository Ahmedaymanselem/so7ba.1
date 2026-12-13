# تنبيهات الموبايل — خطوة واحدة زيادة (اختياري)

المساحة بتنبهك جوه الصفحة على طول، من غير أي إعداد. الخطوات اللي تحت بتخلي التنبيه يوصل على الموبايل **حتى لو التطبيق مقفول**.

## 1) انشر الـ function

1. افتح Supabase → **Edge Functions** → **Deploy a new function**.
2. الاسم بالحرف: `so7ba-push`.
3. امسح الكود اللي موجود، والصق كل اللي في `push/index.ts`، وبعدين **Deploy**.

## 2) حط المفاتيح (Secrets)

من **Edge Functions → Secrets** (أو Project Settings → Edge Functions → Secrets) ضيف الأربعة دول:

| الاسم | القيمة |
| --- | --- |
| `VAPID_PUBLIC` | `BCNetsdk_eGiSvn__pAUcycRV9EPEAWu6LuwneRCjFTCLDgjdSv-Lr3_CdgWE1cOlgKs8h49Al10oljfAWXBxKE` |
| `VAPID_PRIVATE` | `mrUzoQ3hvjrtPMTdQdZ3QEOuyIYBYF21sdjh-B11adk` |
| `VAPID_SUBJECT` | `mailto:team@so7ba.com` |
| `NUDGE_SECRET` | أي كلمة سر من عندك، مثلًا `so7ba-2026` |

المفتاح الخاص ده بتاع مشروعك انت. بعد ما تحطه في Supabase امسح الملف `push/vapid-private.txt` من المستودع.

## 3) شغّل `push/push.sql`

افتح **SQL Editor** → الصق الملف → غيّر `SO7BA_NUDGE_SECRET_HERE` لنفس كلمة `NUDGE_SECRET` → **Run**.

## 4) جرّب

افتح الموقع على الموبايل → "شغّل التنبيهات" → اسمح. بعد كده التنبيه بيوصل 3 مرات في اليوم بالكتير: الضهر، بالليل، وقبل 3 الفجر — ولواحد اللي ورا هدفه بس.

## لو مش عايز تعمل الخطوة دي

مفيش مشكلة. التنبيه بيظهر جوه المساحة باسم الشخص وباقي عدده، وبيتقفل لوحده. الـ push بيزوّد إنه يوصله وهو بره التطبيق.
