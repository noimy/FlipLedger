/**
 * Bookkeeping summary per eBay account, and the 1099-K check. No page access in here.
 * Money is added up in full and rounded once per box, and the combined column is the sum of
 * the boxes, so every row and column adds up on paper.
 */
(function (root) {
  'use strict';
  const FL = root.FL;
  const num = v => +v || 0;
  const cents = v => Math.round(num(v) * 100 + (num(v) >= 0 ? 1e-6 : -1e-6));
  const yearOf = r => String(r.date || '').slice(0, 4);

  const LINES = [
    { key: 'gross', label: 'Gross sales (without sales tax)' },
    { key: 'refunds', label: 'Refunds', minus: true },
    { key: 'fees', label: 'eBay fees (transaction, ads, other)', minus: true },
    { key: 'shipping', label: 'Shipping labels', minus: true },
    { key: 'cogs', label: 'Cost of goods sold', minus: true },
    { key: 'other', label: 'Other expenses', minus: true },
    { key: 'net', label: 'Net profit' },
  ];

  const inYear = (records, year) => (year === 'all' ? records : records.filter(r => yearOf(r) === String(year)));

  /** Years with any sale or expense, newest first. */
  function years(sales, expenses) {
    return [...new Set([...sales, ...expenses].map(yearOf).filter(y => /^\d{4}$/.test(y)))].map(Number).sort((a, b) => b - a);
  }

  // What eBay puts on a 1099-K: eBay sales before fees and refunds, without sales tax and without
  // canceled orders. On a full refund the sale's own tax box is 0, so use the tax eBay reported.
  function onForm(s) {
    return /^eBay/.test(s.platform || '') && s.refundReason !== 'Canceled on eBay'
      ? num(s.sold) - Math.max(num(s.salestax), num(s.ebayTax)) : 0;
  }

  /** { lines:[{ key, label, minus, byAccount:{ id: dollars }, total }], onForm:{ id: dollars }, count:{ id: n }, transfers } */
  function summary({ sales, expenses, accounts, year }) {
    const ids = accounts.map(a => a.id), main = FL.defaultAccount(accounts)?.id;
    const box = () => Object.fromEntries(ids.map(id => [id, 0]));
    const sums = Object.fromEntries(LINES.map(l => [l.key, box()])), form = box(), count = box();
    const yearSales = inYear(sales, year), counted = FL.countedSales(yearSales);
    for (const s of counted) {
      const id = s.accountId in count ? s.accountId : main;
      count[id]++;
      sums.gross[id] += num(s.sold) - num(s.salestax);
      sums.refunds[id] += num(s.refund);
      sums.fees[id] += num(s.txfee) + num(s.adfee) + num(s.otherfee);
      sums.shipping[id] += num(s.shipping);
      sums.cogs[id] += num(s.cogs);
      form[id] += onForm(s);
    }
    for (const e of inYear(expenses, year)) for (const p of FL.expenseShares(e, ids, main)) sums.other[p.accountId] += p.amount;

    for (const id of ids) {
      let net = 0;
      for (const l of LINES) {
        if (l.key === 'net') { sums.net[id] = net / 100; break; }
        const c = cents(sums[l.key][id]);
        sums[l.key][id] = c / 100;
        net += l.minus ? -c : c;
      }
      form[id] = cents(form[id]) / 100;
    }
    const total = by => ids.reduce((a, id) => a + cents(by[id]), 0) / 100;
    return { lines: LINES.map(l => ({ ...l, byAccount: sums[l.key], total: total(sums[l.key]) })), onForm: form, count, transfers: yearSales.length - counted.length };
  }

  /** One 1099-K against the records. amount: box 1a, or null while it hasn't been entered. */
  function check1099(recorded, amount) {
    if (amount === null || amount === undefined || amount === '') return { status: 'none', diff: 0, text: '' };
    const diff = (cents(amount) - cents(recorded)) / 100, by = '$' + Math.abs(diff).toFixed(2);
    if (Math.abs(diff) < 1) return { status: 'match', diff, text: 'Matches your records.' };
    return diff > 0
      ? { status: 'higher', diff, text: `The form shows ${by} more than your records. Look for eBay sales missing in FlipLedger.` }
      : { status: 'lower', diff, text: `Your records show ${by} more than the form. Look for sales logged twice, orders that were canceled, or sales near New Year.` };
  }

  /** CSV of the summary. only: one account id, or null for every account plus the combined column. */
  function csv({ summary: sum, accounts, year, forms, only }) {
    const cols = only ? accounts.filter(a => a.id === only) : accounts;
    const text = v => { const s = String(v); return '"' + (/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'; };
    const money = v => (v === null || v === undefined ? '' : (+v).toFixed(2));
    const line = (label, by, total, sign = 1) => [text(label), ...cols.map(a => money(by[a.id] == null ? null : sign * by[a.id])), ...(only ? [] : [money(total == null ? null : sign * total)])].join(',');
    const add = by => { const v = cols.map(a => by[a.id]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + cents(b), 0) / 100 : null; };
    const rows = [[text(year === 'all' ? 'All years' : 'Year ' + year), ...cols.map(a => text(a.name)), ...(only ? [] : [text('Combined')])].join(',')];
    for (const l of sum.lines) rows.push(line(l.label, l.byAccount, l.total, l.minus ? -1 : 1));
    if (year !== 'all') {
      const diff = Object.fromEntries(cols.filter(a => forms[a.id] != null).map(a => [a.id, check1099(sum.onForm[a.id], forms[a.id]).diff]));
      rows.push(line('1099-K gross amount (from the form)', forms, add(forms)));
      rows.push(line('Recorded eBay sales to compare with the form', sum.onForm, add(sum.onForm)));
      rows.push(line('Difference (form minus records)', diff, add(diff)));
    }
    rows.push(text('Bookkeeping summary, not tax advice. Sales count on the day they sold.'));
    return rows.join('\n');
  }

  root.FLTax = { LINES, years, inYear, summary, check1099, csv };
})(globalThis);
