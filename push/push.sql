-- ============================================================
--  SO7BA - تنبيهات الموبايل (اختياري، خطوة زيادة)
--  شغّل الملف ده بعد ما تنشر الـ function. آمن لو اتشغل أكتر من مرة.
-- ============================================================

-- 1) أجهزة الفريق اللي وافقت على التنبيهات
create table if not exists public.so7ba_push_subs (
  endpoint    text primary key,
  member_id   text not null,
  p256dh      text not null default '',
  auth        text not null default '',
  updated_at  timestamptz not null default now()
);
alter table public.so7ba_push_subs enable row level security;

drop policy if exists so7ba_push_read on public.so7ba_push_subs;
drop policy if exists so7ba_push_write on public.so7ba_push_subs;
create policy so7ba_push_read  on public.so7ba_push_subs for select to authenticated using (true);
create policy so7ba_push_write on public.so7ba_push_subs for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.so7ba_push_subs to authenticated;

-- 2) مين ورا هدفه النهارده (اليوم بيتحسب من 3 الفجر)
create or replace view public.so7ba_nudge_today as
with today as (
  select (case
    when extract(hour from (now() at time zone 'Africa/Cairo')) < 3
      then ((now() at time zone 'Africa/Cairo')::date - 1)
    else (now() at time zone 'Africa/Cairo')::date
  end) as work_date
)
select
  m.id as member_id,
  m.name,
  today.work_date,
  coalesce((
    select sum(w.amount) from public.so7ba_work w
    where w.actor_id = m.id and w.work_date = today.work_date and w.kind = 'outreach'
  ), 0) as done,
  coalesce((
    select round(sum(t.amount) / 5.0) from public.so7ba_weekly_targets t
    where t.member_id = m.id::text
      and t.week_start = (select max(week_start) from public.so7ba_weekly_targets)
  ), 0) as target
from public.so7ba_members m, today;

-- 3) المنبه: كل نص ساعة، والـ function نفسها بتبعت 3 مرات في اليوم بالكتير
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('so7ba-nudges') where exists (select 1 from cron.job where jobname = 'so7ba-nudges');

select cron.schedule(
  'so7ba-nudges',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://hwrqnpotgemiwifemohb.supabase.co/functions/v1/so7ba-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-nudge-secret', 'SO7BA_NUDGE_SECRET_HERE'),
    body := '{}'::jsonb
  );
  $$
);
