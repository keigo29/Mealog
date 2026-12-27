// Cmd（GitHub の非公開リポジトリ）と読み書きする。トークンは端末の localStorage だけに置く
import { PATHS, applyOp, fillRulesHistory, importLog, renderLog, syncRows } from './core.js';

const LS = { settings: 'mealog.settings', cache: 'mealog.cache', ops: 'mealog.ops' };
const DEFAULTS = { token: '', repo: 'keigo29/Cmd', branch: 'main' };

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export const getSettings = () => ({ ...DEFAULTS, ...read(LS.settings, {}) });
export const setSettings = s => write(LS.settings, s);
export const getOps = () => read(LS.ops, []);
export const getCache = () => read(LS.cache, null);
export const connected = () => !!getSettings().token;
/** 端末から、トークンと Cmd の控えを消す。まだ届いていない記録は残す */
export function disconnect() { localStorage.removeItem(LS.settings); localStorage.removeItem(LS.cache); }

/** 端末にためる。入りきらないときは例外になるので、呼ぶ側で知らせる */
export function addOps(list) { write(LS.ops, [...getOps(), ...list.map(op => ({ ...op, key: crypto.randomUUID() }))]); }

export function currentState() {
  const c = getCache();
  const state = { data: structuredClone(c?.data || { version: 1, days: {} }), foods: structuredClone(c?.foods || { version: 1, foods: [] }) };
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
  return raw ? res.text() : res.json();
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

async function pull() {
  const { branch } = getSettings();
  const head = (await api(`git/ref/heads/${filePath(branch.trim())}`)).object.sha;
  const [dataText, foodsText, syncText, md] = await Promise.all([PATHS.data, PATHS.foods, PATHS.sync, PATHS.log].map(p => file(p, head)));
  const data = parse(dataText, PATHS.data, { version: 1, days: {} });
  const foods = parse(foodsText, PATHS.foods, { version: 1, foods: [] });
  const sync = parse(syncText, PATHS.sync, null);
  const imported = md ? importLog(data, sync, md) : [];
  return { head, data, foods, md, imported };
}
const pretty = o => JSON.stringify(o, null, 2) + '\n';

function commitMessage(ops, imported) {
  const names = ops.filter(o => o.type === 'meal').map(o => o.meal.name).filter(Boolean);
  const dates = [...new Set(ops.map(o => o.date).filter(Boolean))].join('・');
  if (names.length) return `食事記録 ${dates} ${names.slice(0, 3).join('・')}${names.length > 3 ? ` ほか${names.length - 3}件` : ''}`;
  if (ops.length) return `食事記録 ${dates || '食品リスト'}を直す`;
  return `食事記録 ${imported.join('・')} の手書き分を取り込む`;
}

let running = null;
/** Cmd を読み、ためた変更があれば1つのコミットで保存する。途中でほかの更新が入ったら、読み直して当て直す */
export function syncCmd(today) { return running ||= run(today).finally(() => { running = null; }); }
async function run(today) {
  if (!connected()) return { saved: 0, imported: [] };
  for (let attempt = 0; ; attempt++) {
    const { head, data, foods, md, imported } = await pull();
    const ops = getOps();
    if (!ops.length) { write(LS.cache, { data, foods, head, at: Date.now() }); return { saved: 0, imported }; }
    const state = { data, foods };
    const foodsBefore = pretty(foods);
    for (const op of ops) applyOp(state, op);
    fillRulesHistory(data, today);
    const log = renderLog(md, data, today);
    const files = { [PATHS.data]: pretty(data), [PATHS.log]: log, [PATHS.sync]: pretty(syncRows(data, log)) };
    if (pretty(foods) !== foodsBefore) files[PATHS.foods] = pretty(foods);
    try {
      const parent = await api(`git/commits/${head}`);
      const tree = await api('git/trees', { method: 'POST', body: { base_tree: parent.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } });
      const commit = await api('git/commits', { method: 'POST', body: { message: commitMessage(ops, imported), tree: tree.sha, parents: [head] } });
      await api(`git/refs/heads/${filePath(getSettings().branch.trim())}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
      // 先に控えを新しくしてから、送れた分を消す。間に落ちても、当て直すだけで二重にはならない
      write(LS.cache, { data, foods, head: commit.sha, at: Date.now() });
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
