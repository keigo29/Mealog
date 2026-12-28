import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../js/core.js';

const rules = { label: '見本期', from: '2026-01-05', kcal: 2000, protein: [100, 120], fat: [40, 60], carbs: 250 };
const meal = (id, slot, name, kcal, o = {}) => ({ id, slot, name, kcal, protein: 10, fat: 5, carbs: 20, heavy: false, estimated: false, ...o });
const make = () => ({ version: 1, rules: structuredClone(rules), rulesHistory: [{ date: '2026-01-05', change: 'はじめ', reason: '見本', rules: structuredClone(rules) }],
  days: { '2026-01-05': { meals: [meal('a', '朝', 'ご飯', 312, { amount: 200, unit: 'g' }), meal('b', '夜', 'ラーメン', 700, { heavy: true, estimated: true })] } } });

test('週は月曜はじまり、年またぎも正しい', () => {
  assert.equal(C.mondayOf('2027-01-03'), '2026-12-28');
  assert.equal(C.weekday('2027-01-03'), '日');
  assert.deepEqual(Object.keys(C.logRows('## 2026-12-28週（12/28〜01/03）\n| 01/02（土） | 1 | | | x |')), ['2027-01-02']);
});
test('量に比例して数字が変わる', () => {
  assert.deepEqual(C.scale({ serving: 200, kcal: 312, protein: 5, fat: 0.6, carbs: null }, 300), { kcal: 468, protein: 7.5, fat: 0.9, carbs: null });
});
test('予定・未記録・なしは食べた分に入れない。分からない物は missing に出す', () => {
  const t = C.dayTotal({ meals: [meal('a', '朝', 'パン', 200), meal('b', '昼', '弁当', 700, { status: '予定' }), meal('c', '夜', '', null, { status: '未記録' }), meal('d', '間食', '菓子', null)] });
  assert.equal(t.kcal, 200); assert.deepEqual(t.missing, ['菓子']);
});
test('枠は日付で変わり、JSON の rules だけで決まる', () => {
  const d = make();
  d.rulesHistory.unshift({ date: null, rules: { from: null, kcalByHeavy: [1500, 1900, 2300] } });
  assert.equal(C.kcalGoal(C.rulesFor(d, '2026-01-06')), 2000);
  assert.equal(C.kcalGoal(C.rulesFor(d, '2025-12-30'), 1), 1900);
  d.rules = { ...d.rules, from: '2026-02-01', kcal: [1500, 1600] };
  assert.equal(C.kcalGoal(C.rulesFor(d, '2026-02-01')), 1600);
  assert.equal(C.kcalGoal(C.rulesFor(d, '2026-01-06')), 2000);
  assert.equal(C.fillRulesHistory(d, '2026-02-01'), true);
  assert.equal(C.fillRulesHistory(d, '2026-02-01'), false);
  assert.match(d.rulesHistory.at(-1).change, /kcal/);
});
test('食事ログを作り直しても、ほかの文章と記録の無い行は残る', () => {
  const d = make(), first = C.renderLog(null, d, '2026-01-06');
  assert.match(first, /\| 01\/05（月） \| 約1,012 \| 約20g \| 1 \| 朝：ご飯200g、夜：ラーメン（推定） \|/);
  const edited = first.replace('## 2026-01-05週', '手で書いた文\n\n## 2026-01-05週').replace(/\| 01\/08.*\|/, '| 01/08（木） | | | | 手書きだけの日 |');
  const again = C.renderLog(edited, d, '2026-01-06');
  assert.ok(again.includes('手で書いた文') && again.includes('手書きだけの日'));
  assert.equal(C.renderLog(again, d, '2026-01-06'), again);
});
test('週の見出しは古い順に入る', () => {
  const d = make(); const md = C.renderLog(null, d, '2026-01-20');
  d.days['2026-01-13'] = { meals: [meal('x', '朝', 'パン', 200)] };
  const heads = [...C.renderLog(md, d, '2026-01-20').matchAll(/^## (\d{4}-\d\d-\d\d)週/gm)].map(m => m[1]);
  assert.deepEqual(heads, ['2026-01-05', '2026-01-12', '2026-01-19']);
});
test('食事ログに書き足された分だけを取り込み、二重にしない', () => {
  const d = make(), md = C.renderLog(null, d, '2026-01-06'), sync = C.syncRows(d, md);
  const ray = md.replace('約1,012 | 約20g | 1 | 朝：ご飯200g、夜：ラーメン（推定）', '約1,083 | 約26g | 1 | 朝：ご飯200g、夜：ラーメン（推定）。夜：卵1個')
    .replace(/\| 01\/06.*\|/, '| 01/06（火） | 約116 | 約26g |  | 昼：サラダチキン |');
  assert.deepEqual(C.importLog(d, sync, ray), ['2026-01-05', '2026-01-06']);
  assert.equal(C.dayTotal(d.days['2026-01-05']).kcal, 1083);
  assert.equal(d.days['2026-01-05'].meals.at(-1).name, '卵1個');
  assert.equal(C.dayTotal(d.days['2026-01-06']).kcal, 116);
  const md2 = C.renderLog(ray, d, '2026-01-06');
  assert.deepEqual(C.importLog(d, C.syncRows(d, md2), md2), []);
});
test('JSON だけが新しいときは、古い表の行を取り込まない', () => {
  const d = make(), md = C.renderLog(null, d, '2026-01-06'), sync = C.syncRows(d, md);
  d.days['2026-01-05'].meals.push(meal('c', '昼', 'そば', 400));
  assert.deepEqual(C.importLog(d, sync, md), []);
  assert.equal(C.dayTotal(d.days['2026-01-05']).kcal, 1412);
});
test('表の合計を人が直したら、その合計になる', () => {
  const d = make(), md = C.renderLog(null, d, '2026-01-06');
  C.importLog(d, C.syncRows(d, md), md.replace('約1,012', '約900'));
  assert.equal(C.dayTotal(d.days['2026-01-05']).kcal, 900);
});
test('変更は何度当て直しても同じ', () => {
  const s = { data: make(), foods: { foods: [] } }, op = { type: 'meal', date: '2026-01-07', meal: meal('z', '朝', 'パン', 200) };
  C.applyOp(s, op); C.applyOp(s, op);
  assert.equal(s.data.days['2026-01-07'].meals.length, 1);
});
test('成分表は 2,538 食品で、言いかえでも見つかる', () => {
  const t = JSON.parse(fs.readFileSync(new URL('../data/seibun.json', import.meta.url))).foods;
  assert.equal(t.length, 2538);
  const has = (q, code) => assert.ok(C.searchTable(t, q).some(f => f[0] === code), q);
  has('ご飯', '01088'); has('鶏胸肉 皮なし', '11220'); has('卵', '12004'); has('ナットウ', '04046'); has('鮭', '10134');
});
test('よく使う順は、名前だけの記録も数える', () => {
  const foods = [{ id: '1', name: 'A', serving: 100 }, { id: '2', name: 'B', serving: 1 }];
  const r = C.rankFoods(foods, { '2026-01-05': { meals: [{ name: 'B', amount: 2 }] } }, '2026-01-06');
  assert.equal(r[0].food.name, 'B'); assert.equal(r[0].amount, 2);
});
test('バーコードの検査数字と Open Food Facts の読み取り', () => {
  assert.ok(C.validBarcode('4006381333931') && !C.validBarcode('4006381333932') && C.validBarcode('96385074'));
  const f = C.fromOpenFoodFacts({ product: { product_name: '見本', nutriments: { 'energy-kcal_100g': 200, proteins_100g: 5, fat_100g: 1.25 }, quantity: '500 ml' } }, '1');
  assert.deepEqual([f.serving, f.unit, f.kcal, f.fat, f.carbs], [100, 'ml', 200, 1.3, null]);
});

test('写真の下書き：食品リスト → 成分表 → AI の順に数字を使う', () => {
  const photo = { items: [
    { name: 'ごはん', grams: 100, kcal: 160, protein: 3, fat: 0, carbs: 36, list: 'ご飯', table: '' },
    { name: '蒸し鶏', grams: 200, kcal: 220, protein: 45, fat: 4, carbs: 0, list: '', table: '若どり むね 皮なし 生' },
    { name: '唐揚げ', grams: 100, kcal: 300, protein: 20, fat: 20, carbs: 10, list: '', table: '若どり むね 皮なし 生' },
    { name: '卵', grams: 50, kcal: 71, protein: 6, fat: 5, carbs: null, list: '卵', table: '' }, null, { name: 'x', grams: 0 }] };
  const foods = [{ id: 'f1', name: 'ご飯', serving: 200, unit: 'g', kcal: 312, protein: 5, fat: 0.6, carbs: 74.2 }, { id: 'f2', name: '卵', serving: 1, unit: '個', kcal: 71 }];
  const got = C.draftFoods(photo, foods, [['11220', 'にわとり 若どり むね 皮なし 生', 105, 23.3, 1.9, 0.1]]);
  assert.deepEqual(got.map(x => [x.name, x.kcal, x.basis.split('：')[0]]), [['ご飯', 156, '食品リスト'], ['蒸し鶏', 210, '成分表'], ['唐揚げ', 300, 'AI の見立て'], ['卵', 71, 'AI の見立て']]);
  assert.equal(got[0].foodId, 'f1');
});
test('写真を送り直しても、Ray の下書きは消えない', () => {
  const s = { data: {}, foods: {}, photos: [{ id: 'photo-1', status: '下書き', items: [1] }] };
  C.applyOp(s, { type: 'photo', photo: { id: 'photo-1', status: '待ち' } });
  assert.equal(s.photos[0].status, '下書き');
  C.applyOp(s, { type: 'photo-again', id: 'photo-1' });
  assert.deepEqual(s.photos, [{ id: 'photo-1', status: '待ち' }]);
  C.applyOp(s, { type: 'photo-del', id: 'photo-1' });
  assert.equal(s.photos.length, 0);
});

test('外食：店と商品で探せて、1食の食品になる', () => {
  const shops = C.shopTable({ foods: [['見本店', '見本バーガー', 250, 12, 9.5, 30], ['見本店', '牛めし（並盛）', 600, 20, 25, 80], ['見本店', '数字なし', null], 'x'] });
  assert.equal(shops.length, 2);
  assert.deepEqual(C.searchTable(shops, '見本 バーガー').map(f => f[1]), ['見本店 見本バーガー']);
  assert.deepEqual(C.searchTable(shops, '牛丼 並').map(f => f[1]), ['見本店 牛めし（並盛）']);
  const food = C.fromShop(shops[0], '2026-01-01');
  assert.deepEqual([food.name, food.unit, food.source, C.scale(food, 2).kcal], ['見本店 見本バーガー', '食', '見本店公式 2026-01-01', 500]);
  assert.deepEqual(C.shopTable(null), []);
});
