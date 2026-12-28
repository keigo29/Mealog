// Cmd（GitHub の非公開リポジトリ）と読み書きする。トークンは端末の localStorage だけに置く
import { getPhoto, putPhoto, toBase64 } from './photo.js';
import { GAISHOKU, PATHS, PHOTOS, applyOp, fillRulesHistory, importLog, renderLog, syncRows } from './core.js';

const LS = { settings: 'mealog.settings', cache: 'mealog.cache', ops: 'mealog.ops', shops: 'mealog.gaishoku' };
const DEFAULTS = { token: '', repo: 'keigo29/Cmd', branch: 'main' };

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export const getSettings = () => ({ ...DEFAULTS, ...read(LS.settings, {}) });
export const setSettings = s => write(LS.settings, s);
export const getOps = () => read(LS.ops, []);
export const getCache = () => read(LS.cache, null);
export const connected = () => !!getSettings().token;
/** 端末から、トークンと Cmd の控えを消す。まだ届いていない記録は残す */
export function disconnect() { localStorage.removeItem(LS.settings); localStorage.removeItem(LS.cache); localStorage.removeItem(LS.shops); }

/** 端末にためる。入りきらないときは例外になるので、呼ぶ側で知らせる */
export function addOps(list) { write(LS.ops, [...getOps(), ...list.map(op => ({ ...op, key: crypto.randomUUID() }))]); }

export function currentState() {
  const c = getCache();
  const state = { data: structuredClone(c?.data || { version: 1, days: {} }), foods: structuredClone(c?.foods || { version: 1, foods: [] }), photos: structuredClone(c?.photos || []) };
  for (const op of getOps()) applyOp(state, op);
  return state;
}

