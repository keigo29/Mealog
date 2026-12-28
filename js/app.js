import * as C from './core.js';
import * as cmd from './cmd.js';
import { startScan, lookupBarcode } from './scan.js';
import { pickPhoto, putPhoto, shrink, sweepPhotos } from './photo.js';

// ---- 画面を組み立てる小さな道具（人の書いた文字は必ず textContent で入れる）----
const $ = s => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
const icon = name => svg('svg', { class: 'icon', 'aria-hidden': 'true' }, svg('use', { href: `#i-${name}` }));
const num = (text, cls = '') => h('span', { class: `num ${cls}` }, String(text));
const iconBtn = (name, label, onclick, props = {}) => h('button', { type: 'button', class: 'iconBtn', 'aria-label': label, title: label, onclick, ...props }, icon(name));

// ---- 状態 ------------------------------------------------------------------
const today = () => C.iso(new Date());
const ui = { view: 'today', date: today(), week: C.mondayOf(today()), slot: '朝', query: '', known: today(), sync: { busy: false, error: '' } };
let state = cmd.currentState();
let table = null; // 食品成分表
let shops = C.shopTable(cmd.getShops()), shopsChecked = false; // 外食
const tableReady = fetch('data/seibun.json').then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(j => { table = j; if (ui.view === 'record') drawResults(); else if (state.photos.length && !$('#sheet').open) draw(); }).catch(() => { table = { foods: [], failed: true }; });

const slotNow = () => { const t = new Date().getHours() + new Date().getMinutes() / 60; return t < 10.5 ? '朝' : t < 15 ? '昼' : t < 17.5 ? '間食' : t < 22 ? '夜' : '夜食'; };
const slotName = s => ({ 朝: '朝ごはん', 昼: '昼ごはん', 夜: '夜ごはん' }[s] || s || '食事');
const dateLabel = d => (d === today() ? '今日' : d === C.addDays(today(), -1) ? '昨日' : `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`);
const small = text => h('span', { class: 'unitText' }, text);
const newId = p => `${p}-${crypto.randomUUID().slice(0, 13)}`;
const dayOf = d => state.data.days?.[d];

// ---- 保存 ------------------------------------------------------------------
function commit(ops) {
  try { cmd.addOps(ops); } catch { toast('端末の空きが足りず、記録できませんでした'); return false; }
  state = cmd.currentState();
  sync();
  return true;
}
let again = false;
async function sync(manual = false) {
  if (!cmd.connected()) { drawSync(); return; }
  if (ui.sync.busy) { again = true; return; }
  ui.sync = { busy: true, error: '' };
  drawSync();
  const before = JSON.stringify(state);
  let failed = false;
  try {
    const r = await cmd.syncCmd(today());
    ui.sync = { busy: false, error: '' };
    if (r.imported.length && !r.saved) toast(`食事ログに書き足された分（${r.imported.join('・')}）を取り込みました`);
    else if (manual) toast('Cmd とそろえました');
  } catch (e) {
    failed = true;
    ui.sync = { busy: false, error: e.message };
    if (manual) toast(e.message);
  }
  state = cmd.currentState();
  // 入力中の画面は作り直さない
  if (ui.view !== 'record' && !$('#sheet').open && (failed || manual || JSON.stringify(state) !== before)) draw(); else drawSync();
  watchPhotos();
  if (!failed) checkShops();
  if (again) { again = false; sync(); }
}
/** Ray が写真を見ている間は、画面を開いていれば30秒ごとに結果を見に行く */
let photoTimer;
function watchPhotos() {
  clearTimeout(photoTimer);
  if (state.photos.some(p => p.status === C.WAITING)) photoTimer = setTimeout(() => { if (document.visibilityState === 'visible') sync(); }, 30000);
}
/** 外食の栄養を、開くたびに1回だけ確かめる。取れなくても、記録はそのまま使える */
async function checkShops() {
  if (shopsChecked || !cmd.connected()) return;
  shopsChecked = true;
  try { await cmd.refreshShops(); shops = C.shopTable(cmd.getShops()); if (ui.view === 'record') drawResults(); }
  catch { shopsChecked = false; }
}
function syncStatus() {
  // 食品の登録は記録と一緒に送るので、件数は食事で数える
  const ops = cmd.getOps(), n = ops.filter(o => o.type.startsWith('meal') || o.type === 'photo').length || ops.length;
  if (!cmd.connected()) return n ? { icon: 'cloud-off', text: `この端末だけに保存中 ${n}件` } : null;
  if (ui.sync.error) return { icon: 'cloud-off', text: n ? `未保存 ${n}件。${ui.sync.error}` : ui.sync.error, retry: true };
  if (n) return { icon: 'refresh-cw', text: `Cmd に保存しています ${n}件` };
  return null;
}
function drawSync() {
  const box = $('#sync');
  if (!box) return;
  const s = syncStatus();
  box.replaceChildren(...(s ? [h('div', { class: 'card stack8' }, h('p', { class: 'note' }, icon(s.icon), h('span', {}, s.text)),
    s.retry && h('button', { type: 'button', onclick: () => sync(true) }, 'もう一度そろえる'))] : []));
}

let toastTimer;
function toast(text, actions = []) {
  const box = $('#toast');
  clearTimeout(toastTimer);
  box.replaceChildren(h('p', {}, text), h('div', {}, actions.map(a => h('button', { type: 'button', onclick: () => { box.hidden = true; a.run(); } }, a.label))));
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; }, actions.length ? 8000 : 5000);
}

// ---- 画面の切り替え ---------------------------------------------------------
function go(view, patch = {}) {
  Object.assign(ui, { view }, patch);
  draw();
  window.scrollTo(0, 0);
  $('#view').focus({ preventScroll: true });
}
function draw() {
  document.body.classList.toggle('recording', ui.view === 'record');
  $('#view').replaceChildren(...({ today: todayView, record: recordView, week: weekView, settings: settingsView })[ui.view]().filter(Boolean));
  const tab = (view, name, label, run) => h('button', { type: 'button', 'aria-current': ui.view === view ? 'page' : null, onclick: run }, icon(name), label);
  $('#tabs').hidden = ui.view === 'record';
  $('#tabs').replaceChildren(tab('today', 'utensils', '今日', () => go('today', { date: today() })), tab('scan', 'scan-barcode', '読み取る', () => openScan()),
    tab('week', 'calendar-days', '週', () => go('week', { week: C.mondayOf(ui.date) })));
  drawSync();
  if (ui.view === 'record') drawResults();
}

