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
const state = {
  people: [], entries: [], index: new Map(), date: dates[0], mode: 'overview', filter: '',
  person: '', code: '', admin: '', invite: new URLSearchParams(location.hash.slice(1)).get('invite') || '',
  ready: false, live: false, snapshot: '',
};
let store, refreshTimer, toastTimer, subscription, refreshing = false, queued = false, resumeFocus;

const entryAt = (person, date, slot) => state.index.get(entryKey(person, date, slot));
const own = id => state.person === id && Boolean(state.code);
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
  if (!nameOf(state.person)) {
    state.person = '';
    state.code = '';
  }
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
    updateSnapshot(await store.snapshot(state.invite));
    connection(store.demo ? '本地示例' : state.live ? '实时同步' : '定时同步', state.live ? 'live' : '');
  } catch (error) {
    if (error.code === '42501') {
      state.ready = false;
      state.person = state.code = state.admin = state.snapshot = '';
      subscription?.();
      updateSnapshot({people: [], entries: []});
      render();
      askInvite(error.message);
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

async function connect(invite) {
  const data = await store.snapshot(invite);
  state.invite = invite;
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
  $('identity').innerHTML = option('', '选择你的姓名') +
    state.people.map(({id, name}) => option(id, name)).join('');
  $('identity').value = state.person;
  $('identity').disabled = !state.ready || !state.people.length;
  $('unlock').disabled = !state.ready || !state.people.length;
  $('unlock').textContent = state.code ? '锁定编辑' : '输入编辑码';
  $('batch').disabled = !state.ready || !state.code;
  $('export').disabled = !state.ready;
  $('manage').disabled = !state.ready;
  const custom = [...new Set(state.entries.filter(entry => entry.location === 'other').map(entry => entry.custom_location))]
    .sort((a, b) => a.localeCompare(b, 'zh'));
  const choices = [...presetCities.map(city => [city, locations[city]]), ...custom.map(city => ['other:' + city, city])];
  if (!choices.some(([value]) => value === state.filter)) state.filter = '';
  $('city').innerHTML = option('', '全部城市') + choices.map(([value, label]) => option(value, label)).join('');
  $('city').value = state.filter;
  $('schedule-info').textContent = `${state.people.length} 人 · 18 天 · 台湾时间` +
    (store?.demo ? ' · 示例修改在刷新后重置' : '');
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
      return `<td class="date-col ${festivals[date] ? 'holiday' : ''}"><div class="cell">${contents}</div></td>`;
    }).join('');
    return `<tr><th scope="row" class="person-col" title="${html(person.name)}"><span class="person-name">${html(person.name)}</span>
      ${own(person.id) ? '<span class="person-own">可编辑</span>' : ''}</th>${cells}</tr>`;
  }).join('');

  $('grid').innerHTML = `<caption class="sr-only">台湾旅行每日行程，行是人员，列是日期</caption>
    <thead><tr><th scope="col" class="person-col person-head">姓名</th>${head}</tr></thead>
    <tbody>${rows || `<tr><th scope="row" class="person-col">—</th><td colspan="18" class="empty-state">
    ${state.ready ? '还没有人员，请通过「人员管理」添加。' : '请打开旅行邀请链接，或 <button type="button" data-enter-invite disabled>输入邀请码</button>。'}</td></tr>`}</tbody>`;
  const inviteButton = $('grid').querySelector('[data-enter-invite]');
  if (inviteButton) inviteButton.disabled = !store || store.demo;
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

function askInvite(message = '') {
  openDialog('打开旅行行程', `<form class="modal-body"><label>旅行邀请码
    <input name="invite" required maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" autofocus></label>
    <p class="muted">使用朋友分享的邀请链接可直接打开行程。</p>
    <p class="form-error" data-error role="alert">${html(message)}</p>
    <div class="form-actions"><button type="submit" class="primary">打开行程</button></div></form>`);
  submit(async data => {
    const invite = standardCode(data.get('invite'));
    if (!validCode(invite)) throw new Error('请输入 32 位旅行邀请码');
    await connect(invite);
    history.replaceState(null, '', '#invite=' + invite);
    $('modal').close();
  });
}

function askCode() {
  if (!state.person) {
    $('identity').focus();
    toast('请先选择你的姓名');
    return;
  }
  if (store.demo) {
    state.code = 'demo';
    render();
    return;
  }
  const person = state.person;
  openDialog(`解锁 ${nameOf(person)} 的行程`, `<form class="modal-body"><label>个人编辑码
    <input name="code" type="password" maxlength="32" required autocomplete="off" autofocus></label>
    ${formError}${actions('解锁编辑')}</form>`);
  submit(async data => {
    const code = standardCode(data.get('code'));
    if (!validCode(code) || !await store.check(person, code)) throw new Error('编辑码不正确，请向组织者确认');
    state.code = code;
    $('modal').close();
    render();
  });
}

function viewEntry(person, day, slot) {
  const times = slot === 'all' ? slots : [slot];
  openDialog(`${nameOf(person)} · ${stamp(day)}`, `<div class="modal-body">
    ${times.map(time => {
      const entry = entryAt(person, day, time);
      return `<div><b>${slotLabels[time]}</b> · ${html(placeName(entry))}
        ${entry?.note ? `<div class="muted">${html(entry.note)}</div>` : ''}</div>`;
    }).join('')}
    <div class="form-actions"><button type="button" data-close>关闭</button>
      ${state.person === person ? '<button type="button" class="primary" id="view-unlock">输入编辑码</button>' : ''}</div></div>`);
  $('view-unlock')?.addEventListener('click', askCode);
}

