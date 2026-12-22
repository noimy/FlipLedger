/**
 * Looks up one eBay product on Amazon, the way a person does it: search for the whole name, look at the first results,
 * compare the photos. If one is clearly the same it is taken. If not, nothing is thrown away: the closest ones, and always
 * the first two that Amazon showed, are kept for the owner to choose from. The finder page calls this, one product at a time.
 * Everything that opens a page or compares photos is handed in, so test/ can run it without Chrome.
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, F = root.FLFinds, OPEN_MOST = 3, PHOTOS = 8, SHOW = 6;

  /**
   * site: { listing, search, open } from finder.js. photos(mine, theirs): how alike, 0 to 1, for each of theirs.
   * Answers the product with its new state: 'good', 'ask' (with options to choose from), 'thin' (too little profit), 'none',
   * 'error' or 'check' (a robot check: nothing more may be opened). null when stopped() said so.
   */
  async function look(from, { site, photos, rules, tell = () => {}, stopped = () => false }) {
    const { left, best, item, match, sure, why, options: old, cost, profit, margin, roi, ...clean } = from;
    let f = { ...clean, how: 2 };
    tell('Reading the eBay listing');
    const got = await site.listing(f.ebay);
    if (got.state !== 'found') return { ...f, state: got.state, site: 'ebay' };
    f = { ...f, ebay: { ...f.ebay, ...got.ebay } };
    const mine = (f.ebay.photos || []).slice(0, PHOTOS), most = F.mostToPay(rules, F.priceOf(f)), pays = o => M.total(o.item) <= most;   // by what it sells for on eBay: your own markup comes after
    if (!(most > 0)) return { ...f, state: 'none', why: F.priceOf(f) > 0 ? 'Too cheap on eBay to make your minimum.' : 'The listing shows no price.' };

    let found = [];
    const links = M.searches(f.ebay).filter(s => s.by !== 'model number').map(s => s.url), short = M.shortSearch(f.ebay);
    for (const urls of [links, short ? [short] : []]) {
      if (found.length || !urls.length) continue;
      if (stopped()) return null;
      tell(urls === links ? 'Searching Amazon' : 'Searching Amazon with fewer words');
      const page = await site.search(f.ebay, urls);
      if (page.state === 'check' || page.state === 'error') return { ...f, state: page.state, site: 'amazon' };
      found = page.ranked || [];
    }
    if (!found.length) return { ...f, state: 'none', why: 'Amazon shows nothing for it.' };
    tell(`Comparing the photos of ${found.length} results`);
    const scores = await Promise.all(found.map(x => (x.item.image && mine.length ? photos(mine, [x.item.image]) : [])));
    const weigh = (item, match, seen, place) => ({ item, match, place, photo: seen.length ? Math.max(...seen) : null, close: M.closeness(match, seen, place), sure: M.same(match, seen) });
    let options = found.map((x, i) => weigh(x.item, x.match, scores[i], x.place)).filter(o => M.total(o.item) !== null).sort((a, b) => b.close - a.close);

    // A closer look at the best ones there is money in: their pages have more photos, and sometimes a barcode
    let dear = options.find(o => o.sure && !pays(o)) || null;
    for (const o of options.filter(o => pays(o) && (o.sure || o.close >= M.CLOSE)).sort((a, b) => b.sure - a.sure || (a.sure ? M.total(a.item) - M.total(b.item) : 0)).slice(0, OPEN_MOST)) {
      if (stopped()) return null;
      tell('Checking the closest result');
      const page = await site.open(f.ebay, o.item);
      if (page.state === 'check' || page.state === 'error') return { ...f, state: page.state, site: 'amazon' };
      if (page.state !== 'found' || M.total(page.item) === null) { options = options.filter(x => x !== o); continue; }   // gone, or out of stock
      const again = weigh(page.item, page.match, await photos(mine, (page.item.photos || []).slice(0, PHOTOS)), o.place);
      if (again.photo === null) again.photo = o.photo;
      again.close = Math.max(again.close, again.match.against > o.match.against ? 0 : o.close);
      options[options.indexOf(o)] = again;
      if (!again.sure) continue;
      if (pays(again)) return take(f, again, rules);
      dear ??= again;
    }
    if (dear) return take(f, dear, rules);   // the right one, but no money in it
    options.sort((a, b) => b.close - a.close);
    if (!options.length) return { ...f, state: 'none', why: 'What fits is out of stock on Amazon.' };
    if (!options.some(pays)) return { ...F.settle({ ...f, item: options[0].item, match: options[0].match, sure: false }, rules), why: 'Everything like it costs too much on Amazon.' };

    const show = options.slice(0, SHOW);
    for (const o of options.filter(o => o.place < 2)) if (!show.includes(o)) show.push(o);
    f.options = show.map(({ item, match, place, photo, close }) => ({ item, place, photo, close, share: match.share, match: { level: match.level, score: match.score, reasons: match.reasons } }));
    return show.some(o => pays(o) && o.close >= M.CLOSE) ? { ...f, state: 'ask' } : { ...f, state: 'none', why: 'Nothing on Amazon looks much like it.' };
  }
  function take(f, o, rules) {
    const { options, ...rest } = f;
    return F.settle({ ...rest, item: o.item, sure: true, match: { ...o.match, level: o.match.level === 'exact' ? 'exact' : 'likely' } }, rules);
  }

  /** The answer to a question: the Amazon product that is the same one, or null for none of them. */
  function answer(f, id, rules) {
    const o = (f.options || []).find(o => o.item.id === id);
    return o ? take(f, o, rules) : { ...f, state: 'none', why: 'You said it is none of these.' };
  }

  root.FLRunner = { look, answer };
})(globalThis);
