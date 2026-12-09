import { readFileSync } from 'node:fs';
import { dates, slots, locations } from '../web/model.mjs';

const filename = process.argv[2];
if (!filename) throw new Error('用法：node scripts/backup-to-sql.mjs <备份文件.json>');
const input = JSON.parse(readFileSync(filename, 'utf8'));
const ids = new Map();
const labels = new Map(Object.entries(locations).map(([key, value]) => [value, key]));
for (const [label, key] of [['臺北','taipei'], ['臺南','tainan'], ['臺中','taichung'], ['不確定','uncertain']]) labels.set(label, key);
const sql = value => "'" + value.replaceAll("'", "''") + "'";
const uniqueNames = new Set();

function row(personIndex, day, slot, location, custom, note) {
  if (!dates.includes(day) || !slots.includes(slot) || !Object.hasOwn(locations, location)
    || typeof custom !== 'string' || Array.from(custom).length > 40
    || (location === 'other' ? !custom.trim() : custom !== '')
    || typeof note !== 'string' || Array.from(note).length > 120) {
    throw new Error('备份含有无效时段、地点或备注。');
  }
  return `((select id from imported_people where ordering = ${personIndex}),${[day, slot, location, custom.trim(), note].map(sql).join(',')})`;
}

if (!Array.isArray(input.people)) throw new Error('备份缺少人员列表。');
const modern = input.version === 1 && Array.isArray(input.entries);
const entries = [];
const people = input.people.map((person, index) => {
  const name = person.name?.trim();
  if (!name || Array.from(name).length > 24 || uniqueNames.has(name.toLowerCase())) throw new Error('备份含有无效或重复姓名。');
  uniqueNames.add(name.toLowerCase());
  if (modern) {
    if (typeof person.id !== 'string' || ids.has(person.id)) throw new Error('备份含有无效或重复人员编号。');
    ids.set(person.id, index);
  } else {
    if (!person.days || Object.getPrototypeOf(person.days) !== Object.prototype) throw new Error('旧版备份缺少日期记录。');
    for (const [day, original] of Object.entries(person.days)) {
      if (typeof original !== 'string') throw new Error('旧版地点必须为文本。');
      const label = original.trim();
      if (!label) continue;
      const location = labels.get(label) ?? 'other';
      const custom = location === 'other' ? label : '';
      for (const slot of slots) entries.push(row(index, day, slot, location, custom, ''));
    }
  }
  return `(${index},${sql(name)})`;
});
if (modern) {
  for (const entry of input.entries) {
    const index = ids.get(entry.person_id);
    if (index === undefined) throw new Error('备份含有无法匹配人员的行程。');
    entries.push(row(index, entry.day, entry.slot, entry.location, entry.custom_location, entry.note));
  }
}

const insertPeople = people.length ? 'insert into imported_people (ordering,name) values\n' + people.join(',\n') + ';' : '';
const insertEntries = entries.length ? 'insert into public.trip_entries (person_id,day,slot,location,custom_location,note) values\n' + entries.join(',\n') + ';' : '';
process.stdout.write(`begin;
set local standard_conforming_strings = on;
lock table public.trip_people in exclusive mode;
do $$ begin
  if exists (select 1 from public.trip_people) then
    raise exception '导入只支持空行程表，现有数据未改动。';
  end if;
end $$;
create temporary table imported_people (
  ordering integer, name text, id uuid default gen_random_uuid(),
  code text default replace(gen_random_uuid()::text, '-', '')
) on commit drop;
${insertPeople}
insert into public.trip_people (id,name,created_at)
select id,name,now() + ordering * interval '1 millisecond' from imported_people order by ordering;
insert into trip_private.person_codes (person_id,code_hash)
select id,sha256(convert_to(code,'UTF8')) from imported_people;
${insertEntries}
select name, code as edit_code from imported_people order by ordering;
commit;
`);
