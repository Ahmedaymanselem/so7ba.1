-- Team Operations & Client Outreach CRM — full schema (idempotent)
-- Apply after supabase/setup.sql in Supabase SQL Editor.
begin;

-- Members: rename legacy Simo account + add role/theme/lang/sound/lockout prefs
alter table public.so7ba_members drop constraint if exists so7ba_members_name_check;
update public.so7ba_members set name='سيمو' where name='سليمان';
alter table public.so7ba_members add constraint so7ba_members_name_check
  check (name in ('سيمو','أحمد','مازن'));
alter table public.so7ba_members add column if not exists role text not null default 'frontend'
  check (role in ('frontend','social_sales','backend'));
alter table public.so7ba_members add column if not exists theme text not null default 'dark'
  check (theme in ('light','dark','night'));
alter table public.so7ba_members add column if not exists lang text not null default 'ar' check (lang in ('ar','en'));
alter table public.so7ba_members add column if not exists sound_enabled boolean not null default true;
alter table public.so7ba_members add column if not exists grace_buffer integer not null default 5 check (grace_buffer between 0 and 100);
alter table public.so7ba_members add column if not exists locked boolean not null default false;
alter table public.so7ba_members add column if not exists locked_reason text not null default '';
alter table public.so7ba_members add column if not exists prefs_updated_at timestamptz not null default now();
update public.so7ba_members set role='frontend' where name='سيمو';
update public.so7ba_members set role='social_sales' where name='مازن';
update public.so7ba_members set role='backend' where name='أحمد';

