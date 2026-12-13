-- ============================================================
--  SO7BA workspace v2
--  Run this once in Supabase:  SQL Editor -> New query -> paste -> Run
--  Safe to run more than once. Nothing that already exists is changed or dropped.
-- ============================================================

-- 1) الفريق: مين يدخل، مين يقفل، مين يفتح، مين يدير، وكام السماح
create table if not exists public.so7ba_team_rules (
  member_id   text primary key,
  active      boolean not null default true,     -- يقدر يدخل الموقع
  can_lock    boolean not null default false,    -- يقفل حد تاني
  can_unlock  boolean not null default false,    -- يفتح القفل عن حد
  can_manage  boolean not null default false,    -- يعدل الإعدادات والأهداف
  grace       integer not null default 0 check (grace between 0 and 100000),
  updated_at  timestamptz not null default now()
);

-- 2) أهداف الأسبوع: لكل واحد، لكل نوع شغل، ولكل أسبوع
create table if not exists public.so7ba_weekly_targets (
  id         uuid primary key default gen_random_uuid(),
  member_id  text not null,
  week_start date not null,
  kind       text not null check (kind in ('clients','frontend','backend','other')),
  label      text not null default '',
  amount     integer not null default 0 check (amount between 0 and 1000000),
  updated_at timestamptz not null default now(),
  unique (member_id, week_start, kind, label)
);

-- 3) الأقفال: يوم اتقفل على مين، وليه، ومين فتحه
create table if not exists public.so7ba_day_locks (
  id          uuid primary key default gen_random_uuid(),
  member_id   text not null,
  work_date   date not null,
  done        integer not null default 0,
  target      integer not null default 0,
  locked_by   text,
  locked_at   timestamptz not null default now(),
  unlocked_by text,
  unlocked_at timestamptz,
  unique (member_id, work_date)
);
create index if not exists so7ba_day_locks_open_idx
  on public.so7ba_day_locks (member_id) where unlocked_at is null;

-- 4) قنوات التواصل لأي عميل: أي وسيلة في الدنيا
create table if not exists public.so7ba_client_channels (
  id         uuid primary key default gen_random_uuid(),
  client_id  text not null,
  kind       text not null default 'other',
  value      text not null,
  created_at timestamptz not null default now(),
  unique (client_id, kind, value)
);
create index if not exists so7ba_client_channels_client_idx
  on public.so7ba_client_channels (client_id);

-- 5) الحماية: كل جدول مقفول، والمسجلين بس اللي يقرأوا ويكتبوا
alter table public.so7ba_team_rules       enable row level security;
alter table public.so7ba_weekly_targets   enable row level security;
alter table public.so7ba_day_locks        enable row level security;
alter table public.so7ba_client_channels  enable row level security;

drop policy if exists so7ba_team_rules_read on public.so7ba_team_rules;
drop policy if exists so7ba_team_rules_insert on public.so7ba_team_rules;
drop policy if exists so7ba_team_rules_update on public.so7ba_team_rules;
create policy so7ba_team_rules_read   on public.so7ba_team_rules for select to authenticated using (true);
create policy so7ba_team_rules_insert on public.so7ba_team_rules for insert to authenticated with check (true);
create policy so7ba_team_rules_update on public.so7ba_team_rules for update to authenticated using (true) with check (true);

drop policy if exists so7ba_targets_read on public.so7ba_weekly_targets;
drop policy if exists so7ba_targets_insert on public.so7ba_weekly_targets;
drop policy if exists so7ba_targets_update on public.so7ba_weekly_targets;
drop policy if exists so7ba_targets_delete on public.so7ba_weekly_targets;
create policy so7ba_targets_read   on public.so7ba_weekly_targets for select to authenticated using (true);
create policy so7ba_targets_insert on public.so7ba_weekly_targets for insert to authenticated with check (true);
create policy so7ba_targets_update on public.so7ba_weekly_targets for update to authenticated using (true) with check (true);
create policy so7ba_targets_delete on public.so7ba_weekly_targets for delete to authenticated using (true);

drop policy if exists so7ba_locks_read on public.so7ba_day_locks;
drop policy if exists so7ba_locks_insert on public.so7ba_day_locks;
drop policy if exists so7ba_locks_update on public.so7ba_day_locks;
create policy so7ba_locks_read   on public.so7ba_day_locks for select to authenticated using (true);
create policy so7ba_locks_insert on public.so7ba_day_locks for insert to authenticated with check (true);
create policy so7ba_locks_update on public.so7ba_day_locks for update to authenticated using (true) with check (true);

drop policy if exists so7ba_channels_read on public.so7ba_client_channels;
drop policy if exists so7ba_channels_insert on public.so7ba_client_channels;
drop policy if exists so7ba_channels_delete on public.so7ba_client_channels;
create policy so7ba_channels_read   on public.so7ba_client_channels for select to authenticated using (true);
create policy so7ba_channels_insert on public.so7ba_client_channels for insert to authenticated with check (true);
create policy so7ba_channels_delete on public.so7ba_client_channels for delete to authenticated using (true);

grant select, insert, update on public.so7ba_team_rules      to authenticated;
grant select, insert, update, delete on public.so7ba_weekly_targets  to authenticated;
grant select, insert, update on public.so7ba_day_locks       to authenticated;
grant select, insert, delete on public.so7ba_client_channels to authenticated;

