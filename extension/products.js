/**
 * The finder page. One press on Start covers everything: it searches eBay for what sells, then looks each product up on
 * Amazon, one page at a time. Good ones go to FlipLedger, unsure ones wait here for a yes or no while the rest goes on.
 * A robot check stops it and is left to the person.
 */
(async function () {
  'use strict';
  const M = FLMatch, F = FLFinds, { h, button, photo, money } = FLUi, el = id => document.getElementById(id);
  const A_RUN = 100, EACH = 10, HOME = 'https://flipledger-seven.vercel.app/';
  const windowId = (await chrome.windows.getCurrent()).id, words = el('words');
  let rules = await F.rules(), finds = [], tab = 'good', asked = '';
  let { pages = 2 } = await chrome.storage.local.get('pages'), ai = 'no';
  const S = { on: false, halt: false, doing: '', now: new Map(), trouble: '', writing: '' };   // now: product → what is being done with it
  const site = lane => ({ listing: e => FLFinder.listing(e, windowId, lane), search: (e, urls) => FLFinder.search(e, urls, windowId, lane), open: (e, i) => FLFinder.open(e, i, windowId, lane) });

  // ── The list ───────────────────────────────────────────────
  const save = async f => { if (f.state === 'good' && !f.name) f = { ...f, name: F.titleFor(f.ebay, f.item) }; const i = finds.findIndex(x => x.id === f.id); if (i < 0) finds.push(f); else finds[i] = f; await F.put(f); draw(); };
  const TABS = {
    good: ['Worth selling', f => f.state === 'good'], ask: ['Questions', f => f.state === 'ask'], new: ['Waiting', f => f.state === 'new' || f.state === 'error'],
    thin: ['Too little profit', f => f.state === 'thin'], none: ['No match', f => f.state === 'none'],
  };
  const inTab = id => finds.filter(TABS[id][1]).sort((a, b) => (/good|thin/.test(id) ? b.profit - a.profit : a.at - b.at));
  const reload = async () => { finds = await F.all(); draw(); };
  // FlipLedger and the panel add products while this page is open
  chrome.storage.onChanged.addListener(changes => {
    const mine = Object.entries(changes).filter(([k]) => k.startsWith(F.KEY));
    if (!mine.length) return;
    for (const [k, { newValue: f }] of mine) { const id = k.slice(F.KEY.length), i = finds.findIndex(x => x.id === id); if (!f) { if (i >= 0) finds.splice(i, 1); } else if (i < 0) finds.push(f); else finds[i] = f; }
    draw();
  });

  // ── The run ────────────────────────────────────────────────
  const lines = () => [...new Set(words.value.split('\n').map(s => s.trim().slice(0, 100)).filter(Boolean))];
  const keepWords = () => chrome.storage.local.set({ words: words.value });
  const tell = text => { S.doing = text; drawTop(); };
  const robot = where => { if (S.halt && S.trouble) return; S.halt = true; S.trouble = `${where} wants to check that a person is there. Answer it in the tab that opened, then press Start again.`; };

  async function start() {
    if (S.on) return;
    S.trouble = '';
    // Two finder pages would open twice as many pages at once
    await navigator.locks.request('fl-finder', { ifAvailable: true }, async lock => {
      if (!lock) { S.trouble = 'The hunter or the scanner is running in another tab. One at a time.'; return; }
      S.on = true; S.halt = false; draw();
      try { await searchEbay(); await lookUp(); }
      catch (err) { console.error(err); S.trouble = 'Something went wrong, so it stopped. Press Start to go on.'; }
      S.now.clear(); Object.assign(S, { on: false, halt: false, doing: '' });
    });
    if (!FLPhotos.works() && !S.trouble) S.trouble = 'The photo check could not run, so you are asked about more products.';
    draw();
  }
  async function searchEbay() {
    for (const line of lines()) {
      if (S.halt) return;
      tell(`Searching eBay for ${line}`);
      const got = await FLFinder.results(F.searchLink(line, rules), windowId);
      if (got.state === 'check') return robot('eBay');
      if (got.state === 'error') { S.trouble = 'eBay could not be read. Try again later.'; S.halt = true; return; }
      const good = F.winners(got.items, rules, EACH), { added } = await F.add(good);
      if (!added) S.trouble = `Nothing new for “${line}”: ${good.length ? 'its best sellers were here already' : `of ${got.items.length} results, none fits what you count as worth selling`}.`;
      words.value = lines().filter(x => x !== line).join('\n'); await keepWords();
    }
    await reload();
  }
  async function lookUp() {
    let n = 0;
    const lane = async at => { while (n < A_RUN && !S.halt && await lookAt(at)) n++; };
    await Promise.all(Array.from({ length: Math.min(3, pages) }, (_, at) => lane(at)));
  }
  /** Looks up the next product. false: there is none, or it has to stop. */
  async function lookAt(lane) {
    const f = finds.filter(x => x.state === 'new' && !S.now.has(x.id)).sort((a, b) => a.at - b.at)[0];
    if (!f) return false;
    const say = text => { S.now.set(f.id, text); tell(S.now.size > 1 ? `Looking up ${S.now.size} products` : text); };
    S.now.set(f.id, 'Starting'); draw();
    const got = await FLRunner.look(f, { site: site(lane), photos: FLPhotos.compare, rules, tell: say, stopped: () => S.halt }).catch(err => { console.error(err); return { ...f, state: 'error', site: 'amazon' }; });
    S.now.delete(f.id);
    const kept = finds.find(x => x.id === f.id);
    if (!got || !kept || kept.state === 'dropped') return true;   // stopped, or dropped while it was looked up
    if (got.state === 'check') { robot(got.site === 'ebay' ? 'eBay' : 'Amazon'); await save({ ...got, state: 'new' }); return false; }
    await save(got);
    if (got.state === 'error' && finds.filter(x => x.state === 'error').length > 2) { S.trouble = 'Several pages could not be read, so it stopped. Check your connection and press Start again.'; S.halt = true; return false; }
    return true;
  }
  async function begin() { for (const f of finds.filter(x => x.state === 'error')) await F.put({ ...f, state: 'new' }); await reload(); return start(); }

  // ── Drawing ────────────────────────────────────────────────
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  function drawTop() {
    const left = finds.filter(f => /new|error/.test(f.state)).length, send = finds.filter(f => f.state === 'good' && !f.sent).length;
    el('status').textContent = S.on ? `${S.halt ? 'Stopping' : S.doing || 'Starting'}…${left > 1 ? ` ${left} to go` : ''}` : left ? `${count(left, 'product')} waiting` : '';
    el('run').replaceChildren(...[
      send > 0 && h('a', { class: 'btn', href: HOME + '#finds', target: 'flipledger' }, `Send ${send} to FlipLedger`),
      S.on ? button('Stop', () => { S.halt = true; drawTop(); }, '', { disabled: S.halt }) : button('Start', begin, 'main', { id: 'start', disabled: !left && !lines().length }),
    ].filter(Boolean));
    el('trouble').hidden = !S.trouble; el('trouble').textContent = S.trouble;
  }
  const priceLine = i => h('div', { class: 'num' }, i.price === null || i.price === undefined ? 'No price' : money(i.price), ' ', h('span', { class: 'dim' }, [i.shipping === 0 ? 'free shipping' : i.shipping ? `+ ${money(i.shipping)} shipping` : '', i.sold && `${i.sold} ${i.site === 'ebay' ? 'sold' : 'bought'}`, i.rating && `rated ${i.rating}`].filter(Boolean).join(', ')));
  const side = i => h('div', { class: 'side' }, photo(i), h('div', {}, h('a', { class: 'name', href: i.url, target: '_blank', title: i.title }, i.title), priceLine(i)));
  const sums = f => h('div', { class: 'num' }, h('div', { class: 'big ' + (f.state === 'thin' ? 'down' : 'up') }, money(f.profit)), h('div', { class: 'dim' }, `${f.margin.toFixed(1)}% margin`), h('div', { class: 'dim' }, `${money(f.cost)} cost with tax`), f.price > 0 && f.price !== M.total(f.ebay) && h('div', { class: 'dim' }, `at your price of ${money(f.price)}`), f.price > M.total(f.ebay) && h('div', { class: 'down', style: 'font-size:13px' }, 'Above the eBay listing'));
  function row(f) {
    const busy = S.now.has(f.id);
    return h('div', { class: 'find', id: 'f-' + f.id }, side(f.ebay), f.item ? side(f.item) : h('div', { class: 'dim' }, busy ? S.now.get(f.id) + '…' : f.state === 'new' ? 'Not looked up yet' : f.state === 'error' ? 'A page could not be read. Start tries again.' : f.why || ''),
      f.item && f.profit !== undefined ? sums(f) : h('div', {}),
      h('div', { class: 'row' }, f.state === 'good' && h('span', { class: 'dim' }, f.sent ? 'In FlipLedger' : 'Not sent yet'), f.state === 'none' && f.options?.length && button(`See the closest ${f.options.length}`, () => save({ ...f, state: 'ask' })), f.state === 'none' && button('Try again', () => save({ ...f, state: 'new' })), button('Drop', () => save({ ...f, state: 'dropped' }), 'quiet', { disabled: busy, title: 'Take it off the list. It is not looked up again.' })),
      f.state === 'good' && !f.sent && h('div', { class: 'list-as' }, h('input', { type: 'text', maxLength: 80, value: f.name || F.titleFor(f.ebay, f.item), 'aria-label': 'Your title', title: 'Your title, 80 characters at most', onchange: e => save({ ...f, name: e.target.value.trim().slice(0, 80) }) }), h('input', { type: 'number', min: '0', step: 'any', value: f.price, 'aria-label': 'Your price', title: 'Your price', onchange: e => { const n = +e.target.value; e.target.blur(); save(F.settle({ ...f, own: n > 0 ? n : null }, rules)); } })));
  }
  /** The eBay product next to the closest ones on Amazon. One click on the right one, or none of them. */
  const PLACE = ['First on Amazon', 'Second on Amazon'];
  function drawQuestion() {
    const list = inTab('ask'), f = list[0], box = el('question'), key = f ? f.id + f.options.map(o => o.item.id) + list.length + JSON.stringify(rules) : '';
    if (key === asked) return;   // not redrawn while someone is on its buttons
    asked = key; box.hidden = !f;
    if (!f) return box.replaceChildren();
    const pic = (src, css) => h('img', { class: css, src: src || 'icons/icon48.png', alt: '', referrerPolicy: 'no-referrer' }), mine = f.ebay.photos?.length ? f.ebay.photos : [f.ebay.image];
    const big = pic(mine[0], 'shot');
    box.replaceChildren(h('h2', {}, 'Which one is the same product?'), h('div', { class: 'dim' }, `Click it, or press its number. Check the size and how many are in the pack.${list.length > 1 ? ` ${count(list.length - 1, 'more question')} after this one.` : ''}`),
      h('div', { class: 'choose' },
        h('div', {}, h('div', { class: 'dim' }, 'On eBay'), big, mine.length > 1 && h('div', { class: 'more' }, mine.slice(0, 5).map(src => h('button', { type: 'button', 'aria-label': 'Show this photo', onclick: () => { big.src = src; } }, pic(src, '')))), h('a', { class: 'name', href: f.ebay.url, target: '_blank' }, f.ebay.title), priceLine(f.ebay)),
        h('div', { class: 'options' }, f.options.map((o, i) => { const q = F.quote(rules, F.priceOf(f), M.total(o.item)); return h('div', { class: 'option' },
          h('button', { type: 'button', id: 'pick-' + (i + 1), onclick: () => reply(o.item.id) }, pic(o.item.image, 'shot'), h('span', { class: 'name' }, o.item.title), h('span', { class: 'num' }, money(M.total(o.item)), ' ', h('span', { class: q?.good ? 'up' : 'down' }, q ? `${money(q.profit)} profit` : ''))),
          h('div', { class: 'dim' }, `${i + 1}${PLACE[o.place] ? '. ' + PLACE[o.place] : ''} `, h('a', { href: o.item.url, target: '_blank' }, 'Open'))); }))),
      h('div', { class: 'row' }, button('None of these (N)', () => reply(null), '', { id: 'no' }), button('Drop this product', () => save({ ...f, state: 'dropped' }), 'quiet')));
  }
  function reply(id) { const f = inTab('ask')[0]; return f && save(FLRunner.answer(f, id, rules)); }
  addEventListener('keydown', ev => {
    if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || /^(INPUT|TEXTAREA)$/.test(ev.target.tagName) || el('question').hidden) return;
    const b = /^[1-9]$/.test(ev.key) ? el('pick-' + ev.key) : ev.key.toLowerCase() === 'n' ? el('no') : null;
    if (b) { ev.preventDefault(); b.click(); }
  });

  // ── Titles by Chrome's own AI, where the computer has it ──
  const untitled = () => finds.filter(f => f.state === 'good' && !f.sent && !f.ai);
  function drawTitles() {
    const n = untitled().length, box = el('titles');
    box.hidden = ai === 'no' || tab !== 'good' || !(n || S.writing);
    box.replaceChildren(S.writing ? h('span', { class: 'dim', role: 'status' }, S.writing) : button(`Write ${count(n, 'better title')}`, writeTitles, '', { id: 'write' }), h('span', { class: 'dim' }, ai === 'download' && !S.writing ? 'Uses the free AI inside Chrome. Chrome downloads it once, a few GB. Nothing leaves this computer.' : 'Free, on this computer.'));
  }
  async function writeTitles() {
    if (S.writing) return;
    const say = text => { S.writing = text; drawTitles(); };
    say('Getting the AI ready…');
    try {
      const writer = await FLTitles.open(p => say(`Chrome is downloading its AI: ${p}%`)), list = untitled();
      ai = 'ready';
      for (const [i, f] of list.entries()) {
        say(`Writing title ${i + 1} of ${list.length}…`);
        const name = await writer.write(f.ebay, f.item), now = finds.find(x => x.id === f.id);
        if (now && now.state === 'good' && !now.sent) await save({ ...now, ai: true, ...(name && now.name === f.name ? { name } : {}) });   // not over one you changed meanwhile
      }
      writer.close();
    } catch (err) { console.error(err); S.trouble = 'Chrome could not start its AI, so the titles stay as they are.'; ai = 'no'; }
    S.writing = ''; draw();
  }

  const EMPTY = { good: 'Nothing yet. Write what to look for and press Start.', ask: 'No questions.', new: 'Nothing is waiting. Write a search above, or add products from an eBay page or from FlipLedger.', thin: 'Nothing here.', none: 'Nothing here.' };
  function draw() {
    if (el('list').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') { drawTop(); return drawQuestion(); }   // not while a title or price is being typed
    drawTop(); drawQuestion(); drawTitles();
    el('tabs').replaceChildren(...Object.entries(TABS).filter(([id]) => id !== 'ask').map(([id, [name]]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), id: 't-' + id, onclick: () => { tab = id; draw(); } }, name, h('b', {}, String(inTab(id).length)))));
    const list = inTab(tab);
    el('list').replaceChildren(list.length ? h('div', { class: 'list' }, list.slice(0, 200).map(row)) : h('div', { class: 'list empty' }, EMPTY[tab]));
  }

  // ── The boxes ──────────────────────────────────────────────
  const BOXES = { profit: 'Minimum profit $', margin: 'Minimum margin %', sold: 'Sold at least', markup: 'Your markup %', low: 'eBay price from $', high: 'eBay price to $', ship: 'Shipping you pay $', buyTax: 'Sales tax you pay %', tax: "Buyer's sales tax %", ad: 'eBay ad rate %' };
  el('rules').append(...Object.entries(BOXES).map(([k, label]) => h('label', {}, label, h('input', { type: 'number', min: '0', step: 'any', id: 'r-' + k, value: String(rules[k]), onchange: async e => {
    const n = e.target.value.trim() === '' ? NaN : +e.target.value;
    if (!(n >= 0)) { e.target.value = rules[k]; return; }
    rules = { ...rules, [k]: n }; await chrome.storage.local.set({ rules });
    for (const f of finds.filter(f => !f.sent && /good|ask|thin/.test(f.state))) { const again = F.settle(f, rules); if (again.state !== f.state || again.profit !== f.profit) await save(again); }
    draw();
  } }))));
  el('rules').append(el('pages').closest('label')); el('pages').value = pages; el('pages').addEventListener('change', e => { pages = +e.target.value; chrome.storage.local.set({ pages }); });
  words.value = (await chrome.storage.local.get('words')).words || '';
  words.addEventListener('input', () => { keepWords(); drawTop(); });
  await reload();
  // Up to 3.0.1 it could read an Amazon name as "Chat history" and threw out the right product because of it: look again
  for (const f of finds.filter(f => !f.how && !f.sent && (/ask|none/.test(f.state) || /^chat history$/i.test(f.item?.title)))) await F.put({ id: f.id, uid: f.uid, at: f.at, row: f.row, own: f.own, ebay: f.ebay, state: 'new' });
  await reload();
  if (!inTab('good').length && inTab('new').length) { tab = 'new'; draw(); }
  ai = await FLTitles.state(); drawTitles();
})();
