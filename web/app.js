import { esc, image, markdown, slug } from './markdown.js';
import { isStatic, state, statusOf, dayKey, load, saveProgress, saveInterview, saveSet, saveError, streak } from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const db = { clouds: [], levels: [], roles: [], questions: [], guides: [], errors: [] };
const byId = new Map();
const FILTERS = ['cloud', 'topic', 'level', 'role', 'type', 'status', 'origin', 'q'];
const STATUS = { unseen: 'Not marked', review: 'Review later', mastered: 'Mastered' };
const ORIGIN = { doc: 'Original', ai: 'Added by AI', corrected: 'Corrected' };
const PAGE = 15;

let session = null;
let list = null;

const nameOf = (kind, id) => db[kind].find(x => x.id === id)?.name ?? id;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const say = text => { $('#live').textContent = text; };
const pref = (key, value) => {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(`sf-prep-${key}`));
    localStorage.setItem(`sf-prep-${key}`, JSON.stringify(value));
  } catch { return null; }
};
const newSeed = () => 1 + Math.floor(Math.random() * 1e6);

/* routing */

function route() {
  const [page, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  return { page, params: { ...openSets()[params.set], ...params } };
}
function link(page, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([k, v]) => v && !(params.set && FILTERS.includes(k)))).toString();
  return `#/${page}${query ? `?${query}` : ''}`;
}

const setsHere = {};
const openSets = () => ({ ...setsHere, ...pref('open-sets') });
function keepSet(id, filters) {
  setsHere[id] = filters;
  pref('open-sets', Object.fromEntries(Object.entries({ ...openSets(), [id]: filters }).slice(-100)));
  return id;
}
const newSetId = () => `s${crypto.randomUUID().slice(0, 8)}`;
const filtersOf = params => Object.fromEntries(FILTERS.filter(k => params[k]).map(k => [k, params[k]]));
const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

const inCloud = (q, c) => c?.topics ? q.cloud === c.from && c.topics.includes(q.topic) : q.cloud === c?.id;
const cloudOf = id => db.clouds.find(c => c.id === id);

const asOptions = names => Object.entries(names).map(([id, name]) => ({ id, name }));
const OPTIONS = {
  cloud: () => db.clouds.filter(c => db.questions.some(q => inCloud(q, c))),
  level: () => db.levels,
  role: () => db.roles,
  type: () => [{ id: 'scenario', name: 'Real-world scenarios' }],
  status: () => asOptions(STATUS),
  origin: () => asOptions(ORIGIN),
};
const picked = value => (value || '').split(',').filter(Boolean);
const pickedNames = (key, f) => picked(f[key]).map(id => OPTIONS[key]().find(o => o.id === id)?.name ?? id);
function toggled(key, value, f) {
  if (!value) return '';
  const now = picked(f[key]);
  return OPTIONS[key]().map(o => o.id).filter(id => now.includes(id) !== (id === value)).join(',');
}

