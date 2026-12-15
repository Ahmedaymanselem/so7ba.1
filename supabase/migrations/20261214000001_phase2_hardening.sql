-- Phase 2 hardening (idempotent). Wrap P1 head as so7ba_action_p2_prev, add validated
-- actions for previously-direct tables, revoke direct writes, enrich snapshot.
begin;

-- ===== schema: email/custom-only clients, claim expiry, review index =====
alter table public.so7ba_clients add column if not exists has_custom_channel boolean not null default false;
alter table public.so7ba_clients drop constraint if exists so7ba_clients_check;
alter table public.so7ba_clients add constraint so7ba_clients_check
  check (phone <> '' or "telegramPhone" <> '' or telegram <> '' or instagram <> '' or email <> '' or snapchat <> '' or twitter_x <> '' or tiktok <> '' or facebook <> '' or has_custom_channel);
alter table public.so7ba_client_claims add column if not exists expires_at timestamptz;
update public.so7ba_client_claims set expires_at = claimed_at + interval '15 minutes'
  where expires_at is null;
alter table public.so7ba_client_claims alter column claimed_at set default now();
alter table public.so7ba_client_claims alter column expires_at set default now() + interval '15 minutes';
create index if not exists so7ba_claims_expiry_idx on public.so7ba_client_claims(expires_at);
create index if not exists so7ba_review_created_idx on public.so7ba_review(created_at desc);

-- channels: keep preset/custom validation at DB level
alter table public.so7ba_client_channels drop constraint if exists so7ba_client_channels_kind_check;
alter table public.so7ba_client_channels add constraint so7ba_client_channels_kind_check
  check (kind in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other')
    or (kind like 'custom:%' and length(kind) between 8 and 61));
alter table public.so7ba_client_channels drop constraint if exists so7ba_client_channels_value_check;
alter table public.so7ba_client_channels add constraint so7ba_client_channels_value_check
  check (length(btrim(value)) between 1 and 500);

-- weekly target guard: never mutate weekly_goal from daily_goal here (no target*cardinality fallback)
create or replace function public.so7ba_target_guard()
returns trigger language plpgsql set search_path = ''
as $$ begin
  if TG_OP = 'UPDATE' and old.target_locked then
    raise exception 'تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع.';
  end if;
  return new;
end $$;

-- ===== helper: live claim purge + validated channel predicate =====
create or replace function public.so7ba_valid_channel(wa text)
returns boolean language sql immutable set search_path = ''
as $$ select wa in ('whatsapp','telegram','instagram','snapchat','x','twitter_x','tiktok','facebook','email','phone','other')
           or (wa like 'custom:%' and length(wa) between 8 and 61) $$;

create or replace function public.so7ba_channel_kind_ok(wa text)
returns boolean language sql immutable set search_path = ''
as $$ select public.so7ba_valid_channel(wa) $$;

create or replace function public.so7ba_purge_expired_claims()
returns void language plpgsql security definer set search_path = ''
as $$ begin delete from public.so7ba_client_claims where expires_at is not null and expires_at <= now(); end $$;
revoke all on function public.so7ba_purge_expired_claims() from public, anon, authenticated;

-- ===== enhanced merge: email/notes/address + extra channels, strict conflict =====
create or replace function public.so7ba_merge_client(data jsonb, editing uuid default null)
returns text language plpgsql set search_path = ''
as $$
declare
  v_name text := left(coalesce(data->>'name',''),120);
  v_phone text := coalesce(data->>'phone','');
  v_tgphone text := coalesce(data->>'telegramPhone','');
  v_tg text := coalesce(data->>'telegram','');
  v_ig text := coalesce(data->>'instagram','');
  v_email text := lower(left(coalesce(data->>'email',''),500));
  v_notes text := left(coalesce(data->>'notes',''),2000);
  v_address text := left(coalesce(data->>'address',''),500);
  v_status text := coalesce(nullif(data->>'status',''),'new');
  v_snap text := left(coalesce(data->>'snapchat',''),120);
  v_x text := left(coalesce(data->>'twitter_x',data->>'x',''),120);
  v_tt text := left(coalesce(data->>'tiktok',''),120);
  v_fb text := left(coalesce(data->>'facebook',''),500);
  matches uuid[]; previous public.so7ba_clients%rowtype; ch jsonb; kind text; val text; mode text;