// ---- 今日 ------------------------------------------------------------------
function todayView() {
  return [
    h('header', { class: 'top' }, h('span', { class: 'logo' }, icon('utensils')), h('h1', {}, '食事記録'), iconBtn('settings', '設定', () => go('settings'))),
    h('div', { id: 'sync' }),
    weekStrip(),
    photosCard(),
    leftCard(),
    h('div', { class: 'actions', style: 'margin-bottom:24px' },
      h('button', { type: 'button', class: 'cta with', onclick: () => openRecord(ui.date) }, icon('plus'), '食事を記録'),
      h('button', { type: 'button', class: 'with', style: 'background:var(--card)', onclick: () => takePhoto() }, icon('camera'), '写真')),
    mealsCard(),
  ];
}
/** その週の7日。黒＝記録あり、枠線＝いま見ている日 */
function weekStrip() {
  return h('div', { class: 'week', role: 'group', 'aria-label': '日を選ぶ' }, C.weekDays(C.mondayOf(ui.date)).map(d => {
    const has = (dayOf(d)?.meals || []).some(C.isEaten) || C.dayTotal(dayOf(d)).has;
    return h('button', { type: 'button', class: has ? 'has' : '', disabled: d > today(), 'aria-current': d === ui.date ? 'date' : null,
      'aria-label': `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日（${C.weekday(d)}）${has ? '記録あり' : ''}`, onclick: () => go('today', { date: d }) },
    h('span', { class: 'd' }, C.weekday(d)), h('span', { class: 'm num' }, Number(d.slice(8))));
  }));
}
function dayNav() {
  const move = n => go('today', { date: C.addDays(ui.date, n) });
  return h('div', { class: 'dayNav' }, iconBtn('chevron-left', '前の日', () => move(-1)),
    h('h2', {}, `${ui.date.replaceAll('-', '.')}（${C.weekday(ui.date)}）`),
    iconBtn('chevron-right', '次の日', () => move(1), { disabled: ui.date === today() }));
}
function leftCard() {
  const rules = C.rulesFor(state.data, ui.date);
  const t = C.dayTotal(dayOf(ui.date));
  if (!rules) return h('section', { class: 'card stack' }, dayNav(), h('h2', {}, state.data.rules ? 'この日の枠は記録がありません' : '枠がまだありません'),
    h('p', {}, state.data.rules ? `食べた分は ${t.has ? C.fmt(t.kcal) + 'kcal' : '未記録'} です。` : '枠は Cmd の Data/shokuji.json から読みます。Cmd とつなぐと、残りが出ます。'),
    !cmd.connected() && h('button', { type: 'button', class: 'cta wide', onclick: () => go('settings') }, 'Cmd とつなぐ'));
  const goal = C.kcalGoal(rules, t.heavy || 0), eaten = t.kcal || 0, left = goal - eaten;
  const isToday = ui.date === today(), about = t.estimated || t.planned ? '約' : '';
  // 目盛りは72本。食べた分だけ黒くする（少しでも食べたら1本）
  const TICKS = 72, R = 120, on = eaten > 0 ? Math.min(TICKS, Math.max(1, Math.round(eaten / goal * TICKS))) : 0;
  const ticks = (cls, n) => svg('circle', { class: cls, cx: 132, cy: 132, r: R, pathLength: TICKS * 10, 'stroke-dasharray': [...Array(n)].flatMap((_, i) => (i === n - 1 ? [4, TICKS * 10 - n * 10 + 6] : [4, 6])).join(' ') });
  return h('section', { class: 'card', 'aria-label': '枠の残り' }, dayNav(),
    h('div', { class: `dial${left < 0 ? ' over' : ''}` },
      svg('svg', { viewBox: '0 0 264 264', 'aria-hidden': 'true' }, ticks('t', TICKS), ...(on ? [ticks('v', on)] : [])),
      h('div', {}, h('span', { class: 'label' }, left < 0 ? '枠より多い分' : isToday ? '今日の残り枠' : '枠との差'),
        num(C.fmt(Math.abs(left)), 'big'), h('span', { class: 'kcal' }, left < 0 ? 'kcal 多い' : 'kcal'),
        h('span', { class: 'eaten' }, '食べた分 ', num(about + C.fmt(eaten))), h('span', { class: 'sub', style: 'font-size:12px' }, '枠 ', num(C.fmt(goal))))),
    h('ul', { class: 'pfc' }, C.NUTRIENTS.filter(n => rules[n.key] != null).map(n => nutrientRow(n, rules[n.key], t))),
    t.missing.length > 0 && h('p', { class: 'note gap' }, icon('triangle-alert'), h('span', {}, `${t.missing.join('・')}は、カロリーが分からないので数えていません`)),
    t.planned && h('p', { class: 'note gap' }, icon('triangle-alert'), h('span', {}, `合計に予定の分が入っています${t.note && t.note !== '予定' ? `（${t.note}）` : ''}`)));
}
function nutrientRow(n, rule, t) {
  const [lo, hi] = C.range(rule), top = hi ?? lo, have = t[n.key], v = have ?? 0;
  const unknown = t.partial[n.key] && t.has;
  let word = 'あと', value;
  if (hi != null && v > hi) { word = h('span', { class: 'state' }, icon('triangle-alert'), '多い'); value = C.fmt(v - hi); }
  else if (lo != null && v >= lo && have != null && lo !== hi) { word = h('span', { class: 'state' }, icon('check'), hi == null ? '届いた' : '届いた・上限まで'); value = hi == null ? C.fmt(v) : C.fmt(hi - v); }
  else value = lo != null && hi != null && lo !== hi ? `${C.fmt(Math.max(0, lo - v))}〜${C.fmt(hi - v)}` : C.fmt(Math.max(0, top - v));
  return h('li', { class: n.key },
    h('span', { class: 'name' }, h('i', { class: 'dot' }), n.label), h('span', { class: 'rest' }, word), h('span', { class: 'value' }, num(value), small('g')),
    h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `transform:scaleX(${Math.min(1, v / top)})` }), lo != null && hi != null && lo < hi && h('b', { style: `left:${(lo / hi) * 100}%` })),
    h('p', { class: 'foot' }, num(`${have == null ? '—' : C.fmt(have)}/${C.goalText(rule, 'g')}`)),
    unknown && h('p', { class: 'foot' }, '未入力あり'));
}
function mealsCard() {
  const day = dayOf(ui.date), meals = day?.meals || [];
  const groups = [...C.SLOTS, ''].map(s => [s, meals.filter(m => (C.SLOTS.includes(m.slot) ? m.slot : '') === s)]).filter(([, l]) => l.length);
  return h('section', { class: 'section' }, h('h2', {}, `${dateLabel(ui.date)}の食事`), h('div', { class: 'card' },
    !groups.length && h('div', { class: 'empty' }, icon('utensils'), 'まだ記録はありません'),
    groups.map(([slot, list]) => {
      const nums = list.filter(m => C.isEaten(m) && C.isNum(m.kcal));
      return h('div', { class: 'slot' }, h('h3', {}, h('span', {}, slot || '時間帯なし'), nums.length > 1 && h('span', {}, '計 ', num(C.fmt(nums.reduce((a, m) => a + m.kcal, 0))), 'kcal')),
        h('ul', {}, list.map(m => h('li', {}, mealRow(m)))));
    }),
    day?.base && C.isNum(day.base.kcal) && h('p', { class: 'sub', style: 'margin-top:16px' }, '内訳が分からない分が ', num(C.fmt(day.base.kcal)), 'kcal あります。合計には入っています。'),
    day?.memo && h('p', { class: 'sub', style: 'margin-top:16px' }, `メモ：${day.memo}`)));
}
const tag = (name, text) => h('span', { class: 'tag' }, name && icon(name), text);
function mealRow(m) {
  const tags = [m.status === '予定' && tag('calendar-days', '予定'), m.heavy && tag('flame', '重い食事'), m.estimated && tag(null, '推定'), m.memo && tag(null, m.memo)].filter(Boolean);
  return h('button', { type: 'button', class: 'meal', onclick: () => openSheet({ mode: 'edit', date: ui.date, meal: m }) },
    h('span', { class: 'name' }, C.mealText(m, false) || m.status, tags.length > 0 && h('span', { class: 'tags' }, tags)),
    h('span', { class: 'kcal' }, C.isNum(m.kcal) ? [num(C.fmt(m.kcal)), small('kcal')] : C.isEaten(m) ? '—' : ''));
}

