-- Phase 1 security hardening (idempotent). Apply once; safe to re-run.
begin;

-- Unified Cairo business date (day closes 03:00) - used by every RPC.
create or replace function public.so7ba_business_date()
returns date language sql stable set search_path = ''
as $$ select (((now() at time zone 'Africa/Cairo') - interval '3 hours')::date) $$;

-- Remove the named-member CHECK: any auth user may be added as a member.
alter table public.so7ba_members drop constraint if exists so7ba_members_name_check;

-- so7ba_team_members was never found live; ensure the canonical table exists.
create table if not exists public.so7ba_members (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null unique
);
-- Work row parity: actual channel + Mazen approval tied to the work row.
alter table public.so7ba_work add column if not exists actual_channel text;
alter table public.so7ba_work add column if not exists mazen_approved boolean not null default false;
alter table public.so7ba_work add column if not exists mazen_approved_by uuid references public.so7ba_members(id);
alter table public.so7ba_work add column if not exists mazen_approved_at timestamptz;
alter table public.so7ba_work add column if not exists proof_note text not null default '';
alter table public.so7ba_work add column if not exists proof_image text;
update public.so7ba_work w set actual_channel = w.channel
  where w.actual_channel is null and w.channel is not null;
update public.so7ba_work w set mazen_approved = c.mazen_approved,
  mazen_approved_by = c.mazen_approved_by, mazen_approved_at = c.mazen_approved_at
  from public.so7ba_clients c
  where w.client_id = c.id and c.mazen_approved and not w.mazen_approved;

-- Channel CHECKs: accept all 10 presets plus a validated custom channel.
 alter table public.so7ba_work drop constraint if exists so7ba_work_channel_check;
 alter table public.so7ba_work add constraint so7ba_work_channel_check
  check (channel is null or channel in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other')
    or (channel like 'custom:%' and length(channel) between 8 and 61));
 alter table public.so7ba_clients drop constraint if exists so7ba_clients_sent_channel_check;
 alter table public.so7ba_clients add constraint so7ba_clients_sent_channel_check
  check (sent_channel is null or sent_channel in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other','')
    or (sent_channel like 'custom:%' and length(sent_channel) between 8 and 61));

-- Outreach uniqueness becomes (client_id, work_date).
drop index if exists public.so7ba_work_client_once;
create unique index if not exists so7ba_work_client_day_once
  on public.so7ba_work(client_id, work_date) where kind = 'outreach';
-- Unified member helpers (members table only; team_rules become a read mirror).
create or replace function public.so7ba_is_member()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_members where id = auth.uid()) $$;

create or replace function public.so7ba_is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_members m where m.id = auth.uid() and m.role = 'social_sales') $$;

create or replace function public.so7ba_can_manage()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_team_rules r where r.member_id = auth.uid()::text and r.can_manage) $$;

create or replace function public.so7ba_can_lock()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_team_rules r where r.member_id = auth.uid()::text and r.can_lock) $$;

create or replace function public.so7ba_can_unlock()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_team_rules r where r.member_id = auth.uid()::text and r.can_unlock) $$;

create or replace function public.so7ba_is_active()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select r.active from public.so7ba_team_rules r where r.member_id = auth.uid()::text), true) $$;

create or replace function public.so7ba_is_locked()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_day_locks l where l.member_id = auth.uid()::text and l.unlocked_at is null)
   or exists(select 1 from public.so7ba_members m where m.id = auth.uid() and coalesce(m.locked, false)) $$;

-- Weekly target edit window (managers only, inside window or first 24h starting Friday 03:00).
create or replace function public.so7ba_window_open()
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  cfg public.so7ba_week_window%rowtype;
  now_loc timestamp := now() at time zone 'Africa/Cairo';
  open_min int; close_min int; now_min int; rel int; span int;