-- Clients: 9 channels + outreach state
alter table public.so7ba_clients add column if not exists snapchat text not null default '' check (length(snapchat) <= 120);
alter table public.so7ba_clients add column if not exists twitter_x text not null default '' check (length(twitter_x) <= 120);
alter table public.so7ba_clients add column if not exists tiktok text not null default '' check (length(tiktok) <= 120);
alter table public.so7ba_clients add column if not exists facebook text not null default '' check (length(facebook) <= 500);
alter table public.so7ba_clients add column if not exists email text not null default '' check (email = '' or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
alter table public.so7ba_clients add column if not exists notes text not null default '' check (length(notes) <= 2000);
alter table public.so7ba_clients add column if not exists address text not null default '' check (length(address) <= 500);
alter table public.so7ba_clients add column if not exists assigned_to uuid references public.so7ba_members(id);
alter table public.so7ba_clients add column if not exists sent_by uuid references public.so7ba_members(id);
alter table public.so7ba_clients add column if not exists sent_channel text check (sent_channel in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other',''));
alter table public.so7ba_clients add column if not exists sent_at timestamptz;
alter table public.so7ba_clients add column if not exists followup_due_at timestamptz;
alter table public.so7ba_clients add column if not exists followup_done_at timestamptz;
alter table public.so7ba_clients add column if not exists mazen_approved boolean not null default false;
alter table public.so7ba_clients add column if not exists mazen_approved_by uuid references public.so7ba_members(id);
alter table public.so7ba_clients add column if not exists mazen_approved_at timestamptz;
alter table public.so7ba_clients add column if not exists updated_at timestamptz not null default now();
create index if not exists so7ba_client_followup on public.so7ba_clients(followup_due_at) where status='sent' and followup_done_at is null;
create index if not exists so7ba_client_email on public.so7ba_clients(lower(email)) where email <> '';
create index if not exists so7ba_client_search_name on public.so7ba_clients(lower(name));

-- Work: extend channels for all 9
alter table public.so7ba_work drop constraint if exists so7ba_work_channel_check;
alter table public.so7ba_work add constraint so7ba_work_channel_check
  check (channel in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other',''));

-- Targets: weekly lock + daily breakdown
create table if not exists public.so7ba_targets (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.so7ba_members(id),
  week_start date not null check (extract(isodow from week_start) = 5),
  daily_goal integer not null default 0 check (daily_goal between 0 and 100000),
  weekly_goal integer not null default 0 check (weekly_goal between 0 and 100000),
  work_days smallint[] not null default array[1,0,0,0,0,0,2]::smallint[] check (cardinality(work_days) between 1 and 7),
  target_locked boolean not null default false,
  locked_at timestamptz,
  unique(member_id, week_start)
);

-- Achievements / streaks
create table if not exists public.so7ba_achievements (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.so7ba_members(id),
  badge text not null check (length(badge) between 1 and 60),
  earned_at timestamptz not null default now(),
  unique(member_id, badge)
);

-- Triggers: 72h follow-up, updated_at, target lock guard
create or replace function public.so7ba_client_before()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if TG_OP = 'INSERT' or new.sent_at is distinct from old.sent_at then
    if new.sent_at is not null and new.status = 'sent' then
      new.followup_due_at := new.sent_at + interval '3 days';
    else
      new.followup_due_at := null;
    end if;
  end if;
  if new.status <> 'sent' then
    new.followup_due_at := null;
  end if;
  return new;
end $$;
drop trigger if exists so7ba_client_before_trg on public.so7ba_clients;
create trigger so7ba_client_before_trg before insert or update on public.so7ba_clients
  for each row execute function public.so7ba_client_before();

create or replace function public.so7ba_target_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if TG_OP = 'UPDATE' and old.target_locked then
    raise exception 'تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع.';
  end if;
  if coalesce(new.weekly_goal,0) = 0 and coalesce(new.daily_goal,0) > 0 then
    new.weekly_goal := new.daily_goal * greatest(cardinality(new.work_days),1);
  end if;
  return new;
end $$;
drop trigger if exists so7ba_target_guard_trg on public.so7ba_targets;
create trigger so7ba_target_guard_trg before insert or update on public.so7ba_targets
  for each row execute function public.so7ba_target_guard();

-- RLS + Realtime for new tables (members readable via policies; writes via RPC)
do $$
declare t text;
begin
  foreach t in array array['so7ba_targets','so7ba_achievements']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('drop policy if exists so7ba_team_select on public.%I',t);
    execute format('create policy so7ba_team_select on public.%I for select to authenticated using ((select public.so7ba_is_member()))',t);
    if exists(select 1 from pg_publication where pubname='supabase_realtime')
       and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I',t);
    end if;
  end loop;
  -- members: allow realtime too
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='so7ba_members') then
    alter publication supabase_realtime add table public.so7ba_members;
  end if;
end $$;

-- Extended snapshot (keeps old keys, adds prefs/targets/achievements)
create or replace function public.so7ba_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
declare friday date := public.so7ba_friday(today);
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
  return jsonb_build_object(
    'today',today,'week',friday,
    'lockoutEnabled', true,
    'members',(select coalesce(jsonb_agg(to_jsonb(m) order by array_position(array['سيمو','أحمد','مازن'],m.name)),'[]') from public.so7ba_members m),
    'clients',(select coalesce(jsonb_agg(to_jsonb(c) - 'archived' order by c.created_at,c.id),'[]') from public.so7ba_clients c where not archived),
    'review',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'source',r.source,'row',r.row_no,'raw',r.raw,'client',r.client,'issues',r.issues) order by r.created_at,r.id),'[]') from public.so7ba_review r where not resolved),
    'templates',(select coalesce(jsonb_agg(to_jsonb(t) - 'archived' - 'created_at' order by t.created_at,t.id),'[]') from public.so7ba_templates t where not archived),
    'tasks',(select coalesce(jsonb_agg(to_jsonb(t) order by t.title,t.owner_id),'[]') from public.so7ba_tasks t where t.week_start between friday-7 and friday),
    'targets',(select coalesce(jsonb_agg(to_jsonb(tg) order by tg.member_id),'[]') from public.so7ba_targets tg where tg.week_start between friday-7 and friday),
    'achievements',(select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at desc),'[]') from public.so7ba_achievements a),
    'work',(select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date,w.created_at),'[]') from public.so7ba_counted_work() w where w.work_date between friday-7 and today and w.amount > 0));
end $$;

-- Safely rename legacy action implementation (idempotent)
do $$ begin
  if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='so7ba_action')
     and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='so7ba_action_legacy') then
    execute 'alter function public.so7ba_action(text,jsonb) rename to so7ba_action_legacy';
  end if;
end $$;

