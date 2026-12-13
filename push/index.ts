// SO7BA push nudges - Supabase Edge Function.
// Secrets needed: VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT, NUDGE_SECRET.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:team@so7ba.com";
const NUDGE_SECRET = Deno.env.get("NUDGE_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const LINES: Record<string, ((name: string) => string)[]> = {
  mid: [
    (n) => `يا ${n}، فاضل لك شوية على هدف النهارده. اليوم بيقفل الساعة 3 الفجر.`,
    (n) => `${n}، انت ورا شوية بس لسه فيه وقت. كمّل قبل ما اليوم يقفل.`
  ],
  eve: [
    (n) => `${n}، الوقت بيجري. فاضل لك شوية قبل القفل الساعة 3 الفجر.`,
    (n) => `يا ${n}، الليل داخلة. لو سيبتها لبكرة هتتراكم عليك.`
  ],
  final: [
    (n) => `${n}، آخر فرصة: اليوم بيقفل الساعة 3 الفجر.`,
    (n) => `يا ${n}، فاضل أقل من ساعتين على القفل. متسيبهاش.`
  ]
};

function slotFor(hour: number): string {
  if (hour >= 22 || hour < 2) return "final";
  if (hour >= 18) return "eve";
  return "mid";
}

Deno.serve(async (request) => {
  if (NUDGE_SECRET && request.headers.get("x-nudge-secret") !== NUDGE_SECRET) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }
  const cairo = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }).format(new Date());
  const hour = Number(cairo);
  if (hour < 3 || hour >= 23) {
    return new Response(JSON.stringify({ skipped: "outside nudge hours" }), { headers: { "Content-Type": "application/json" } });
  }
  const slot = slotFor(hour);
  const { data: rows, error } = await db.from("so7ba_nudge_today").select("*");
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  const sent: string[] = [];
  for (const row of rows ?? []) {
    const remaining = Number(row.target) - Number(row.done);
    if (!Number(row.target) || remaining <= 0) continue;
    const { data: subs } = await db.from("so7ba_push_subs").select("*").eq("member_id", row.member_id);
    if (!subs?.length) continue;
    const name = String(row.name ?? "").trim().split(/\s+/)[0] || "يا صاحبي";
    const lines = LINES[slot];
    const line = lines[(new Date().getDate() + hour) % lines.length](name);
    const body = `${line} باقي لك ${remaining} من ${row.target}.`;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title: `${name}، لسه فاضل ${remaining}`, body, url: "./#home", tag: `so7ba-${slot}` })
        );
        sent.push(`${row.member_id}:${slot}`);
      } catch (pushError) {
        const status = (pushError as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await db.from("so7ba_push_subs").delete().eq("endpoint", sub.endpoint);
        }
      }
    }
  }
  return new Response(JSON.stringify({ slot, sent }), { headers: { "Content-Type": "application/json" } });
});
