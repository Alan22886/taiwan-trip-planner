-- Run in the SQL editor as project owner. Re-running rotates the organizer code.
-- Save the returned one-time display privately, then close the editor result.
with generated as materialized (
  select replace(gen_random_uuid()::text, '-', '') as code
), saved as (
  insert into trip_private.organizer (singleton, code_hash)
  select true, sha256(convert_to(code, 'UTF8')) from generated
  on conflict (singleton) do update set code_hash = excluded.code_hash
  returning singleton
)
select code as organizer_code from generated, saved;