begin
  select * into cfg from public.so7ba_week_window where id = 1;
  if not found then return true; end if;
  open_min := cfg.open_dow * 1440 + cfg.open_hour * 60;
  close_min := cfg.close_dow * 1440 + cfg.close_hour * 60;
  if close_min <= open_min then close_min := close_min + 7 * 1440; end if;
  now_min := extract(dow from now_loc)::int * 1440 + extract(hour from now_loc)::int * 60 + extract(minute from now_loc)::int;
  rel := now_min - open_min; if rel < 0 then rel := rel + 7 * 1440; end if;
  span := close_min - open_min;
  if rel < span then return true; end if;
  -- first 24h of the Friday week (business-day anchored)
  return (now_loc - interval '3 hours')::date - public.so7ba_friday((now_loc - interval '3 hours')::date) < 1
     and extract(hour from now_loc)::int >= 3;
end $$;
-- Rewards: unify the text-member generation with the uuid generation.
alter table public.so7ba_rewards alter column member_id type uuid using member_id::uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'so7ba_rewards_member_id_fkey') then
    alter table public.so7ba_rewards add constraint so7ba_rewards_member_id_fkey
      foreign key (member_id) references public.so7ba_members(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'so7ba_rewards_kind_check') then
    alter table public.so7ba_rewards add constraint so7ba_rewards_kind_check
      check (coalesce(kind, 'badge') in ('badge','gift','appreciation','speed_bonus','certificate'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'so7ba_rewards_granted_by_fkey') then
    alter table public.so7ba_rewards add constraint so7ba_rewards_granted_by_fkey
      foreign key (granted_by) references public.so7ba_members(id);
  end if;
end $$;
update public.so7ba_rewards set kind = 'badge' where kind is null or kind = '';
create index if not exists so7ba_rewards_member_idx on public.so7ba_rewards(member_id, granted_at desc);

-- weekly_targets.member_id: text -> uuid (all live rows are valid uuids).
-- The view so7ba_nudge_today depends on the old text column: drop it first,
-- convert, then recreate it against the uuid column (same SELECT, typed join).
drop view if exists public.so7ba_nudge_today;
alter table public.so7ba_weekly_targets alter column member_id type uuid using member_id::uuid;
create view public.so7ba_nudge_today as
  with today as (
    select case
             when extract(hour from (now() at time zone 'Africa/Cairo')) < 3
               then (now() at time zone 'Africa/Cairo')::date - 1
             else (now() at time zone 'Africa/Cairo')::date
           end as work_date
  )
  select m.id as member_id, m.name, today.work_date,
         coalesce((select sum(w.amount) from public.so7ba_work w
                    where w.actor_id = m.id and w.work_date = today.work_date and w.kind = 'outreach'), 0) as done,
         coalesce((select round(sum(t.amount)::numeric / 5.0)
                    from public.so7ba_weekly_targets t
                   where t.member_id = m.id
                     and t.week_start = (select max(t2.week_start) from public.so7ba_weekly_targets t2)), 0) as target
  from public.so7ba_members m, today;
revoke all on public.so7ba_nudge_today from public, anon, authenticated;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'so7ba_weekly_targets_member_id_fkey') then
    alter table public.so7ba_weekly_targets add constraint so7ba_weekly_targets_member_id_fkey
      foreign key (member_id) references public.so7ba_members(id) on delete cascade;
  end if;
end $$;
-- Duplicate weekly task cleanup + uniqueness closure.
-- (so7ba_tasks has no created_at live; dedupe keeps the smallest id.)
alter table public.so7ba_tasks add column if not exists created_at timestamptz not null default now();
delete from public.so7ba_tasks a using public.so7ba_tasks b
 where a.id <> b.id and a.owner_id = b.owner_id and a.week_start = b.week_start
   and a.kind = b.kind and lower(a.title) = lower(b.title)
   and (a.created_at, a.id) > (b.created_at, b.id);
