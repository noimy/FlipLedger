/**
 * FlipLedger core: eBay accounts, filtering, and working out what to save.
 * No page access in here, so test/ can run it on its own. The app uses it as FL.
 *
 * State = { accounts, sales, expenses, inventory, deposits, invLog }.
 * Every record except tax deposits has an accountId (deposits are one pot for the person).
 */
(function (root) {
  'use strict';

  const ALL = 'all';
  const RECORDS = ['sales', 'expenses', 'inventory', 'deposits', 'invLog'];
  const PER_ACCOUNT = ['sales', 'expenses', 'inventory', 'invLog'];
  const COLORS = ['#3d8c6e', '#4a74a8', '#8a6aac', '#a89050', '#b05c5c', '#3f8f9c', '#b8763f', '#727a88'];
  const STARTING_ACCOUNTS = [{ name: 'AirPods', color: COLORS[0] }, { name: 'Dropshipping', color: COLORS[1] }];

  const emptyState = () => ({ accounts: [], sales: [], expenses: [], inventory: [], deposits: [], invLog: [] });
  const hasRecords = st => RECORDS.some(t => st[t].length > 0);

  // ── Accounts ────────────────────────────────────────────────
  function startingAccounts(newId) {
    return STARTING_ACCOUNTS.map((a, i) => ({ id: newId(), name: a.name, color: a.color, sort: i, isDefault: i === 0 }));
  }
  const defaultAccount = accounts => accounts.find(a => a.isDefault) || accounts[0] || null;

  /** Problem with a list of accounts the user is about to save, or null if it's fine. */
  function accountProblem(accounts) {
    const seen = new Set();
    for (const a of accounts) {
      const name = String(a.name || '').trim();
      if (!name) return 'Every account needs a name.';
      if (name.length > 40) return `"${name.slice(0, 20)}…" is too long. Use 40 characters or fewer.`;
      if (name.toLowerCase() === ALL) return '"All" is already used for the combined view. Pick another name.';
      if (seen.has(name.toLowerCase())) return `Two accounts are called "${name}". Give each one its own name.`;
      seen.add(name.toLowerCase());
    }
    return null;
  }

  /** The records the current view shows. */
  function filterByAccount(records, active) {
    return active === ALL ? records : records.filter(r => r.accountId === active);
  }

  /** Moving stock or money between your own accounts is not income, so it stays out of every total. */
  const countedSales = sales => sales.filter(s => !s.transfer);

  /**
   * Who pays for an expense: [{ accountId, amount }], adding up to the expense to the cent.
   * split = { accountId: percent }. A share of an account that no longer exists goes to the expense's own account.
   */
  function expenseShares(e, accountIds, main) {
    const own = accountIds.includes(e.accountId) ? e.accountId : main, by = new Map();
    for (const [id, pct] of Object.entries(e.split || {})) {
      const to = accountIds.includes(id) ? id : own;
      if (+pct > 0) by.set(to, (by.get(to) || 0) + +pct);
    }
    if (!by.size) return [{ accountId: own, amount: +e.amount || 0 }];
    const parts = [...by], all = parts.reduce((a, [, p]) => a + p, 0), total = Math.round((+e.amount || 0) * 100);
    let left = total;
    return parts.map(([accountId, pct], i) => {
      const c = i === parts.length - 1 ? left : Math.round(total * pct / all);
      left -= c;
      return { accountId, amount: c / 100 };
    });
  }

  /** The expenses one account pays for. A shared one shows that account's part, with the whole amount in fullAmount. */
  function expensesIn(expenses, active, accounts) {
    if (active === ALL) return expenses;
    const ids = accounts.map(a => a.id), main = defaultAccount(accounts)?.id;
    return expenses.flatMap(e => {
      if (!e.split) return e.accountId === active ? [e] : [];
      const mine = expenseShares(e, ids, main).find(p => p.accountId === active);
      return mine ? [{ ...e, amount: mine.amount, fullAmount: +e.amount || 0 }] : [];
    });
  }

  /** Problem with a split the user typed in, or null if it's fine. */
  function splitProblem(split) {
    const pcts = Object.values(split).map(Number);
    if (pcts.some(p => !(p >= 0 && p <= 100))) return 'Each share must be between 0 and 100%.';
    const sum = Math.round(pcts.reduce((a, p) => a + p, 0) * 100) / 100;
    return sum === 100 ? null : `The shares add up to ${sum}%. They must add up to 100%.`;
  }

  /** Old records have no account: they belong to the default one (AirPods). */
  function fillAccount(records, accountId) {
    return records.map(r => (r.accountId ? r : { ...r, accountId }));
  }

  // Several stock movements can share an id (same millisecond); n tells them apart.
  function numberLog(log) {
    const next = new Map();
    return log.map(l => {
      const n = next.get(l.id) || 0;
      next.set(l.id, n + 1);
      if ((l.n || 0) === n) return l;
      const copy = { ...l };
      if (n) copy.n = n; else delete copy.n;
      return copy;
    });
  }

  /** The old one-row copy (user_data) as a state, everything in the default account. */
  function fromOldCopy(row, accounts) {
    const main = defaultAccount(accounts)?.id;
    const arr = v => (Array.isArray(v) ? v : []);
    return {
      accounts,
      sales: fillAccount(arr(row?.sales), main),
      expenses: fillAccount(arr(row?.expenses), main),
      inventory: fillAccount(arr(row?.inventory), main),
      deposits: arr(row?.deposits),
      invLog: fillAccount(numberLog(arr(row?.invlog)), main),
    };
  }

  // ── Comparing records ───────────────────────────────────────
  // Postgres gives a record back with its keys in a different order, so compare a sorted form.
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(x => canon(x === undefined ? null : x)).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    }
    return JSON.stringify(v ?? null);
  }
  function fingerprint(record) {   // cyrb53
    const s = canon(record);
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '.' + s.length.toString(36);
  }
  const keyOf = (table, r) => (table === 'invLog' ? `${r.id}:${r.n || 0}` : String(r.id));

  /** Fingerprints of a state: what the cloud held the last time this device talked to it. */
  function snapshot(state) {
    const out = {};
    for (const t of ['accounts', ...RECORDS]) {
      out[t] = {};
      for (const r of state[t]) out[t][keyOf(t, r)] = fingerprint(r);
    }
    return out;
  }

  // ── Rows (database) ↔ records (app) ─────────────────────────
  function toRow(table, r) {
    if (table === 'accounts') return { id: r.id, name: r.name, color: r.color, sort: r.sort || 0 };
    const { accountId, ...data } = r;
    const row = { id: r.id, data };
    if (table !== 'deposits') row.account_id = accountId;
    if (table === 'invLog') { row.n = r.n || 0; delete data.n; }
    return row;
  }
  function fromRow(table, row) {
    if (table === 'accounts') return { id: row.id, name: row.name, color: row.color, sort: row.sort, isDefault: !!row.is_default };
    const r = { ...row.data };
    if (table !== 'deposits') r.accountId = row.account_id;
    if (table === 'invLog' && row.n) r.n = row.n;
    return r;
  }

  // Newest first, except the stock log. eBay-synced sales have ids ten times longer.
  const timeOf = id => (id >= 1e13 ? id / 10 : +id || 0);
  function sorted(table, records) {
    if (table === 'inventory') return [...records].sort((a, b) => a.id - b.id);
    if (table === 'invLog') return [...records].sort((a, b) => a.id - b.id || (a.n || 0) - (b.n || 0));
    return [...records].sort((a, b) => timeOf(b.id) - timeOf(a.id) || b.id - a.id);
  }

  function fromCloud(res) {
    const st = { accounts: (res.accounts || []).map(r => fromRow('accounts', r)) };
    for (const t of RECORDS) st[t] = sorted(t, (res[t] || []).map(r => fromRow(t, r)));
    return st;
  }

  // ── Saving ──────────────────────────────────────────────────
  /** What changed since the snapshot. Only these records are sent, so another device's work is left alone. */
  function changesSince(base, state) {
    const changes = {};
    let count = 0;
    for (const t of ['accounts', ...RECORDS]) {
      const before = base[t] || {}, now = new Set(), upsert = [], gone = [];
      for (const r of state[t]) {
        const k = keyOf(t, r);
        now.add(k);
        if (before[k] !== fingerprint(r)) upsert.push(toRow(t, r));
      }
      for (const k of Object.keys(before)) {
        if (now.has(k)) continue;
        if (t === 'invLog') { const [id, n] = k.split(':'); gone.push({ id: +id, n: +n }); }
        else gone.push(t === 'accounts' ? k : +k);
      }
      if (upsert.length || gone.length) changes[t] = { upsert, delete: gone };
      count += upsert.length + gone.length;
    }
    return { changes, count };
  }

  /**
   * Fresh cloud data with this device's unsent edits put back on top.
   * local = { state, base }, where base is what the cloud held when they last talked:
   * a record that differs from base was edited here, one missing from state was deleted here.
   */
  function mergeCloud(cloud, local) {
    const main = defaultAccount(cloud.accounts)?.id;
    const out = {};
    for (const t of ['accounts', ...RECORDS]) {
      const base = local.base[t] || {};
      const map = new Map(cloud[t].map(r => [keyOf(t, r), r])), here = new Set();
      for (const r of local.state[t]) {
        const k = keyOf(t, r);
        here.add(k);
        if (base[k] === fingerprint(r)) continue;
        map.set(k, PER_ACCOUNT.includes(t) && !r.accountId ? { ...r, accountId: main } : r);
      }
      for (const k of Object.keys(base)) if (!here.has(k)) map.delete(k);
      out[t] = t === 'accounts' ? [...map.values()] : sorted(t, [...map.values()]);
    }
    return out;
  }

  /**
   * Bring records from somewhere else (a backup, or device-only use before signing in)
   * into this ledger's accounts: same id, else same name, else a new account.
   * Records with no account go to the default one.
   */
  function adoptAccounts(accounts, incoming, newId) {
    const list = accounts.map(a => ({ ...a })), map = new Map();
    for (const a of incoming.accounts || []) {
      const name = String(a.name || '').trim().slice(0, 40) || 'Account';
      let hit = list.find(x => x.id === a.id) || list.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!hit) {
        hit = { id: newId(), name, color: /^#[0-9a-f]{6}$/.test(a.color) ? a.color : COLORS[list.length % COLORS.length], sort: list.length, isDefault: false };
        list.push(hit);
      }
      map.set(a.id, hit.id);
    }
    const main = defaultAccount(list)?.id;
    const out = { accounts: list };
    for (const t of RECORDS) {
      const rows = Array.isArray(incoming[t]) ? incoming[t] : [];
      out[t] = t === 'deposits' ? rows : rows.map(r => ({ ...r, accountId: map.get(r.accountId) || main }));
    }
    out.expenses = out.expenses.map(e => {
      if (!e.split) return e;
      const split = {};
      for (const [id, pct] of Object.entries(e.split)) { const to = map.get(id) || e.accountId; split[to] = (split[to] || 0) + +pct; }
      return { ...e, split };
    });
    out.forms1099 = (Array.isArray(incoming.forms1099) ? incoming.forms1099 : []).map(f => ({ ...f, accountId: map.get(f.accountId) || main }));
    out.invLog = numberLog(out.invLog);
    return out;
  }

  // ── eBay orders ─────────────────────────────────────────────
  /** The eBay order number a sale was logged for, wherever it was written down. */
  function orderIdOf(sale) {
    if (sale?.ebayOrderId) return sale.ebayOrderId;
    const m = String(sale?.notes || '').match(/\b\d{2}-\d{5}-\d{5}\b/);
    return m ? m[0] : null;
  }

  root.FL = {
    ALL, RECORDS, COLORS, emptyState, hasRecords, startingAccounts, defaultAccount, accountProblem,
    filterByAccount, countedSales, expenseShares, expensesIn, splitProblem, fillAccount, numberLog, fromOldCopy, fingerprint, snapshot, fromCloud, toRow,
    changesSince, mergeCloud, adoptAccounts, orderIdOf, sorted,
  };
})(globalThis);