// ---- 記録 ------------------------------------------------------------------
function openRecord(date, slot) { go('record', { date, slot: slot || (date === today() ? slotNow() : '朝'), query: '' }); }
function seg(name, list, value, onpick, label) {
  return h('fieldset', { class: 'seg', 'aria-label': label }, list.map(v => h('label', {}, h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onpick(v) }), h('span', {}, v))));
}
function recordView() {
  const input = h('input', { type: 'search', id: 'q', 'aria-label': '食品を探す', placeholder: '食品を探す', autocomplete: 'off', enterkeyhint: 'search', value: ui.query, oninput: e => { ui.query = e.target.value; drawResults(); } });
  return [
    h('header', { class: 'top' }, iconBtn('arrow-left', '戻る', () => go('today')), h('h1', {}, `${dateLabel(ui.date)}の食事を記録`)),
    h('div', { class: 'stack' }, seg('slot', C.SLOTS, ui.slot, v => { ui.slot = v; drawResults(); }, '時間帯'), h('div', { id: 'results' })),
    h('div', { class: 'searchbar' }, h('div', {}, icon('search'), input, iconBtn('scan-barcode', 'バーコードを読み取る', () => openScan(), { class: 'iconBtn fill' }))),
  ];
}
function drawResults() {
  const box = $('#results');
  if (!box) return;
  const ranked = C.rankFoods(state.foods.foods || [], state.data.days, today());
  const q = ui.query.trim();
  if (!q) {
    const copies = pastMeals();
    box.replaceChildren(h('div', { class: 'stack' },
      copies.length > 0 && h('section', { class: 'stack8' }, h('h2', {}, '前と同じ'), copies.map(copyBtn)),
      h('section', { class: 'stack8' }, h('h2', {}, 'よく使う食品'),
        ranked.length ? h('div', { class: 'chips' }, ranked.slice(0, 16).map(chip)) : h('p', { class: 'sub' }, 'まだ食品はありません。下の欄で探すか、「新しく登録」で足せます。'), h('button', { type: 'button', class: 'with wide', style: 'background:var(--card)', onclick: () => openNew() }, icon('plus'), '新しく登録'))));
    return;
  }
  const hit = C.matcher(q);
  const mine = ranked.filter(r => hit(r.food.name)).slice(0, 20);
  const base = table ? C.searchTable(table.foods, q) : [];
  const out = C.searchTable(shops, q, 1000), date = cmd.getShops()?.date;
  box.replaceChildren(h('div', { class: 'stack' },
    mine.length > 0 && h('section', { class: 'section' }, h('h2', {}, '登録した食品'), h('ul', { class: 'card list' }, mine.map(r => h('li', { class: 'found' },
      h('button', { type: 'button', class: 'pick', onclick: () => quickAdd(r) }, foodLines(r.food, r.amount)),
      iconBtn('sliders-horizontal', `${r.food.name}の量を変えて記録`, () => openSheet({ mode: 'add', food: r.food, amount: r.amount })))))),
    out.length > 0 && h('section', { class: 'section' }, h('h2', {}, '外食'), h('ul', { class: 'card list' }, out.slice(0, 30).map(f => h('li', { class: 'found' },
      h('button', { type: 'button', class: 'pick', onclick: () => openSheet({ mode: 'add', food: C.fromShop(f, date), fresh: true }) }, foodLines(C.fromShop(f, date), 1))))),
    h('p', { class: 'sub' }, `${out.length > 30 ? `ほかに${out.length - 30}件あります。店や大きさも入れると絞れます。` : ''}各店の公式の数字です${date ? `（${date} 時点）` : ''}`)),
    base.length > 0 && h('section', { class: 'section' }, h('h2', {}, '食品成分表'), h('ul', { class: 'card list' }, base.map(f => h('li', { class: 'found' },
      h('button', { type: 'button', class: 'pick', onclick: () => openSheet({ mode: 'add', food: C.fromTable(f), fresh: true }) }, foodLines(C.fromTable(f), 100)))))),
    !table && h('p', { class: 'sub' }, '食品成分表を読み込んでいます'),
    table?.failed && h('p', { class: 'note' }, icon('triangle-alert'), '食品成分表を読み込めませんでした。開き直してください'),
    !mine.length && !base.length && !out.length && table && h('section', { class: 'card stack' }, h('p', {}, `「${q}」は見つかりませんでした。`), h('button', { type: 'button', class: 'with', onclick: () => openNew({ name: q }) }, icon('plus'), 'この名前で登録')),
    (mine.length > 0 || base.length > 0 || out.length > 0) && h('button', { type: 'button', class: 'with wide', style: 'background:var(--card)', onclick: () => openNew({ name: q }) }, icon('plus'), '新しく登録')));
}
function foodLines(food, amount) {
  const v = C.scale(food, amount);
  return [h('span', { class: 'name' }, food.name), h('span', { class: 'pair' }, h('span', {}, num(C.fmt1(amount)), food.unit, '　たんぱく質 ', num(C.isNum(v.protein) ? C.fmt1(v.protein) : '—'), 'g'), h('span', {}, h('b', { class: 'num' }, C.isNum(v.kcal) ? C.fmt(v.kcal) : '—'), small('kcal')))];
}
const chip = r => h('button', { type: 'button', class: 'chip', onclick: () => quickAdd(r) }, h('span', { class: 'name' }, r.food.name),
  h('span', { class: 'pair' }, h('span', {}, num(C.fmt1(r.amount)), r.food.unit), h('span', {}, h('b', { class: 'num' }, C.isNum(r.food.kcal) ? C.fmt(C.scale(r.food, r.amount).kcal) : '—'), small('kcal'))));

