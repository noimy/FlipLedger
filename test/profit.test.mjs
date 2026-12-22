// Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../public/profit-core.js', import.meta.url), 'utf8'), ctx);
const { DEFAULT_FEES, priceFor } = ctx.FLProfit;
const quote = o => ({ ...ctx.FLProfit.quote(o) });
const undercut = o => { const r = { ...ctx.FLProfit.undercut(o) }; if (r.quote) r.quote = { ...r.quote }; return r; };
const c = n => Math.round(n * 100);   // dollars to cents, to compare without float noise

test('worked by hand: a plain sale, and one with everything on it', () => {
  assert.deepEqual({ ...DEFAULT_FEES }, { pct: 13.6, perOrderLow: 0.3, perOrderHigh: 0.4, lowUpTo: 10 });
  assert.deepEqual(quote({ price: 25, cost: 10, shippingCost: 4 }), {
    revenue: 25, ebayFee: 3.4, perOrderFee: 0.4, adFee: 0, feesTotal: 3.8, returnsReserve: 0, costTotal: 14,
    profit: 7.2, marginPct: 28.8, roiPct: 72, breakEvenPrice: 16.67,
  });
  // Buyer pays 45 + 3.60 tax = 48.60. Fee 6.61, ad 2.43, one return costs 6.50 + 0.40, 4% of that is 0.28.
  const full = { price: 40, shippingCharged: 5, salesTaxPct: 8, cost: 15, shippingCost: 6.5, adPct: 5, otherCost: 1, returnRatePct: 4 };
  const q = quote(full);
  assert.deepEqual([q.revenue, q.ebayFee, q.perOrderFee, q.adFee, q.feesTotal, q.returnsReserve, q.costTotal, q.profit, q.marginPct, q.roiPct],
    [45, 6.61, 0.4, 2.43, 9.44, 0.28, 22.5, 12.78, 28.4, 85.2]);
  assert.equal(quote({ ...full, returnLoss: 10 }).profit, 12.66);
  assert.equal(quote({ ...full, returnLoss: 0 }).returnsReserve, 0);
  assert.equal(quote({ price: 100, fees: { pct: 8, perOrderLow: 0, perOrderHigh: 0 } }).profit, 92, 'other fees can be passed in');
});

test('the per-order fee goes from $0.30 to $0.40 above $10, counted on the buyer\'s total', () => {
  assert.equal(quote({ price: 10 }).perOrderFee, 0.3);
  assert.equal(quote({ price: 10.01 }).perOrderFee, 0.4);
  assert.equal(quote({ price: 7, shippingCharged: 3.01 }).perOrderFee, 0.4);
  assert.equal(quote({ price: 9.5, salesTaxPct: 8 }).perOrderFee, 0.4, 'tax counts');
  // $10.00 leaves exactly 8.34 after fees, $10.01 only 8.25. One cent more cost jumps past the gap to $10.13.
  assert.equal(quote({ price: 10, cost: 8.34 }).profit, 0);
  assert.equal(quote({ price: 10.01, cost: 8.34 }).profit, -0.09);
  assert.equal(priceFor({ cost: 8.34 }), 10);
  assert.equal(priceFor({ cost: 8.35 }), 10.13);
  assert.equal(quote({ price: 10.12, cost: 8.35 }).profit, -0.01);
});

test('minimums: profit, margin and return on cost, or null when no price can do it', () => {
  // 24.40 / 0.864 = 28.24; margin: 14.40 / (0.864 - 0.20) = 21.69; return: 10 x 50% = 5 profit, 19.40 / 0.864 = 22.45
  assert.equal(priceFor({ cost: 10, shippingCost: 4, minProfit: 10 }), 28.24);
  assert.equal(priceFor({ cost: 10, shippingCost: 4, minMarginPct: 20 }), 21.69);
  assert.equal(priceFor({ cost: 10, shippingCost: 4, minRoiPct: 50 }), 22.45);
  assert.equal(priceFor({ cost: 10, shippingCost: 4, minProfit: 10, minMarginPct: 20, minRoiPct: 50 }), 28.24, 'the strictest wins');
  assert.equal(priceFor({ cost: 10, minMarginPct: 87 }), null);
  assert.equal(quote({ price: 20, cost: 10, adPct: 90 }).breakEvenPrice, null);
});

