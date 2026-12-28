// 計算と、食事ログ（Markdown）の読み書き。画面にも通信にも触らない（test/ で確かめる）

export const PATHS = {
  data: 'Data/shokuji.json',
  foods: 'Data/shokuji-foods.json',
  sync: 'Data/shokuji-sync.json',
  log: 'Notes/食事ログ.md',
};
/** 写真と、Ray が書く下書き。1枚につき <id>.jpg と <id>.json */
export const PHOTOS = 'Data/shokuji-photos';
/** 外食の公式の栄養（tools/build-gaishoku.py で作る）。店のサイトは複製して配れないので、Cmd にだけ置く */
export const GAISHOKU = 'Data/shokuji-gaishoku.json';
export const WAITING = '待ち', DRAFT = '下書き';
export const SLOTS = ['朝', '昼', '間食', '夜', '夜食'];
export const NUTRIENTS = [
  { key: 'protein', label: 'たんぱく質' },
  { key: 'fat', label: '脂質' },
  { key: 'carbs', label: '炭水化物' },
];
const KEYS = ['kcal', 'protein', 'fat', 'carbs'];
const WEEK = '月火水木金土日';

// ---- 日付（端末の時計。UTC にすると朝に前の日になるので使わない）----------
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
export const weekday = s => WEEK[(parseDay(s).getDay() + 6) % 7];
export const mondayOf = s => addDays(s, -((parseDay(s).getDay() + 6) % 7));
export const weekDays = monday => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

