/**
 * The tracker page: looks at the Amazon page of everything you follow and says what sold out, went up or no longer pays.
 * It looks after a press on Check, or once a day by itself while this page is open, if you switch that on.
 */
(async function () {
  'use strict';
  const M = FLMatch, F = FLFinds, W = FLWatch, { h, button, photo, money } = FLUi, el = id => document.getElementById(id);
  const windowId = (await chrome.windows.getCurrent()).id, A_RUN = 200;
  const S = { on: false, halt: false, doing: '', trouble: '' };
  let { pages = 2, daily = false } = await chrome.storage.local.get(null), rules = await F.rules(), list = [], tab = 'look';
  const count = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

  // Everything the hunter found worth selling is followed too
  await W.add((await F.all()).filter(f => f.state === 'good' && f.item).map(f => ({ id: f.item.id, title: f.name || f.item.title, image: f.item.image, sell: f.price })));
  const reload = async () => { list = (await W.all()).filter(w => !w.off); };
  await reload();
  let soon = 0;
  chrome.storage.onChanged.addListener(changes => { if (Object.keys(changes).some(k => k.startsWith(W.KEY))) { clearTimeout(soon); soon = setTimeout(async () => { await reload(); draw(); }, 150); } });

  async function check(what) {
    if (S.on || !what.length) return;
    S.trouble = '';
    await navigator.locks.request('fl-finder', { ifAvailable: true }, async lock => {
      if (!lock) { S.trouble = 'The hunter or the scanner is running in another tab. One at a time.'; return; }
      S.on = true; S.halt = false; drawTop();
      S.trouble = await FLFinder.many(what.slice(0, A_RUN), {
        pages, site: 'Amazon', stopped: () => S.halt, tell: (n, of) => { S.doing = `Checking ${n} of ${of}`; drawTop(); },
        async work(w, lane) {
          const got = await FLFinder.product(w.id, windowId, lane);
          if (got.state === 'check' || got.state === 'error') return got.state;
          const now = (await W.all()).find(x => x.id === w.id);
          if (now && !now.off) await W.put(W.record(now, got.item || null));
        },
      });
      Object.assign(S, { on: false, halt: false, doing: '' });
    });
    await reload(); draw();
  }

  const TABS = { look: ['Needs a look', s => /gone|out|thin|unknown/.test(s)], ok: ['Fine', s => s === 'ok'], new: ['Not checked yet', s => s === 'new'] };
  const SAYS = { gone: 'Not on Amazon any more', out: 'Sold out on Amazon', unknown: 'Amazon shows no price', thin: 'Too little profit now', ok: 'In stock', new: 'Not checked yet' };
  const day = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  function drawTop() {
    const due = W.due(list);
    el('status').textContent = S.on ? `${S.halt ? 'Stopping' : S.doing || 'Starting'}…` : '';
    el('run').replaceChildren(S.on ? button('Stop', () => { S.halt = true; drawTop(); }, '', { disabled: S.halt }) : button(due.length ? `Check ${Math.min(due.length, A_RUN)}` : 'Check again', () => check(due.length ? due : list), 'main', { id: 'start', disabled: !list.length }));
    el('trouble').hidden = !S.trouble; el('trouble').textContent = S.trouble;
  }
  function draw() {
    drawTop();
    const all = list.map(w => ({ w, ...W.judge(w, rules) })), of = id => all.filter(x => TABS[id][1](x.state));
    if (!of(tab).length) tab = Object.keys(TABS).find(id => of(id).length) || tab;
    el('tabs').replaceChildren(...Object.entries(TABS).map(([id, [name]]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), id: 't-' + id, onclick: () => { tab = id; draw(); } }, name, h('b', {}, String(of(id).length)))));
    const rows = of(tab).sort((a, b) => !!b.w.live - !!a.w.live || (b.w.moved || 0) - (a.w.moved || 0));
    el('list').replaceChildren(rows.length ? h('div', { class: 'list' }, rows.slice(0, 300).map(({ w, q, state }) => h('div', { class: 'line', id: 'w-' + w.id },
      h('div', { class: 'side' }, photo(w), h('div', {}, h('a', { class: 'name', href: 'https://www.amazon.com/dp/' + w.id, target: '_blank', title: w.title }, w.title), h('div', { class: 'dim' }, w.live ? 'Live on eBay' : 'Not listed', w.checked ? `, checked ${day(w.checked)}` : ''))),
      h('div', { class: 'num' }, h('div', {}, money(w.price)), h('div', { class: 'dim' }, w.was && w.was !== w.price ? `was ${money(w.was)}` : 'on Amazon')),
      h('div', { class: 'num' }, h('div', { class: q ? (q.good ? 'up' : 'down') : '' }, q ? `${money(q.profit)} profit` : money(w.sell)), h('div', { class: 'dim' }, !w.sell ? 'No price of yours' : q ? `at ${money(w.sell)}` : 'your price')),
      h('div', { class: /gone|out|thin/.test(state) ? 'down' : 'dim' }, SAYS[state]),
      button('Remove', () => W.put({ ...w, off: true }), 'quiet', { 'aria-label': 'Stop following ' + w.title }))))
      : h('div', { class: 'list empty' }, 'Nothing to follow yet. Products the hunter finds worth selling, and what you list from Amazon in FlipLedger, come here by themselves.'));
  }

  el('pages').value = pages; el('pages').addEventListener('change', e => { pages = +e.target.value; chrome.storage.local.set({ pages }); });
  el('daily').checked = daily; el('daily').addEventListener('change', e => { daily = e.target.checked; chrome.storage.local.set({ daily }); });
  draw();
  /** While the switch is on: what has not been looked at for a day. A robot check or a failure waits until the next hour. */
  const byItself = async () => { if (daily) await check(W.due(list)); setTimeout(byItself, 3600e3); };
  byItself();
})();
