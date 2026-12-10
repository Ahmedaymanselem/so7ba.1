begin;

create table if not exists public.so7ba_members (
  id uuid primary key references auth.users(id),
  name text not null unique check (name in ('سليمان','أحمد','مازن'))
);
create table if not exists public.so7ba_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null default '' check (length(name) <= 120),
  phone text not null default '' check (phone = '' or phone ~ '^[1-9][0-9]{6,14}$'),
  "telegramPhone" text not null default '' check ("telegramPhone" = '' or "telegramPhone" ~ '^[1-9][0-9]{6,14}$'),
  telegram text not null default '' check (telegram = '' or telegram ~ '^[a-z][a-z0-9_]{3,30}[a-z0-9]$'),
  instagram text not null default '' check (instagram = '' or instagram ~ '^[a-z0-9_.]{1,30}$'),
  status text not null default 'new' check (status in ('new','sent','replied','followup')),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  check (phone <> '' or "telegramPhone" <> '' or telegram <> '' or instagram <> '')
);
create index if not exists so7ba_client_phone on public.so7ba_clients(phone) where phone <> '';
create index if not exists so7ba_client_tgphone on public.so7ba_clients("telegramPhone") where "telegramPhone" <> '';
create index if not exists so7ba_client_tg on public.so7ba_clients(telegram) where telegram <> '';
create index if not exists so7ba_client_ig on public.so7ba_clients(instagram) where instagram <> '';
create table if not exists public.so7ba_review (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  row_no integer not null,
  raw text not null,
  client jsonb not null,
  issues jsonb not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists so7ba_review_open_row on public.so7ba_review
  (source,row_no,md5(raw),md5((client - 'id')::text)) where not resolved;
create table if not exists public.so7ba_templates (
  id text primary key,
  name text not null check (length(btrim(name)) between 1 and 80),
  body text not null check (length(btrim(body)) between 1 and 2500),
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.so7ba_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.so7ba_members(id),
  week_start date not null check (extract(isodow from week_start) = 5),
  kind text not null check (kind in ('outreach','manual')),
  title text not null check (length(btrim(title)) between 1 and 120),
  goal integer not null check (goal between 1 and 100000),
  days smallint[] not null check (cardinality(days) between 1 and 7 and
    array_position(days, null) is null and days <@ array[0,1,2,3,4,5,6]::smallint[])
);
create unique index if not exists so7ba_one_outreach_goal on public.so7ba_tasks(owner_id, week_start) where kind = 'outreach';
create unique index if not exists so7ba_one_manual_title on public.so7ba_tasks(owner_id, week_start, lower(title)) where kind = 'manual';
create table if not exists public.so7ba_work (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.so7ba_members(id),
  goal_owner_id uuid not null references public.so7ba_members(id),
  task_id uuid references public.so7ba_tasks(id),
  client_id uuid references public.so7ba_clients(id),
  work_date date not null,
  amount integer not null check (amount between 0 and 100000),
  kind text not null check (kind in ('outreach','manual')),
  channel text check (channel in ('whatsapp','telegram','instagram')),
  created_at timestamptz not null default now(),
  check ((kind = 'outreach' and client_id is not null and amount = 1 and channel is not null)
      or (kind = 'manual' and client_id is null and task_id is not null and channel is null))
);
create unique index if not exists so7ba_work_client_once on public.so7ba_work(client_id) where kind = 'outreach';
create unique index if not exists so7ba_work_manual_once on public.so7ba_work(actor_id, task_id, work_date) where kind = 'manual';
create index if not exists so7ba_work_date on public.so7ba_work(work_date);

create or replace function public.so7ba_is_member()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.so7ba_members where id = auth.uid()); $$;

do $$
declare t text;
begin
  foreach t in array array['so7ba_members','so7ba_clients','so7ba_review','so7ba_templates','so7ba_tasks','so7ba_work']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('drop policy if exists so7ba_team_select on public.%I',t);
    execute format('create policy so7ba_team_select on public.%I for select to authenticated using ((select public.so7ba_is_member()))',t);
    if t <> 'so7ba_members' and exists(select 1 from pg_publication where pubname = 'supabase_realtime')
      and not exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t)
    then execute format('alter publication supabase_realtime add table public.%I',t);
    end if;
  end loop;
end $$;

create or replace function public.so7ba_friday(day_date date)
returns date language sql immutable set search_path = ''
as $$ select day_date - ((extract(isodow from day_date)::integer + 2) % 7); $$;

