/**
 * Profit on one eBay sale: fees, break-even, the lowest price that still pays, undercutting.
 * No page access in here, so test/ can run it on its own. The app uses it as FLProfit.
 * extension/profit-core.js must stay an exact copy of this file (a test checks it).
 *
 * Amounts in and out are dollars, percentages are 13.6 for 13.6%. Missing, negative or unreadable
 * numbers count as 0. Inside, everything is whole cents, rounded the way eBay bills it.
 */
(function (root) {
  'use strict';

  // ebay.com help, "Selling fees", most categories without a Store (checked Dec 2026). The percentage and
  // the $10 limit both go by what the buyer pays in total: item, shipping and sales tax.
  // Not covered: some categories cost more or less, and the part of a sale over $7,500 costs less.
  const DEFAULT_FEES = Object.freeze({ pct: 13.6, perOrderLow: 0.30, perOrderHigh: 0.40, lowUpTo: 10 });

  const isNum = v => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(+v) && +v >= 0;
  const num = v => (isNum(v) ? +v : 0);
  const whole = n => Math.round(n + 1e-9);   // 26.5 can arrive as 26.4999999
  const cents = v => whole(num(v) * 100);
  const twoPlaces = n => Math.round(n * 100) / 100 || 0;

  function read(o) {
    const fees = { ...DEFAULT_FEES };   // an unreadable fee keeps the normal one: counting it as 0 would invent profit
    for (const k of Object.keys(fees)) if (isNum(o.fees?.[k])) fees[k] = +o.fees[k];
    const cost = cents(o.cost);
    return {
      cost, shipIn: cents(o.shippingCharged), shipOut: cents(o.shippingCost), other: cents(o.otherCost),
      tax: num(o.salesTaxPct) / 100, pct: fees.pct / 100, ad: num(o.adPct) / 100,
      low: cents(fees.perOrderLow), high: cents(fees.perOrderHigh), cutoff: cents(fees.lowUpTo),
      returns: Math.min(num(o.returnRatePct), 100) / 100,
      returnLoss: isNum(o.returnLoss) ? cents(o.returnLoss) : null,
      minProfit: Math.max(cents(o.minProfit), cost * num(o.minRoiPct) / 100), minMargin: num(o.minMarginPct) / 100,
    };
  }

  // On a refund eBay gives back the percentage fee and the ad fee. The per-order fee only comes back when the
  // buyer simply changed their mind, so it counts as lost, together with the shipping already paid.
  const lossPerReturn = (c, perOrder) => c.returnLoss ?? c.shipOut + perOrder;

  function sale(c, price) {
    const revenue = price + c.shipIn;
    const total = revenue + whole(revenue * c.tax);
    const perOrder = total === 0 ? 0 : total <= c.cutoff ? c.low : c.high;
    const fee = whole(total * c.pct), ad = whole(total * c.ad);
    const reserve = whole(c.returns * lossPerReturn(c, perOrder));
    return { revenue, fee, perOrder, ad, reserve, profit: revenue - fee - perOrder - ad - reserve - c.cost - c.shipOut - c.other };
  }
  const meets = (c, s) => s.profit >= c.minProfit - 1e-6 && s.profit >= s.revenue * c.minMargin - 1e-6;

  /** Lowest price in cents that meets the minimums. null when the percentages leave nothing to earn. */
  function lowestPrice(c) {
    const keep = 1 - (1 + c.tax) * (c.pct + c.ad);   // what is left of every extra dollar
    const spare = keep - c.minMargin;
    if (spare < 0.001) return null;
    const fixed = perOrder => c.cost + c.shipOut + c.other + perOrder + c.returns * lossPerReturn(c, perOrder);
    const about = perOrder => Math.max((fixed(perOrder) + c.minProfit) / keep, fixed(perOrder) / spare) - c.shipIn;
    // The formula is off by up to 2 cents of rounding, and the per-order fee jumps at the cutoff:
    // so try every cent between the most hopeful answer and the most careful one.
    const from = Math.max(1, Math.floor(about(Math.min(c.low, c.high)) - 3 / spare));
    const to = Math.max(1, Math.ceil(about(Math.max(c.low, c.high)) + 3 / spare));
    for (let p = from; p <= to; p++) if (meets(c, sale(c, p))) return p;
    return null;
  }
  const dollars = c => (c === null ? null : c / 100);

  /**
   * revenue = price + shipping charged (sales tax goes to the state, but eBay's fees are taken on it too).
   * ebayFee is the percentage part, feesTotal = ebayFee + perOrderFee + adFee,
   * costTotal = cost + shippingCost + otherCost, profit = revenue - feesTotal - returnsReserve - costTotal.
   */
  function quote(input = {}) {
    const c = read(input || {}), s = sale(c, cents(input?.price));
    return {
      revenue: s.revenue / 100, ebayFee: s.fee / 100, perOrderFee: s.perOrder / 100, adFee: s.ad / 100,
      feesTotal: (s.fee + s.perOrder + s.ad) / 100, returnsReserve: s.reserve / 100,
      costTotal: (c.cost + c.shipOut + c.other) / 100, profit: s.profit / 100,
      marginPct: s.revenue ? twoPlaces(s.profit / s.revenue * 100) : 0,
      roiPct: c.cost ? twoPlaces(s.profit / c.cost * 100) : null,
      breakEvenPrice: dollars(lowestPrice({ ...c, minProfit: 0, minMargin: 0 })),
    };
  }

  const priceFor = (input = {}) => dollars(lowestPrice(read(input || {})));

  /**
   * lowest = the cheapest competitor including shipping. target, floor and suggested are item prices for
   * the listing itself, so the shipping it charges is already taken off.
   */
  function undercut(input = {}) {
    input = input || {};
    const c = read(input), floor = lowestPrice(c);
    const totals = (Array.isArray(input.competitors) ? input.competitors : [])
      .filter(x => cents(x?.price) > 0).map(x => cents(x.price) + cents(x.shipping));   // a missing price is not a price of $0
    const none = note => ({ lowest: null, target: null, floor: dollars(floor), suggested: null, atFloor: false, quote: null, note });
    if (!totals.length) return none('No competitor prices to compare with yet.');

    const lowest = totals.reduce((a, b) => Math.min(a, b));
    const target = lowest - cents(input.by ?? 0.01) - c.shipIn;
    if (floor === null) {
      return { ...none('No price reaches your minimum with these costs and fees.'), lowest: lowest / 100, target: target / 100 };
    }
    // Just above the $10 limit the higher per-order fee can put a price under the minimum again: go down to one that pays.
    let suggested = Math.max(target, floor);
    while (suggested > floor && !meets(c, sale(c, suggested))) suggested--;

    const under = lowest - (suggested + c.shipIn);
    const note = under < 0 ? 'Lowest competitor is under your minimum, so this stays at your floor.'
      : target < floor ? 'Going lower would break your minimum, so this stays at your floor.'
      : under === 0 ? 'Same as the lowest active price, shipping included.'
      : `$${(under / 100).toFixed(2)} under the lowest active price, shipping included.`;
    return {
      lowest: lowest / 100, target: target / 100, floor: floor / 100, suggested: suggested / 100,
      atFloor: suggested === floor, quote: quote({ ...input, price: suggested / 100 }), note,
    };
  }

  /** The most the item may cost when it sells at input.price and still meets the minimums. 0: nothing works. null: no price yet. */
  function maxCost(input = {}) {
    const c = read({ ...input, cost: 0 }), price = cents(input?.price);
    if (!price) return null;
    const s = sale(c, price), left = s.profit - Math.max(c.minProfit, s.revenue * c.minMargin);
    return Math.max(0, Math.floor(Math.min(left, s.profit / (1 + num(input.minRoiPct) / 100)) + 1e-6)) / 100;
  }

  root.FLProfit = { DEFAULT_FEES, quote, priceFor, undercut, maxCost };
})(globalThis);
