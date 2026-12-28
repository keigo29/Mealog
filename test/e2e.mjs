// 通しの確認： node test/e2e.mjs [data.json foods.json log.md sync.json の入ったフォルダ] [画像を置くフォルダ]
// GitHub と Open Food Facts はここで真似るので、本物の Cmd には触らない
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as C from '../js/core.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const [seed, shots] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const web = http.createServer((q, r) => { const p = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html')); if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': type[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r); }).listen(0);
const base = `http://localhost:${web.address().port}/`;
const rules = { label: '見本期', from: '2026-01-05', kcal: 2000, protein: [100, 120], fat: [40, 60], carbs: 250 };
const y = C.addDays(C.iso(new Date()), -1), t = C.iso(new Date());
const data0 = { version: 1, rules, rulesHistory: [{ date: '2026-01-05', change: 'はじめ', reason: '見本', rules }], days: { [y]: { meals: C.SLOTS.slice(0, 2).map((slot, i) => ({ id: `s${i}`, slot, name: 'ご飯', amount: 200, unit: 'g', kcal: 312, protein: 5, fat: 0.6, carbs: 74.2, foodId: 'f1', heavy: false, estimated: false })) } } };
const files = seed ? Object.fromEntries(Object.values(C.PATHS).map(p => [p, fs.readFileSync(path.join(seed, p), 'utf8')])) : {
  [C.PATHS.data]: JSON.stringify(data0), [C.PATHS.foods]: JSON.stringify({ version: 1, foods: [{ id: 'f1', name: 'ご飯', serving: 200, unit: 'g', kcal: 312, protein: 5, fat: 0.6, carbs: 74.2 }] }), [C.PATHS.log]: C.renderLog(null, data0, t) };