create or replace function public.so7ba_queue_review(entry jsonb, issues jsonb)
returns void language sql set search_path = ''
as $$
  insert into public.so7ba_review(source,row_no,raw,client,issues)
  values (left(coalesce(entry->>'source','استيراد'),180),coalesce((entry->>'row')::integer,0),
    left(coalesce(entry->>'raw',''),700),coalesce(entry->'client','{}'),issues)
  on conflict do nothing
$$;

-- Caller serializes client writes with the workspace advisory lock.
create or replace function public.so7ba_merge_client(data jsonb, editing uuid default null)
returns text language plpgsql set search_path = ''
as $$
declare
  v_name text := coalesce(data->>'name','');
  v_phone text := coalesce(data->>'phone','');
  v_tg_phone text := coalesce(data->>'telegramPhone','');
  v_tg text := coalesce(data->>'telegram','');
  v_ig text := coalesce(data->>'instagram','');
  v_status text := coalesce(data->>'status','new');
  matches uuid[];
  previous public.so7ba_clients%rowtype;
begin
  if (v_phone = '' and v_tg_phone = '' and v_tg = '' and v_ig = '') then raise exception 'أضف وسيلة تواصل واحدة على الأقل.'; end if;
  select array_agg(c.id order by c.created_at,c.id) into matches from public.so7ba_clients c
  where (editing is null or c.id <> editing) and (
    (v_phone <> '' and v_phone in (c.phone,c."telegramPhone")) or
    (v_tg_phone <> '' and v_tg_phone in (c.phone,c."telegramPhone")) or
    (v_tg <> '' and c.telegram = v_tg) or (v_ig <> '' and c.instagram = v_ig));
  if editing is not null then
    if coalesce(cardinality(matches),0) > 0 then return 'conflict'; end if;
    update public.so7ba_clients set name = v_name, phone = v_phone, "telegramPhone" = v_tg_phone,
      telegram = v_tg, instagram = v_ig, status = case when data ? 'status' then v_status else status end
    where id = editing and not archived;
    if not found then raise exception 'العميل غير موجود.'; end if;
    return 'updated';
  end if;
  if coalesce(cardinality(matches),0) > 1 then return 'conflict'; end if;
  if coalesce(cardinality(matches),0) = 0 then
    insert into public.so7ba_clients(name,phone,"telegramPhone",telegram,instagram,status)
    values (v_name,v_phone,v_tg_phone,v_tg,v_ig,v_status);
    return 'added';
  end if;
  select * into previous from public.so7ba_clients where id = matches[1];
  if (previous.phone <> '' and v_phone <> '' and previous.phone <> v_phone)
    or (previous."telegramPhone" <> '' and v_tg_phone <> '' and previous."telegramPhone" <> v_tg_phone)
    or (previous.telegram <> '' and v_tg <> '' and previous.telegram <> v_tg)
    or (previous.instagram <> '' and v_ig <> '' and previous.instagram <> v_ig) then return 'conflict';
  end if;
  update public.so7ba_clients c set
    name = coalesce(nullif(c.name,''),v_name), phone = coalesce(nullif(c.phone,''),v_phone),
    "telegramPhone" = coalesce(nullif(c."telegramPhone",''),v_tg_phone), telegram = coalesce(nullif(c.telegram,''),v_tg),
    instagram = coalesce(nullif(c.instagram,''),v_ig),
    status = case when c.status = 'new' then v_status else c.status end, archived = false
  where c.id = previous.id;
  return 'duplicate';
end $$;

create or replace function public.so7ba_snapshot()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
declare friday date := public.so7ba_friday(today);
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام SO7BA.' using errcode='42501'; end if;
  return jsonb_build_object(
    'today',today,'week',friday,
    'members',(select coalesce(jsonb_agg(to_jsonb(m) order by array_position(array['سليمان','أحمد','مازن'],m.name)),'[]') from public.so7ba_members m),
    'clients',(select coalesce(jsonb_agg(to_jsonb(c) - 'archived' - 'created_at' order by c.created_at,c.id),'[]') from public.so7ba_clients c where not archived),
    'review',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'source',r.source,'row',r.row_no,'raw',r.raw,'client',r.client,'issues',r.issues) order by r.created_at,r.id),'[]') from public.so7ba_review r where not resolved),
    'templates',(select coalesce(jsonb_agg(to_jsonb(t) - 'archived' - 'created_at' order by t.created_at,t.id),'[]') from public.so7ba_templates t where not archived),
    'tasks',(select coalesce(jsonb_agg(to_jsonb(t) order by t.title,t.owner_id),'[]') from public.so7ba_tasks t where t.week_start between friday-7 and friday),
    'work',(select coalesce(jsonb_agg(to_jsonb(w) order by w.work_date,w.created_at),'[]') from public.so7ba_work w where w.work_date between friday-7 and today and w.amount > 0));
