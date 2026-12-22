/**
 * The competitor scanner. One press on Run reads what each seller sold lately, one page at a time. From that list the ones
 * that sell often go to the product hunter. Counting how often reads eBay's sales history of a product, also one at a time.
 */
(async function () {
  'use strict';
  const M = FLMatch, F = FLFinds, SC = FLScan, { h, button, photo, money } = FLUi, el = id => document.getElementById(id);
  const windowId = (await chrome.windows.getCurrent()).id, today = () => new Date().toLocaleDateString('en-CA');
  const COUNT_MOST = 100, SHOW = 200, AGAIN = 20 * 3600e3;
  const show = { count: 1, low: 0, high: 0, words: '', brands: true, sort: 'sold', days: 30, most: 50, ...(await chrome.storage.local.get('scan')).scan };
  const keepShow = () => chrome.storage.local.set({ scan: show });
  const S = { on: false, halt: false, doing: '', trouble: '', done: '' }, off = new Set();
  let sellers = await SC.all(), known = new Set((await F.all()).map(f => f.id));
  const count = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

  let soon = 0;
  chrome.storage.onChanged.addListener(changes => {
    const keys = Object.keys(changes), mine = keys.filter(k => k.startsWith(SC.KEY));
    let moved = false;
    for (const k of keys) if (k.startsWith(F.KEY) && !changes[k].oldValue !== !changes[k].newValue) { known[changes[k].newValue ? 'add' : 'delete'](k.slice(F.KEY.length)); moved = true; }
    for (const k of mine) { const s = changes[k].newValue, i = sellers.findIndex(x => SC.KEY + x.name === k); if (!s) { if (i >= 0) sellers.splice(i, 1); } else if (i < 0) sellers.push(s); else sellers[i] = s; }
    if (mine.length || moved) { clearTimeout(soon); soon = setTimeout(draw, 150); }
  });

  // ── Running ────────────────────────────────────────────────
  /** Runs work for each of list. It has the same lock as the hunter, so the two never open pages at the same time. */
  async function go(list, word, work) {
    if (S.on) return;
    S.trouble = S.done = '';
    await navigator.locks.request('fl-finder', { ifAvailable: true }, async lock => {
      if (!lock) { S.trouble = 'The hunter or the scanner is running in another tab. One at a time.'; return; }
      S.on = true; S.halt = false;
      let failed = 0, n = 0;
      try {
        for (const x of list) {
          if (S.halt) break;
          S.doing = `${word} ${++n} of ${list.length}`; drawTop();
          const state = await work(x);
          if (state === 'check') { S.trouble = 'eBay wants to check that a person is there. Answer it in the tab that opened, then go on here.'; break; }
          failed = state === 'error' ? failed + 1 : 0;
          if (failed > 2) { S.trouble = 'Several pages could not be read, so it stopped. Check your connection and try again.'; break; }
        }
      } catch (err) { console.error(err); S.trouble = 'Something went wrong, so it stopped. You can go on where it was.'; }
      Object.assign(S, { on: false, halt: false, doing: '' });
    });
    draw();
  }
  const due = () => sellers.filter(s => !(Date.now() - s.scanned < AGAIN && s.days >= show.days)).sort((a, b) => a.scanned - b.scanned || a.at - b.at);
  const scan = () => go(due().slice(0, show.most), 'Reading seller', async s => {
    const got = await FLFinder.results(SC.soldLink(s.name), windowId);
    if (got.state === 'check' || got.state === 'error') return got.state;
    // Counts that are known already stay
    const had = new Map((s.items || []).filter(i => i.count !== undefined).map(i => [i.id, i.count]));
    if (sellers.some(x => x.name === s.name)) await SC.put({ ...s, scanned: Date.now(), days: show.days, items: SC.kept(got.items, show.days, today()).map(i => (had.has(i.id) ? { ...i, count: had.get(i.id) } : i)) });
  });
  const countThem = list => go(list.slice(0, COUNT_MOST), 'Counting sales of product', async i => {
    const got = await FLFinder.history(SC.historyLink(i.id), windowId);
    if (got.state === 'check' || got.state === 'error') return got.state;
    await SC.setCount(i.id, Math.max(1, got.state === 'found' ? SC.recent(got.sales, today()) : 1));   // it was sold at least once, or it would not be here
  });
  async function toHunter(list) {
    const { added, known: there, full } = await F.add(list.map(l => ({ ...l, sold: l.count > 1 ? String(l.count) : '' })));
    S.done = `${count(added, 'product')} sent to the product hunter${there ? `, ${there} there already` : ''}.${full ? ' Its list is full now.' : ''}`; draw();
  }

  // ── Drawing ────────────────────────────────────────────────
  function drawTop() {
    el('status').textContent = S.on ? `${S.halt ? 'Stopping' : S.doing || 'Starting'}…` : '';
    const n = Math.min(due().length, show.most);
    el('run').replaceChildren(S.on ? button('Stop', () => { S.halt = true; drawTop(); }, '', { disabled: S.halt }) : button(n ? `Scan ${count(n, 'seller')}` : 'All scanned', scan, 'main', { id: 'start', disabled: !n }));
    el('trouble').hidden = !S.trouble; el('trouble').textContent = S.trouble;
    el('done').hidden = !S.done; el('done').replaceChildren(S.done, ' ', h('a', { href: 'products.html' }, 'Open the product hunter'));
  }
  const when = s => (!s.scanned ? 'Not scanned' : `${count(s.items.length, 'item')} sold`);
  function drawSellers() {
    el('how-many').textContent = `Your competitors (${sellers.length})`; el('clear').hidden = !sellers.length;
    el('sellers').replaceChildren(...(sellers.length ? [...sellers].sort((a, b) => b.at - a.at).slice(0, 300).map(s => h('div', { class: 'seller' }, h('a', { href: SC.soldLink(s.name), target: '_blank' }, s.name), h('span', { class: 'dim num' }, when(s)), button('Remove', () => SC.remove([s.name]), 'quiet', { disabled: S.on, 'aria-label': 'Remove ' + s.name }))) : [h('p', { class: 'dim', style: 'padding:14px 0' }, 'No sellers yet.')]));
  }
  let lines = [];
  const chosen = () => lines.filter(l => !off.has(l.id) && !known.has(l.id));
  function drawAct() {
    const { uncounted } = SC.together(sellers, show), list = chosen();
    el('act').replaceChildren(...[
      uncounted.length > 0 && button(`Count sales of ${Math.min(uncounted.length, COUNT_MOST)}`, () => countThem(uncounted), '', { id: 'count', disabled: S.on, title: 'Reads how many of each were bought in the last 30 days' }),
      lines.length > 0 && button(list.length ? `Send ${list.length} to the hunter` : 'All sent', () => toHunter(list), 'main', { id: 'send', disabled: !list.length }),
    ].filter(Boolean));
  }
  function drawList() {
    const got = SC.together(sellers, show); lines = got.lines;
    el('found').textContent = got.all ? `What they sold: ${lines.length.toLocaleString('en-US')} of ${count(got.all, 'product')}` : 'What they sold';
    el('list').replaceChildren(lines.length ? h('div', { class: 'list' }, lines.slice(0, SHOW).map(l => h('div', { class: 'line' },
      h('input', { type: 'checkbox', checked: !off.has(l.id) && !known.has(l.id), disabled: known.has(l.id), 'aria-label': 'Choose ' + l.title, onchange: e => { off[e.target.checked ? 'delete' : 'add'](l.id); drawAct(); } }),
      h('div', { class: 'side' }, photo(l), h('div', {}, h('a', { class: 'name', href: 'https://www.ebay.com/itm/' + l.id, target: '_blank', title: l.title }, l.title), h('div', { class: 'dim' }, l.sellers.length > 1 ? `${l.sellers.length} of your competitors sold it` : l.seller))),
      h('div', { class: 'num' }, h('div', {}, money(M.total(l))), h('div', { class: 'dim' }, l.shipping === 0 ? 'free shipping' : 'with shipping')),
      h('div', { class: 'num' }, h('div', {}, l.count ? `${l.count} in 30 days` : 'Not counted'), h('div', { class: 'dim' }, 'last ' + new Date(l.soldOn + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))),
      known.has(l.id) ? h('span', { class: 'dim' }, 'In the hunter') : h('a', { class: 'btn', href: M.searches({ ...l, site: 'ebay' })[0].url, target: '_blank' }, 'Amazon'))), lines.length > SHOW && h('div', { class: 'dim', style: 'padding:12px 16px' }, `The first ${SHOW} are shown. Sending takes them all.`))
      : h('div', { class: 'list empty' }, !sellers.length ? 'Add sellers, then press Scan.' : !got.all ? (sellers.some(s => s.scanned) ? 'Nothing sold in this time.' : 'Press Scan to see what they sold.') : got.uncounted.length && show.count > 1 ? `None counted yet with ${show.count} or more. Press “Count sales” first.` : 'Nothing fits these filters.'));
  }
  function draw() { drawTop(); drawSellers(); drawList(); drawAct(); }

  // ── The boxes ──────────────────────────────────────────────
  const again = () => { keepShow(); drawList(); drawAct(); };
  const number = (key, label) => h('label', {}, label, h('input', { type: 'number', min: '0', step: 'any', id: 'f-' + key, value: show[key] || '', placeholder: 'Any', onchange: e => { show[key] = Math.max(0, +e.target.value || 0); again(); } }));
  el('filters').append(number('count', 'Sold in 30 days, at least'), number('low', 'Price from $'), number('high', 'Price to $'),
    h('label', {}, 'Words in the name', h('input', { type: 'search', id: 'f-words', value: show.words, oninput: e => { show.words = e.target.value; again(); } })),
    h('label', {}, 'Order', h('select', { id: 'f-sort', onchange: e => { show.sort = e.target.value; again(); } }, ...[['sold', 'Most sold'], ['sellers', 'Most sellers'], ['day', 'Latest sale'], ['price', 'Highest price']].map(([value, label]) => h('option', { value, selected: value === show.sort }, label)))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'f-brands', checked: show.brands, onchange: e => { show.brands = e.target.checked; again(); } }), 'Leave out big brands'));
  for (const [id, key, most] of [['days', 'days', 90], ['run-most', 'most', 200]]) { el(id).value = show[key]; el(id).addEventListener('change', e => { show[key] = Math.min(most, Math.max(1, Math.round(+e.target.value) || 1)); e.target.value = show[key]; keepShow(); drawTop(); }); }
  el('add').addEventListener('click', async () => {
    const names = el('names').value.split(/[\s,]+/).map(n => n.replace(/^@/, '')).filter(Boolean), bad = names.filter(n => !SC.valid(n));
    if (!names.length) return;
    const { added } = await SC.add(names);
    el('names').value = bad.join('\n'); S.trouble = bad.length ? 'These are not eBay usernames: ' + bad.slice(0, 5).join(', ') : ''; S.done = '';
    if (!added && !bad.length) S.trouble = 'They were in the list already.';
    drawTop();
  });
  // Two presses, so a slip doesn't cost a long scan
  el('clear').addEventListener('click', e => { const b = e.currentTarget; if (S.on) return; if (b.dataset.sure) { delete b.dataset.sure; b.textContent = 'Remove all'; SC.remove(sellers.map(s => s.name)); } else { b.dataset.sure = 1; b.textContent = 'Press again to remove all'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Remove all'; }, 4000); } });
  draw();
})();