begin
  mode := case when editing is not null then 'updated' when coalesce(cardinality(matches),0)>0 then 'duplicate' else 'added' end;
  if v_phone='' and v_tgphone='' and v_tg='' and v_ig='' and v_email=''
     and not (data ? 'channels' and jsonb_array_length(coalesce(data->'channels','[]'::jsonb))>0)
     and not (data ? 'extra_channels' and jsonb_array_length(coalesce(data->'extra_channels','[]'::jsonb))>0) then
    raise exception 'أضف وسيلة تواصل واحدة على الأقل.';
  end if;
  if v_email<>'' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'صيغة الإيميل غير صالحة.'; end if;
  if v_status not in ('new','sent','replied','followup') then v_status:='new'; end if;
  select array_agg(c.id order by c.created_at,c.id) into matches from public.so7ba_clients c
   where (editing is null or c.id<>editing) and (
    (v_phone<>'' and v_phone in (c.phone,c."telegramPhone")) or
    (v_tgphone<>'' and v_tgphone in (c.phone,c."telegramPhone")) or
    (v_tg<>'' and c.telegram=v_tg) or (v_ig<>'' and c.instagram=v_ig) or
    (v_email<>'' and lower(c.email)=v_email));
  if editing is not null then
    if coalesce(cardinality(matches),0)>0 then return 'conflict'; end if;
    update public.so7ba_clients set name=v_name, phone=v_phone, "telegramPhone"=v_tgphone, telegram=v_tg,
      instagram=v_ig, email=v_email, notes=v_notes, address=v_address, snapchat=v_snap, twitter_x=v_x,
      tiktok=v_tt, facebook=v_fb,
      status = case when data ? 'status' then v_status else status end
    where id=editing and not archived;
    if not found then raise exception 'العميل غير موجود.'; end if;
    if data ? 'extra_channels' then delete from public.so7ba_client_channels where client_id=editing::text; end if;
  elsif coalesce(cardinality(matches),0)=0 then
    insert into public.so7ba_clients(name,phone,"telegramPhone",telegram,instagram,email,notes,address,snapchat,twitter_x,tiktok,facebook,status)
    values (v_name,v_phone,v_tgphone,v_tg,v_ig,v_email,v_notes,v_address,v_snap,v_x,v_tt,v_fb,v_status)
    returning id into editing; mode:='added';
  elsif coalesce(cardinality(matches),0)>1 then return 'conflict';
  else
    select * into previous from public.so7ba_clients where id=matches[1];
    if (previous.phone<>'' and v_phone<>'' and previous.phone<>v_phone)
      or (previous."telegramPhone"<>'' and v_tgphone<>'' and previous."telegramPhone"<>v_tgphone)
      or (previous.telegram<>'' and v_tg<>'' and previous.telegram<>v_tg)
      or (previous.instagram<>'' and v_ig<>'' and previous.instagram<>v_ig)
      or (previous.email<>'' and v_email<>'' and lower(previous.email)<>v_email) then return 'conflict'; end if;
    editing := previous.id; mode:='duplicate';
    update public.so7ba_clients c set
      name=coalesce(nullif(c.name,''),v_name), phone=coalesce(nullif(c.phone,''),v_phone),
      "telegramPhone"=coalesce(nullif(c."telegramPhone",''),v_tgphone),
      telegram=coalesce(nullif(c.telegram,''),v_tg), instagram=coalesce(nullif(c.instagram,''),v_ig),
      email=coalesce(nullif(c.email,''),v_email), notes=coalesce(nullif(c.notes,''),v_notes),
      address=coalesce(nullif(c.address,''),v_address),
      snapchat=coalesce(nullif(c.snapchat,''),v_snap), twitter_x=coalesce(nullif(c.twitter_x,''),v_x),
      tiktok=coalesce(nullif(c.tiktok,''),v_tt), facebook=coalesce(nullif(c.facebook,''),v_fb),
      status=case when c.status='new' then v_status else c.status end, archived=false
    where c.id=previous.id;
  end if;
  if editing is not null and ((data ? 'channels' and jsonb_array_length(coalesce(data->'channels','[]'::jsonb))>0)
     or (data ? 'extra_channels' and jsonb_array_length(coalesce(data->'extra_channels','[]'::jsonb))>0)) then
    update public.so7ba_clients set has_custom_channel=true where id=editing;
  end if;
  for ch in select value from jsonb_array_elements(coalesce(data->'channels','[]'::jsonb)) loop
    kind:=ch->>'kind'; val:=left(coalesce(ch->>'value',''),500);
    if kind is null or val='' or not public.so7ba_valid_channel(kind) then raise exception 'قناة غير صالحة.'; end if;
    insert into public.so7ba_client_channels(client_id,kind,value) values (editing::text,kind,val) on conflict do nothing;
  end loop;
  if data ? 'extra_channels' then
    for ch in select value from jsonb_array_elements(coalesce(data->'extra_channels','[]'::jsonb)) loop
      kind:=ch->>'kind'; val:=left(coalesce(ch->>'value',''),500);
      if kind is null or val='' or not public.so7ba_valid_channel(kind) then raise exception 'قناة غير صالحة.'; end if;
      insert into public.so7ba_client_channels(client_id,kind,value) values (editing::text,kind,val) on conflict do nothing;
    end loop;
  end if;
  return mode;
