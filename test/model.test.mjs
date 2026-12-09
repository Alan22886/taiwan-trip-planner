import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityGroups, dates, festivals, toCsv, weekday } from '../web/model.mjs';

test('日期包含首尾，两个节日日期和星期正确', () => {
  assert.equal(dates.length, 18);
  assert.equal(dates.at(0), '2026-12-20');
  assert.equal(dates.at(-1), '2027-01-06');
  assert.deepEqual(Object.keys(festivals), ['2026-12-25', '2026-12-31']);
  assert.equal(weekday('2026-12-25'), '五');
  assert.equal(weekday('2026-12-31'), '四');
});

test('同城统计排除交通和待定，按不同自定义地点分组', () => {
  const people = ['台北甲', '台北乙', '花莲甲', '花莲乙', '宜兰', '交通', '待定']
    .map((name, index) => ({id: index, name}));
  const entries = [
    {location:'taipei'}, {location:'taipei'}, {location:'other',custom_location:'花莲'},
    {location:'other',custom_location:'花莲'}, {location:'other',custom_location:'宜兰'},
    {location:'transit'}, {location:'uncertain'},
  ];
  const groups = cityGroups(people, id => entries[id], dates[0], 'morning');
  assert.equal(groups.length, 3);
  assert.equal(groups.find(group => group.key === 'taipei').people.length, 2);
  assert.deepEqual(cityGroups(people, id => entries[id], dates[0], 'morning', 'other:花莲')[0].people, ['花莲甲', '花莲乙']);
});

test('CSV 保留文本并转义公式和引号', () => {
  const csv = toCsv([{id:'a', name:'=测试'}], [
    {person_id:'a', day:dates[0], slot:'morning', location:'taipei', note:'高铁 "A"'},
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=测试"'));
  assert.ok(csv.includes('"高铁 ""A"""'));
});
