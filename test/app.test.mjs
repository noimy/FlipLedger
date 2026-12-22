// Run with:  npm test
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud } from './fake-cloud.mjs';
import { openApp } from './open-app.mjs';

const oldData = () => ({
  tax_rate: 15,
  sales: [
    { id: 1790000000003, date: '2026-12-02', title: 'Pods Pro', platform: 'eBay', sold: 110, refund: 0, salestax: 10, txfee: 14, adfee: 5, shipping: 6, otherfee: 1, cogs: 40, notes: 'eBay Order: 11-11111-11111', refundReason: '', photos: [], invItemId: 1790000000001, invQty: 1 },
    { id: 1790000000002, date: '2026-11-02', title: 'Pods 2', platform: 'eBay', sold: 50, refund: 50, salestax: 0, txfee: 0.4, adfee: 0, shipping: 5, otherfee: 0, cogs: 8, notes: '22-22222-22222', refundReason: 'Returned', photos: [], invItemId: null, invQty: 1 },
  ],
  expenses: [{ id: 1790000000004, date: '2026-11-05', name: 'Mailers', amount: 12.5, category: 'Supplies', notes: '', photos: [] }],
  deposits: [{ id: 1790000000005, date: '2026-11-06', amount: 100, note: '' }],
  inventory: [{ id: 1790000000001, name: 'Pods', sku: 'P1', stock: 5, cost: 8, notes: '', lots: [{ id: 1, date: '2026-10-01', qty: 5, orig: 6, cost: 8, note: '' }] }],
  invlog: [{ id: 1790000000006, date: '2026-12-02', itemId: 1790000000001, itemName: 'Pods', change: -1, reason: 'Sold', stockAfter: 5 }, { id: 1790000000006, date: '2026-12-02', itemId: 1790000000001, itemName: 'Pods', change: 1, reason: 'Back', stockAfter: 6 }],
});
const start = (opts = {}) => { const cloud = opts.cloud || makeCloud(oldData()); return openApp({ cloud, ...opts }).then(app => ({ app, cloud })); };
const money = (html, label) => {   // the number shown next to a label on a page
  const at = html.indexOf(label); assert.ok(at >= 0, `"${label}" is not on the page`);
  const m = html.slice(at).match(/([+-]?)\$(-?[\d,.]+)/); return (m[1] === '-' ? -1 : 1) * +m[2].replace(/,/g, '');
};
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.006, `${what}: ${a} should be ${b}`);
function addSale(app, account, fields) {
  if (account) app.run(`pickAccount('f_account', ${JSON.stringify(app.account(account))})`);
  app.set({ f_title: 'New item', f_date: '2026-12-10', f_platform: 'eBay', f_sold: 0, f_cogs: 0, f_shipping: 0, f_salestax: 0, f_txfee: 0, f_adfee: 0, f_otherfee: 0, f_refund: 0, ...fields });
  app.run('submitSale()');
}

test('profit math', async () => {
  const { app } = await start();
  const c = app.json('calcSale({sold:110,refund:0,salestax:10,cogs:40,shipping:6,txfee:14,adfee:5,otherfee:1})');
  assert.equal(c.netRevenue, 100); assert.equal(c.totalCosts, 66); assert.equal(c.profit, 34); assert.equal(c.margin, 34); assert.equal(c.netExCogs, 74);
  near(c.taxAside, 5.1, 'set aside at 15%');
  assert.equal(app.json('calcSale({sold:50,refund:50,cogs:8,shipping:5})').profit, -13);
});

test('first open puts everything under AirPods and no total changes', async () => {
  const { app, cloud } = await start();
  const before = oldData(), a = app.account('AirPods'), strip = r => { const { accountId, n, ...x } = r; return x; };
  for (const [now, was] of [['sales', 'sales'], ['expenses', 'expenses'], ['inventory', 'inventory'], ['invLog', 'invlog']]) {
    const rows = app.json(now);
    assert.ok(rows.every(r => r.accountId === a), `${now} are all AirPods`);
    assert.deepEqual(rows.map(strip), before[was], `${now} unchanged`);
  }
  assert.deepEqual(app.json('deposits'), before.deposits);
  assert.equal(app.el('globalTaxRate').value, 15);
  assert.equal(cloud.calls.filter(c => c.name === 'ledger_save').length, 0, 'opening saves nothing');
});