end $$;
revoke all on function public.so7ba_merge_client(jsonb,uuid) from public, anon, authenticated;


-- ===== wrap P1 router =====
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='so7ba_action')
     and not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='so7ba_action_p2_prev') then
    execute 'alter function public.so7ba_action(text,jsonb) rename to so7ba_action_p2_prev';
  end if;
end $$;
create or replace function public.so7ba_daily_target_leg(mid uuid, wk date)
returns int language sql stable set search_path = ''
as $$ select coalesce((select greatest(0,least(1000000,sum(amount))) from public.so7ba_weekly_targets where member_id=mid and week_start=wk),0) $$;
revoke all on function public.so7ba_daily_target_leg(uuid,date) from public, anon, authenticated;
create or replace function public.so7ba_member_daily_target(mid uuid, wk date)
returns int language sql stable set search_path = ''
as $$ select case when coalesce((select weekly_goal from public.so7ba_targets where member_id=mid and week_start=wk),0)>0
    then coalesce((select weekly_goal from public.so7ba_targets where member_id=mid and week_start=wk),0)
    else public.so7ba_daily_target_leg(mid,wk) end $$;
revoke all on function public.so7ba_member_daily_target(uuid,date) from public, anon, authenticated;
create or replace function public.so7ba_action(action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid(); today date := public.so7ba_business_date(); friday date := public.so7ba_friday(today);
  mid uuid; rid uuid; wa text; wk date; dow int; ch jsonb; kind text; val text; cnt int; done_cnt int; tgt int;
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام مساحة العمل.' using errcode='42501'; end if;
  perform public.so7ba_purge_expired_claims();
  if action = 'set_weekly_targets' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية لتعديل الأهداف.' using errcode='42501'; end if;
    if not public.so7ba_window_open() then raise exception 'انتهت فترة تعديل الأهداف لهذا الأسبوع.'; end if;
    wk := coalesce(nullif(p->>'week_start','')::date, friday);
    if wk <> friday then raise exception 'يمكن تعديل أهداف الأسبوع الحالي فقط.'; end if;
    mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
    if not exists (select 1 from public.so7ba_members where id=mid) then raise exception 'عضو الفريق غير موجود.'; end if;
    if exists (select 1 from public.so7ba_targets where member_id=mid and week_start=wk and target_locked) then
      raise exception 'تم قفل هدف هذا الأسبوع. التعديل متاح فقط في بداية الأسبوع.'; end if;
    delete from public.so7ba_weekly_targets where member_id=mid and week_start=wk;
    for ch in select value from jsonb_array_elements(coalesce(p->'rows','[]'::jsonb)) loop
      kind := coalesce(ch->>'kind','clients');
      if kind not in ('clients','frontend','backend','other') then raise exception 'نوع هدف غير صالح.'; end if;
      insert into public.so7ba_weekly_targets(member_id,week_start,kind,label,amount)
      values (mid,wk,kind,left(coalesce(ch->>'label',''),120),greatest(0,least(1000000,coalesce((ch->>'amount')::int,0))))
      on conflict (member_id,week_start,kind,label) do update set amount=excluded.amount, updated_at=now();
    end loop;
    return jsonb_build_object('ok',true);
  end if;

  if action = 'set_weekly_targets_all' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية لتعديل الأهداف.' using errcode='42501'; end if;
    if not public.so7ba_window_open() then raise exception 'انتهت فترة تعديل الأهداف لهذا الأسبوع.'; end if;
    wk := coalesce(nullif(p->>'week_start','')::date, friday);
    if wk <> friday then raise exception 'يمكن تعديل أهداف الأسبوع الحالي فقط.'; end if;
    for ch in select value from jsonb_array_elements(coalesce(p->'rows','[]'::jsonb)) loop
      mid := (ch->>'member_id')::uuid;
      if mid is null or not exists (select 1 from public.so7ba_members where id=mid) then raise exception 'عضو الفريق غير موجود.'; end if;
      if coalesce(ch->>'kind','clients') not in ('clients','frontend','backend','other') then raise exception 'نوع هدف غير صالح.'; end if;
    end loop;
    delete from public.so7ba_weekly_targets where week_start=wk;
    for ch in select value from jsonb_array_elements(coalesce(p->'rows','[]'::jsonb)) loop
      insert into public.so7ba_weekly_targets(member_id,week_start,kind,label,amount)
      values ((ch->>'member_id')::uuid,wk,coalesce(ch->>'kind','clients'),left(coalesce(ch->>'label',''),120),greatest(0,least(1000000,coalesce((ch->>'amount')::int,0))))
      on conflict (member_id,week_start,kind,label) do update set amount=excluded.amount, updated_at=now();
    end loop;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'set_team_rules' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
    for ch in select value from jsonb_array_elements(coalesce(p->'rows','[]'::jsonb)) loop
      mid := (ch->>'member_id')::uuid;
      if mid is null or not exists (select 1 from public.so7ba_members where id=mid) then raise exception 'عضو الفريق غير موجود.'; end if;
      insert into public.so7ba_team_rules(member_id,active,can_lock,can_unlock,can_manage,grace,updated_at)
      values (mid,coalesce((ch->>'active')::boolean,true),coalesce((ch->>'can_lock')::boolean,false),
        coalesce((ch->>'can_unlock')::boolean,false),coalesce((ch->>'can_manage')::boolean,false),
        greatest(0,least(100000,coalesce((ch->>'grace')::int,0))),now())
      on conflict (member_id) do update set active=excluded.active, can_lock=excluded.can_lock,
        can_unlock=excluded.can_unlock, can_manage=excluded.can_manage, grace=excluded.grace, updated_at=now();
    end loop;
    return jsonb_build_object('ok',true);
  end if;

  if action = 'lock_day' then
    mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
    if mid <> actor and not (public.so7ba_is_admin() or public.so7ba_can_lock()) then
      raise exception 'صلاحية غير كافية لقفل اليوم.' using errcode='42501'; end if;
    wk := coalesce(nullif(p->>'work_date','')::date, today);
    if wk <> today then raise exception 'قفل اليوم متاح لليوم الحالي فقط.'; end if;
    dow := extract(isodow from wk)::int % 7; -- Fri=5 in JS weekday index (Sun=0..Sat=6)? use Cairo dow below
    dow := (extract(dow from wk)::int % 7); -- postgres Sun=0
    -- Friday lock window: Thu 03:00 Cairo .. Fri 03:00 handled by so7ba_window_open; here allow only Thu/Fri lock
    if extract(isodow from wk) not in (4,5) then
      -- isodow Thu=4 Fri=5; other days cannot lock from today unless admin managing
      if not public.so7ba_is_admin() then raise exception 'قفل اليوم متاح الخميس والجمعة فقط.'; end if;
    end if;
    tgt := public.so7ba_member_daily_target(mid, public.so7ba_friday(wk));
    if tgt <= 0 then return jsonb_build_object('ok',false,'reason','no_target'); end if;
    select coalesce(sum(amount),0) into done_cnt from public.so7ba_work where actor_id=mid and work_date=wk;
    insert into public.so7ba_day_locks(member_id,work_date,done,target,locked_by,locked_at)
    values (mid::text,wk,greatest(0,done_cnt),tgt,actor::text,now())
    on conflict (member_id,work_date) do update set done=excluded.done,target=excluded.target,locked_by=excluded.locked_by,locked_at=now(),unlocked_by=null,unlocked_at=null;
    return jsonb_build_object('ok',true,'done',done_cnt,'target',tgt);
  end if;
  if action = 'unlock_day' then
    mid := coalesce(nullif(p->>'member_id','')::uuid, actor);
    if mid <> actor and not (public.so7ba_is_admin() or public.so7ba_can_unlock()) then
      raise exception 'صلاحية غير كافية لفتح قفل اليوم.' using errcode='42501'; end if;
    wk := coalesce(nullif(p->>'work_date','')::date, today);
    update public.so7ba_day_locks set unlocked_by=actor::text, unlocked_at=now()
    where member_id=mid::text and work_date=wk;
    if not found then raise exception 'قفل اليوم غير موجود.'; end if;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'claim_client' then
    if not public.so7ba_is_active() then raise exception 'هذا الحساب موقوف مؤقتًا.' using errcode='42501'; end if;
    rid := (p->>'client_id')::uuid;
    if rid is null or not exists (select 1 from public.so7ba_clients where id=rid and not archived) then raise exception 'العميل غير موجود.'; end if;
    perform pg_advisory_xact_lock(hashtext('claim:'||rid::text));
    if exists (select 1 from public.so7ba_client_claims where client_id=rid::text and member_id<>actor::text and expires_at>now()) then
      raise exception 'العميل محجوز حاليًا بواسطة زميل.'; end if;
    insert into public.so7ba_client_claims(client_id,member_id,claimed_at,expires_at)
    values (rid::text,actor::text,now(),now()+interval '15 minutes')
    on conflict (client_id) do update set member_id=excluded.member_id, claimed_at=now(), expires_at=now()+interval '15 minutes';
    return jsonb_build_object('ok',true,'expires_at',now()+interval '15 minutes');
  end if;
  if action = 'release_claim' then
    rid := (p->>'client_id')::uuid;
    delete from public.so7ba_client_claims where client_id=rid::text and member_id=actor::text;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'send_proof' then
    if not public.so7ba_is_active() then raise exception 'هذا الحساب موقوف مؤقتًا.' using errcode='42501'; end if;
    rid := (p->>'client_id')::uuid; wa := coalesce(nullif(p->>'channel',''),'whatsapp');
    if not public.so7ba_valid_channel(wa) then raise exception 'قناة غير صالحة.'; end if;
    if rid is null or not exists (select 1 from public.so7ba_clients where id=rid and not archived) then raise exception 'العميل غير موجود.'; end if;
    -- proof guard at 0: done must be >0 for this client/today/member (outreach work)
    select count(*) into cnt from public.so7ba_work where client_id=rid and actor_id=actor and kind='outreach' and work_date=today;
    if cnt = 0 then raise exception 'سجّل الإرسال الأول («تم») قبل إضافة الإثبات.'; end if;
    insert into public.so7ba_send_proofs(client_id,member_id,work_date,channel,note,image)
    values (rid::text,actor::text,today,wa,left(coalesce(p->>'note',''),500),nullif(p->>'image',''))
    returning id into rid;
    return jsonb_build_object('ok',true,'id',rid);
  end if;

  if action = 'set_client_channels' then
    rid := (p->>'client_id')::uuid;
    if rid is null or not exists (select 1 from public.so7ba_clients where id=rid and not archived) then raise exception 'العميل غير موجود.'; end if;
    if p ? 'replace' and coalesce((p->>'replace')::boolean,false) then
      delete from public.so7ba_client_channels where client_id=rid::text;
    end if;
    for ch in select value from jsonb_array_elements(coalesce(p->'rows','[]'::jsonb)) loop
      kind:=ch->>'kind'; val:=left(coalesce(ch->>'value',''),500);
      if kind is null or val='' or not public.so7ba_valid_channel(kind) then raise exception 'قناة غير صالحة.'; end if;
      insert into public.so7ba_client_channels(client_id,kind,value) values (rid::text,kind,val) on conflict do nothing;
    end loop;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'set_week_window' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
    insert into public.so7ba_week_window(id,open_dow,open_hour,close_dow,close_hour,updated_at)
    values (1,greatest(0,least(6,coalesce((p->>'open_dow')::int,4))),greatest(0,least(23,coalesce((p->>'open_hour')::int,3))),
      greatest(0,least(6,coalesce((p->>'close_dow')::int,5))),greatest(0,least(23,coalesce((p->>'close_hour')::int,3))),now())
    on conflict (id) do update set open_dow=excluded.open_dow,open_hour=excluded.open_hour,close_dow=excluded.close_dow,close_hour=excluded.close_hour,updated_at=now();
    return jsonb_build_object('ok',true);
  end if;
  if action = 'push_subscribe' then
    mid := actor; wa := left(coalesce(p->>'endpoint',''),2000);
    if wa='' then raise exception 'endpoint غير صالح.'; end if;
    insert into public.so7ba_push_subs(endpoint,member_id,p256dh,auth,updated_at)
    values (wa,mid::text,left(coalesce(p->>'p256dh',''),500),left(coalesce(p->>'auth',''),500),now())
    on conflict (endpoint) do update set member_id=excluded.member_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=now();
    return jsonb_build_object('ok',true);
  end if;
  if action = 'push_unsubscribe' then
    delete from public.so7ba_push_subs where endpoint=left(coalesce(p->>'endpoint',''),2000) and member_id=actor::text;
    return jsonb_build_object('ok',true);
  end if;
  if action = 'ops_save_state' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
    perform public.so7ba_ops_save(coalesce(p->'state','{}'::jsonb));
    return jsonb_build_object('ok',true);
  end if;
  if action = 'ops_splitter' then
    if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
    perform public.so7ba_ops_splitter(coalesce(p->'rows','[]'::jsonb), coalesce((p->>'total')::int,100));
    return jsonb_build_object('ok',true);
  end if;
  return public.so7ba_action_p2_prev(action, p);
end $$;
revoke all on function public.so7ba_action(text,jsonb) from public, anon;
grant execute on function public.so7ba_action(text,jsonb) to authenticated;
revoke all on function public.so7ba_action_p2_prev(text,jsonb) from public, anon, authenticated;


-- ===== ops persistence (real state tables already exist, 0 rows) =====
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
      insert into public.so7ba_duels(id,a_id,b_id,stake,status,winner_id,created_by,created_at)
      values (coalesce(nullif(r->>'id','')::uuid,gen_random_uuid()),nullif(r->>'a_id','')::uuid,nullif(r->>'b_id','')::uuid,
        greatest(0,least(1000000,coalesce((r->>'stake')::int,0))),coalesce(nullif(r->>'status',''), 'open'),
        nullif(r->>'winner_id','')::uuid,actor,coalesce(nullif(r->>'created_at','')::timestamptz,now()))
      on conflict (id) do update set a_id=excluded.a_id,b_id=excluded.b_id,stake=excluded.stake,status=excluded.status,winner_id=excluded.winner_id;
    end loop;
  end if;
  if state ? 'decisions' then
    for r in select value from jsonb_array_elements(coalesce(state->'decisions','[]'::jsonb)) loop
      insert into public.so7ba_decisions(id,title,body,created_by,created_at)
      values (coalesce(nullif(r->>'id','')::uuid,gen_random_uuid()),left(coalesce(r->>'title',''),200),left(coalesce(r->>'body',''),5000),actor,
        coalesce(nullif(r->>'created_at','')::timestamptz,now()))
      on conflict (id) do update set title=excluded.title,body=excluded.body;
    end loop;
  end if;
end $$;
revoke all on function public.so7ba_ops_save(jsonb) from public, anon, authenticated;
create or replace function public.so7ba_ops_splitter(rows jsonb, total int default 100)
returns void language plpgsql security definer set search_path = ''
as $$
declare r jsonb; s numeric := 0; actor uuid := auth.uid(); n numeric;
begin
  if not (public.so7ba_is_admin() or public.so7ba_can_manage()) then raise exception 'صلاحية غير كافية.' using errcode='42501'; end if;
  if total <= 0 then raise exception 'الإجمالي غير صالح.'; end if;
  for r in select value from jsonb_array_elements(coalesce(rows,'[]'::jsonb)) loop s := s + coalesce((r->>'share')::numeric,0); end loop;
  if abs(s - total) > 0.001 then raise exception 'مجموع الحصص يجب أن يساوي 100%%.'; end if;
  for r in select value from jsonb_array_elements(coalesce(rows,'[]'::jsonb)) loop
    insert into public.so7ba_finances(id,member_id,amount,note,created_by,created_at)
    values (gen_random_uuid(),nullif(r->>'member_id','')::uuid,
      round(total * coalesce((r->>'share')::numeric,0)/100.0)::int,
      left(coalesce(r->>'note','splitter'),500),actor,now());
  end loop;
end $$;
revoke all on function public.so7ba_ops_splitter(jsonb,int) from public, anon, authenticated;


-- ===== enriched snapshot: full history stats, due follow-ups, pending approvals, ops =====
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
      'redemptions',(select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc),'[]') from public.so7ba_store_redemptions s)
    )
  );
