/**
 * Puts a product photo on plain white, squared and centred. A small free model (U-2-Netp, Apache 2.0, about 5 MB) finds the
 * product in this browser: no key, no cost, and the photo stays on this computer. No text, frames or logos: eBay doesn't allow those.
 */
(function (root) {
  'use strict';
  const SIDE = 320, OUT = 1600, FILL = 0.88;
  // Same library and check as photo-check.js. It runs in a worker, which can't reach the page or its sign-in.
  const WORKER = `
    const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js', HASH = 'sha256-i1oxcfiHa6srGCCn1l64dijj0wu16oW53TmOdus03ss=';
    let model;
    const load = async () => {
      const code = await (await fetch(LIB, { integrity: HASH })).blob();
      const T = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      return { T, run: await T.AutoModel.from_pretrained('BritishWerewolf/U-2-Netp', { revision: '7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8', dtype: 'fp32', device: 'wasm' }) };
    };
    onmessage = async ({ data: { id, pixels } }) => {
      try {
        const { T, run } = await (model ??= load()), out = await run({ 'input.1': new T.Tensor('float32', pixels, [1, 3, ${SIDE}, ${SIDE}]) });
        postMessage({ id, mask: Float32Array.from((out['1959'] || out.mask || Object.values(out)[0]).data) });
      } catch (err) { model = null; postMessage({ id, error: String(err) }); }
    };`;
  let worker = null, next = 0;
  const waiting = new Map();
  function ask(pixels) {
    if (!worker) {
      worker = new root.Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })));
      worker.onmessage = ({ data }) => { if (data.error) console.warn('Photo background:', data.error); waiting.get(data.id)?.(data.mask || null); waiting.delete(data.id); };
      worker.onerror = () => { worker = null; for (const done of waiting.values()) done(null); waiting.clear(); };
    }
    return new Promise(done => { const id = ++next; waiting.set(id, done); worker.postMessage({ id, pixels }, [pixels.buffer]); setTimeout(() => { if (waiting.delete(id)) done(null); }, 90e3); });
  }
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  /** What the model wants to see: brightest value 1, then the usual means and spreads. rgba: SIDE × SIDE pixels. */
  function prepare(rgba) {
    const n = rgba.length / 4, out = new Float32Array(n * 3), mean = [0.485, 0.456, 0.406], spread = [0.229, 0.224, 0.225];
    let top = 1; for (let i = 0; i < rgba.length; i++) if (i % 4 < 3 && rgba[i] > top) top = rgba[i];
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = (rgba[i * 4 + c] / top - mean[c]) / spread[c];
    return out;
  }
  /** Where the product is: { alpha: 0 to 255 for each point, box: [x0, y0, x1, y1] from 0 to 1 }. null when it can't be told apart. */
  function outline(mask) {
    let low = Infinity, high = -Infinity; for (const v of mask) { if (v < low) low = v; if (v > high) high = v; }
    if (!(high - low > 0.2)) return null;
    const alpha = new Uint8ClampedArray(mask.length); let x0 = SIDE, y0 = SIDE, x1 = -1, y1 = -1, on = 0;
    for (let i = 0; i < mask.length; i++) {
      const v = (mask[i] - low) / (high - low), a = alpha[i] = Math.round(255 * Math.min(1, Math.max(0, (v - 0.25) / 0.5)));   // a firm edge, no grey haze
      if (a > 127) { on++; const x = i % SIDE, y = (i / SIDE) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return on < mask.length * 0.01 || on > mask.length * 0.97 ? null : { alpha, box: [x0 / SIDE, y0 / SIDE, (x1 + 1) / SIDE, (y1 + 1) / SIDE] };
  }

  /** image: a data: address. Answers the new photo, or null when the product could not be told from its background. */
  async function white(image) {
    const pic = await createImageBitmap(await (await fetch(image)).blob()), small = canvas(SIDE, SIDE), s = small.getContext('2d');
    s.drawImage(pic, 0, 0, SIDE, SIDE);
    const mask = await ask(prepare(s.getImageData(0, 0, SIDE, SIDE).data)), found = mask && outline(mask);
    if (!found) return null;
    const shape = s.createImageData(SIDE, SIDE); found.alpha.forEach((a, i) => { shape.data[i * 4 + 3] = a; }); s.putImageData(shape, 0, 0);
    const cut = canvas(pic.width, pic.height), c = cut.getContext('2d');
    c.imageSmoothingQuality = 'high'; c.drawImage(small, 0, 0, pic.width, pic.height); c.globalCompositeOperation = 'source-in'; c.drawImage(pic, 0, 0);
    const pad = 0.01, [x0, y0, x1, y1] = found.box, x = Math.max(0, x0 - pad) * pic.width, y = Math.max(0, y0 - pad) * pic.height, w = Math.min(1, x1 + pad) * pic.width - x, h = Math.min(1, y1 + pad) * pic.height - y;
    const side = Math.min(OUT, Math.max(800, Math.round(Math.max(w, h) / FILL))), k = side * FILL / Math.max(w, h), out = canvas(side, side), o = out.getContext('2d');
    o.fillStyle = '#fff'; o.fillRect(0, 0, side, side); o.imageSmoothingQuality = 'high';
    o.drawImage(cut, x, y, w, h, (side - w * k) / 2, (side - h * k) / 2, w * k, h * k);
    return out.toDataURL('image/jpeg', 0.9);
  }
  root.FLPhotoClean = { SIDE, prepare, outline, white };
})(globalThis);