-- 6) تجهيز التلاتة مرة واحدة (لو الجدول موجود)
do $$
begin
  if to_regclass('public.so7ba_members') is not null then
    begin
      execute $q$
        insert into public.so7ba_team_rules (member_id, active, can_lock, can_unlock, can_manage, grace)
        select m.id::text, true, true,
               (m.name in ('سيمو', 'مازن')),
               true,
               20
        from public.so7ba_members m
        on conflict (member_id) do nothing
      $q$;
    exception when others then
      raise notice 'seed skipped: %', sqlerrm;
    end;
  else
    raise notice 'so7ba_members not found - set the team from the app settings screen';
  end if;
end $$;

-- خلاص. افتح الموقع، ادخل بحسابك، وروح الإعدادات -> الفريق والصلاحيات.

-- ============================================================
--  v3: وقت تعديل التارجت + حجز العميل + إثبات الإرسال + الريل تايم
--  شغّل الجزء ده تاني على نفس الداتابيز. آمن لو اتشغل أكتر من مرة.
-- ============================================================

-- 7) وقت تعديل التارجت: إمتى الأسبوع الجديد يفتح للتعديل وإمتى يقفل
create table if not exists public.so7ba_week_window (
  id          smallint primary key default 1 check (id = 1),
  open_dow    smallint not null default 4 check (open_dow between 0 and 6),   -- 4 = الخميس
  open_hour   smallint not null default 3 check (open_hour between 0 and 23), -- 3 الفجر
  close_dow   smallint not null default 5 check (close_dow between 0 and 6),  -- 5 = الجمعة
  close_hour  smallint not null default 3 check (close_hour between 0 and 23),
  updated_at  timestamptz not null default now()
);
insert into public.so7ba_week_window (id) values (1) on conflict (id) do nothing;

-- 8) حجز العميل: أول واحد يفتح العميل بيبقى معاه
create table if not exists public.so7ba_client_claims (
  client_id  text primary key,
  member_id  text not null,
  claimed_at timestamptz not null default now()
);

-- 9) إثبات الإرسال: نص أو صورة، أو الاتنين
create table if not exists public.so7ba_send_proofs (
  id         uuid primary key default gen_random_uuid(),
  client_id  text not null,
  member_id  text not null,
  work_date  date not null,
  channel    text not null default '',
  note       text not null default '',
  image      text,
  created_at timestamptz not null default now()
);
create index if not exists so7ba_send_proofs_day_idx on public.so7ba_send_proofs (work_date, member_id);

alter table public.so7ba_week_window    enable row level security;
alter table public.so7ba_client_claims  enable row level security;
alter table public.so7ba_send_proofs    enable row level security;

drop policy if exists so7ba_window_read on public.so7ba_week_window;
drop policy if exists so7ba_window_write on public.so7ba_week_window;
create policy so7ba_window_read  on public.so7ba_week_window for select to authenticated using (true);
create policy so7ba_window_write on public.so7ba_week_window for all to authenticated using (true) with check (true);

drop policy if exists so7ba_claims_read on public.so7ba_client_claims;
drop policy if exists so7ba_claims_write on public.so7ba_client_claims;
create policy so7ba_claims_read  on public.so7ba_client_claims for select to authenticated using (true);
create policy so7ba_claims_write on public.so7ba_client_claims for all to authenticated using (true) with check (true);

drop policy if exists so7ba_proofs_read on public.so7ba_send_proofs;
drop policy if exists so7ba_proofs_write on public.so7ba_send_proofs;
create policy so7ba_proofs_read  on public.so7ba_send_proofs for select to authenticated using (true);
create policy so7ba_proofs_write on public.so7ba_send_proofs for all to authenticated using (true) with check (true);

grant select, insert, update on public.so7ba_week_window   to authenticated;
grant select, insert, update, delete on public.so7ba_client_claims to authenticated;
grant select, insert, update, delete on public.so7ba_send_proofs   to authenticated;

-- 9b) أجهزة التنبيهات (بتتستخدم لو شغّلت تنبيهات الموبايل)
create table if not exists public.so7ba_push_subs (
  endpoint   text primary key,
  member_id  text not null,
  p256dh     text not null default '',
  auth       text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.so7ba_push_subs enable row level security;
drop policy if exists so7ba_push_read on public.so7ba_push_subs;
drop policy if exists so7ba_push_write on public.so7ba_push_subs;
create policy so7ba_push_read  on public.so7ba_push_subs for select to authenticated using (true);
create policy so7ba_push_write on public.so7ba_push_subs for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.so7ba_push_subs to authenticated;

-- 10) الريل تايم: التعديل بيوصل لباقي الفريق في أقل من ثانية
do $$
declare
  t text;
begin
  foreach t in array array[
    'so7ba_team_rules','so7ba_weekly_targets','so7ba_day_locks','so7ba_client_channels',
    'so7ba_week_window','so7ba_client_claims','so7ba_send_proofs','so7ba_push_subs',
    'so7ba_clients','so7ba_review','so7ba_templates','so7ba_tasks','so7ba_work'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then
      null;   -- already in the publication, or the table does not exist
    end;
  end loop;
end $$;

-- خلاص. حدّث الصفحة: التارجت بقى ليه وقت تعديل، والعميل بيتحجز، والإرسال ليه إثبات.