class CmdError extends Error { constructor(message, status) { super(message); this.status = status; } }
function explain(status) {
  if (status === 401) return 'トークンが違うか、期限が切れています。設定で入れ直してください';
  if (status === 403) return 'トークンに書き込みの権限がないか、使いすぎで止められています。Contents を Read and write にしてください';
  if (status === 404) return 'リポジトリが見つかりません。名前と、トークンの対象リポジトリを確認してください';
  return `GitHub とのやり取りに失敗しました（${status}）`;
}
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const s = getSettings();
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${s.repo.trim()}/${path}`, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${s.token.trim()}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body && JSON.stringify(body),
    });
  } catch { throw new CmdError('つながりませんでした。電波のある所で、もう一度そろえます', 0); }
  if (!res.ok) throw new CmdError(explain(res.status), res.status);
  return raw === 'blob' ? res.blob() : raw ? res.text() : res.json();
}
const filePath = p => p.split('/').map(encodeURIComponent).join('/');
async function file(path, ref) {
  try { return await api(`contents/${filePath(path)}?ref=${ref}`, { raw: true }); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
const parse = (text, path, empty) => {
  if (text == null) return empty;
  try { return JSON.parse(text); } catch { throw new CmdError(`Cmd の ${path} の書き方が崩れていて読めません。上書きせずに止めました`); }
};

/** 写真の下書きの一覧。1つ崩れていても、食事の記録は止めない */
async function photosAt(ref) {
  let list;
  try { list = await api(`contents/${filePath(PHOTOS)}?ref=${ref}`); }
  catch (e) { if (e.status === 404) return { photos: [], paths: new Set() }; throw e; }
  const paths = new Set(list.map(f => f.path));
  const texts = await Promise.all([...paths].filter(p => /\/photo-[0-9a-f-]+\.json$/.test(p)).map(async p => [p, await file(p, ref)]));
  const photos = texts.flatMap(([p, t]) => { try { return [{ ...JSON.parse(t), id: p.split('/').at(-1).slice(0, -5) }]; } catch { return []; } });
  return { photos: photos.sort((a, b) => String(a.at).localeCompare(String(b.at))), paths };
}
/** 写真の中身。端末に無ければ Cmd から取って、端末にも置く */
export async function photoBlob(id) {
  const mine = await getPhoto(id).catch(() => null);
  if (mine) return mine;
  const blob = await api(`contents/${filePath(`${PHOTOS}/${id}.jpg`)}?ref=${getSettings().branch.trim()}`, { raw: 'blob' });
  const jpeg = new Blob([blob], { type: 'image/jpeg' });
  await putPhoto(id, jpeg).catch(() => {});
  return jpeg;
}

/** 外食の栄養。端末に控えを置き、Cmd のものが変わったときだけ取り直す */
export const getShops = () => read(LS.shops, null)?.doc || null;
export async function refreshShops() {
  const ref = getSettings().branch.trim(), dir = GAISHOKU.slice(0, GAISHOKU.lastIndexOf('/'));
  const sha = (await api(`contents/${filePath(dir)}?ref=${ref}`)).find(f => f.path === GAISHOKU)?.sha;
  if (!sha) { localStorage.removeItem(LS.shops); return; }
  if (read(LS.shops, null)?.sha === sha) return;
  write(LS.shops, { sha, doc: parse(await file(GAISHOKU, ref), GAISHOKU, null) });
}

async function pull() {
  const { branch } = getSettings();
  const head = (await api(`git/ref/heads/${filePath(branch.trim())}`)).object.sha;
  const c = getCache();
  if (c?.photos && c.head === head && !getOps().length) return { same: true };
  const [dataText, foodsText, syncText, md, shot] = await Promise.all([...[PATHS.data, PATHS.foods, PATHS.sync, PATHS.log].map(p => file(p, head)), photosAt(head)]);
  const data = parse(dataText, PATHS.data, { version: 1, days: {} });
  const foods = parse(foodsText, PATHS.foods, { version: 1, foods: [] });
  const sync = parse(syncText, PATHS.sync, null);
  const imported = md ? importLog(data, sync, md) : [];
  return { head, data, foods, md, imported, ...shot };
}
const pretty = o => JSON.stringify(o, null, 2) + '\n';

function commitMessage(ops, imported) {
  const names = ops.filter(o => o.type === 'meal').map(o => o.meal.name).filter(Boolean);
  const dates = [...new Set(ops.map(o => o.date).filter(Boolean))].join('・');
  if (names.length) return `食事記録 ${dates} ${names.slice(0, 3).join('・')}${names.length > 3 ? ` ほか${names.length - 3}件` : ''}`;
  if (ops.some(o => o.type === 'photo')) return `食事の写真を送る ${ops.find(o => o.type === 'photo').photo.date}`;
  if (ops.length && ops.every(o => o.type.startsWith('photo'))) return '食事の写真を片づける';
  if (ops.length) return `食事記録 ${dates || '食品リスト'}を直す`;
  return `食事記録 ${imported.join('・')} の手書き分を取り込む`;
}

async function photoFiles(photo, paths, sent) {
  const jpg = `${PHOTOS}/${photo.id}.jpg`, out = [];
  if (!paths.has(jpg)) {
    if (!sent.has(photo.id)) {
      const blob = await getPhoto(photo.id).catch(() => null);
      sent.set(photo.id, blob && (await api('git/blobs', { method: 'POST', body: { content: await toBase64(blob), encoding: 'base64' } })).sha);
    }
    if (sent.get(photo.id)) out.push({ path: jpg, mode: '100644', type: 'blob', sha: sent.get(photo.id) });
    else Object.assign(photo, { status: '失敗', error: '送る前に、端末から写真が消えていました' });
  }
  return [...out, { path: `${PHOTOS}/${photo.id}.json`, mode: '100644', type: 'blob', content: pretty(photo) }];
}

let running = null;
/** Cmd を読み、ためた変更があれば1つのコミットで保存する。途中でほかの更新が入ったら、読み直して当て直す */
export function syncCmd(today) { return running ||= run(today).finally(() => { running = null; }); }
async function run(today) {
  if (!connected()) return { saved: 0, imported: [] };
  const sent = new Map(); // 送り終えた写真。ほかの更新と重なってやり直すとき、もう一度は送らない
  for (let attempt = 0; ; attempt++) {
    const { same, head, data, foods, md, imported, photos, paths } = await pull();
    if (same) { write(LS.cache, { ...getCache(), at: Date.now() }); return { saved: 0, imported: [] }; }
    const ops = getOps();
    if (!ops.length) { write(LS.cache, { data, foods, photos, head, at: Date.now() }); return { saved: 0, imported }; }
    const state = { data, foods, photos };
    const foodsBefore = pretty(foods), photosBefore = new Map(photos.map(p => [p.id, pretty(p)]));
    for (const op of ops) applyOp(state, op);
    fillRulesHistory(data, today);
    const log = renderLog(md, data, today);
    const files = { [PATHS.data]: pretty(data), [PATHS.log]: log, [PATHS.sync]: pretty(syncRows(data, log)) };
    if (pretty(foods) !== foodsBefore) files[PATHS.foods] = pretty(foods);
    const changes = [];
    try {
      for (const p of state.photos) if (photosBefore.get(p.id) !== pretty(p)) changes.push(...await photoFiles(p, paths, sent));
      for (const id of photosBefore.keys()) if (!state.photos.some(p => p.id === id)) changes.push(...['json', 'jpg'].map(x => `${PHOTOS}/${id}.${x}`).filter(p => paths.has(p)).map(path => ({ path, mode: '100644', type: 'blob', sha: null })));
      const parent = await api(`git/commits/${head}`);
      const tree = await api('git/trees', { method: 'POST', body: { base_tree: parent.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })).concat(changes) } });
      const commit = await api('git/commits', { method: 'POST', body: { message: commitMessage(ops, imported), tree: tree.sha, parents: [head] } });
      await api(`git/refs/heads/${filePath(getSettings().branch.trim())}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
      // 先に控えを新しくしてから、送れた分を消す。間に落ちても、当て直すだけで二重にはならない
      write(LS.cache, { data, foods, photos: state.photos, head: commit.sha, at: Date.now() });
      const done = new Set(ops.map(o => o.key));
      write(LS.ops, getOps().filter(o => !done.has(o.key)));
      if (getOps().length && attempt < 4) continue;
      return { saved: ops.length, imported };
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && attempt < 4) { await new Promise(r => setTimeout(r, 400 * 2 ** attempt)); continue; }
      throw e.status === 409 || e.status === 422 ? new CmdError('ほかの更新と重なりました。少し待って、もう一度そろえます', e.status) : e;
    }
  }
}