/** 同じ時間帯の、前の食事を新しい順に2日分 */
function pastMeals() {
  return Object.keys(state.data.days || {}).filter(d => d < ui.date).sort().reverse()
    .map(d => ({ date: d, meals: (dayOf(d).meals || []).filter(m => m.slot === ui.slot && C.isEaten(m) && C.isNum(m.kcal)) })).filter(x => x.meals.length).slice(0, 2);
}
function copyBtn({ date, meals }) {
  const kcal = meals.reduce((a, m) => a + (m.kcal || 0), 0);
  return h('button', { type: 'button', class: 'copy', onclick: () => {
    const slot = ui.slot, day = ui.date;
    const copied = meals.map(m => ({ ...m, id: newId('m'), slot }));
    if (commit(copied.map(meal => ({ type: 'meal', date: day, meal })))) recorded(day, slot, copied);
  } }, h('span', { class: 'mark' }, icon('copy')), h('span', {}, h('b', {}, `${dateLabel(date)}の${ui.slot}と同じ`), h('br'), h('span', { class: 'sub' }, meals.map(m => C.mealText(m, false)).join('・'))), h('b', { class: 'num', style: 'font-size:15px' }, C.fmt(kcal), small('kcal')));
}
function makeMeal(food, amount, extra = {}) {
  return { id: newId('m'), slot: ui.slot, name: food.name, amount, unit: food.unit, ...C.scale(food, amount), heavy: !!food.heavy, estimated: false, ...(food.id ? { foodId: food.id } : {}), ...extra };
}
function quickAdd(r) {
  const meal = makeMeal(r.food, r.amount);
  if (commit([{ type: 'meal', date: ui.date, meal }])) recorded(ui.date, meal.slot, [meal]);
}
function recorded(date, slot, meals, undo = []) {
  go('today', { date });
  toast(`${slotName(slot)}を記録しました`, [
    meals.length === 1 && { label: '量を変える', run: () => { const m = dayOf(date)?.meals.find(x => x.id === meals[0].id); if (m) openSheet({ mode: 'edit', date, meal: m }); } },
    { label: '元に戻す', run: () => { if (commit([...meals.map(m => ({ type: 'meal-del', date, id: m.id })), ...undo])) { draw(); toast('記録を取り消しました'); } } },
  ].filter(Boolean));
}

// ---- 食品・食事の入力（下から出る画面）---------------------------------------
let closeHook = null;
function showSheet(...kids) {
  const d = $('#sheet');
  d.replaceChildren(...kids);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}
$('#sheet').addEventListener('close', () => { closeHook?.(); closeHook = null; $('#sheet').replaceChildren(); if (ui.view !== 'record') draw(); });
$('#sheet').addEventListener('click', e => { if (e.target === e.currentTarget && !e.currentTarget.querySelector('form')) e.currentTarget.close(); });
const closeSheet = () => $('#sheet').close();
const sheetHead = title => h('header', { class: 'top' }, h('h2', { id: 'sheetTitle' }, title), iconBtn('x', '閉じる', closeSheet));

function openNew(food = {}, message = '') { openSheet({ mode: 'new', fresh: true, message, food: { name: '', serving: 100, unit: 'g', kcal: null, protein: null, fat: null, carbs: null, source: '手登録', ...food } }); }