test('zero cost and junk input never crash and never invent profit', () => {
  const free = quote({ price: 20 });
  assert.equal(free.roiPct, null); assert.equal(free.profit, 16.88); assert.equal(free.breakEvenPrice, 0.35);
  const same = quote({ price: '20', cost: ' 5 ', shippingCost: '' });
  assert.equal(same.profit, 11.88, 'text from a form works');
  const junk = { price: 20, cost: 'abc', shippingCost: NaN, adPct: -5, otherCost: null, salesTaxPct: Infinity, returnRatePct: {}, returnLoss: 'x', shippingCharged: [3] };
  assert.deepEqual(quote({ ...junk, fees: { pct: 'x', perOrderHigh: null } }), free, 'junk counts as 0, junk fees keep the normal fee');
  for (const nothing of [undefined, null, {}]) {
    const q = quote(nothing);
    assert.equal(q.profit, 0); assert.equal(q.marginPct, 0); assert.equal(priceFor(nothing), 0.35);
    assert.equal(undercut(nothing).suggested, null);
  }
});

test('undercut compares price + shipping and stops at the floor', () => {
  const costs = { cost: 10, shippingCost: 4, minProfit: 3 };   // floor: 17.40 / 0.864 = 20.14
  const r = undercut({ ...costs, competitors: [{ price: 28, shipping: 5 }, { price: 31 }, { price: 25, shipping: 9.99 }] });
  assert.deepEqual([r.lowest, r.target, r.floor, r.suggested, r.atFloor], [31, 30.99, 20.14, 30.99, false]);
  assert.equal(r.note, '$0.01 under the lowest active price, shipping included.');
  assert.deepEqual(r.quote, quote({ ...costs, price: 30.99 }));
  assert.equal(undercut({ ...costs, shippingCharged: 5, by: 1, competitors: [{ price: 31 }] }).suggested, 25, 'own shipping is part of the comparison');

  const low = undercut({ ...costs, competitors: [{ price: 15 }] });
  assert.deepEqual([low.suggested, low.atFloor, low.target], [20.14, true, 14.99]);
  assert.equal(low.note, 'Lowest competitor is under your minimum, so this stays at your floor.');
  assert.match(undercut({ ...costs, competitors: [{ price: 20.14 }] }).note, /^Going lower would break your minimum/);

  const none = undercut({ ...costs, competitors: [{ price: 0 }, { price: 'n/a', shipping: 4 }, null] });
  assert.deepEqual([none.lowest, none.suggested, none.floor], [null, null, 20.14], 'a competitor without a price is ignored, not $0');
  const never = undercut({ ...costs, minMarginPct: 90, competitors: [{ price: 50 }] });
  assert.deepEqual([never.lowest, never.floor, never.suggested, never.quote], [50, null, null, null]);

  // $10.05 is above the floor of $10.00 but loses money because of the higher per-order fee.
  const gap = undercut({ cost: 8.34, competitors: [{ price: 10.06 }] });
  assert.deepEqual([gap.suggested, gap.quote.profit], [10, 0]);
  for (const x of [r, low, none, never, gap]) assert.doesNotMatch(x.note, /sold/i);
});