test('every page, chart and CSV follows the toggle, and All is the sum', async () => {
  const { app } = await start();
  app.view('Dropshipping');
  addSale(app, null, { f_title: 'Lamp', f_sold: 80, f_cogs: 30, f_txfee: 11, f_salestax: 5 });
  app.set({ e_name: 'Tool', e_amount: 7, e_date: '2026-12-11', e_cat: 'Software' }); app.run('addExpense()');
  app.set({ inv_name: 'Lamps', inv_stock: 3, inv_cost: 30, inv_sku: '', inv_notes: '' }); app.run('addInventoryItem()');

  const seen = {};
  for (const v of ['AirPods', 'Dropshipping', 'All']) {
    app.view(v);
    for (const f of ['renderDashboard', 'renderAnalytics', 'renderHistory', 'renderExpenses', 'renderInventory', 'renderTaxes']) app.run(f + '()');
    app.run('exportCSV()');
    const csv = app.downloads.at(-1), h = id => app.el(id).innerHTML;
    seen[v] = {
      profit: money(h('statsGrid'), 'Net Profit'), revenue: money(h('statsGrid'), 'Gross Revenue'), net: money(h('statsGrid'), 'Net After Expenses'),
      taxNet: money(h('taxDeduct'), 'Net Taxable Profit'), cogs: money(h('taxIncome'), 'COGS'), fees: money(h('feeSplit'), 'eBay fees</span>'), expenses: money(h('expCats'), 'Software'),
      history: (h('histBody').match(/<tr/g) || []).length, csvRows: csv.text.split('\n').length - 1,
    };
    assert.equal(h('histBody').includes('Lamp'), v !== 'AirPods', `${v}: history`);
    assert.equal(h('histBody').includes('Pods Pro'), v !== 'Dropshipping', `${v}: history`);
    assert.equal(h('invGrid').includes('Lamps'), v !== 'AirPods', `${v}: inventory`);
    assert.equal(h('invLogBody').includes('Back'), v !== 'Dropshipping', `${v}: stock log`);
    assert.equal(h('expBody').includes('Mailers'), v !== 'Dropshipping', `${v}: expenses`);
    assert.equal(h('bestItems').includes('Pods Pro'), v !== 'Dropshipping', `${v}: charts`);
    assert.equal(csv.text.includes('Lamp'), v !== 'AirPods', `${v}: CSV`);
    assert.match(csv.name, new RegExp(`^flipsales_${v.toLowerCase()}_`));
  }
  near(seen.Dropshipping.profit, 34, 'Dropshipping profit');
  near(seen.AirPods.profit, 34 - 13.4, 'AirPods profit');
  for (const k in seen.All) near(seen.All[k], seen.AirPods[k] + seen.Dropshipping[k], `All = AirPods + Dropshipping: ${k}`);
});

test('tax forms and tax savings cover both accounts in every view', async () => {
  const { app } = await start();
  app.view('Dropshipping'); addSale(app, null, { f_sold: 80, f_cogs: 30 });
  const out = ['AirPods', 'Dropshipping', 'All'].map(v => {
    app.view(v); app.run('renderSavings()');
    return JSON.stringify([app.json('computeTaxForms(2026, loadTaxFormSettings()).val.C1'), app.el('savingsHero').innerHTML]);
  });
  assert.equal(new Set(out).size, 1);
  assert.equal(JSON.parse(out[0])[0], 100 + 50 + 80);
});

test('the view is remembered, and falls back to the main account', async () => {
  const { app, cloud } = await start();
  assert.equal(app.run('viewAccount()'), app.account('AirPods'));
  app.view('All');
  const again = await openApp({ cloud, storage: app.storage });
  assert.equal(again.run('viewAccount()'), 'all');
  again.storage.set('fl_active_account', 'gone');
  assert.equal((await openApp({ cloud, storage: again.storage })).run('viewAccount()'), app.account('AirPods'));
});

test('the All view makes you choose an account before saving', async () => {
  const { app } = await start();
  app.view('All');
  addSale(app, null, { f_sold: 20 });
  assert.equal(app.json('sales').length, 2);
  assert.match(app.alerts.at(-1), /Choose which eBay account/);
  addSale(app, 'Dropshipping', { f_sold: 20 });
  assert.equal(app.json('sales')[0].accountId, app.account('Dropshipping'));
  assert.equal(app.run("pickedAccount('f_account')"), null, 'asks again for the next sale');
});

