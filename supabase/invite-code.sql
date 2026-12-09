-- Run as project owner. Re-running invalidates the previous invitation link.
with generated as materialized (
  select replace(gen_random_uuid()::text, '-', '') as code
), saved as (
  insert into trip_private.invite (singleton, code_hash)
  select true, sha256(convert_to(code, 'UTF8')) from generated
  on conflict (singleton) do update set code_hash = excluded.code_hash
  returning singleton
)
select code as invite_code from generated, saved;
