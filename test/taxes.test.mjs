// Combined taxes: columns, shared expenses, transfers, 1099-K. Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud } from './fake-cloud.mjs';
import { openApp } from './open-app.mjs';

const sale = (id, date, x = {}) => ({ id, date, title: 'Item ' + id, platform: 'eBay', sold: 0, refund: 0, salestax: 0, txfee: 0, adfee: 0, otherfee: 0, shipping: 0, cogs: 0, notes: '', refundReason: '', photos: [], invItemId: null, invQty: 1, ...x });
const THIS = new Date().getFullYear(), day = (md, y = THIS) => `${y}-${md}`;

// AirPods starts with two sales this year and one last year; Dropshipping gets one sale.
async function start() {
  const cloud = makeCloud({
    tax_rate: 20, deposits: [], inventory: [], invlog: [],
    sales: [
      sale(3, day('03-02'), { sold: 110, salestax: 10, txfee: 14.005, adfee: 5, otherfee: 1, shipping: 6.12562, cogs: 40 }),
      sale(2, day('02-01'), { sold: 54, refund: 54, txfee: 0.4, shipping: 5, refundReason: 'Refunded on eBay', ebayTax: 4 }),
      sale(1, day('12-30', THIS - 1), { sold: 30, cogs: 10 }),
    ],
    expenses: [{ id: 4, date: day('01-05'), name: 'Mailers', amount: 12.5, category: 'Supplies', notes: '', photos: [] }],
  });
  const app = await openApp({ cloud });
  const [air, drop] = [app.account('AirPods'), app.account('Dropshipping')];
  app.run(`sales.unshift(${JSON.stringify({ ...sale(5, day('04-01'), { sold: 86, salestax: 6, txfee: 11, cogs: 30 }), accountId: drop })}); save()`);
  await app.sync();
  app.page = 'taxes';
  const boxes = (year = THIS) => {
    const s = app.json(`FLTax.summary({sales,expenses,accounts,year:${JSON.stringify(year)}})`), line = k => s.lines.find(l => l.key === k);
    return { s, air: k => line(k).byAccount[air], drop: k => line(k).byAccount[drop], all: k => line(k).total };
  };
  return { app, cloud, air, drop, boxes };
}

test('every box: worked by hand, and combined is the sum of the accounts', async () => {
  const { boxes } = await start(), b = boxes();
  assert.deepEqual(['gross', 'refunds', 'fees', 'shipping', 'cogs', 'other', 'net'].map(b.air), [154, 54, 20.41, 11.13, 40, 12.5, 15.96]);
  assert.deepEqual(['gross', 'refunds', 'fees', 'shipping', 'cogs', 'other', 'net'].map(b.drop), [80, 0, 11, 0, 30, 0, 39]);
  for (const l of b.s.lines) assert.equal(Math.round(l.total * 100), Object.values(l.byAccount).reduce((a, v) => a + Math.round(v * 100), 0), l.key);
  assert.equal(b.all('net'), 54.96);
});

test('the year filter: last year stays out, all years adds up', async () => {
  const { app, boxes } = await start();
  assert.equal(boxes(THIS - 1).all('gross'), 30);
  assert.equal(boxes('all').all('gross'), 154 + 80 + 30);
  app.run('renderTaxes()');
  assert.match(app.el('owedBanner').innerHTML, /\$15\.9[67]/, 'the cards below use the same year');
  app.set({ tx_year: 'all' }); app.run('renderTaxes()');
  assert.equal(app.el('k1099Section').style.display, 'none');
  assert.equal(app.el('taxQuartersSection').style.display, 'none');
});

test('a shared expense is split to the cent and counted once', async () => {
  const { app, cloud, air, drop, boxes } = await start();
  app.run("toggleSplit('e', true)");
  app.set({ e_name: 'Software', e_amount: 10.01, e_date: day('05-01'), e_cat: 'Software' });
  app.set({ [`e_pct_${air}`]: 33 }); app.run(`editSplit('e','${air}')`);
  assert.equal(String(app.el(`e_pct_${drop}`).value), '67', 'the other account gets the rest');
  app.run('addExpense()');
  const e = app.json('expenses')[0];
  assert.deepEqual(e.split, { [drop]: 67, [air]: 33 }); assert.equal(e.accountId, drop);
  const b = boxes();
  assert.equal(b.air('other'), 12.5 + 3.3); assert.equal(b.drop('other'), 6.71); assert.equal(b.all('other'), 22.51);

  // The same on every other page, in every view.
  const spent = view => { app.view(view); return app.json('viewData().expenses.map(e=>e.amount)').reduce((a, v) => a + v, 0); };
  assert.equal(+(spent('AirPods') + spent('Dropshipping')).toFixed(2), +spent('All').toFixed(2));
  app.view('AirPods'); app.run('renderExpenses()');
  assert.match(app.el('expBody').innerHTML, /-\$3\.30[\s\S]*of \$10\.01/);
  assert.equal((await app.sync()).ok, true);
  assert.deepEqual([...cloud.tables.expenses.values()].find(r => r.id === e.id).data.split, e.split);
  assert.equal(app.run(`accountInUse('${drop}')`), true, 'an account in a split can\'t be removed');
});

test('shares that don\'t add up to 100% are refused', async () => {
  const { app, air, drop } = await start();
  app.run("toggleSplit('e', true)");
  app.set({ e_name: 'X', e_amount: 5 });
  app.run(`splitDraft.e={'${air}':50,'${drop}':40}; addExpense()`);
  assert.match(app.alerts.at(-1), /add up to 90%/);
  assert.equal(app.json('expenses').length, 1);
});