test('a background load does not switch the account of a sale being typed', async () => {
  const { app } = await start();
  app.run(`pickAccount('f_account','${app.account('Dropshipping')}')`);
  await app.run('loadFromSupabase()');
  assert.equal(app.run("pickedAccount('f_account')"), app.account('Dropshipping'));
});

test('stock can only be used by its own account', async () => {
  const { app } = await start();
  assert.match(app.el('f_inv_item').innerHTML, /Pods/);
  app.set({ f_inv_item: 1790000000001, f_cogs: 8 });
  app.run(`pickAccount('f_account','${app.account('Dropshipping')}')`);
  assert.doesNotMatch(app.el('f_inv_item').innerHTML, /Pods/);
  assert.equal(app.el('f_cogs').value, '', 'the other account\'s cost is cleared');
});

test('moving a sale to another account puts the unit back', async () => {
  const { app } = await start();
  app.run('openEditSale(1790000000003)');
  app.run(`pickAccount('es_account','${app.account('Dropshipping')}')`);
  app.set({ es_platform: 'eBay' });
  app.run('saveEditSale()');
  const s = app.json('sales').find(x => x.id === 1790000000003);
  assert.equal(s.accountId, app.account('Dropshipping')); assert.equal(s.invItemId, null); assert.equal(s.cogs, 40);
  assert.equal(app.json('inventory')[0].stock, 6);
  assert.ok(app.alerts.some(m => /goes back into that stock/.test(m)));
});

test('a save sends only what changed', async () => {
  const { app, cloud } = await start();
  addSale(app, 'Dropshipping', { f_sold: 20 });
  assert.deepEqual((await app.sync()).ok, true);
  const { changes } = cloud.calls.at(-1).args;
  assert.deepEqual(Object.keys(changes), ['sales']);
  assert.equal(changes.sales.upsert.length, 1);
  assert.equal(changes.sales.upsert[0].account_id, app.account('Dropshipping'));
  assert.equal('accountId' in changes.sales.upsert[0].data, false);
  const calls = cloud.calls.length;
  await app.sync();
  assert.equal(cloud.calls.length, calls, 'nothing left to send');
});

test('two devices keep each other\'s work', async () => {
  const { app: phone, cloud } = await start();
  const laptop = await openApp({ cloud });
  addSale(phone, 'AirPods', { f_title: 'From phone', f_sold: 20 }); await phone.sync();
  addSale(laptop, 'Dropshipping', { f_title: 'From laptop', f_sold: 30 }); await laptop.sync();
  await phone.run('loadFromSupabase()');
  assert.deepEqual(phone.json('sales.map(s=>s.title)').sort(), ['From laptop', 'From phone', 'Pods 2', 'Pods Pro']);
});

test('offline edits and deletes survive a reload and then reach the cloud', async () => {
  const { app, cloud } = await start();
  cloud.offline = true;
  addSale(app, 'AirPods', { f_title: 'Offline', f_sold: 20 });
  app.run('deleteSale(1790000000002)');
  assert.equal((await app.sync()).ok, false);
  cloud.offline = false;
  const again = await openApp({ cloud, storage: app.storage });
  assert.deepEqual(again.json('sales.map(s=>s.title)').sort(), ['Offline', 'Pods Pro']);
  await again.sync();
  assert.deepEqual([...cloud.tables.sales.values()].map(r => r.data.title).sort(), ['Offline', 'Pods Pro']);
});

test('an empty device never wipes the cloud', async () => {
  const { cloud } = await start();
  const fresh = await openApp({ cloud, storage: new Map([['fl_sales', '[]']]) });
  await fresh.sync();
  assert.equal(cloud.tables.sales.size, 2);
});

const order = (orderId, extra = {}) => ({ orderId, created: '2026-12-15T15:00:00Z', title: 'eBay thing', sku: '', qty: 1, sold: 60, gross: 55, salestax: 5, txfee: 8, adfee: 2, shipping: 4, refund: 0, otherfee: 0, earnings: 41, mismatch: 0, fulfillment: 'FULFILLED', ...extra });
const merge = (app, account, orders) => app.json(`mergeEbayOrders(${JSON.stringify(orders)}, {accountId:'${app.account(account)}', from:'2026-12-01', invId:defaultEbayInvId('${app.account(account)}')})`);

