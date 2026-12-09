export const dates = Array.from({length: 18}, (_, index) =>
  new Date(Date.UTC(2026, 11, 20 + index)).toISOString().slice(0, 10));
export const slots = ['morning', 'afternoon', 'evening'];
export const slotLabels = { morning: '早上', afternoon: '中午／下午', evening: '晚上', all: '全天' };
export const slotShort = { morning: '早', afternoon: '中', evening: '晚' };
export const locations = {
  taipei: '台北', tainan: '台南', taichung: '台中', kaohsiung: '高雄',
  other: '其他地点', transit: '交通途中', uncertain: '尚未确定', abroad: '不在台湾',
};
export const festivals = {
  '2026-12-25': ['圣诞节', 'Christmas'],
  '2026-12-31': ['跨年夜', 'New Year’s Eve'],
};
export const presetCities = ['taipei', 'tainan', 'taichung', 'kaohsiung'];

export const entryKey = (person, date, slot) => `${person}/${date}/${slot}`;
export const placeName = entry => entry ? (entry.custom_location || locations[entry.location]) : '未填写';
export const formatDate = date => date.slice(5).split('-').map(Number).join('/');
export const weekday = date => '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
export const placeKey = entry => entry?.location === 'other' ? 'other:' + entry.custom_location : entry?.location;
export const isCity = entry => entry && (presetCities.includes(entry.location) || entry.location === 'other');

export function cityGroups(people, getEntry, date, slot, filter) {
  const groups = new Map();
  for (const person of people) {
    const entry = getEntry(person.id, date, slot);
    const key = placeKey(entry);
    if (!isCity(entry) || (filter && key !== filter)) continue;
    if (!groups.has(key)) groups.set(key, { key, label: placeName(entry), color: entry.location, people: [] });
    groups.get(key).people.push(person.name);
  }
  return [...groups.values()].sort((a, b) => b.people.length - a.people.length || a.label.localeCompare(b.label, 'zh'));
}

export function toCsv(people, entries) {
  const names = new Map(people.map(person => [person.id, person.name]));
  const quote = value => {
    const field = String(value ?? '');
    const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(field) ? "'" + field : field;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + [
    ['姓名', '日期', '时段', '地点', '备注'],
    ...entries.map(entry => [names.get(entry.person_id), entry.day, slotLabels[entry.slot], placeName(entry), entry.note]),
  ].map(row => row.map(quote).join(',')).join('\r\n');
}

export function demoSnapshot() {
  const people = ['小林', '阿晴', '宇哲', '小安', '嘉宁', '阿杰'].map((name, index) => ({ id: 'demo-' + index, name }));
  const plans = [
    ['taipei', 'taipei', 'taipei', 'taichung', 'taipei', 'taipei', 'taipei', 'taichung', 'taichung', 'tainan', 'tainan', 'taipei', 'taipei', 'taipei', 'abroad', 'abroad', 'abroad', 'abroad'],
    ['abroad', 'abroad', 'taipei', 'taipei', 'taipei', 'taipei', 'taipei', 'taipei', 'taichung', 'taichung', 'taipei', 'taipei', 'taipei', 'kaohsiung', 'kaohsiung'],
    ['tainan', 'tainan', 'tainan', 'kaohsiung', 'kaohsiung', 'taipei', 'taipei', 'taipei', 'taipei', 'taichung', 'taichung', 'taipei', 'taipei', 'taipei'],
    ['abroad', 'abroad', 'abroad', 'abroad', 'transit', 'taipei', 'taipei', 'tainan', 'tainan', 'tainan', 'kaohsiung', 'kaohsiung', 'taipei', 'taipei'],
    ['taipei', 'taipei', 'taichung', 'taichung', 'taichung', 'taichung', 'tainan', 'tainan', 'tainan', 'taipei', 'taipei', 'taipei', 'taipei', 'uncertain'],
    ['uncertain', 'uncertain', 'taipei', 'taipei', 'taipei', 'taipei', 'taichung', 'taichung', 'kaohsiung', 'kaohsiung', 'kaohsiung', 'taipei'],
  ];
  const entries = people.flatMap((person, personIndex) => plans[personIndex].flatMap((location, index) =>
    slots.map((slot, slotIndex) => ({
      person_id: person.id, day: dates[index], slot,
      location: personIndex === 0 && index === 3 && slotIndex === 0 ? 'transit' : location,
      custom_location: '',
      note: personIndex === 0 && index === 3 && slotIndex === 0 ? '09:30 高铁' : '',
    }))
  ));
  return { people, entries };
}
