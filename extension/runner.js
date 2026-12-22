/**
 * Looks up one eBay product on Amazon, from start to end: read the listing, search, compare words and photos, open the
 * closest results that are cheap enough, and work out the profit. The finder page calls it, one product at a time.
 * Everything that opens a page or compares photos is handed in, so test/ can run it without Chrome.
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, F = root.FLFinds, OPEN_MOST = 4, PHOTOS = 8;

  /**
   * site: { listing, search, open } from finder.js. photos(mine, theirs): how alike, 0 to 1, for each of theirs.
   * Answers the product with its new state: 'good', 'ask', 'thin' (found, too little profit), 'none', 'error' or 'check'
   * (a robot check: nothing more may be opened). null when stopped() said so.
   */
  async function look(f, { site, photos, rules, tell = () => {}, stopped = () => false }) {
    const seen = new Set();
    let best = f.best || null;
    const worse = c => { if (!best || c.sure > best.sure || (c.sure === best.sure && M.total(c.item) < M.total(best.item))) best = c; };
    if (!f.left) {
      tell('Reading the eBay listing');
      const got = await site.listing(f.ebay);
      if (got.state !== 'found') return { ...f, state: got.state, site: 'ebay' };
      f = { ...f, ebay: { ...f.ebay, ...got.ebay } };
      const most = F.mostToPay(rules, F.priceOf(f));
      if (!(most > 0)) return { ...f, state: 'none', why: F.priceOf(f) > 0 ? 'Too cheap on eBay to make your minimum.' : 'The listing shows no price.' };

      const left = [], links = M.searches(f.ebay).filter(s => s.by !== 'model number').map(s => s.url), short = M.shortSearch(f.ebay);
      for (const urls of [links, short ? [short] : []]) {
        if (left.length || !urls.length) continue;
        if (stopped()) return null;
        tell(urls === links ? 'Searching Amazon' : 'Searching Amazon with fewer words');
        const found = await site.search(f.ebay, urls);
        if (found.state === 'check' || found.state === 'error') return { ...f, state: found.state, site: 'amazon' };
        const fresh = (found.ranked || []).filter(x => !seen.has(x.item.id));
        fresh.forEach(x => seen.add(x.item.id));
        if (fresh.length) tell(`Comparing the photos of ${fresh.length} results`);
        const scores = await Promise.all(fresh.map(x => (x.item.image ? photos(f.ebay.photos.slice(0, PHOTOS), [x.item.image]) : [])));
        fresh.forEach(({ item, match }, i) => {
          const say = M.decide(match, scores[i]), price = M.total(item);
          if (say === 'no') return;
          if (price !== null && price > most) return void (say === 'yes' && worse({ item, match, sure: true }));   // the right one, but no money in it
          left.push({ item, rank: match.score / 100 + (scores[i][0] || 0) });
        });
      }
      f = { ...f, seen: seen.size, left: left.sort((a, b) => b.rank - a.rank).slice(0, OPEN_MOST).map(x => x.item) };
    }
    while (f.left.length) {
      if (stopped()) return null;
      const [next, ...rest] = f.left;
      tell(rest.length ? `Opening one of the ${f.left.length} closest results` : 'Opening the closest result');
      const got = await site.open(f.ebay, next);
      if (got.state === 'check' || got.state === 'error') return { ...f, best, state: got.state, site: 'amazon' };
      f = { ...f, left: rest };
      if (got.state !== 'found' || M.total(got.item) === null) continue;   // gone, or out of stock
      const say = M.decide(got.match, await photos(f.ebay.photos.slice(0, PHOTOS), (got.item.photos || []).slice(0, PHOTOS)));
      if (say === 'no') continue;
      const found = { item: got.item, match: { ...got.match, level: say === 'yes' && got.match.level !== 'exact' ? 'likely' : got.match.level }, sure: say === 'yes' };
      const settled = F.settle({ ...f, ...found, best: null }, rules);
      if (settled.state === 'thin') { worse(found); continue; }
      return settled;
    }
    return best ? F.settle({ ...f, ...best, best: null }, rules) : { ...f, best: null, state: 'none', why: f.seen ? `None of ${f.seen} results on Amazon fits.` : 'Amazon shows nothing for it.' };
  }

  /** The answer to a question. Yes: it is a match. No: on to the next result, if there is one. */
  function answer(f, yes, rules) {
    if (yes) return F.settle({ ...f, sure: true, left: [], match: { ...f.match, level: f.match.level === 'exact' ? 'exact' : 'likely' } }, rules);
    const { item, match, sure, cost, profit, margin, roi, ...rest } = f;
    return f.left?.length ? { ...rest, state: 'new' } : { ...rest, state: 'none', why: 'You said no to the last result.' };
  }

  root.FLRunner = { look, answer };
})(globalThis);