test('eBay orders go to the account they came from, once', async () => {
  const { app } = await start();
  let r = merge(app, 'Dropshipping', [order('33-33333-33333')]);
  assert.equal(r.added.length, 1);
  assert.equal(r.added[0].accountId, app.account('Dropshipping'));
  assert.equal(r.added[0].invItemId, null, 'does not take AirPods stock');
  r = merge(app, 'Dropshipping', [order('33-33333-33333')]);
  assert.equal(r.added.length, 0, 'same order twice');
  r = merge(app, 'AirPods', [order('44-44444-44444', { sku: 'P1' })]);
  assert.equal(r.added[0].invItemId, 1790000000001); assert.equal(r.added[0].cogs, 8);
  r = merge(app, 'Dropshipping', [order('11-11111-11111', { sold: 1 })]);
  assert.equal(r.added.length + r.updated.length + r.review.length, 0);
  assert.equal(r.otherAccount[0].orderId, '11-11111-11111', 'logged under AirPods: reported, not changed');
});

test('importing an eBay CSV skips orders already logged by hand, by sync, or in another account', async () => {
  const { app } = await start();
  merge(app, 'Dropshipping', [order('33-33333-33333')]);
  const csv = 'Order number,Item title,Sale date,Total price\n11-11111-11111,A,2026-12-01,$10\n22-22222-22222,B,2026-12-01,$10\n33-33333-33333,C,2026-12-01,$10\n55-55555-55555,"<img src=x onerror=alert(1)>",2026-12-01,$10\n';
  app.run(`FileReader = class { readAsText(){ this.onload({target:{result:${JSON.stringify(csv)}}}); } }`);
  app.run('readEbayCsv({files:[{}]})');
  assert.deepEqual(app.json('ebayPendingOrders.map(o=>o.notes)'), ['eBay Order: 55-55555-55555']);
  assert.doesNotMatch(app.json('ebayPendingOrders')[0].title, /</, 'titles can\'t carry code');
  app.run(`pickAccount('ebay_account','${app.account('Dropshipping')}')`);
  app.run('confirmEbayImport()');
  assert.equal(app.json('sales')[0].accountId, app.account('Dropshipping'));
});

test('two devices syncing the same new order log it once', async () => {
  const cloud = makeCloud(oldData());
  cloud.open();
  const drop = cloud.tables.accounts[1].id;
  cloud.connections = [{ account_id: drop, ebay_username: 'drop_shop', refresh_expires_at: null, connected_at: '2026-12-10T12:00:00Z' }];
  let release; const gate = new Promise(r => { release = r; });
  const reply = { ok: true, json: async () => ({ orders: [order('66-66666-66666')] }) };
  const a = await openApp({ cloud, fetch: async () => { await gate; return reply; } });
  const b = await openApp({ cloud, fetch: async () => reply });
  const slow = a.run(`syncEbayNow(true,'${drop}')`); await a.settle();
  await b.run(`syncEbayNow(true,'${drop}')`);
  release(); await slow;
  assert.equal([...cloud.tables.sales.values()].filter(r => r.data.ebayOrderId === '66-66666-66666').length, 1);
  assert.match(a.el('ebayApiStatus').textContent, /Another device logged these orders first/);
  assert.equal(a.json("sales.filter(s=>s.ebayOrderId==='66-66666-66666').length"), 1);
});

test('a new account\'s first orders are logged even if the app stays closed for days', async () => {
  const cloud = makeCloud(oldData()); cloud.open();
  const drop = cloud.tables.accounts[1].id, daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
  cloud.connections = [{ account_id: drop, ebay_username: 'drop_shop', refresh_expires_at: null, connected_at: daysAgo(4) }];
  const orders = [order('77-77777-77777', { created: daysAgo(2) }), order('88-88888-88888', { created: daysAgo(9) })];
  const app = await openApp({ cloud, fetch: async () => ({ ok: true, json: async () => ({ orders }) }) });
  await app.run('syncEbayNow(false)');
  assert.deepEqual(app.json(`sales.filter(s=>s.accountId==='${drop}').map(s=>s.ebayOrderId)`), ['77-77777-77777'], 'since it was connected, not before');
});

