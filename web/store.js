const KEY = 'sf-prep-progress';
export const isStatic = 'static' in document.documentElement.dataset;
export const state = { items: {}, days: {}, interview: null, sets: [] };

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const statusOf = q => state.items[q.id]?.status ?? 'unseen';

function readBrowser() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return { items: { ...saved?.items }, days: { ...saved?.days }, interview: saved?.interview ?? null, sets: saved?.sets ?? [] };
  } catch { return { items: {}, days: {}, interview: null, sets: [] }; }
}

const writeBrowser = data => localStorage.setItem(KEY, JSON.stringify(data));

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function saveInBrowser(id, change) {
  const data = readBrowser();
  const today = dayKey();
  const entry = Object.fromEntries(Object.entries({ ...data.items[id], ...change }).filter(([, v]) => v));
  if (change.status && entry.day !== today) {
    entry.day = today;
    data.days[today] = (data.days[today] ?? 0) + 1;
  }
  data.items[id] = entry;
  writeBrowser(data);
  return { entry, days: data.days };
}

export async function load() {
  const res = await fetch(isStatic ? 'data.json' : '/api/data');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  Object.assign(state, isStatic ? readBrowser() : data.state);
  return data;
}

export async function saveProgress(id, change) {
  const { entry, days } = isStatic ? saveInBrowser(id, change) : await post('/api/progress', { id, ...change });
  state.items[id] = entry;
  state.days = days;
}

export async function saveInterview(day) {
  if (isStatic) writeBrowser({ ...readBrowser(), interview: day });
  else await post('/api/interview', { interview: day });
  state.interview = day;
}

function saveSetInBrowser({ name, filters, remove }) {
  const data = readBrowser();
  const sets = data.sets.filter(s => s.name.toLowerCase() !== (remove ?? name).toLowerCase());
  if (!remove) sets.push({ name, filters });
  writeBrowser({ ...data, sets });
  return { sets };
}

export async function saveSet(change) {
  state.sets = (isStatic ? saveSetInBrowser(change) : await post('/api/sets', change)).sets;
}

export const saveError = e => {
  if (isStatic) return 'Not saved: this browser is blocking storage or has run out of space.';
  return e instanceof TypeError ? 'Not saved: the app has stopped. Start it again, then retry.' : `Not saved: ${e.message}`;
};

export function streak() {
  const day = new Date();
  if (!state.days[dayKey(day)]) day.setDate(day.getDate() - 1);
  let count = 0;
  while (state.days[dayKey(day)]) { count++; day.setDate(day.getDate() - 1); }
  return count;
}