create unique index if not exists so7ba_one_outreach_goal
  on public.so7ba_tasks(owner_id, week_start) where kind = 'outreach';
create unique index if not exists so7ba_one_manual_title
  on public.so7ba_tasks(owner_id, week_start, lower(title)) where kind = 'manual';
create unique index if not exists so7ba_one_any_title
  on public.so7ba_tasks(owner_id, week_start, lower(title));

-- Targets: unified lock state lives in so7ba_targets (weekly_targets are display rows).
alter table public.so7ba_targets add column if not exists target_locked boolean not null default false;
alter table public.so7ba_targets add column if not exists locked_at timestamptz;
alter table public.so7ba_targets add column if not exists locked_by uuid references public.so7ba_members(id);
-- Counted work: Mazen approval is tied to the work row (work_id), not the client.
create or replace function public.so7ba_counted_work()
returns setof public.so7ba_work language sql stable security definer set search_path = ''
as $$ select w.* from public.so7ba_work w
   where w.kind = 'manual' or w.mazen_approved
      or exists (select 1 from public.so7ba_members m where m.id = w.actor_id and m.role = 'social_sales') $$;
revoke all on function public.so7ba_counted_work() from public, anon, authenticated;

-- Snapshot: business-date anchored, archived clients/templates excluded.
create or replace function public.so7ba_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare today date := public.so7ba_business_date();
declare friday date := public.so7ba_friday(today);
begin
  if not public.so7ba_is_member() then raise exception '��� ������ ��� ����� �� �������� ����� �����.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'today', today, 'week', friday, 'lockoutEnabled', true,
    'members', (select coalesce(jsonb_agg(to_jsonb(m) order by m.name), '[]') from public.so7ba_members m),
    'clients', (select coalesce(jsonb_agg(to_jsonb(c) - 'archived' order by c.created_at, c.id), '[]') from public.so7ba_clients c where not c.archived),
    'review', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'source', r.source, 'row', r.row_no, 'raw', r.raw, 'client', r.client, 'issues', r.issues) order by r.created_at, r.id), '[]') from public.so7ba_review r where not r.resolved),
    'templates', (select coalesce(jsonb_agg(to_jsonb(t) - 'archived' - 'created_at' order by t.created_at, t.id), '[]') from public.so7ba_templates t where not t.archived),
    'tasks', (select coalesce(jsonb_agg(to_jsonb(t) order by t.title, t.owner_id), '[]') from public.so7ba_tasks t where t.week_start between friday - 7 and friday),
    'targets', (select coalesce(jsonb_agg(to_jsonb(tg) order by tg.member_id), '[]') from public.so7ba_targets tg where tg.week_start between friday - 7 and friday),
    'achievements', (select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at desc), '[]') from public.so7ba_achievements a),
    'rewards', (select coalesce(jsonb_agg(to_jsonb(r) order by r.granted_at desc), '[]') from public.so7ba_rewards r),
    'work', (select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date, w.created_at), '[]') from public.so7ba_counted_work() w where w.work_date between friday - 7 and today and w.amount > 0));
end $$;

-- ============ Phase 1 router: hardened wrapper over the existing chain ============
-- Chain before this file: so7ba_action (rewards wrapper)
--   -> so7ba_action_prev (extended router) -> so7ba_action_legacy (setup router).
-- We rename the current head to so7ba_action_p1_prev (idempotent) and install a
-- hardened head that checks membership/admin server-side, hardens confirm_sent
-- (ignores client sent_by, preserves 'replied'), adds followup_done membership
-- check, and delegates everything else to the previous chain unchanged.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'so7ba_action')
     and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'so7ba_action_p1_prev') then
    execute 'alter function public.so7ba_action(text,jsonb) rename to so7ba_action_p1_prev';
  end if;
end $$;

