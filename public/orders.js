// Orders page: what still has to be shipped, supplier orders, tracking, and checking supplier price and stock.
// The rules are in orders-core.js. Everything that changes something goes through api/ebay-orders.js and
// api/monitor.js; this page only reads the tables. The buyer's address is never kept here: it goes
// straight from the server's answer into the downloaded file.
(function () {
  'use strict';
  const PULL_EVERY = 15 * 60e3, SHOWN = 50;
  let el = null, app = null, timer = null, shown = '';
  let S = fresh();
  function fresh() { return { key: '', data: null, error: '', loading: false, loadedAt: 0, tried: {}, notes: {}, pulling: '', busy: '', all: false }; }

  const esc = v => app.esc(v), money = v => (v === null || v === undefined ? '—' : app.money(v));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const day = v => (v ? new Date(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
  const when = v => (v ? new Date(v).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const nameOf = id => app.account(id)?.name || 'this account';
  const oneAccount = () => (app.view() === app.ALL ? null : app.account(app.view()));
  // While this is off (see orders-core.js) the page offers no automatic prices. The server refuses them too.
  const AUTO = FLOrders.AUTO_PRICE_CHANGES, ASKS = 'Price changes always ask you first, because of eBay\'s rules.';
  const inView = row => app.view() === app.ALL || row.account_id === app.view();

  const CSS = `
    .od-bar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;margin-bottom:8px;}
    .od-bar .sec{margin:0;}
    .od-btns{display:flex;flex-wrap:wrap;gap:7px;}
    .od-mute{font-size:11px;color:var(--text2);line-height:1.5;}
    .od-acct{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--text2);margin:12px 0 6px;}
    .od-order{display:grid;grid-template-columns:minmax(0,1fr) 130px 130px 260px;gap:6px 14px;align-items:center;background:var(--surface);border:1px solid var(--border);border-left:3px solid var(--border2);border-radius:var(--r);padding:10px 12px;margin-bottom:7px;}
    .od-order.od-late{border-left-color:var(--red-light);} .od-order.od-soon{border-left-color:var(--yellow-light);}
    .od-item{color:var(--text);font-weight:500;overflow-wrap:anywhere;margin-bottom:3px;}
    .od-item .badge{margin-left:5px;vertical-align:1px;}
    .od-lbl{font-size:9px;color:var(--text2);text-transform:uppercase;letter-spacing:.6px;margin-bottom:2px;}
    .od-act{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;}
    .od-act .od-mute{width:100%;text-align:right;}
    .od-alert{border-color:var(--red);background:var(--red-dim);}
    .od-alert .tbl-wrap{margin:10px 0;max-height:320px;overflow:auto;}
    .od-note{font-size:11px;line-height:1.5;color:var(--yellow-light);background:var(--yellow-dim);border:1px solid var(--yellow);border-radius:var(--r);padding:8px 12px;margin-bottom:8px;}
    .od-switch{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text);cursor:pointer;min-height:36px;}
    .od-switch input{width:17px;height:17px;accent-color:var(--accent);flex-shrink:0;}
    .od-rules{font-size:11px;color:var(--text2);line-height:1.6;margin:10px 0 0;padding-left:16px;}
    .od-scroll{overflow-x:auto;} .od-scroll table{min-width:760px;}
    .od-wrap{white-space:normal;max-width:260px;min-width:150px;color:var(--text);overflow-wrap:anywhere;}
    .od-modal .fgrp input,.od-modal .fgrp select{min-height:34px;}
    .od-modal p{font-size:12px;line-height:1.55;color:var(--text2);margin-bottom:10px;}
    .od-err{color:var(--red-light);font-size:12px;line-height:1.5;margin-top:8px;} .od-err:empty{display:none;}
    @media (max-width:1024px){.od-order{grid-template-columns:minmax(0,1fr) 110px 110px;}.od-act{grid-column:1/-1;justify-content:flex-start;}.od-act .od-mute{text-align:left;}}
    @media (max-width:768px){
      .od-order{grid-template-columns:1fr 1fr;}.od-items{grid-column:1/-1;}
      .od-act .btn,.od-btns .btn,.od-modal .btn,.od-tap{min-height:38px;}
      .od-modal .fgrp input,.od-modal .fgrp select{min-height:42px;} .od-modal .modal-close{min-width:38px;min-height:38px;}
      .od-scroll table{min-width:560px;} .od-wrap{min-width:130px;max-width:170px;}
    }`;

  // ── Data ──────────────────────────────────────────────────

  const MISSING = ['PGRST205', 'PGRST204', '42P01', '42703'];
  async function some(query, from, to) {
    const { data, error } = await query.range(from, to);
    if (error) throw Object.assign(new Error(MISSING.includes(error.code) ? 'This page needs the database upgrade first.' : 'Could not load your orders. Check your connection and try again.'), { upgrade: MISSING.includes(error.code) });
    return data;
  }
  async function all(build) {   // Supabase returns at most 1000 rows at a time
    const out = [];
    for (;;) {
      const page = await some(build(), out.length, out.length + 999);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  const inParts = async (list, ask) => {
    const out = [];
    for (let i = 0; i < list.length; i += 100) out.push(...await all(() => ask(list.slice(i, i + 100))));
    return out;
  };
  const LISTING = 'id,account_id,sku,status,title,price,quantity,cost,data,source,source_url,fulfillment,supplier_id,supplier_sku,ebay_listing_id';

  async function load() {
    if (S.loading) { S.again = true; return; }
    const db = app.db(), mine = S;
    if (!db) return;
    S.loading = true;
    try {
      const from = t => db.from(t);
      const [orders, wholesale, suppliers, settings, items, stops, runs, waiting, log] = await Promise.all([
        all(() => from('orders').select('*').eq('status', 'open').order('ebay_order_id')),
        all(() => from('listings').select(LISTING).eq('status', 'live').eq('fulfillment', 'wholesale').order('id')),
        all(() => from('suppliers').select('id,name,agreement_note,agreement_date,contact_email,order_method,feed_url').order('id')),
        all(() => from('monitor_settings').select('*').order('account_id')),
        all(() => from('monitor_items').select('*').order('listing_id')),
        all(() => from('monitor_runs').select('*').neq('status', 'ok').is('resolved_at', null).order('id')),
        some(from('monitor_runs').select('*').order('created_at', { ascending: false }), 0, 39),
        all(() => from('listing_changes').select('*').in('status', ['suggested', 'held']).order('id')),
        some(from('listing_changes').select('*').in('status', ['applied', 'failed', 'applying']).order('created_at', { ascending: false }), 0, 199),
      ]);
      const skus = [...new Set(orders.flatMap(o => (o.data?.items || []).map(i => i.sku)).filter(Boolean))];
      const [sold, ordered] = await Promise.all([
        inParts(skus, part => from('listings').select(LISTING).in('sku', part).order('id')),
        inParts(orders.map(o => o.ebay_order_id), part => from('supplier_orders').select('*').in('ebay_order_id', part).order('ebay_order_id')),
      ]);
      if (mine !== S) return;   // someone else signed in meanwhile
      S.data = { orders, wholesale, sold, suppliers, ordered, settings, items: new Map(items.map(i => [i.listing_id, i])), stops, runs, waiting: waiting.sort((a, b) => a.title.localeCompare(b.title)), log };
      S.error = '';
    } catch (err) {
      if (mine !== S) return;
      S.error = err.message; S.upgrade = !!err.upgrade;
    } finally { mine.loading = false; mine.loadedAt = Date.now(); }
    paint();
    if (S.again) { S.again = false; return load(); }
  }

  const settingsOf = id => S.data?.settings.find(s => s.account_id === id) || {};
  const pulledAt = id => Date.parse(settingsOf(id).orders_pulled_at || '') || 0;

  /** Reads open orders from eBay, one account at a time. force: the button. */
  async function pull(force) {
    if (S.pulling || !S.data || !app.db()) return;
    const mine = S;
    const due = app.accounts().filter(a => app.ebay(a.id) && (force ? app.view() === app.ALL || a.id === app.view()
      : Date.now() - Math.max(pulledAt(a.id), S.tried[a.id] || 0) >= PULL_EVERY));
    let changed = false;
    for (const a of due) {
      if (mine !== S) return;
      S.pulling = a.id; S.tried[a.id] = Date.now(); paint();
      try { const r = await app.api('/api/ebay-orders', { action: 'pull', account: a.id, force }); delete mine.notes[a.id]; changed = changed || !r.skipped; }
      catch (err) { mine.notes[a.id] = err.message; }
    }
    mine.pulling = '';
    if (mine !== S) return;
    if (changed || force) await load(); else paint();
  }

  // ── Page ──────────────────────────────────────────────────

  function render(target, api) {
    el = target; app = api;
    addStyle();
    const key = app.accounts().map(a => a.id).join();
    if (key !== S.key) { S = fresh(); S.key = key; shown = ''; }
    if (el.dataset.odReady !== '1') { el.dataset.odReady = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange); shown = ''; }
    paint();
    if (!app.db()) return;
    if (!S.data || Date.now() - S.loadedAt > 60e3) load().then(() => pull(false));
    timer ??= setInterval(() => { if (document.visibilityState === 'visible') pull(false); }, 60e3);
  }
  function addStyle() {
    if (document.getElementById('od-style')) return;
    const s = document.createElement('style');
    s.id = 'od-style'; s.textContent = CSS; document.head.appendChild(s);
  }
  function paint() {
    if (!el) return;
    const html = page();
    if (html !== shown) { shown = html; el.innerHTML = html; }
  }
  const empty = (icon, title, body) => `<div class="empty"><div class="empty-icon">${icon}</div><div class="empty-title">${esc(title)}</div><div>${esc(body)}</div></div>`;

  function page() {
    const no = app.whyNot();
    if (!app.db()) return empty('🚚', 'Orders', no || 'Sign in to use this page.');
    if (!S.data) return S.error ? empty('🚚', S.upgrade ? 'Not ready yet' : 'Not loaded', S.error) + (S.upgrade ? '' : '<div style="text-align:center"><button class="btn btn-ghost od-tap" data-od="reload">Try again</button></div>') : empty('🚚', 'Loading orders…', '');
    return (S.error ? `<div class="od-note">${esc(S.error)}</div>` : '') + stopsHtml() + ordersHtml() + monitorHtml() + logHtml();
  }

  // ── Orders to ship ────────────────────────────────────────

  function ordersHtml() {
    const accounts = app.accounts().filter(a => app.view() === app.ALL || a.id === app.view());
    const linked = accounts.filter(a => app.ebay(a.id));
    const parts = accounts.map(a => {
      const list = FLOrders.sortOrders(S.data.orders.filter(o => o.account_id === a.id));
      const late = list.filter(o => FLOrders.dueState(o) === 'late').length;
      const at = pulledAt(a.id);
      const state = S.pulling === a.id ? 'Reading eBay…' : !app.ebay(a.id) ? 'Not connected to eBay' : at ? `Read ${when(at)}` : 'Not read yet';
      return `<div class="od-acct" style="--acct:${esc(a.color)}"><span class="acct-dot"></span>${esc(a.name)} · ${plural(list.length, 'order')} to ship${late ? ` · <span class="r">${late} late</span>` : ''} <span class="od-mute">· ${esc(state)}</span></div>`
        + (S.notes[a.id] ? `<div class="od-note">${esc(S.notes[a.id])}</div>` : '')
        + (!app.ebay(a.id) ? `<div class="acct-note">Connect ${esc(a.name)} to see its orders here: press ⟳ eBay at the top, then API Sync.</div>` : '')
        + list.map(orderHtml).join('')
        + (!list.length && app.ebay(a.id) && at ? '<div class="acct-note">Nothing to ship right now.</div>' : '');
    });
    return `<div class="od-bar"><div class="sec">Orders to ship</div>
      <div class="od-btns"><button class="btn btn-primary" data-od="pull" ${S.pulling || !linked.length ? 'disabled style="opacity:.5"' : ''}>${S.pulling ? '⟳ Reading eBay…' : '⟳ Get orders'}</button></div></div>
      <div class="od-mute">New orders come in by themselves every 15 minutes while the app is open. Buyer names and addresses are not kept here.</div>${parts.join('')}`;
  }

  const listingOf = (o, i) => FLOrders.listingFor(o.account_id, i, S.data.sold);
  /** Listings made on eBay itself aren't in the Lister, but their stock may be in the inventory. */
  const inStock = (o, i) => !!saleOf(o.ebay_order_id)?.invItemId || app.all().inventory.some(x => i.sku && x.accountId === o.account_id && x.sku === i.sku);
  const saleOf = id => app.all().sales.find(s => s.ebayOrderId === id || String(s.notes || '').includes(id));
  function orderHtml(o) {
    const d = o.data || {}, items = d.items || [], due = FLOrders.dueState(o), sale = saleOf(o.ebay_order_id);
    const plan = FLOrders.supplierPlan(o, S.data.sold, S.data.suppliers);
    const ordered = S.data.ordered.filter(x => x.ebay_order_id === o.ebay_order_id);
    const from = i => {
      if (i.shipped) return '<span class="badge bg">Shipped</span>';
      const how = listingOf(o, i)?.fulfillment;
      if (how === 'wholesale') return '<span class="badge bp">Wholesale</span>';
      if (how === 'in_hand' || inStock(o, i)) return '<span class="badge bg">In hand</span>';
      return '<span class="badge by" title="No listing or inventory item in FlipLedger has this SKU">Source unknown</span>';
    };
    const stop = FLOrders.whyNotShip(d);
    const status = d.cancel === 'IN_PROGRESS' ? 'Cancel requested' : d.paid && d.paid !== 'PAID' && stop ? 'Not paid yet' : items.some(i => i.shipped) ? 'Part shipped' : 'To ship';
    const wholesale = items.some(i => !i.shipped && listingOf(o, i)?.fulfillment === 'wholesale');
    const open = wholesale && (plan.groups.some(g => !ordered.some(x => x.supplier_id === g.supplier.id)) || plan.refused.length);
    const id = esc(o.ebay_order_id);
    return `<div class="od-order od-${due}">
      <div class="od-items">${items.map(i => `<div class="od-item">${esc(i.title)}${i.variation ? ` (${esc(i.variation)})` : ''} <b>× ${+i.qty || 1}</b>${from(i)}</div>`).join('')}
        <div class="od-mute">${id}${items[0]?.sku ? ` · SKU ${esc(items.map(i => i.sku).filter(Boolean).join(', '))}` : ''}</div></div>
      <div><div class="od-lbl">Ship by</div><div class="${due === 'late' ? 'r fw' : due === 'soon' ? 'y fw' : ''}">${o.ship_by ? esc(when(o.ship_by)) : 'No date'}</div>${due === 'late' ? '<span class="r fw">Late</span>' : due === 'soon' ? '<span class="y">Within a day</span>' : ''}</div>
      <div><div class="od-lbl">${esc(status)}</div>${sale ? `<span class="g" title="Logged in Sale History">✓ Logged ${esc(app.money(sale.sold))}</span>` : '<span class="od-mute">Sale not logged yet</span>'}</div>
      <div class="od-act">
        ${ordered.length ? `<div class="od-mute">Ordered from ${esc([...new Set(ordered.map(x => x.supplier_name))].join(', '))} on ${esc(day(ordered[0].confirmed_at))}</div><button class="btn btn-ghost" data-od="supplier" data-id="${id}">Supplier order</button>`
          : open ? `<button class="btn btn-ghost" data-od="supplier" data-id="${id}">Order from supplier</button>` : ''}
        <button class="btn btn-primary" data-od="track" data-id="${id}">Add tracking</button>
      </div></div>`;
  }

  // ── Supplier price and stock ──────────────────────────────

  function changeText(c) {
    const out = [];
    if (c.new_price !== null) out.push(`Price ${money(c.old_price)} → <b>${money(c.new_price)}</b>`);
    if (c.new_quantity !== null) out.push(`Quantity ${c.old_quantity ?? '?'} → <b>${c.new_quantity}</b>`);
    return out.join('<br>');
  }
  const changeRows = (list, last) => list.map(c => `<tr><td class="od-wrap">${esc(c.title)}${app.accountTag(c.account_id)}</td><td style="white-space:nowrap">${changeText(c)}</td><td>${money(c.supplier_price)}</td><td class="od-wrap">${esc(c.reason)}</td>${last ? last(c) : ''}</tr>`).join('');

  function stopsHtml() {
    return S.data.stops.filter(inView).map(r => {
      const held = S.data.waiting.filter(c => c.status === 'held' && c.run_id === r.id);
      const act = oneAccount()
        ? (r.status === 'stopped' ? `<button class="btn btn-primary" data-od="approve" data-id="${esc(r.id)}">Make these ${plural(held.length, 'change')} on eBay</button>` : r.code === 'small' ? `<button class="btn btn-primary" data-od="approve" data-id="${esc(r.id)}">The shorter list is right</button>` : '')
          + `<button class="btn btn-ghost" data-od="dismiss" data-id="${esc(r.id)}">Dismiss and start again</button>`
        : `<span class="od-mute">Choose ${esc(nameOf(r.account_id))} at the top to deal with this.</span>`;
      return `<div class="card od-alert" role="alert"><div class="card-title r">⚠ ${esc(nameOf(r.account_id))}: automatic updates are stopped</div>
        <div class="od-mute">${esc(r.reason)} ${r.code === 'ebay' ? 'The change log shows what was changed before that.' : 'Nothing was changed on eBay.'} (${esc(when(r.created_at))})</div>
        ${held.length ? `<div class="tbl-wrap od-scroll"><table><thead><tr><th>Listing</th><th>Would change</th><th>Supplier price</th><th>Why</th></tr></thead><tbody>${changeRows(held)}</tbody></table></div>` : '<div style="height:10px"></div>'}
        <div class="od-btns">${act}</div></div>`;
    }).join('');
  }

  function limitsText(lim) {
    const parts = [];
    if (lim.min_profit !== null && lim.min_profit !== undefined) parts.push(`Earn ${money(lim.min_profit)} or more`);
    if (lim.max_price) parts.push(`up to ${money(lim.max_price)}`);
    return parts.length ? `${esc(parts.join(', '))}<br><span class="${AUTO && lim.mode === 'auto' ? 'g' : ''}">${AUTO && lim.mode === 'auto' ? 'Automatic' : 'Asks first'}</span>` : '<span class="y">No limits set</span>';
  }

  function monitorHtml() {
    const list = S.data.wholesale.filter(inView), acct = oneAccount(), run = S.data.runs.find(inView);
    const head = `<div class="sec">Supplier price and stock</div>`;
    if (!list.length) return head + `<div class="acct-note">When a wholesale listing goes live from the Lister page, its supplier's price and stock are watched here.</div>`;
    const suppliers = S.data.suppliers.filter(s => list.some(l => l.supplier_id === s.id)), links = suppliers.filter(s => s.feed_url);
    const on = acct && settingsOf(acct.id).auto_check === true, stopped = acct && S.data.stops.some(r => r.account_id === acct.id);
    const waiting = S.data.waiting.filter(c => c.status === 'suggested' && inView(c));
    const last = run ? `Last check ${when(run.created_at)}: ${run.status === 'ok' ? `${plural(run.watched, 'listing')} looked at, ${run.wanted ? plural(run.wanted, 'change') + ' found' : 'nothing to change'}.` : 'stopped, nothing was changed.'}` : 'Not checked yet.';
    const off = S.busy ? 'disabled style="opacity:.5"' : '';
    const controls = acct ? `<label class="od-switch"><input type="checkbox" data-od-auto ${on ? 'checked' : ''} ${links.length || on ? '' : 'disabled'}> Check ${esc(acct.name)} every day by itself</label>
        <div class="od-btns">${links.length ? `<button class="btn btn-primary" data-od="check" ${stopped ? 'disabled style="opacity:.5" title="Look at the alert first"' : off}>${S.busy === 'check' ? 'Checking…' : 'Check now'}</button>` : ''}
        <button class="btn btn-ghost" data-od="upload" ${stopped ? 'disabled style="opacity:.5" title="Look at the alert first"' : off}>Upload a supplier's list</button></div>`
      : '<div class="od-mute">Choose one account at the top to run a check or change listings.</div>';
    const nolink = suppliers.filter(s => !s.feed_url).map(s => s.name);
    const rows = S.all ? list : list.slice(0, SHOWN);
    return head + `<div class="card"><div class="od-bar">${controls}</div>
        <div class="od-mute">${esc(last)}${nolink.length ? ` ${esc(nolink.join(', '))} ${nolink.length === 1 ? 'has' : 'have'} no feed link, so upload the list yourself or add the link under Suppliers on the Lister page.` : ''}</div>
        <details><summary class="od-mute od-tap" style="cursor:pointer;padding:9px 0 0">What a check does, and when it stops</summary><ul class="od-rules">
          <li>Out of stock at the supplier: the quantity on eBay is set to 0, for every listing here.</li>
          <li>Price: raised when you would earn less than your minimum, never above your highest price. It only goes down when it is above your highest price, not when the supplier gets cheaper. ${AUTO ? 'Only listings set to Automatic change by themselves, the rest waits for your OK.' : ASKS} Other sellers' prices are not used.</li>
          <li>Back in stock: the old quantity is suggested${AUTO ? ', or put back by itself if the listing is set to Automatic' : ''}.</li>
          <li>Safety stop: if one check wants to change more than 10% of the account's live listings, nothing is changed and you decide. 10% is rounded down, but one change is always allowed, so an account with fewer than 20 live listings stops at two changes.</li>
          <li>It also stops if a supplier's list can't be read, is empty, is more than 30% shorter than last time, misses more than half of your listings, or says everything is out of stock.</li>
          <li>An item that is missing from the list is marked here, never treated as out of stock.</li>
          <li>Profit counts eBay's fee of ${FLProfit.DEFAULT_FEES.pct}% plus the fee per order, with ${FLOrders.SALES_TAX_PCT}% sales tax as an average.</li></ul></details></div>
      ${waiting.length ? `<div class="sec">Waiting for your OK</div><div class="tbl-wrap od-scroll"><table><thead><tr><th>Listing</th><th>Change</th><th>Supplier price</th><th>Why</th><th></th></tr></thead><tbody>${changeRows(waiting, c => `<td style="white-space:nowrap;text-align:right">${acct ? `<button class="btn btn-primary od-tap" data-od="yes" data-id="${esc(c.id)}">Change on eBay</button> <button class="btn btn-ghost od-tap" data-od="no" data-id="${esc(c.id)}">Dismiss</button>` : ''}</td>`)}</tbody></table></div><div style="height:10px"></div>` : ''}
      <div class="tbl-wrap od-scroll"><table><thead><tr><th>Listing</th><th>On eBay</th><th>Supplier</th><th>You earn</th><th>Your limits</th><th></th></tr></thead><tbody>${rows.map(listingRow).join('')}</tbody></table></div>
      ${rows.length < list.length ? `<div style="margin-top:8px"><button class="btn btn-ghost od-tap" data-od="all">Show all ${list.length}</button></div>` : ''}`;
  }
  function listingRow(l) {
    const row = S.data.items.get(l.id), lim = FLOrders.limitsFor(l, row), cost = row?.supplier_price ?? l.cost;
    const profit = cost === null || cost === undefined ? null : FLOrders.profitAt(l.price, cost, lim);
    const supplier = S.data.suppliers.find(s => s.id === l.supplier_id);
    const stock = row?.seen_at && row.supplier_stock !== null ? (row.supplier_stock === 0 ? '<span class="r fw">Out of stock</span>' : `<span class="${row.supplier_stock < l.quantity ? 'y fw' : ''}">${row.supplier_stock === 999 ? 'In stock' : `${row.supplier_stock} in stock`}</span>`) : '<span class="od-mute">Not checked</span>';
    return `<tr><td class="od-wrap">${esc(l.title)}${app.accountTag(l.account_id)}${row?.note ? `<div class="y">${esc(row.note)}</div>` : ''}</td>
      <td style="white-space:nowrap">${money(l.price)}<br>${l.quantity === 0 ? '<span class="r">Quantity 0</span>' : `Quantity ${l.quantity ?? '?'}`}</td>
      <td><b>${esc(supplier?.name || 'No supplier')}</b><br>${money(row?.supplier_price ?? l.cost)} · ${stock}</td>
      <td class="${profit === null ? '' : profit < (lim.min_profit || 0) ? 'r fw' : 'g fw'}">${money(profit)}</td><td>${limitsText(lim)}</td>
      <td style="text-align:right">${oneAccount() ? `<button class="btn btn-ghost od-tap" data-od="limits" data-id="${esc(l.id)}">Set limits</button>` : ''}</td></tr>`;
  }

  function logHtml() {
    const list = S.data.log.filter(inView).slice(0, SHOWN);
    if (!list.length) return '';
    const state = { applied: '<span class="g">Changed on eBay</span>', applying: '<span class="y">Sent, eBay has not confirmed yet. The next check looks it up.</span>' };
    return `<div class="sec">Change log</div><div class="tbl-wrap od-scroll"><table><thead><tr><th>When</th><th>Listing</th><th>Change</th><th>Why</th><th>Result</th></tr></thead><tbody>${list.map(c =>
      `<tr><td style="white-space:nowrap">${esc(when(c.sent_at || c.created_at))}</td><td class="od-wrap">${esc(c.title)}${app.accountTag(c.account_id)}</td><td style="white-space:nowrap">${changeText(c)}</td><td class="od-wrap">${esc(c.reason)}</td><td class="od-wrap">${state[c.status] || `<span class="r">Not changed.</span> ${esc(c.error || '')}`}</td></tr>`).join('')}</tbody></table></div>`;
  }

  // ── Window for supplier orders, tracking, limits, uploads ──

  let modal = null, M = null;
  function openModal(title, body, footer, state) {
    if (!modal) {
      modal = document.createElement('div');
      modal.className = 'modal-overlay od-modal'; modal.id = 'odModal';
      document.body.appendChild(modal);
      modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-od="close"]')) return closeModal(); onClick(e); });
      modal.addEventListener('input', onModalInput);
      document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
    }
    M = state || {};
    modal.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="width:560px"><div class="modal-header"><div class="modal-title">${esc(title)}</div><button class="modal-close" data-od="close" aria-label="Close">✕</button></div>
      <div class="modal-body">${body}<div class="od-err" id="od_err" role="alert"></div></div><div class="modal-footer"><button class="btn btn-ghost" data-od="close">Close</button>${footer || ''}</div></div>`;
    modal.classList.add('open');
  }
  function closeModal() { if (modal) { modal.classList.remove('open'); modal.innerHTML = ''; } M = null; }
  const field = id => document.getElementById('od_' + id);
  const showError = msg => { const e = field('err'); if (e) e.textContent = msg; else app.toast('⚠ ' + msg); };
  const orderById = id => S.data.orders.find(o => o.ebay_order_id === id);

  function openSupplier(id) {
    const o = orderById(id);
    if (!o) return;
    const stop = FLOrders.whyNotShip(o.data), plan = FLOrders.supplierPlan(o, S.data.sold, S.data.suppliers);
    const done = S.data.ordered.filter(x => x.ebay_order_id === id), name = nameOf(o.account_id);
    const lineList = rows => `<div class="tbl-wrap od-scroll"><table style="min-width:0"><thead><tr><th>Item</th><th>Supplier SKU</th><th>Qty</th><th>Cost</th></tr></thead><tbody>${rows.map(r => `<tr><td class="od-wrap">${esc(r.title)}</td><td>${esc(r.sku)}</td><td>${+r.qty}</td><td>${money(r.cost)}</td></tr>`).join('')}</tbody></table></div>`;
    const parts = [];
    for (const sid of new Set(done.map(d => d.supplier_id))) {
      const rows = done.filter(d => d.supplier_id === sid), s = S.data.suppliers.find(x => x.id === sid);
      parts.push(`<div class="card"><div class="card-title">${esc(rows[0].supplier_name)} <span class="badge bg">Ordered ${esc(day(rows[0].confirmed_at))}</span></div>${lineList(rows.map(r => ({ title: r.title, sku: r.supplier_sku, qty: r.quantity, cost: r.unit_cost })))}
        <p style="margin:10px 0">${s?.contact_email ? `The file goes to ${esc(s.contact_email)}. ` : ''}Lost it? Download the same order again. Send it only once.</p><button class="btn btn-ghost" data-od="csv" data-id="${esc(id)}" data-supplier="${esc(sid)}" data-again="1">Download the file again</button></div>`);
    }
    for (const g of plan.groups.filter(g => !done.some(d => d.supplier_id === g.supplier.id))) {
      parts.push(`<div class="card"><div class="card-title">${esc(g.supplier.name)}</div>${lineList(g.lines.map(l => ({ title: l.item.title, sku: l.listing.supplier_sku, qty: l.item.qty, cost: l.listing.cost })))}
        ${g.supplier.order_method === 'api' ? `<p style="margin:10px 0 0">${esc(FLOrders.NO_API)}</p>` : ''}
        <p style="margin:10px 0">When you confirm, FlipLedger asks eBay for the buyer's address, puts it in a CSV file and does not keep it. ${g.supplier.contact_email ? `Send the file to ${esc(g.supplier.contact_email)}.` : 'Send the file to the supplier yourself.'}</p>
        ${stop ? `<div class="od-err">${esc(stop)}</div>` : `<button class="btn btn-primary" data-od="csv" data-id="${esc(id)}" data-supplier="${esc(g.supplier.id)}">Confirm order for ${esc(name)} and download CSV</button>`}</div>`);
    }
    if (plan.refused.length) parts.push(`<div class="card"><div class="card-title">Not for a supplier order</div>${plan.refused.map(r => `<p><b>${esc(r.item.title)}</b><br>${esc(r.why)}</p>`).join('')}</div>`);
    openModal('Supplier order', `<p>${esc(name)}, eBay order ${esc(id)}</p>${parts.join('')}`);
  }

  function download(name, text) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10e3);
  }
  async function getCsv(btn) {
    const o = orderById(btn.dataset.id);
    const r = await app.api('/api/ebay-orders', { action: 'supplier_order', account: o.account_id, orderId: o.ebay_order_id, supplierId: btn.dataset.supplier, via: 'csv', again: btn.dataset.again === '1' });
    download(r.filename, r.csv);
    app.toast('✓ File downloaded. It has the buyer\'s address: delete it when the supplier has it');
    await load(); openSupplier(o.ebay_order_id);
  }

  let carriers = null;
  async function openTracking(id) {
    const o = orderById(id);
    if (!o) return;
    const name = nameOf(o.account_id), items = (o.data.items || []).filter(i => !i.shipped);
    if (!app.ebay(o.account_id)) return openModal('Add tracking', `<p>${esc(name)} is not connected to eBay. Press ⟳ eBay at the top, then API Sync.</p>`);
    const options = list => `<option value="">Choose…</option>${list.map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}`;
    const stop = FLOrders.whyNotShip(o.data);
    const sources = items.map(i => { const l = listingOf(o, i); return { i, ...FLOrders.trackingCheck(l, S.data.suppliers.find(s => s.id === l?.supplier_id)) }; });
    const unknown = sources.filter(s => s.ask && !s.why), sendable = sources.filter(s => !s.why);
    openModal('Add tracking', `<p><b>${esc(name)}</b>, eBay order ${esc(id)}</p>${stop ? `<div class="od-note">${esc(stop)}</div>` : ''}
      <div class="form-grid fg2"><div class="fgrp"><label for="od_carrier">Carrier</label><select id="od_carrier">${options(carriers || FLOrders.CARRIERS)}</select></div>
      <div class="fgrp"><label for="od_number">Tracking number</label><input id="od_number" autocomplete="off" maxlength="60" placeholder="Letters and numbers"></div></div>
      <div class="od-lbl" style="margin-top:6px">In this package</div>${sources.map(({ i, why }) => `<label class="od-switch"><input type="checkbox" name="od_item" value="${esc(i.lineItemId)}" ${why ? 'disabled' : 'checked'}> ${esc(i.title)} × ${+i.qty}</label>${why ? `<div class="od-note">${esc(why)}</div>` : ''}`).join('')}
      ${unknown.length ? `<div class="od-lbl" style="margin-top:6px">Where it comes from</div><label class="od-switch"><input type="checkbox" id="od_inHand" ${unknown.every(s => inStock(o, s.i)) ? 'checked' : ''}> ${unknown.length === sources.length ? 'I have this in hand and ship it myself' : `I have ${esc(unknown.map(s => s.i.title).join(', '))} in hand and ship it myself`}</label><div class="od-mute">Tracking can't be added for something bought in another store after the sale: eBay doesn't allow that.</div>` : ''}`,
    sendable.length ? `<button class="btn btn-primary" data-od="send-tracking">Send to eBay for ${esc(name)}</button>` : '', { order: o });
    if (carriers) return;
    const r = await app.api('/api/ebay-orders', { action: 'carriers', account: o.account_id }).catch(() => null);
    if (!r?.carriers?.length) return;
    // The ones used most go first in eBay's long list.
    const usual = c => { const i = FLOrders.CARRIERS.findIndex(x => x.code === c.code); return i < 0 ? 99 : i; };
    carriers = r.carriers.sort((a, b) => usual(a) - usual(b) || a.name.localeCompare(b.name));
    const pick = field('carrier');
    if (pick && M?.order === o) { const v = pick.value; pick.innerHTML = options(carriers); pick.value = v; }
  }
  async function sendTracking() {
    const o = M.order, pick = field('carrier'), number = FLOrders.cleanTracking(field('number').value), name = nameOf(o.account_id);
    const lineItemIds = [...modal.querySelectorAll('input[name="od_item"]:checked')].map(i => i.value);
    if (!pick.value) throw new Error('Choose the carrier.');
    if (number.length < 6) throw new Error('Type the tracking number.');
    if (!lineItemIds.length) throw new Error('Choose which items are in this package.');
    if (!confirm(`Send this tracking to eBay for ${name}?\n\nOrder ${o.ebay_order_id}\n${pick.options[pick.selectedIndex].text} ${number}\n\nThe order is marked as shipped and the buyer can see the number.`)) return;
    const body = { action: 'tracking', account: o.account_id, orderId: o.ebay_order_id, carrier: pick.value, number, lineItemIds, inHand: field('inHand')?.checked === true };
    let r;
    try { r = await app.api('/api/ebay-orders', body); }
    catch (err) {
      if (err.code !== 'has_tracking' || !confirm(`${err.message}\n\nReplace it on eBay for ${name}?`)) throw err;
      r = await app.api('/api/ebay-orders', { ...body, replace: true });
    }
    closeModal();
    app.toast(r.already ? `✓ eBay already had this tracking for ${name}` : `✓ Tracking sent to eBay for ${name}`);
    await load();
  }

  function openLimits(id) {
    const l = S.data.wholesale.find(x => x.id === id), row = S.data.items.get(id) || {}, lim = FLOrders.limitsFor(l, row);
    const input = (name, label, v, hint) => `<div class="fgrp"><label for="od_${name}">${label}</label><input id="od_${name}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(v ?? '')}" placeholder="${hint}"></div>`;
    openModal('Limits', `<p><b>${esc(l.title)}</b><br>${esc(nameOf(l.account_id))}. On eBay for ${money(l.price)}, supplier price ${money(row.supplier_price ?? l.cost)}.</p>
      <div class="form-grid fg2">${input('minProfit', 'Minimum profit $', row.min_profit, 'e.g. 5.00')}${input('maxPrice', 'Highest price $', row.max_price, 'e.g. 49.99')}
      ${input('shipCost', 'Supplier shipping per order $', lim.ship_cost, '0.00')}${input('shipCharged', 'Shipping the buyer pays $', row.ship_charged || '', '0.00')}${input('adPct', 'Ad rate %', row.ad_pct || '', '0')}
      ${AUTO ? `<div class="fgrp"><label for="od_mode">Change the price</label><select id="od_mode"><option value="ask">Ask me first</option><option value="auto" ${row.mode === 'auto' ? 'selected' : ''}>Automatic</option></select></div>` : ''}</div>
      ${AUTO ? '' : `<p>${esc(ASKS)}</p>`}
      <div class="acct-note" id="od_preview"></div>`, '<button class="btn btn-primary" data-od="save-limits">Save limits</button>', { listing: l, cost: row.supplier_price ?? l.cost });
    onModalInput();
  }
  const limitValues = () => ({ mode: field('mode')?.value || 'ask', ...Object.fromEntries(['minProfit', 'maxPrice', 'shipCost', 'shipCharged', 'adPct'].map(k => [k, field(k).value])) });
  function onModalInput() {
    if (!M?.listing || !field('preview')) return;
    const v = limitValues(), l = M.listing;
    if (M.cost === null || M.cost === undefined) { field('preview').textContent = 'The supplier price is not known yet. It comes with the first check.'; return; }
    const lim = { min_profit: v.minProfit, max_price: v.maxPrice, ship_cost: v.shipCost, ship_charged: v.shipCharged, ad_pct: v.adPct };
    const profit = FLOrders.profitAt(l.price, M.cost, lim), next = FLOrders.newPrice(l.price, M.cost, lim);
    field('preview').textContent = `At ${money(l.price)} you earn about ${money(profit)}. ` + (next === null ? 'No price fits both limits, so you would be asked to stop selling it.' : next === l.price ? 'That is within these limits.' : `These limits would make the price ${money(next)}.`);
  }
  async function saveLimits() {
    const l = M.listing, v = limitValues();
    if (v.mode === 'auto' && !confirm(`Let FlipLedger change this price on eBay for ${nameOf(l.account_id)} by itself, within these limits?\n\n${l.title}`)) return;
    await app.api('/api/monitor', { action: 'limits', account: l.account_id, listingId: l.id, ...v });
    closeModal(); app.toast('✓ Limits saved');
    await load();
  }

  function openUpload() {
    const acct = oneAccount(), list = S.data.suppliers.filter(s => S.data.wholesale.some(l => l.account_id === acct.id && l.supplier_id === s.id));
    openModal('Upload a supplier\'s list', `<p>A CSV file with a column for the supplier's SKU, the price and the stock. It is compared with the live listings of <b>${esc(acct.name)}</b>.</p>
      <div class="form-grid fg2"><div class="fgrp"><label for="od_supplier">Supplier</label><select id="od_supplier">${list.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></div>
      <div class="fgrp"><label for="od_file">File</label><input id="od_file" type="file" accept=".csv,.txt,text/csv,text/plain"></div></div>`, `<button class="btn btn-primary" data-od="send-list">Check ${esc(acct.name)}</button>`, { account: acct });
  }

  // ── Actions ───────────────────────────────────────────────

  const WHAT_IT_CHANGES = 'Listings that are out of stock at the supplier are set to 0 on eBay. ' + (AUTO ? 'Listings set to Automatic get a new price within your limits. Everything else waits for your OK.' : 'Price changes and everything else wait for your OK.');
  async function runCheck(account, extra) {
    S.busy = 'check'; paint();
    try {
      const r = await app.api('/api/monitor', { action: 'check', account: account.id, ...extra });
      app.toast(r.status === 'ok' ? `✓ ${account.name}: ${r.applied} changed on eBay, ${r.suggested} waiting for your OK${r.failed ? `, ${r.failed} not changed` : ''}` : `⚠ ${account.name}: stopped. See the alert at the top`);
    } finally { S.busy = ''; await load(); }
  }
  /** The account that is named and changed. Nothing here runs in the All view. */
  function needAccount(id) {
    const a = oneAccount();
    if (!a || (id && a.id !== id)) throw new Error('Choose one account at the top first.');
    return a;
  }

  const ACTIONS = {
    reload: () => load(),
    pull: () => pull(true),
    all: () => { S.all = true; paint(); },
    supplier: b => openSupplier(b.dataset.id),
    csv: getCsv,
    track: b => openTracking(b.dataset.id),
    'send-tracking': sendTracking,
    limits: b => { needAccount(); openLimits(b.dataset.id); },
    'save-limits': saveLimits,
    upload: () => { needAccount(); openUpload(); },
    async check() {
      const a = needAccount();
      if (confirm(`Check supplier prices and stock for ${a.name} now?\n\n${WHAT_IT_CHANGES}`)) await runCheck(a, {});
    },
    async 'send-list'() {
      const a = needAccount(M.account.id), file = field('file').files[0], supplierId = field('supplier').value;
      if (!file) throw new Error('Choose the file first.');
      if (file.size > 3e6) throw new Error('That file is too large. Keep it under 3 MB.');
      const csv = await file.text();
      if (!confirm(`Check ${a.name} against this list now?\n\n${WHAT_IT_CHANGES}`)) return;
      closeModal();
      await runCheck(a, { csv, supplierId });
    },
    async approve(b) {
      const run = S.data.stops.find(r => r.id === b.dataset.id), a = needAccount(run.account_id);
      const n = S.data.waiting.filter(c => c.run_id === run.id).length;
      if (!confirm(run.code === 'small' ? `Use the shorter list for ${a.name} from now on? Nothing changes on eBay until the next check.` : `Make ${plural(n, 'change')} on eBay for ${a.name} now?`)) return;
      let done = { left: 1 }, applied = 0, failed = 0;
      while (done.left > 0) { done = await app.api('/api/monitor', { action: 'approve', account: a.id, runId: run.id }); applied += done.applied; failed += done.failed; }
      app.toast(run.code === 'small' ? `✓ ${a.name}: updates are on again` : `✓ ${a.name}: ${applied} changed on eBay${failed ? `, ${failed} not changed, see the log` : ''}`);
      await load();
    },
    async dismiss(b) {
      const run = S.data.stops.find(r => r.id === b.dataset.id), a = needAccount(run.account_id);
      if (!confirm(`Dismiss this for ${a.name}? Nothing changes on eBay, and checks can run again.`)) return;
      await app.api('/api/monitor', { action: 'dismiss', account: a.id, runId: run.id });
      await load();
    },
    async yes(b) {
      const c = S.data.waiting.find(x => x.id === b.dataset.id), a = needAccount(c.account_id);
      const what = [c.new_price !== null && `price ${money(c.old_price)} → ${money(c.new_price)}`, c.new_quantity !== null && `quantity ${c.old_quantity ?? '?'} → ${c.new_quantity}`].filter(Boolean).join(', ');
      if (!confirm(`Change this listing on eBay for ${a.name}?\n\n${c.title}\n${what}`)) return;
      try { await app.api('/api/monitor', { action: 'approve_change', account: a.id, changeId: c.id }); app.toast(`✓ Changed on eBay for ${a.name}`); }
      finally { await load(); }
    },
    async no(b) {
      const c = S.data.waiting.find(x => x.id === b.dataset.id), a = needAccount(c.account_id);
      await app.api('/api/monitor', { action: 'dismiss_change', account: a.id, changeId: c.id });
      await load();
    },
  };

  async function onClick(e) {
    const b = e.target.closest('[data-od]');
    if (!b || b.disabled || !ACTIONS[b.dataset.od]) return;
    b.disabled = true;
    try { await ACTIONS[b.dataset.od](b); }
    catch (err) { const text = err.message; if (err.code === 'already_ordered') await load(); showError(text); }
    finally { b.disabled = false; }
  }
  async function onChange(e) {
    if (!e.target.matches('[data-od-auto]')) return;
    const box = e.target, on = box.checked, a = oneAccount();
    if (!a || (on && !confirm(`Check ${a.name} every day by itself?\n\n${WHAT_IT_CHANGES}`))) { box.checked = !on; return; }
    try { await app.api('/api/monitor', { action: 'auto', account: a.id, on }); app.toast(on ? `✓ ${a.name} is checked every day` : `✓ Daily check is off for ${a.name}`); }
    catch (err) { box.checked = !on; app.toast('⚠ ' + err.message); }
    await load();
  }

  FLPages.register({ id: 'orders', title: 'Orders', icon: '🚚', render });
})();
