-- Phase 2 forward fix: generic ops JSON blob (store/vault/teamTasks/pulse/statuses/flairs/pacer/focus/rewards).
-- The P2 migration (20261214000001) already applied and is never edited; this migration only ADDS behaviour.

begin;

create table if not exists public.so7ba_ops_state (
  id int primary key check (id = 1),
  state jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.so7ba_ops_state(id) values (1) on conflict do nothing;
alter table public.so7ba_ops_state enable row level security;
drop policy if exists so7ba_ops_state_read on public.so7ba_ops_state;
create policy so7ba_ops_state_read on public.so7ba_ops_state
  for select to authenticated using ((select public.so7ba_is_member()));
revoke insert, update, delete on public.so7ba_ops_state from public, anon, authenticated;
grant select on public.so7ba_ops_state to authenticated;

-- Extended ops_save: previous finances/duels/decisions logic PLUS generic blob merge.
create or replace function public.so7ba_ops_save(state jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare r jsonb; actor uuid := auth.uid();
begin
  if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
  if state ? 'finances' then
    for r in select value from jsonb_array_elements(coalesce(state->'finances','[]'::jsonb)) loop
      insert into public.so7ba_finances(id,member_id,amount,note,created_by,created_at)
      values (coalesce(nullif(r->>'id','')::uuid,gen_random_uuid()),nullif(r->>'member_id','')::uuid,
        greatest(0,least(100000000,coalesce((r->>'amount')::int,0))),left(coalesce(r->>'note',''),500),actor,
        coalesce(nullif(r->>'created_at','')::timestamptz,now()))
      on conflict (id) do update set amount=excluded.amount,note=excluded.note,member_id=excluded.member_id;
    end loop;
  end if;
  if state ? 'duels' then
    for r in select value from jsonb_array_elements(coalesce(state->'duels','[]'::jsonb)) loop
      insert into public.so7ba_duels(id,a_id,b_id,score,work_date,created_at)
      values (coalesce(nullif(r->>'id','')::uuid,gen_random_uuid()),coalesce(r->>'a_id',r->>'a',''),coalesce(r->>'b_id',r->>'b',''),
        greatest(0,least(1000000,coalesce((r->>'score')::int,0))),
        coalesce(nullif(r->>'work_date','')::date,nullif(r->>'date','')::date,public.so7ba_business_date()),
        coalesce(nullif(r->>'created_at','')::timestamptz,now()))
      on conflict (id) do update set a_id=excluded.a_id,b_id=excluded.b_id,score=excluded.score,work_date=excluded.work_date;
    end loop;
  end if;
  if state ? 'decisions' then
    for r in select value from jsonb_array_elements(coalesce(state->'decisions','[]'::jsonb)) loop
      insert into public.so7ba_decisions(id,text,decided_by,created_at)
      values (coalesce(nullif(r->>'id','')::uuid,gen_random_uuid()),left(coalesce(r->>'text',r->>'title',r->>'body',''),5000),
        left(coalesce(nullif(r->>'decided_by',''),actor::text),200),coalesce(nullif(r->>'created_at','')::timestamptz,now()))
      on conflict (id) do update set text=excluded.text;
    end loop;
  end if;
  -- generic blob keys persisted into singleton row (top-level merge, JS sends only changed keys)
  if exists (select 1 from jsonb_object_keys(state) k where k in ('store','vault','teamTasks','pulse','statuses','flairs','pacer','focus','rewards')) then
    insert into public.so7ba_ops_state(id,state,updated_by,updated_at)
    values (1, state - 'finances' - 'duels' - 'decisions', actor::text, now())
    on conflict (id) do update set
      state = public.so7ba_ops_state.state || (excluded.state - 'finances' - 'duels' - 'decisions'),
      updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;
revoke all on function public.so7ba_ops_save(jsonb) from public, anon, authenticated;

-- Snapshot: add generic ops blob without changing any existing key.
create or replace function public.so7ba_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare today date := public.so7ba_business_date(); friday date := public.so7ba_friday(today);
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
  perform public.so7ba_purge_expired_claims();
  return jsonb_build_object(
    'today', today, 'week', friday, 'lockoutEnabled', true,
    'members', (select coalesce(jsonb_agg(to_jsonb(m) order by m.name),'[]') from public.so7ba_members m),
    'clients', (select coalesce(jsonb_agg(to_jsonb(c)-'archived' order by c.created_at,c.id),'[]') from public.so7ba_clients c where not c.archived),
    'review', (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'source',r.source,'row',r.row_no,'raw',r.raw,'client',r.client,'issues',r.issues) order by r.created_at,r.id),'[]') from public.so7ba_review r where not r.resolved),
    'templates', (select coalesce(jsonb_agg(to_jsonb(t)-'archived'-'created_at' order by t.created_at,t.id),'[]') from public.so7ba_templates t where not t.archived),
    'tasks', (select coalesce(jsonb_agg(to_jsonb(t) order by t.title,t.owner_id),'[]') from public.so7ba_tasks t where t.week_start between friday-7 and friday),
    'targets', (select coalesce(jsonb_agg(to_jsonb(tg) order by tg.member_id),'[]') from public.so7ba_targets tg where tg.week_start between friday-7 and friday),
    'weekly_targets', (select coalesce(jsonb_agg(to_jsonb(wt) order by wt.member_id,wt.kind,wt.label),'[]') from public.so7ba_weekly_targets wt where wt.week_start=friday),
    'day_locks', (select coalesce(jsonb_agg(to_jsonb(dl) order by dl.work_date desc),'[]') from public.so7ba_day_locks dl where dl.work_date between friday-7 and today),
    'claims', (select coalesce(jsonb_agg(to_jsonb(cl) order by cl.claimed_at),'[]') from public.so7ba_client_claims cl where cl.expires_at>now()),
    'send_proofs', (select coalesce(jsonb_agg(to_jsonb(sp) order by sp.created_at desc),'[]') from public.so7ba_send_proofs sp where sp.work_date between friday and today),
    'channels', (select coalesce(jsonb_agg(to_jsonb(ch) order by ch.client_id,ch.created_at),'[]') from public.so7ba_client_channels ch),
    'week_window', (select coalesce(jsonb_agg(to_jsonb(ww)),'[]') from public.so7ba_week_window ww),
    'team_rules', (select coalesce(jsonb_agg(to_jsonb(tr) order by tr.member_id),'[]') from public.so7ba_team_rules tr),
    'achievements', (select coalesce(jsonb_agg(to_jsonb(a) order by a.earned_at desc),'[]') from public.so7ba_achievements a),
    'rewards', (select coalesce(jsonb_agg(to_jsonb(r) order by r.granted_at desc),'[]') from public.so7ba_rewards r),
    'work', (select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date,w.created_at),'[]') from public.so7ba_counted_work() w where w.work_date between friday-7 and today and w.amount>0),
    'work_all', (select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date desc,w.created_at desc),'[]') from public.so7ba_counted_work() w where w.amount>0),
    'followups_due', (select coalesce(jsonb_agg(to_jsonb(c) order by c.followup_due_at),'[]') from public.so7ba_clients c
      where not c.archived and c.status='sent' and c.followup_done_at is null and c.followup_due_at is not null and c.followup_due_at<=now()),
    'pending_mazen', (select coalesce(jsonb_agg(to_jsonb(c) order by c.sent_at),'[]') from public.so7ba_clients c
      where not c.archived and c.status='sent' and not c.mazen_approved),
    'ops', jsonb_build_object(
      'finances',(select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at desc),'[]') from public.so7ba_finances f),
      'duels',(select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc),'[]') from public.so7ba_duels d),
      'decisions',(select coalesce(jsonb_agg(to_jsonb(d) order by d.created_at desc),'[]') from public.so7ba_decisions d),
      'team_tasks',(select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date),'[]') from public.so7ba_team_tasks t),
      'redemptions',(select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc),'[]') from public.so7ba_store_redemptions s),
      'state', coalesce((select state from public.so7ba_ops_state where id=1),'{}'::jsonb)
    )
  );
end $$;
notify pgrst, 'reload schema';
commit;

