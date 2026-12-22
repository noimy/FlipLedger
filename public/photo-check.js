/**
 * Do two photos show the same product? A small free model (DINOv2 small, Apache 2.0, about 23 MB) runs in this browser.
 * No key and no cost. The photos stay on this computer; only the model itself is downloaded, the first time it is needed.
 *
 * What it can and can't do, from trying it on 28 real listing photos: other products scored 0.32 or less, lookalikes of
 * the same kind mostly 0.5 to 0.8, a very similar photo 0.9, and the same photo in another size 0.98. So a low score is a safe no, a very high
 * one supports a yes, and everything in between is a question for the person.
 */
(function (root) {
  'use strict';
  const SAME = 0.94, OTHER = 0.45, KIND = 0.6;

  // The library's address has its version in it, and its contents are checked. It runs in a worker, which can't reach the page or its sign-in.
  const WORKER = `
    const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js', HASH = 'sha256-i1oxcfiHa6srGCCn1l64dijj0wu16oW53TmOdus03ss=';
    let model;
    const load = async () => {
      const code = await (await fetch(LIB, { integrity: HASH })).blob();
      const T = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      return { T, run: await T.pipeline('image-feature-extraction', 'onnx-community/dinov2-small', { revision: '8b1f705a3a7f6f062f6bdd21986c1583d3ef105d', dtype: 'q8', device: 'wasm' }) };
    };
    let line = Promise.resolve();
    onmessage = ({ data: { id, photo } }) => { line = line.then(async () => {
      try {
        const { T, run } = await (model ??= load().catch(err => { postMessage({ broken: String(err) }); throw err; }));
        const out = await run(await T.RawImage.fromBlob(await (await fetch(photo)).blob())), v = Array.from(out.data.slice(0, out.dims.at(-1))), size = Math.hypot(...v);
        postMessage({ id, v: v.map(x => x / size) });
      } catch (err) { postMessage({ id, error: String(err) }); }
    }); };`;
  let worker = null, next = 0, broken = false;
  const waiting = new Map(), known = new Map();
  function fail() { broken = true; worker?.terminate(); worker = null; for (const done of waiting.values()) done(null); waiting.clear(); }
  function ask(photo) {
    if (broken || !root.Worker) return Promise.resolve(null);
    if (!worker) {
      worker = new root.Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })));
      worker.onerror = fail;
      worker.onmessage = ({ data }) => { if (data.broken) { console.warn('Photo check:', data.broken); return fail(); } if (data.error) console.warn('Photo check:', data.error); waiting.get(data.id)?.(data.v || null); waiting.delete(data.id); };
    }
    return new Promise(done => { const id = ++next; waiting.set(id, done); worker.postMessage({ id, photo }); setTimeout(() => { if (waiting.has(id)) fail(); }, 120e3); });
  }
  /** What the model makes of one photo. get: address → the photo as a data: address. */
  function look(url, get) {
    if (!known.has(url)) known.set(url, Promise.resolve(get(url)).then(photo => (photo ? ask(photo) : null)).catch(() => null).then(v => { if (!v) known.delete(url); return v; }));
    return known.get(url);
  }
  const alike = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  /** For each of their photos, how much it looks like the closest of mine (0 to 1). Photos that can't be read are left out. */
  async function compare(mine, theirs, get) {
    const [a, b] = await Promise.all([mine, theirs].map(async list => (await Promise.all(list.map(u => look(u, get)))).filter(Boolean)));
    return a.length ? b.map(v => Math.max(...a.map(m => alike(m, v)))) : [];
  }

  /**
   * 'yes', 'no' or 'ask'. match: what the extension made of the titles, sizes, brands and barcodes. scores: from compare().
   * Yes takes more than a photo: sellers use one photo for several sizes and packs, so nothing may speak against it.
   */
  function decide(match, scores) {
    const top = scores.length ? Math.max(...scores) : null, twins = scores.filter(s => s >= SAME).length;
    if (match.level === 'exact') return 'yes';
    if (top !== null && ((top < OTHER && match.score < 65) || (top < KIND && match.level === 'different'))) return 'no';
    if (top === null && match.level === 'different') return 'no';
    return !match.against && twins && (twins > 1 || match.level === 'likely') ? 'yes' : 'ask';
  }

  root.FLPhotoCheck = { compare, decide, works: () => !broken };
})(globalThis);