create or replace function public.so7ba_action(action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  today date := public.so7ba_business_date();
  friday date := public.so7ba_friday(today);
  mid uuid;
  rid uuid;
  owner_id_arg uuid;
  wa text;
  can_manage boolean;
  can_lock boolean;
  can_unlock boolean;
  is_active boolean;
  affected integer;
begin
  -- Membership gate for EVERY action (legacy followup_done had none).
  if not public.so7ba_is_member() then
    raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501';
  end if;
  can_manage := public.so7ba_can_manage();
  can_lock := public.so7ba_can_lock();
  can_unlock := public.so7ba_can_unlock();
  is_active := public.so7ba_is_active();

  -- Sensitive actions: admin-only, server-side (role/can_* from team_rules mirror).
  if action = 'set_target' then
    if not (public.so7ba_is_admin() or can_manage) then
      raise exception 'صلاحية غير كافية لتعديل الأهداف.' using errcode = '42501';
    end if;
    if not public.so7ba_window_open() then
      raise exception 'انتهت فترة تعديل الأهداف لهذا الأسبوع.' using errcode = '42501';
    end if;
    mid := coalesce(nullif(p->>'member_id', '')::uuid, actor);
    if not exists (select 1 from public.so7ba_members where id = mid) then
      raise exception 'عضو الفريق غير موجود.';
    end if;
    if exists (select 1 from public.so7ba_targets where member_id = mid and week_start = friday and target_locked) then
      raise exception 'تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع.';
    end if;
    insert into public.so7ba_targets(member_id, week_start, daily_goal, weekly_goal, work_days)
    values (mid, friday,
      greatest(0, least(100000, coalesce((p->>'daily_goal')::int, 0))),
      greatest(0, least(100000, coalesce((p->>'weekly_goal')::int, 0))),
      coalesce((select array_agg((value::text)::smallint order by ord) from jsonb_array_elements_text(coalesce(p->'work_days', '[1,1,1,1,1,0,0]'::jsonb)) with ordinality as e(value, ord)),
               array[1,1,1,1,1,0,0]::smallint[]))
    on conflict (member_id, week_start) do update
      set daily_goal = excluded.daily_goal, weekly_goal = excluded.weekly_goal, work_days = excluded.work_days;
    if coalesce((p->>'lock_now')::boolean, false) then
      update public.so7ba_targets set target_locked = true, locked_at = now(), locked_by = actor
      where member_id = mid and week_start = friday;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  if action = 'lock_member' then
    if not (public.so7ba_is_admin() or can_lock) then
      raise exception 'صلاحية غير كافية لقفل الأعضاء.' using errcode = '42501';
    end if;
    mid := coalesce(nullif(p->>'member_id', '')::uuid, actor);
    update public.so7ba_members set locked = true, locked_reason = left(coalesce(p->>'reason', ''), 500) where id = mid;
    return jsonb_build_object('ok', true);
  end if;

  if action = 'unlock_member' then
    if not (public.so7ba_is_admin() or can_unlock) then
      raise exception 'صلاحية غير كافية لفتح قفل الأعضاء.' using errcode = '42501';
    end if;
    mid := (p->>'member_id')::uuid;
    if mid = actor then raise exception 'لا يمكنك فتح القفل عن نفسك. اطلب من زميل فتحه لك.'; end if;
    update public.so7ba_members set locked = false, locked_reason = '' where id = mid;
    return jsonb_build_object('ok', true);
  end if;

  if action in ('grant_reward', 'delete_reward') then
    if not (public.so7ba_is_admin() or can_manage) then
      raise exception 'صلاحية غير كافية لإدارة المكافآت.' using errcode = '42501';
    end if;
    if action = 'grant_reward' then
      mid := coalesce(nullif(p->>'member_id', '')::uuid, actor);
      if not exists (select 1 from public.so7ba_members where id = mid) then
        raise exception 'عضو الفريق غير موجود.';
      end if;
      if coalesce(p->>'kind', 'badge') not in ('badge','gift','appreciation','speed_bonus','certificate') then
        raise exception 'نوع مكافأة غير صالح.';
      end if;
      insert into public.so7ba_rewards(member_id, kind, title, note, points, granted_by)
      values (mid, coalesce(p->>'kind', 'badge'), left(btrim(coalesce(p->>'title', '')), 120),
        left(coalesce(p->>'note', ''), 500), greatest(0, least(100000, coalesce((p->>'points')::int, 0))), actor)
      returning id into rid;
      return jsonb_build_object('ok', true, 'id', rid);
    else
      delete from public.so7ba_rewards where id = (p->>'id')::uuid;
      if not found then raise exception 'المكافأة غير موجودة.'; end if;
      return jsonb_build_object('ok', true);
    end if;
  end if;

  -- Hardened confirm_sent: server-side actor/owner, all presets + custom channel,
  -- idempotent via UNIQUE(client_id, work_date), preserves 'replied' status.
  if action = 'confirm_sent' then
    if not is_active then raise exception 'هذا الحساب موقوف مؤقتًا.' using errcode = '42501'; end if;
    perform pg_advisory_xact_lock(702117);
    rid := (p->>'id')::uuid;
    owner_id_arg := coalesce(nullif(p->>'owner_id', '')::uuid, actor);
    wa := nullif(p->>'channel', '');
    if wa is null then raise exception 'قناة غير صالحة.'; end if;
    if wa not in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other')
       and not (wa like 'custom:%' and length(wa) between 8 and 61) then
      raise exception 'قناة غير صالحة.';
    end if;
    if not exists (select 1 from public.so7ba_clients where id = rid and not archived) then
      raise exception 'العميل غير موجود.';
    end if;
    if owner_id_arg <> actor
       and not exists (select 1 from public.so7ba_tasks where owner_id = owner_id_arg and week_start = friday and kind = 'outreach') then
      raise exception 'زميلك ليس لديه مهمة تواصل في الأسبوع الحالي.';
    end if;
    insert into public.so7ba_work(actor_id, goal_owner_id, task_id, client_id, work_date, amount, kind, channel, actual_channel)
    select actor, owner_id_arg, t.id, rid, today, 1, 'outreach', wa, wa
    from public.so7ba_tasks t
    where t.owner_id = owner_id_arg and t.week_start = friday and t.kind = 'outreach'
    on conflict (client_id, work_date) where kind = 'outreach' do nothing;
    get diagnostics affected = row_count;
    if affected = 1 then
      update public.so7ba_clients
        set status = case when status = 'replied' then 'replied' else 'sent' end,
            sent_at = now(), sent_by = actor, sent_channel = wa,
            followup_due_at = now() + interval '3 days', followup_done_at = null
      where id = rid and not archived;
    end if;
    return jsonb_build_object('ok', true, 'credited', affected = 1);
  end if;

  -- Mazen approval by work_id (falls back to client id for legacy callers).
  if action = 'mazen_approve' then
    if not public.so7ba_is_admin() then
      raise exception 'الاعتماد متاح لمسؤول التواصل الاجتماعي فقط.' using errcode = '42501';
    end if;
    if coalesce(p->>'work_id', '') <> '' then
      update public.so7ba_work set mazen_approved = true, mazen_approved_by = actor, mazen_approved_at = now()
      where id = (p->>'work_id')::uuid and kind = 'outreach';
      if not found then raise exception 'سجل العمل غير موجود.'; end if;
    else
      update public.so7ba_work set mazen_approved = true, mazen_approved_by = actor, mazen_approved_at = now()
      where client_id = (p->>'id')::uuid and kind = 'outreach';
      update public.so7ba_clients set mazen_approved = true, mazen_approved_by = actor, mazen_approved_at = now()
      where id = (p->>'id')::uuid and not archived;
      if not found then raise exception 'العميل غير موجود.'; end if;
    end if;
    return jsonb_build_object('ok', true);
  end if;

  -- followup_done: membership already enforced above; locked/suspended rejected.
  if action = 'followup_done' then
    if not is_active then raise exception 'هذا الحساب موقوف مؤقتًا.' using errcode = '42501'; end if;
    if public.so7ba_is_locked() then raise exception 'الحساب مقفول حاليًا.' using errcode = '42501'; end if;
    update public.so7ba_clients set followup_done_at = now(), status = 'followup'
    where id = (p->>'id')::uuid and not archived;
    if not found then raise exception 'العميل غير موجود.'; end if;
    return jsonb_build_object('ok', true);
  end if;

  -- Locked/suspended members cannot write operational actions either.
  if action in ('import','migrate','edit_client','client_save','review_fix','review_drop','drop_client','status','template','drop_template','task','copy_week','manual')
     and (not is_active or public.so7ba_is_locked()) then
    raise exception 'هذا الحساب غير نشط حاليًا.' using errcode = '42501';
  end if;

  return public.so7ba_action_p1_prev(action, p);
end $$;

revoke all on function public.so7ba_action(text, jsonb) from public, anon;
grant execute on function public.so7ba_action(text, jsonb) to authenticated;
revoke all on function public.so7ba_action_p1_prev(text, jsonb) from public, anon, authenticated;

-- ============ Standalone RPC hardening (same checks, defense in depth) ============
-- These names were not found live as separate functions; create them so any
-- direct RPC caller gets the same server-side admin/membership enforcement.
create or replace function public.so7ba_set_target(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('set_target', coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.so7ba_lock_member(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('lock_member', coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.so7ba_unlock_member(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('unlock_member', coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.so7ba_grant_reward(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('grant_reward', coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.so7ba_confirm_sent(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('confirm_sent', coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.so7ba_followup_done(p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode = '42501'; end if;
  return public.so7ba_action('followup_done', coalesce(p, '{}'::jsonb));
end $$;

revoke all on function public.so7ba_set_target(jsonb), public.so7ba_lock_member(jsonb),
  public.so7ba_unlock_member(jsonb), public.so7ba_grant_reward(jsonb),
  public.so7ba_confirm_sent(jsonb), public.so7ba_followup_done(jsonb) from public, anon;
grant execute on function public.so7ba_set_target(jsonb), public.so7ba_lock_member(jsonb),
  public.so7ba_unlock_member(jsonb), public.so7ba_grant_reward(jsonb),
  public.so7ba_confirm_sent(jsonb), public.so7ba_followup_done(jsonb) to authenticated;
revoke all on function public.so7ba_is_admin(), public.so7ba_can_manage(), public.so7ba_can_lock(),
  public.so7ba_can_unlock(), public.so7ba_is_active(), public.so7ba_is_locked(),
  public.so7ba_window_open(), public.so7ba_business_date() from public, anon, authenticated;

-- ============ RLS lockdown: reads for members, writes only via RPC ============
-- NOTE: the frontend currently writes a few operational tables directly
-- (weekly_targets/day_locks/client_claims/send_proofs/client_channels/week_window
--  via app2.js, push_subs via app2.js). Strict deny-writes would break those flows
-- until they are rerouted through so7ba_action (Phase 2). Phase 1 therefore:
--   * denies ALL direct writes on sensitive tables (clients/work/tasks/targets/
--     rewards/members/review/templates/achievements/team_rules + ops tables), and
--   * keeps member-scoped writes ONLY on the operational tables listed above,
--     enforced by RLS + WITH CHECK (member_id = auth.uid()), still excluding anon.
do $$
declare
  t text;
  p record;
  sensitive_tables constant text[] := array[
    'so7ba_clients','so7ba_work','so7ba_tasks','so7ba_targets','so7ba_rewards',
    'so7ba_members','so7ba_review','so7ba_templates','so7ba_achievements',
    'so7ba_team_rules','so7ba_duels','so7ba_finances','so7ba_store_redemptions',
    'so7ba_decisions','so7ba_team_tasks','so7ba_pulse_events'];
  scoped_tables constant text[] := array[
    'so7ba_weekly_targets','so7ba_day_locks','so7ba_client_claims',
    'so7ba_send_proofs','so7ba_client_channels','so7ba_week_window','so7ba_push_subs'];
begin
  foreach t in array sensitive_tables || scoped_tables loop
    execute format('alter table public.%I enable row level security', t);
    -- drop every existing write policy (SELECT policies/branded reads kept below)
    for p in select policyname from pg_policies
             where schemaname = 'public' and tablename = t and cmd <> 'SELECT' loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
    -- normalize the read policy to members-only
    execute format('drop policy if exists so7ba_team_select on public.%I', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy so7ba_team_select on public.%I for select to authenticated using ((select public.so7ba_is_member()))', t);
  end loop;

  -- Sensitive tables: no INSERT privilege at all for the API roles.
  foreach t in array sensitive_tables loop
    execute format('revoke insert, update, delete on public.%I from public, anon, authenticated', t);
  end loop;

  -- Scoped operational tables: member may only touch rows owned by themselves.
  execute 'grant insert, update, delete on public.so7ba_weekly_targets to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_weekly_targets for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and member_id = auth.uid()) '
       || 'with check ((select public.so7ba_is_member()) and member_id = auth.uid())';
  execute 'grant insert, update, delete on public.so7ba_day_locks to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_day_locks for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and member_id = auth.uid()::text) '
       || 'with check ((select public.so7ba_is_member()) and member_id = auth.uid()::text)';
  execute 'grant insert, update, delete on public.so7ba_client_claims to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_client_claims for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and member_id = auth.uid()::text) '
       || 'with check ((select public.so7ba_is_member()) and member_id = auth.uid()::text)';
  execute 'grant insert, update, delete on public.so7ba_send_proofs to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_send_proofs for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and member_id = auth.uid()::text) '
       || 'with check ((select public.so7ba_is_member()) and member_id = auth.uid()::text)';
  execute 'grant insert, update, delete on public.so7ba_client_channels to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_client_channels for all to authenticated '
       || 'using ((select public.so7ba_is_member())) with check ((select public.so7ba_is_member()))';
  execute 'grant insert, update on public.so7ba_week_window to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_week_window for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and public.so7ba_can_manage()) '
       || 'with check ((select public.so7ba_is_member()) and public.so7ba_can_manage())';
  execute 'grant insert, update, delete on public.so7ba_push_subs to authenticated';
  execute 'create policy so7ba_scoped_write on public.so7ba_push_subs for all to authenticated '
       || 'using ((select public.so7ba_is_member()) and member_id = auth.uid()::text) '
       || 'with check ((select public.so7ba_is_member()) and member_id = auth.uid()::text)';
end $$;

-- Tighten legacy read policies (were `using (true)`) to members-only.
alter policy so7ba_channels_read on public.so7ba_client_channels using ((select public.so7ba_is_member()));
alter policy so7ba_claims_read on public.so7ba_client_claims using ((select public.so7ba_is_member()));
alter policy so7ba_locks_read on public.so7ba_day_locks using ((select public.so7ba_is_member()));
alter policy so7ba_push_read on public.so7ba_push_subs using ((select public.so7ba_is_member()));
alter policy so7ba_proofs_read on public.so7ba_send_proofs using ((select public.so7ba_is_member()));
alter policy so7ba_team_rules_read on public.so7ba_team_rules using ((select public.so7ba_is_member()));
alter policy so7ba_window_read on public.so7ba_week_window using ((select public.so7ba_is_member()));
alter policy so7ba_targets_read on public.so7ba_weekly_targets using ((select public.so7ba_is_member()));

-- Refresh PostgREST schema cache for the router changes.
notify pgrst, 'reload schema';

commit;

