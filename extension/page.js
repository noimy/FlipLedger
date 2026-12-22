/**
 * Reads the eBay or Amazon page that is open in the front tab, as you see it. The panel runs this once when a page
 * opens and again on "Read again". It clicks nothing, loads nothing and changes nothing on the page.
 *
 * The value of this file is what it found:
 *   { site, kind: 'list', items: […], seller }   search results, a shop, a seller's items
 *   { site, kind: 'item', item }                 one product
 *   { site, kind: 'history', sales }            when an eBay listing was bought, and how many. Not by whom
 *   { site, kind: 'check' }                      the site wants to know if a person is there: that is for you to answer
 *   { site, kind: 'other' }                      anything else
 * It goes by links, prices and labels rather than exact class names, because those change often.
 */
(() => {
  'use strict';
  const site = /(^|\.)ebay\.com$/.test(location.hostname) ? 'ebay' : /(^|\.)amazon\.com$/.test(location.hostname) ? 'amazon' : 'other';
  const MAX = 240;
  const tidy = s => String(s ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const shown = e => tidy(e?.innerText || e?.textContent);
  const first = (box, ...selectors) => { for (const s of selectors) { const e = box.querySelector(s); if (e && shown(e)) return e; } return null; };
  const amount = s => { const m = String(s ?? '').match(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/); return m ? +m[1].replace(/,/g, '') : null; };
  const picture = img => { const u = img?.currentSrc || img?.src || img?.dataset?.src || ''; return /^https:/.test(u) ? u : ''; };
  const OLD_PRICE = 's, del, strike, [class*="strike" i], [class*="text-price"], [class*="original-price" i], [class*="was-price" i]';

  function priceIn(box) {
    for (const e of box.querySelectorAll('[class*="price" i]')) {
      if (e.closest(OLD_PRICE)) continue;
      const n = amount(shown(e));
      if (n !== null) return n;
    }
    return amount(shown(box).replace(/\+?\s*\$[\d.,]+\s*(?:shipping|delivery|postage)/gi, ''));
  }
  /** What the buyer pays for shipping: 0 for free, null when the text doesn't say. */
  function shippingFrom(text) {
    if (/^\+?\s*free\s+(?:[a-z0-9-]+\s+){0,3}(?:shipping|delivery|postage)\b/i.test(text)) return 0;
    const m = text.match(/^\+?\s*(?:US\s*)?\$\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:[a-z]+\s+){0,2}(?:shipping|delivery|postage)\b/i) || text.match(/^(?:shipping|delivery|postage):?\s*(?:US\s*)?\$\s*(\d[\d,]*(?:\.\d{1,2})?)/i);
    return m ? +m[1].replace(/,/g, '') : null;
  }
  /** Looks at one piece of text at a time: in the whole text, a price could end up next to the word "shipping". */
  function shippingIn(box) {
    for (const e of box?.querySelectorAll('*') || []) {
      if (e.childElementCount > 3) continue;
      const t = shown(e), n = t.length < 200 ? shippingFrom(t) : null;
      if (n !== null) return n;
    }
    return null;
  }
  const soldIn = text => (text.match(/(?<![$\d.,])(\d[\d,.]*[KM]?\+?)\s+sold\b(?!\s+[a-z]{3,9}\s+\d)/i) || text.match(/(\d[\d,.]*[KM]?\+?)\s+bought\b/i) || [])[1] || '';
  /** The day on "Sold Dec 20, 2026", as 2026-12-20. Only sold results have it. */
  function soldDay(text) {
    const m = text.match(/\bsold\s+([a-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})/i), month = m ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) : -1;
    return month < 0 || month % 3 ? '' : `${m[3]}-${String(month / 3 + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const setTo = (o, k, v) => { if (!o[k] && v) o[k] = v; };

  /** Barcode, brand and part number from a list of label/value pairs. */
  function facts(pairs) {
    const out = { brand: '', mpn: '', model: '', codes: [] };
    for (const [label, value] of pairs) {
      const l = tidy(label).replace(/[\s:]+$/, '').toLowerCase(), v = tidy(value).replace(/^[\s:]+/, '');
      if (!v || /^(does not apply|n\/?a|unbranded|generic|not applicable|unknown|no brand)$/i.test(v)) continue;
      if (l === 'brand' || l === 'brand name') setTo(out, 'brand', v.slice(0, 80));
      else if (/^(mpn|manufacturer part number|part number)$/.test(l)) setTo(out, 'mpn', v.slice(0, 80));
      else if (/^(model|item model number|model number|model name)$/.test(l)) setTo(out, 'model', v.slice(0, 80));
      else if (/^(upc|ean|isbn|isbn-1[03]|gtin|global trade identification number)$/.test(l)) out.codes.push(...(v.replace(/(\d)-(?=\d)/g, '$1').match(/\b\d{8,14}\b/g) || []));
    }
    out.codes = [...new Set(out.codes)].slice(0, 10);
    return out;
  }
  /** The product as the page describes it to search engines. */
  function described() {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data; try { data = JSON.parse(s.textContent); } catch { continue; }
      const all = [data, ...(Array.isArray(data) ? data : []), ...(data?.['@graph'] || [])];
      const p = all.find(x => x && [].concat(x['@type'] || []).includes('Product'));
      if (p) return p;
    }
    return {};
  }

  // ── eBay ──────────────────────────────────────────────────
  const ebayId = href => (String(href).match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?=[/?#]|$)/) || [])[1] || '';
  const ebayTitle = s => tidy(s).replace(/^(?:new listing|sponsored)\s*/i, '').replace(/\s*opens in a new window or tab\.?$/i, '').trim();
  /** The username, or "str/<shop>" if only the shop's address is known: a shop's name is not the seller's username. */
  function sellerFrom(...links) {
    for (const at of [/[?&]_s(?:sn|asl)=([^&#]+)/, /\/usr\/([^/?#]+)/, /\/(str\/[^/?#]+)/]) for (const href of links) {
      const m = String(href).match(at);
      if (m) try { return decodeURIComponent(m[1]).slice(0, 64); } catch { /* try the next one */ }
    }
    return '';
  }
  const sellerLinks = box => [...box.querySelectorAll('a[href*="_ssn="], a[href*="/usr/"], a[href*="/str/"]')].map(a => a.href);

  function ebayList() {
    // On a search page only the results count: notifications and "you may also like" rows have listings in them too.
    const results = document.querySelector('ul.srp-results'), area = results?.querySelector('a[href*="/itm/"]') ? results : document;
    // eBay fills up a short list with "Results matching fewer words". Those are often something else.
    const fewer = area === results ? [...results.children].find(e => /^results matching fewer words/i.test(shown(e))) : null;
    const links = [...area.querySelectorAll('a[href*="/itm/"]')].map(a => [a, ebayId(a.href)]).filter(([, id]) => id);
    const inShop = /^\/(str|usr)\//.test(location.pathname);
    const onPage = inShop ? sellerFrom(location.href, ...sellerLinks(document)) : sellerFrom(location.href), seen = new Set(), items = [];
    for (const [a, id] of links) {
      if (seen.has(id) || items.length >= MAX) continue;
      // The listing's box: go up for as long as nothing else for sale is in it.
      let box = a;
      for (let up = a.parentElement; up && up !== document.body; up = up.parentElement) {
        if ([...up.querySelectorAll('a[href*="/itm/"]')].some(x => { const other = ebayId(x.href); return other && other !== id; })) break;
        box = up;
        if (up.matches('li, article') && /\$\s*\d/.test(shown(up))) break;
      }
      const text = shown(box), price = priceIn(box), img = box.querySelector('img');
      const title = ebayTitle(shown(first(box, '[role="heading"]', 'h3', 'h2', '[class*="title" i]'))) || ebayTitle(img?.alt) || ebayTitle(shown(a));
      if (!title || price === null) continue;
      seen.add(id);
      const who = [...box.querySelectorAll('span, a')].map(shown).map(t => t.match(/^([\w.*-]{2,64})\s*(?:\([\d.,]+[KM]?\)\s*)?\d{1,3}(?:\.\d+)?%/)).find(Boolean);
      items.push({ site, id, url: 'https://www.ebay.com/itm/' + id, title: title.slice(0, 300), image: picture(img), price, shipping: shippingIn(box), sold: soldIn(text), soldOn: soldDay(text), used: /\b(?:pre-owned|used|refurbished|open box|for parts|parts only)\b/i.test(text.replace(title, ' ')), abroad: /\b(?:from|located in)\s+(?:china|hong kong|taiwan|japan|india|korea|vietnam|thailand|united kingdom|canada|germany|israel|turkey|ukraine)\b/i.test(text.replace(title, ' ')), loose: !!fewer && !!(fewer.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING), seller: who ? who[1] : onPage });
    }
    return { site, kind: 'list', items, seller: onPage, sold: /[?&]LH_Sold=1\b/.test(location.search) };
  }

  function ebayItem(id) {
    const p = described(), offer = [].concat(p.offers || [])[0] || {};
    const pairs = [...document.querySelectorAll('[class*="labels-values"]')].map(e => [e.querySelector('[class*="__labels"]'), e.querySelector('[class*="__values"]')]).filter(([l, v]) => l && v).map(p => p.map(shown));
    for (const dt of document.querySelectorAll('dt')) pairs.push([shown(dt), shown(dt.nextElementSibling)]);
    pairs.push(['brand', p.brand?.name || p.brand], ['mpn', p.mpn], ['model', p.model?.name || p.model], ['gtin', p.gtin13 || p.gtin12 || p.gtin || p.gtin14 || p.gtin8]);
    const box = document.querySelector('#mainContent, main, [role="main"]') || document.body, text = shown(box);
    const ship = pairs.find(([l]) => /^(shipping|delivery|postage)\b/i.test(tidy(l)));
    // The big photo. Sale icons and the like can come before it, but those are not on eBay's photo server.
    const onEbay = css => [...new Set([...box.querySelectorAll(css)].map(picture).filter(u => u.startsWith('https://i.ebayimg.com/')))], photos = onEbay('[class*="image-carousel"] img').slice(0, 12);
    const photo = photos[0] || onEbay('[class*="image"] img')[0] || document.querySelector('meta[property="og:image"]')?.content;
    const price = first(box, '[class*="price-primary"]', '[itemprop="price"]', '[data-testid*="price"]');
    return { site, kind: 'item', item: {
      site, id, url: 'https://www.ebay.com/itm/' + id, title: ebayTitle(shown(first(box, 'h1')) || p.name || document.title.replace(/\s*\|\s*eBay.*$/, '')).slice(0, 300),
      image: photo || [].concat(p.image || [])[0] || '', photos,
      price: amount(shown(price)) ?? (Number(offer.price) > 0 ? Number(offer.price) : null),
      shipping: ship ? (/^free\b/i.test(ship[1]) ? 0 : amount(ship[1])) : null,
      sold: soldIn(text), seller: sellerFrom(...sellerLinks(box)), stock: (text.match(/\b(?:more than \d+|\d+|last one) available(?![a-z])/i) || [])[0] || '', ...facts(pairs),
    } };
  }

  /** "Item Purchase History": one row for each time it was bought. */
  function ebayHistory() {
    const sales = [];
    for (const tr of document.querySelectorAll('table tr')) {
      const cells = [...tr.cells].map(shown), at = cells.findIndex(c => /^\d{1,2} [a-z]{3} \d{4}\b|^[a-z]{3}[- ]\d{1,2}[-, ]+\d{2,4}\b/i.test(c));
      if (at < 1) continue;
      const m = cells[at].match(/^(\d{1,2}) ([a-z]{3}) (\d{4})/i) || (cells[at].match(/^([a-z]{3})[- ](\d{1,2})[-, ]+(\d{2,4})/i) || []).map((x, i, a) => (i === 1 ? a[2] : i === 2 ? a[1] : x));
      const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(String(m[2]).toLowerCase()), n = +cells[at - 1].replace(/,/g, '');
      if (month >= 0 && month % 3 === 0) sales.push({ day: `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(month / 3 + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`, n: n > 0 && n < 1e4 ? n : 1 });
    }
    return { site, kind: 'history', sales };
  }

  // ── Amazon ────────────────────────────────────────────────
  const asinOf = s => (String(s).match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?#]|$)/i) || [])[1]?.toUpperCase() || '';

  /** Amazon writes a price twice, once for screen readers. Where that one is empty, dollars and cents are in separate boxes. */
  function amazonPrice(e) {
    if (!e) return null;
    const plain = amount([...e.querySelectorAll('.a-offscreen')].map(x => x.textContent).find(t => /\d/.test(t)));
    if (plain !== null) return plain;
    const whole = tidy(e.querySelector('.a-price-whole')?.textContent).replace(/\D/g, ''), cents = tidy(e.querySelector('.a-price-fraction')?.textContent).replace(/\D/g, '');
    return whole ? +(whole + '.' + (cents || '00')) : amount(shown(e));
  }

  function amazonList() {
    const items = [], seen = new Set();
    for (const box of document.querySelectorAll('[data-asin]')) {
      const id = String(box.dataset.asin).toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(id) || seen.has(id) || items.length >= MAX) continue;
      const img = box.querySelector('img'), text = shown(box);
      // Some results show the brand and the name as two headings
      const heads = [...box.querySelectorAll('h2')].map(e => tidy(e.getAttribute('aria-label')).replace(/^sponsored ad\s*[-–]\s*/i, '') || shown(e)).filter(Boolean);
      const title = heads.length > 1 && heads[0].length < 30 && !heads[1].toLowerCase().startsWith(heads[0].toLowerCase()) ? heads.join(' ') : heads.sort((a, b) => b.length - a.length)[0] || tidy(img?.alt).replace(/^sponsored ad\s*[-–]\s*/i, '');
      if (!title) continue;
      seen.add(id);
      items.push({ site, id, url: 'https://www.amazon.com/dp/' + id, title: title.slice(0, 300), image: picture(img), price: amazonPrice(box.querySelector('.a-price:not(.a-text-price)')) ?? priceIn(box), shipping: shippingIn(box), sold: soldIn(text), rating: (text.match(/\b([1-5](?:\.\d)?) out of 5/) || box.innerHTML.match(/\b([1-5](?:\.\d)?) out of 5/) || [])[1] || '' });
    }
    // Best sellers and the like: a grid of links with a photo in them
    if (!items.length || /\/(?:zgbs|gp\/(?:bestsellers|new-releases|movers-and-shakers))\b|best-?sellers/i.test(location.pathname)) for (const a of document.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]')) {
      const id = asinOf(a.href), img = a.querySelector('img');
      if (!id || seen.has(id) || !img || items.length >= MAX) continue;
      let box = a;
      for (let up = a.parentElement; up && up !== document.body; up = up.parentElement) { if ([...up.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]')].some(x => { const other = asinOf(x.href); return other && other !== id; })) break; box = up; }
      const names = [...box.querySelectorAll('a')].filter(x => asinOf(x.href) === id).map(shown).filter(t => t.length > 8 && !/^\$|out of 5/.test(t)), title = tidy(img.alt).length > 8 ? tidy(img.alt) : names[0] || '';
      if (!title) continue;
      seen.add(id);
      items.push({ site, id, url: 'https://www.amazon.com/dp/' + id, title: title.slice(0, 300), image: picture(img), price: amazonPrice(box.querySelector('.a-price:not(.a-text-price)')) ?? priceIn(box), shipping: null, sold: '', rating: (shown(box).match(/\b([1-5](?:\.\d)?) out of 5/) || [])[1] || '' });
    }
    return { site, kind: 'list', items };
  }

  function amazonItem(id) {
    const pairs = [];
    for (const tr of document.querySelectorAll('[id^="productDetails"] tr, [id^="productOverview"] tr, #prodDetails tr, #technicalSpecifications_section_1 tr')) {
      const [a, b] = tr.querySelectorAll('th, td');
      if (a && b) pairs.push([shown(a), shown(b)]);
    }
    for (const li of document.querySelectorAll('[id^="detailBullets"] li')) { const [l, ...v] = shown(li).split(':'); pairs.push([l, v.join(':')]); }
    const by = shown(document.querySelector('#bylineInfo')).replace(/^visit the\s+|\s+store$|^brand:\s*/gi, '');
    pairs.push(['brand', by]);
    const buy = document.querySelector('#buybox, #desktop_buybox, #rightCol') || document.body;
    const price = first(document, '#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price)', '#corePrice_feature_div .a-price:not(.a-text-price)', '#corePrice_desktop .a-price:not(.a-text-price)', '#price_inside_buybox', '#priceblock_ourprice', '#apex_desktop .a-price:not(.a-text-price)');
    const big = document.querySelector('#landingImage, #imgBlkFront, #imgTagWrapperId img, #main-image');
    // The name comes from its own box only: the first heading on the page can be "Chat history", from Amazon's chat
    return { site, kind: 'item', item: {
      site, id, url: 'https://www.amazon.com/dp/' + id, title: (shown(document.querySelector('#productTitle')) || tidy(document.title).replace(/^amazon\.com\s*:\s*/i, '').split(' : ')[0]).slice(0, 300), named: !!shown(document.querySelector('#productTitle')), image: picture(big), photos: [...new Set([picture(big), ...[...document.querySelectorAll('#altImages img')].map(picture)].filter(u => u.startsWith('https://m.media-amazon.com/images/I/')))].slice(0, 12),
      price: amazonPrice(price), shipping: shippingFrom(shown(document.querySelector('#mir-layout-DELIVERY_BLOCK, #deliveryBlockMessage'))),
      sold: soldIn(shown(document.querySelector('#social-proofing-faceout-title-tk_bought, #socialProofingAsinFaceout_feature_div'))),
      stock: shown(document.querySelector('#availability, #outOfStock')).slice(0, 80),
      seller: shown(buy.querySelector('#sellerProfileTriggerId, #merchantInfoFeature_feature_div .offer-display-feature-text, #merchant-info')).slice(0, 80), ...facts(pairs),
    } };
  }

  if (document.querySelector('form[action*="validateCaptcha"], form[action*="captcha" i], #captcha-box, #captchacharacters') || /^(pardon our interruption|robot check|security measure)/i.test(document.title)) return { site, kind: 'check' };
  if (site === 'ebay') {
    if (/^error page/i.test(document.title)) return { site, kind: 'other', seller: '' };
    if (/^\/bin\/purchasehistory/i.test(location.pathname) || /^item purchase history/i.test(document.title)) return ebayHistory();
    const id = ebayId(location.href), list = id ? null : ebayList();
    return id ? ebayItem(id) : list.items.length ? list : { site, kind: 'other', seller: list.seller };
  }
  if (site === 'amazon') {
    const id = asinOf(location.href), list = id ? null : amazonList();
    return id ? amazonItem(id) : list.items.length ? list : { site, kind: 'other' };
  }
  return { site, kind: 'other' };
})();