function matching(f) {
  const clouds = picked(f.cloud).map(cloudOf);
  const [levels, roles, statuses, origins] = ['level', 'role', 'status', 'origin'].map(k => picked(f[k]));
  const words = (f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return db.questions.filter(q =>
    (!clouds.length || clouds.some(c => inCloud(q, c))) &&
    (!f.topic || q.topic === f.topic) &&
    (!levels.length || levels.includes(q.level)) &&
    (!roles.length || roles.includes(q.role)) &&
    (!f.type || q.scenario) &&
    (!statuses.length || statuses.includes(statusOf(q))) &&
    (!origins.length || origins.some(o => o === 'corrected' ? q.correction : q.origin === o)) &&
    words.every(w => q.search.includes(w)));
}

function tally(questions) {
  const t = { total: questions.length, mastered: 0, review: 0, unseen: 0 };
  questions.forEach(q => t[statusOf(q)]++);
  return t;
}

/* saving */

function showNotice(text) {
  const items = text ? [text] : route().page ? [] : db.errors.map(e => `Question file problem: ${e}`);
  $('#notice').classList.toggle('hidden', !items.length);
  $('#notice').innerHTML = items.map(t => `<p>${esc(t)}</p>`).join('');
}

async function save(id, change) {
  try {
    await saveProgress(id, change);
    if (pendingNote?.id === id) state.items[id].note = pendingNote.note;
    showNotice();
    return true;
  } catch (e) {
    showNotice(saveError(e));
    return false;
  }
}

let pendingNote = null;
let noteTimer;
const noteState = (id, text) => { const el = $(`[data-note-state="${id}"]`); if (el) el.textContent = text; };

function queueNote(id, note) {
  if (pendingNote && pendingNote.id !== id) flushNote();
  pendingNote = { id, note };
  state.items[id] = { ...state.items[id], note };
  clearTimeout(noteTimer);
  noteTimer = setTimeout(flushNote, 600);
  noteState(id, 'Saving…');
}

async function flushNote() {
  clearTimeout(noteTimer);
  if (!pendingNote) return;
  const sent = pendingNote;
  pendingNote = null;
  const ok = await save(sent.id, { note: sent.note });
  if (!ok) pendingNote ??= sent;
  noteState(sent.id, ok ? 'Saved' : 'Not saved');
}

async function mark(id, status) {
  const q = byId.get(id);
  const next = statusOf(q) === status ? null : status;
  if (pendingNote?.id === id) await flushNote();
  if (!await save(id, { status: next })) return null;
  say(next ? `Marked ${STATUS[next]}` : 'Mark removed');
  $$(`[data-mark][data-id="${id}"]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mark === next)));
  return next;
}

/* shared pieces */

const footer = `<footer class="mx-auto max-w-6xl px-4 sm:px-6 py-8 text-center text-sm text-soft"><p>SF Prep™ © 2026 Pramod Jangir. All rights reserved.</p>
  <p class="mt-1">Independent study tool, not affiliated with Salesforce. Salesforce and its product names are trademarks of Salesforce, Inc.</p></footer>`;

const bar = t => `<div class="bar" role="img" aria-label="${t.mastered} of ${t.total} mastered, ${t.review} to review"><span style="width:${100 * t.mastered / (t.total || 1)}%"></span><span style="width:${100 * t.review / (t.total || 1)}%"></span></div>`;

const icon = (d, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SUN = '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.500V22M2 12h2.500M19.500 12H22M4.900 4.900l1.800 1.800M17.300 17.300l1.800 1.800M4.900 19.100l1.800-1.800M17.300 6.700l1.800-1.800"/>';
const MOON = '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>';
const CHEVRON = icon('<path d="m6 9 6 6 6-6"/>', 16);
const isDark = () => document.documentElement.classList.contains('dark');

const header = q => `<header class="topbar"><div class="topbar-row">
  <a href="#/" aria-label="SF Prep home" class="brand display"><img src="icon.svg" alt=""><span>SF Prep</span></a>
  <form role="search" class="find" data-search><label class="sr-only" for="q">Search all questions</label>
    <input id="q" name="q" type="search" autocomplete="off" placeholder="Search all questions" value="${esc(q || '')}" class="field"></form>
  <button type="button" class="btn topbar-btn" data-theme-toggle aria-label="Switch to ${isDark() ? 'light' : 'dark'} mode">${icon(isDark() ? SUN : MOON)}</button>
</div></header>`;

const isPicked = (key, id, f) => id ? picked(f[key]).includes(id) : !f[key];

const chips = (label, key, f) => `<div class="flex flex-wrap gap-2" role="group" aria-label="${label}">
  ${[{ id: '', name: `All ${label.toLowerCase()}s` }, ...OPTIONS[key]()].map(o => `<button type="button" class="chip" data-set="${key}" data-value="${esc(o.id)}" aria-pressed="${isPicked(key, o.id, f)}">${esc(o.name)}</button>`).join('')}</div>`;

function menu(label, key, f) {
  const names = pickedNames(key, f);
  return `<details class="pick multi ${names.length ? 'pick-on' : ''}" data-menu="${key}"><summary><span>${label}</span><strong>${esc(names.length > 1 ? `${names.length} selected` : names[0] ?? 'All')}</strong>${CHEVRON}</summary>
    <div class="pick-menu" role="group" aria-label="${label}">${[{ id: '', name: 'All' }, ...OPTIONS[key]()].map(o => `<label><input type="checkbox" data-filter="${key}" value="${esc(o.id)}" ${isPicked(key, o.id, f) ? 'checked' : ''}>${esc(o.name)}</label>`).join('')}</div></details>`;
}

const moreFilters = f => menu('Role', 'role', f) + menu('Type', 'type', f) + menu('Progress', 'status', f) + menu('Source', 'origin', f);

const sources = urls => `<ul class="mt-2 space-y-1 text-sm">${(urls || []).filter(u => /^https:\/\//.test(u)).map(u =>
  `<li><a class="link break-all" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https:\/\//, ''))}</a></li>`).join('')}</ul>`;

const tags = (q, withPlace) => `<p class="flex flex-wrap gap-1.5">${[
  ...(withPlace ? [nameOf('clouds', q.cloud), q.topic] : []), nameOf('levels', q.level), nameOf('roles', q.role),
  q.scenario && 'Scenario', q.origin === 'ai' && 'Added by AI', q.private && 'Private',
].filter(Boolean).map(t => `<span class="tag">${esc(t)}</span>`).join('')}${q.correction ? '<span class="tag tag-warn">Corrected</span>' : ''}</p>`;

const answer = q => `<div class="answer">${markdown(q.answer)}</div>
  ${q.unconfirmed ? `<p class="mt-5 max-w-3xl rounded-xl bg-warn-bg text-warn px-4 py-3 text-sm"><strong>Not confirmed:</strong> ${esc(q.unconfirmed)}</p>` : ''}
  ${q.correction ? `<details class="mt-5 max-w-3xl"><summary class="text-sm font-semibold text-warn">What was corrected</summary><div class="mt-3 card p-4 sm:p-5"><p>${esc(q.correction.reason)}</p>${sources(q.correction.sources)}
    <h3 class="mt-5 mb-2 font-bold">Original answer</h3><div class="answer text-soft">${markdown(q.correction.original)}</div></div></details>` : ''}
  ${q.refs?.length ? `<details class="mt-4"><summary class="text-sm font-semibold text-soft">Sources</summary>${sources(q.refs)}</details>` : ''}`;

const questionImage = q => q.image ? `<div class="mb-5 mt-4">${image(q.image, q.imageAlt || 'Picture for this question')}</div>` : '';

const noteBox = q => `<div class="flex justify-between items-baseline mb-1.5 text-sm"><label for="note-${q.id}" class="font-semibold">My notes</label><span data-note-state="${q.id}" class="text-soft"></span></div>
  <textarea id="note-${q.id}" data-note="${q.id}" maxlength="50000" class="field w-full min-h-28 !py-3 leading-6 resize-y" placeholder="Write it in your own words">${esc(state.items[q.id]?.note ?? '')}</textarea>`;

const markButton = (q, status, key) => `<button type="button" class="btn" data-mark="${status}" data-id="${q.id}" aria-pressed="${statusOf(q) === status}">${status === 'mastered' ? icon('<path d="m5 13 4.500 4.500L19 7.500"/>', 18) : icon('<path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v4.500h4.500"/>', 18)}${STATUS[status]}${key ? ` <span class="key">${key}</span>` : ''}</button>`;

/* guides */

const guideCards = guides => guides.map(g => `<a class="card guide-card" href="${link('guide', { id: g.id })}"><span class="tag">Guide</span>
  <strong class="display">${esc(g.title)}</strong><span class="text-soft">${esc(g.summary)}</span></a>`).join('');

function guidesFor(f) {
  const words = (f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) return db.guides.filter(g => words.every(w => g.search.includes(w)));
  const clouds = picked(f.cloud).map(cloudOf);
  return db.guides.filter(g => clouds.some(c => f.topic ? g.topic === f.topic : c.topics?.includes(g.topic)));
}

function guide(params) {
  const g = db.guides.find(x => x.id === params.id);
  if (!g) return notFound();
  const parts = g.body.split(/^(```[\s\S]*?^```)/m).filter(p => !p.startsWith('```')).join('').match(/^## .+$/gm) ?? [];
  const more = db.guides.filter(x => x !== g);
  const home = db.clouds.find(c => c.topics?.includes(g.topic));
  app.innerHTML = `${header()}<div class="sky under-bar pb-12"><div class="mx-auto max-w-6xl px-4 sm:px-6 pt-3">
      <a href="${esc(link('study', { cloud: home?.id, topic: g.topic }))}" class="link font-semibold">${esc(home?.name ?? g.topic)}</a>
      <h1 tabindex="-1" class="mt-3 max-w-4xl text-4xl sm:text-5xl font-extrabold tracking-tight text-balance">${esc(g.title)}</h1>
      <p class="mt-4 max-w-3xl text-lg">${esc(g.summary)}</p></div></div>
    <div class="mx-auto max-w-6xl px-4 sm:px-6 pb-16 grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside class="lg:sticky lg:top-[4.5rem] self-start lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto lg:pr-2">
        <details class="toc" ${matchMedia('(min-width: 64rem)').matches ? 'open' : ''}><summary class="font-bold px-3 py-2">On this page</summary>
          <nav aria-label="On this page">${parts.map(p => `<a class="topic" href="${esc(link('guide', { id: g.id, at: slug(p.slice(3)) }))}">${esc(p.slice(3))}</a>`).join('')}</nav></details></aside>
      <main id="main" tabindex="-1" class="outline-none min-w-0"><div class="answer guide">${markdown(g.body)}</div>
        ${g.note ? `<p class="mt-8 max-w-3xl rounded-xl bg-warn-bg text-warn px-4 py-3 text-sm"><strong>Before you use it:</strong> ${esc(g.note)}</p>` : ''}
        ${g.refs.length ? `<details class="mt-5"><summary class="text-sm font-semibold text-soft">Sources</summary>${sources(g.refs)}</details>` : ''}
        ${more.length ? `<div class="mt-10 grid gap-3 sm:grid-cols-2">${guideCards(more)}</div>` : ''}</main></div>${footer}`;
}

/* saved sets */

const setKey = f => JSON.stringify(FILTERS.map(k => f[k] ?? ''));
const savedAs = f => state.sets.find(s => setKey(s.filters) === setKey(f));

const describe = f => FILTERS.filter(k => f[k])
  .flatMap(k => k === 'topic' ? f.topic : k === 'q' ? `“${f.q}”` : pickedNames(k, f)).join(', ');

const saveSetButton = f => savedAs(f) ? `<span class="px-2 text-sm font-semibold text-good">Saved as “${esc(savedAs(f).name)}”</span>`
  : Object.keys(f).length ? '<button type="button" class="btn" data-save-set>Save set</button>' : '';

function savedSets() {
  if (!state.sets.length) return '';
  return `<section class="mt-10"><h2 class="text-2xl font-bold">Your sets</h2><ul class="mt-4 grid gap-3 sm:grid-cols-2">${state.sets.map(s => {
    const t = tally(matching(s.filters));
    return `<li class="card p-5 flex flex-col"><h3 class="text-lg font-bold break-words">${esc(s.name)}</h3>
      <p class="mt-1 text-sm text-soft">${esc(describe(s.filters))}</p>
      <p class="mt-1 mb-4 text-sm">${t.total ? `${plural(t.total, 'question')}, ${t.mastered} mastered` : 'No questions match right now'}</p>
      <div class="mt-auto flex flex-wrap items-center gap-2">${t.total ? `<button type="button" class="btn btn-main" data-open="study" data-set-name="${esc(s.name)}" aria-label="Study ${esc(s.name)}">Study</button>
        <button type="button" class="btn" data-open="practice" data-set-name="${esc(s.name)}" aria-label="Practise ${esc(s.name)}">Practise</button>` : ''}
        <button type="button" class="btn btn-quiet ml-auto" data-remove-set="${esc(s.name)}" aria-label="Delete ${esc(s.name)}">Delete</button></div></li>`;
  }).join('')}</ul></section>`;
}

/* home */

function cloudTile(c, i, mode) {
  const questions = db.questions.filter(q => inCloud(q, c));
  if (!questions.length) return '';
  const t = tally(questions);
  const share = t.mastered / t.total;
  const height = share === 1 ? 110 : 5 + Math.max(share * 90, 10);
  const topic = pref('topics')?.[c.id];
  const href = mode === 'practice' ? link('practice', { cloud: c.id, n: 10, seed: newSeed() })
    : link('study', { cloud: c.id, topic: questions.some(q => q.topic === topic) ? topic : questions[0].topic });
  return `<li class="cloud-slot" style="--i:${i}"><a class="cloud ${t.total > 100 ? 'big' : ''}" href="${esc(href)}" style="--c:${esc(c.color)}">
    <span class="cloud-art"><span class="cloud-body">${share ? `<span class="cloud-fill" style="height:${height}%"></span>` : ''}</span></span>
    <span class="cloud-text"><span class="display font-bold !leading-tight text-[1.05rem] ${t.total > 100 ? 'sm:text-2xl' : ''}">${esc(c.name)}</span>
      <span class="text-sm ${share ? '' : 'text-soft'}">${share ? `${t.mastered} of ${t.total} mastered` : plural(t.total, 'question')}</span></span></a></li>`;
}

function countdown() {
  const button = text => `<button type="button" class="link font-semibold" data-interview>${text}</button>`;
  if (!state.interview) return button('Set your interview date');
  const days = Math.round((new Date(`${state.interview}T00:00`) - new Date(`${dayKey()}T00:00`)) / 864e5);
  if (days < 0) return button('Set your next interview date');
  return `<strong>${days === 0 ? 'Interview today. You’ve got this.' : days === 1 ? 'Interview tomorrow' : `Interview in ${days} days`}</strong> ${button('Change')}`;
}

function home(params) {
  const mode = pref('mode') === 'practice' ? 'practice' : 'study';
  const f = filtersOf(params);
  const hour = new Date().getHours();
  const hello = hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const all = tally(db.questions);
  const today = state.days[dayKey()] ?? 0;
  const run = streak();
  const last = pref('last');
  const found = matching(f).length;
  const corrected = db.questions.filter(q => q.correction).length;
  app.innerHTML = `${header()}<div class="sky under-bar pb-10">
    <main id="main" tabindex="-1" class="outline-none">
      <section class="mx-auto max-w-6xl px-4 sm:px-6 pt-6 sm:pt-8 text-center">
        <h1 tabindex="-1" class="text-4xl sm:text-6xl font-extrabold tracking-tight text-balance">${hello}. Pick a cloud.</h1>
        <p class="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1">${countdown()}
          ${run > 1 ? `<span><strong>${run}-day</strong> streak</span>` : ''}${today ? `<span><strong>${today}</strong> done today</span>` : ''}</p>
        <div class="mt-7 switch" role="group" aria-label="Mode">
          <button type="button" data-mode="study" aria-pressed="${mode === 'study'}">Study</button>
          <button type="button" data-mode="practice" aria-pressed="${mode === 'practice'}">Practise</button></div>
        <p class="mt-3">${mode === 'study' ? 'Read the questions with their answers.' : 'Test yourself with 10 questions at a time.'}</p>
        <ul class="clouds mt-8">${db.clouds.map((c, i) => cloudTile(c, i, mode)).join('')}</ul>
      </section>
    </main></div>
    <div class="mx-auto max-w-4xl px-4 sm:px-6 pb-16">
      <div class="flex flex-wrap justify-center gap-3">
        ${last && $$('.cloud').length ? `<a class="btn btn-main" href="${esc(last.href)}">Continue: ${esc(last.label)}</a>` : ''}
        ${all.review ? `<a class="btn" href="${link('practice', { status: 'review', seed: newSeed() })}">Review ${plural(all.review, 'saved question')}</a>` : ''}
        <a class="btn" href="${link('practice', { n: 10, seed: newSeed() })}">Surprise me with 10</a></div>
      <div class="mt-10">${bar(all)}<p class="mt-2 text-center text-soft">${all.mastered} of ${all.total} mastered${isStatic ? '. Progress is saved in this browser only.' : ''}</p></div>
      ${savedSets()}
      ${db.guides.length ? `<section class="mt-10"><h2 class="text-2xl font-bold">Step-by-step guides</h2><div class="mt-4 grid gap-3 sm:grid-cols-2">${guideCards(db.guides)}</div></section>` : ''}
      <section class="card mt-10 p-5 sm:p-7"><h2 class="text-2xl font-bold">Build your own set</h2>
        <p class="mt-1 text-soft">Pick as many as you like in each filter.</p>
        <div class="mt-4">${chips('Level', 'level', f)}</div>
        <div class="mt-3 flex flex-wrap gap-2">${menu('Cloud', 'cloud', f)}${moreFilters(f)}</div>
        <div class="mt-5 flex flex-wrap items-center gap-3">${found ? `<button type="button" class="btn btn-main" data-open="study">Study ${plural(found, 'question')}</button>
          <button type="button" class="btn" data-open="practice">Practise ${Math.min(10, found)}</button>` : '<p class="text-soft">No questions match. Try fewer filters.</p>'}
          ${Object.keys(f).length ? `${saveSetButton(f)}<button type="button" class="btn btn-quiet" data-clear>Clear filters</button>` : ''}</div></section>
      ${corrected ? `<p class="mt-8 text-center text-soft">${plural(corrected, 'answer')} corrected after checking Salesforce sources. <a class="link" href="${link('study', { origin: 'corrected' })}">Read them</a></p>` : ''}
    </div>${footer}`;
}

/* study */

function topicsOf(f) {
  if (!f.cloud) return [];
  const matches = matching(without(f, 'topic'));
  return [...new Set(db.questions.filter(q => inCloud(q, cloudOf(f.cloud))).map(q => q.topic))]
    .map(name => ({ name, questions: matches.filter(q => q.topic === name) })).filter(t => t.questions.length);
}

const topicCount = questions => { const t = tally(questions); return `${t.mastered}/${t.total}`; };

const studyItem = q => `<article class="py-9 first:pt-0 border-b-2 border-line last:border-0 scroll-mt-4" id="q-${q.id}">
  ${tags(q, !cloudOf(list.f.cloud))}
  <h2 class="mt-3 mb-4 max-w-3xl text-2xl font-bold leading-snug text-pretty">${esc(q.question)}</h2>
  ${questionImage(q)}
  ${answer(q)}
  <div class="mt-6 flex flex-wrap items-center gap-2">${markButton(q, 'mastered')}${markButton(q, 'review')}
    <button type="button" class="btn btn-quiet" data-open-note="${q.id}" aria-expanded="${Boolean(state.items[q.id]?.note)}">${state.items[q.id]?.note ? 'Hide note' : 'Add a note'}</button></div>
  <div class="mt-4 max-w-3xl ${state.items[q.id]?.note ? '' : 'hidden'}" data-note-box="${q.id}">${noteBox(q)}</div></article>`;

function pager(f, p, pages) {
  if (pages < 2) return '';
  const to = (n, text, more = '') => `<a class="page" href="${esc(link('study', { ...f, p: n > 1 ? n : '' }))}" ${more}>${text}</a>`;
  const shown = [...new Set([1, p - 1, p, p + 1, pages])].filter(n => n >= 1 && n <= pages);
  const numbers = shown.map((n, i) => `${i && n - shown[i - 1] > 1 ? '<span aria-hidden="true">…</span>' : ''}${to(n, n, `aria-label="Page ${n}" ${n === p ? 'aria-current="page"' : ''} ${Math.abs(n - p) === 1 && n > 1 && n < pages ? 'data-near' : ''}`)}`).join('');
  return `<nav aria-label="Pages" class="pager">${p > 1 ? to(p - 1, icon('<path d="m15 6-6 6 6 6"/>', 18), 'aria-label="Previous page"') : ''}${numbers}${p < pages ? to(p + 1, icon('<path d="m9 6 6 6-6 6"/>', 18), 'aria-label="Next page"') : ''}</nav>`;
}

function study(params) {
  const target = byId.get(params.at);
  if (params.at && !target) return notFound();
  const f = target ? { cloud: target.cloud, topic: target.topic } : filtersOf(params);
  const cloud = cloudOf(f.cloud);
  if (picked(f.cloud).some(id => !cloudOf(id))) return notFound();
  const manyClouds = f.cloud && !cloud;
  const topics = cloud?.topics?.length === 1 ? [] : topicsOf(f);
  const key = setKey(f);
  // Keep the same list between pages, so marking a question doesn't shift the next page
  const questions = list?.key === key ? list.questions : matching(f);
  const pages = Math.max(1, Math.ceil(questions.length / PAGE));
  const p = target ? 1 + Math.floor(questions.indexOf(target) / PAGE) : Math.min(pages, Math.max(1, Math.floor(Number(params.p)) || 1));
  const from = (p - 1) * PAGE;
  const title = savedAs(f)?.name ?? (cloud ? cloud.name : f.q ? `Results for “${f.q}”` : f.origin === 'corrected' ? 'Corrected answers' : 'Your set');
  const guides = guidesFor(f);
  const at = topics.findIndex(t => t.name === f.topic);
  const nextTopic = at >= 0 && p === pages ? topics[at + 1] : null;
  const active = ['level', 'role', 'type', 'status', 'origin'].filter(k => f[k]).length;
  list = { f, key, questions };
  if (cloud && f.topic) pref('topics', { ...pref('topics'), [cloud.id]: f.topic });
  const here = { ...f, set: params.set };
  if (cloud) pref('last', { href: link('study', { ...f, p: p > 1 ? p : '' }), label: f.topic || cloud.name });

  const practise = questions.length ? link('practice', { ...here,...(f.topic ? {} : { n: 10 }), seed: newSeed() }) : '';
  app.innerHTML = `${header(f.q)}<div class="sky under-bar pb-12">
    <div class="mx-auto max-w-6xl px-4 sm:px-6 pt-3"><a href="#/" class="link font-semibold">All clouds</a>
      <div class="mt-3 flex flex-wrap items-end justify-between gap-x-8 gap-y-5"><h1 tabindex="-1" class="text-4xl sm:text-5xl font-extrabold tracking-tight">${esc(title)}</h1>
        <div class="flex flex-wrap items-center gap-3">${saveSetButton(f)}<nav class="switch" aria-label="Mode"><a href="${esc(location.hash)}" aria-current="page">Study</a>${practise ? `<a href="${esc(practise)}">Practise</a>` : ''}</nav></div></div>
      ${manyClouds ? `<p class="mt-3">${esc(pickedNames('cloud', f).join(', '))}</p>` : ''}</div></div>
    <div class="mx-auto max-w-6xl px-4 sm:px-6 pb-16 grid gap-8 ${topics.length ? 'lg:grid-cols-[17rem_minmax(0,1fr)]' : ''}">
      ${topics.length ? `<aside class="lg:sticky lg:top-[4.5rem] self-start lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto lg:pr-2">
        <label class="pick pick-wide lg:hidden"><span>Topic</span><select name="topic" data-filter="topic"><option value="">All topics</option>${topics.map(t => `<option ${t.name === f.topic ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>${CHEVRON}</label>
        <nav aria-label="Topics" class="hidden lg:block">${topics.map(t => `<a class="topic" href="${esc(link('study', { ...f, topic: t.name }))}" aria-current="${t.name === f.topic}"><span class="flex-1">${esc(t.name)}</span><span class="text-sm tabular-nums" data-count="${esc(t.name)}">${topicCount(t.questions)}</span></a>`).join('')}
          <a class="topic" href="${esc(link('study', without(f, 'topic')))}" aria-current="${!f.topic}">All topics</a></nav></aside>` : ''}
      <main id="main" tabindex="-1" class="outline-none min-w-0">
        <div class="mb-8">${chips('Level', 'level', f)}
          <div class="mt-2 flex flex-wrap items-center gap-2">${moreFilters(f)}
            ${active ? `<a class="link px-2 text-sm font-semibold" href="${esc(link('study', without(f, 'level', 'role', 'type', 'status', 'origin')))}">Clear filters</a>` : ''}</div>
          ${questions.length ? `<p class="mt-4 text-sm text-soft">${pages > 1 ? `${from + 1} to ${Math.min(from + PAGE, questions.length)} of ` : ''}${plural(questions.length, 'question')}</p>` : ''}</div>
        ${guides.length && p === 1 ?`<div class="mb-10 grid gap-3 sm:grid-cols-2">${guideCards(guides)}</div>` : ''}
        ${questions.length ? questions.slice(from, from + PAGE).map(studyItem).join('') + pager(here, p, pages) : `<p class="text-lg">No questions match.</p><a class="btn mt-4" href="${esc(link('study', { cloud: f.cloud }))}">Clear filters</a>`}
        ${questions.length ? `<div class="mt-10 flex flex-wrap gap-3">${nextTopic ? `<a class="btn btn-main" href="${esc(link('study', { ...f, topic: nextTopic.name }))}">Next: ${esc(nextTopic.name)}</a>` : ''}<a class="btn" href="${esc(practise)}">Test yourself on these</a></div>` : ''}
      </main></div>${footer}`;
}

/* practice */

function shuffled(items, seed) {
  const out = [...items];
  let s = Number(seed) || 1;
  const rand = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function pick(params) {
  let items = matching(filtersOf(params));
  if (params.seed) items = shuffled(items, params.seed);
  if (!params.n) return items;
  const order = { review: 0, unseen: 1, mastered: 2 };
  return items.sort((a, b) => order[statusOf(a)] - order[statusOf(b)]).slice(0, Number(params.n) || 10);
}

function practice(params) {
  const { id, done, ...rest } = params;
  if (id && !byId.has(id)) return notFound();
  const key = JSON.stringify(Object.entries(rest).sort());
  if (session?.key !== key) {
    // The list stays fixed for the session, so marking a question doesn't remove it.
    let ids;
    try {
      const stored = JSON.parse(sessionStorage.getItem('session'));
      if (id && stored?.key === key) ids = stored.ids.filter(x => byId.has(x));
    } catch { /* rebuilt below */ }
    ids ??= Object.keys(rest).length || !id ? pick(rest).map(q => q.id) : [id];
    session = { key, ids };
  }
  if (id && !session.ids.includes(id)) session.ids = [id, ...session.ids];
  try { sessionStorage.setItem('session', JSON.stringify(session)); } catch { /* only affects refresh */ }
  if (!session.ids.length) return message('Nothing to practise', 'No questions match these filters.');
  if (done) return finished(rest);

  const index = id ? session.ids.indexOf(id) : 0;
  const q = byId.get(session.ids[index]);
  const to = i => link('practice', i < session.ids.length ? { ...rest, id: session.ids[i] } : { ...rest, id: q.id, done: 1 });
  Object.assign(session, { current: q, open: false, prev: index ? to(index - 1) : null, next: to(index + 1) });

  const dots = session.ids.length <= 10
    ? `<div class="flex flex-wrap justify-center gap-2.5" role="img" aria-label="Question ${index + 1} of ${session.ids.length}">${session.ids.map((x, i) => `<span class="dot dot-${statusOf(byId.get(x))} ${i === index ? 'dot-now' : ''}"></span>`).join('')}</div>`
    : `<p class="text-center tabular-nums font-semibold">${index + 1} of ${session.ids.length}</p>`;
  const exit = link(rest.cloud || rest.set ? 'study' : '', { ...filtersOf(rest), set: rest.set });
  app.innerHTML = `<div class="topbar slim"><div class="mx-auto h-full max-w-3xl px-4 sm:px-6 grid grid-cols-[1fr_auto_1fr] items-center gap-4"><a href="${esc(exit)}" class="link font-semibold justify-self-start">End</a>${dots}
      ${session.prev ? `<a href="${esc(session.prev)}" class="link font-semibold justify-self-end">Previous</a>` : '<span></span>'}</div></div>
    <div class="sky under-slim min-h-dvh flex flex-col">
    <main id="main" tabindex="-1" class="outline-none mx-auto w-full max-w-3xl px-4 sm:px-6 pt-4 pb-8 flex-1">
      ${Object.keys(filtersOf(rest)).length ? `<div class="mb-4 flex items-center justify-between gap-4"><p class="min-w-0 truncate font-semibold">${esc(describe(filtersOf(rest)))}</p><div class="flex-none">${saveSetButton(filtersOf(rest))}</div></div>` : ''}
      <article class="card p-5 sm:p-9">${tags(q, true)}
        <h1 tabindex="-1" class="mt-5 text-3xl sm:text-4xl font-bold leading-tight text-pretty">${esc(q.question)}</h1>
        ${questionImage(q)}
        <details class="mt-7" ${state.items[q.id]?.note ? 'open' : ''}><summary class="text-sm font-semibold text-soft">Write your answer first</summary><div class="mt-3">${noteBox(q)}</div></details>
        <div id="answer" class="hidden reveal mt-7 pt-7 border-t-2 border-line"></div></article></main>
    <nav aria-label="Question controls" class="sticky bottom-0 bg-page border-t-2 border-line px-4 py-3"><div id="controls" class="mx-auto max-w-3xl flex gap-3 [&>*]:flex-1"></div></nav></div>`;
  controls();
}

function controls() {
  const { current: q, open, next } = session;
  $('#controls').innerHTML = open
    ? `${markButton(q, 'review', 'R')}${markButton(q, 'mastered', 'M')}<a class="btn !flex-none" href="${esc(next)}">Next</a>`
    : `<button type="button" class="btn btn-main" data-reveal>Show answer <span class="key">Space</span></button><a class="btn !flex-none" href="${esc(next)}">Skip</a>`;
}

function reveal() {
  if (!session?.current) return;
  session.open = !session.open;
  const box = $('#answer');
  if (session.open) box.innerHTML = answer(session.current);
  box.classList.toggle('hidden', !session.open);
  controls();
  if (session.open) { say('Answer shown'); $('[data-mark="mastered"]', $('#controls'))?.focus({ preventScroll: true }); }
}

async function markAndGo(status) {
  const { current: q, next } = session;
  if (await mark(q.id, status) && session?.current === q) location.hash = next;
}

function finished(rest) {
  const questions = session.ids.map(id => byId.get(id));
  const t = tally(questions);
  session.current = null;
  const again = rest.n ? link('practice', { ...without(rest, 'id'), seed: newSeed() }) : null;
  app.innerHTML = `${header()}<div class="sky under-bar min-h-dvh"><main id="main" tabindex="-1" class="outline-none mx-auto max-w-2xl px-4 sm:px-6 pt-16 pb-16 text-center">
    <h1 tabindex="-1" class="text-5xl font-extrabold tracking-tight">${t.mastered === t.total ? 'All mastered!' : 'Round finished'}</h1>
    <p class="mt-4 text-xl">${t.mastered} mastered, ${t.review} to review${t.unseen ? `, ${t.unseen} skipped` : ''}</p>
    <div class="mt-7">${bar(t)}</div>
    <div class="mt-9 flex flex-wrap justify-center gap-3">${again ? `<a class="btn btn-main" href="${esc(again)}">Another ${esc(rest.n)}</a>` : ''}
      ${t.review ? `<a class="btn" href="${esc(link('study', { ...filtersOf(rest), status: 'review' }))}">Study the ${t.review === 1 ? 'one' : t.review} to review</a>` : ''}${saveSetButton(filtersOf(rest))}<a class="btn" href="#/">All clouds</a></div></main>${footer}</div>`;
}

const message = (title, text) => {
  app.innerHTML = `${header()}<div class="sky under-bar min-h-dvh"><main id="main" tabindex="-1" class="outline-none px-4 pt-20 text-center"><h1 tabindex="-1" class="text-4xl font-extrabold">${title}</h1><p class="mt-3">${text}</p><a class="btn btn-main mt-7" href="#/">All clouds</a></main></div>`;
};
const notFound = () => message('Not found', 'That page or question does not exist.');

/* events */

let lastPath = null;

function goTo(target) {
  const go = () => target.scrollIntoView();
  go();
  const heading = target.matches('h2') ? target : $('h2', target);
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  // Tailwind adds new styles after rendering, which moves the page
  const styles = new MutationObserver(go);
  styles.observe(document.head, { childList: true, subtree: true, characterData: true });
  setTimeout(() => styles.disconnect(), 700);
}

function render() {
  flushNote();
  if (!pendingNote) showNotice();
  const { page, params } = route();
  if (page !== 'practice') session = null;
  if (page !== 'study') list = null;
  if (params.set && !openSets()[params.set]) message('Set not found', 'A set link opens only in the browser that made it.');
  else if (!page) home(params);
  else if (page === 'study') study(params);
  else if (page === 'practice') practice(params);
  else if (page === 'guide') guide(params);
  else notFound();
  if (lastPath !== location.hash && (lastPath !== null || params.at)) {
    const target = params.at && document.getElementById(`${page === 'guide' ? 's' : 'q'}-${params.at}`);
    if (target) goTo(target);
    else scrollTo(0, 0);
    if (document.activeElement === document.body) $('h1')?.focus({ preventScroll: true });
  }
  document.title = `${$('h1')?.textContent ?? 'SF Prep'} | SF Prep`;
  lastPath = location.hash;
}

function rerender(selector, page, params) {
  history.replaceState(null, '', link(page, params));
  lastPath = location.hash;
  const y = scrollY;
  const open = $('.multi[open]');
  const menuY = open && $('.pick-menu', open).scrollTop;
  app.classList.add('settled');
  render();
  scrollTo(0, y);
  const again = open && $(`[data-menu="${open.dataset.menu}"]`);
  if (again) {
    again.open = true;
    fitMenu(again);
    $('.pick-menu', again).scrollTop = menuY;
  }
  $(selector)?.focus({ preventScroll: true });
}

function setFilter(key, value, selector) {
  const { page, params } = route();
  const next = { ...(params.at ? list.f : without(params, 'p')), [key]: value };
  if (next.set) keepSet(next.set, filtersOf(next));
  rerender(selector, page, next);
}

function toggleFilter(key, value, selector) {
  const { params } = route();
  setFilter(key, toggled(key, value, params.at ? list.f : params), selector);
}

function fitMenu(details) {
  const box = $('.pick-menu', details);
  box.style.left = '';
  box.style.left = `${Math.min(0, document.documentElement.clientWidth - 16 - box.getBoundingClientRect().right)}px`;
}
const closeMenus = target => $$('.multi[open]').forEach(d => { if (!d.contains(target)) d.open = false; });

function refreshCounts() {
  if (list?.f.cloud) topicsOf(without(list.f, 'status')).forEach(t => { const el = $(`[data-count="${CSS.escape(t.name)}"]`); if (el) el.textContent = topicCount(t.questions); });
}

app.addEventListener('click', async e => {
  const el = e.target.closest('button');
  if (!el) return;
  const d = el.dataset;
  if ('copy' in d) {
    try { await navigator.clipboard.writeText($('code', el.parentElement).textContent); el.textContent = 'Copied'; } catch { el.textContent = 'Copy failed'; }
    say(el.textContent);
    setTimeout(() => { el.textContent = 'Copy'; }, 1500);
  } else if ('reveal' in d) reveal();
  else if (d.mark && session?.current) markAndGo(d.mark);
  else if (d.mark) { await mark(d.id, d.mark); refreshCounts(); }
  else if ('set' in d) toggleFilter(d.set, d.value, `[data-set="${d.set}"][data-value="${d.value}"]`);
  else if ('clear' in d) rerender('[data-set]', '', {});
  else if (d.open) {
    const filters = d.setName ? state.sets.find(s => s.name === d.setName).filters : filtersOf(route().params);
    location.hash = link(d.open, { set: keepSet(newSetId(), filters), ...(d.open === 'practice' && { n: 10, seed: newSeed() }) });
  } else if (d.mode) { pref('mode', d.mode); rerender(`[data-mode="${d.mode}"]`, '', route().params); }
  else if (d.openNote) {
    const box = $(`[data-note-box="${d.openNote}"]`);
    const open = !box.classList.toggle('hidden');
    el.setAttribute('aria-expanded', String(open));
    el.textContent = open ? 'Hide note' : 'Add a note';
    if (open) $('textarea', box).focus();
  } else if ('interview' in d) {
    $('#interview-date').value = state.interview ?? '';
    $('#interview-date').min = dayKey();
    $('#interview').returnValue = 'cancel';
    $('#interview').showModal();
  } else if ('saveSet' in d) {
    newSet = list?.f ?? filtersOf(route().params);
    $('#save-set-about').textContent = `${describe(newSet)}. ${plural(matching(newSet).length, 'question')} now.`;
    $('#set-name').value = '';
    $('#save-set').returnValue = 'cancel';
    $('#save-set').showModal();
  } else if (d.removeSet) {
    if (confirm(`Delete the set “${d.removeSet}”? Your marks and notes are kept.`)) changeSets({ remove: d.removeSet }, 'h1');
  } else if ('themeToggle' in d) {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch { /* not remembered */ }
    el.innerHTML = icon(dark ? SUN : MOON);
    el.setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} mode`);
  }
});