test('eBay sync asks for one account and never sends a token', async () => {
  const cloud = makeCloud(oldData()); cloud.open();
  const [air, drop] = cloud.tables.accounts.map(a => a.id);
  cloud.connections = [air, drop].map(id => ({ account_id: id, ebay_username: null, refresh_expires_at: null }));
  const sent = [];
  const app = await openApp({ cloud, fetch: async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true, json: async () => ({ orders: [] }) }; } });
  await app.run('syncEbayNow(false)');
  assert.deepEqual(sent.map(s => s.body.account), [air, drop], 'automatic sync does each account in turn');
  assert.ok(sent.every(s => Object.keys(s.body).sort().join() === 'account,from'));
  sent.length = 0; await app.run('syncEbayNow(false)');
  assert.equal(sent.length, 0, 'not due again yet');
});

test('accounts: add, rename, recolor, and no duplicates or blanks', async () => {
  const { app, cloud } = await start();
  app.run('openAccountsModal(); addAccountRow()');
  app.set({ acct_name_2: 'airpods' }); app.run('saveAccounts()');
  assert.match(app.el('acctError').textContent, /Two accounts are called/);
  app.set({ acct_name_2: 'all' }); app.run('saveAccounts()');
  assert.match(app.el('acctError').textContent, /already used/);
  app.set({ acct_name_0: 'Pods <b>shop</b>', acct_name_2: 'Shoes' }); app.run("colorAccountRow(2,'#b8763f'); saveAccounts()");
  assert.doesNotMatch(app.el('acctToggle').innerHTML, /<b>shop/);
  assert.equal((await app.sync()).ok, true);
  assert.deepEqual(cloud.tables.accounts.map(a => a.name), ['Pods <b>shop</b>', 'Dropshipping', 'Shoes']);
  assert.equal(cloud.tables.accounts[2].color, '#b8763f');
  app.run('openAccountsModal()');
  assert.equal((app.el('acctRows').innerHTML.match(/removeAccountRow/g) || []).length, 2, 'the main account can\'t be removed');
});

test('backups: old ones restore into AirPods, new ones keep their accounts', async () => {
  const { app, cloud } = await start();
  addSale(app, 'Dropshipping', { f_title: 'Lamp', f_sold: 80 });
  app.view('AirPods'); app.run('exportBackup()');
  const saved = JSON.parse(app.downloads.at(-1).text);
  assert.equal(saved.sales.length, 3, 'a backup covers every account, whatever is on screen');
  app.run(`importData=${JSON.stringify(saved)}; confirmImport()`);
  assert.equal(app.json('sales').find(s => s.title === 'Lamp').accountId, app.account('Dropshipping'));

  const old = oldData();
  app.run(`importData=${JSON.stringify({ version: 3, sales: old.sales, expenses: [], deposits: [], inventory: [], invLog: [] })}; confirmImport()`);
  assert.ok(app.json('sales').every(s => s.accountId === app.account('AirPods')));
  assert.equal((await app.sync()).ok, true);
  assert.equal(cloud.tables.sales.size, 2);

  app.importMode = 'merge';
  app.run(`importData=${JSON.stringify({ version: 3, sales: [{ ...old.sales[0], id: 99 }], expenses: [], deposits: [] })}; confirmImport()`);
  assert.equal(app.json('sales').length, 2, 'merge skips an order that is already logged under another id');
});

test('preview before the database upgrade: real data, nothing saved', async () => {
  const cloud = makeCloud(oldData(), { upgraded: false });
  const app = await openApp({ cloud, host: 'flipledger-git-test.vercel.app' });
  assert.equal(app.run('testMode'), true);
  assert.equal(app.json('sales').length, 2);
  assert.equal(app.el('testBanner').style.display, 'block');
  addSale(app, 'Dropshipping', { f_sold: 20 }); await app.sync();
  assert.deepEqual(cloud.userData, oldData());
  assert.equal(app.storage.has('fl_ledger'), false);
  assert.equal((await openApp({ cloud, storage: app.storage, host: 'flipledger-git-test.vercel.app' })).json('sales').length, 2);
  assert.equal((await openApp({ cloud })).run('testMode'), false, 'never on the live address');
});

