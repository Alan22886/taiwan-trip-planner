import { openStore } from './api.mjs';
import {
  dates, slots, slotLabels, slotShort, locations, festivals, presetCities, entryKey,
  placeName, placeKey, cityGroups, formatDate, weekday, toCsv,
} from './model.mjs';

const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const option = (value, label) => `<option value="${html(value)}">${html(label)}</option>`;
const dateOptions = dates.map(date => option(date, `${formatDate(date)} 周${weekday(date)}`)).join('');
const english = {morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening'};
const linkToken = new URLSearchParams(location.hash.slice(1)).get('invite') || '';
window.addEventListener('hashchange', () => location.reload());
const state = {
  people: [], entries: [], index: new Map(), date: dates[0], mode: 'overview', filter: '',
  admin: '', emptyMessage: '正在载入行程…',
  ready: false, live: false, snapshot: '',
};
let store, refreshTimer, toastTimer, subscription, refreshing = false, queued = false, resumeFocus;

const entryAt = (person, date, slot) => state.index.get(entryKey(person, date, slot));
const nameOf = id => state.people.find(person => person.id === id)?.name;
const standardCode = code => code.trim().toLowerCase();
const validCode = code => /^[0-9a-f]{32}$/.test(code);
const stamp = date => `${formatDate(date)} 周${weekday(date)}`;

function connection(message, status = '') {
  if ($('connection').textContent !== message) $('connection').textContent = message;
  $('connection').dataset.status = status;
}

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3600);
}

function updateSnapshot(data) {
  const fingerprint = JSON.stringify(data);
  if (fingerprint === state.snapshot) return;
  state.snapshot = fingerprint;
  state.people = data.people;
  state.entries = data.entries;
  state.index = new Map(data.entries.map(entry => [entryKey(entry.person_id, entry.day, entry.slot), entry]));
  render();
}

async function refresh() {
  if (!state.ready) return;
  if (refreshing) {
    queued = true;
    return;
  }
  refreshing = true;
  try {
    updateSnapshot(await store.snapshot(linkToken));
    connection(store.demo ? '本地示例' : state.live ? '实时同步' : '定时同步', state.live ? 'live' : '');
  } catch (error) {
    if (error.code === '42501') {
      state.ready = false;
      state.admin = state.snapshot = '';
      subscription?.();
      if ($('modal').open) $('modal').close();
      setLoadError('链接已失效', '请打开同行者发给你的最新行程链接。');
      updateSnapshot({people: [], entries: []});
    } else {
      connection('连接异常 · 将重试', 'error');
    }
  } finally {
    refreshing = false;
    if (queued) {
      queued = false;
      scheduleRefresh();
    }
  }
}

function scheduleRefresh() {
  if (!state.ready || refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    void refresh();
  }, 180);
}

async function connect() {
  const data = await store.snapshot(linkToken);
  state.ready = true;
  state.live = false;
  state.snapshot = '';
  updateSnapshot(data);
  if (store.demo) {
    connection('本地示例');
    return;
  }
  connection('定时同步');
  subscription?.();
  subscription = store.subscribe(scheduleRefresh, live => {
    state.live = live;
    if (live) scheduleRefresh();
    else if (state.ready) connection('定时同步');
  });
}

function renderControls() {
  $('batch').disabled = !state.ready || !state.people.length;
  $('export').disabled = !state.ready;
  $('manage').disabled = !state.ready;
  const custom = [...new Set(state.entries.filter(entry => entry.location === 'other').map(entry => entry.custom_location))]
    .sort((a, b) => a.localeCompare(b, 'zh'));
  const choices = [...presetCities.map(city => [city, locations[city]]), ...custom.map(city => ['other:' + city, city])];
  if (!choices.some(([value]) => value === state.filter)) state.filter = '';
  $('city').innerHTML = option('', '全部城市') + choices.map(([value, label]) => option(value, label)).join('');
  $('city').value = state.filter;
  $('schedule-info').textContent = `${state.people.length} 人 · 18 天 · 台湾时间` +
    (store?.demo ? ' · 示例修改在刷新后重置' : state.people.length ? ' · 点格子编辑' : '');
}