function openSheet({ mode, food, amount, meal, date = ui.date, fresh = false, message = '' }) {
  if (ui.view !== 'record' && mode !== 'edit') Object.assign(ui, { slot: ui.date === today() ? slotNow() : '朝' });
  const edit = mode === 'edit';
  const src = edit ? { name: meal.name || '', serving: meal.amount, unit: meal.unit || '', kcal: meal.kcal, protein: meal.protein, fat: meal.fat, carbs: meal.carbs } : food;
  const f = { slot: edit ? meal.slot : ui.slot, status: edit && !C.isEaten(meal) ? meal.status : '食べた' };
  // 量を変えたときの元の値。数字を手で直したら、その値が新しい元になる
  let base = { ...src };
  const startAmount = edit ? meal.amount : amount ?? src.serving;
  const text = (v, props = {}) => h('input', { type: 'text', value: v == null ? '' : String(v), autocomplete: 'off', ...props });
  const name = text(src.name, { required: true, maxlength: '80' });
  const amt = text(startAmount, { inputmode: 'decimal', class: 'num', 'aria-label': '量' });
  const unit = text(src.unit, { class: 'unit', 'aria-label': '単位（g・個など）', maxlength: '8' });
  const field = {};
  const shown = C.isNum(startAmount) && C.isNum(src.serving) ? C.scale(src, startAmount) : src;
  for (const key of ['kcal', 'protein', 'fat', 'carbs']) field[key] = text(shown[key], { inputmode: 'decimal', class: 'num', oninput: rebase });
  const memo = text(edit ? meal.memo : '', { maxlength: '200' });
  const check = (label, on) => { const i = h('input', { type: 'checkbox', role: 'switch', checked: !!on }); return { i, row: h('label', { class: 'switch' }, h('span', {}, label), i) }; };
  const heavy = check('重い食事', edit ? meal.heavy : src.heavy);
  const est = check('推定の数字', edit ? meal.estimated : false);
  const keep = check(fresh ? '登録して、次からも使う' : 'この数字で登録し直す', fresh);
  const err = h('p', { class: 'note danger', role: 'alert', hidden: true });

  const values = () => Object.fromEntries(Object.entries(field).map(([k, i]) => [k, C.toNum(i.value)]));
  function rebase() { base = { ...base, ...values(), serving: C.toNum(amt.value) || base.serving }; }
  function rescale() {
    const a = C.toNum(amt.value);
    if (a == null || a < 0 || !(base.serving > 0)) return;
    const v = C.scale(base, a);
    for (const k of Object.keys(field)) field[k].value = v[k] == null ? '' : v[k];
  }
  amt.addEventListener('input', () => { if (mode !== 'new') rescale(); });
  const step = dir => {
    const a = C.toNum(amt.value) || 0, by = /^(g|ml|グラム)$/i.test(unit.value.trim()) ? (a >= 100 ? 50 : 10) : a < 1 || (a === 1 && dir < 0) ? 0.5 : 1;
    amt.value = C.round1(Math.max(0, a + dir * by));
    if (mode === 'new') return;
    rescale();
  };
  const fail = m => { err.replaceChildren(icon('triangle-alert'), m); err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };

  function submit(e) {
    e.preventDefault();
    const v = values(), a = C.toNum(amt.value), title = name.value.trim();
    if (!title && (f.status === '食べた' || f.status === '予定')) return fail('名前を入れてください');
    if (amt.value.trim() && !(a > 0)) return fail('量は 0 より大きい数で入れてください');
    for (const [k, i] of Object.entries(field)) if ((i.value.trim() && v[k] == null) || v[k] < 0) return fail('栄養は 0 以上の数で入れてください。分からないときは空のままにします');
    const ops = [];
    let foodId = edit ? meal.foodId : src.id;
    if (!edit && keep.i.checked) {
      if (!(a > 0)) return fail('登録する食品は、1食分の量を入れてください');
      foodId ||= newId('food');
      const { id, ...rest } = src;
      ops.push({ type: 'food', food: { id: foodId, ...rest, name: title, serving: a, unit: unit.value.trim() || 'g', ...v, ...(heavy.i.checked ? { heavy: true } : { heavy: undefined }) } });
    }
    const next = { ...(edit ? meal : { id: newId('m') }), slot: f.slot, name: title, amount: a, unit: a == null ? undefined : unit.value.trim(), ...v,
      heavy: heavy.i.checked, estimated: est.i.checked, status: f.status === '食べた' ? undefined : f.status, memo: memo.value.trim() || undefined, foodId };
    if (a == null) delete next.amount;
    ops.push({ type: 'meal', date, meal: next });
    if (!commit(ops)) return;
    closeSheet();
    if (!edit) return recorded(date, f.slot, [next]);
    toast('直しました', [{ label: '元に戻す', run: () => { if (commit([{ type: 'meal', date, meal }])) draw(); } }]);
  }
  const remove = () => {
    if (!commit([{ type: 'meal-del', date, id: meal.id }])) return;
    closeSheet();
    toast(`${C.mealText(meal, false) || '記録'}を消しました`, [{ label: '元に戻す', run: () => { if (commit([{ type: 'meal', date, meal }])) draw(); } }]);
  };
  const removeFood = () => {
    if (!commit([{ type: 'food-del', id: src.id }])) return;
    closeSheet(); draw();
    toast(`${src.name}を食品リストから消しました。食べた記録は残っています`, [{ label: '元に戻す', run: () => { if (commit([{ type: 'food', food: src }])) draw(); } }]);
  };
  const statuses = ['食べた', '予定', ...(['未記録', 'なし'].includes(f.status) ? [f.status] : [])];
  showSheet(h('form', { class: 'stack', onsubmit: submit, novalidate: true },
    sheetHead(edit ? '記録を直す' : mode === 'new' ? '食品を登録して記録' : src.name),
    message && h('p', { class: 'note' }, icon('triangle-alert'), message),
    (edit || mode === 'new' || !src.name) && h('label', { class: 'field' }, '名前', name),
    h('div', { class: 'stack8' }, h('p', { class: 'lab' }, mode === 'new' ? '1食分の量' : '量'), h('div', { class: 'amount' }, iconBtn('minus', '量をへらす', () => step(-1), { class: 'iconBtn fill' }), amt, unit, iconBtn('plus', '量をふやす', () => step(1), { class: 'iconBtn fill' }))),
    h('div', { class: 'fields' }, h('label', {}, 'カロリー（kcal）', field.kcal), h('label', {}, h('span', { class: 'lab protein' }, h('i', { class: 'dot' }), 'たんぱく質（g）'), field.protein), h('label', {}, h('span', { class: 'lab fat' }, h('i', { class: 'dot' }), '脂質（g）'), field.fat), h('label', {}, h('span', { class: 'lab carbs' }, h('i', { class: 'dot' }), '炭水化物（g）'), field.carbs)),
    err,
    h('div', { class: 'actions' }, edit && h('button', { type: 'button', class: 'danger with', onclick: remove }, icon('trash-2'), '消す'), h('button', { type: 'submit', class: 'cta' }, edit ? '直す' : '記録する')),
    seg('sheetSlot', C.SLOTS, f.slot, v => { f.slot = v; }, '時間帯'),
    seg('status', statuses, f.status, v => { f.status = v; }, '食べたか、予定か'),
    h('div', {}, heavy.row, est.row, !edit && keep.row),
    h('label', { class: 'field' }, 'メモ', memo),
    src.source && h('p', { class: 'sub' }, `出典：${src.source}${src.barcode ? `（${src.barcode}）` : ''}`),
    !edit && src.id && h('button', { type: 'button', class: 'danger with', onclick: removeFood }, icon('trash-2'), '食品リストから消す')));
}