test('5,000 random sales: the sums add up, prices are right to the cent, never below the floor', () => {
  let seed = 20261221;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const upTo = (max, step = 0.01) => Math.round(rnd() * max / step) * step;
  const maybe = f => (rnd() < 0.5 ? f() : 0);
  const pays = (o, price) => {
    const q = quote({ ...o, price });
    return c(q.profit) >= c(o.minProfit) && q.profit >= q.revenue * o.minMarginPct / 100 - 1e-7 && q.profit >= o.cost * o.minRoiPct / 100 - 1e-7;
  };
  let impossible = 0, atFloor = 0, near10 = 0;
  for (let i = 0; i < 5000; i++) {
    const max = i % 2 ? 9 : 400;   // half of them cheap, so many land around the $10 limit
    const o = {
      cost: c(upTo(max)) / 100, shippingCost: c(maybe(() => upTo(max / 4))) / 100, shippingCharged: c(maybe(() => upTo(max / 3))) / 100,
      otherCost: c(maybe(() => upTo(2))) / 100, salesTaxPct: maybe(() => upTo(10.25, 0.25)), adPct: maybe(() => upTo(40, 0.5)), returnRatePct: maybe(() => upTo(30, 1)),
      minProfit: 0, minMarginPct: 0, minRoiPct: 0,
    };
    if (rnd() < 0.3) o.returnLoss = c(upTo(max)) / 100;

    const price = c(upTo(max * 2)) / 100, q = quote({ ...o, price }), total = q.revenue + Math.round(q.revenue * o.salesTaxPct + 1e-7) / 100;
    assert.equal(c(q.revenue), c(price) + c(o.shippingCharged));
    assert.ok(Math.abs(q.ebayFee - total * 0.136) < 0.00501 && Math.abs(q.adFee - total * o.adPct / 100) < 0.00501, 'fees on the buyer\'s total');
    assert.equal(c(q.perOrderFee), c(total) === 0 ? 0 : c(total) <= 1000 ? 30 : 40);
    assert.equal(c(q.profit), c(q.revenue) - c(q.ebayFee) - c(q.perOrderFee) - c(q.adFee) - c(q.returnsReserve) - c(o.cost) - c(o.shippingCost) - c(o.otherCost));

    const even = q.breakEvenPrice;
    assert.ok(even >= 0.01 && pays(o, even), `break-even loses money: ${JSON.stringify(o)}`);
    if (even > 0.01) assert.ok(!pays(o, even - 0.01), `break-even is too high: ${JSON.stringify(o)}`);

    Object.assign(o, { minProfit: c(maybe(() => upTo(max / 3))) / 100, minMarginPct: maybe(() => upTo(70, 1)), minRoiPct: maybe(() => upTo(150, 5)) });
    const floor = priceFor(o), spare = 1 - (1 + o.salesTaxPct / 100) * (0.136 + o.adPct / 100) - o.minMarginPct / 100;
    if (Math.abs(spare - 0.001) > 1e-9) assert.equal(floor === null, spare < 0.001, JSON.stringify(o));
    const competitors = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => ({ price: c(0.01 + upTo(max * 2)) / 100, shipping: c(maybe(() => upTo(8))) / 100 }));
    const u = undercut({ ...o, competitors });
    assert.equal(c(u.lowest), Math.min(...competitors.map(x => c(x.price) + c(x.shipping))));
    if (floor === null) { impossible++; assert.equal(u.suggested, null); continue; }

    assert.ok(pays(o, floor), `floor misses the minimum: ${JSON.stringify(o)}`);
    if (floor > 0.01) assert.ok(!pays(o, floor - 0.01), `floor is too high: ${JSON.stringify(o)}`);
    if (i % 50 === 1 && floor < 15) for (let p = 1; p < c(floor); p++) assert.ok(!pays(o, p / 100), `${p / 100} is cheaper than the floor ${floor}: ${JSON.stringify(o)}`);
    if (Math.abs(floor + o.shippingCharged - 10) < 0.5) near10++;

    assert.equal(u.floor, floor);
    assert.ok(u.suggested >= floor && pays(o, u.suggested), `suggested a price that misses the minimum: ${JSON.stringify(o)}`);
    if (u.suggested > floor) assert.ok(c(u.suggested) + c(o.shippingCharged) < c(u.lowest), 'above the floor it is really cheaper');
    if (u.atFloor) atFloor++;
  }
  assert.ok(impossible > 50 && atFloor > 500 && near10 > 50, `the loop has to reach the hard cases: ${impossible}, ${atFloor}, ${near10}`);
});

test('the most to pay: one cent more would miss the minimum', () => {
  const { maxCost, quote } = ctx.FLProfit;
  for (let price = 6; price < 120; price += 1.37) for (const more of [{ minProfit: 5 }, { minProfit: 3, shippingCost: 4.5, adPct: 5, salesTaxPct: 8 }, { minProfit: 2, minRoiPct: 30 }, { minMarginPct: 20 }]) {
    const o = { ...more, price: Math.round(price * 100) / 100 }, most = maxCost(o);
    const ok = cost => { const q = quote({ ...o, cost }); return q.profit >= (more.minProfit || 0) - 1e-6 && q.profit >= cost * (more.minRoiPct || 0) / 100 - 0.006 && q.profit >= q.revenue * (more.minMarginPct || 0) / 100 - 1e-6; };
    if (most > 0) assert.ok(ok(most), `${JSON.stringify(o)} at ${most}`);
    assert.ok(!ok(most + 0.02), `${JSON.stringify(o)} at ${most} + 0.02`);
  }
  assert.equal(maxCost({ price: 37.99, salesTaxPct: 8, minProfit: 5 }), 27.01); assert.equal(maxCost({ price: 3, minProfit: 5 }), 0); assert.equal(maxCost({}), null); assert.equal(maxCost(), null);
});