end $$;

create or replace function public.so7ba_action(action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Africa/Cairo')::date;
  friday date := public.so7ba_friday(today);
  rid uuid;
  owner_id_arg uuid;
  day_arg date;
  task_row public.so7ba_tasks%rowtype;
  entry jsonb;
  reply text;
  adds integer := 0;
  duplicates integer := 0;
  reviews integer := 0;
  affected integer := 0;
begin
  if not public.so7ba_is_member() then raise exception 'هذا الحساب غير مسموح له باستخدام SO7BA.' using errcode='42501'; end if;
  if action in ('import','edit_client','drop_client','review_fix','status','confirm_sent') then
    perform pg_advisory_xact_lock(702117);
  end if;
  case action
    when 'import' then
      if jsonb_array_length(p->'candidates') + jsonb_array_length(p->'review') > 5000 then raise exception 'الحد الأقصى 5000 صف.'; end if;
      for entry in select value from jsonb_array_elements(p->'candidates') loop
        reply := public.so7ba_merge_client(entry->'client');
        if reply = 'added' then adds := adds + 1;
        elsif reply = 'duplicate' then duplicates := duplicates + 1;
        else
          perform public.so7ba_queue_review(entry, jsonb_build_array('بيانات متعارضة مع عميل مسجل'));
          reviews := reviews + 1;
        end if;
      end loop;
      for entry in select value from jsonb_array_elements(p->'review') loop
        perform public.so7ba_queue_review(entry,entry->'issues');
        reviews := reviews + 1;
      end loop;
      return jsonb_build_object('added',adds,'duplicates',duplicates,'review',reviews);
    when 'migrate' then
      if jsonb_array_length(p->'templates') > 500 then raise exception 'الحد الأقصى 500 قالب في عملية النقل.'; end if;
      perform pg_advisory_xact_lock(702117);
      for entry in select value from jsonb_array_elements(p->'templates') loop
        insert into public.so7ba_templates(id,name,body)
        select 'legacy-' || md5((entry->>'name') || ':' || (entry->>'body')),entry->>'name',entry->>'body'
        where not exists(select 1 from public.so7ba_templates where name=entry->>'name' and body=entry->>'body')
        on conflict do nothing;
        if found then affected := affected + 1; end if;
      end loop;
      return public.so7ba_action('import',p) || jsonb_build_object('templates',affected);
    when 'edit_client' then
      if public.so7ba_merge_client(p->'client',(p->>'id')::uuid) = 'conflict' then
        raise exception 'هذا الرقم أو الحساب مرتبط بعميل آخر.';
      end if;
    when 'review_fix' then
      rid := (p->>'id')::uuid;
      if not exists(select 1 from public.so7ba_review where id=rid and not resolved) then raise exception 'تمت معالجة الصف.'; end if;
      if public.so7ba_merge_client(p->'client') = 'conflict' then raise exception 'الصف يتعارض مع عميل مسجل.'; end if;
      update public.so7ba_review set resolved=true where id=rid;
    when 'review_drop' then
      update public.so7ba_review set resolved=true where id=(p->>'id')::uuid;
    when 'drop_client' then
      update public.so7ba_clients set archived=true where id=(p->>'id')::uuid;
    when 'status' then
      update public.so7ba_clients set status=p->>'status' where id=(p->>'id')::uuid and not archived;
    when 'template' then
      insert into public.so7ba_templates(id,name,body)
        values (p->>'id',btrim(p->>'name'),btrim(p->>'body'))
      on conflict (id) do update set name=excluded.name,body=excluded.body,archived=false;
    when 'drop_template' then
      update public.so7ba_templates set archived=true where id=p->>'id';
    when 'task' then
      perform pg_advisory_xact_lock(702118);
      if nullif(p->>'id','') is null then
        insert into public.so7ba_tasks(owner_id,week_start,kind,title,goal,days)
        values ((p->>'owner_id')::uuid,friday,p->>'kind',btrim(p->>'title'),(p->>'goal')::int,
          array(select distinct value::smallint from jsonb_array_elements_text(p->'days') order by 1));
      else
        update public.so7ba_tasks set title=btrim(p->>'title'), goal=(p->>'goal')::int,
          days=array(select distinct value::smallint from jsonb_array_elements_text(p->'days') order by 1)
        where id=(p->>'id')::uuid and week_start=friday;
        if not found then raise exception 'يمكن تعديل مهام الأسبوع الحالي فقط.'; end if;
      end if;
    when 'copy_week' then
      perform pg_advisory_xact_lock(702118);
      insert into public.so7ba_tasks(owner_id,week_start,kind,title,goal,days)
      select owner_id,friday,kind,title,goal,days from public.so7ba_tasks where week_start=friday-7
      on conflict do nothing;
      get diagnostics affected=row_count;
      return jsonb_build_object('copied',affected);
    when 'manual' then
      select * into task_row from public.so7ba_tasks where id=(p->>'task_id')::uuid and kind='manual';
      if not found then raise exception 'اختر مهمة يدوية صالحة.'; end if;
      day_arg := (p->>'date')::date;
      if day_arg is null or task_row.week_start <> friday or day_arg not between friday and today then
        raise exception 'اختر يومًا بدأ بالفعل من الأسبوع الحالي.';
      end if;
      insert into public.so7ba_work(actor_id,goal_owner_id,task_id,work_date,amount,kind)
      values (actor,task_row.owner_id,task_row.id,day_arg,(p->>'amount')::int,'manual')
      on conflict (actor_id,task_id,work_date) where kind='manual' do update set amount=excluded.amount;
    when 'confirm_sent' then
      rid := (p->>'id')::uuid;
      owner_id_arg := coalesce(nullif(p->>'owner_id','')::uuid,actor);
      if not exists(select 1 from public.so7ba_clients where id=rid and not archived) then raise exception 'العميل غير موجود.'; end if;
      if p->>'channel' is null or p->>'channel' not in ('whatsapp','telegram','instagram') then raise exception 'قناة غير صالحة.'; end if;
      select * into task_row from public.so7ba_tasks where owner_id=owner_id_arg and week_start=friday and kind='outreach';
      if owner_id_arg <> actor and not found then raise exception 'زميلك ليس لديه مهمة تواصل في الأسبوع الحالي.'; end if;
      insert into public.so7ba_work(actor_id,goal_owner_id,task_id,client_id,work_date,amount,kind,channel)
      values (actor,owner_id_arg,task_row.id,rid,today,1,'outreach',p->>'channel')
      on conflict (client_id) where kind='outreach' do nothing;
      get diagnostics affected=row_count;
      if affected=1 then
        update public.so7ba_clients set status='sent' where id=rid and status in ('new','followup');
      end if;
      return jsonb_build_object('credited',affected=1);
    else raise exception 'عملية غير مدعومة.';
  end case;
  return jsonb_build_object('ok',true);
end $$;

revoke all on function public.so7ba_is_member(), public.so7ba_friday(date),
  public.so7ba_snapshot(), public.so7ba_action(text,jsonb), public.so7ba_merge_client(jsonb,uuid),
  public.so7ba_queue_review(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.so7ba_is_member(),public.so7ba_snapshot(),public.so7ba_action(text,jsonb) to authenticated;

insert into public.so7ba_templates(id,name,body) values
('welcome','ترحيب','أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. يسعدنا نساعدك في {الخدمة}. تحب تحكي لنا عن اللي محتاجه؟'),
('followup','متابعة','أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. بنتابع معك بخصوص {الخدمة}. هل عندك أي استفسار نقدر نساعدك فيه؟'),
('quote','عرض سعر','أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. ممكن تبعت لنا تفاصيل {الخدمة} علشان نجهّز لك عرض مناسب؟'),
('appointment','تأكيد ميعاد','أهلًا {اسم_العميل}، معك {اسم_الموظف} من SO7BA. هل ميعاد مناقشة {الخدمة} ما زال مناسبًا لك؟'),
('thanks','شكر','شكرًا يا {اسم_العميل} على تواصلك مع SO7BA. معك {اسم_الموظف}، وإحنا في خدمتك بخصوص {الخدمة}.')
on conflict (id) do nothing;
commit;