$('#interview').addEventListener('close', async e => {
  const choice = e.target.returnValue;
  const day = choice === 'save' ? $('#interview-date').value : null;
  if (choice !== 'remove' && !day) return;
  try { await saveInterview(day); showNotice(); rerender('[data-interview]', '', route().params); } catch (err) { showNotice(saveError(err)); }
});

async function changeSets(change, focus) {
  try {
    await saveSet(change);
    showNotice();
    const { page, params } = route();
    // A full redraw would hide an open answer
    if (page === 'practice') { $('[data-save-set]').outerHTML = saveSetButton(change.filters); $('h1').focus({ preventScroll: true }); }
    else rerender(focus, page, params);
    say(change.remove ? 'Set deleted' : 'Set saved');
  } catch (err) { showNotice(saveError(err)); }
}

let newSet = null;
$('#save-set').addEventListener('close', e => {
  const name = $('#set-name').value.trim();
  if (e.target.returnValue === 'save' && name) changeSets({ name, filters: newSet }, `[data-set-name="${CSS.escape(name)}"]`);
});

app.addEventListener('change', e => {
  const { type, value, dataset: { filter: key } } = e.target;
  if (!key) return;
  if (type === 'checkbox') toggleFilter(key, value, `[data-filter="${key}"][value="${value}"]`);
  else setFilter(key, value, `[data-filter="${key}"]`);
});
app.addEventListener('toggle', e => { if (e.target.matches('.multi[open]')) fitMenu(e.target); }, true);
app.addEventListener('keydown', e => {
  const open = e.key === 'Escape' && e.target.closest('.multi[open]');
  if (open) { open.open = false; $('summary', open).focus(); }
});
document.addEventListener('click', e => closeMenus(e.target));
document.addEventListener('focusin', e => closeMenus(e.target));
app.addEventListener('input', e => { if (e.target.dataset.note) queueNote(e.target.dataset.note, e.target.value); });
app.addEventListener('submit', e => {
  e.preventDefault();
  const q = $('#q').value.trim();
  if (q) location.hash = link('study', { q });
});
$('#skip').addEventListener('click', e => { e.preventDefault(); $('#main').focus(); });