test('another login on the same device starts clean', async () => {
  const { app } = await start();
  const other = await openApp({ cloud: makeCloud(null), storage: app.storage, user: { id: 'user-2', email: 'b@example.com', user_metadata: {} } });
  assert.equal(other.json('sales').length, 0);
});

test('using it without an account, then signing up, keeps the data', async () => {
  const guest = await openApp({ cloud: makeCloud(null), user: null });
  guest.run('useAsGuest()');
  addSale(guest, 'Dropshipping', { f_title: 'Guest sale', f_sold: 20 });
  const cloud = makeCloud(null);
  const app = await openApp({ cloud, storage: guest.storage });
  assert.equal(app.json('sales')[0].accountId, app.account('Dropshipping'));
  await app.sync();
  assert.equal(cloud.tables.sales.size, 1);
});

test('a product sent by the Chrome extension waits on the Research page, and a broken link does nothing', async () => {
  const link = x => '#save=' + Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
  const seen = "globalThis.got=[]; FLResearchPage={prefill:x=>got.push(x)};";
  const find = { v: 1, url: 'https://www.amazon.com/dp/B0TEST', title: 'Café lamp "x"', source: 'amazon', cost: 12.5, price: null, shipping: null };

  const app = await openApp({ cloud: makeCloud(null), user: null, hash: link(find) });
  assert.deepEqual(app.json('extensionFind'), find, 'kept while signed out');
  app.run(seen + "currentUser={id:'user-1'}; showExtensionFind(); showExtensionFind()");
  assert.deepEqual(app.json('got'), [find], 'handed over once');

  for (const bad of ['#save=%%%', link('not json'), '#save=' + 'A'.repeat(9000), '#ebay_error=x']) {
    const other = await openApp({ cloud: makeCloud(null), hash: bad });
    assert.equal(other.run('extensionFind'), null, bad.slice(0, 20));
  }
});

test('an account that still has listings or orders in the cloud can\'t be removed', async () => {
  const cloud = makeCloud(null), app = await openApp({ cloud }), drop = app.account('Dropshipping');
  const remove = async () => { app.run('openAccountsModal(); removeAccountRow(1)'); await app.run('saveAccounts()'); };
  cloud.keep = [drop];
  await remove();
  assert.match(app.el('acctError').textContent, /"Dropshipping" still has listings/);
  assert.equal(app.json('accounts').length, 2);
  cloud.offline = true;
  await remove();
  assert.match(app.el('acctError').textContent, /Check your connection/);
  cloud.offline = false; cloud.keep = [];
  await remove(); await app.sync();
  assert.deepEqual(app.json('accounts.map(a=>a.name)'), ['AirPods']);
});

test('the app to install: its file and icons are there, and the button is only for computers', async () => {
  const at = f => new URL('../public/' + f, import.meta.url), html = fs.readFileSync(at('index.html'), 'utf8'), m = JSON.parse(fs.readFileSync(at('app.webmanifest'), 'utf8'));
  assert.match(html, /<link rel="manifest" href="\/app\.webmanifest">/); assert.match(html, /<button id="installBtn" hidden/); assert.match(html, /#installBtn\[hidden\]\{display:none;\}/, 'the menu shows its buttons as flex, which would undo hidden');
  assert.equal(m.display, 'standalone'); assert.equal(m.start_url, '/');
  for (const i of m.icons) { const png = fs.readFileSync(at(i.src.slice(1))); assert.equal(png.toString('latin1', 1, 4), 'PNG'); assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), i.sizes); }
  const code = html.match(/function onComputer\(\) \{[^]*?\n\}/)[0], on = navigator => new Function('navigator', code + '; return onComputer();')(navigator);
  assert.equal(on({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150', userAgentData: { mobile: false }, maxTouchPoints: 10 }), true, 'also a laptop with a touch screen');
  assert.equal(on({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/150 Mobile', userAgentData: { mobile: true } }), false);
  assert.equal(on({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Tablet) Chrome/150', userAgentData: { mobile: false } }), false);
  assert.equal(on({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) Mobile Safari' }), false); assert.equal(on({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari', maxTouchPoints: 5 }), false, 'an iPad');
});