end $$;


-- ===== revoke direct writes on previously-scoped tables (keep SELECT) =====
do $$
declare t text; p record;
begin
  foreach t in array array['so7ba_weekly_targets','so7ba_day_locks','so7ba_client_claims','so7ba_send_proofs','so7ba_client_channels','so7ba_week_window','so7ba_push_subs'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname='public' and tablename=t and cmd<>'SELECT' loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke insert, update, delete on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists so7ba_team_select on public.%I', t);
    execute format('create policy so7ba_team_select on public.%I for select to authenticated using ((select public.so7ba_is_member()))', t);
  end loop;
end $$;
alter policy so7ba_channels_read on public.so7ba_client_channels using ((select public.so7ba_is_member()));
alter policy so7ba_claims_read on public.so7ba_client_claims using ((select public.so7ba_is_member()));
alter policy so7ba_locks_read on public.so7ba_day_locks using ((select public.so7ba_is_member()));
alter policy so7ba_push_read on public.so7ba_push_subs using ((select public.so7ba_is_member()));
alter policy so7ba_proofs_read on public.so7ba_send_proofs using ((select public.so7ba_is_member()));
alter policy so7ba_window_read on public.so7ba_week_window using ((select public.so7ba_is_member()));
alter policy so7ba_targets_read on public.so7ba_weekly_targets using ((select public.so7ba_is_member()));
notify pgrst, 'reload schema';
commit;

