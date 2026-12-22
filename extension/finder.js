/**
 * Finds an eBay product on Amazon, in tabs behind the page that close again. The panel and the finder page both use it.
 * One to three pages at a time, each with a pause in between. A robot check stops the search and is left to the person.
 * Needs FLMatch (match.js).
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, PAUSE = 3000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const last = [];   // per lane: when its last page was done
  let robots = 0;    // robot checks seen so far
  let open1 = 0;     // and when the next page may open at all: never two at the same moment

  // ── Are the pictures the same? ────────────────────────────
  // Copies often use the maker's own photo. The pictures are the ones the page already shows, made very small and compared.
  const prints = new Map(), OURS = /^https:\/\/(i\.ebayimg\.com|m\.media-amazon\.com)\//;
  const picture = async url => (await fetch(url, { credentials: 'omit' })).blob();
  async function print(url) {
    if (!OURS.test(url || '')) return null;
    if (!prints.has(url)) prints.set(url, (async () => {
      const bitmap = await createImageBitmap(await picture(url));
      const size = 96, big = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
      big.fillStyle = '#fff'; big.fillRect(0, 0, size, size);
      const k = size / Math.max(bitmap.width, bitmap.height);
      big.drawImage(bitmap, 0, 0, bitmap.width * k, bitmap.height * k);
      const px = big.getImageData(0, 0, size, size).data;
      let l = size, t = size, r = -1, b = -1;   // cut off the white around the product: sites add different amounts
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = (y * size + x) * 4; if (px[i] + px[i + 1] + px[i + 2] < 720) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); } }
      if (r - l < 8 || b - t < 8) return null;
      const small = new OffscreenCanvas(9, 8).getContext('2d', { willReadFrequently: true });
      small.imageSmoothingQuality = 'high'; small.drawImage(big.canvas, l, t, r - l + 1, b - t + 1, 0, 0, 9, 8);
      const s = small.getImageData(0, 0, 9, 8).data, gray = i => s[i * 4] * 0.3 + s[i * 4 + 1] * 0.6 + s[i * 4 + 2] * 0.1, bits = [];
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(gray(y * 9 + x) > gray(y * 9 + x + 1));
      return bits;
    })().catch(() => null));
    return prints.get(url);
  }
  /** Item id → how far its picture is from the target's. Empty if the target has no usable picture. */
  async function distances(target, items) {
    const goal = await print(target?.image), found = new Map();
    if (goal) await Promise.all(items.map(async i => { const p = await print(i.image); if (p) found.set(i.id, p.filter((bit, n) => bit !== goal[n]).length); }));
    return found;
  }
  /** The small version of a photo, which is all that is needed to compare. */
  const small = url => String(url).replace(/\/s-l\d+\./, '/s-l225.').replace(/\._[^/]*_\.(\w+)$/, '._SL200_.$1');
  /** How many of a's photos are also on b's page. */
  async function samePhotos(a, b) {
    const [pa, pb] = await Promise.all([a, b].map(async x => (await Promise.all((x.photos || []).slice(0, 8).map(u => print(small(u))))).filter(Boolean)));
    return pa.filter(p => pb.some(q => p.filter((bit, n) => bit !== q[n]).length <= 5)).length;
  }

  /** One photo, small, as a data: address, for the model in photos.js. */
  async function photo(url) {
    if (!OURS.test(url)) return null;
    const blob = await picture(small(url)), bytes = new Uint8Array(await blob.arrayBuffer());
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(blob.type) || bytes.length > 1e6) return null;
    let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `data:${blob.type};base64,${btoa(s)}`;
  }

  // ── Reading a page behind the one in front ────────────────
  async function read(url, windowId, lane = 0) {
    const at = Math.max(Date.now(), (last[lane] || 0) + PAUSE, open1), before = robots;
    open1 = at + 1000;
    await sleep(at - Date.now());
    if (robots > before) return { kind: 'check' };   // another page met a robot check meanwhile: this one is not opened
    const tab = await chrome.tabs.create({ url, active: false, windowId });
    let stay = false;
    try {
      for (let i = 0; i < 100; i++) { const t = await chrome.tabs.get(tab.id); if (t.status === 'complete' && /^https:/.test(t.url || '')) break; await sleep(200); }
      const got = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] }))[0]?.result;
      if (got?.kind === 'check') { stay = true; robots++; await chrome.tabs.update(tab.id, { active: true }); }
      return got;
    } finally { last[lane] = Date.now(); if (!stay) await chrome.tabs.remove(tab.id).catch(() => {}); }
  }

  const known = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
  /** Everything on the first page of these Amazon searches, best match first: { state: 'found', ranked } or { state: 'none' | 'check' | 'error' }. */
  async function search(item, urls, windowId, lane) {
    const seen = new Map();
    for (const url of urls) {
      const got = await read(url, windowId, lane);
      if (got?.kind === 'check') return { state: 'check' };
      if (got?.site !== 'amazon') return { state: 'error' };
      (got.items || []).forEach((i, place) => { if (!seen.has(i.id)) seen.set(i.id, { i, place }); });
    }
    // Amazon's first results always count, however their names compare. After that the ones whose names fit best.
    const all = [...seen.values()], top = all.filter(x => x.place < 16).map(x => x.i), rest = M.rank(item, all.filter(x => x.place >= 16).map(x => x.i)).slice(0, 8).map(x => x.item);
    const first = [...top, ...rest], pictures = await distances(item, first);
    return first.length ? { state: 'found', ranked: M.rank(item, first, pictures).map(x => ({ ...x, place: seen.get(x.item.id).place })) } : { state: 'none' };
  }
  /** For the panel: { state: 'found', item, match } from the search page alone. */
  async function find(item, { windowId } = {}) {
    const got = await search(item, [M.searches(item)[0].url], windowId);
    if (got.state !== 'found') return got;
    // Nothing that fits well: Amazon's own first answer, if the names have anything in common
    const best = M.best(got.ranked) || got.ranked.filter(x => x.match.share >= 0.3 && M.total(x.item) !== null).sort((a, b) => a.place - b.place)[0];
    return best ? { state: 'found', ...best } : { state: 'none' };
  }

  // ── For the finder page, which looks closer ───────────────
  /** What is on an eBay page of results: { state: 'found', items } */
  async function results(url, windowId, lane) {
    const got = await read(url, windowId, lane);
    return got?.kind === 'check' ? { state: 'check' } : got?.kind === 'list' ? { state: 'found', items: got.items } : got?.site === 'ebay' ? { state: 'none', items: [] } : { state: 'error' };
  }
  /** When an eBay listing was bought: { state: 'found', sales } */
  async function history(url, windowId, lane) {
    const got = await read(url, windowId, lane);
    return got?.kind === 'check' ? { state: 'check' } : got?.kind === 'history' ? { state: 'found', sales: got.sales } : { state: got?.site === 'ebay' ? 'none' : 'error' };
  }
  /** Reads the eBay listing. What was known before is kept where the page doesn't say, or can't be shown. */
  async function listing(from, windowId, lane) {
    let ebay = { photos: [], codes: [], ...from };
    const got = await read('https://www.ebay.com/itm/' + from.id, windowId, lane);
    if (got?.kind === 'check') return { state: 'check' };
    if (got?.kind === 'item' && got.item.id === from.id) ebay = { ...ebay, ...known(got.item), read: true };
    if (!ebay.photos.length && ebay.image) ebay.photos = [ebay.image];
    return { state: 'found', ebay };
  }
  /** One Amazon product: { state: 'found', item }, or 'none' if Amazon doesn't show it any more. */
  async function product(id, windowId, lane) {
    const got = await read('https://www.amazon.com/dp/' + id, windowId, lane);
    return got?.kind === 'check' ? { state: 'check' } : got?.site !== 'amazon' ? { state: 'error' } : got.kind === 'item' && got.item.id === id ? { state: 'found', item: got.item } : { state: 'none' };
  }
  /** Opens one Amazon product and compares everything on its page. */
  async function open(ebay, item, windowId, lane) {
    const got = await read('https://www.amazon.com/dp/' + item.id, windowId, lane);
    if (got?.kind === 'check') return { state: 'check' };
    if (got?.kind !== 'item' || got.item.id !== item.id) return { state: 'none' };
    const full = { ...item, ...known(got.item) };
    if (!got.item.named) full.title = item.title;   // the name in the search results is better than a guess
    if (/unavailable/i.test(full.stock || '')) full.price = null;
    if (!full.photos?.length && full.image) full.photos = [full.image];
    const alike = (await distances(ebay, [full])).get(full.id) ?? null;
    return { state: 'found', item: full, match: M.compare(ebay, full, alike, await samePhotos(ebay, full)) };
  }

  /**
   * Works through a list, a few pages at a time. work(x, lane) answers 'check' or 'error' when a page could not be read.
   * A robot check stops all of it. Answers what went wrong, in words, or ''.
   */
  async function many(list, { pages = 1, site, stopped, tell, work }) {
    let next = 0, failed = 0, wrong = '';
    const lane = async n => {
      while (!wrong && !stopped() && next < list.length) {
        const x = list[next++];
        tell(next, list.length);
        let state;
        try { state = await work(x, n); } catch (err) { console.error(err); wrong ||= 'Something went wrong, so it stopped. You can go on where it was.'; return; }
        if (state === 'check') wrong ||= `${site} wants to check that a person is there. Answer it in the tab that opened, then go on here.`;
        failed = state === 'error' ? failed + 1 : 0;
        if (failed > 2) wrong ||= 'Several pages could not be read, so it stopped. Check your connection and try again.';
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, Math.max(1, pages)) }, (_, n) => lane(n)));
    return wrong;
  }

  root.FLFinder = { distances, find, results, history, listing, search, product, open, many, photo };
})(globalThis);