function pill(person, date, slot, entry, showSlot) {
  const label = placeName(entry);
  const title = [nameOf(person), stamp(date), slotLabels[slot], label, entry?.note].filter(Boolean).join(' · ');
  const tag = showSlot ? `<span class="slot-tag">${slotShort[slot]}</span>` : '';
  const note = entry?.note ? '<span aria-hidden="true" class="place-note">·</span>' : '';
  const filtered = state.filter && placeKey(entry) !== state.filter ? ' filtered' : '';
  return `<button type="button" class="place${filtered}" data-color="${entry?.location || 'empty'}" data-edit="${html(person)}" data-day="${date}" data-slot="${slot}" title="${html(title)}" aria-label="${html(title)}">${tag}<span class="place-label">${html(label)}</span>${note}</button>`;
}

function sameDay(entries) {
  return entries.every(entry =>
    placeKey(entry) === placeKey(entries[0]) && entry?.note === entries[0]?.note);
}

function renderGrid() {
  const current = document.activeElement;
  const focus = $('grid').contains(current) ? {...current.dataset} : null;
  const head = dates.map(date => {
    const festival = festivals[date];
    return `<th scope="col" class="date-col ${festival ? 'holiday' : ''}">
      <button type="button" data-summary-day="${date}" ${state.date === date ? 'aria-current="date"' : ''}>
      <span class="date-number">${formatDate(date)}</span><span class="weekday">周${weekday(date)}</span>
      ${festival ? `<span class="festival">${festival[0]}<small lang="en">${festival[1]}</small></span>` : ''}
      </button></th>`;
  }).join('');
  const rows = state.people.map(person => {
    const cells = dates.map(date => {
      const entries = slots.map(slot => entryAt(person.id, date, slot));
      const single = state.mode === 'overview' && sameDay(entries);
      const contents = single ? pill(person.id, date, 'all', entries[0], false) :
        slots.map((slot, index) => pill(person.id, date, slot, entries[index], true)).join('');
      return `<td data-day-cell class="date-col ${festivals[date] ? 'holiday' : ''}"><div class="cell">${contents}</div></td>`;
    }).join('');
    return `<tr><th scope="row" class="person-col" title="${html(person.name)}"><span class="person-name">${html(person.name)}</span></th>${cells}</tr>`;
  }).join('');

  $('grid').innerHTML = `<caption class="sr-only">台湾旅行每日行程，行是人员，列是日期</caption>
    <thead><tr><th scope="col" class="person-col person-head">姓名</th>${head}</tr></thead>
    <tbody>${rows || `<tr><th scope="row" class="person-col">—</th><td colspan="18" class="empty-state">
    ${state.ready ? '还没有人员，请通过「人员管理」添加。' : html(state.emptyMessage)}</td></tr>`}</tbody>`;
  if (focus) {
    if (focus.summaryDay) $('grid').querySelector(`[data-summary-day="${focus.summaryDay}"]`)?.focus({preventScroll: true});
    else if (focus.edit) {
      [...$('grid').querySelectorAll('[data-edit]')].find(button =>
        button.dataset.edit === focus.edit && button.dataset.day === focus.day && button.dataset.slot === focus.slot)
        ?.focus({preventScroll: true});
    }
  }
}

function renderSummary() {
  $('summary-date').value = state.date;
  document.querySelectorAll('[data-festival]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.festival === state.date);
  });
  $('summary-slots').innerHTML = slots.map(slot => {
    const groups = cityGroups(state.people, entryAt, state.date, slot, state.filter);
    return `<article class="summary-card"><h3>${slotLabels[slot]} <small lang="en">${english[slot]}</small></h3>
      ${groups.map(group => `<div class="group" data-color="${group.color}"><b>${html(group.label)}</b>${group.people.length} 人
        <div>${html(group.people.join('、'))}</div></div>`).join('') || '<p>暂无同城记录</p>'}</article>`;
  }).join('');
  const overlapDays = dates.flatMap(date => {
    const matches = slots.flatMap(slot => cityGroups(state.people, entryAt, date, slot, state.filter)
      .filter(group => group.people.length >= 2)
      .map(group => `${slotShort[slot]} ${group.label} ${group.people.length} 人`));
    return matches.length ? [`<button type="button" data-match-day="${date}"><b>${stamp(date)}</b> · ${html(matches.join(' / '))}</button>`] : [];
  });
  $('overlap-count').textContent = `${overlapDays.length} 天`;
  $('overlap-days').innerHTML = `<div class="list">${overlapDays.join('') || '<div>暂无至少两人同城的时段</div>'}</div>`;

  const missing = state.people.flatMap(person => {
    let unfilled = 0;
    let uncertain = 0;
    for (const date of dates) {
      for (const slot of slots) {
        const entry = entryAt(person.id, date, slot);
        if (!entry) unfilled++;
        else if (entry.location === 'uncertain') uncertain++;
      }
    }
    if (!unfilled && !uncertain) return [];
    return [`<div>${html(person.name)} · ${[
      unfilled && `${unfilled} 个时段未填`, uncertain && `${uncertain} 个时段待定`,
    ].filter(Boolean).join(' · ')}</div>`];
  });
  $('missing-count').textContent = `${missing.length} 人`;
  $('missing-people').innerHTML = `<div class="list">${missing.join('') || '<div>暂无未填或待定记录</div>'}</div>`;
}

