begin;
create schema if not exists trip_private;
revoke all on schema trip_private from public, anon, authenticated;

create table public.trip_people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = trim(name) and char_length(name) between 1 and 24),
  created_at timestamptz not null default now()
);
create unique index trip_people_name_key on public.trip_people (lower(name));

create table public.trip_entries (
  person_id uuid not null references public.trip_people(id) on delete cascade,
  day date not null check (day between date '2026-12-20' and date '2027-01-06'),
  slot text not null check (slot in ('morning', 'afternoon', 'evening')),
  location text not null check (location in
    ('taipei', 'tainan', 'taichung', 'kaohsiung', 'other', 'transit', 'uncertain', 'abroad')),
  custom_location text not null default '' check (
    custom_location = trim(custom_location) and (
      (location = 'other' and char_length(custom_location) between 1 and 40)
      or (location <> 'other' and custom_location = '')
    )
  ),
  note text not null default '' check (char_length(note) <= 120),
  primary key (person_id, day, slot)
);

create table trip_private.person_codes (
  person_id uuid primary key references public.trip_people(id) on delete cascade,
  code_hash bytea not null
);
create table trip_private.organizer (
  singleton boolean primary key default true check (singleton),
  code_hash bytea not null
);
create table trip_private.invite (
  singleton boolean primary key default true check (singleton),
  code_hash bytea not null
);
revoke all on all tables in schema trip_private from public, anon, authenticated;

alter table public.trip_people enable row level security;
alter table public.trip_entries enable row level security;
revoke all on public.trip_people, public.trip_entries from public, anon, authenticated;

create function public.trip_snapshot(p_invite text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(
    p_invite ~ '^[0-9a-f]{32}$' and
    (select code_hash from trip_private.invite where singleton) = sha256(convert_to(p_invite, 'UTF8')),
    false
  ) then
    raise exception using errcode = '42501', message = '旅行邀请码错误';
  end if;
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at, id)
                        from public.trip_people), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(to_jsonb(entry) order by person_id, day, slot)
                         from public.trip_entries as entry), '[]'::jsonb)
  );
end;
$$;

create function public.trip_check_code(p_person uuid, p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_code ~ '^[0-9a-f]{32}$' and
    case when p_person is null then
      (select code_hash from trip_private.organizer where singleton)
    else
      (select code_hash from trip_private.person_codes where person_id = p_person)
    end = sha256(convert_to(p_code, 'UTF8')),
    false
  );
$$;

create function public.trip_manage(p_code text, p_action text, p_person uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  edit_code text;
  member_id uuid := p_person;
begin
  perform 1 from trip_private.organizer where singleton for update;
  if not public.trip_check_code(null, p_code) then
    raise exception using errcode = '42501', message = '组织者码错误';
  end if;

  if p_action = 'add' then
    insert into public.trip_people (name) values (trim(p_name)) returning id into member_id;
  elsif p_action = 'rename' then
    update public.trip_people set name = trim(p_name) where id = member_id;
    if not found then raise exception '人员不存在'; end if;
  elsif p_action = 'delete' then
    delete from public.trip_people where id = member_id;
    if not found then raise exception '人员不存在'; end if;
  elsif p_action = 'reset' then
    perform 1 from public.trip_people where id = member_id for update;
    if not found then raise exception '人员不存在'; end if;
  else
    raise exception '无效的人员管理操作';
  end if;

  if p_action in ('add', 'reset') then
    edit_code := replace(gen_random_uuid()::text, '-', '');
    insert into trip_private.person_codes (person_id, code_hash)
    values (member_id, sha256(convert_to(edit_code, 'UTF8')))
    on conflict (person_id) do update set code_hash = excluded.code_hash;
  end if;
  return edit_code;
end;
$$;

create function public.trip_save(
  p_person uuid, p_code text, p_from date, p_to date, p_slot text,
  p_location text, p_custom text, p_note text
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  changed integer;
begin
  perform 1 from public.trip_people where id = p_person for update;
  if not found or not public.trip_check_code(p_person, p_code) then
    raise exception using errcode = '42501', message = '个人编辑码错误或已重置';
  end if;
  if p_from is null or p_to is null or p_from < date '2026-12-20' or p_to > date '2027-01-06'
    or p_from > p_to or p_slot is null or p_slot not in ('all', 'morning', 'afternoon', 'evening') then
    raise exception '日期范围或时段无效';
  end if;

  if p_location is null then
    delete from public.trip_entries
    where person_id = p_person and day between p_from and p_to
      and (p_slot = 'all' or slot = p_slot);
  else
    insert into public.trip_entries (person_id, day, slot, location, custom_location, note)
    select p_person, p_from + days.i, times.slot, p_location,
           coalesce(trim(p_custom), ''), coalesce(trim(p_note), '')
    from generate_series(0, p_to - p_from) as days(i)
    cross join unnest(array['morning', 'afternoon', 'evening']) as times(slot)
    where p_slot = 'all' or times.slot = p_slot
    on conflict (person_id, day, slot) do update
      set location = excluded.location, custom_location = excluded.custom_location, note = excluded.note;
  end if;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke all on function public.trip_snapshot(text) from public, anon, authenticated;
revoke all on function public.trip_check_code(uuid, text) from public, anon, authenticated;
revoke all on function public.trip_manage(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.trip_save(uuid, text, date, date, text, text, text, text) from public, anon, authenticated;
grant execute on function public.trip_snapshot(text) to anon, authenticated;
grant execute on function public.trip_check_code(uuid, text) to anon, authenticated;
grant execute on function public.trip_manage(text, text, uuid, text) to anon, authenticated;
grant execute on function public.trip_save(uuid, text, date, date, text, text, text, text) to anon, authenticated;

create table public.trip_revision (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0
);
insert into public.trip_revision default values;
alter table public.trip_revision enable row level security;
revoke all on public.trip_revision from public, anon, authenticated;
grant select on public.trip_revision to anon, authenticated;
create policy trip_read_revision on public.trip_revision for select to anon, authenticated using (true);
alter publication supabase_realtime add table public.trip_revision;

create function trip_private.signal_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.trip_revision set revision = revision + 1 where singleton;
  return null;
end;
$$;
revoke all on function trip_private.signal_change() from public, anon, authenticated;
create trigger trip_people_changed after insert or update or delete on public.trip_people
for each statement execute function trip_private.signal_change();
create trigger trip_entries_changed after insert or update or delete on public.trip_entries
for each statement execute function trip_private.signal_change();
commit;
