// アプリの部品だけを入れておく（Cmd と Open Food Facts の答えは入れない）
const PREFIX = 'mealog-';
const CACHE = `${PREFIX}v3`;
const SHELL = ['./', 'index.html', 'style.css', 'js/app.js', 'js/core.js', 'js/cmd.js', 'js/scan.js', 'js/photo.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'data/seibun.json', 'vendor/zxing.min.js',
  ...[400, 700].flatMap(w => [`fonts/zen-kaku-gothic-new-japanese-${w}-normal.woff2`, `fonts/zen-kaku-gothic-new-latin-${w}-normal.woff2`, `fonts/roboto-mono-latin-${w}-normal.woff2`])];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
// keigo29.github.io のほかのアプリと置き場を分け合っているので、自分の古い分だけ消す
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  const save = res => { if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); } return res; };
  const cached = () => caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true }));
  // 大きくて変わらないものは端末の分を先に、画面は新しい版を先に使う
  const heavy = /\/(fonts|vendor|data)\//.test(url.pathname);
  e.respondWith(heavy ? cached().then(hit => hit || fetch(e.request).then(save)) : fetch(e.request).then(save).catch(() => cached().then(hit => hit || Response.error())));
});