function render() {
  renderControls();
  renderGrid();
  renderSummary();
}

function selectDate(date, moveGrid = false) {
  if (!dates.includes(date)) return;
  state.date = date;
  $('grid').querySelectorAll('[data-summary-day]').forEach(button => {
    if (button.dataset.summaryDay === date) button.setAttribute('aria-current', 'date');
    else button.removeAttribute('aria-current');
  });
  renderSummary();
  if (moveGrid) {
    const frame = $('grid-frame');
    const header = $('grid').querySelector(`[data-summary-day="${date}"]`);
    const nameWidth = $('grid').querySelector('.person-head').offsetWidth;
    frame.scrollTo({left: frame.scrollLeft + header.getBoundingClientRect().left - frame.getBoundingClientRect().left - nameWidth - 1});
  }
}

function openDialog(title, body) {
  const dialog = $('modal');
  if (!dialog.open) resumeFocus = document.activeElement;
  $('modal-content').innerHTML = `<div class="modal-head"><h2 id="modal-title">${html(title)}</h2>
    <button type="button" data-close aria-label="关闭">×</button></div>${body}`;
  if (!dialog.open) dialog.showModal();
  (dialog.querySelector('[autofocus]') || dialog.querySelector('[data-close]')).focus();
}

const actions = (label, danger = false) =>
  `<div class="form-actions"><button type="button" data-close>取消</button><button class="${danger ? 'danger' : 'primary'}" type="submit">${label}</button></div>`;
const formError = '<p class="form-error" data-error role="alert"></p>';

function submit(handler) {
  const form = $('modal').querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.getAttribute('aria-busy') === 'true') return;
    form.setAttribute('aria-busy', 'true');
    form.querySelector('[data-error]').textContent = '';
    const buttons = $('modal').querySelectorAll('button');
    buttons.forEach(button => { button.disabled = true; });
    try {
      await handler(new FormData(form));
    } catch (error) {
      form.querySelector('[data-error]').textContent = error.message;
    } finally {
      form.removeAttribute('aria-busy');
      buttons.forEach(button => { button.disabled = false; });
    }
  });
}

