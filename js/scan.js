// バーコードの読み取り。端末の機能（BarcodeDetector）があればそれを、無ければ同梱の ZXing を使う
import { validBarcode, fromOpenFoodFacts } from './core.js';

const loadZxing = () => window.ZXing ? Promise.resolve(window.ZXing) : new Promise((ok, ng) => {
  const s = document.createElement('script');
  s.src = 'vendor/zxing.min.js';
  s.onload = () => ok(window.ZXing);
  s.onerror = () => ng(new Error('読み取りの部品を読み込めませんでした'));
  document.head.append(s);
});

/** カメラを始める。読めたら onCode(番号) を1回だけ呼ぶ。返り値の stop() で止める */
export async function startScan(video, onCode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('この端末ではカメラを使えません。番号を入れてください');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }); }
  catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'カメラが許可されていません。端末の設定で許可するか、番号を入れてください' : 'カメラを始められませんでした。番号を入れてください'); }
  let live = true;
  const stop = () => { live = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  try {
    video.srcObject = stream;
    await video.play();
    const formats = await globalThis.BarcodeDetector?.getSupportedFormats?.().catch(() => []) || [];
    const read = formats.includes('ean_13') ? nativeReader(formats) : zxingReader(await loadZxing());
    (async () => {
      while (live) {
        const codes = await read(video).catch(() => []);
        const code = live && codes.find(validBarcode);
        if (code) { stop(); onCode(code); return; }
        await new Promise(r => setTimeout(r, 120));
      }
    })();
  } catch (e) { stop(); throw e; }
  return stop;
}
function nativeReader(formats) {
  const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'].filter(f => formats.includes(f)) });
  return async video => (await detector.detect(video)).map(c => c.rawValue);
}
/** 映像のコマを自分で切り出して ZXing に渡す。縦向きのバーコードも読めるように、1コマおきに 90 度回す */
function zxingReader(Z) {
  const reader = new Z.MultiFormatReader();
  reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A]], [Z.DecodeHintType.TRY_HARDER, true]]));
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
  let turn = false;
  return async video => {
    const k = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k);
    if (!w || !h) return [];
    canvas.width = turn ? h : w;
    canvas.height = turn ? w : h;
    if (turn) { g.translate(h, 0); g.rotate(Math.PI / 2); }
    g.drawImage(video, 0, 0, w, h);
    turn = !turn;
    const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8ClampedArray(width * height);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 151 + data[i * 4 + 2] * 28) >> 8;
    try { return [reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(gray, width, height)))).getText()]; }
    catch { return []; } // このコマには写っていない
  };
}

/** Open Food Facts で引く。無ければ null。つながらなければ例外 */
export async function lookupBarcode(code) {
  const fields = 'product_name,product_name_ja,brands,nutriments,serving_size,serving_quantity,quantity';
  const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`, { signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts から読めませんでした（${res.status}）`);
  const json = await res.json();
  return json.status === 0 ? null : fromOpenFoodFacts(json, code);
}