// ---- 写真 ------------------------------------------------------------------
/** 写真を出す img。端末に無ければ Cmd から取る */
function photoImg(id, cls) {
  const img = h('img', { class: cls, alt: '食事の写真' });
  cmd.photoBlob(id).then(b => { img.onload = img.onerror = () => URL.revokeObjectURL(img.src); img.src = URL.createObjectURL(b); }).catch(() => { img.alt = '写真を読み込めませんでした'; });
  return img;
}
const draftOf = p => C.draftFoods(p, state.foods.foods || [], table?.foods || []);
const sumKcal = list => list.reduce((a, x) => a + (x.kcal || 0), 0);
function photosCard() {
  if (!state.photos.length) return null;
  const line = p => (p.status === C.DRAFT ? ['下書きができました。', num(`約${C.fmt(sumKcal(draftOf(p)))}`), 'kcal'] : p.status === C.WAITING ? 'Ray が見るのを待っています' : p.error || '読み取れませんでした');
  return h('section', { class: 'section' }, h('h2', {}, '写真'), h('ul', { class: 'card list' }, state.photos.map(p => h('li', {},
    h('button', { type: 'button', class: 'day shot', onclick: () => openPhoto(p) }, photoImg(p.id, 'thumb'),
      h('span', { class: 'name' }, h('b', {}, `${dateLabel(p.date)}の${p.slot || '食事'}`), h('span', { class: 'sub' }, line(p))), icon('chevron-right'))))));
}
async function takePhoto() {
  if (!cmd.connected()) { toast('写真は、Cmd とつないでから使えます', [{ label: '設定を開く', run: () => go('settings') }]); return; }
  const file = await pickPhoto();
  if (!file) return;
  let blob;
  try { blob = await shrink(file); } catch { toast('この写真は開けませんでした。別の写真で試してください'); return; }
  const date = ui.date, f = { slot: date === today() ? slotNow() : '昼' }, url = URL.createObjectURL(blob);
  const note = h('input', { type: 'text', maxlength: '200', autocomplete: 'off', placeholder: '例：ご飯は大盛り、半分残した' });
  closeHook = () => URL.revokeObjectURL(url);
  showSheet(h('form', { class: 'stack', novalidate: true, onsubmit: async e => {
    e.preventDefault();
    const photo = { version: 1, id: newId('photo'), date, slot: f.slot, at: new Date().toISOString(), note: note.value.trim(), status: C.WAITING };
    try { await putPhoto(photo.id, blob); } catch { toast('端末の空きが足りず、写真を置けませんでした'); return; }
    if (!commit([{ type: 'photo', photo }])) return;
    closeSheet();
    toast('写真を送ります。下書きができたら、ここに出ます');
  } }, sheetHead(`${dateLabel(date)}の食事の写真`), h('img', { class: 'camera', src: url, alt: '選んだ写真' }),
  seg('photoSlot', C.SLOTS, f.slot, v => { f.slot = v; }, '時間帯'), h('label', { class: 'field' }, 'ひとこと（なくてもよい）', note),
  h('button', { type: 'submit', class: 'cta wide' }, '写真を送る'),
  h('p', { class: 'sub' }, '写真は Cmd に保存し、Ray が OpenAI の Codex に見せて栄養を見積もります。記録になるのは、あとで下書きを確かめたときです。')));
}
function openPhoto(p) {
  const restore = [{ type: 'photo', photo: p }];
  const drop = h('button', { type: 'button', class: 'danger with', onclick: () => {
    if (!commit([{ type: 'photo-del', id: p.id }])) return;
    closeSheet();
    toast('写真を捨てました', [{ label: '元に戻す', run: () => { if (commit(restore)) draw(); } }]);
  } }, icon('trash-2'), '捨てる');
  const head = sheetHead(`${dateLabel(p.date)}の${p.slot || '食事'}の写真`), img = photoImg(p.id, `camera${p.status === C.DRAFT ? ' low' : ''}`);
  if (p.status !== C.DRAFT) {
    const waiting = p.status === C.WAITING;
    showSheet(h('div', { class: 'stack' }, head, img, p.note && h('p', {}, `ひとこと：${p.note}`),
      h('p', { class: 'note' }, icon(waiting ? 'refresh-cw' : 'triangle-alert'), h('span', {}, waiting ? 'Mac で Ray が動いている間に、順番に見ます。アプリは閉じてかまいません。' : p.error || '読み取れませんでした')),
      h('div', { class: 'actions' }, drop, !waiting && h('button', { type: 'button', class: 'cta', onclick: () => { if (commit([{ type: 'photo-again', id: p.id }])) closeSheet(); } }, 'もう一度見てもらう')),
      h('button', { type: 'button', class: 'wide', onclick: () => { closeSheet(); openRecord(p.date, p.slot); } }, '手で記録する')));
    return;
  }
  const f = { slot: C.SLOTS.includes(p.slot) ? p.slot : '昼' };
  let rows = draftOf(p).map(food => ({ food, amount: food.serving }));
  const list = h('ul', { class: 'drafts' }), total = h('p', { class: 'sum' }), save = h('button', { type: 'button', class: 'cta', onclick: record }, '記録する');
  const now = r => C.scale(r.food, r.amount);
  function redraw() {
    const all = rows.map(now), g = k => C.fmt(all.reduce((a, v) => a + (v[k] || 0), 0));
    total.replaceChildren(h('span', { class: 'sub' }, 'た ', num(g('protein')), 'g　脂 ', num(g('fat')), 'g　炭 ', num(g('carbs')), 'g'), h('b', {}, '約', num(g('kcal')), small('kcal')));
    save.disabled = !rows.length || rows.some(r => !(r.amount > 0));
  }
  function row(r) {
    const kcal = h('b', { class: 'num' });
    const show = () => { const v = now(r).kcal; kcal.textContent = C.isNum(v) ? C.fmt(v) : '—'; redraw(); };
    const amt = h('input', { type: 'text', inputmode: 'decimal', class: 'num', value: String(r.amount), 'aria-label': `${r.food.name}の量（g）`, oninput: () => { r.amount = C.toNum(amt.value) || 0; show(); } });
    const step = d => { r.amount = C.round1(Math.max(0, r.amount + d * (r.amount >= 100 ? 50 : r.amount >= 30 ? 10 : r.amount >= 10 ? 5 : 1))); amt.value = r.amount; show(); };
    const li = h('li', {}, h('div', { class: 'draftHead' }, h('span', { class: 'name' }, h('b', {}, r.food.name), h('span', { class: 'sub' }, r.food.basis)),
      iconBtn('x', `${r.food.name}を外す`, () => { rows = rows.filter(x => x !== r); li.remove(); redraw(); }, { class: 'iconBtn fill' })),
    h('div', { class: 'amount' }, iconBtn('minus', `${r.food.name}をへらす`, () => step(-1), { class: 'iconBtn fill' }), amt, h('span', {}, 'g'), iconBtn('plus', `${r.food.name}をふやす`, () => step(1), { class: 'iconBtn fill' }), h('span', { class: 'draftKcal' }, kcal, small('kcal'))));
    show();
    return li;
  }
  function record() {
    const meals = rows.map(r => ({ id: newId('m'), slot: f.slot, name: r.food.name, amount: r.amount, unit: 'g', ...now(r), heavy: false, estimated: true, ...(r.food.foodId ? { foodId: r.food.foodId } : {}) }));
    if (!commit([...meals.map(meal => ({ type: 'meal', date: p.date, meal })), { type: 'photo-del', id: p.id }])) return;
    closeSheet();
    recorded(p.date, f.slot, meals, restore);
  }
  list.append(...rows.map(row));
  redraw();
  showSheet(h('div', { class: 'stack' }, head, img, p.comment && h('p', { class: 'note' }, icon('triangle-alert'), h('span', {}, p.comment)),
    list, total, seg('draftSlot', C.SLOTS, f.slot, v => { f.slot = v; }, '時間帯'), h('div', { class: 'actions' }, drop, save),
    h('button', { type: 'button', class: 'wide', onclick: () => { if (commit([{ type: 'photo-again', id: p.id }])) { closeSheet(); draw(); } } }, 'もう一度見てもらう'),
    h('p', { class: 'sub' }, '写真からの見積もりなので、「推定」として記録します。量を直すと、数字も変わります。')));
}

