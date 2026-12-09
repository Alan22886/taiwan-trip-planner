import { dates, slots, demoSnapshot } from './model.mjs';

export async function openStore() {
  const response = await fetch('./config.json', {cache: 'no-store'});
  if (!response.ok) throw new Error('网页配置加载失败');
  const config = await response.json();
  return config ? cloudStore(config) : demoStore();
}

async function cloudStore({url, key}) {
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = './vendor/supabase.js';
    script.onload = resolve;
    script.onerror = () => reject(new Error('同步组件加载失败'));
    document.head.append(script);
  });
  const client = window.supabase.createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, options) => fetch(input, {...options, signal: AbortSignal.timeout(12000)}) },
  });

  async function rpc(name, args) {
    const {data, error} = await client.rpc('trip_' + name, args);
    if (error) {
      const message = {
        '42501': error.message, '23505': '这个姓名已存在', '23514': '请检查输入的长度和内容',
        'PGRST202': '数据库尚未完成初始化',
      }[error.code] ?? '请求失败，请检查连接或稍后重试';
      throw Object.assign(new Error(message), {code: error.code});
    }
    return data;
  }

  return {
    demo: false,
    snapshot: invite => rpc('snapshot', {p_invite: invite}),
    check: (person, code) => rpc('check_code', {p_person: person || null, p_code: code}),
    manage: (code, action, person, name) =>
      rpc('manage', {p_code: code, p_action: action, p_person: person || null, p_name: name || null}),
    save: ({person, code, from, to, slot, location, custom, note}) => rpc('save', {
      p_person: person, p_code: code, p_from: from, p_to: to, p_slot: slot,
      p_location: location || null, p_custom: custom, p_note: note,
    }),
    subscribe(change, status) {
      const channel = client.channel('taiwan-trip-updates')
        .on('postgres_changes', {event: 'UPDATE', schema: 'public', table: 'trip_revision'}, change)
        .subscribe(state => status(state === 'SUBSCRIBED'));
      return () => client.removeChannel(channel);
    },
  };
}

function demoStore() {
  const data = demoSnapshot();
  return {
    demo: true,
    snapshot: async () => structuredClone(data),
    check: async () => true,
    subscribe: () => () => {},
    async manage(_code, action, id, name) {
      if (name && data.people.some(person => person.id !== id && person.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('这个姓名已存在');
      }
      if (action === 'add') data.people.push({id: crypto.randomUUID(), name});
      if (action === 'rename') data.people.find(person => person.id === id).name = name;
      if (action === 'delete') {
        data.people = data.people.filter(person => person.id !== id);
        data.entries = data.entries.filter(entry => entry.person_id !== id);
      }
      return ['add', 'reset'].includes(action) ? '示例模式可直接解锁' : null;
    },
    async save({person, from, to, slot, location, custom, note}) {
      const activeSlots = slot === 'all' ? slots : [slot];
      data.entries = data.entries.filter(entry =>
        entry.person_id !== person || entry.day < from || entry.day > to || !activeSlots.includes(entry.slot));
      if (location) {
        for (const day of dates.filter(day => day >= from && day <= to)) {
          for (const time of activeSlots) {
            data.entries.push({person_id: person, day, slot: time, location, custom_location: custom, note});
          }
        }
      }
    },
  };
}
