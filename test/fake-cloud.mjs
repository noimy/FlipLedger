// A stand-in for Supabase that behaves like supabase/migrations/ (one user's rows).
// The real access rules are tested on the real database: supabase/tests/.
const copy = v => JSON.parse(JSON.stringify(v));
// Postgres returns jsonb with its keys in another order. Do the same, so the app can't rely on it.
const shuffleKeys = v => (Array.isArray(v) ? v.map(shuffleKeys)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffleKeys(x)])) : v);
const PARTS = ['sales', 'expenses', 'inventory', 'deposits', 'invLog'];

export function makeCloud(userData = null, { upgraded = true } = {}) {
  let t = null, seq = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const key = (part, r) => (part === 'invLog' ? `${r.id}:${r.n || 0}` : String(r.id));
  const cloud = {
    userData, upgraded, offline: false, calls: [], connections: [],
    keep: [],   // accounts the database refuses to remove
    rows: { tax_1099k: [] },   // plain tables the app reads and writes directly
    get tables() { return t; },
    open() {
      if (!t) {
        const main = uuid();
        t = { accounts: [{ id: main, name: 'AirPods', color: '#3d8c6e', sort: 0, is_default: true }, { id: uuid(), name: 'Dropshipping', color: '#4a74a8', sort: 1, is_default: false }], tax_rate: userData?.tax_rate ?? null };
        for (const p of PARTS) {
          const seen = {};
          t[p] = new Map((userData?.[p === 'invLog' ? 'invlog' : p] || []).map(r => {
            const n = seen[r.id] = (seen[r.id] ?? -1) + 1;
            const row = { id: r.id, data: copy(r), ...(p === 'deposits' ? {} : { account_id: main }), ...(p === 'invLog' ? { n } : {}) };
            return [key(p, row), row];
          }));
        }
      }
      return shuffleKeys(copy({ accounts: t.accounts, connections: cloud.connections, tax_rate: t.tax_rate, old_copy_changed_at: null, ...Object.fromEntries(PARTS.map(p => [p, [...t[p].values()]])) }));
    },
    save({ changes, allow_bulk_delete }) {
      const next = { ...t, accounts: copy(t.accounts), ...Object.fromEntries(PARTS.map(p => [p, new Map(t[p])])) };
      const gone = PARTS.filter(p => p !== 'invLog').reduce((a, p) => a + (changes[p]?.delete.length || 0), 0);
      if (gone > 25 && !allow_bulk_delete) return { code: 'P0001', message: `Stopped: this save would delete ${gone} records at once` };
      for (const r of changes.accounts?.upsert || []) {
        const hit = next.accounts.find(a => a.id === r.id);
        if (hit) Object.assign(hit, r); else next.accounts.push({ is_default: false, ...r });
      }
      for (const p of PARTS) {
        for (const d of changes[p]?.delete || []) next[p].delete(p === 'invLog' ? key(p, d) : String(d));
        for (const r of changes[p]?.upsert || []) {
          if (p !== 'deposits' && !next.accounts.some(a => a.id === r.account_id)) return { code: '23503', message: 'violates foreign key constraint' };
          next[p].set(key(p, r), copy(r));
        }
      }
      const orders = [...next.sales.values()].map(r => r.data.ebayOrderId).filter(Boolean);
      if (new Set(orders).size < orders.length) return { code: '23505', message: 'duplicate key value violates unique constraint "sales_ebay_order_once"' };
      for (const id of changes.accounts?.delete || []) {
        if (['sales', 'expenses', 'inventory', 'invLog'].some(p => [...next[p].values()].some(r => r.account_id === id))) return { code: '23503', message: 'violates foreign key constraint' };
        next.accounts = next.accounts.filter(a => a.id !== id);
      }
      if ('tax_rate' in changes) next.tax_rate = changes.tax_rate;
      t = next;
      return null;
    },
  };
  return cloud;
}

export function makeSupabase(cloud, user) {
  let onAuth = () => {};
  const session = () => (user ? { user, access_token: 'jwt' } : null);
  const net = async fn => { if (cloud.offline) throw new Error('Failed to fetch'); return fn(); };
  return {
    auth: {
      getSession: async () => ({ data: { session: session() }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: cb => { onAuth = cb; },
      updateUser: async ({ data }) => { user = { ...user, user_metadata: { ...user.user_metadata, ...data } }; return { data: { user }, error: null }; },
      signOut: async () => { user = null; onAuth('SIGNED_OUT', null); return { error: null }; },
    },
    rpc: (name, args) => net(() => {
      if (!cloud.upgraded) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } };
      cloud.calls.push({ name, args: args && copy(args) });
      if (name === 'account_removable') return { data: !cloud.keep.includes(args.p_account), error: null };
      if (name === 'ledger_open') return { data: cloud.open(), error: null };
      return { data: null, error: cloud.save(args) };
    }),
    from: name => (name === 'user_data'
      ? { select: () => ({ eq: () => ({ maybeSingle: () => net(() => ({ data: cloud.userData && copy(cloud.userData), error: null })) }) }) }
      : table(name)),
  };

  // The parts of the real client the pages use: filters, order, limit, and writing.
  function table(name) {
    const tests = [], sorts = [];
    let max = Infinity, one = false;
    const hits = r => tests.every(t => t(r));
    const answer = rows => ({ data: one ? copy(rows[0] ?? null) : copy(rows), error: null });
    let act = rows => answer([...rows].filter(hits).sort((a, b) => { for (const [c, up] of sorts) { if (a[c] !== b[c]) return ((a[c] ?? '') < (b[c] ?? '') ? -1 : 1) * up; } return 0; }).slice(0, max));
    const put = (list, same) => { act = rows => { cloud.rows[name] = [...rows.filter(r => !list.some(n => same(n, r))), ...copy(list)]; return answer(list); }; return query; };
    const filter = f => (...a) => { tests.push(r => f(r[a[0]], a[1])); return query; };
    const query = {
      select: () => query, order(c, o) { sorts.push([c, o?.ascending === false ? -1 : 1]); return query; }, limit(n) { max = n; return query; }, range(a, b) { max = b + 1; return query; },
      single() { one = true; return query; }, maybeSingle() { one = true; return query; }, abortSignal: () => query, returns: () => query,
      eq: filter((a, b) => a === b), neq: filter((a, b) => a !== b), in: filter((a, b) => b.includes(a)), is: filter((a, b) => (a ?? null) === b),
      gt: filter((a, b) => a > b), gte: filter((a, b) => a >= b), lt: filter((a, b) => a < b), lte: filter((a, b) => a <= b), not: () => query, or: () => query,
      delete() { act = rows => { cloud.rows[name] = rows.filter(r => !hits(r)); return answer([]); }; return query; },
      update(patch) { act = rows => { cloud.rows[name] = rows.map(r => (hits(r) ? { ...r, ...copy(patch) } : r)); return answer(cloud.rows[name].filter(hits)); }; return query; },
      insert: list => put([list].flat(), () => false),
      upsert(list, o) { const cols = (o?.onConflict || 'id').split(',').filter(c => c !== 'user_id'); return put([list].flat(), (n, r) => cols.every(c => n[c] === r[c])); },
      then: (ok, bad) => net(() => (cloud.rows[name] ? act(cloud.rows[name]) : { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${name}'` } })).then(ok, bad),
    };
    return query;
  }
}