-- Extended action router: prefs, target, mazen approval, lockout (delegates legacy)
create or replace function public.so7ba_action(action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
  friday date := public.so7ba_friday(today);
  mid uuid := auth.uid();
  th text; lg text;
begin
  if action in ('save_prefs','set_target','unlock_member','lock_member') then
    if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
    if action = 'save_prefs' then
      th := coalesce(nullif(p->>'theme',''),'dark');
      lg := coalesce(nullif(p->>'lang',''),'ar');
      if th not in ('light','dark','night') or lg not in ('ar','en') then raise exception 'إعداد غير صالح.'; end if;
      update public.so7ba_members set theme=th, lang=lg,
        sound_enabled=coalesce((p->>'sound_enabled')::boolean, sound_enabled),
        grace_buffer=coalesce(nullif(p->>'grace_buffer','')::int, grace_buffer),
        prefs_updated_at=now() where id=actor;
      return jsonb_build_object('ok',true);
    elsif action = 'set_target' then
      mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
      if exists(select 1 from public.so7ba_targets where member_id=mid and week_start=friday and target_locked) then
        raise exception 'تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع.';
      end if;
      insert into public.so7ba_targets(member_id,week_start,daily_goal,weekly_goal,work_days)
      values (mid,friday,coalesce((p->>'daily_goal')::int,0),coalesce((p->>'weekly_goal')::int,0),
        coalesce((select array_agg((value::text)::smallint order by ord) from jsonb_array_elements_text(coalesce(p->'work_days','[0,1,2,3,4,5,6]'::jsonb)) with ordinality as e(value,ord)),
                 array[0,1,2,3,4,5,6]::smallint[]))
      on conflict (member_id,week_start) do update
        set daily_goal=excluded.daily_goal, weekly_goal=excluded.weekly_goal, work_days=excluded.work_days;
      if coalesce((p->>'lock_now')::boolean,false) then
        update public.so7ba_targets set target_locked=true, locked_at=now() where member_id=mid and week_start=friday;
      end if;
      return jsonb_build_object('ok',true);
    elsif action = 'unlock_member' then
      mid := (p->>'member_id')::uuid;
      if mid = actor then raise exception 'لا يمكنك فتح القفل عن نفسك. اطلب من زميل فتحه لك.'; end if;
      update public.so7ba_members set locked=false, locked_reason='' where id=mid;
      return jsonb_build_object('ok',true);
    elsif action = 'lock_member' then
      mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
      update public.so7ba_members set locked=true, locked_reason=left(coalesce(p->>'reason',''),500) where id=mid;
      return jsonb_build_object('ok',true);
    end if;
  end if;
  if action = 'mazen_approve' then
    if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
    if not exists(select 1 from public.so7ba_members where id=actor and role='social_sales') then
      raise exception 'الاعتماد متاح لمسؤول التواصل الاجتماعي فقط.';
    end if;
    update public.so7ba_clients set mazen_approved=true, mazen_approved_by=actor, mazen_approved_at=now()
      where id=(p->>'id')::uuid and not archived;
    if not found then raise exception 'العميل غير موجود.'; end if;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'followup_done' then
    update public.so7ba_clients set followup_done_at=now(), status='followup'
      where id=(p->>'id')::uuid and not archived;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'confirm_sent' then
    -- Accept all 10 channel presets: legacy only knows 3, so hand it a valid alias
    -- (so7ba_work.channel is internal); the real channel is stamped into sent_channel below.
    perform public.so7ba_action_legacy('confirm_sent', p || '{"channel":"whatsapp"}'::jsonb);
    update public.so7ba_clients
      set sent_at=coalesce(nullif(p->>'sent_at','')::timestamptz, now()),
          sent_by=coalesce(nullif(p->>'sent_by','')::uuid, actor),
          sent_channel=p->>'channel', status='sent',
          followup_due_at=coalesce(nullif(p->>'sent_at','')::timestamptz, now()) + interval '3 days',
          followup_done_at=null
      where id=(p->>'id')::uuid and not archived;
    return jsonb_build_object('ok',true,'credited',true);
  end if;
  if action = 'client_save' then
    if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
    if coalesce(p->>'id','') <> '' then
      update public.so7ba_clients set
        name=left(coalesce(p->>'name',''),120), phone=coalesce(p->>'phone',''), "telegramPhone"=coalesce(p->>'telegramPhone',''),
        telegram=coalesce(p->>'telegram',''), instagram=coalesce(p->>'instagram',''),
        snapchat=left(coalesce(p->>'snapchat',''),120), twitter_x=left(coalesce(p->>'twitter_x',''),120),
        tiktok=left(coalesce(p->>'tiktok',''),120), facebook=left(coalesce(p->>'facebook',''),500),
        email=coalesce(p->>'email',''), notes=left(coalesce(p->>'notes',''),2000), address=left(coalesce(p->>'address',''),500),
        status=case when (p->>'status') in ('new','sent','replied','followup') then p->>'status' else status end
      where id=(p->>'id')::uuid and not archived;
      if not found then raise exception 'العميل غير موجود.'; end if;
    else
      insert into public.so7ba_clients(name,phone,"telegramPhone",telegram,instagram,snapchat,twitter_x,tiktok,facebook,email,notes,address,status,assigned_to)
      values (left(coalesce(p->>'name',''),120),coalesce(p->>'phone',''),coalesce(p->>'telegramPhone',''),coalesce(p->>'telegram',''),
        coalesce(p->>'instagram',''),left(coalesce(p->>'snapchat',''),120),left(coalesce(p->>'twitter_x',''),120),
        left(coalesce(p->>'tiktok',''),120),left(coalesce(p->>'facebook',''),500),coalesce(p->>'email',''),
        left(coalesce(p->>'notes',''),2000),left(coalesce(p->>'address',''),500),
        case when (p->>'status') in ('new','sent','replied','followup') then p->>'status' else 'new' end, actor);
    end if;
    return jsonb_build_object('ok',true);
  end if;
  return public.so7ba_action_legacy(action, p);
end $$;

-- Rename legacy implementation so the new router can delegate to it
-- (apply this file top-to-bottom; the legacy function is preserved below via rename trick)
-- Secure Mazen gate for target counting: only approved outreach work counts everywhere.
create or replace function public.so7ba_counted_work()
returns setof public.so7ba_work language sql stable security definer set search_path=''
as $$ select w.* from public.so7ba_work w left join public.so7ba_clients c on c.id=w.client_id
   where w.kind='manual' or coalesce(c.mazen_approved,false) or exists(select 1 from public.so7ba_members m where m.id=w.actor_id and m.role='social_sales') $$;
revoke all on function public.so7ba_counted_work() from public, anon, authenticated;

revoke all on function public.so7ba_snapshot(), public.so7ba_action(text,jsonb) from public, anon;
grant execute on function public.so7ba_snapshot(), public.so7ba_action(text,jsonb) to authenticated;

commit;
-- NOTE: before running, rename existing so7ba_action to so7ba_action_legacy in setup.sql,
-- or run: alter function public.so7ba_action(text,jsonb) rename to so7ba_action_legacy;






/* ---- build .9: ops tables (idempotent) ---- */
create table if not exists public.so7ba_rewards (
  id uuid primary key default gen_random_uuid(),
  member_id text not null, title text not null default '',
  points int not null default 0, note text default '',
  created_at timestamptz not null default now()
);
create table if not exists public.so7ba_duels (
  id uuid primary key default gen_random_uuid(),
  a_id text not null, b_id text not null, score int not null default 0,
  work_date date not null default current_date,
  created_at timestamptz not null default now()
);
create table if not exists public.so7ba_finances (
  id uuid primary key default gen_random_uuid(),
  amount numeric not null default 0, kind text not null default 'income',
  created_by text, created_at timestamptz not null default now()
);
create table if not exists public.so7ba_store_redemptions (
  id uuid primary key default gen_random_uuid(),
  member_id text not null, item text not null default '',
  cost int not null default 0, created_at timestamptz not null default now()
);
create table if not exists public.so7ba_decisions (
  id uuid primary key default gen_random_uuid(),
  text text not null default '', decided_by text,
  created_at timestamptz not null default now()
);
create table if not exists public.so7ba_team_tasks (
  id uuid primary key default gen_random_uuid(),
  text text not null default '', owner_id text, done boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.so7ba_pulse_events (
  id uuid primary key default gen_random_uuid(),
  text text not null default '', actor_id text,
  created_at timestamptz not null default now()
);
alter table public.so7ba_members add column if not exists streak_count int not null default 0;
alter table public.so7ba_members add column if not exists freeze_shields int not null default 0;
alter table public.so7ba_members add column if not exists xp int not null default 0;
alter table public.so7ba_members add column if not exists level int not null default 1;
alter table public.so7ba_members add column if not exists flair_color text default '';
alter table public.so7ba_members add column if not exists partner_status text default 'working';
alter table public.so7ba_rewards enable row level security;
alter table public.so7ba_duels enable row level security;
alter table public.so7ba_finances enable row level security;
alter table public.so7ba_store_redemptions enable row level security;
alter table public.so7ba_decisions enable row level security;
alter table public.so7ba_team_tasks enable row level security;
alter table public.so7ba_pulse_events enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename='so7ba_rewards' and policyname='so7ba_rewards_team') then
    create policy so7ba_rewards_team on public.so7ba_rewards for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_duels' and policyname='so7ba_duels_team') then
    create policy so7ba_duels_team on public.so7ba_duels for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_finances' and policyname='so7ba_finances_team') then
    create policy so7ba_finances_team on public.so7ba_finances for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_store_redemptions' and policyname='so7ba_store_team') then
    create policy so7ba_store_team on public.so7ba_store_redemptions for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_decisions' and policyname='so7ba_decisions_team') then
    create policy so7ba_decisions_team on public.so7ba_decisions for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_team_tasks' and policyname='so7ba_team_tasks_team') then
    create policy so7ba_team_tasks_team on public.so7ba_team_tasks for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename='so7ba_pulse_events' and policyname='so7ba_pulse_team') then
    create policy so7ba_pulse_team on public.so7ba_pulse_events for all to authenticated using (true) with check (true);
  end if;
end $$;
