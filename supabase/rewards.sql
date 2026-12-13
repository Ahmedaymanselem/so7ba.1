-- SO7BA Team Rewards — apply LAST in Supabase SQL Editor (idempotent, safe to re-run).
-- Adds only: so7ba_rewards table + 'rewards' key in so7ba_snapshot() +
-- grant_reward / delete_reward branches in the so7ba_action router (via wrapper).
begin;

create table if not exists public.so7ba_rewards (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.so7ba_members(id) on delete cascade,
  kind text not null check (kind in ('badge','gift','appreciation','speed_bonus','certificate')),
  title text not null check (length(btrim(title)) between 1 and 120),
  note text not null default '' check (length(note) <= 500),
  points integer not null default 0 check (points between 0 and 100000),
  granted_by uuid references public.so7ba_members(id),
  granted_at timestamptz not null default now()
);
create index if not exists so7ba_rewards_member_idx
  on public.so7ba_rewards(member_id, granted_at desc);

do $$
begin
  execute 'alter table public.so7ba_rewards enable row level security';
  execute 'revoke all on public.so7ba_rewards from public, anon, authenticated';
  execute 'grant select on public.so7ba_rewards to authenticated';
  execute 'drop policy if exists so7ba_team_select on public.so7ba_rewards';
  execute 'create policy so7ba_team_select on public.so7ba_rewards for select to authenticated using ((select public.so7ba_is_member()))';
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'so7ba_rewards') then
    execute 'alter publication supabase_realtime add table public.so7ba_rewards';
  end if;
end $$;

-- Snapshot gains a 'rewards' key (identical to schema.sql version + rewards).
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
    'rewards',(select coalesce(jsonb_agg(to_jsonb(r) order by r.granted_at desc),'[]') from public.so7ba_rewards r),
    'work',(select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date,w.created_at),'[]') from public.so7ba_counted_work() w where w.work_date between friday-7 and today and w.amount > 0));
end $$;
-- Wrap the current router: grant_reward / delete_reward handled here,
-- everything else delegates to the previous router (re-run safe).
do $$
begin
  if exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'so7ba_action')
     and not exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'so7ba_action_prev') then
    execute 'alter function public.so7ba_action(text,jsonb) rename to so7ba_action_prev';
  end if;
end $$;

create or replace function public.so7ba_action(action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  mid uuid;
  rid uuid;
begin
  if action = 'grant_reward' then
    if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
    mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
    if not exists(select 1 from public.so7ba_members where id = mid) then raise exception 'عضو الفريق غير موجود.'; end if;
    if coalesce(p->>'kind','badge') not in ('badge','gift','appreciation','speed_bonus','certificate') then
      raise exception 'نوع مكافأة غير صالح.';
    end if;
    insert into public.so7ba_rewards(member_id,kind,title,note,points,granted_by)
    values (mid, coalesce(p->>'kind','badge'), left(btrim(coalesce(p->>'title','')),120),
      left(coalesce(p->>'note',''),500), greatest(0, least(100000, coalesce((p->>'points')::int,0))), actor)
    returning id into rid;
    return jsonb_build_object('ok',true,'id',rid);
  elsif action = 'delete_reward' then
    if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
    delete from public.so7ba_rewards where id = (p->>'id')::uuid;
    if not found then raise exception 'المكافأة غير موجودة.'; end if;
    return jsonb_build_object('ok',true);
  end if;
  return public.so7ba_action_prev(action, p);
end $$;

revoke all on function public.so7ba_action(text,jsonb) from public, anon;
grant execute on function public.so7ba_action(text,jsonb) to authenticated;

commit;
-- Fields: id - member_id - kind (badge/gift/appreciation/speed_bonus/certificate)
--         title - note - points - granted_by - granted_at