test('thirds and tiny amounts never lose a cent', async () => {
  const { app } = await start();
  const ids = ['a', 'b', 'c'];
  for (const amount of [0.01, 0.02, 10, 99.99, 1234.56]) {
    const parts = app.json(`FL.expenseShares({amount:${amount},accountId:'a',split:{a:33.33,b:33.33,c:33.34}}, ${JSON.stringify(ids)}, 'a')`);
    assert.equal(parts.reduce((a, p) => a + Math.round(p.amount * 100), 0), Math.round(amount * 100));
    assert.ok(parts.every(p => p.amount >= 0));
  }
});

test('a transfer between own accounts is no income anywhere, but stays in the history', async () => {
  const { app, drop, boxes } = await start();
  const before = JSON.stringify(boxes().s.lines), forms = () => app.json(`computeTaxForms(${THIS}, loadTaxFormSettings()).val.C31`), c31 = forms();
  app.run(`pickAccount('f_account','${drop}')`);
  app.set({ f_title: 'Moved stock', f_date: day('06-01'), f_platform: 'eBay', f_sold: 500, f_cogs: 100 });
  app.el('f_transfer').checked = true;
  app.run('submitSale()');
  assert.equal(app.json('sales')[0].transfer, true);
  assert.equal(JSON.stringify(boxes().s.lines), before); assert.equal(boxes().s.transfers, 1);
  assert.equal(forms(), c31, 'tax forms');
  app.view('All');
  for (const f of ['renderDashboard', 'renderSavings', 'renderAnalytics', 'renderTaxes', 'renderHistory']) app.run(f + '()');
  assert.doesNotMatch(app.el('statsGrid').innerHTML, /[56]\d\d\.\d\d/);
  assert.match(app.el('histBody').innerHTML, /Moved stock[\s\S]*Transfer, not counted/);
  assert.equal(app.el('f_transfer').checked, false, 'off again for the next sale');
});

test('1099-K: entered per account, compared on eBay\'s basis', async () => {
  const { app, cloud, air, drop, boxes } = await start();
  app.run(`sales.unshift(${JSON.stringify([
    { ...sale(6, day('07-01'), { sold: 40, platform: 'Facebook Marketplace' }), accountId: air },
    { ...sale(7, day('07-02'), { sold: 25, refund: 25, refundReason: 'Canceled on eBay' }), accountId: air },
  ]).slice(1, -1)})`);
  assert.equal(boxes().s.onForm[air], 100 + 50, 'no sales tax (also on a full refund), no canceled orders, no other sites');
  app.run('renderTaxes()');
  await app.run(`save1099('${air}',${THIS},'150')`); await app.run(`save1099('${drop}',${THIS},'95.5')`);
  assert.match(app.el('k_msg_' + air).textContent, /Matches/);
  assert.match(app.el('k_msg_' + drop).textContent, /\$15\.50 more than your records/);
  assert.deepEqual(cloud.rows.tax_1099k, [{ account_id: air, tax_year: THIS, gross: 150 }, { account_id: drop, tax_year: THIS, gross: 95.5 }]);

  app.set({ tx_scope: 'all' }); app.run('exportTaxSummary()');
  const csv = app.downloads.at(-1).text.split('\n');
  assert.equal(csv[0], `"Year ${THIS}","AirPods","Dropshipping","Combined"`);
  assert.ok(csv.includes('"Refunds",-79.00,0.00,-79.00'));
  assert.ok(csv.includes('"1099-K gross amount (from the form)",150.00,95.50,245.50'));
  assert.match(csv.at(-1), /not tax advice/);
  app.set({ tx_scope: drop }); app.run('exportTaxSummary()');
  assert.equal(app.downloads.at(-1).text.split('\n')[0], `"Year ${THIS}","Dropshipping"`);
  assert.match(app.downloads.at(-1).name, /dropshipping/);

  const again = await openApp({ cloud, storage: app.storage });
  assert.equal(again.json('forms1099').length, 2, 'loaded on the next visit');
  again.run('renderTaxes()');
  await again.run(`save1099('${air}',${THIS},'')`);
  assert.equal(cloud.rows.tax_1099k.length, 1, 'clearing the box removes it');
});

test('before the table exists the app still opens, and says why the amount was not saved', async () => {
  const { app, cloud, air } = await start();
  delete cloud.rows.tax_1099k;
  await app.run('load1099()'); app.run('renderTaxes()');
  await app.run(`save1099('${air}',${THIS},'5')`);
  assert.match(app.toasts.at(-1), /needs the database upgrade/);
});

test('a backup keeps splits and 1099-K amounts under the right account', async () => {
  const { app, air, drop } = await start();
  app.run(`expenses[0].split={'${air}':50,'${drop}':50}; forms1099=[{accountId:'${drop}',year:${THIS},gross:9}]; exportBackup()`);
  const saved = JSON.parse(app.downloads.at(-1).text);
  const other = await openApp({ cloud: makeCloud(null) });
  other.run(`accounts[0].id='x-air'; accounts[1].id='x-drop'; importData=${JSON.stringify(saved)}; confirmImport()`);
  assert.deepEqual(other.json('expenses[0].split'), { 'x-air': 50, 'x-drop': 50 });
  assert.equal(other.json('forms1099')[0].accountId, 'x-drop');
});

test('today is the day where you are, also late in the evening', async () => {
  const { app } = await start();
  const now = new Date(), pad = n => String(n).padStart(2, '0');
  assert.equal(app.run('today()'), `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
});