document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || !session?.current || $('dialog[open]')) return;
  if (e.target.closest('input, textarea, select')) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === ' ' && e.target.closest('button, a, summary') && !e.target.closest('#controls [data-mark]')) return;
  const { open, next, prev } = session;
  const actions = {
    ' ': reveal,
    m: () => open && markAndGo('mastered'),
    r: () => open && markAndGo('review'),
    ArrowRight: () => { location.hash = next; },
    ArrowLeft: () => { if (prev) location.hash = prev; },
  };
  const scrolls = e.key.startsWith('Arrow') && e.target.closest('pre, [role="region"]');
  const action = !scrolls && actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (action) { e.preventDefault(); action(); }
});

addEventListener('hashchange', () => { app.classList.remove('settled'); render(); });
addEventListener('pagehide', flushNote);
const shrinkBar = () => document.documentElement.classList.toggle('scrolled', scrollY > 16);
addEventListener('scroll', shrinkBar, { passive: true });

try {
  Object.assign(db, without(await load(), 'state'));
  db.errors ??= [];
  db.guides.forEach(g => { g.search = `${g.title} ${g.summary} ${g.topic} ${g.body}`.toLowerCase(); });
  const own = db.clouds.findIndex(c => c.id === 'leadership-projects');
  db.clouds.splice(own < 0 ? db.clouds.length : own, 0, ...(db.collections ?? []));
  db.questions.forEach(q => {
    q.search = `${q.question} ${q.answer} ${q.topic}`.toLowerCase();
    byId.set(q.id, q);
  });
  render();
} catch (e) {
  app.innerHTML = `<main class="p-10"><h1 class="text-2xl font-bold">Could not load the questions</h1><p class="mt-2">${esc(e.message)}</p></main>`;
}
document.documentElement.classList.add('ready');
