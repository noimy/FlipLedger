/**
 * The panel next to the page. It shows what is on the eBay or Amazon page in front, finds the same product on the
 * other site, and works out the profit. It only ever looks at the page you have open, and only while the panel is open.
 * When you open an eBay product it looks for it on Amazon in a tab behind this one (there is a switch for that), and for
 * a page of results it does so when you press the button: at most 10, one after the other, and never past a robot check.
 */
(async function () {
  'use strict';
  const R = FLResearch, M = FLMatch, C = FLClean, F = FLFinds, SC = FLScan, { h, button, photo, money } = FLUi;
  const el = id => document.getElementById(id);
  const SITE = { ebay: 'eBay', amazon: 'Amazon' }, OTHER = { ebay: 'amazon', amazon: 'ebay' };

  // ── What is remembered, on this computer only ─────────────
  const kept = { target: null, queue: [], found: [], costs: { ship: 0, ad: 0, tax: 8, min: 3 }, byItself: true, buttons: true };
  Object.assign(kept, await chrome.storage.local.get(Object.keys(kept)));
  const keep = () => chrome.storage.local.set(kept);
  const windowId = (await chrome.windows.getCurrent()).id, rules = await F.rules();
  // Until 3.1 the sellers were in one list
  const { sellers: before } = await chrome.storage.local.get('sellers');
  if (before) { await SC.add(before.map(s => s.name)); await chrome.storage.local.remove('sellers'); }
  let sellers = await SC.all();
  chrome.storage.onChanged.addListener(async changes => {
    if (Object.keys(changes).some(k => k.startsWith(SC.KEY))) { sellers = await SC.all(); if (view === 'saved' || page?.kind === 'item') draw(); }
    // "Search on eBay" on an Amazon page: the panel compares with that product
    const t = changes.target?.newValue; if (t && t.id !== kept.target?.id) { kept.target = t; look(); }
  });
  let page = null, turn = 0, view = 'page', filter = '', sort = 'page', pictures = new Map(), message = '';
  const ticked = new Map();

  // ── Reading the page in front ─────────────────────────────
  async function look() {
    const mine = ++turn;
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    const site = R.sourceOf(tab?.url);
    let now = { site: 'other', kind: 'other' };
    if (/^https:\/\/([a-z0-9-]+\.)*(ebay|amazon)\.com\//i.test(tab?.url || '')) {
      try { now = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] }))[0]?.result || now; }
      catch { now = { site, kind: 'error' }; }   // still loading, or gone in the meantime
    }
    if (mine !== turn) return;
    page = { ...now, tab }; pictures = new Map(); filter = ''; message = ''; ticked.clear();
    if (view === 'page') draw();
    if (ranking()) comparePictures(mine);
    else if (comparing()) comparePictures(mine, [page.item]);
    else if (page.kind === 'item' && page.site === 'ebay' && kept.byItself && !auto.stopped && !auto.results.has(page.item.id)) findAll([page.item]);
  }
  chrome.tabs.onActivated.addListener(a => { if (a.windowId === windowId) look(); });
  chrome.tabs.onUpdated.addListener((id, change, tab) => { if (tab.active && tab.windowId === windowId && change.status === 'complete') look(); });
  chrome.runtime.onMessage.addListener(m => { if (m === 'clicked') look(); });

  const ranking = () => page?.kind === 'list' && kept.target && kept.target.site !== page.site;
  const comparing = () => page?.kind === 'item' && kept.target && kept.target.site !== page.site;
  const go = url => chrome.tabs.update(page.tab.id, { url });
  const open = url => chrome.tabs.create({ url, index: page.tab.index + 1, windowId });

  // ── Are the pictures the same? ────────────────────────────
  async function comparePictures(mine, items = M.rank(kept.target, page.items).slice(0, 24).map(x => x.item)) {
    const found = await FLFinder.distances(kept.target, items);
    if (mine !== turn || !found.size) return;
    pictures = found;
    // Not while something is being typed: that would be lost.
    if (view === 'page' && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) draw();
  }

  // ── Finding it on Amazon by itself ────────────────────────
  // One search at a time, in a tab behind this one that closes again. A robot check stops everything and is left to you.
  const AT_ONCE = 10;
  const auto = { results: new Map(), line: [], busy: false, stopped: false };

  function findAll(items) {
    for (const i of items.slice(0, AT_ONCE)) if (!/busy|wait/.test(auto.results.get(i.id)?.state)) { auto.results.set(i.id, { state: 'wait' }); auto.line.push(i); showAuto(i); }
    work();
  }
  async function work() {
    if (auto.busy) return;
    auto.busy = true;
    while (auto.line.length) {
      const item = auto.line.shift(), set = r => { auto.results.set(item.id, r); showAuto(item); };
      set({ state: 'busy' });
      const r = await FLFinder.find(item, { windowId }).catch(() => ({ state: 'error' }));
      set(r);
      if (r.state === 'check') { auto.stopped = true; stopLine(); }
    }
    auto.busy = false; showLine();
  }
  function stopLine() { for (const i of auto.line.splice(0)) { auto.results.delete(i.id); showAuto(i); } showLine(); }
  /** Only the piece that changed is drawn again, so nothing being typed is lost. */
  function showAuto(item) { el('auto-' + item.id)?.replaceChildren(...autoBody(item)); showLine(); }
  function showLine() { el('line')?.replaceChildren(...lineBody()); showAll(); }
  function showAll() { const b = el('all'); if (b) { b.textContent = findLabel(); b.disabled = !ticked.size && !toFind().length; } }
  /** Those not looked up yet, so the button goes on with the next ones. */
  const toFind = (list = page.items) => list.filter(i => !/found|none|busy|wait/.test(auto.results.get(i.id)?.state));
  const lineBody = () => (auto.line.length ? [h('div', { class: 'row' }, h('span', { class: 'dim' }, `Searching Amazon, ${auto.line.length} waiting.`), button('Stop searching', stopLine, 'small'))] : auto.busy ? [h('span', { class: 'dim' }, 'Searching Amazon…')] : []);
  const autoBox = (item, style = '') => h('div', { id: 'auto-' + item.id, role: 'status', style }, autoBody(item));
  const lookUp = items => { auto.stopped = false; findAll(items); };
  function autoBody(item) {
    const r = auto.results.get(item.id), again = text => [h('div', { class: 'row', style: 'margin-top:6px' }, h('span', { class: 'dim' }, text), button('Try again', () => lookUp([item]), 'small'))];
    if (!r) return [];
    if (r.state === 'wait' || r.state === 'busy') return [h('div', { class: 'dim', style: 'margin-top:6px' }, r.state === 'wait' ? 'Waiting its turn…' : 'Searching Amazon…')];
    if (r.state === 'none') return again('Nothing like it on the first page of Amazon.');
    if (r.state === 'check') return again('Amazon wants to check that a person is there. Answer it in its tab first.');
    if (r.state === 'error') return again('Amazon could not be read.');
    const sell = M.total(item), cost = M.total(r.item), q = sell === null ? null : profitAt(sell, cost), pair = { ebay: brief(item), amazon: brief(r.item), confidence: r.match.level, cost, price: sell, shipping: kept.costs.ship, profit: q?.profit ?? null, at: today() };
    return [h('div', { class: 'item plain', style: 'margin-top:8px' }, photo(r.item), h('div', {},
      h('div', { class: 'row', style: 'margin-bottom:3px' }, h('span', { class: 'badge ' + r.match.level }, M.LABEL[r.match.level]), h('span', { class: 'dim' }, 'on Amazon, ' + r.match.score + ' of 100')),
      h('a', { class: 'name', href: r.item.url, target: '_blank' }, r.item.title), h('div', {}, priceLine(r.item)),
      q && h('div', {}, h('span', { class: q.profit >= kept.costs.min ? 'up' : 'down' }, `${money(q.profit)} profit`), h('span', { class: 'dim' }, ` if you sell for ${money(sell)}${r.item.shipping === null ? '. Delivery cost not shown' : ''}`)),
      h('ul', { style: 'margin:4px 0' }, r.match.reasons.slice(0, 3).map(x => h('li', { class: x.good ? 'good' : 'bad' }, x.text))),
      h('div', { class: 'row' }, button('Check it', () => { kept.target = item; keep(); open(r.item.url); }, 'small'), button('Save this match', () => { addToList(pair); send(pair); }, 'small'))))];
  }

  // ── Pieces ────────────────────────────────────────────────
  const priceLine = item => [h('span', { class: 'price' }, item.price === null ? 'No price shown' : money(item.price)), ' ', h('span', { class: 'dim' }, [item.shipping === 0 ? 'free shipping' : item.shipping ? `+ ${money(item.shipping)} shipping` : '', item.sold && `${item.sold} ${item.site === 'ebay' ? 'sold' : 'bought'}`, item.soldOn && 'last sold ' + new Date(item.soldOn + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), item.rating && `${item.rating}★`, item.stock].filter(Boolean).join(' · '))];
  const profitAt = (price, cost) => FLProfit.quote({ price, cost, shippingCost: kept.costs.ship, adPct: kept.costs.ad, salesTaxPct: kept.costs.tax });
  /** What it may cost at most to still earn your minimum at this selling price. */
  const mostAt = price => FLProfit.maxCost({ price, shippingCost: kept.costs.ship, adPct: kept.costs.ad, salesTaxPct: kept.costs.tax, minProfit: kept.costs.min });
  const mostToPay = item => { const t = M.total(item); return t === null ? null : mostAt(t); };
  const pairOf = (a, b) => (a.site === 'ebay' ? { ebay: a, amazon: b } : { ebay: b, amazon: a });

  function find(item, how) {
    kept.target = item; keep();
    open((M.searches(item).find(s => s.by === how) || M.searches(item)[0]).url);
  }
  const findButtons = item => M.searches(item).map((s, i) => button(i ? `By ${s.by}` : item.site === 'ebay' ? 'Open Amazon' : 'Find on eBay', () => find(item, s.by), i || item.site === 'ebay' ? 'small' : 'main small'));
  const autoButton = item => item.site === 'ebay' && button('Find on Amazon', () => lookUp([item]), 'main small');
  function sellerRow(name) {
    if (!name) return null;
    const followed = sellers.some(s => s.name === name);
    return h('div', { class: 'row' }, h('span', { class: 'dim' }, /^str\//.test(name) ? 'Shop: ' + name.slice(4) : 'Seller: ' + name),
      button('Their items', () => go(M.sellerLink(name)), 'small'), M.sellerLink(name, true) && button('What they sold', () => go(M.sellerLink(name, true)), 'small'),
      SC.valid(name) && button(followed ? 'In competitors' : 'Add to competitors', async () => { if (followed) await SC.remove([name]); else await SC.add([name]); sellers = await SC.all(); draw(); }, 'small'));
  }
  const today = () => new Date().toLocaleDateString('en-CA');
  function lookingFor() {
    const t = kept.target;
    if (!t) return null;
    return h('div', { class: 'card' }, h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:6px' }, h('span', { class: 'dim' }, `Looking for this ${SITE[t.site]} item`), button('Stop', () => { kept.target = null; keep(); draw(); }, 'small')),
      h('div', { class: 'item plain' }, photo(t), h('div', {}, h('a', { class: 'name', href: t.url, target: '_blank' }, t.title), h('div', {}, priceLine(t)))), nextButton());
  }
  function nextButton() {
    if (!kept.queue.length) return null;
    return h('div', { class: 'row', style: 'margin-top:8px' }, button(`Next item (${kept.queue.length} left)`, () => {
      const [next, ...rest] = kept.queue;
      kept.target = next; kept.queue = rest; keep();
      (page.site === OTHER[next.site] ? go : open)(M.searches(next)[0].url);
    }, 'small'), button('Forget the rest', () => { kept.queue = []; keep(); draw(); }, 'small'));
  }

  /** Is it selling, and for how much? Only for sold results of one product: a seller's sold items are all different things. */
  function demandCard(items) {
    const d = page.sold && !page.seller ? M.demand(items, today()) : null;
    if (!d) return [];
    const most = mostAt(d.middle), n = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`;
    return [h('div', { class: 'card', id: 'demand' }, h('div', { style: 'font-weight:600' }, `${n(d.count, 'sold listing')}, ${d.recent} in the last 30 days`),
      h('div', {}, d.count > 3 ? `Most went for ${money(d.low)} to ${money(d.high)}, the middle one for ${money(d.middle)}.` : `The middle one went for ${money(d.middle)}.`),
      h('div', {}, most > 0 ? `At ${money(d.middle)}, buy under ${money(most)} to make ${money(kept.costs.min)}.` : `At ${money(d.middle)} it is too cheap to make ${money(kept.costs.min)}.`),
      h('div', { class: 'dim' }, `${d.sellers ? `From ${n(d.sellers, 'seller')}. ` : ''}Only this page is counted, and each listing once.${d.left ? ` ${n(d.left, 'result')} left out: eBay added them although they match fewer of the words.` : ''}`))];
  }

  // ── To the product finder ─────────────────────────────────
  const showFinder = () => chrome.runtime.sendMessage({ show: 'finder', windowId }), showScanner = () => chrome.runtime.sendMessage({ show: 'scanner', windowId });
  async function toFinder(items) {
    const { added, known } = await F.add(items);
    message = `${added} added to the product finder${known ? `, ${known} there already` : ''}.`; draw();
  }
  /** Everyone who sells this. With an Amazon product in hand: only those who ask more than Amazon. */
  function sellersCard() {
    if (page.site !== 'ebay' || page.seller) return null;
    const names = SC.sellersOn(page.items, kept.target?.site === 'amazon' ? M.total(kept.target) : null), fresh = names.filter(n => !sellers.some(s => s.name === n)).length;
    return names.length > 0 && h('div', { class: 'card', id: 'sellers' }, h('div', { style: 'font-weight:600' }, `${names.length} ${names.length === 1 ? 'seller' : 'sellers'} on this page${kept.target?.site === 'amazon' ? ' above the Amazon price' : ''}`),
      h('div', { class: 'row', style: 'margin-top:8px' }, button(fresh ? `Add ${fresh} to competitors` : 'All in competitors', async () => { const { added, total } = await SC.add(names); sellers = await SC.all(); message = `${added} ${added === 1 ? 'seller' : 'sellers'} added, ${total} in all.`; draw(); }, 'main small', { id: 'add-sellers', disabled: !fresh }), button('Open the scanner', showScanner, 'small')));
  }
  function winnersCard() {
    const good = page.site === 'ebay' ? F.winners(page.items, rules) : [];
    if (page.site !== 'ebay') return null;
    return h('div', { class: 'card', id: 'winners' }, h('div', { style: 'font-weight:600' }, good.length ? `${good.length} of these look like winners` : 'No winners on this page'),
      h('div', { class: 'dim', style: 'margin:2px 0 8px' }, `New, ${rules.sold} or more sold, ${money(rules.low)} to ${money(rules.high)}, and no risky brands. You can change this in the finder.`),
      h('div', { class: 'row' }, good.length > 0 && button(`Add ${good.length} to the finder`, () => toFinder(good), 'main small', { id: 'add-winners' }), button('Open the finder', showFinder, 'small')));
  }

  // ── A page with many items ────────────────────────────────
  function listView() {
    const ranked = ranking() ? M.rank(kept.target, page.items, pictures) : null;
    const sums = h('div', {}), rows = h('div', { class: 'rows', style: 'display:flex;flex-direction:column;gap:10px' });
    const soldNumber = i => (parseFloat(String(i.sold).replace(/,/g, '')) || 0) * (/K/i.test(i.sold) ? 1e3 : /M/i.test(i.sold) ? 1e6 : 1);
    let inList = [];
    const fill = () => {
      const want = filter.toLowerCase().split(/\s+/).filter(Boolean);
      let list = (ranked || page.items.map(item => ({ item }))).filter(x => want.every(w => x.item.title.toLowerCase().includes(w)));
      sums.replaceChildren(...(ranked ? [] : demandCard(list.map(x => x.item))));
      if (sort !== 'page') list = [...list].sort((a, b) => (sort === 'sold' ? soldNumber(b.item) - soldNumber(a.item) : (M.total(a.item) ?? 1e9) - (M.total(b.item) ?? 1e9)));
      inList = list.map(x => x.item);
      rows.replaceChildren(...list.map(x => (x.match ? matchRow(x) : itemRow(x.item))), ...(list.length ? [] : [h('div', { class: 'dim' }, 'Nothing here with those words.')]));
    };
    fill();
    const pick = h('select', { 'aria-label': 'Order', onchange: e => { sort = e.target.value; fill(); } }, ...[['page', ranked ? 'Best match first' : 'As on the page'], ['price', 'Cheapest first'], ['sold', 'Most sold first']].map(([value, label]) => h('option', { value, selected: value === sort }, label)));
    return [
      ranked && lookingFor(), sellersCard(),
      page.site === 'ebay' && page.seller && h('div', { class: 'card' }, sellerRow(page.seller)),
      !ranked && winnersCard(),
      sums, h('div', { class: 'row f', style: 'flex-wrap:nowrap' }, h('input', { type: 'search', class: 'search', placeholder: `Search these ${page.items.length} items`, 'aria-label': 'Search these items', value: filter, oninput: e => { filter = e.target.value; fill(); } }), pick),
      !ranked && page.site === 'ebay' && h('div', { class: 'row' }, button(findLabel(), () => lookUp(ticked.size ? page.items.filter(i => ticked.has(i.id)) : toFind(inList)), 'main small', { id: 'all', disabled: !ticked.size && !toFind().length }), button('Go through the ticked ones', goThrough, 'small', { id: 'go', disabled: !ticked.size }), button('Download as CSV', () => download('ebay-items.csv', M.listCsv(page.items)), 'small')),
      !ranked && page.site === 'ebay' && h('div', { id: 'line' }, lineBody()),
      rows,
      h('div', { class: 'dim' }, `Only what is on this page. Scroll down on the page or open the next one, then press Read again.${ranked ? '' : ' “Buy under” leaves you your minimum profit after eBay fees.'}`),
    ];
  }
  function findLabel() {
    const left = toFind().length;
    if (ticked.size) return `Find the ticked ${Math.min(ticked.size, AT_ONCE)} on Amazon`;
    return left ? `Find the ${left < page.items.length ? 'next' : 'first'} ${Math.min(left, AT_ONCE)} on Amazon` : 'All looked up';
  }
  function itemRow(item) {
    const most = item.site === 'ebay' ? mostToPay(item) : null;
    const tick = h('input', { type: 'checkbox', checked: ticked.has(item.id), 'aria-label': 'Tick ' + item.title, onchange: e => { if (e.target.checked) ticked.set(item.id, item); else ticked.delete(item.id); if (el('go')) el('go').disabled = !ticked.size; showAll(); } });
    return h('div', { class: 'card item' + (item.site === 'ebay' ? '' : ' plain') }, item.site === 'ebay' && tick, photo(item), h('div', {},
      h('a', { class: 'name', href: item.url, onclick: e => { e.preventDefault(); go(item.url); } }, item.title), h('div', {}, priceLine(item)),
      most !== null && h('div', { class: 'dim' }, most > 0 ? `Buy under ${money(most)} to make ${money(kept.costs.min)}` : `Too cheap to make ${money(kept.costs.min)}`),
      h('div', { class: 'row', style: 'margin-top:6px' }, autoButton(item), findButtons(item)[0], item.site === 'ebay' && button('Sold prices', () => open(R.soldLink(R.cleanPhrase(item.title))), 'small'))), item.site === 'ebay' && autoBox(item, 'grid-column:1/-1'));
  }
  function matchRow({ item, match }) {
    const p = pairOf(kept.target, item), sell = M.total(p.ebay), cost = M.total(p.amazon), q = sell !== null && cost !== null ? profitAt(sell, cost) : null;
    return h('div', { class: 'card item plain' }, photo(item), h('div', {},
      h('div', { class: 'row', style: 'margin-bottom:3px' }, h('span', { class: 'badge ' + match.level }, M.LABEL[match.level]), h('span', { class: 'dim' }, match.score + ' of 100')),
      h('a', { class: 'name', href: item.url, onclick: e => { e.preventDefault(); go(item.url); } }, item.title), h('div', {}, priceLine(item)),
      q && h('div', {}, h('span', { class: q.profit >= kept.costs.min ? 'up' : 'down' }, `${money(q.profit)} profit`), h('span', { class: 'dim' }, ` if you sell for ${money(sell)}`)),
      h('ul', { style: 'margin:4px 0' }, match.reasons.slice(0, 4).map(r => h('li', { class: r.good ? 'good' : 'bad' }, r.text))),
      button('Compare', () => go(item.url), 'small')));
  }
  function goThrough() {
    const [first, ...rest] = page.items.filter(i => ticked.has(i.id));
    kept.queue = rest; find(first);
  }

  // ── One product ───────────────────────────────────────────
  /** Boxes for the amounts and the result under them. start: what they say at first. values(): what they say now. */
  function calculator(start) {
    const boxes = {}, out = h('div', { class: 'out' }), hint = h('div', { class: 'dim' });
    const box = (id, label, value) => h('label', { class: 'f' }, label, boxes[id] = h('input', { type: 'number', min: '0', step: 'any', id: 'c-' + id, value: value ?? '', placeholder: '0.00', oninput: work }));
    const num = id => C.amount(boxes[id].value);
    function work() {
      const cost = num('cost'), price = num('price');
      Object.assign(kept.costs, { ship: num('ship') ?? 0, ad: num('ad') ?? 0, tax: num('tax') ?? 0, min: num('min') ?? 0 }); keep();
      const q = profitAt(price, cost), ready = cost !== null && price > 0;   // half a sum would look like a real profit
      const line = (label, text, cls) => h('div', {}, label, ' ', h('b', { class: cls }, text));
      out.replaceChildren(line('Profit', ready ? money(q.profit) : '–', !ready ? '' : q.profit >= kept.costs.min && q.profit > 0 ? 'up' : 'down'), line('Margin', ready ? q.marginPct.toFixed(1) + '%' : '–'), line('ROI', ready && q.roiPct !== null ? q.roiPct.toFixed(1) + '%' : '–'), line('Break-even', cost !== null ? money(q.breakEvenPrice) : '–'));
      hint.textContent = ready ? `eBay fees: ${money(q.feesTotal)}, at the usual rate. Returns are not counted.` : 'Type your cost and price to see the profit after eBay fees.';
    }
    const card = h('div', { class: 'card' }, h('div', { class: 'grid' }, box('cost', 'Your cost $', start.cost), box('price', 'Your price $', start.price), box('ship', 'Shipping you pay $', kept.costs.ship), box('ad', 'Ad rate %', kept.costs.ad), box('tax', "Buyer's sales tax %", kept.costs.tax), box('min', 'Minimum profit $', kept.costs.min)), out, hint);
    work();
    return { card, values: () => ({ cost: num('cost'), price: num('price'), shipping: num('ship') }) };
  }
  const amazonNote = () => h('div', { class: 'note' }, 'Amazon items can be saved and researched. They can only be listed once you have them in hand: eBay does not allow buying from Amazon after the sale and sending it to your buyer.');

  /** Opens FlipLedger with the product filled in. Nothing is saved there until you press Save. */
  const send = f => open(C.saveLink({ url: (f.amazon || f.ebay || f.other).url, title: (f.ebay || f.amazon || f.other).title, cost: f.cost, price: f.price, shipping: f.shipping, ebay: f.amazon ? f.ebay?.url : '', confidence: f.amazon && f.ebay ? f.confidence : '' }));
  function addToList(f) {
    const same = x => x.ebay?.id === f.ebay?.id && x.amazon?.id === f.amazon?.id;
    kept.found = [f, ...kept.found.filter(x => !same(x))].slice(0, 500); keep();
  }

  function compareView() {
    const p = pairOf(kept.target, page.item), match = M.compare(kept.target, page.item, pictures.get(page.item.id) ?? null);
    const calc = calculator({ cost: M.total(p.amazon), price: M.total(p.ebay) });
    const sure = h('select', { id: 'c-sure' }, ...['exact', 'likely', 'unsure'].map(v => h('option', { value: v, selected: v === (match.level === 'different' ? 'unsure' : match.level) }, { exact: 'Exact: the same product', likely: 'Likely the same', unsure: 'Not sure' }[v])));
    const result = () => { const v = calc.values(); return { ebay: brief(p.ebay), amazon: brief(p.amazon), confidence: sure.value, ...v, profit: v.cost !== null && v.price > 0 ? profitAt(v.price, v.cost).profit : null, at: today() }; };
    const side = item => h('div', {}, h('div', { class: 'dim' }, SITE[item.site]), photo(item), h('a', { class: 'name', href: item.url, target: '_blank' }, item.title), h('div', {}, priceLine(item)));
    return [
      h('div', { class: 'card' }, h('div', { class: 'pair' }, side(p.ebay), side(p.amazon)), h('div', { class: 'row', style: 'margin:8px 0 4px' }, h('span', { class: 'badge ' + match.level, id: 'level' }, M.LABEL[match.level]), h('span', { class: 'dim' }, match.score + ' of 100. A guess: look at both yourself.')), h('ul', {}, match.reasons.map(r => h('li', { class: r.good ? 'good' : 'bad' }, r.text)))),
      calc.card, h('label', { class: 'f' }, 'How sure are you?', sure), amazonNote(),
      button('Save to FlipLedger', () => { addToList(result()); send(result()); }, 'main wide', { id: 'send' }),
      h('div', { class: 'row' }, button('Keep in my list', () => { addToList(result()); message = 'Kept in My list.'; draw(); }, 'small', { id: 'keep' }), button('Stop looking for this', () => { kept.target = null; keep(); draw(); }, 'small')), nextButton(),
    ];
  }
  const brief = i => ({ site: i.site, id: i.id, url: i.url, title: i.title, image: i.image, price: i.price, shipping: i.shipping });

  function itemView() {
    const item = page.item, calc = calculator(item.site === 'amazon' ? { cost: M.total(item) } : { price: M.total(item) });
    const facts = [item.brand && 'Brand: ' + item.brand, (item.mpn || item.model) && 'Model: ' + (item.mpn || item.model), item.codes?.length && 'Barcode: ' + item.codes[0]].filter(Boolean).join(' · ');
    return [
      h('div', { class: 'card' }, h('div', { class: 'item plain' }, photo(item), h('div', {}, h('div', { class: 'name' }, item.title), h('div', {}, priceLine(item)), facts && h('div', { class: 'dim' }, facts))),
        h('div', { class: 'row', style: 'margin-top:8px' }, autoButton(item), findButtons(item)), item.site === 'ebay' && h('div', { style: 'margin-top:8px' }, sellerRow(item.seller)),
        item.site === 'ebay' && h('div', { class: 'row', style: 'margin-top:8px' }, button('Add to the finder', () => toFinder([item]), 'small'), button('Sold prices on eBay', () => open(R.soldLink(R.cleanPhrase(item.title))), 'small')),
        item.site === 'ebay' && autoBox(item),
        item.site === 'ebay' && h('label', { class: 'dim', style: 'display:flex;gap:6px;align-items:center;margin-top:8px' }, h('input', { type: 'checkbox', id: 'by-itself', checked: kept.byItself, onchange: e => { kept.byItself = e.target.checked; keep(); } }), 'Search Amazon by itself when I open an eBay product')),
      calc.card, item.site === 'amazon' && amazonNote(),
      button('Save to FlipLedger', () => send({ [item.site]: item, ...calc.values() }), 'main wide', { id: 'send' }),
    ];
  }
  function otherView() {
    const url = C.cleanUrl(page.tab?.url);
    if (!url || page.site !== 'other') return [h('div', { class: 'card' }, page.site !== 'other' ? `No products found on this ${SITE[page.site]} page. Open a search, a shop or a product, or press Read again.` : 'Open an eBay search, a seller\'s shop or a product. On another shop\'s product page, click the FlipLedger button in the toolbar.'), page.seller && h('div', { class: 'card' }, sellerRow(page.seller))];
    const calc = calculator({}), title = C.cleanTitle(page.tab.title, page.tab.url) || 'No title';
    return [h('div', { class: 'card' }, h('div', { class: 'name' }, title), h('div', { class: 'dim', style: 'overflow-wrap:anywhere' }, url)), calc.card, button('Save to FlipLedger', () => send({ other: { url, title }, ...calc.values() }), 'main wide', { id: 'send' })];
  }

  // ── My list ───────────────────────────────────────────────
  function download(name, text) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10e3);
  }
  function savedView() {
    return [
      kept.found.length ? h('div', { class: 'row' }, button('Download as CSV', () => download('my-matches.csv', M.foundCsv(kept.found)), 'small')) : h('div', { class: 'card' }, 'Nothing yet. Find an eBay item on Amazon and press “Keep in my list”.'),
      ...kept.found.map(f => h('div', { class: 'card item plain' }, photo(f.ebay || f.amazon), h('div', {}, h('a', { class: 'name', href: f.ebay.url, target: '_blank' }, f.ebay.title),
        h('div', { class: 'dim' }, `Sells for ${money(f.price)} · costs ${money(f.cost)}`), h('div', {}, h('span', { class: f.profit > 0 ? 'up' : 'down' }, `${money(f.profit)} profit`), ' ', h('span', { class: 'badge ' + f.confidence }, M.LABEL[f.confidence])),
        h('div', { class: 'row', style: 'margin-top:6px' }, h('a', { href: f.amazon.url, target: '_blank' }, 'Amazon'), button('Save to FlipLedger', () => send(f), 'small'), button('Remove', () => { kept.found = kept.found.filter(x => x !== f); keep(); draw(); }, 'small'))))),
      sellers.length > 0 && h('div', { class: 'card' }, h('div', { style: 'font-weight:600;margin-bottom:6px' }, `Competitors (${sellers.length})`), button('Open the scanner', showScanner, 'small'), sellers.slice(0, 50).map(s => h('div', { style: 'margin-bottom:8px' }, sellerRow(s.name)))),
      h('label', { class: 'dim', style: 'display:flex;gap:6px;align-items:center' }, h('input', { type: 'checkbox', id: 'on-pages', checked: kept.buttons, onchange: e => { kept.buttons = e.target.checked; keep(); } }), 'Show the FlipLedger buttons on eBay and Amazon pages'),
      h('div', { class: 'dim' }, 'This list is kept in this browser only. Save what matters to FlipLedger.'),
    ];
  }

  // ── Drawing ───────────────────────────────────────────────
  function draw() {
    el('t-page').setAttribute('aria-selected', view === 'page'); el('t-saved').setAttribute('aria-selected', view === 'saved');
    el('t-saved').textContent = kept.found.length ? `My list (${kept.found.length})` : 'My list';
    const body = view === 'saved' ? savedView()
      : !page ? [h('div', { class: 'dim' }, 'Reading the page…')]
      : page.kind === 'check' ? [h('div', { class: 'note' }, `${SITE[page.site]} wants to check that a person is there. Answer it on the page yourself, then press Read again.`)]
      : page.kind === 'error' ? [h('div', { class: 'card' }, 'This page could not be read yet. Wait until it has loaded, then press Read again.')]
      : page.kind === 'list' ? listView() : comparing() ? compareView() : page.kind === 'item' ? itemView() : otherView();
    el('main').replaceChildren(...[message && view === 'page' && h('div', { class: 'card up', role: 'status' }, message), ...body].filter(Boolean));
  }
  el('again').addEventListener('click', look); el('finder').addEventListener('click', showFinder); el('scanner').addEventListener('click', showScanner);
  for (const v of ['page', 'saved']) el('t-' + v).addEventListener('click', () => { view = v; draw(); });
  draw();
  look();
})();
