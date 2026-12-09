-- Upgrade an existing trip database. The share link, organizer secret, and trip records are retained.
begin;

create or replace function trip_private.require_link(p_link text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not coalesce(
    p_link ~ '^[0-9a-f]{32}$' and
    (select code_hash from trip_private.invite where singleton) = sha256(convert_to(p_link, 'UTF8')),
    false
  ) then
    raise exception using errcode = '42501', message = '行程分享链接已失效';
  end if;
end;
$$;

create or replace function public.trip_snapshot(p_invite text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform trip_private.require_link(p_invite);
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at, id)
                        from public.trip_people), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(to_jsonb(entry) order by person_id, day, slot)
                         from public.trip_entries as entry), '[]'::jsonb)
  );
end;
$$;

create or replace function public.trip_check_organizer(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_code ~ '^[0-9a-f]{32}$' and
    (select code_hash from trip_private.organizer where singleton) = sha256(convert_to(p_code, 'UTF8')),
    false
  );
$$;

create or replace function public.trip_manage(p_code text, p_action text, p_person uuid, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from trip_private.organizer where singleton for update;
  if not public.trip_check_organizer(p_code) then
    raise exception using errcode = '42501', message = '组织者码错误';
  end if;

  if p_action = 'add' then
    insert into public.trip_people (name) values (trim(p_name));
  elsif p_action = 'rename' then
    update public.trip_people set name = trim(p_name) where id = p_person;
    if not found then raise exception '人员不存在'; end if;
  elsif p_action = 'delete' then
    delete from public.trip_people where id = p_person;
    if not found then raise exception '人员不存在'; end if;
  else
    raise exception '无效的人员管理操作';
  end if;
  return null;
end;
$$;

create or replace function public.trip_save_shared(
  p_person uuid, p_link text, p_from date, p_to date, p_slot text,
  p_location text, p_custom text, p_note text
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  changed integer;
begin
  perform trip_private.require_link(p_link);
  perform 1 from public.trip_people where id = p_person for update;
  if not found then
    raise exception using errcode = 'P0002', message = '此人员已从行程移除';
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

revoke all on function trip_private.require_link(text) from public, anon, authenticated;
revoke all on function public.trip_snapshot(text) from public, anon, authenticated;
revoke all on function public.trip_check_organizer(text) from public, anon, authenticated;
revoke all on function public.trip_manage(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.trip_save_shared(uuid, text, date, date, text, text, text, text) from public, anon, authenticated;
grant execute on function public.trip_snapshot(text) to anon, authenticated;
grant execute on function public.trip_check_organizer(text) to anon, authenticated;
grant execute on function public.trip_manage(text, text, uuid, text) to anon, authenticated;
grant execute on function public.trip_save_shared(uuid, text, date, date, text, text, text, text) to anon, authenticated;

drop function if exists public.trip_save(uuid, text, date, date, text, text, text, text);
drop function if exists public.trip_check_code(uuid, text);

notify pgrst, 'reload schema';
commit;