// ---- 数 --------------------------------------------------------------------
export const isNum = v => typeof v === 'number' && Number.isFinite(v);
export const round1 = v => Math.round(v * 10) / 10;
export const toNum = v => {
  const s = String(v ?? '').normalize('NFKC').replace(/,/g, '').trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
export const fmt = v => Math.round(v).toLocaleString('en-US');
export const fmt1 = v => round1(v).toLocaleString('en-US');

/** 量が変わったときの栄養（1食分の値 × 量 ÷ 1食分の量） */
export function scale(food, amount) {
  const k = food.serving > 0 ? amount / food.serving : 1;
  const out = {};
  for (const key of KEYS) out[key] = isNum(food[key]) ? (key === 'kcal' ? Math.round(food[key] * k) : round1(food[key] * k)) : null;
  return out;
}

// ---- 枠 --------------------------------------------------------------------
/** その日の枠。履歴に、その日より前から始まったものがあればそれを使う */
export function rulesFor(data, date) {
  const now = data?.rules;
  if (!now) return null;
  if (!now.from || date >= now.from) return now;
  const old = (data.rulesHistory || []).map(h => h.rules).filter(r => r && r.from !== now.from && (!r.from || r.from <= date))
    .sort((a, b) => (a.from || '').localeCompare(b.from || ''));
  return old.at(-1) || null;
}
export const range = v => (Array.isArray(v) ? [v[0] ?? null, v[1] ?? null] : isNum(v) ? [v, v] : [null, null]);
/** 残りの計算に使う数（幅があれば上） */
export const goalOf = v => { const [lo, hi] = range(v); return hi ?? lo; };

/** その日の kcal の枠。前の減量期のように、重い食事の回数で変わる枠にも対応する */
export function kcalGoal(rules, heavy = 0) {
  const list = rules?.kcalByHeavy;
  if (Array.isArray(list) && list.length) return list[Math.min(heavy, list.length - 1)];
  return goalOf(rules?.kcal);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rangeText = (v, unit) => {
  const [lo, hi] = range(v);
  if (lo == null && hi == null) return '';
  if (hi == null) return `${fmt(lo)}${unit}以上`;
  return lo === hi || lo == null ? `約${fmt(hi)}${unit}` : `${fmt(lo)}〜${fmt(hi)}${unit}`;
};
export const goalText = rangeText;
export function rulesLine(r) {
  const kcal = rangeText(r.kcal, 'kcal').replace(/^約?/, '約');
  const parts = [`1日${kcal}`, ...NUTRIENTS.filter(n => r[n.key] != null).map(n => n.label + rangeText(r[n.key], 'g'))];
  return `- 目安（${r.from || ''}〜${r.label || ''}）：${parts.join('、')}${r.note ? `。${r.note}` : ''}`;
}
/** TEDDY／Ray が rules だけ書きかえて履歴を忘れたとき、変わった所を履歴に足す */
export function fillRulesHistory(data, today) {
  if (!data.rules) return false;
  const hist = data.rulesHistory || (data.rulesHistory = []);
  const last = hist.at(-1);
  if (last && same(last.rules, data.rules)) return false;
  const names = { label: '呼び名', from: '始める日', kcal: 'kcal', protein: 'たんぱく質', fat: '脂質', carbs: '炭水化物', note: 'メモ' };
  const prev = last?.rules || {};
  const change = Object.keys({ ...prev, ...data.rules }).filter(k => !same(prev[k], data.rules[k]))
    .map(k => `${names[k] || k}：${JSON.stringify(prev[k] ?? null)} → ${JSON.stringify(data.rules[k] ?? null)}`).join('、');
  hist.push({ date: today, change, reason: '（理由の記入なし。アプリが変更に気づいて足した）', rules: structuredClone(data.rules) });
  return true;
}

// ---- 1日の合計 -------------------------------------------------------------
const NOT_EATEN = new Set(['予定', '未記録', 'なし']);
export const isEaten = m => !NOT_EATEN.has(m.status);

/**
 * 1日の合計。
 * - base：内訳が分からない日の合計（前の記録の取り込みや Ray の記録）。食事ごとの数字はこれに足す
 * - 数字の無い食事は、base があればその中に入っているとみなす。無ければ missing に出す
 */
export function dayTotal(day) {
  const meals = day?.meals || [];
  const base = day?.base || null;
  const eaten = meals.filter(isEaten);
  const out = { missing: [], estimated: !!base?.estimated, planned: !!base?.planned, note: base?.note || '', has: false, partial: {} };
  for (const key of KEYS) {
    let sum = isNum(base?.[key]) ? base[key] : null;
    for (const m of eaten) if (isNum(m[key])) sum = (sum ?? 0) + m[key];
    out[key] = sum == null ? null : round1(sum);
    out.partial[key] = !isNum(base?.[key]) && eaten.some(m => !isNum(m[key]));
  }
  if (!isNum(base?.kcal)) out.missing = eaten.filter(m => !isNum(m.kcal)).map(m => mealText(m, false));
  out.estimated ||= eaten.some(m => m.estimated);
  out.has = out.kcal != null;
  const marked = meals.filter(m => typeof m.heavy === 'boolean');
  out.heavy = marked.length ? marked.filter(m => m.heavy && isEaten(m)).length : null;
  out.plannedMeals = meals.filter(m => m.status === '予定');
  return out;
}

// ---- 食事ログの表 ----------------------------------------------------------
const cellSafe = s => String(s ?? '').replace(/\|/g, '／').replace(/\s*\n\s*/g, ' ').trim();
export function mealText(m, withNotes = true) {
  let t = m.name || '';
  if (isNum(m.amount)) t += `${fmt1(m.amount)}${m.unit || ''}`;
  if (!withNotes) return cellSafe(t);
  if (m.status === '未記録' || m.status === 'なし') t = t || m.status;
  const notes = [m.memo, m.status === '予定' ? '予定' : '', m.estimated && isEaten(m) ? '推定' : ''].filter(x => x && !t.includes(x)).filter((x, i, a) => i === 0 || !a[0].includes(x));
  return cellSafe(t + (notes.length ? `（${[...new Set(notes)].join('・')}）` : ''));
}
export function memoText(day) {
  const groups = [];
  for (const slot of ['', ...SLOTS]) {
    const list = (day?.meals || []).filter(m => (SLOTS.includes(m.slot) ? m.slot : '') === slot);
    if (list.length) groups.push((slot ? `${slot}：` : '') + list.map(m => mealText(m)).join('・'));
  }
  return [groups.join('、'), cellSafe(day?.memo)].filter(Boolean).join('。');
}
export function dayRow(date, day) {
  const t = dayTotal(day);
  const about = t.estimated || t.planned ? '約' : '';
  const notes = [t.note, t.planned && !t.note ? '予定' : '', t.missing.length && t.has ? `${t.missing.join('・')}は含まない` : ''].filter(Boolean);
  const kcal = t.has ? `${about}${fmt(t.kcal)}${notes.length ? `（${notes.join('）（')}）` : ''}` : '';
  const protein = t.protein != null ? `${about}${fmt(t.protein)}g` : '';
  const [, m, d] = date.split('-');
  return `| ${m}/${d}（${weekday(date)}） | ${cellSafe(kcal)} | ${protein} | ${t.heavy ?? ''} | ${memoText(day)} |`;
}
const cellsOf = line => line.trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim());
export const normRow = line => { const c = cellsOf(line); return c.slice(1, 5).concat(['', '', '', '']).slice(0, 4).join('|').replace(/\s+/g, ' '); };

/** 表の行を日付ごとに拾う。12/21 の形は、上の「## 2026-12-21週」の見出しから年を決める */
export function logRows(md) {
  const rows = {};
  let monday = null;
  md.split('\n').forEach((line, index) => {
    const h = line.match(/^##\s+(\d{4}-\d{2}-\d{2})週/);
    if (h) { monday = h[1]; return; }
    if (/^##\s/.test(line)) { monday = null; return; }
    if (!monday || !line.trim().startsWith('|')) return;
    const c = cellsOf(line);
    if (c.length < 5) return;
    const full = c[0].match(/^(\d{4}-\d{2}-\d{2})/);
    const short = c[0].match(/^(\d{1,2})\/(\d{1,2})/);
    const date = full ? full[1] : short && weekDays(monday).find(d => d.slice(5) === `${pad(short[1])}-${pad(short[2])}`);
    if (date) rows[date] = { line, index };
  });
  return rows;
}

const weekHead = monday => `## ${monday}週（${monday.slice(5).replace('-', '/')}〜${addDays(monday, 6).slice(5).replace('-', '/')}）`;
const LOG_HEAD = `---\ntags: [プライベート]\n---\n\n# 食事ログ\n\nカロリー状況をここで一目で分かるようにするための記録。[[減量]] の運用ログ。\n\n## 運用ルール\n\n- 目安\n`;

/** JSON から食事ログを作り直す。表の行と目安の行だけを入れかえ、ほかの文章はそのまま残す */
export function renderLog(md, data, today) {
  const lines = (md || LOG_HEAD).replace(/\n+$/, '').split('\n');
  if (data.rules) {
    const i = lines.findIndex(l => /^\s*-\s*目安/.test(l));
    if (i >= 0) lines[i] = rulesLine(data.rules);
  }
  const dates = Object.keys(data.days || {});
  const mondays = [...new Set([...dates, today].map(mondayOf))].sort();
  for (const monday of mondays) {
    const at = lines.findIndex(l => l.startsWith(`## ${monday}週`));
    if (at < 0) {
      const block = [weekHead(monday), '', '| 日付 | 合計kcal | たんぱく質 | 重い食事 | メモ |', '|---|---|---|---|---|', ...weekDays(monday).map(d => dayRow(d, data.days?.[d])), ''];
      // 週は古い順に並んでいる。次の週の見出しがあればその前に入れる
      const next = lines.findIndex(l => { const h = l.match(/^## (\d{4}-\d{2}-\d{2})週/); return h && h[1] > monday; });
      if (next >= 0) lines.splice(next, 0, ...block);
      else lines.push('', ...block.slice(0, -1));
      continue;
    }
    let end = at + 1;
    while (end < lines.length && !/^## /.test(lines[end])) end++;
    const rows = logRows(lines.slice(at, end).join('\n'));
    const first = lines.findIndex((l, i) => i > at && i < end && /^\|\s*:?-/.test(l));
    if (first < 0) continue;
    let last = first;
    while (last + 1 < end && lines[last + 1].trim().startsWith('|')) last++;
    const body = weekDays(monday).map(d => (data.days?.[d] ? dayRow(d, data.days[d]) : rows[d]?.line ?? dayRow(d)));
    lines.splice(first + 1, last - first, ...body);
  }
  return lines.join('\n') + '\n';
}

// ---- 手で書き足された行を JSON に取り込む ------------------------------------
const SLOT_ALIAS = { 朝: '朝', 昼: '昼', 夜: '夜', 夕: '夜', 間食: '間食', おやつ: '間食', 夜食: '夜食' };
const SEG = /(^|[、。]\s*)(朝|昼|夜食|夜|夕|間食|おやつ)[：:]/g;
export function hash(s) { let h = 5381; for (const c of s) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36); }

/** 「朝：卵3個、昼：なし」→ 食事の並び。食べ物に見えない文は memo に回す */
export function parseMemo(text, date) {
  const marks = [...text.matchAll(SEG)];
  const meals = [];
  const head = text.slice(0, marks.length ? marks[0].index : undefined).replace(/[、。\s]+$/, '');
  let memo = '';
  const push = (slot, raw) => {
    const name = raw.replace(/^[、。\s]+|[、。\s]+$/g, '');
    if (!name) return;
    const status = /^(なし|抜き)/.test(name) ? 'なし' : /^未記録/.test(name) ? '未記録' : /予定/.test(name) ? '予定' : undefined;
    meals.push({ id: `log-${hash(date + slot + name + meals.length)}`, slot, name, kcal: null, protein: null, fat: null, carbs: null,
      ...(status ? { status } : {}), estimated: !status || status === '予定' });
  };
  if (head) { if (/\d\s*(g|個|杯|枚|本|パック|食|膳|缶|袋|切れ)|[一二三半](個|杯|膳)/.test(head) || !marks.length) push('', head); else memo = head; }
  marks.forEach((m, i) => push(SLOT_ALIAS[m[2]], text.slice(m.index + m[0].length, marks[i + 1]?.index)));
  return { meals, memo };
}
const cellNum = s => { const m = String(s || '').normalize('NFKC').match(/\d[\d,]*(?:\.\d+)?/); return m ? Number(m[0].replace(/,/g, '')) : null; };

/**
 * 前にアプリが書いた行（sync.rows）と今の行がちがう日は、Ray や人が直した日。その分を data に入れる
 * 返すのは、取り込んだ日付
 */
export function importLog(data, sync, md) {
  const changed = [];
  data.days ||= {};
  for (const [date, { line }] of Object.entries(logRows(md))) {
    const day = data.days[date];
    const before = sync?.rows?.[date] ?? (day ? dayRow(date, day) : dayRow(date));
    if (normRow(before) === normRow(line)) continue;
    if (day && normRow(dayRow(date, day)) === normRow(line)) continue;
    const [k0, p0, , m0 = ''] = cellsOf(before).slice(1);
    const [k1, p1, , m1 = ''] = cellsOf(line).slice(1);
    const target = data.days[date] ||= { meals: [] };
    target.meals ||= [];
    const added = m0 === '' || m1.startsWith(m0) ? m1.slice(m0.length).replace(/^[、。\s]+/, '') : null;
    const oldK = cellNum(k0), oldP = cellNum(p0), newK = cellNum(k1), newP = cellNum(p1);
    const delta = { kcal: newK == null ? null : newK - (oldK ?? 0), protein: newP == null ? null : newP - (oldP ?? 0) };
    const hadUncounted = oldK == null && target.meals.some(m => isEaten(m) && !isNum(m.kcal));
    let fresh = [];
    if (added == null) {
      target.memo = [target.memo, `食事ログの手直し：${m1}`].filter(Boolean).join('。');
    } else if (added) {
      const parsed = parseMemo(added, date);
      fresh = parsed.meals.filter(m => !target.meals.some(x => x.id === m.id));
      target.meals.push(...fresh);
      if (parsed.memo) target.memo = [target.memo, parsed.memo].filter(Boolean).join('。');
    }
    const left = /は含まない/.test(k1) && !/は含まない/.test(k0);
    if (delta.kcal || delta.protein) {
      const one = fresh.filter(isEaten);
      if (one.length === 1 && !hadUncounted && !left) Object.assign(one[0], { kcal: delta.kcal, protein: delta.protein });
      else {
        const b = target.base ||= { estimated: true };
        for (const key of ['kcal', 'protein']) if (delta[key]) b[key] = round1((b[key] ?? 0) + delta[key]);
        if (left) b.note = (k1.match(/[（(]([^（()）]*は含まない)[）)]/) || [])[1] || b.note;
      }
    }
    changed.push(date);
  }
  return changed;
}
export function syncRows(data, md) {
  const rows = {};
  for (const [date, { line }] of Object.entries(logRows(md))) if (data.days?.[date]) rows[date] = line;
  return { note: 'アプリが使うファイル。食事ログ.md を最後に書いたときの行。Ray や人が書き足した分を見つけるために使う（手で直さない）', rows };
}

// ---- 変更（端末にためて、Cmd に届くまで何度でも当て直せる形）------------------
export function applyOp(state, op) {
  const { data, foods } = state;
  data.days ||= {};
  foods.foods ||= [];
  if (op.type === 'meal') {
    const day = data.days[op.date] ||= { meals: [] };
    day.meals ||= [];
    const i = day.meals.findIndex(m => m.id === op.meal.id);
    if (i >= 0) day.meals[i] = op.meal; else day.meals.push(op.meal);
  } else if (op.type === 'meal-del') {
    const day = data.days[op.date];
    if (day) day.meals = (day.meals || []).filter(m => m.id !== op.id);
  } else if (op.type === 'food') {
    const i = foods.foods.findIndex(f => f.id === op.food.id);
    if (i >= 0) foods.foods[i] = op.food; else foods.foods.push(op.food);
  } else if (op.type === 'food-del') {
    foods.foods = foods.foods.filter(f => f.id !== op.id);
  } else if (op.type === 'photo') {
    // もうあるものは上書きしない（送り直しのとき、Ray の下書きを消さないように）
    state.photos ||= [];
    if (!state.photos.some(p => p.id === op.photo.id)) state.photos.push(op.photo);
  } else if (op.type === 'photo-del') {
    state.photos = (state.photos || []).filter(p => p.id !== op.id);
  } else if (op.type === 'photo-again') {
    state.photos = (state.photos || []).map(p => { if (p.id !== op.id || p.status === WAITING) return p; const { error, items, comment, by, analyzedAt, ...rest } = p; return { ...rest, status: WAITING }; });
  }
  return state;
}

// ---- 食品 ------------------------------------------------------------------
/** よく使う順。食事の記録から数えるので、TEDDY／Ray が足した分も入る */
export function rankFoods(foods, days, today) {
  const use = new Map();
  for (const [date, day] of Object.entries(days || {})) for (const m of day.meals || []) {
    const key = m.foodId || m.name;
    if (!key || !isEaten(m)) continue;
    const u = use.get(key) || { score: 0, last: '', amount: null };
    const age = Math.max(0, (parseDay(today) - parseDay(date)) / 864e5);
    u.score += 1 / (1 + age / 30); // 最近使ったものを少し重く
    if (date >= u.last) { u.last = date; if (isNum(m.amount)) u.amount = m.amount; }
    use.set(key, u);
  }
  return foods.map(food => {
    const a = use.get(food.id), b = use.get(food.name);
    const u = a && b ? (a.last >= b.last ? { ...a, score: a.score + b.score } : { ...b, score: a.score + b.score }) : a || b;
    return { food, score: u?.score || 0, last: u?.last || '', amount: u?.amount ?? food.serving };
  }).sort((x, y) => y.score - x.score || y.last.localeCompare(x.last) || x.food.name.localeCompare(y.food.name, 'ja'));
}

const SAME_WORDS = [['ご飯', 'ごはん', 'ライス', '白米', '水稲めし'], ['鶏', 'とり', 'チキン', 'にわとり'], ['豚', 'ぶた', 'ポーク'], ['牛肉', 'うし', 'ビーフ'],
  ['卵', '玉子', 'たまご', '鶏卵'], ['胸', 'むね'], ['腿', 'もも'], ['鮭', 'さけ', 'サーモン'], ['鯖', 'さば'], ['鮪', 'まぐろ'], ['芋', 'いも'], ['葱', 'ねぎ'],
  ['人参', 'にんじん'], ['大根', 'だいこん'], ['豆腐', 'とうふ'], ['蕎麦', 'そば'], ['饂飩', 'うどん'], ['林檎', 'りんご'], ['海老', 'えび'], ['蛸', 'たこ'], ['烏賊', 'いか'], ['白菜', 'はくさい'], ['玉ねぎ', 'たまねぎ'], ['牛乳', '普通牛乳'], ['焼き', '焼'], ['納豆', 'なっとう'], ['味噌', 'みそ'], ['砂糖', 'さとう'], ['鰯', 'いわし'], ['鯵', 'あじ'], ['茄子', 'なす'], ['苺', 'いちご'], ['蜜柑', 'みかん'], ['南瓜', 'かぼちゃ'],
  ['マクドナルド', 'マック'], ['すき家', 'すき屋'], ['吉野家', '吉牛', 'よしのや'], ['松屋', 'まつや'], ['牛丼', '牛めし', '牛飯']];
export const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s・,、()（）]/g, '');
const WORDS = SAME_WORDS.map(g => g.map(norm));
/** 言いかえも含めて探す。「鶏胸肉」のように続けて書いても、知っている言葉で区切って探す */
export function matcher(query) {
  const terms = [];
  for (const word of String(query).normalize('NFKC').split(/\s+/).map(norm).filter(Boolean)) {
    const found = [];
    let rest = word;
    for (const g of WORDS) for (const w of [...g].sort((a, b) => b.length - a.length)) {
      if (rest.includes(w)) { found.push(g); rest = rest.replace(w, '\u0001'); break; }
    }
    const extra = rest.split('\u0001').filter(x => x && !(found.length && /^(肉|の|身)$/.test(x)));
    terms.push({ word, groups: [...found, ...extra.map(x => [x])] });
  }
  return name => {
    const n = norm(name);
    return terms.length > 0 && terms.every(t => n.includes(t.word) || (t.groups.length && t.groups.every(g => g.some(w => n.includes(w)))));
  };
}
export function searchTable(table, query, limit = 40) {
  const hit = matcher(query), q = norm(query), out = [];
  for (const f of table) if (hit(f[1])) out.push(f);
  return out.sort((a, b) => (norm(b[1]).includes(q) - norm(a[1]).includes(q)) || a[1].length - b[1].length).slice(0, limit);
}
export const fromTable = f => ({ name: f[1], serving: 100, unit: 'g', kcal: f[2], protein: f[3], fat: f[4], carbs: f[5], source: `成分表 ${f[0]}` });

/** 外食の1行 [店, 商品, kcal, たんぱく質, 脂質, 炭水化物] を、成分表と同じ並びにして探せるようにする */
export const shopTable = doc => (Array.isArray(doc?.foods) ? doc.foods : []).filter(f => Array.isArray(f) && f[0] && f[1] && isNum(f[2])).map(f => [f[0], `${f[0]} ${f[1]}`, ...f.slice(2, 6)]);
export const fromShop = (f, date) => ({ name: f[1], serving: 1, unit: '食', kcal: f[2], protein: f[3], fat: f[4], carbs: f[5], source: `${f[0]}公式 ${date || ''}`.trim() });

/** 写真の下書き → 食品の形。数字は、自分の食品リスト → 成分表 → AI の見立て の順に使う。
    成分表は、AI の見立てと 100g あたりのカロリーが大きく違うときは、別の食べ物とみなして使わない */
export function draftFoods(photo, foods, table) {
  return (photo.items || []).filter(x => x && x.name && x.grams > 0).map(x => {
    const ai = { name: String(x.name), serving: x.grams, unit: 'g', kcal: isNum(x.kcal) ? x.kcal : null, protein: isNum(x.protein) ? x.protein : null, fat: isNum(x.fat) ? x.fat : null, carbs: isNum(x.carbs) ? x.carbs : null };
    const mine = x.list && foods.find(f => norm(f.name) === norm(x.list) && /^(g|グラム)$/i.test(f.unit) && f.serving > 0 && isNum(f.kcal));
    if (mine) return { ...ai, ...scale(mine, x.grams), name: mine.name, foodId: mine.id, basis: '食品リスト' };
    const per = ai.kcal == null ? null : ai.kcal / x.grams * 100;
    const hit = x.table && per != null && searchTable(table, x.table, 10).find(f => isNum(f[2]) && Math.abs(f[2] - per) <= Math.max(15, per * 0.35));
    if (hit) return { ...ai, ...scale(fromTable(hit), x.grams), basis: `成分表：${hit[1]}` };
    return { ...ai, basis: 'AI の見立て' };
  });
}

/** Open Food Facts の答え → 食品。1食分の表示がそろっていればそれを、無ければ 100g あたりを使う */
export function fromOpenFoodFacts(json, barcode) {
  const p = json?.product;
  if (!p) return null;
  const n = p.nutriments || {};
  const pick = s => ({ kcal: n[`energy-kcal${s}`], protein: n[`proteins${s}`], fat: n[`fat${s}`], carbs: n[`carbohydrates${s}`] });
  const clean = v => { const x = toNum(v); return x == null || x < 0 ? null : round1(x); };
  const size = toNum(p.serving_quantity);
  const one = pick('_serving'), hundred = pick('_100g');
  const ml = /ml|ｍｌ|cl/i.test(`${p.serving_size || ''} ${p.quantity || ''}`);
  const useOne = size > 0 && clean(one.kcal) != null;
  const v = useOne ? one : hundred;
  const name = [p.product_name_ja || p.product_name || '', (p.brands || '').split(',')[0]].map(s => s.trim()).filter(Boolean);
  return { name: name[1] && !name[0].includes(name[1]) ? `${name[0]}（${name[1]}）` : name[0] || '', serving: useOne ? size : 100, unit: ml ? 'ml' : 'g',
    kcal: clean(v.kcal), protein: clean(v.protein), fat: clean(v.fat), carbs: clean(v.carbs), barcode, source: 'Open Food Facts' };
}
/** JAN（EAN-13／8・UPC-A）の検査数字が合っているか */
export function validBarcode(code) {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  const d = [...code].map(Number), check = d.pop();
  const sum = d.reverse().reduce((s, x, i) => s + x * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}