const git = { head: 'c0', n: 0, commits: { c0: files }, trees: {}, messages: [], blobs: {}, jpg: 0, shops: 0, race: null, down: false };
const cur = () => git.commits[git.head];
async function github(route) {
  const q = route.request(), u = new URL(q.url()), p = decodeURIComponent(u.pathname).replace('/repos/keigo29/Cmd/', '');
  const ok = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: typeof b === 'string' ? b : JSON.stringify(b) });
  if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  if (git.down) return route.abort();
  if (q.headers().authorization !== 'Bearer test-token') return ok({}, 401);
  if (p.startsWith('git/ref/')) return ok({ object: { sha: git.head } });
  if (p === 'contents/Data') { git.shops++; return ok(cur()[C.GAISHOKU] ? [{ path: C.GAISHOKU, sha: `g${cur()[C.GAISHOKU].length}` }] : []); }
  if (p === `contents/${C.PHOTOS}`) { const l = Object.keys(git.commits[u.searchParams.get('ref')]).filter(x => x.startsWith(`${C.PHOTOS}/`)); return l.length ? ok(l.map(path => ({ path }))) : ok({}, 404); }
  if (p.endsWith('.jpg')) { git.jpg++; return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(cur()[p.slice(9)], 'base64') }); }
  if (p.startsWith('contents/')) { const f = (git.commits[u.searchParams.get('ref')] || cur())[p.slice(9)]; return f == null ? ok({}, 404) : ok(f); }
  if (p.startsWith('git/commits/')) return ok({ tree: { sha: `t-${p.slice(12)}` } });
  const b = q.postDataJSON();
  if (p === 'git/blobs') { assert.equal(b.encoding, 'base64'); const id = `b${++git.n}`; git.blobs[id] = b.content; return ok({ sha: id }, 201); }
  if (p === 'git/trees') { const id = `t${++git.n}`; git.trees[id] = { ...git.commits[b.base_tree.slice(2)], ...Object.fromEntries(b.tree.filter(x => x.sha !== null).map(x => [x.path, x.content ?? git.blobs[x.sha]])) }; for (const x of b.tree) if (x.sha === null) { assert.ok(x.path in git.trees[id], '無い物を消そうとした'); delete git.trees[id][x.path]; } return ok({ sha: id }, 201); }
  if (p === 'git/commits') { const id = `c${++git.n}`; git.commits[id] = git.trees[b.tree]; git.commits[id].parent = b.parents[0]; git.messages.push(b.message); return ok({ sha: id }, 201); }
  if (p.startsWith('git/refs/')) {
    if (git.race) { const f = git.race; git.race = null; f(); }
    if (git.commits[b.sha].parent !== git.head) return ok({}, 422);
    assert.equal(b.force, false); git.head = b.sha; return ok({});
  }
  return ok({}, 404);
}
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, locale: 'ja-JP', serviceWorkers: 'block', deviceScaleFactor: shots ? 2 : 1 });
await ctx.route('https://api.github.com/**', github);
let off = null;
await ctx.route('https://world.openfoodfacts.org/**', r => r.fulfill({ status: off ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(off || { status: 0 }) }));
const page = await ctx.newPage(), errors = [];
page.setDefaultTimeout(6000);
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
const shot = async n => { if (shots) { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: path.join(shots, `${n}.png`) }); } };
const btn = (n, o = {}) => page.getByRole('button', { name: n, ...o });
const saved = () => page.waitForFunction(() => JSON.parse(localStorage['mealog.ops'] || '[]').length === 0);
const json = p => JSON.parse(cur()[p]);
const meals = d => json(C.PATHS.data).days[d]?.meals || [];
const wide = async n => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} が横にはみ出す`); assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /\b(false|undefined|null|NaN)\b/, `${n} に余計な文字`); };

await page.goto(base); await shot('0-start');
await btn('Cmd とつなぐ').click();
await page.getByLabel('トークン').fill('test-token'); await btn('保存してつなぐ').click();
await page.getByText('つながっています').waitFor(); await shot('5-settings');
await btn('今日').click(); await page.getByText('今日の残り枠').waitFor(); assert.equal(git.messages.length, 0, '読むだけではコミットしない');
// 1タップの記録 → 元に戻す
await btn('食事を記録').click(); await page.getByRole('radio', { name: '朝', exact: true }).first().check(); await shot('2-record');
await page.locator('.chip').first().click(); await page.getByText('朝ごはんを記録しました').waitFor(); await shot('1-today');
await saved(); assert.equal(meals(t).length, 1); assert.match(cur()[C.PATHS.log], /朝：/);
await btn('元に戻す').click(); await page.getByText('記録を取り消しました').waitFor(); await saved(); assert.equal(meals(t).length, 0);
// 成分表 → 量で比例 → 食品リストに残る。保存の途中で Ray が書き足しても、両方残る
await btn('食事を記録').click(); await page.getByRole('radio', { name: '昼', exact: true }).first().check(); await page.getByLabel('食品を探す').fill('鶏胸肉 皮なし 生'); await shot('3-search');
await page.locator('.pick', { hasText: '若どり・主品目 むね 皮なし 生' }).last().click();
await page.getByLabel('量', { exact: true }).fill('200'); assert.equal(await page.getByLabel('カロリー（kcal）').inputValue(), '210');
await btn('量をふやす').click(); assert.equal(await page.getByLabel('カロリー（kcal）').inputValue(), '263');
await page.getByRole('switch', { name: '重い食事' }).check(); await page.getByRole('switch', { name: '推定の数字' }).check(); await shot('4-sheet');
git.race = () => { const f = { ...cur() }; f[C.PATHS.log] = C.renderLog(f[C.PATHS.log], JSON.parse(f[C.PATHS.data]), t).replace(new RegExp(`\\| ${t.slice(5).replace('-', '/')}（.）.*\\|`), `| ${t.slice(5).replace('-', '/')}（${C.weekday(t)}） | 約116 | 約26g |  | 昼：サラダチキン |`); git.commits.ray = f; f.parent = git.head; git.head = 'ray'; };
await btn('記録する', { exact: true }).click(); await saved();
assert.equal(meals(t).length, 2, 'アプリと Ray の記録が両方残る'); assert.ok(meals(t).some(m => m.name === 'サラダチキン' && m.kcal === 116));
const mine = meals(t).find(m => m.kcal === 263); assert.ok(mine.heavy && mine.estimated); assert.ok(json(C.PATHS.foods).foods.some(f => f.id === mine.foodId));
// 前と同じ（2タップ）
if (!seed) { await btn('食事を記録').click(); await page.getByRole('radio', { name: '昼', exact: true }).first().check(); await btn('昨日の昼と同じ').click(); await saved(); assert.equal(meals(t).length, 3); }
// 圏外でも記録でき、開き直しても消えず、つながったら届く
git.down = true; let before = meals(t).length;
await btn('食事を記録').click(); await page.getByRole('radio', { name: '夜', exact: true }).first().check(); await btn('新しく登録').click();
await page.getByLabel('名前').fill('見本の<b>弁当</b>'); await page.getByLabel('カロリー（kcal）').fill('650'); await btn('記録する', { exact: true }).click();
await page.getByText('未保存 1件').waitFor(); await page.reload(); await page.getByText('見本の<b>弁当</b>').first().waitFor(); await shot('6-offline'); assert.equal(meals(t).length, before);
git.down = false; await btn('もう一度そろえる').click(); await saved(); assert.equal(meals(t).length, before + 1);
// 直す・消す
await page.locator('.meal', { hasText: '弁当' }).click(); await page.getByLabel('カロリー（kcal）').fill('700'); await btn('直す', { exact: true }).click(); await saved(); assert.ok(meals(t).some(m => m.kcal === 700));
await page.locator('.meal', { hasText: '弁当' }).click(); await btn('消す').click(); await saved(); assert.equal(meals(t).length, before);
// バーコード：無い → 手登録、2回目は登録した食品が出る
await btn('読み取る').click(); await page.getByLabel('バーコードの番号').fill('4006381333931'); await shot('7-scan'); await btn('番号で探す').click();
await page.getByText('まだ登録がありません').waitFor(); await page.getByLabel('名前').fill('見本バー'); await page.getByLabel('カロリー（kcal）').fill('150'); await btn('記録する', { exact: true }).click(); await saved();
assert.equal(json(C.PATHS.foods).foods.at(-1).barcode, '4006381333931');
await btn('読み取る').click(); await page.getByLabel('バーコードの番号').fill('4006381333931'); await btn('番号で探す').click(); await page.getByRole('heading', { name: '見本バー' }).waitFor(); await btn('閉じる').click();
off = { status: 1, product: { product_name_ja: '見本ヨーグルト', nutriments: { 'energy-kcal_100g': 60, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 5 } } };
await btn('読み取る').click(); await page.getByLabel('バーコードの番号').fill('96385074'); await btn('番号で探す').click(); await page.getByRole('heading', { name: '見本ヨーグルト' }).waitFor(); await btn('閉じる').click();
// JSON だけ書きかえると枠が変わる
const nd = json(C.PATHS.data); nd.rules = { ...nd.rules, kcal: [1500, 1600] }; git.commits.teddy = { ...cur(), [C.PATHS.data]: JSON.stringify(nd) }; const keepHead = git.head; git.head = 'teddy';
await page.reload(); await page.getByText('枠 1,600').waitFor(); git.head = keepHead; await page.reload(); await page.getByText(`枠 ${C.fmt(C.kcalGoal(json(C.PATHS.data).rules))}`).waitFor();
// 外食：Cmd の控えを読み、圏外でも探せる。見つからない言葉は登録へ
git.commits.shop = { ...cur(), [C.GAISHOKU]: JSON.stringify({ date: '2026-01-01', foods: [['見本店', '見本バーガー', 250, 12, 9.5, 30], ...Array.from({ length: 40 }, (_, i) => ['見本店', `見本丼（${i}）`, 500 + i, 20, 15, 70])] }) }; git.commits.shop.parent = git.head; git.head = 'shop';
await page.reload(); await page.waitForFunction(() => localStorage.getItem('mealog.gaishoku')); await page.waitForTimeout(100); git.down = true; await page.reload();
await btn('食事を記録').click(); await page.getByLabel('食品を探す').fill('見本丼'); await page.getByText('ほかに10件あります').waitFor(); await page.getByLabel('食品を探す').fill('見本バーガー'); await page.getByText('2026-01-01 時点').waitFor(); await shot('d-shop'); await wide('外食');
git.down = false; before = meals(t).length; await page.locator('.pick', { hasText: '見本店 見本バーガー' }).click(); await btn('量をふやす').click(); await shot('e-shop-sheet'); await page.locator('.sheet button[type=submit], .sheet .cta').first().click(); await saved();
assert.equal(meals(t).length, before + 1); assert.deepEqual([meals(t).at(-1).name, meals(t).at(-1).kcal, meals(t).at(-1).unit], ['見本店 見本バーガー', 500, '食']); assert.ok(cur()[C.GAISHOKU], '外食のファイルは残る');
// 写真：圏外で送る → つながったら届く → Ray が下書き → 確かめて記録 → 元に戻す → もう一度記録
const pic = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1500; const g = c.getContext('2d'); g.fillStyle = '#c96'; g.fillRect(0, 0, 2000, 1500); g.fillStyle = '#fff'; g.beginPath(); g.arc(1000, 750, 500, 0, 7); g.fill(); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
const jobs = () => Object.keys(cur()).filter(x => x.startsWith(`${C.PHOTOS}/`));
const choose = async () => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn('写真', { exact: true }).click()]); await fc.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: pic }); };
git.down = true; before = meals(t).length;
await choose(); await page.getByLabel('ひとこと').fill('ご飯は大盛り'); await page.locator('.sheet').getByRole('radio', { name: '夜', exact: true }).check(); await page.waitForTimeout(200); await shot('a-photo'); await btn('写真を送る').click();
await page.getByText('未保存 1件').waitFor(); await page.reload(); await page.getByText('Ray が見るのを待っています').waitFor(); assert.equal(jobs().length, 0);
git.down = false; git.race = () => { const f = { ...cur(), 'Notes/x.md': 'あとから' }; git.commits.other = f; f.parent = git.head; git.head = 'other'; };
await btn('もう一度そろえる').click(); await saved(); assert.equal(jobs().length, 2); assert.equal(cur()['Notes/x.md'], 'あとから'); assert.equal(Object.keys(git.blobs).length, 1, '写真は1回だけ送る');
const jp = jobs().find(x => x.endsWith('.json')), jpg = Buffer.from(cur()[jp.replace('.json', '.jpg')], 'base64'); assert.deepEqual([jpg[0], jpg[1]], [0xff, 0xd8]); assert.ok(jpg.length < 200000);
assert.match(jp, /\/photo-[0-9a-f-]{8,40}\.json$/); assert.deepEqual([json(jp).status, json(jp).note, json(jp).slot, json(jp).date], ['待ち', 'ご飯は大盛り', '夜', t]);
const ray = patch => { git.commits.r2 = { ...cur(), [jp]: JSON.stringify({ ...json(jp), ...patch }) }; git.commits.r2.parent = git.head; const id = `ray${++git.n}`; git.commits[id] = git.commits.r2; git.head = id; };
ray({ status: '失敗', error: '写真をうまく読み取れませんでした' }); await page.reload(); await page.getByText('写真をうまく読み取れませんでした').click(); await btn('もう一度見てもらう').click(); await saved(); assert.equal(json(jp).status, '待ち'); assert.equal(json(jp).error, undefined);
ray({ status: '下書き', by: 'Codex', comment: 'ご飯の量は茶碗から見積もり', items: [{ name: 'ごはん', grams: 200, kcal: 320, protein: 5, fat: 1, carbs: 74, list: 'ご飯', table: '' }, { name: '焼き鮭', grams: 80, kcal: 130, protein: 22, fat: 4, carbs: 0, list: '', table: 'しろさけ 生' }, { name: '見本の<b>小鉢</b>', grams: 60, kcal: 90, protein: 3, fat: 5, carbs: 8, list: '', table: '' }] });
await page.reload(); await page.getByText('下書きができました').click(); await btn('もう一度見てもらう').click(); await saved(); assert.deepEqual([json(jp).status, json(jp).items], ['待ち', undefined]); await page.getByText('Ray が見るのを待っています').waitFor();
ray({ status: '下書き', by: 'Codex', comment: 'ご飯の量は茶碗から見積もり', items: [{ name: 'ごはん', grams: 200, kcal: 320, protein: 5, fat: 1, carbs: 74, list: 'ご飯', table: '' }, { name: '焼き鮭', grams: 80, kcal: 130, protein: 22, fat: 4, carbs: 0, list: '', table: 'しろさけ 生' }, { name: '見本の<b>小鉢</b>', grams: 60, kcal: 90, protein: 3, fat: 5, carbs: 8, list: '', table: '' }] });
await page.evaluate(() => new Promise(ok => { const r = indexedDB.deleteDatabase('mealog'); r.onsuccess = r.onerror = r.onblocked = ok; })); git.jpg = 0; // 別の端末で開いたのと同じ
await page.reload(); await page.getByText('下書きができました').waitFor(); await shot('b-draft-row'); await page.getByText('下書きができました').click(); await page.getByText('ご飯の量は茶碗から見積もり').waitFor(); await page.waitForFunction(() => document.querySelector('.sheet .camera').naturalWidth === 1024); assert.ok(git.jpg >= 1); await wide('下書き'); await shot('c-draft');
await btn('ご飯をふやす', { exact: true }).click(); await btn('見本の<b>小鉢</b>を外す').click(); await btn('記録する', { exact: true }).click(); await page.getByText('夜ごはんを記録しました').waitFor(); await saved();
assert.equal(jobs().length, 0, '記録したら写真は消える'); assert.equal(meals(t).length, before + 2); const rice = meals(t).find(m => m.slot === '夜' && m.name === 'ご飯'); assert.deepEqual([rice.amount, rice.estimated], [250, true]);
await btn('元に戻す').click(); await saved(); assert.equal(jobs().length, 2); assert.equal(meals(t).length, before); assert.equal(json(jp).status, '下書き');
await page.getByText('下書きができました').click(); await btn('捨てる').click(); await saved(); assert.equal(jobs().length, 0); assert.equal(meals(t).length, before);
// 週と、せまい画面・押せる大きさ・文字の大きさ
await btn('週', { exact: true }).click(); await page.getByText('週の合計').waitFor(); await shot('8-week'); await btn('前の週').click(); await wide('前の週'); await shot('9-week-before'); await btn('今日', { exact: true }).click(); await page.waitForTimeout(5200); await shot('1b-today'); await page.evaluate(() => scrollTo(0, 9999)); await shot('1c-meals');
for (const width of [320, 375, 1280]) { await page.setViewportSize({ width, height: 812 }); for (const v of ['今日', '週']) { await btn(v, { exact: true }).click(); await wide(`${v} ${width}px`); } await btn('今日', { exact: true }).click(); await btn('食事を記録').click(); await wide(`記録 ${width}px`); await btn('新しく登録').click(); await wide(`入力 ${width}px`); await btn('閉じる').click(); await btn('戻る').click(); }
const audit = await page.evaluate(() => { const out = { sizes: {}, small: [] }; for (const e of document.querySelectorAll('body *')) { if (e.closest('svg,script,dialog') || !e.offsetParent && e.tagName !== 'NAV') continue; if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) out.sizes[getComputedStyle(e).fontSize] = 1; if (e.tagName === 'BUTTON') { const r = e.getBoundingClientRect(); if (r.width < 44 || r.height < 44) out.small.push(e.textContent); } } return out; });
assert.ok(Object.keys(audit.sizes).every(s => parseFloat(s) >= 10), '小さすぎる文字がある'); assert.deepEqual(audit.small, []);
// 崩れた JSON は上書きしない
git.commits.bad = { ...cur(), [C.PATHS.data]: '{ こわれた' }; git.head = 'bad'; await btn('食事を記録').click(); await page.locator('.chip').first().click(); await page.getByText('上書きせずに止めました').waitFor(); assert.equal(git.head, 'bad');
assert.deepEqual(errors, []); assert.ok(!git.messages.some(m => /test-token/.test(m)));
console.log('通しの確認はすべて通りました。コミット', git.messages.length, '件。例：', git.messages[0]);
await browser.close(); web.close();