// ---- バーコード -------------------------------------------------------------
async function openScan() {
  if (ui.view !== 'record') Object.assign(ui, { slot: ui.date === today() ? slotNow() : '朝' });
  let stop = null, alive = true;
  const video = h('video', { class: 'camera', playsinline: true, muted: true, 'aria-label': 'カメラの映像' });
  const state_ = h('p', { role: 'status' }, 'バーコードを写してください');
  const code = h('input', { type: 'text', inputmode: 'numeric', class: 'num', 'aria-label': 'バーコードの番号', autocomplete: 'off' });
  const end = () => { alive = false; stop?.(); };
  const found = async value => {
    end();
    closeHook = () => { alive2 = false; };
    let alive2 = true;
    const mine = (state.foods.foods || []).find(x => x.barcode === value);
    if (mine) return openSheet({ mode: 'add', food: mine, amount: C.rankFoods([mine], state.data.days, today())[0].amount });
    state_.textContent = `${value} を調べています`;
    video.hidden = true;
    let food = null, note = 'この商品はまだ登録がありません。パッケージの栄養成分を入れると、次から使えます。';
    try { food = await lookupBarcode(value); } catch { note = 'Open Food Facts につながりませんでした。パッケージの栄養成分を入れると、次から使えます。'; }
    if (!alive2) return;
    if (food?.name && C.isNum(food.kcal)) openSheet({ mode: 'add', food, fresh: true, message: '数字は登録した人によります。パッケージと合っているか見てください。' });
    else openNew({ ...(food || {}), name: food?.name || '', barcode: value, source: food ? food.source : '手登録' }, food ? '商品は見つかりましたが、名前か栄養がそろっていません。パッケージを見て足してください。' : note);
  };
  closeHook = end;
  showSheet(h('form', { class: 'stack', novalidate: true, onsubmit: e => {
    e.preventDefault();
    const v = code.value.normalize('NFKC').replace(/\D/g, '');
    if (C.validBarcode(v)) found(v); else state_.textContent = '番号が正しくないようです。8桁か13桁の番号を確かめてください';
  } }, sheetHead('バーコードを読み取る'), video, state_, h('label', { class: 'field' }, '読み取れないときは番号を入れる', code), h('button', { type: 'submit', class: 'cta wide' }, '番号で探す')));
  try { const s = await startScan(video, found); if (alive) stop = s; else s(); }
  catch (e) { if (alive) { video.hidden = true; state_.textContent = e.message; } }
}

// ---- 週 --------------------------------------------------------------------
function weekView() {
  const days = C.weekDays(ui.week), thisWeek = C.mondayOf(today());
  const list = days.map(d => { const day = dayOf(d), t = C.dayTotal(day), rules = C.rulesFor(state.data, d); return { d, day, t, goal: rules ? C.kcalGoal(rules, t.heavy || 0) : null, rules }; });
  const known = list.filter(x => x.t.has && x.goal != null);
  const total = list.reduce((a, x) => a + (x.t.kcal || 0), 0);
  const lastRules = list.at(-1).rules || list[0].rules;
  const weekGoal = lastRules?.weekKcal ?? (list.every(x => x.goal != null) ? list.reduce((a, x) => a + x.goal, 0) : null);
  const diff = known.reduce((a, x) => a + x.t.kcal - x.goal, 0);
  const about = list.some(x => x.t.estimated || x.t.planned) ? '約' : '';
  const signed = v => (Math.round(v) === 0 ? 'ちょうど' : [num(C.fmt(Math.abs(v))), `kcal ${v > 0 ? '多い' : '少ない'}`]);
  const heavy = list.reduce((a, x) => a + (x.t.heavy || 0), 0);
  const move = n => go('week', { week: C.addDays(ui.week, n * 7) });
  const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const stat = (k, v, unit, foot) => h('div', { class: 'stat' }, h('p', { class: 'k' }, k), h('p', { class: 'v' }, v, h('small', {}, unit)), foot && h('p', { class: 'f' }, foot));
  const gap = v => [num(C.fmt(Math.abs(v))), v > 0 ? 'kcal 多い' : 'kcal 少ない'];
  const goalDay = list.find(x => x.goal != null)?.goal, max = Math.max(goalDay || 0, ...list.map(x => x.t.kcal || 0)) * 1.12;
  return [
    h('header', { class: 'top' }, h('h1', {}, ui.week === thisWeek ? '今週' : `${md(days[0])}〜${md(days[6])}`), iconBtn('chevron-left', '前の週', () => move(-1)), iconBtn('chevron-right', '次の週', () => move(1), { disabled: ui.week >= thisWeek })),
    h('div', { id: 'sync' }),
    h('div', { class: 'stats' },
      stat('週の合計', [known.length && about ? h('small', {}, about) : '', num(C.fmt(total))], 'kcal', `記録した${known.length}日分`),
      weekGoal != null && stat('1週間の目安', num(C.fmt(weekGoal)), 'kcal', known.length ? h('span', {}, gap(total - weekGoal)) : null),
      known.length > 0 && stat('記録した日だけの差', num(C.fmt(Math.abs(diff))), 'kcal', Math.round(diff) === 0 ? '枠とちょうど' : `枠より${diff > 0 ? '多い' : '少ない'}`),
      (known.length > 0 || heavy > 0) && stat('重い食事', num(heavy), '回', lastRules?.heavyPerWeek ? `週${lastRules.heavyPerWeek}回まで` : null)),
    known.length > 0 && h('section', { class: 'card', 'aria-hidden': 'true' }, h('h2', { class: 'headRow' }, 'カロリー'),
      h('div', { class: 'plot' }, goalDay && h('b', { style: `bottom:${goalDay / max * 100}%` }), list.map(({ d, t }) => h('div', { class: d === today() ? 'now' : '' }, t.has && [num(C.fmt(t.kcal)), h('i', { style: `height:${t.kcal / max * 100}%` })]))),
      h('div', { class: 'axis' }, days.map(d => h('span', {}, C.weekday(d)))),
      goalDay && h('p', { class: 'sub', style: 'font-size:12px' }, '点線は1日の枠 ', num(C.fmt(goalDay)), 'kcal')),
    h('section', { class: 'section' }, h('h2', {}, '日ごと'), h('ul', { class: 'card list' }, list.map(({ d, day, t, goal }) => h('li', {}, h('button', { type: 'button', class: 'day', disabled: d > today(), onclick: () => go('today', { date: d }) },
      h('span', { class: 'row' }, h('span', { class: 'b' }, num(md(d)), `（${C.weekday(d)}）`), t.has ? h('span', { class: 'b kcal' }, t.estimated || t.planned ? '約' : '', num(C.fmt(t.kcal)), small(`kcal${t.planned ? '（予定を含む）' : ''}`)) : h('span', { class: 'sub' }, d > today() ? 'これから' : day?.meals?.length ? 'カロリー未入力' : '未記録')),
      t.has && h('span', { class: 'row' }, h('span', { class: 'mix' }, C.NUTRIENTS.map(n => h('span', { class: n.key }, h('i', { class: 'dot' }), n.label[0], ' ', num(t[n.key] == null ? '—' : C.fmt(t[n.key])), 'g'))), goal != null && h('span', {}, signed(t.kcal - goal))),
      t.heavy > 0 && h('span', { class: 'tags' }, tag('flame', `重い食事 ${t.heavy}回`)), t.missing.length > 0 && t.has && h('span', { class: 'tags' }, tag('triangle-alert', `${t.missing.join('・')}は含まない`))))))),
    known.length > 0 && h('p', { class: 'sub' }, 'た＝たんぱく質、脂＝脂質、炭＝炭水化物'),
  ];
}

