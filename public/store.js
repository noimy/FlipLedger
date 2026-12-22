/**
 * Store tools: what is live on eBay right now, compared with Amazon and with itself.
 * Sold out on Amazon, the same product listed twice, and offers to interested buyers. The rules are in store-core.js,
 * api/store-tools.js talks to eBay, and the prices and stock of Amazon come from the Chrome extension.
 */
(function () {
  'use strict';
  const T = FLStore, FRESH = 20 * 60e3, LOOK = 5 * 60e3, SHOWN = 100, NOT_HERE = /noauto/.test(location.hash);
  let el = null, app = null, S = fresh(), timer = 0;
  function fresh() { return { who: '', items: [], notes: {}, loadedAt: 0, loading: '', ours: new Map(), drafts: [], amazon: null, ext: undefined, waiting: null, sel: new Set(), off: 10, message: '', busy: '', done: {}, ask: null, sent: {} }; }

  const esc = v => app.esc(v), money = v => (v === null || v === undefined ? 'No price' : app.money(v)), plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const inView = i => app.view() === app.ALL || i.account_id === app.view();
  const connected = () => app.accounts().filter(a => app.ebay(a.id));
  const link = i => `https://www.ebay.com/itm/${i.id}`;
  // Switches are remembered in this browser
  const keep = { get: k => { try { return JSON.parse(localStorage.getItem('fl_store_' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('fl_store_' + k, JSON.stringify(v)); } catch { /* private window */ } } };

  const CSS = `
    .st-bar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;} .st-bar .sec{margin:0;}
    .st-block{margin-top:26px;} .st-mute{font-size:13px;color:var(--text2);line-height:1.5;} .st-block>.st-mute{margin:4px 0 10px;max-width:760px;}
    .st-list{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);overflow:hidden;}
    .st-row{display:grid;grid-template-columns:44px minmax(0,1fr) 90px 190px 136px;gap:14px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--border);} .st-row:last-child{border-bottom:none;}
    .st-row.st-pick{grid-template-columns:auto 44px minmax(0,1fr) 110px 190px;} .st-row input[type=checkbox],.st-switch input{width:17px;height:17px;accent-color:var(--accent);flex-shrink:0;}
    .st-row img,.st-nopic{width:44px;height:44px;object-fit:contain;background:#fff;border-radius:6px;display:block;} .st-nopic{background:var(--surface3);}
    .st-name{color:var(--text);font-weight:500;text-decoration:none;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;} a.st-name:hover{text-decoration:underline;}
    .st-num{font-variant-numeric:tabular-nums;} .st-bad{color:var(--red-light);} .st-good{color:var(--accent-light);}
    .st-group{padding:8px 14px 2px;font-size:13px;color:var(--text2);background:var(--surface2);border-bottom:1px solid var(--border);padding-bottom:8px;}
    .st-row a.btn{text-decoration:none;} .st-do{justify-self:end;}
    .st-switch{display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--text);cursor:pointer;min-height:36px;}
    .st-send{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:flex-end;margin-bottom:12px;} .st-send .fgrp:first-child{width:120px;} .st-send .fgrp:nth-child(2){flex:1 1 240px;}
    .st-note{font-size:13.5px;line-height:1.5;color:var(--yellow-light);background:var(--yellow-dim);border-radius:var(--r);padding:9px 13px;margin-top:10px;}
    .st-ask{border:1px solid var(--border2);background:var(--surface2);border-radius:var(--r);padding:14px;margin-bottom:12px;} .st-ask p{font-size:14px;line-height:1.55;margin-bottom:10px;} .st-ask div{display:flex;flex-wrap:wrap;gap:8px;}
    @media (max-width:768px){
      .st-row{grid-template-columns:44px minmax(0,1fr) auto;gap:6px 12px;} .st-row>.st-say{grid-column:2/-1;} .st-row>.st-do{grid-column:2/-1;justify-self:start;}
      .st-row.st-pick{grid-template-columns:auto 44px minmax(0,1fr) auto;} .st-row.st-pick>.st-say{grid-column:3/-1;} .st-row .btn,.st-bar .btn,.st-send .btn{min-height:40px;}
    }`;

  // ── Loading ───────────────────────────────────────────────
  /** Everything live on every connected account: the same product on two accounts is a twin too. */
  async function load(force) {
    if (S.loading || !app.db() || (!force && Date.now() - S.loadedAt < FRESH)) return;
    const mine = S, items = [];
    S.loading = 'your FlipLedger listings'; S.notes = {}; S.message = ''; paint();
    try {
      const rows = [];
      for (;;) {
        const { data, error } = await app.db().from('listings').select('id,account_id,status,title,price,cost,source_url,fulfillment,ebay_listing_id,data').in('status', ['live', 'draft', 'queued']).order('id').range(rows.length, rows.length + 999);
        if (error) throw error;
        rows.push(...data); if (data.length < 1000) break;
      }
      S.ours = new Map(rows.filter(r => r.status === 'live' && r.ebay_listing_id).map(r => [String(r.ebay_listing_id), r])); S.drafts = rows.filter(r => r.status !== 'live');
    } catch { mine.notes.db = 'Your FlipLedger listings could not be loaded, so only eBay is shown.'; }
    for (const a of connected()) {
      if (mine !== S) return;
      S.loading = a.name; paint();
      try {
        for (let page = 1, pages = 1; page <= pages && page <= 25; page++) {
          const got = await app.api('/api/store-tools', { action: 'live', account: a.id, page });
          pages = got.pages; items.push(...got.items.map(i => ({ ...i, account_id: a.id, asin: T.asinOf(i, S.ours.get(i.id)) })));
        }
      } catch (err) { mine.notes[a.id] = err.message; items.push(...mine.items.filter(i => i.account_id === a.id)); }
    }
    if (mine !== S) return;
    Object.assign(S, { items: [...new Map(items.map(i => [i.id, i])).values()], loading: '', loadedAt: Date.now() });
    S.groups = T.twins([...S.items.filter(i => i.title).slice(0, 4000), ...S.drafts.filter(d => d.title).map(d => ({ id: d.id, title: d.title, price: d.price, account_id: d.account_id, draft: true }))]).filter(g => g.some(i => !i.draft));
    paint();
    await amazon();
    await waiting();
  }
  /** Tells the extension what is live, and reads what it saw on Amazon. */
  async function amazon() {
    const there = await FLExtension.hello();
    S.ext = there ? there.version : null;
    if (there && !(parseFloat(there.version) >= 4.1)) return paint();
    if (there) {
      const live = S.items.filter(i => i.asin && !i.choices);
      if (live.length) await FLExtension.watch(live.slice(0, 500).map(i => ({ id: i.asin, title: i.title, image: i.image, sell: i.price, live: true })));
      const got = await FLExtension.watched(), now = new Set(live.map(i => i.asin));
      S.amazon = new Map((got?.items || []).map(w => [w.id, w]));
      const over = (got?.items || []).filter(w => w.live && !now.has(w.id));
      if (over.length && !Object.keys(S.notes).length && connected().length) await FLExtension.watch(over.map(w => ({ id: w.id, live: false })));
    }
    paint();
    await byItself();
  }
  const seen = i => (i.asin && S.amazon?.get(i.asin)) || null;
  const soldOut = i => { const w = seen(i); return !!w && w.checked > 0 && (w.stock === 'out' || w.gone); };
  const inHand = i => S.ours.get(i.id)?.fulfillment === 'in_hand';

  /** The switch: sold out on Amazon goes to 0. Never many at once, because then something else is wrong. */
  async function byItself() {
    if (NOT_HERE || !keep.get('zero')) return;
    const list = S.items.filter(i => soldOut(i) && i.quantity > 0 && !inHand(i) && !i.choices && !i.auction && Date.now() - seen(i).checked < 2 * 864e5 && !S.done[i.id]);
    if (list.length > T.AUTO_MOST) { S.message = `${list.length} listings are sold out on Amazon at once. That is a lot, so nothing was changed by itself. Look at them below.`; return paint(); }
    for (const i of list) await setQuantity(i, 0);
  }
  async function setQuantity(i, n) {
    const a = app.account(i.account_id);
    S.busy = i.id; paint();
    try { await app.api('/api/store-tools', { action: 'quantity', account: a.id, name: a.name, item: i.id, quantity: n }); i.quantity = n; S.done[i.id] = n ? 'For sale again' : 'Set to 0'; }
    catch (err) { S.done[i.id] = err.message; }
    S.busy = ''; paint();
  }

  async function waiting() {
    const all = [];
    S.waiting = null;
    for (const a of connected()) {
      try { const { items } = await app.api('/api/store-tools', { action: 'waiting', account: a.id }); all.push(...items); }
      catch (err) { S.notes['offers' + a.id] = `Offers: ${err.message}`; }
    }
    S.waiting = new Set(all); paint();
    const auto = keep.get('offers') || {};
    if (NOT_HERE) return;
    for (const a of connected()) {
      const plan = auto[a.id];
      if (!plan || Date.now() - (plan.at || 0) < 20 * 3600e3) continue;
      const list = S.items.filter(i => i.account_id === a.id && S.waiting.has(i.id) && plan.items.includes(i.id));
      keep.set('offers', { ...(keep.get('offers') || {}), [a.id]: { ...plan, at: Date.now() } });
      if (list.length) await sendOffers(list, plan.off, plan.message);
    }
  }
  async function sendOffers(list, off, message) {
    let sent = 0, wrong = '';
    for (const [n, i] of list.entries()) {
      const a = app.account(i.account_id);
      S.busy = 'offers'; S.message = `Sending offer ${n + 1} of ${list.length}…`; paint();
      try { const r = await app.api('/api/store-tools', { action: 'offer', account: a.id, name: a.name, item: i.id, percent: off, message }); sent += r.sent; S.sent[i.id] = `Sent to ${plural(r.sent, 'buyer')}`; S.sel.delete(i.id); }
      catch (err) { S.sent[i.id] = err.message; wrong = err.message; if (['ebay_auth', 'ebay_scope', 'account_name'].includes(err.code)) break; }
    }
    S.busy = ''; S.message = sent ? `Offers of ${off}% off went to ${plural(sent, 'buyer')}.` : wrong || 'No offers were sent.'; paint();
  }

  // ── Page ──────────────────────────────────────────────────
  const pic = i => (/^https:\/\//.test(i.image || '') ? `<img src="${esc(i.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="st-nopic"></span>');
  const name = i => `<div>${i.draft ? `<span class="st-name">${esc(i.title)}</span>` : `<a class="st-name" href="${link(i)}" target="_blank" rel="noopener">${esc(i.title)}</a>`}${app.view() === app.ALL ? app.accountTag(i.account_id) : ''}</div>`;
  const block = (id, title, text, more, side = '') => `<section class="st-block" id="st-${id}"><div class="st-bar"><div class="sec">${title}</div>${side}</div><div class="st-mute">${text}</div>${more}</section>`;
  const none = text => `<div class="st-list" style="padding:14px"><span class="st-mute">${text}</span></div>`;

  function amazonHtml() {
    const mine = S.items.filter(i => inView(i) && i.asin), out = mine.filter(i => soldOut(i) && i.quantity !== 0), back = mine.filter(i => i.quantity === 0 && seen(i)?.stock === 'in'), dear = mine.filter(i => { const w = seen(i); return w?.was && w.price > w.was && !soldOut(i) && Date.now() - w.moved < 7 * 864e5; });
    const row = (i, say, act) => `<div class="st-row">${pic(i)}${name(i)}<div class="st-num">${money(i.price)}</div><div class="st-say st-mute">${S.done[i.id] ? esc(S.done[i.id]) : say}</div><div class="st-do">${act}</div></div>`;
    const button = (i, n, text) => (i.choices || i.auction ? '<span class="st-mute">Change it on eBay</span>' : `<button type="button" class="btn btn-ghost" data-do="quantity" data-id="${i.id}" data-n="${n}"${S.busy ? ' disabled' : ''}>${text}</button>`);
    const rows = [...out.map(i => row(i, `<span class="st-bad">${seen(i).gone ? 'Not on Amazon any more' : 'Sold out on Amazon'}</span>${inHand(i) ? ', but you have it in hand' : ''}`, button(i, 0, 'Set to 0'))), ...back.map(i => row(i, '<span class="st-good">Back in stock on Amazon</span>', button(i, 1, 'Sell 1 again'))), ...dear.map(i => row(i, `Amazon went from ${money(seen(i).was)} to ${money(seen(i).price)}`, `<a class="btn btn-ghost" href="${link(i)}" target="_blank" rel="noopener">Open on eBay</a>`))];
    const why = S.ext === null ? 'The FlipLedger extension is not in this browser. It reads the stock on Amazon, so open FlipLedger in Chrome on your computer.' : S.ext && !(parseFloat(S.ext) >= 4.1) ? `Your extension is version ${esc(S.ext)}. The tracker needs 4.1.0.` : !mine.length ? 'None of your listings can be linked to an Amazon product yet. It takes the Amazon link from FlipLedger, or an Amazon number such as B0ABCDEFGH in the SKU on eBay.' : `${plural(mine.length, 'listing')} linked to Amazon. Nothing is sold out or dearer.${mine.some(i => !seen(i)?.checked) ? ' Some have not been checked yet: open the tracker and press Check.' : ''}`;
    return block('amazon', 'Stock on Amazon', 'What sold out or went up on Amazon since the extension last looked. At 0 a listing keeps its sales history but buyers no longer see it. Prices are never changed for you: eBay does not allow that.',
      `${rows.length ? `<div class="st-list">${rows.slice(0, SHOWN).join('')}</div>` : none(why)}<label class="st-switch"><input type="checkbox" data-switch="zero"${keep.get('zero') ? ' checked' : ''}>Set sold-out listings to 0 by itself while this page is open, ${T.AUTO_MOST} at most</label>`,
      S.ext ? '<button type="button" class="btn btn-ghost" data-do="tracker">Open the tracker</button>' : '');
  }
  function twinsHtml() {
    const groups = (S.groups || []).filter(g => g.some(inView));
    return block('twins', `Listed twice${groups.length ? ` (${groups.length})` : ''}`, 'eBay allows one listing per product and can hide or remove the others. This looks at every connected account, also at listings you made on eBay itself, and at your drafts.',
      groups.length ? `<div class="st-list">${groups.slice(0, SHOWN).map(g => `<div class="st-group">${plural(g.length, 'listing')} of what looks like the same product</div>${g.map(i => `<div class="st-row">${pic(i)}<div>${name(i).slice(5, -6)}</div><div class="st-num">${money(i.price)}</div><div class="st-say st-mute">${i.draft ? 'Draft in FlipLedger' : i.watchers ? plural(i.watchers, 'watcher') : 'Live'}</div><div class="st-do">${i.draft ? '' : `<a class="btn btn-ghost" href="${link(i)}" target="_blank" rel="noopener">Open on eBay</a>`}</div></div>`).join('')}`).join('')}</div>` : none(S.items.length ? 'No product is listed twice.' : 'Nothing is live yet.'));
  }
  const auto = () => { const all = keep.get('offers') || {}; return connected().filter(a => all[a.id] && (app.view() === app.ALL || app.view() === a.id)).map(a => ({ a, ...all[a.id] })); };
  function offersHtml() {
    const list = S.items.filter(i => inView(i) && S.waiting?.has(i.id)), on = list.filter(i => S.sel.has(i.id)), plans = auto();
    const row = i => { const o = S.ours.get(i.id), q = i.price ? T.offer(i.price, S.off, o?.cost, o?.data?.ship_cost) : null; return `<div class="st-row st-pick"><input type="checkbox" data-pick="${i.id}" aria-label="Choose ${esc(i.title)}"${S.sel.has(i.id) ? ' checked' : ''}>${pic(i)}${name(i)}<div class="st-num">${money(i.price)}</div><div class="st-say st-mute">${S.sent[i.id] ? esc(S.sent[i.id]) : q ? `<span class="st-num">${money(q.to)}</span> with the offer${q.profit === null ? '' : `, <span class="${q.profit > 0 ? 'st-good' : 'st-bad'}">${money(q.profit)} profit</span>`}` : ''}</div></div>`; };
    const ask = S.ask && `<div class="st-ask" role="alertdialog" aria-label="Confirm"><p>${S.ask.text}</p><div><button type="button" class="btn btn-primary" data-do="yes">${S.ask.ok}</button><button type="button" class="btn btn-ghost" data-do="no">Cancel</button></div></div>`;
    return block('offers', 'Offers to buyers', 'Listings someone is watching or has in the cart. eBay sends the offer to those buyers. An offer can be accepted right away and then you have to sell at that price.',
      `${ask || ''}${plans.map(p => `<div class="st-bar" style="margin-bottom:10px"><span class="st-mute">${esc(p.a.name)}: ${p.off}% off for ${plural(p.items.length, 'chosen listing')}, once a day while this page is open.</span><button type="button" class="btn btn-ghost" data-do="stopauto" data-id="${esc(p.a.id)}">Stop</button></div>`).join('')}
      ${list.length ? `<div class="st-send"><div class="fgrp"><label for="st-off">Percent off</label><input id="st-off" type="number" min="${T.MIN_OFF}" max="${T.MAX_OFF}" step="1" value="${S.off}"></div><div class="fgrp"><label for="st-msg">Message (optional)</label><input id="st-msg" maxlength="500" value="${esc(S.text || '')}"></div>
        <button type="button" class="btn btn-ghost" data-do="all">${on.length === list.length ? 'Choose none' : 'Choose all'}</button><button type="button" class="btn btn-ghost" data-do="repeat"${on.length && !S.busy ? '' : ' disabled'}>Repeat every day</button><button type="button" class="btn btn-primary" data-do="send"${on.length && !S.busy ? '' : ' disabled'}>Send ${on.length ? plural(on.length, 'offer') : 'offers'}</button></div><div class="st-list">${list.slice(0, 200).map(row).join('')}</div>` : none(connected().some(a => S.notes['offers' + a.id] && (app.view() === app.ALL || app.view() === a.id)) ? 'eBay could not be asked for every account. The reason is at the top of this page.' : S.waiting ? 'No listing has interested buyers right now.' : 'Asking eBay…')}`);
  }

  function paint() {
    if (!el) return;
    if (el.contains(document.activeElement) && /^st-(off|msg)$/.test(document.activeElement.id)) return;
    const no = app.whyNot(), list = connected(), mine = S.items.filter(inView), notes = Object.values(S.notes);
    if (no || !list.length) { el.innerHTML = `<div class="empty"><div class="empty-title">Store tools</div>${no ? esc(no) : 'Connect an account with eBay at the top, then come back.'}</div>`; return; }
    el.innerHTML = `<div class="st-bar"><span class="st-mute" role="status">${S.loading ? `Reading ${esc(S.loading)}…` : S.loadedAt ? `${plural(mine.length, 'live listing')} on eBay` : ''}</span><button type="button" class="btn btn-ghost" data-do="reload"${S.loading ? ' disabled' : ''}>Refresh</button></div>
      ${[S.message, ...notes].filter(Boolean).map(t => `<div class="st-note">${esc(t)}</div>`).join('')}${S.loadedAt ? amazonHtml() + twinsHtml() + offersHtml() : ''}`;
  }

  const chosen = () => S.items.filter(i => inView(i) && S.sel.has(i.id) && S.waiting?.has(i.id));
  const DO = {
    reload: () => load(true), tracker: () => FLExtension.show('tracker'),
    quantity: b => { const i = S.items.find(i => i.id === b.dataset.id); return i && setQuantity(i, +b.dataset.n); },
    all() { const list = S.items.filter(i => inView(i) && S.waiting.has(i.id)), full = list.every(i => S.sel.has(i.id)); for (const i of list) if (full) S.sel.delete(i.id); else S.sel.add(i.id); paint(); },
    send() {
      const list = chosen(), low = list.filter(i => { const o = S.ours.get(i.id), left = i.price ? T.offer(i.price, S.off, o?.cost, o?.data?.ship_cost).profit : null; return left !== null && left <= 0; });
      S.ask = { ok: `Send ${plural(list.length, 'offer')}`, text: `Send ${S.off}% off to the interested buyers of ${plural(list.length, 'listing')}?${low.length ? ` <span class="st-bad">You would lose money on ${low.length}.</span>` : ''} It can't be taken back once a buyer accepts.`, run: () => sendOffers(list, S.off, S.text) }; paint();
    },
    repeat() {
      const list = chosen();
      S.ask = { ok: 'Repeat every day', text: `Send ${S.off}% off for these ${plural(list.length, 'listing')} once a day, to new interested buyers, whenever this page is open? You can stop it here at any time.`, run: async () => { const all = keep.get('offers') || {}; for (const a of connected()) { const items = list.filter(i => i.account_id === a.id).map(i => i.id); if (items.length) all[a.id] = { items, off: S.off, message: S.text || '', at: 0 }; } keep.set('offers', all); S.sel.clear(); await waiting(); } }; paint();
    },
    stopauto(b) { const all = keep.get('offers') || {}; delete all[b.dataset.id]; keep.set('offers', all); paint(); },
    yes() { const run = S.ask?.run; S.ask = null; paint(); return run?.(); }, no() { S.ask = null; paint(); },
  };
  function wire() {
    el.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled) DO[b.dataset.do]?.(b); });
    el.addEventListener('input', e => { if (e.target.id === 'st-msg') S.text = e.target.value; });
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.id === 'st-off') { S.off = T.offer(1, t.value).off; t.blur(); S.ask = null; paint(); }
      else if (t.dataset.pick) { if (t.checked) S.sel.add(t.dataset.pick); else S.sel.delete(t.dataset.pick); S.ask = null; paint(); }
      else if (t.dataset.switch) { keep.set(t.dataset.switch, t.checked); if (t.checked) byItself(); }
    });
  }

  FLPages.register({
    id: 'tools', title: 'Store Tools', icon: 'store',
    render(target, api) {
      el = target; app = api;
      if (!document.getElementById('st-css')) { const s = document.createElement('style'); s.id = 'st-css'; s.textContent = CSS; document.head?.appendChild(s); }
      const who = app.accounts().map(a => a.id).sort()[0] || '';
      if (S.who !== who) { S = fresh(); S.who = who; }
      if (el.dataset.stReady !== '1') { el.dataset.stReady = '1'; wire(); }
      paint();
      if (connected().length) load(false);
      // While the page stays open: what the extension has seen since
      if (!timer) timer = setInterval(() => { if (el.classList.contains('active') && S.loadedAt && !S.loading && !S.busy) amazon(); }, LOOK);
    },
  });
})();