function editEntry(person, day, time = 'all', batch = false) {
  if (!own(person)) return viewEntry(person, day, time);
  const dayEntries = slots.map(slot => entryAt(person, day, slot));
  const mixed = time === 'all' && !sameDay(dayEntries);
  const entry = batch || mixed ? null : entryAt(person, day, time === 'all' ? slots[0] : time);

  openDialog(batch ? '批量编辑行程' : '编辑行程', `<form class="modal-body">
    <p>${html(nameOf(person))}${batch ? '' : ' · ' + stamp(day)}</p>
    <div class="form-row" ${batch ? '' : 'hidden'}>
      <label>开始日期<select name="from">${dateOptions}</select></label>
      <label>结束日期<select name="to">${dateOptions}</select></label>
    </div>
    <label>时段<select name="slot">${['all', ...slots].map(slot => option(slot, slotLabels[slot])).join('')}</select></label>
    <label>地点<select name="location" required autofocus>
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
    const selected = slot.value === 'all' && !sameDay(dayEntries) ? null :
      entryAt(person, day, slot.value === 'all' ? slots[0] : slot.value);
    if (!batch) setFields(selected?.location || '', selected?.custom_location || '', selected?.note || '');
    updateScope();
  });
  place.addEventListener('change', updateScope);
  updateScope();

  submit(async form => {
    const location = form.get('location');
    const custom = location === 'other' ? form.get('custom').trim() : '';
    if (from.value > to.value) throw new Error('结束日期须在开始日期当天或之后');
    if (location === 'other' && !custom) throw new Error('请输入自定义地点');
    try {
      await store.save({
        person, code: state.code, from: from.value, to: to.value, slot: slot.value,
        location: location === 'clear' ? '' : location, custom, note: form.get('note').trim(),
      });
    } catch (error) {
      if (error.code === '42501') {
        state.code = '';
        render();
      }
      throw error;
    }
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
    if (!validCode(code) || !await store.check(null, code)) throw new Error('组织者码不正确');
    state.admin = code;
    manageList();
  });
}

function manageList() {
  openDialog('人员管理', `<div class="modal-body">
    <p class="muted">添加人员后，将新生成的编辑码单独发给该人员。</p>
    <label>选择人员<select id="manage-person">${state.people.map(person => option(person.id, person.name)).join('')}</select></label>
    <div class="form-actions">
      <button type="button" data-admin-action="rename">改名</button>
      <button type="button" data-admin-action="reset">重置编辑码</button>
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
  const label = {add: '添加人员', rename: '保存姓名', reset: '生成新编辑码', delete: '删除人员'}[action];
  const hasName = ['add', 'rename'].includes(action);
  const content = hasName ? `<label>姓名<input name="name" value="${html(action === 'rename' ? name : '')}" maxlength="24" required autofocus></label>` :
    `<p>${action === 'delete' ? `删除 ${html(name)} 及其全部行程？` : `为 ${html(name)} 重置编辑码？旧码将立即失效。`}</p>`;
  openDialog(label, `<form class="modal-body">${content}${formError}
    <div class="form-actions"><button type="button" id="manage-back">返回</button>
    <button class="${action === 'delete' ? 'danger' : 'primary'}" type="submit">${label}</button></div></form>`);
  $('manage-back').addEventListener('click', manageList);
  submit(async data => {
    const newName = data.get('name')?.trim();
    if (hasName && !newName) throw new Error('请输入姓名');
    let code;
    try {
      code = await store.manage(state.admin, action, action === 'add' ? '' : person, newName);
    } catch (error) {
      if (error.code === '42501') state.admin = '';
      throw error;
    }
    if (action === 'reset' && state.person === person) state.code = '';
    await refresh();
    if (!state.ready) return;
    if (!code) {
      toast(action === 'delete' ? '人员已删除' : '姓名已更新');
      return manageList();
    }
    openDialog('个人编辑码', `<div class="modal-body"><p>${html(newName || name)}</p>
      <code class="credential">${html(code)}</code><p class="muted">请复制后私下发给本人。关闭后可通过重置生成新码。</p>
      <div class="form-actions"><button type="button" id="credential-back">返回管理</button>
      <button type="button" class="primary" id="credential-copy">复制编辑码</button></div></div>`);
    $('credential-back').addEventListener('click', manageList);
    $('credential-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code); toast('已复制编辑码'); }
      catch { toast('请手动选择并复制编辑码'); }
    });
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
$('identity').addEventListener('change', event => {
  state.person = event.target.value;
  state.code = '';
  renderControls();
  renderGrid();
});
$('unlock').addEventListener('click', () => {
  if (state.code) {
    state.code = '';
    render();
  } else askCode();
});
$('batch').addEventListener('click', () => editEntry(state.person, state.date, 'all', true));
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
  const {edit, day, slot, summaryDay, enterInvite} = event.target.closest('button')?.dataset || {};
  if (enterInvite !== undefined) askInvite();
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

render();
try {
  store = await openStore();
  renderGrid();
  if (store.demo || validCode(state.invite)) {
    try { await connect(state.invite); }
    catch (error) {
      connection(error.code === '42501' ? '需要邀请' : '连接失败', 'error');
      askInvite(error.message);
    }
  } else {
    connection('需要邀请');
    askInvite();
  }
  setInterval(() => {
    if (!document.hidden) scheduleRefresh();
  }, 20000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleRefresh();
  });
  window.addEventListener('online', scheduleRefresh);
  window.addEventListener('offline', () => connection('已离线', 'error'));
} catch (error) {
  connection('连接失败', 'error');
  toast(error.message);
}
