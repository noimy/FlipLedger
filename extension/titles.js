/**
 * Titles written by the small AI that is built into Chrome. It runs on this computer: no key, no cost, nothing is sent away.
 * Not every computer has it. What it writes is only used if every word comes from the eBay or the Amazon name.
 */
(function (root) {
  'use strict';
  const F = root.FLFinds, OPTIONS = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
  const SHAPE = { type: 'object', properties: { title: { type: 'string', maxLength: 80 } }, required: ['title'], additionalProperties: false };
  const ASK = 'You write titles for eBay listings. Use only words from the two names you are given. Start with what the product is, then its most searched features, size, color and how many are in the pack. At most 80 characters. No brand names, no punctuation, no word twice, no praise.';
  const SMALL = new Set('for with and of in to the a an'.split(' ')), key = w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/(?<=\p{L}{3})s$/u, '');

  /** The title if it can be used, otherwise ''. */
  function checked(title, ebay, amazon) {
    const words = String(title ?? '').replace(/[,|;:!"“”]+/g, ' ').replace(/\s+/g, ' ').trim().split(' '), known = new Set(`${ebay?.title || ''} ${amazon?.title || ''}`.split(/[\s,|/()-]+/).map(key)), brand = new Set(String(amazon?.brand || '').split(/\s+/).map(key).filter(Boolean)), out = [], seen = new Set();
    for (const w of words) {
      const k = key(w);
      if (!k) continue;
      if (brand.has(k) || !(SMALL.has(k) || known.has(k) || w.split(/[/-]/).every(p => known.has(key(p))))) return '';
      if (!SMALL.has(k) && seen.has(k)) continue;
      seen.add(k); out.push(w);
    }
    const line = out.join(' ');
    return out.length >= 4 && line.length <= 80 && (!F.risky(line) || F.risky(ebay?.title || '')) ? line : '';
  }

  /** 'ready', 'download' (Chrome fetches it once, a few GB) or 'no'. */
  async function state() {
    try { const s = await root.LanguageModel?.availability(OPTIONS); return s === 'available' ? 'ready' : s === 'downloadable' || s === 'downloading' ? 'download' : 'no'; } catch { return 'no'; }
  }
  /** Has to be called from a click when Chrome still has to fetch it. Answers { write(ebay, amazon), close() }. */
  async function open(tell = () => {}) {
    const base = await root.LanguageModel.create({ ...OPTIONS, initialPrompts: [{ role: 'system', content: ASK }], monitor: m => m.addEventListener('downloadprogress', e => tell(Math.round(e.loaded * 100))) });
    return {
      close: () => base.destroy(),
      async write(ebay, amazon) {
        const one = await base.clone();   // so that one product doesn't colour the next
        try { return checked(JSON.parse(await one.prompt(`eBay: ${ebay.title}\nAmazon: ${amazon.title}`, { responseConstraint: SHAPE })).title, ebay, amazon); }
        catch (err) { console.error(err); return ''; } finally { one.destroy(); }
      },
    };
  }
  root.FLTitles = { checked, state, open };
})(globalThis);
