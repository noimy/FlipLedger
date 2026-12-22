/**
 * Finds an eBay product on Amazon, in tabs behind the page that close again. The panel and FlipLedger both use it.
 * One page at a time with a pause in between. A robot check stops the search and is left to the person.
 * Needs FLMatch (match.js).
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, PAUSE = 3000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let last = 0;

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

  /** One photo, small, as a data: address. FlipLedger can't read these two sites' pictures itself. */
  async function photo(url) {
    if (!OURS.test(url)) return null;
    const blob = await picture(small(url)), bytes = new Uint8Array(await blob.arrayBuffer());
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(blob.type) || bytes.length > 1e6) return null;
    let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `data:${blob.type};base64,${btoa(s)}`;
  }

  // ── Reading a page behind the one in front ────────────────
  async function read(url, windowId) {
    if (/^https:\/\/www\.amazon\.com\//.test(url)) await sleep(Math.max(0, last + PAUSE - Date.now()));
    const tab = await chrome.tabs.create({ url, active: false, windowId });
    let stay = false;
    try {
      for (let i = 0; i < 100; i++) { const t = await chrome.tabs.get(tab.id); if (t.status === 'complete' && /^https:/.test(t.url || '')) break; await sleep(200); }
      const got = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] }))[0]?.result;
      if (got?.kind === 'check') { stay = true; await chrome.tabs.update(tab.id, { active: true }); }
      return got;
    } finally { last = Date.now(); if (!stay) await chrome.tabs.remove(tab.id).catch(() => {}); }
  }

  const known = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
  /** Everything on the first page of Amazon, best match first: { state: 'found', ranked } or { state: 'none' | 'check' | 'error', site }. */
  async function search(item, windowId, by) {
    const seen = new Map();
    for (const s of M.searches(item).filter(s => by.includes(s.by))) {
      const got = await read(s.url, windowId);
      if (got?.kind === 'check') return { state: 'check', site: 'amazon' };
      if (got?.site !== 'amazon') return { state: 'error', site: 'amazon' };
      for (const i of got.items || []) if (!seen.has(i.id)) seen.set(i.id, i);
    }
    const first = M.rank(item, [...seen.values()]).slice(0, 24).map(x => x.item), pictures = await distances(item, first);
    return first.length ? { state: 'found', ranked: M.rank(item, first, pictures) } : { state: 'none' };
  }
  /** For the panel: { state: 'found', item, match } from the search page alone. */
  async function find(item, { windowId } = {}) {
    const got = await search(item, windowId, ['name']);
    if (got.state !== 'found') return got;
    const best = M.best(got.ranked);
    return best ? { state: 'found', ...best } : { state: 'none' };
  }

  // ── For FlipLedger, which goes through the results one by one ──
  /** Reads the eBay listing, then lists what Amazon shows for it. from: what FlipLedger knows, in case eBay can't show it. */
  async function list(from, windowId) {
    let item = { site: 'ebay', url: '', price: null, shipping: null, photos: [], codes: [], ...from };
    if (from.id) {
      const got = await read('https://www.ebay.com/itm/' + from.id, windowId);
      if (got?.kind === 'check') return { state: 'check', site: 'ebay' };
      if (got?.kind === 'item' && got.item.id === from.id) item = { ...item, ...known(got.item), read: true };
    }
    if (!item.title) return { state: 'error', site: 'ebay' };
    if (!item.photos.length && item.image) item.photos = [item.image];
    const got = await search(item, windowId, ['name', 'barcode']);
    return got.state === 'found' ? { ...got, ebay: item } : got;
  }
  /** Opens one Amazon product and compares everything on its page. ebay and item: as list() gave them. */
  async function open(ebay, item, windowId) {
    const got = await read('https://www.amazon.com/dp/' + item.id, windowId);
    if (got?.kind === 'check') return { state: 'check', site: 'amazon' };
    if (got?.kind !== 'item' || got.item.id !== item.id) return { state: 'none' };
    const full = { ...item, ...known(got.item) };
    if (/unavailable/i.test(full.stock || '')) full.price = null;
    if (!full.photos?.length && full.image) full.photos = [full.image];
    const alike = (await distances(ebay, [full])).get(full.id) ?? null;
    return { state: 'found', item: full, match: M.compare(ebay, full, alike, await samePhotos(ebay, full)) };
  }

  root.FLFinder = { distances, find, list, open, photo };
})(globalThis);
