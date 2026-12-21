/**
 * Tidies the open tab's link and title, and packs what gets sent to FlipLedger.
 * No page access in here, so test/ can run it on its own. The panel uses it as FLClean.
 */
(function (root) {
  'use strict';

  const APP = 'https://flipledger-seven.vercel.app/';
  // Whole host names only: amazon.com.example.net is not Amazon.
  const AMAZON = /^(?:[a-z0-9-]+\.)*amazon\.(?:com|ca|de|fr|it|es|nl|pl|se|sg|ae|sa|in|eg|ie|co\.uk|co\.jp|co\.za|com\.au|com\.mx|com\.br|com\.be|com\.tr)$/;
  const EBAY = /^(?:[a-z0-9-]+\.)*ebay\.(?:com|ca|de|fr|it|es|nl|pl|ch|at|ie|ph|co\.uk|com\.au|com\.hk|com\.my|com\.sg|be)$/;
  // Plain "ref" stays: some shops use it for the product number.
  const TRACKING = /^(?:utm_.*|mc_[ce]id|_ga|_gl|gclid|gclsrc|gbraid|wbraid|gad_.*|dclid|fbclid|msclkid|ttclid|yclid|twclid|igshid|igsh|srsltid|epik|irclickid|irgwc|cjevent|ref_|aff_.*|spm|scm|algo_.*|mkcid|mkevt|mkrid|campid)$/i;

  /** The tab's address if it is a normal web page, else null (new tab, settings, a file). */
  function webPage(link) {
    try { const u = new URL(link); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
  }

  function sourceOf(link) {
    const host = webPage(link)?.hostname || '';
    return AMAZON.test(host) ? 'amazon' : EBAY.test(host) ? 'ebay' : 'other';
  }

  function cleanUrl(link) {
    const u = webPage(link);
    if (!u) return null;
    const source = sourceOf(link);
    const asin = source === 'amazon' && u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=\/|$)/i);
    if (asin) return `https://${u.hostname}/dp/${asin[1].toUpperCase()}`;
    const item = source === 'ebay' && u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?=\/|$)/);
    if (item) return `https://${u.hostname}/itm/${item[1]}`;

    u.username = u.password = '';
    const drop = [...u.searchParams.keys()].filter(k => TRACKING.test(k));
    if (drop.length) drop.forEach(k => u.searchParams.delete(k));   // only then: touching it rewrites the whole query
    if (!/^#[!/]/.test(u.hash)) u.hash = '';                        // some shops keep the page itself in #/…
    if (u.href.length > 2000) u.search = '';   // FlipLedger ignores a save link over 8,000 characters
    return u.href.length > 2000 ? null : u.href;
  }

  const letters = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

  function cleanTitle(title, link) {
    let t = String(title || '').replace(/\s+/g, ' ').trim();
    const source = sourceOf(link);
    if (source === 'amazon') {
      // "Amazon.com: Desk Lamp : Office Products": the site first, the department last
      t = t.replace(/^amazon(?:\.[a-z]{2,3}){1,2}\s*[:|-]\s*/i, '').replace(/\s+: [^:\d]{3,45}$/, '');
    } else if (source === 'ebay') {
      t = t.replace(/(?:\s+for sale(?: online)?)?(?:\s*\||\s+-)\s*ebay(?:\.[a-z.]+)?$/i, '');
    } else {
      // "Desk Lamp | Acme Supplies" on acmesupplies.com
      const host = (webPage(link)?.hostname || '').replace(/^www\./, ''), last = t.match(/^(.+)\s+[|\-–—:·]\s+(.+)$/);
      if (last && letters(last[2]) && [letters(host), letters(host.split('.').at(-2) || ''), letters(host.replace(/\.[^.]+$/, ''))].includes(letters(last[2]))) t = last[1];
    }
    return [...t.trim()].slice(0, 300).join('');   // by character, so an emoji is never cut in half
  }

  /** What was typed as dollars, or null when the box is empty or unreadable. */
  function amount(text) {
    const s = String(text ?? '').trim();
    return s !== '' && Number.isFinite(+s) && +s >= 0 ? Math.round(+s * 100 + 1e-9) / 100 : null;
  }

  /** Link that opens FlipLedger with the product. Everything sits after the #, which browsers never send to a server. */
  function saveLink({ url, title, cost, price, shipping, ebay, confidence }) {
    const data = { v: 1, url: cleanUrl(url), title: cleanTitle(title, url), source: sourceOf(url), cost: amount(cost), price: amount(price), shipping: amount(shipping) };
    if (sourceOf(ebay) === 'ebay') data.ebay = cleanUrl(ebay);   // the eBay listing it was matched with
    if (confidence) data.confidence = confidence;
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    return APP + '#save=' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  root.FLClean = { sourceOf, cleanUrl, cleanTitle, amount, saveLink };
})(globalThis);