function editEntry(person, day, time = 'all', batch = false) {
  if (!state.ready) return;
  const dayEntries = slots.map(slot => entryAt(person, day, slot));
  const mixed = time === 'all' && !sameDay(dayEntries);
  const entry = batch || mixed ? null : entryAt(person, day, time === 'all' ? slots[0] : time);

  openDialog(batch ? '批量编辑行程' : '编辑行程', `<form class="modal-body">
    ${batch
      ? `<label>人员<select name="person" required autofocus>${option('', '选择人员')}
          ${state.people.map(member => option(member.id, member.name)).join('')}</select></label>`
      : `<p>${html(nameOf(person))} · ${stamp(day)}</p>`}
    <div class="form-row" ${batch ? '' : 'hidden'}>
      <label>开始日期<select name="from">${dateOptions}</select></label>
      <label>结束日期<select name="to">${dateOptions}</select></label>
    </div>
    <label>时段<select name="slot">${['all', ...slots].map(slot => option(slot, slotLabels[slot])).join('')}</select></label>
    <label>地点<select name="location" required ${batch ? '' : 'autofocus'}>
      ${option('', '选择地点')}${Object.entries(locations).map(([key, label]) => option(key, label)).join('')}
      ${option('clear', '清除行程')}
    </select></label>
    <label id="custom-field" hidden>自定义地点<input name="custom" maxlength="40" placeholder="例如 花莲"></label>
    <label id="note-field">简短备注<textarea name="note" maxlength="120" placeholder="航班时间、活动或住宿"></textarea></label>
    <p class="muted" id="edit-scope"></p>
    ${formError}${actions('保存')}</form>`);
  const {from, to, slot, location: place, custom, note} = $('modal').querySelector('form').elements;
  from.value = to.value = day;
  slot.value = time;
  const setFields = (placeValue, customValue, noteValue) => {
    place.value = placeValue;
    custom.value = customValue;
    note.value = noteValue;
  };
  setFields(entry?.location || '', entry?.custom_location || '', entry?.note || '');
  function updateScope() {
    const days = dates.indexOf(to.value) - dates.indexOf(from.value) + 1;
    const allDayMixed = !batch && slot.value === 'all' && !sameDay(dayEntries);
    $('edit-scope').textContent = days < 1 ? '结束日期须在开始日期当天或之后。' :
      `将${place.value === 'clear' ? '清除' : '覆盖'} ${days} 天、${days * (slot.value === 'all' ? 3 : 1)} 个时段。` +
      (allDayMixed ? ' 这一天已有不同的分时安排。' : '');
    $('custom-field').hidden = place.value !== 'other';
    $('note-field').hidden = place.value === 'clear';
    custom.required = place.value === 'other';
  }
  from.addEventListener('change', () => {
    if (from.value > to.value) to.value = from.value;
    updateScope();
  });
  to.addEventListener('change', updateScope);
  slot.addEventListener('change', () => {
    if (!batch) {
      const selected = slot.value === 'all' && !sameDay(dayEntries) ? null :
        entryAt(person, day, slot.value === 'all' ? slots[0] : slot.value);
      setFields(selected?.location || '', selected?.custom_location || '', selected?.note || '');
    }
    updateScope();
  });
  place.addEventListener('change', updateScope);
  updateScope();

  submit(async form => {
    const location = form.get('location');
    const custom = location === 'other' ? form.get('custom').trim() : '';
    if (from.value > to.value) throw new Error('结束日期须在开始日期当天或之后');
    if (location === 'other' && !custom) throw new Error('请输入自定义地点');
    const target = batch ? form.get('person') : person;
    if (!nameOf(target)) throw new Error('请选择仍在行程表中的人员');
    await store.save({
      person: target, linkToken, from: from.value, to: to.value, slot: slot.value,
      location: location === 'clear' ? '' : location, custom, note: form.get('note').trim(),
    });
    $('modal').close();
    toast(location === 'clear' ? '行程已清除' : '行程已保存');
    await refresh();
  });
}

function manage() {
  if (store.demo) state.admin = 'demo';
  if (state.admin) return manageList();
  openDialog('人员管理', `<form class="modal-body"><label>组织者码
    <input name="admin" type="password" maxlength="32" autocomplete="off" required autofocus></label>
    ${formError}${actions('进入管理')}</form>`);
  submit(async data => {
    const code = standardCode(data.get('admin'));
    if (!validCode(code) || !await store.checkOrganizer(code)) throw new Error('组织者码不正确');
    state.admin = code;
    manageList();
  });
}

function manageList() {
  openDialog('人员管理', `<div class="modal-body">
    <label>选择人员<select id="manage-person">${state.people.map(person => option(person.id, person.name)).join('')}</select></label>
    <div class="form-actions">
      <button type="button" data-admin-action="rename">改名</button>
      <button type="button" data-admin-action="delete" class="danger">删除</button>
      <button type="button" data-admin-action="add" class="primary">添加人员</button>
    </div></div>`);
  $('modal').querySelectorAll('[data-admin-action]').forEach(button => {
    button.disabled = button.dataset.adminAction !== 'add' && !state.people.length;
    button.addEventListener('click', () => manageAction(button.dataset.adminAction, $('manage-person').value));
  });
}

function manageAction(action, person) {
  const name = nameOf(person);
  const label = {add: '添加人员', rename: '保存姓名', delete: '删除人员'}[action];
  const hasName = ['add', 'rename'].includes(action);
  const content = hasName ? `<label>姓名<input name="name" value="${html(action === 'rename' ? name : '')}" maxlength="24" required autofocus></label>` :
    `<p>删除 ${html(name)} 及其全部行程？</p>`;
  openDialog(label, `<form class="modal-body">${content}${formError}
    <div class="form-actions"><button type="button" id="manage-back">返回</button>
    <button class="${action === 'delete' ? 'danger' : 'primary'}" type="submit">${label}</button></div></form>`);
  $('manage-back').addEventListener('click', manageList);
  submit(async data => {
    const newName = data.get('name')?.trim();
    if (hasName && !newName) throw new Error('请输入姓名');
    try {
      await store.manage(state.admin, action, action === 'add' ? '' : person, newName);
    } catch (error) {
      if (error.code === '42501') state.admin = '';
      throw error;
    }
    await refresh();
    if (!state.ready) return;
    toast({add: '人员已添加', rename: '姓名已更新', delete: '人员已删除'}[action]);
    manageList();
  });
}