// ---- 設定 ------------------------------------------------------------------
function settingsView() {
  const s = cmd.getSettings(), c = cmd.getCache(), r = state.data.rules;
  const token = h('input', { type: 'password', autocomplete: 'off', placeholder: s.token ? '保存してあります' : 'github_pat_' });
  const repo = h('input', { type: 'text', value: s.repo, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  const save = e => {
    e.preventDefault();
    const t = token.value.trim() || s.token, name = repo.value.trim();
    if (!t) return toast('トークンを入れてください');
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) return toast('リポジトリは「持ち主/名前」の形で入れてください');
    cmd.setSettings({ ...s, token: t, repo: name });
    draw();
    sync(true);
  };
  return [
    h('header', { class: 'top' }, iconBtn('arrow-left', '戻る', () => go('today')), h('h1', {}, '設定')),
    h('div', { id: 'sync' }),
    h('form', { class: 'card stack', onsubmit: save, novalidate: true }, h('h2', {}, 'Cmd とつなぐ'),
      h('p', { class: 'note' }, icon(cmd.connected() && c ? 'cloud-check' : 'cloud-off'), h('span', {}, cmd.connected() && c ? `つながっています。最後に読んだのは ${new Date(c.at).toLocaleString('ja-JP')}` : 'まだつながっていません')),
      h('label', { class: 'field' }, 'トークン', token),
      h('label', { class: 'field' }, 'リポジトリ', repo),
      h('p', { class: 'sub' }, 'GitHub の Fine-grained personal access token です。対象は Cmd だけ、権限は Contents の Read and write にします。トークンはこの端末の中にだけ保存します。'),
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'cta' }, '保存してつなぐ'), cmd.connected() && h('button', { type: 'button', class: 'danger', onclick: () => {
        const n = cmd.getOps().length;
        if (!confirm(`この端末からトークンと Cmd の控えを消します。Cmd の記録は残ります。${n ? `\nまだ保存していない ${n}件は、この端末に残ります。` : ''}`)) return;
        cmd.disconnect(); state = cmd.currentState(); ui.sync = { busy: false, error: '' }; draw(); toast('つなぐのをやめました');
      } }, 'やめる'))),
    r && h('section', { class: 'card stack' }, h('h2', {}, `いまの枠（${r.label || ''}）`),
      h('div', {}, h('p', { class: 'sum' }, 'カロリー', num(C.goalText(r.kcal, 'kcal'), 'b')), C.NUTRIENTS.filter(n => r[n.key] != null).map(n => h('p', { class: 'sum' }, n.label, num(C.goalText(r[n.key], 'g'), 'b')))),
      r.note && h('p', {}, r.note),
      h('p', { class: 'sub' }, '枠は Cmd の Data/shokuji.json の rules を書きかえると変わります。'),
      (state.data.plannedRules || []).map(p => h('p', {}, `予定：${p.from} から ${p.label}、1日 ${C.goalText(p.kcal, 'kcal')}`)),
      h('h2', {}, '枠を変えた記録'), h('ul', { class: 'history' }, [...(state.data.rulesHistory || [])].reverse().map(x => h('li', {}, h('b', {}, x.date || '日付の記録なし'), h('br'), x.change, h('br'), h('span', { class: 'sub' }, `理由：${x.reason || '記入なし'}`))))),
    h('section', { class: 'card stack8' }, h('h2', {}, 'データの出典'),
      h('p', {}, '食品成分表：日本食品標準成分表（八訂）増補2023年（文部科学省）から引用。可食部100gあたりの値です。'),
      h('p', {}, 'バーコードの商品：', h('a', { href: 'https://world.openfoodfacts.org', rel: 'noopener', target: '_blank' }, 'Open Food Facts'), '（Open Database License）')),
  ];
}

// ---- はじめる ---------------------------------------------------------------
draw();
sync();
sweepPhotos(new Set([...state.photos.map(p => p.id), ...cmd.getOps().filter(o => o.type === 'photo').map(o => o.photo.id)])).catch(() => {});
addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  // 開いたまま日付が変わったら、今日に合わせ直す
  if (ui.known !== today()) { if (ui.date === ui.known && ui.view === 'today') { ui.date = today(); draw(); } ui.known = today(); }
  sync();
});
addEventListener('storage', e => { if (e.key?.startsWith('mealog.')) { state = cmd.currentState(); if (ui.view !== 'record' && !$('#sheet').open) draw(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
