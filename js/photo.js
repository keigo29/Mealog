// 食事の写真：小さくして、送り終わるまで端末（IndexedDB）に置く
const open = () => new Promise((ok, ng) => {
  const r = indexedDB.open('mealog', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ng(r.error);
});
async function store(mode, run) {
  const db = await open();
  try {
    return await new Promise((ok, ng) => {
      const t = db.transaction('photos', mode), r = run(t.objectStore('photos'));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () => ng(t.error);
    });
  } finally { db.close(); }
}
export const putPhoto = (id, blob) => store('readwrite', s => s.put(blob, id));
export const getPhoto = id => store('readonly', s => s.get(id));
/** もう使わない写真を端末から消す */
export async function sweepPhotos(keep) {
  const ids = await store('readonly', s => s.getAllKeys());
  const old = ids.filter(id => !keep.has(id));
  if (old.length) await store('readwrite', s => { old.forEach(id => s.delete(id)); });
}
export const toBase64 = blob => new Promise((ok, ng) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => ng(r.error);
  r.readAsDataURL(blob);
});

/** 長い辺を 1024px にした JPEG にする。描き直すので、撮った場所などの情報は残らない */
export async function shrink(file, side = 1024) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.7));
    if (!blob) throw new Error();
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
/** 写真を選んでもらう（iPhone では「写真を撮る」も出る）。やめたときは null */
export function pickPhoto() {
  return new Promise(ok => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'image/*';
    i.hidden = true;
    const end = f => { i.remove(); ok(f); };
    i.addEventListener('change', () => end(i.files[0] || null));
    i.addEventListener('cancel', () => end(null));
    document.body.append(i); // 画面に無い入力は、iPhone で答えが返らないことがある
    i.click();
  });
}