function download(name, data, type) {
  const objectUrl = URL.createObjectURL(new Blob([data], {type}));
  const link = Object.assign(document.createElement('a'), {href: objectUrl, download: name});
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

$('summary-date').innerHTML = dateOptions;
$('legend').innerHTML = [...Object.entries(locations), ['empty', '未填写']].map(([value, label]) =>
  `<span class="place" data-color="${value}">${label}</span>`).join('');
$('modal').addEventListener('click', event => {
  if (event.target.closest('[data-close]')) $('modal').close();
});
$('modal').addEventListener('cancel', event => {
  if ($('modal').querySelector('[aria-busy="true"]')) event.preventDefault();
});
$('modal').addEventListener('close', () => resumeFocus?.focus({preventScroll: true}));
$('batch').addEventListener('click', () => editEntry(null, state.date, 'all', true));
$('manage').addEventListener('click', manage);
$('city').addEventListener('change', event => {
  state.filter = event.target.value;
  renderGrid();
  renderSummary();
});
$('view-toggle').addEventListener('click', event => {
  const mode = event.target.dataset.mode;
  if (!mode) return;
  state.mode = mode;
  document.querySelectorAll('[data-mode]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.mode === mode);
  });
  renderGrid();
});
$('grid').addEventListener('click', event => {
  const button = event.target.closest('button') ||
    event.target.closest('[data-day-cell]')?.querySelector('[data-slot="all"]');
  const {edit, day, slot, summaryDay} = button?.dataset || {};
  if (summaryDay) {
    selectDate(summaryDay);
    $('summary-title').scrollIntoView({block: 'nearest'});
  }
  if (edit) {
    selectDate(day);
    editEntry(edit, day, slot);
  }
});
$('summary-date').addEventListener('change', event => selectDate(event.target.value, true));
document.querySelectorAll('[data-festival]').forEach(button =>
  button.addEventListener('click', () => selectDate(button.dataset.festival, true)));
$('overlap-days').addEventListener('click', event => {
  const button = event.target.closest('[data-match-day]');
  if (button) selectDate(button.dataset.matchDay, true);
});
$('prev').addEventListener('click', () => $('grid-frame').scrollBy({left: -$('grid-frame').clientWidth / 1.5}));
$('next').addEventListener('click', () => $('grid-frame').scrollBy({left: $('grid-frame').clientWidth / 1.5}));
$('export').addEventListener('click', () => {
  openDialog('导出行程', `<div class="modal-body"><p class="muted">JSON 包含所有人员和行程，可用于恢复。CSV 可用电子表格打开。</p>
    <div class="form-actions"><button type="button" id="csv">下载 CSV</button>
    <button type="button" id="json" class="primary">下载 JSON 备份</button></div></div>`);
  $('csv').addEventListener('click', () => download('taiwan-trip.csv', toCsv(state.people, state.entries), 'text/csv;charset=utf-8'));
  $('json').addEventListener('click', () => download('taiwan-trip-backup.json', JSON.stringify({
    version: 1, exported_at: new Date().toISOString(), people: state.people, entries: state.entries,
  }, null, 2), 'application/json'));
});

function setLoadError(status, message) {
  state.emptyMessage = message;
  connection(status, 'error');
  renderGrid();
}

render();
try {
  store = await openStore();
  if (store.demo || validCode(linkToken)) {
    await connect();
    setInterval(() => {
      if (!document.hidden) scheduleRefresh();
    }, 20000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) scheduleRefresh();
    });
    window.addEventListener('online', scheduleRefresh);
    window.addEventListener('offline', () => connection('已离线', 'error'));
  } else {
    setLoadError('请使用分享链接', '打开同行者发给你的完整行程链接，即可直接查看和编辑。');
  }
} catch (error) {
  if (error.code === '42501') {
    setLoadError('链接已失效', '请打开同行者发给你的最新行程链接。');
  } else {
    setLoadError('连接失败', '行程加载失败，请刷新重试。');
    toast(error.message);
  }
}
