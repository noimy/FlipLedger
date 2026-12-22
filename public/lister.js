/**
 * Lister page: paste or import products, review them, publish to the eBay account being viewed.
 * The rules are in lister-core.js. api/ebay-list.js checks them again before anything reaches eBay.
 */
(function () {
  'use strict';

  const CSS = `
  .ls{--ls-gap:8px;}
  .ls input:not([type=checkbox]):not([type=file]),.ls select,.ls textarea{background:var(--surface2);border:1px solid var(--border2);color:var(--text);font-family:var(--font);font-size:13.5px;padding:6px 8px;border-radius:5px;outline:none;width:100%;min-width:0;}
  .ls textarea{resize:vertical;line-height:1.5;}
  .ls input:focus,.ls select:focus,.ls textarea:focus{border-color:var(--accent);}
  .ls input[type=checkbox]{width:16px;height:16px;accent-color:var(--accent);flex-shrink:0;cursor:pointer;}
  .ls button:disabled,.ls input:disabled,.ls select:disabled{opacity:.5;cursor:not-allowed;}
  .ls .btn-ghost{color:var(--text2);}
  .ls a{color:var(--accent-light);}
  .ls-note{font-size:13px;line-height:1.55;color:var(--text2);}
  .ls-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;border:1px solid var(--border2);background:var(--surface);border-radius:var(--r);padding:10px 12px;margin-bottom:10px;font-size:13.5px;line-height:1.5;}
  .ls-bar > :first-child{flex:1 1 240px;min-width:0;}
  .ls-bar.warn{border-color:var(--yellow);background:var(--yellow-dim);}
  .ls-bar.bad{border-color:var(--red);background:var(--red-dim);}
  .ls-bar.good{border-color:var(--accent);background:var(--accent-dim);}
  .ls-red{background:var(--red-dim);color:var(--red-light);border:1px solid var(--red);}
  .ls-acts{display:flex;flex-wrap:wrap;gap:7px;align-items:center;}
  .ls-file{position:relative;overflow:hidden;display:inline-block;}
  .ls .ls-file input{position:absolute;inset:0;opacity:0;cursor:pointer;font-size:0;}
  .ls-file input:disabled{cursor:not-allowed;}
  .ls-file.off{opacity:.5;}
  .ls-head,.ls-row{display:grid;grid-template-columns:20px 40px minmax(180px,1fr) 76px 56px 76px 78px 146px 92px 34px;gap:var(--ls-gap);align-items:center;}
  .ls-head{padding:0 11px 5px;font-size:11.5px;color:var(--text2);}
  .ls-item{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:8px 10px;margin-bottom:6px;}
  .ls-item.open{border-color:var(--border2);}
  .ls-pic{width:40px;height:40px;border-radius:4px;border:1px solid var(--border2);background:var(--surface2);object-fit:cover;display:flex;align-items:center;justify-content:center;color:var(--text2);font-size:15px;}
  .ls-title{position:relative;min-width:0;}
  .ls-title input{padding-right:46px !important;}
  .ls-count{position:absolute;right:8px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--text2);pointer-events:none;}
  .ls-count.over{color:var(--red-light);font-weight:700;}
  .ls-f > span:first-child{display:none;font-size:12px;color:var(--text2);margin-bottom:3px;}
  .ls-num{font-weight:700;font-size:13.5px;}
  .ls-pos{color:var(--accent-light);} .ls-neg{color:var(--red-light);}
  .ls-chip{display:inline-block;font-size:12px;font-weight:600;padding:3px 7px;border-radius:4px;background:var(--surface3);color:var(--text2);white-space:nowrap;}
  .ls-chip.ok,.ls-chip.live{background:var(--accent-dim);color:var(--accent-light);}
  .ls-chip.fix,.ls-chip.publishing,.ls-chip.queued{background:var(--yellow-dim);color:var(--yellow-light);}
  .ls-chip.failed{background:var(--red-dim);color:var(--red-light);}
  .ls-open{width:34px;height:30px;padding:0 !important;}
  .ls-more{border-top:1px solid var(--border);margin-top:9px;padding-top:11px;display:grid;grid-template-columns:1fr 1fr;gap:14px 18px;}
  .ls-more > .wide{grid-column:1 / -1;}
  .ls-h{font-size:13px;font-weight:700;color:var(--text);margin-bottom:6px;}
  .ls-l{display:block;font-size:12px;color:var(--text2);margin-bottom:3px;}
  .ls-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;}
  .ls-spec{display:grid;grid-template-columns:minmax(90px,2fr) 3fr 30px;gap:6px;align-items:center;margin-bottom:5px;font-size:13px;color:var(--text2);overflow-wrap:anywhere;}
  .ls-spec .need{color:var(--yellow-light);font-weight:600;}
  .ls-x{width:30px;height:28px;padding:0 !important;}
  .ls-list{margin:0;padding-left:16px;font-size:13px;line-height:1.6;color:var(--text2);}
  .ls-check{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.5;color:var(--text2);padding:4px 0;cursor:pointer;}
  .ls-photos{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;}
  .ls-ph{width:76px;font-size:12px;color:var(--text2);text-align:center;}
  .ls-ph img{width:76px;height:76px;object-fit:cover;border-radius:5px;border:1px solid var(--border2);display:block;margin-bottom:3px;}
  .ls-ph.first img{border-color:var(--accent);}
  .ls-ph.ls-two-ways{width:150px;} .ls-two-ways img{width:150px;height:150px;object-fit:contain;} .ls-two-ways .btn{width:100%;margin-top:4px;min-height:32px;}
  .ls-ph .btn{padding:3px 6px;font-size:12px;}
  .ls-det{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);margin-bottom:10px;}
  .ls-det > summary{cursor:pointer;padding:11px 12px;font-size:13.5px;font-weight:700;color:var(--text);}
  .ls-det > div{padding:0 12px 12px;}
  .ls-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--border);border-radius:var(--r);margin-bottom:10px;}
  .ls-wrap td{padding:7px 11px;font-size:13.5px;border-bottom:1px solid var(--border);}
  .ls-prog{height:5px;border-radius:3px;background:var(--surface3);overflow:hidden;margin:8px 0;}
  .ls-prog div{height:100%;background:var(--accent);transition:width .3s;}
  .ls-sel{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:9px;}
  .ls-sel select{width:auto;max-width:190px;}
  .ls-modal-text{font-size:13.5px;line-height:1.6;color:var(--text);}
  .ls-modal-text p{margin-bottom:9px;}
  .ls-big{font-size:16px;font-weight:700;color:var(--text);}
  @media (max-width:900px){
    .ls-head{display:none;}
    .ls-row{grid-template-columns:20px 44px repeat(3,minmax(0,1fr));align-items:end;}
    .ls-row > .c-check{align-self:center;} .ls-row > .c-pic{align-self:center;}
    .ls-row > .c-title{grid-column:3 / -1;}
    .ls-row > .c-price{grid-column:1 / 4;} .ls-row > .c-qty{grid-column:4;} .ls-row > .c-cost{grid-column:5;}
    .ls-row > .c-how{grid-column:1 / 5;} .ls-row > .c-profit{grid-column:5;}
    .ls-row > .c-state{grid-column:1 / 5;align-self:center;} .ls-row > .c-open{grid-column:5;justify-self:end;}
    .ls-f > span:first-child{display:block;}
    .ls-more{grid-template-columns:minmax(0,1fr);}
  }
  @media (max-width:768px){
    .ls input:not([type=checkbox]):not([type=file]),.ls select,.ls textarea{font-size:16px;padding:8px 9px;}
    .ls input[type=checkbox]{width:20px;height:20px;}
    .ls .btn{min-height:36px;}
    .ls-open,.ls-x{width:38px;height:36px;}
    .ls-spec{grid-template-columns:minmax(80px,2fr) 3fr 38px;}
    .ls-check{padding:7px 0;}
    .ls-ph .btn{min-height:36px;min-width:36px;}
    .ls-note,.ls-list,.ls-check{font-size:13.5px;}
    .ls-sel select{max-width:none;flex:1 1 140px;}
  }`;

  const L = globalThis.FLLister;
  const WRITABLE = ['title', 'price', 'quantity', 'cost', 'source', 'source_url', 'fulfillment', 'supplier_id', 'supplier_sku', 'data'];
  const STATUS = { draft: 'Draft', queued: 'In the queue', publishing: 'Being published', live: 'Live', failed: 'Not published', ended: 'Ended' };
  const NOT_THERE = ['PGRST205', '42P01'];
  const SALES_TAX = 8;   // only for the estimate: eBay's fee is also taken on the buyer's sales tax

  let A, root, S;
  const fresh = () => ({
    who: '', items: [], suppliers: [], settings: {}, unlocked: false, loadedAt: 0, loading: false, needs: false, loadError: '', saveError: '', saving: false,
    dirty: new Set(), unsaved: new Set(), sel: new Set(), open: new Set(), timer: 0, message: '',
    suggestions: {}, categories: {}, setup: {}, pending: {}, thumbs: {}, endAgain: new Set(), run: null, modal: null, editSupplier: null,
  });

  const esc = v => A.esc(v);
  const $ = q => root.querySelector(q);
  const current = () => (A.view() === A.ALL ? null : A.account(A.view()));
  const item = id => S.items.find(i => i.id === id);
  const editable = i => ['draft', 'failed'].includes(i.status);
  const supplierOf = i => S.suppliers.find(s => s.id === i.supplier_id) || null;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const call = (account, action, more) => A.api('/api/ebay-list', { action, account: account?.id, name: account?.name, ...more });
  const canSave = () => !!A.db() && !S.needs && !S.loadError;
  const inView = () => { const a = current(), known = new Set(A.accounts().map(x => x.id)); return S.items.filter(i => (a ? i.account_id === a.id : known.has(i.account_id))); };

  function issues(i) {
    const twins = L.duplicates(i, S.items).map(t => `"${t.title}" is already ${t.status === 'live' ? 'live' : 'in the queue'} on ${A.account(t.account_id)?.name || 'another account'} with ${t.why}. eBay allows one listing per product.`);
    return [...L.problems(i, supplierOf(i)), ...twins];
  }
  function profit(i) {
    if (!(i.price > 0) || !globalThis.FLProfit) return null;
    const d = i.data;
    return FLProfit.quote({ price: i.price, shippingCharged: d.ship_in, salesTaxPct: SALES_TAX, cost: i.cost, shippingCost: d.ship_cost });
  }

  // ── Loading and saving ──────────────────────────────────────
  async function load() {
    const db = A.db();
    if (!db || S.loading) return;
    const mine = S;
    mine.loading = true;
    const got = async q => { const { data, error } = await q; if (error) throw error; return data || []; };
    try {
      const listings = async () => {
        const out = [];
        for (;;) {
          const page = await got(db.from('listings').select('*').order('created_at', { ascending: false }).order('id').range(out.length, out.length + 999));
          out.push(...page);
          if (page.length < 1000) return out;
        }
      };
      const [suppliers, settings, lock, rows] = await Promise.all([
        got(db.from('suppliers').select('*').order('name')), got(db.from('lister_settings').select('*')), got(db.from('lister_unlock').select('*')), listings(),
      ]);
      if (mine !== S) return;
      const keep = S.items.filter(i => S.dirty.has(i.id) || S.unsaved.has(i.id)), kept = new Set(keep.map(i => i.id));   // typed here, not in the cloud yet
      S.items = [...keep, ...rows.filter(r => !kept.has(r.id)).map(r => ({ ...r, data: { ...L.newListing().data, ...r.data } }))];
      S.suppliers = suppliers; S.unlocked = lock.length > 0;
      S.settings = Object.fromEntries(settings.map(s => [s.account_id, s]));
      S.needs = false; S.loadError = ''; S.loadedAt = Date.now();
      if (S.dirty.size) saveSoon();
    } catch (err) {
      if (mine !== S) return;
      S.needs = NOT_THERE.includes(err?.code);
      S.loadError = S.needs ? '' : 'Your listings could not be loaded. Check your connection and open this page again.';
      S.loadedAt = Date.now();
    } finally { mine.loading = false; }
    if (mine === S) paint();
  }

  function saveSoon() { clearTimeout(S.timer); S.timer = setTimeout(save, 800); }
  function touch(i) { S.dirty.add(i.id); saveSoon(); }
  async function save() {
    clearTimeout(S.timer);
    const db = A.db();
    if (!canSave() || S.saving) { if (S.saving) saveSoon(); return paintState(); }
    S.saving = true; S.saveError = '';
    paintState();
    for (const id of [...S.dirty]) {
      const i = item(id);
      S.dirty.delete(id);
      if (!i || !editable(i)) continue;
      const row = Object.fromEntries(WRITABLE.map(k => [k, i[k] ?? null]));
      let error;
      try {
        const put = () => db.from('listings').update(row).eq('id', id).in('status', ['draft', 'failed']).select('id');
        if (S.unsaved.has(id)) {
          ({ error } = await db.from('listings').insert({ id, account_id: i.account_id, ...row }).select('id'));
          if (error?.code === '23505') ({ error } = await put());   // the first try did arrive, only its answer got lost
          if (!error) S.unsaved.delete(id);
        } else ({ error } = await put());
      } catch (err) { error = err; }
      if (error) { S.dirty.add(id); S.saveError = 'The last changes are not saved yet. They stay on this screen and are tried again with your next change.'; break; }
    }
    S.saving = false;
    paintState();
  }

  function addListings(list) {
    const a = current();
    for (const l of [...list].reverse()) {
      const i = { id: crypto.randomUUID(), account_id: a.id, status: 'draft', ...l };
      S.items.unshift(i); S.unsaved.add(i.id); S.dirty.add(i.id); S.sel.add(i.id);
    }
    saveSoon();
  }

  // ── Page parts ──────────────────────────────────────────────
  function skeleton() {
    root.innerHTML = `<style>${CSS}</style><div class="ls">
      <div id="ls-top"></div>
      <div id="ls-add">
        <div class="sec">Add products</div>
        <div class="card">
          <label class="ls-l" for="ls-paste">One product per line, or rows copied from a spreadsheet</label>
          <textarea id="ls-paste" rows="4" placeholder="Acme M100 wireless mouse | Brand: Acme | Color: Black | Price: 19.99 | Cost: 8"></textarea>
          <div class="ls-acts" style="margin-top:8px;">
            <button type="button" class="btn btn-primary" data-do="paste">Add to the list</button>
            <span class="btn btn-ghost ls-file">Import CSV<input type="file" id="ls-csv" accept=".csv,.tsv,.txt,text/csv" aria-label="Import CSV"></span>
            <button type="button" class="btn btn-ghost" data-do="research">Add from Research</button>
          </div>
          <div class="ls-note" style="margin-top:8px;">Columns can be named Name, Price, Quantity, Cost, SKU, UPC, Source, Link, Supplier, Condition. Any other column, such as Brand or Color, becomes a fact about the item. Titles and descriptions are written from your facts only.</div>
          <div class="ls-note" id="ls-addnote" role="status"></div>
        </div>
      </div>
      <div id="ls-list"></div>
      <details class="ls-det" id="ls-settings"><summary>Publishing settings</summary><div></div></details>
      <details class="ls-det" id="ls-suppliers"><summary>Suppliers</summary><div></div></details>
      <div class="modal-overlay" id="ls-modal" role="dialog" aria-modal="true" aria-labelledby="ls-modal-title"></div>
    </div>`;
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && S.modal && !S.modal.busy) closeModal(); });
    root.querySelectorAll('.ls-det').forEach(d => d.addEventListener('toggle', () => d.open && paintPanels()));
  }

  /** Redraws without losing the cursor of whoever is typing. */
  function paint() {
    const f = document.activeElement, key = f && root.contains(f) ? f.dataset.k : '', at = key && 'selectionStart' in f ? [f.selectionStart, f.selectionEnd] : null;
    paintTop(); paintList(); paintPanels();
    if (!key) return;
    const again = [...root.querySelectorAll('[data-k]')].find(x => x.dataset.k === key);
    if (!again || again === document.activeElement) return;
    again.focus({ preventScroll: true });
    if (at && at[0] !== null) try { again.setSelectionRange(...at); } catch { /* not a text field */ }
  }

  const bar = (kind, text, buttons = '') => `<div class="ls-bar ${kind}"><div>${text}</div>${buttons ? `<div class="ls-acts">${buttons}</div>` : ''}</div>`;
  const tag = a => `<b>${esc(a?.name || 'an account')}</b>`;

  function paintTop() {
    const a = current(), out = [], blocked = A.whyNot();
    if (blocked) out.push(bar('warn', `${esc(blocked)} You can try things out here, but they are gone when you close the page.`));
    else if (S.needs) out.push(bar('warn', 'This page needs the database upgrade first. Until then nothing is saved: what you add stays on this screen until you close it.'));
    else if (S.loadError) out.push(bar('bad', esc(S.loadError)));

    const live = A.accounts().map(x => ({ x, n: S.items.filter(i => i.account_id === x.id && ['live', 'publishing'].includes(i.status)).length, going: S.items.some(i => i.account_id === x.id && i.status === 'publishing') })).filter(r => r.n);
    for (const { x, n, going } of live) {
      const here = a?.id === x.id;
      out.push(bar('', `${plural(n, 'listing')} made here ${n === 1 ? 'is' : 'are'} live${going ? ' or being published' : ''} on ${tag(x)}.${here ? '' : ` Choose ${esc(x.name)} at the top to end ${n === 1 ? 'it' : 'them'}.`}`,
        `<button type="button" class="btn ls-red" data-do="endall"${here && !blocked ? '' : ' disabled'}>End all listings on ${esc(x.name)}</button>`));
    }
    for (const x of A.accounts().filter(y => S.endAgain.has(y.id) && !live.some(r => r.x.id === y.id))) {
      out.push(bar('warn', `A listing was being published on ${tag(x)} when you ended all of them. Press this once more after two minutes to be certain nothing is left.`,
        `<button type="button" class="btn ls-red" data-do="endall"${a?.id === x.id && !blocked ? '' : ' disabled'}>End all listings on ${esc(x.name)}</button>`));
    }
    if (canSave() && S.loadedAt && !S.unlocked) {
      const first = S.items.find(i => i.status === 'live');
      out.push(first
        ? bar('good', `Your first listing is live on ${tag(A.account(first.account_id))}: <a href="${esc(L.ebayLink(first.ebay_listing_id))}" target="_blank" rel="noopener">${esc(first.title)}</a>. Open it and check the title, photos, price, shipping and returns. Bulk publishing stays off until you say it looks right.`,
          `<button type="button" class="btn btn-primary" data-do="unlock" data-id="${esc(first.id)}">Looks right, unlock bulk publishing</button>`)
        : bar('', 'Publish one listing first. After you have checked it on eBay, you can unlock publishing many at once.'));
    }
    if (!a) out.push(bar('warn', 'You are viewing all accounts together. Choose one account at the top to add, change or publish listings.'));
    else if (!blocked && !A.ebay(a.id)) out.push(bar('warn', `${tag(a)} is not connected to eBay. You can prepare drafts now. To add photos or publish, connect it with eBay at the top.`));

    const run = S.run;
    if (run) {
      const done = run.items.filter(r => ['live', 'failed', 'skipped'].includes(r.state)).length, liveNow = run.items.filter(r => r.state === 'live').length;
      const lines = run.items.filter(r => r.note).map(r => `<li>${esc(r.title)}: ${esc(r.note)}${r.link ? ` <a href="${esc(r.link)}" target="_blank" rel="noopener">See it on eBay</a>` : ''}</li>`).join('');
      out.push(`<div class="ls-bar ${run.finished ? (run.halt ? 'warn' : 'good') : ''}" aria-live="polite"><div>
        ${run.finished ? `Finished on ${tag(run.account)}: ${liveNow} of ${run.items.length} live.` : `Publishing to ${tag(run.account)}: ${done} of ${run.items.length} done.${run.stop ? ' Stopping after this one.' : ''}`}
        ${run.halt ? `<div style="margin-top:4px;">${esc(run.halt)}</div>` : ''}
        <div class="ls-prog"><div style="width:${Math.round(done / run.items.length * 100)}%"></div></div>
        ${lines ? `<ul class="ls-list">${lines}</ul>` : ''}</div>
        <div class="ls-acts">${run.finished ? '<button type="button" class="btn btn-ghost" data-do="closerun">Close</button>' : `<button type="button" class="btn btn-ghost" data-do="stoprun"${run.stop ? ' disabled' : ''}>Stop the queue</button>`}</div></div>`);
    } else if (a) {
      const waiting = S.items.filter(i => i.account_id === a.id && ['queued', 'publishing'].includes(i.status));
      if (waiting.length) out.push(bar('warn', `${plural(waiting.length, 'listing')} ${waiting.length === 1 ? 'is' : 'are'} still in the queue for ${tag(a)}.${waiting.some(i => i.status === 'publishing') ? ' One was cut off while it was being published. Continuing looks on eBay first, so nothing is listed twice.' : ''}`,
        `<button type="button" class="btn btn-primary" data-do="resume">Continue</button>${waiting.some(i => i.status === 'queued') ? '<button type="button" class="btn btn-ghost" data-do="unqueue">Take them out of the queue</button>' : ''}`));
    }
    if (S.message) out.push(bar('', esc(S.message), '<button type="button" class="btn btn-ghost" data-do="clearmessage">Close</button>'));
    $('#ls-top').innerHTML = out.join('');
    $('#ls-add').style.display = a ? '' : 'none';
  }

  const k = (i, f) => `data-id="${esc(i.id)}" data-f="${f}" data-k="${esc(i.id)}:${f}"`;
  const options = (list, value, empty) => (empty === undefined ? '' : `<option value="">${esc(empty)}</option>`) + list.map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const thumb = i => { const u = i.data.photos?.[0]?.url; return u ? `<img class="ls-pic" src="${esc(S.thumbs[u] || L.safeUrl(u))}" alt="">` : '<span class="ls-pic" title="No photo yet">+</span>'; };

  function profitHtml(i) {
    const q = profit(i);
    if (!q) return '<span class="ls-note">No price</span>';
    if (i.cost === null || i.cost === undefined) return '<span class="ls-note">Add cost</span>';
    return `<span class="ls-num ${q.profit < 0 ? 'ls-neg' : 'ls-pos'}">${A.money(q.profit)}</span>`;
  }
  const countHtml = i => { const n = String(i.title || '').trim().length; return `<span class="ls-count${n > L.MAX_TITLE ? ' over' : ''}">${n}/${L.MAX_TITLE}</span>`; };
  const stateHtml = (i, list) => (i.status === 'failed' ? '<span class="ls-chip failed">Not published</span> ' : '') + (list.length ? `<span class="ls-chip fix">${list.length} to fix</span>` : '<span class="ls-chip ok">Ready</span>');

  function draftHtml(i) {
    const open = S.open.has(i.id), list = issues(i);
    return `<div class="ls-item${open ? ' open' : ''}" data-item="${esc(i.id)}">
      <div class="ls-row">
        <span class="c-check"><input type="checkbox" data-sel="${esc(i.id)}"${S.sel.has(i.id) ? ' checked' : ''} aria-label="Choose ${esc(i.title)}"></span>
        <span class="c-pic">${thumb(i)}</span>
        <div class="ls-title c-title"><input ${k(i, 'title')} value="${esc(i.title)}" aria-label="Title" placeholder="Title"><span data-live="count">${countHtml(i)}</span></div>
        <label class="ls-f c-price"><span>Price</span><input ${k(i, 'price')} value="${esc(i.price ?? '')}" inputmode="decimal" aria-label="Price" placeholder="0.00"></label>
        <label class="ls-f c-qty"><span>Quantity</span><input ${k(i, 'quantity')} value="${esc(i.quantity ?? '')}" inputmode="numeric" aria-label="Quantity"></label>
        <label class="ls-f c-cost"><span>Cost</span><input ${k(i, 'cost')} value="${esc(i.cost ?? '')}" inputmode="decimal" aria-label="Cost" placeholder="0.00"></label>
        <div class="ls-f c-profit"><span>Profit</span><span data-live="profit">${profitHtml(i)}</span></div>
        <label class="ls-f c-how"><span>How you have it</span><select ${k(i, 'fulfillment')} aria-label="How you have it">${options([['in_hand', 'I have it in hand'], ['wholesale', 'A supplier ships it']], i.fulfillment, 'Choose…')}</select></label>
        <div class="c-state" data-live="state">${stateHtml(i, list)}</div>
        <button type="button" class="btn btn-ghost ls-open c-open" data-do="open" data-id="${esc(i.id)}" aria-expanded="${open}" aria-label="${open ? 'Close' : 'Open'} details">${open ? '▴' : '▾'}</button>
      </div>${open ? moreHtml(i, list) : ''}</div>`;
  }

  const fixHtml = (i, list) => (i.last_error && i.status === 'failed' ? `<div class="ls-bar bad" style="margin-bottom:8px;"><div>Last try: ${esc(i.last_error)}</div></div>` : '')
    + (list.length ? `<div class="ls-h">Before it can go live</div><ul class="ls-list">${list.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : '<div class="ls-note">Everything needed is filled in. Read it once more before you publish.</div>');
  const warnHtml = i => {
    const w = L.warnings(i);
    return w.length ? `<div class="ls-h" style="margin-top:10px;">Warnings to check</div>${w.map(x => `<label class="ls-check"><input type="checkbox" data-id="${esc(i.id)}" data-warn="${esc(x.key)}"${x.ticked ? ' checked' : ''}><span>${esc(x.text)}</span></label>`).join('')}` : '';
  };

  function specificsHtml(i) {
    const d = i.data, info = S.categories[d.category?.id], same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    const required = d.required || [], rest = d.specifics.map((s, n) => ({ ...s, n })).filter(s => !required.some(r => same(r, s.name)));
    const lists = (info?.aspects || []).filter(a => a.values.length).map((a, n) => ({ a, id: `ls-v-${i.id}-${n}` }));
    const listFor = name => lists.find(x => same(x.a.name, name));
    const hint = (name, value) => { const x = listFor(name); return x?.a.pick && value && !x.a.values.some(v => same(v, value)) && x.a.values.length < 150 ? ' · pick one from eBay\'s list' : ''; };
    const extra = (info?.aspects || []).filter(a => !a.required && a.recommended && !d.specifics.some(s => same(s.name, a.name))).slice(0, 6);
    return `<div class="ls-h">Item specifics</div>
      ${d.category ? '' : '<div class="ls-note" style="margin-bottom:6px;">Choose a category to see which ones eBay requires.</div>'}
      ${required.map(name => { const v = d.specifics.find(s => same(s.name, name))?.value || ''; return `<div class="ls-spec"><span class="${v ? '' : 'need'}">${esc(name)}${v ? '' : ' (required)'}${hint(name, v)}</span><input ${k(i, 'aspect:' + esc(name))} value="${esc(v)}" aria-label="${esc(name)}"${listFor(name) ? ` list="${listFor(name).id}"` : ''}><span></span></div>`; }).join('')}
      ${rest.map(s => `<div class="ls-spec"><input ${k(i, 'specname:' + s.n)} value="${esc(s.name)}" aria-label="Name of the specific"><input ${k(i, 'specvalue:' + s.n)} value="${esc(s.value)}" aria-label="Value"${listFor(s.name) ? ` list="${listFor(s.name).id}"` : ''}><button type="button" class="btn btn-ghost ls-x" data-do="dropspec" data-id="${esc(i.id)}" data-n="${s.n}" aria-label="Remove">×</button></div>`).join('')}
      <div class="ls-acts"><button type="button" class="btn btn-ghost" data-do="addspec" data-id="${esc(i.id)}">+ Add</button>${extra.map(a => `<button type="button" class="btn btn-ghost" data-do="addspec" data-id="${esc(i.id)}" data-name="${esc(a.name)}">+ ${esc(a.name)}</button>`).join('')}</div>
      ${lists.map(x => `<datalist id="${x.id}">${x.a.values.map(v => `<option value="${esc(v)}"></option>`).join('')}</datalist>`).join('')}`;
  }

  function photosHtml(i) {
    const d = i.data, connected = !!A.ebay(i.account_id) && !!A.db(), pending = S.pending[i.id] || [], off = !d.photos_ok || !connected;
    return `<div class="ls-h">Photos</div>
      <label class="ls-check"><input type="checkbox" data-id="${esc(i.id)}" data-photosok${d.photos_ok ? ' checked' : ''}><span>I took these photos or have permission to use them. Photos from Amazon or from other people's listings are not allowed.</span></label>
      <div class="ls-photos">${d.photos.map((p, n) => `<div class="ls-ph${n ? '' : ' first'}"><img src="${esc(S.thumbs[p.url] || L.safeUrl(p.url))}" alt="Photo ${n + 1}">${n ? `<button type="button" class="btn btn-ghost" data-do="firstphoto" data-id="${esc(i.id)}" data-n="${n}">Main</button>` : 'Main photo'} <button type="button" class="btn btn-ghost" data-do="dropphoto" data-id="${esc(i.id)}" data-n="${n}" aria-label="Remove photo ${n + 1}">×</button></div>`).join('')}
        ${pending.map((p, n) => p.white ? `<div class="ls-ph ls-two-ways"><img src="${p.white}" alt="On white"><button type="button" class="btn btn-primary" data-do="usewhite" data-id="${esc(i.id)}" data-n="${n}">Use this</button> <button type="button" class="btn btn-ghost" data-do="useoriginal" data-id="${esc(i.id)}" data-n="${n}">Keep original</button></div>` : `<div class="ls-ph">${p.image ? `<img src="${p.image}" alt="" style="opacity:.5">` : ''}${p.error ? `<span class="ls-neg">${esc(p.error)}</span> ${p.image ? `<button type="button" class="btn btn-ghost" data-do="retryphoto" data-id="${esc(i.id)}" data-n="${n}">Try again</button>` : ''} <button type="button" class="btn btn-ghost" data-do="droppending" data-id="${esc(i.id)}" data-n="${n}" aria-label="Remove">×</button>` : p.cleaning ? 'Clearing the background…' : 'Sending…'}</div>`).join('')}</div>
      <label class="ls-check"><input type="checkbox" data-white${S.white ? ' checked' : ''}><span>Put new photos on a white background, squared and centered. Free, on this device. You see each one before it is used.</span></label>
      <span class="btn btn-ghost ls-file${off ? ' off' : ''}">Add photos<input type="file" accept="image/*" multiple data-id="${esc(i.id)}" data-photos aria-label="Add photos"${off ? ' disabled' : ''}></span>
      <div class="ls-note" style="margin-top:6px;">${connected ? `They are made smaller here and sent to eBay's picture storage for ${tag(A.account(i.account_id))}. Buyers see them once you publish.` : `Connect ${tag(A.account(i.account_id))} to eBay to add photos.`}</div>`;
  }

  function moreHtml(i, list) {
    const d = i.data, info = S.categories[d.category?.id], sug = S.suggestions[i.id] || [], amazon = L.fromAmazon(i);
    const cats = [...(d.category && !sug.some(c => c.id === d.category.id) ? [d.category] : []), ...sug].map(c => [c.id, c.name]);
    const conditions = info?.conditions?.length ? info.conditions.map(c => [c.value, c.name]) : L.CONDITIONS.map(c => [c[1], c[2]]);
    if (d.condition && !conditions.some(c => c[0] === d.condition)) conditions.push([d.condition, L.conditionLabel(d.condition) + ' (not offered in this category)']);
    const f = (label, name, value, more = '') => `<label><span class="ls-l">${label}</span><input ${k(i, name)} value="${esc(value ?? '')}" ${more}></label>`;
    return `<div class="ls-more">
      <div class="wide"><div data-live="fix">${fixHtml(i, list)}</div><div data-live="warn">${warnHtml(i)}</div></div>
      <div>
        <div class="ls-h">Your facts</div>
        <textarea rows="7" ${k(i, 'd.facts')} aria-label="Your facts">${esc(d.facts)}</textarea>
        <div class="ls-note" style="margin:5px 0 7px;">One per line, like "Color: Black" or "Battery included". Only write what is true.</div>
        <button type="button" class="btn btn-ghost" data-do="rebuild" data-id="${esc(i.id)}">Write title, specifics and description from these facts</button>
        ${d.note ? `<div class="ls-note" style="margin-top:7px;">Your note: ${esc(d.note)}</div>` : ''}
      </div>
      <div>
        <div class="ls-h">Category and condition</div>
        <span class="ls-l">Category</span>
        <div class="ls-acts" style="margin-bottom:8px;flex-wrap:nowrap;"><select ${k(i, 'category')} aria-label="Category">${options(cats, d.category?.id, cats.length ? 'Choose…' : 'Get eBay\'s suggestions first')}</select><button type="button" class="btn btn-ghost" data-do="suggest" data-id="${esc(i.id)}">Suggest</button></div>
        <div class="ls-two"><label><span class="ls-l">Condition</span><select ${k(i, 'd.condition')}>${options(conditions, d.condition, 'Choose…')}</select></label>
          ${f('Note on condition', 'd.condition_note', d.condition_note, 'maxlength="1000"')}</div>
        <div class="ls-two">${f('UPC, EAN or ISBN', 'd.code', d.code, 'inputmode="numeric"')}${f('Your own SKU', 'd.own_sku', d.own_sku)}</div>
        <div class="ls-two">${f('Shipping you pay', 'd.ship_cost', d.ship_cost, 'inputmode="decimal" placeholder="0.00"')}${f('Shipping the buyer pays', 'd.ship_in', d.ship_in, 'inputmode="decimal" placeholder="0.00"')}</div>
      </div>
      <div>${specificsHtml(i)}</div>
      <div>
        <div class="ls-h">Description</div>
        <textarea rows="9" ${k(i, 'd.description')} aria-label="Description">${esc(d.description)}</textarea>
      </div>
      <div>${photosHtml(i)}</div>
      <div>
        <div class="ls-h">Where it comes from</div>
        <div class="ls-two">${f('Bought from', 'source', i.source)}${f('Link', 'source_url', i.source_url)}</div>
        ${L.safeUrl(i.source_url) ? `<div class="ls-note" style="margin-bottom:8px;"><a href="${esc(L.safeUrl(i.source_url))}" target="_blank" rel="noopener noreferrer">Open the link</a></div>` : ''}
        ${amazon ? `<div class="ls-note" style="margin-bottom:8px;">This comes from Amazon. It can only go live when you have it in hand.</div>` : ''}
        ${i.fulfillment === 'wholesale' ? `<div class="ls-two"><label><span class="ls-l">Supplier</span><select ${k(i, 'supplier_id')}>${options(S.suppliers.map(s => [s.id, s.name + (L.hasAgreement(s) ? '' : ' (no agreement on file)')]), i.supplier_id, S.suppliers.length ? 'Choose…' : 'Add one under Suppliers below')}</select></label>${f('Supplier\'s SKU', 'supplier_sku', i.supplier_sku)}</div>` : ''}
        <div class="ls-note">Profit is an estimate after eBay's usual fees, counting ${SALES_TAX}% buyer sales tax. The shipping amounts are only used for this estimate: what buyers pay comes from your eBay shipping policy.</div>
        <button type="button" class="btn btn-ghost" style="margin-top:10px;" data-do="remove" data-id="${esc(i.id)}">Delete this draft</button>
      </div></div>`;
  }

  function doneHtml(i) {
    const link = L.ebayLink(i.ebay_listing_id), here = current()?.id === i.account_id;
    return `<div class="ls-item"><div class="ls-bar" style="border:0;padding:0;margin:0;">
      <div><b>${esc(i.title)}</b>${A.accountTag(i.account_id)}<div class="ls-note">${A.money(i.price)} · ${esc(i.quantity)} in stock${i.published_at ? ` · listed ${esc(new Date(i.published_at).toLocaleDateString())}` : ''}${i.last_error && i.status !== 'live' ? ` · ${esc(i.last_error)}` : ''}</div></div>
      <div class="ls-acts"><span class="ls-chip ${i.status}">${STATUS[i.status] || esc(i.status)}</span>${link ? `<a class="btn btn-ghost" href="${link}" target="_blank" rel="noopener">See it on eBay</a>` : ''}
      ${here && i.status === 'live' ? `<button type="button" class="btn btn-ghost" data-do="endone" data-id="${esc(i.id)}">End</button>` : ''}${here && i.status === 'ended' ? `<button type="button" class="btn btn-ghost" data-do="copy" data-id="${esc(i.id)}">Copy to a new draft</button>` : ''}</div></div></div>`;
  }

  function stateText() {
    if (!canSave()) return '';
    if (S.saveError) return S.saveError;
    return S.saving || S.dirty.size ? 'Saving…' : 'All drafts are saved.';
  }
  function paintState() { const el = $('#ls-saved'); if (el) el.textContent = stateText(); }

  function paintList() {
    const a = current(), all = inView(), drafts = all.filter(editable), moving = all.filter(i => ['queued', 'publishing'].includes(i.status)), live = all.filter(i => i.status === 'live'), ended = all.filter(i => i.status === 'ended');
    const chosen = drafts.filter(i => S.sel.has(i.id));
    let out = '';
    if (S.loading && !S.items.length) out += '<div class="ls-note">Loading your listings…</div>';
    if (a) {
      const n = chosen.length, off = !n || S.run && !S.run.finished;
      out += `<div class="sec">Review (${drafts.length})</div>`;
      if (drafts.length) {
        out += `<div class="ls-sel"><label class="ls-check" style="padding:0;align-items:center;"><input type="checkbox" data-selall${n === drafts.length ? ' checked' : ''}><span>${n ? `${n} chosen` : 'Choose all'}</span></label>
          <button type="button" class="btn btn-primary" data-do="publish"${off ? ' disabled' : ''}>Publish ${n || ''} to ${esc(a.name)}</button>
          <button type="button" class="btn btn-ghost" data-do="suggestall"${n ? '' : ' disabled'}>Suggest categories</button>
          <button type="button" class="btn btn-ghost" data-do="ai"${n ? '' : ' disabled'}>Write with AI (optional, paid)</button>
          <select data-bulk="fulfillment" aria-label="How you have the chosen ones"${n ? '' : ' disabled'}>${options([['in_hand', 'I have them in hand'], ['wholesale', 'A supplier ships them']], '', 'How you have them…')}</select>
          <select data-bulk="supplier_id" aria-label="Supplier of the chosen ones"${n && S.suppliers.length ? '' : ' disabled'}>${options(S.suppliers.map(s => [s.id, s.name]), '', 'Supplier…')}</select>
          <select data-bulk="condition" aria-label="Condition of the chosen ones"${n ? '' : ' disabled'}>${options(L.CONDITIONS.map(c => [c[1], c[2]]), '', 'Condition…')}</select>
        </div>
        <div class="ls-note" id="ls-saved" style="margin-bottom:8px;" role="status">${esc(stateText())}</div>
        <div class="ls-head"><span></span><span></span><span>Title</span><span>Price</span><span>Qty</span><span>Cost</span><span>Profit</span><span>How you have it</span><span>Status</span><span></span></div>`;
        out += drafts.map(draftHtml).join('');
      } else out += `<div class="card ls-note">No drafts for ${esc(a.name)} yet. Paste a few products above to start.</div>`;
    } else if (drafts.length) out += `<div class="sec">Drafts (${drafts.length})</div>${drafts.map(doneHtml).join('')}`;
    if (moving.length) out += `<div class="sec">In the queue (${moving.length})</div>${moving.map(doneHtml).join('')}`;
    if (live.length) out += `<div class="sec">Live (${live.length})</div>${live.map(doneHtml).join('')}`;
    if (ended.length) out += `<details class="ls-det" id="ls-ended"${$('#ls-ended')?.open ? ' open' : ''} style="margin-top:14px;"><summary>Ended (${ended.length})</summary><div>${ended.map(doneHtml).join('')}</div></details>`;
    $('#ls-list').innerHTML = out;
  }

  /** While typing: refresh what depends on the text, leave the fields alone. */
  function refresh(i) {
    const el = [...root.querySelectorAll('[data-item]')].find(x => x.dataset.item === i.id);
    if (!el) return;
    const list = issues(i), put = (name, html) => { const x = el.querySelector(`[data-live="${name}"]`); if (x) x.innerHTML = html; };
    put('count', countHtml(i)); put('profit', profitHtml(i)); put('state', stateHtml(i, list)); put('fix', fixHtml(i, list)); put('warn', warnHtml(i));
    paintState();
  }

  function paintPanels() {
    const a = current(), box = $('#ls-settings'), sup = $('#ls-suppliers');
    box.style.display = a ? '' : 'none';
    if (a) box.querySelector('summary').textContent = `Publishing settings for ${a.name}`;
    if (a && box.open) {
      const s = S.settings[a.id] || {}, st = S.setup[a.id], set = !!(s.payment_policy_id && s.return_policy_id && s.fulfillment_policy_id && s.location_key);
      const pick = (label, field, list, empty) => `<div class="fgrp"><label for="ls-${field}">${label}</label><select id="ls-${field}" data-set="${field}" data-k="set:${field}">${options(list.map(x => [x.id || x.key, x.name]), s[field], list.length ? 'Choose…' : empty)}</select></div>`;
      const none = st && !st.busy && !st.error && !(st.payment.length && st.returns.length && st.shipping.length);
      box.lastElementChild.innerHTML = `
        <div class="ls-note" style="margin-bottom:9px;">${set ? `Payment, return and shipping policies and the ship-from place are saved for ${esc(a.name)}.` : `Choose which eBay business policies new listings on ${esc(a.name)} use. You do this once.`}</div>
        ${!st || st.error ? `${st?.error ? bar('bad', esc(st.error)) : ''}<button type="button" class="btn btn-ghost" data-do="setup"${A.ebay(a.id) && canSave() ? '' : ' disabled'}>${set ? 'Change them' : 'Get them from eBay'}</button>` : st.busy ? '<div class="ls-note">Asking eBay…</div>' : `
          ${none ? bar('warn', `${esc(a.name)} is missing ${esc([!st.payment.length && 'a payment', !st.returns.length && 'a return', !st.shipping.length && 'a shipping'].filter(Boolean).join(', '))} policy on eBay. ${st.optIn ? '<a href="https://www.ebay.com/bp/policyoptin" target="_blank" rel="noopener">Turn on business policies</a>, then ' : ''}<a href="https://www.ebay.com/bp/manage" target="_blank" rel="noopener">create ${st.optIn ? 'them' : 'it'} on eBay</a> while signed in as ${esc(A.ebay(a.id)?.username || a.name)}, and come back here.`, '<button type="button" class="btn btn-ghost" data-do="setup">Check again</button>') : ''}
          <div class="form-grid fg4">${pick('Payment policy', 'payment_policy_id', st.payment, 'None on eBay yet')}${pick('Return policy', 'return_policy_id', st.returns, 'None on eBay yet')}${pick('Shipping policy', 'fulfillment_policy_id', st.shipping, 'None on eBay yet')}${pick('Ships from', 'location_key', st.locations, 'Add a ZIP code below')}</div>
          <div class="ls-acts" style="margin-bottom:10px;"><input id="ls-zip" data-k="set:zip" inputmode="numeric" maxlength="10" placeholder="ZIP code" aria-label="Ship-from ZIP code" style="width:110px;" value="${esc(st.zip || '')}"><button type="button" class="btn btn-ghost" data-do="addzip">Add ship-from place on eBay</button></div>`}
        <div class="fgrp" style="max-width:230px;margin-top:10px;"><label for="ls-limit">New listings in 24 hours, at most</label><input id="ls-limit" data-set="daily_limit" data-k="set:daily_limit" inputmode="numeric" value="${esc(s.daily_limit ?? L.DEFAULT_DAILY)}"${canSave() ? '' : ' disabled'}></div>
        <label class="ls-check"><input type="checkbox" data-warmup${S.warmup?.[a.id] ? ' checked' : ''}${canSave() ? '' : ' disabled'}><span>Warm up this account: 1 new listing on the first day, then 2, 4, 8 and so on, up to the number above. For new eBay accounts.</span></label>`;
      if (S.warmup === undefined && canSave()) { S.warmup = null; A.db().auth.getUser().then(({ data }) => { S.warmup = data?.user?.user_metadata?.fl_warmup || {}; paintPanels(); }).catch(() => { S.warmup = undefined; }); }
    }
    if (sup.open) {
      const e = S.editSupplier, v = e || {};
      const f = (label, name, type = 'text', more = '') => `<div class="fgrp"><label for="ls-s-${name}">${label}</label><input id="ls-s-${name}" type="${type}" data-sup="${name}" data-k="sup:${name}" value="${esc(v[name] ?? '')}" ${more}></div>`;
      sup.lastElementChild.innerHTML = `
        <div class="ls-note" style="margin-bottom:9px;">eBay allows dropshipping only from a wholesale supplier you have an agreement with. Write down what the agreement is and its date: without both, items this supplier ships can't be published.</div>
        ${S.suppliers.length ? `<div class="ls-wrap"><table><thead><tr><th>Name</th><th>Agreement</th><th>Orders by</th><th></th></tr></thead><tbody>${S.suppliers.map(s => `<tr><td>${esc(s.name)}</td><td>${L.hasAgreement(s) ? `On file, ${esc(s.agreement_date)}` : '<span class="ls-neg">Not on file</span>'}</td><td>${s.order_method === 'api' ? 'API' : 'CSV file'}</td><td style="white-space:nowrap;"><button type="button" class="btn btn-ghost" data-do="editsupplier" data-id="${esc(s.id)}">Edit</button> <button type="button" class="btn btn-ghost" data-do="dropsupplier" data-id="${esc(s.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : ''}
        ${e ? `<div class="form-grid fg3">${f('Name', 'name', 'text', 'maxlength="80"')}${f('Contact email', 'contact_email', 'email')}${f('Agreement date', 'agreement_date', 'date')}</div>
          <div class="form-grid"><div class="fgrp"><label for="ls-s-agreement_note">What the agreement is (for example "Reseller agreement signed by email, PDF in Documents")</label><textarea id="ls-s-agreement_note" rows="2" data-sup="agreement_note" data-k="sup:agreement_note">${esc(v.agreement_note ?? '')}</textarea></div></div>
          <div class="form-grid fg2"><div class="fgrp"><label for="ls-s-order_method">How you send orders</label><select id="ls-s-order_method" data-sup="order_method">${options([['csv', 'CSV file'], ['api', 'API']], v.order_method || 'csv')}</select></div>${f('Product feed link (optional)', 'feed_url', 'url')}</div>
          <div class="ls-acts"><button type="button" class="btn btn-primary" data-do="savesupplier">Save supplier</button><button type="button" class="btn btn-ghost" data-do="cancelsupplier">Cancel</button></div>`
    : `<button type="button" class="btn btn-ghost" data-do="newsupplier"${canSave() ? '' : ' disabled'}>+ Add a supplier</button>`}`;
    }
  }

  // ── Dialog ──────────────────────────────────────────────────
  // { title, body (html), ok, onOk, danger, type: text that has to be typed first }
  function openModal(m) { S.modal = m; paintModal(); }
  function closeModal() { S.modal = null; paintModal(); }
  function paintModal() {
    const m = S.modal, el = $('#ls-modal');
    el.classList.toggle('open', !!m);
    if (!m) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="modal" style="width:520px;"><div class="modal-header"><div class="modal-title" id="ls-modal-title">${esc(m.title)}</div>${m.busy ? '' : '<button type="button" class="modal-close" data-do="closemodal" aria-label="Close">' + FLPages.icon('x') + '</button>'}</div>
      <div class="modal-body ls-modal-text">${m.body}${m.type ? `<label for="ls-typed" style="display:block;margin:6px 0 4px;">Type <b>${esc(m.type)}</b> to confirm</label><input id="ls-typed" autocomplete="off" autocapitalize="off" spellcheck="false">` : ''}</div>
      <div class="modal-footer">${m.busy ? '' : `<button type="button" class="btn btn-ghost" data-do="closemodal">${m.ok ? 'Cancel' : 'Close'}</button>`}${m.ok ? `<button type="button" class="btn ${m.danger ? 'ls-red' : 'btn-primary'}" data-do="modalok"${m.type || m.busy || m.off ? ' disabled' : ''}>${esc(m.ok)}</button>` : ''}</div></div>`;
    if (!m.busy) (el.querySelector('#ls-typed') || el.querySelector('.modal-footer .btn'))?.focus();
  }

  // ── Category, AI writing, photos ────────────────────────────
  async function loadCategory(id) {
    if (!S.categories[id]) S.categories[id] = await A.api('/api/ebay-list', { action: 'category', id });
    return S.categories[id];
  }
  async function setCategory(i, cat) {
    i.data.category = cat;
    i.data.required = [];
    touch(i);
    if (cat) {
      const info = await loadCategory(cat.id);
      if (i.data.category?.id === cat.id) i.data.required = info.aspects.filter(a => a.required).map(a => a.name);
      touch(i);
    }
  }
  async function suggest(list) {
    let failed = '';
    for (const i of list) {
      try {
        const r = await A.api('/api/ebay-list', { action: 'categories', q: i.title });
        S.suggestions[i.id] = r.categories;
        if (!i.data.category && r.categories[0]) await setCategory(i, r.categories[0]);
        if (!r.categories.length) failed = `eBay has no category suggestion for "${i.title}". Try a plainer title.`;
      } catch (err) { failed = err.message; break; }
      paint();
    }
    S.message = failed || (list.length > 1 ? 'The first suggestion was filled in where there was no category. Check each one.' : '');
    paint();
  }

  async function writeWithAi(list) {
    for (let n = 0; n < list.length; n += 5) {
      const part = list.slice(n, n + 5);
      S.message = `Writing ${n + 1} to ${n + part.length} of ${list.length}…`; paintTop();
      let r;
      try { r = await A.api('/api/write-listing', { items: part.map(i => ({ facts: i.data.facts, condition: i.data.condition })) }); }
      catch (err) { S.message = err.message; return paint(); }
      part.forEach((i, x) => {
        const w = r.items[x];
        if (!w || !editable(i)) return;
        i.title = w.title;
        Object.assign(i.data, { specifics: w.specifics, description: w.description, ai: true, ok: {} });   // new wording: every warning has to be ticked again
        S.open.add(i.id);
        touch(i);
      });
      paint();
    }
    S.message = 'Done. Words that are not in your facts are listed as warnings. Read everything before you publish.';
    paint();
  }

  /** Smaller, upright, and without the place and time a phone stores inside a photo. */
  async function shrink(file) {
    let pic;
    try { pic = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('This format can\'t be read here. Save it as JPG.'); }
    if (Math.max(pic.width, pic.height) < 500) throw new Error('Too small. eBay needs 500 pixels or more.');
    const scale = Math.min(1, 1600 / Math.max(pic.width, pic.height)), c = document.createElement('canvas');
    c.width = Math.round(pic.width * scale); c.height = Math.round(pic.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(pic, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.86);
  }
  async function sendPhotos(i) {
    const waiting = S.pending[i.id] || [], account = A.account(i.account_id);
    if (waiting.sending) return;
    waiting.sending = true;
    let p;
    while ((p = waiting.find(x => !x.error && !x.white))) {
      try {
        if (i.data.photos.length >= L.MAX_PHOTOS) throw new Error(`eBay allows ${L.MAX_PHOTOS} photos.`);
        if (!p.image) { p.image = await shrink(p.file); paint(); }
        if (p.clean) {   // then it waits for a look, and the next photo goes on
          p.clean = false; p.cleaning = true; paint();
          p.white = await FLPhotoClean.white(p.image).catch(() => null); p.cleaning = false;
          if (!p.white) p.error = 'The product could not be told from its background. Try again sends the photo as it is.';
          paint(); continue;
        }
        const r = await call(account, 'photo', { image: p.image, mine: i.data.photos_ok === true });
        S.thumbs[r.url] = p.image;
        i.data.photos.push({ url: r.url, proof: r.proof });
        waiting.splice(waiting.indexOf(p), 1);
        touch(i);
      } catch (err) { p.error = err.message; }
      paint();
    }
    waiting.sending = false;
  }

  // ── Publishing ──────────────────────────────────────────────
  const whoHtml = a => `<p class="ls-big">${esc(a.name)}${A.ebay(a.id)?.username ? ` <span class="ls-note">eBay login ${esc(A.ebay(a.id).username)}</span>` : ''}</p>`;

  async function askPublish() {
    const a = current();
    if (!a) return;
    if (!canSave()) return openModal({ title: 'Not possible yet', body: `<p>${esc(A.whyNot() || 'This page needs the database upgrade first.')} Nothing can be published until then.</p>` });
    if (!A.ebay(a.id)) return openModal({ title: `${a.name} is not connected`, body: '<p>Connect this account with eBay at the top, then come back.</p>' });
    await save();
    const chosen = inView().filter(i => editable(i) && S.sel.has(i.id));
    if (chosen.some(i => S.dirty.has(i.id) || S.unsaved.has(i.id))) return openModal({ title: 'Not saved yet', body: '<p>Some of these changes are not saved. Check your connection and try again.</p>' });
    const ready = chosen.filter(i => !issues(i).length), not = chosen.filter(i => issues(i).length);
    if (!ready.length) {
      not.forEach(i => S.open.add(i.id)); paint();
      return openModal({ title: 'Nothing is ready yet', body: `<p>${not.length === 1 ? 'This listing still needs' : `These ${not.length} listings still need`} something. What is missing is listed under each one.</p>` });
    }
    const s = S.settings[a.id];
    if (!(s?.payment_policy_id && s.return_policy_id && s.fulfillment_policy_id && s.location_key)) {
      $('#ls-settings').open = true; paintPanels();
      return openModal({ title: 'One thing first', body: `<p>Choose the payment, return and shipping policies and the ship-from place for ${tag(a)} under Publishing settings.</p>` });
    }
    if (!S.unlocked && (ready.length > 1 || S.items.some(i => L.ACTIVE.includes(i.status)))) {
      return openModal({ title: 'One listing first', body: S.items.some(i => L.ACTIVE.includes(i.status))
        ? '<p>Your first listing is on its way or live. Look at it on eBay, then press "Looks right, unlock bulk publishing" at the top of this page.</p>'
        : `<p>You chose ${ready.length}. Publish one listing first and look at it on eBay. After that you can unlock publishing many at once.</p>` });
    }
    openModal({
      title: 'Publish to eBay', ok: `Publish ${plural(ready.length, 'listing')} to ${a.name}`,
      body: `<p>This puts ${plural(ready.length, 'listing')} for sale on</p>${whoHtml(a)}<ul class="ls-list">${ready.slice(0, 20).map(i => `<li>${esc(i.title)}, ${A.money(i.price)}, quantity ${esc(i.quantity)}</li>`).join('')}${ready.length > 20 ? `<li>and ${ready.length - 20} more</li>` : ''}</ul>
        ${not.length ? `<p style="margin-top:9px;">${plural(not.length, 'other')} you chose ${not.length === 1 ? 'is' : 'are'} not ready and stay${not.length === 1 ? 's' : ''} here as ${not.length === 1 ? 'a draft' : 'drafts'}.</p>` : ''}<p style="margin-top:9px;" class="ls-note">eBay may charge insertion or other fees under your account's plan.</p>`,
      onOk: () => { closeModal(); runQueue(a, ready); },
    });
  }

  function askResume() {
    const a = current(), list = S.items.filter(i => i.account_id === a.id && ['publishing', 'queued'].includes(i.status)).sort((x, y) => (y.status === 'publishing') - (x.status === 'publishing'));
    openModal({ title: 'Continue the queue', ok: `Continue on ${a.name}`, body: `<p>This publishes ${plural(list.length, 'listing')} that ${list.length === 1 ? 'is' : 'are'} still in the queue on</p>${whoHtml(a)}<ul class="ls-list">${list.slice(0, 20).map(i => `<li>${esc(i.title)}</li>`).join('')}</ul>`, onOk: () => { closeModal(); runQueue(a, list); } });
  }

  async function runQueue(a, list) {
    if (S.run && !S.run.finished) return;
    const account = { id: a.id, name: a.name };   // as confirmed. The server refuses if the account is called something else by now
    S.message = '';
    const run = S.run = { account, stop: false, finished: false, halt: '', items: list.map(i => ({ id: i.id, title: i.title, state: 'waiting', note: '' })) };
    const wait = async ms => { for (let t = 0; t < ms && !run.stop; t += 250) await new Promise(r => setTimeout(r, 250)); };
    paint();
    try {
      const fresh = list.filter(editable).map(i => i.id);
      for (let n = 0; n < fresh.length; n += 50) {
        const { results } = await call(account, 'queue', { listings: fresh.slice(n, n + 50) });
        for (const r of results) {
          const it = run.items.find(x => x.id === r.id), i = item(r.id);
          if (r.ok) { i.status = 'queued'; S.sel.delete(i.id); } else Object.assign(it, { state: 'skipped', note: r.problems.join(' ') });
        }
      }
      paint();
      for (const it of run.items) {
        if (it.state !== 'waiting') continue;
        if (run.stop || run.halt) break;
        it.state = 'working'; it.note = 'Being published…';
        if (item(it.id)) item(it.id).status = 'publishing';   // from here on "End all listings" has to be on screen
        paintTop();
        for (let tries = 0; ; tries++) {
          try {
            const r = await call(account, 'publish', { listing: it.id });
            Object.assign(it, { state: 'live', note: 'Live.', link: r.link });
            Object.assign(item(it.id) || {}, { status: 'live', ebay_listing_id: r.listingId, published_at: r.publishedAt, last_error: null });
            break;
          } catch (err) {
            const ms = L.retryWait(err, tries);
            if (ms !== null && !run.stop) {
              it.note = `${err.message} Trying again in ${ms / 1000} seconds (${tries + 1} of 3).`; paintTop();
              await wait(ms);
              if (!run.stop) continue;
            }
            const everyone = L.stopsQueue(err) || L.retryWait(err, 0) !== null;   // eBay stayed down, or the account itself has a problem
            Object.assign(it, everyone ? { state: 'waiting', note: '' } : { state: 'failed', note: err.message });
            if (everyone) run.halt = err.message; else if (item(it.id)) Object.assign(item(it.id), { status: 'failed', last_error: err.message });
            break;
          }
        }
        paint();
        if (!run.stop && !run.halt) await wait(1000);
      }
    } catch (err) { run.halt = err.message; }
    if (run.stop) await takeOut(account.id);
    run.finished = true;
    await load();
    paint();
  }

  async function takeOut(accountId) {
    try {
      const { error } = await A.db().from('listings').update({ status: 'draft' }).eq('account_id', accountId).eq('status', 'queued').select('id');
      if (error) throw error;
      S.items.forEach(i => { if (i.account_id === accountId && i.status === 'queued') i.status = 'draft'; });
    } catch { S.message = 'The queue could not be emptied. Check your connection and try again.'; }
  }

  function askUnlock(id) {
    const i = item(id), a = A.account(i.account_id);
    openModal({
      title: 'Unlock bulk publishing', ok: 'Yes, it looks right. Unlock', body: `<p>Did you open <a href="${esc(L.ebayLink(i.ebay_listing_id))}" target="_blank" rel="noopener">${esc(i.title)}</a> on eBay and check the title, photos, price, shipping and returns?</p><p>After this you can publish many listings at once, up to your daily limit.</p>`,
      onOk: async () => {
        S.modal.busy = true; paintModal();
        try { await call(a, 'unlock', { listing: id, looked: true }); S.unlocked = true; closeModal(); A.toast('Bulk publishing is unlocked'); }
        catch (err) { openModal({ title: 'Not unlocked', body: `<p>${esc(err.message)}</p>` }); }
        paint();
      },
    });
  }

  // ── Ending ──────────────────────────────────────────────────
  const RESULT = { ended: 'Ended', already_ended: 'Was already ended', never_live: 'Was not live' };

  function askEndAll() {
    const a = current(), n = S.items.filter(i => i.account_id === a.id && ['live', 'publishing'].includes(i.status)).length;
    openModal({
      title: 'End all listings', ok: `End all on ${a.name}`, danger: true, type: a.name,
      body: `<p>This stops the queue and then ends every live listing that FlipLedger made on</p>${whoHtml(a)}<p>That is ${plural(n, 'listing')} right now. Listings made outside FlipLedger are not touched. Other accounts are not touched. Ended listings can be listed again later as new ones.</p>`,
      onOk: () => endAll({ id: a.id, name: a.name }),   // the name as it was shown and typed
    });
  }
  async function endAll(account) {
    const a = account, rows = [];
    if (S.run && S.run.account.id === a.id) S.run.stop = true;
    let list, note = '';
    const show = done => openModal({
      title: `End all listings on ${a.name}`, busy: !done,
      ok: done && rows.some(r => !r.ok) ? 'Try the rest again' : '', danger: true, onOk: () => endAll(account),
      body: `<p>${done ? note : list ? `${rows.length} of ${list.length} done…` : 'Stopping the queue…'}</p><ul class="ls-list">${rows.map(r => `<li>${esc(r.title)}: ${r.ok ? '' : '<b class="ls-neg">'}${esc(r.text)}${r.ok ? '' : '</b>'}</li>`).join('')}</ul>`,
    });
    show(false);
    try { list = (await call(account, 'end_all')).listings; }
    catch (err) { note = `${esc(err.message)} Nothing was ended. You can also end listings yourself in <a href="https://www.ebay.com/sh/lst/active" target="_blank" rel="noopener">eBay's Seller Hub</a>.`; rows.push({ title: a.name, ok: false, text: 'not ended' }); return show(true); }
    show(false);
    const todo = [...list], again = [];
    const worker = async () => {
      let l;
      while ((l = todo.shift())) {
        try {
          const r = await call(account, 'end', { listing: l.id });
          if (r.checkAgain) again.push(l.title);
          rows.push({ title: l.title, ok: true, text: RESULT[r.result] });
        } catch (err) { rows.push({ title: l.title, ok: false, text: err.message }); }
        show(false);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const bad = rows.filter(r => !r.ok).length;
    note = bad ? `${plural(bad, 'listing')} could not be ended. Try again, or end ${bad === 1 ? 'it' : 'them'} in <a href="https://www.ebay.com/sh/lst/active" target="_blank" rel="noopener">eBay's Seller Hub</a>.` : `Done. Nothing FlipLedger made is live on ${tag(a)} any more.`;
    if (again.length) S.endAgain.add(a.id); else if (!bad) S.endAgain.delete(a.id);
    if (again.length) note += ` ${plural(again.length, 'listing')} ${again.length === 1 ? 'was' : 'were'} being published at that moment. Press "End all listings" once more in two minutes to be certain.`;
    await load();
    show(true); paint();
  }
  function askEndOne(id) {
    const a = current(), i = item(id);
    openModal({
      title: 'End this listing', ok: `End it on ${a.name}`, danger: true, body: `<p>This takes "${esc(i.title)}" off eBay on</p>${whoHtml(a)}`,
      onOk: async () => {
        S.modal.busy = true; paintModal();
        try { const r = await call(a, 'end', { listing: id }); closeModal(); A.toast(RESULT[r.result]); } catch (err) { openModal({ title: 'Not ended', body: `<p>${esc(err.message)}</p>` }); }
        await load(); paint();
      },
    });
  }

  // ── Research, settings, suppliers ───────────────────────────
  async function askResearch() {
    const a = current(), db = A.db();
    if (!db) return openModal({ title: 'Add from Research', body: `<p>${esc(A.whyNot())}</p>` });
    openModal({ title: 'Add from Research', body: '<p>Loading…</p>', busy: true });
    let rows;
    try {
      const { data, error } = await db.from('research_items').select('id,account_id,title,source,source_url,cost,shipping_cost,target_price,note').order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      rows = data.filter(r => !r.account_id || r.account_id === a.id);
    } catch (err) { return openModal({ title: 'Add from Research', body: `<p>${NOT_THERE.includes(err?.code) ? 'The Research page needs its database upgrade first.' : 'Your research could not be loaded. Try again.'}</p>` }); }
    if (!rows.length) return openModal({ title: 'Add from Research', body: `<p>There is nothing saved on the Research page for ${esc(a.name)} yet.</p>` });
    openModal({
      title: 'Add from Research', ok: `Add the ticked ones to ${a.name}`,
      body: `<p class="ls-note">Pictures are left out: add your own. Check that each name describes your item in your own words.</p>${rows.map((r, n) => `<label class="ls-check"><input type="checkbox" data-research="${n}"><span>${esc(r.title)}<br><span class="ls-note">${esc({ amazon: 'Amazon: only when in hand', ebay: 'eBay' }[r.source] || 'Other')}${r.cost != null ? ` · cost ${A.money(r.cost)}` : ''}${r.target_price != null ? ` · price ${A.money(r.target_price)}` : ''}</span></span></label>`).join('')}`,
      onOk: () => {
        const picked = [...root.querySelectorAll('[data-research]:checked')].map(x => L.fromResearch(rows[+x.dataset.research]));
        closeModal(); addListings(picked); addNote(picked.length ? [`${plural(picked.length, 'draft')} added.`] : []); paint();
      },
    });
  }
  const addNote = notes => { $('#ls-addnote').textContent = notes.join(' '); };

  function addText(text, csv) {
    const r = L.parseBatch(text, { csv, suppliers: S.suppliers });
    if (r.items.length) addListings(r.items);
    addNote([r.items.length ? `${plural(r.items.length, 'draft')} added below.` : '', ...r.notes].filter(Boolean));
    paint();
    return r.items.length;
  }

  async function getSetup() {
    const a = current(), keepZip = S.setup[a.id]?.zip;
    S.setup[a.id] = { busy: true }; paintPanels();
    try {
      const st = S.setup[a.id] = { ...await call(a, 'setup'), zip: keepZip };
      // One choice only: fill it in, so there is less to click.
      for (const [f, list] of [['payment_policy_id', st.payment], ['return_policy_id', st.returns], ['fulfillment_policy_id', st.shipping], ['location_key', st.locations]]) {
        if (list.length === 1 && !S.settings[a.id]?.[f]) await setSetting(a, f, list[0].id || list[0].key);
      }
    } catch (err) { S.setup[a.id] = { error: err.message }; }
    paintPanels();
  }
  async function setSetting(a, field, value) {
    const next = { ...S.settings[a.id], account_id: a.id, [field]: value || null };
    if (field === 'daily_limit') next.daily_limit = Math.min(200, Math.max(1, parseInt(value, 10) || L.DEFAULT_DAILY));
    const row = Object.fromEntries(['account_id', 'payment_policy_id', 'return_policy_id', 'fulfillment_policy_id', 'location_key', 'daily_limit'].filter(f => next[f] !== undefined).map(f => [f, next[f]]));
    let error;
    try { ({ error } = await A.db().from('lister_settings').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'user_id,account_id' })); } catch (err) { error = err; }
    if (error) { S.message = 'That setting was not saved. Try again.'; paintTop(); } else { S.settings[a.id] = next; A.toast(`Saved for ${a.name}`); }
    paintPanels();
  }
  async function setWarmup(a, on) {
    const next = { ...S.warmup, [a.id]: on };
    let error;
    try { ({ error } = await A.db().auth.updateUser({ data: { fl_warmup: next } })); } catch (err) { error = err; }
    if (error) { S.message = 'That setting was not saved. Try again.'; paintTop(); } else { S.warmup = next; A.toast(on ? `${a.name} warms up` : `No warm-up for ${a.name}`); }
    paintPanels();
  }
  function askZip() {
    const a = current(), zip = $('#ls-zip').value.trim();
    if (!/^\d{5}(-\d{4})?$/.test(zip)) return openModal({ title: 'ZIP code', body: '<p>Type a US ZIP code, for example 10001.</p>' });
    openModal({
      title: 'Add a ship-from place', ok: `Add ${zip} to ${a.name}`, body: `<p>This saves ${esc(zip)} on eBay as a place you ship from, for</p>${whoHtml(a)}`,
      onOk: async () => {
        S.modal.busy = true; paintModal();
        try { const { key } = await call(a, 'location', { postal: zip }); closeModal(); await setSetting(a, 'location_key', key); await getSetup(); } catch (err) { openModal({ title: 'Not added', body: `<p>${esc(err.message)}</p>` }); }
      },
    });
  }

  async function saveSupplier() {
    const e = S.editSupplier, row = { updated_at: new Date().toISOString() };
    for (const f of ['name', 'agreement_note', 'agreement_date', 'contact_email', 'order_method', 'feed_url']) row[f] = String(e[f] ?? '').trim() || null;
    row.order_method = row.order_method || 'csv';
    if (!row.name) return openModal({ title: 'Supplier', body: '<p>Give the supplier a name.</p>' });
    if (row.feed_url && !L.safeUrl(row.feed_url)) return openModal({ title: 'Supplier', body: '<p>The feed link has to start with https://</p>' });
    const table = A.db().from('suppliers');
    let error, data;
    try { ({ error, data } = await (e.id ? table.update(row).eq('id', e.id) : table.insert(row)).select('*')); } catch (err) { error = err; }
    if (error) return openModal({ title: 'Not saved', body: `<p>${error.code === '23505' ? 'You already have a supplier with this name.' : 'The supplier could not be saved. Try again.'}</p>` });
    S.suppliers = [...S.suppliers.filter(s => s.id !== e.id), ...data].sort((x, y) => x.name.localeCompare(y.name));
    S.editSupplier = null;
    paint();
  }
  function askDropSupplier(id) {
    const s = S.suppliers.find(x => x.id === id);
    openModal({
      title: 'Delete supplier', ok: 'Delete', danger: true, body: `<p>Delete ${esc(s.name)} and its agreement note? This can't be undone.</p>`,
      onOk: async () => {
        let error; try { ({ error } = await A.db().from('suppliers').delete().eq('id', id)); } catch (err) { error = err; }
        if (error) return openModal({ title: 'Not deleted', body: `<p>${error.code === '23503' ? 'Listings still use this supplier, so it stays.' : 'The supplier could not be deleted. Try again.'}</p>` });
        S.suppliers = S.suppliers.filter(x => x.id !== id); closeModal(); paint();
      },
    });
  }
  function askRemove(id) {
    const i = item(id);
    if (i.ebay_offer_id) return openModal({ title: 'Kept on record', body: '<p>This one has been sent to eBay before, so it stays here. That way "End all listings" can always find it.</p>' });
    openModal({
      title: 'Delete this draft', ok: 'Delete', danger: true, body: `<p>Delete "${esc(i.title || 'this draft')}"? This can't be undone.</p>`,
      onOk: async () => {
        if (!S.unsaved.has(id)) {
          let error; try { ({ error } = await A.db().from('listings').delete().eq('id', id)); } catch (err) { error = err; }
          if (error) return openModal({ title: 'Not deleted', body: '<p>The draft could not be deleted. Try again.</p>' });
        }
        S.items = S.items.filter(x => x.id !== id);
        [S.dirty, S.unsaved, S.sel, S.open].forEach(s => s.delete(id));
        closeModal(); paint();
      },
    });
  }

  // ── Clicks and typing ───────────────────────────────────────
  const DO = {
    paste() { if (addText($('#ls-paste').value, false)) $('#ls-paste').value = ''; },
    research: askResearch, publish: askPublish, resume: askResume, endall: askEndAll, setup: getSetup, addzip: askZip, savesupplier: saveSupplier,
    unlock: b => askUnlock(b.dataset.id), endone: b => askEndOne(b.dataset.id), remove: b => askRemove(b.dataset.id), editsupplier: b => { S.editSupplier = { ...S.suppliers.find(s => s.id === b.dataset.id) }; paintPanels(); }, dropsupplier: b => askDropSupplier(b.dataset.id),
    newsupplier() { S.editSupplier = {}; paintPanels(); $('#ls-s-name').focus(); }, cancelsupplier() { S.editSupplier = null; paintPanels(); },
    async unqueue() { await takeOut(current().id); paint(); }, stoprun() { S.run.stop = true; paintTop(); }, closerun() { S.run = null; paint(); }, clearmessage() { S.message = ''; paintTop(); },
    open(b) {
      const id = b.dataset.id, i = item(id), cat = i.data.category?.id;
      if (S.open.has(id)) S.open.delete(id); else S.open.add(id);
      paint();
      if (S.open.has(id) && cat && !S.categories[cat]) loadCategory(cat).then(paint, () => {});   // only for the value lists: the draft works without
    },
    suggest: b => suggest([item(b.dataset.id)]),
    suggestall: () => suggest(inView().filter(i => editable(i) && S.sel.has(i.id) && !i.data.category)),
    rebuild(b) {
      const i = item(b.dataset.id), d = i.data;
      i.title = L.buildTitle(d.facts);
      Object.assign(d, { specifics: L.buildSpecifics(d.facts), condition: d.condition || L.conditionFrom(L.parseFacts(d.facts).condition), ai: false });
      d.description = L.buildDescription(d.facts, d.condition, d.condition_note);
      touch(i); paint();
    },
    ai() {
      const list = inView().filter(i => editable(i) && S.sel.has(i.id) && String(i.data.facts || '').trim());
      if (!list.length) return openModal({ title: 'Write with AI', body: '<p>Fill in "Your facts" for the chosen drafts first.</p>' });
      openModal({ title: 'Write with AI', ok: `Rewrite ${plural(list.length, 'draft')}`, body: `<p>This is an optional paid extra. It only works after ANTHROPIC_API_KEY has been added in Vercel. The free builder has already written everything from your facts.</p><p>Going on sends the facts and condition of ${plural(list.length, 'draft')} to Anthropic, and replaces the title, specifics and description. Anything that is not in your facts is shown as a warning.</p>`, onOk: () => { closeModal(); writeWithAi(list); } });
    },
    addspec(b) { const i = item(b.dataset.id); i.data.specifics.push({ name: b.dataset.name || '', value: '' }); paint(); },
    dropspec(b) { const i = item(b.dataset.id); i.data.specifics.splice(+b.dataset.n, 1); touch(i); paint(); },
    dropphoto(b) { const i = item(b.dataset.id); i.data.photos.splice(+b.dataset.n, 1); touch(i); paint(); },
    firstphoto(b) { const i = item(b.dataset.id); i.data.photos.unshift(...i.data.photos.splice(+b.dataset.n, 1)); touch(i); paint(); },
    droppending(b) { S.pending[b.dataset.id].splice(+b.dataset.n, 1); paint(); },
    retryphoto(b) { S.pending[b.dataset.id][+b.dataset.n].error = ''; paint(); sendPhotos(item(b.dataset.id)); },
    usewhite(b) { const p = S.pending[b.dataset.id][+b.dataset.n]; p.image = p.white; p.white = ''; paint(); sendPhotos(item(b.dataset.id)); },
    useoriginal(b) { S.pending[b.dataset.id][+b.dataset.n].white = ''; paint(); sendPhotos(item(b.dataset.id)); },
    copy(b) {
      const { title, price, quantity, cost, source, source_url, fulfillment, supplier_id, supplier_sku, data } = item(b.dataset.id);
      addListings([{ title, price, quantity, cost, source, source_url, fulfillment, supplier_id, supplier_sku, data: JSON.parse(JSON.stringify(data)) }]); paint();
    },
    closemodal: closeModal,
    modalok() { if (!S.modal.type || typedRight($('#ls-typed').value)) S.modal.onOk(); },
  };
  function onClick(e) {
    const b = e.target.closest('[data-do]');
    if (b && !b.disabled) DO[b.dataset.do]?.(b);
  }

  const number = v => { const t = String(v).trim().replace(/^\$/, ''); return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? Math.round(+t * 100) / 100 : null; };
  const typedRight = v => v.trim().toLowerCase() === S.modal.type.trim().toLowerCase();   // capitals don't matter: it's an emergency button
  function onInput(e) {
    const t = e.target;
    if (t.id === 'ls-typed') { root.querySelector('[data-do="modalok"]').disabled = !typedRight(t.value); return; }
    if (t.id === 'ls-zip') { S.setup[current().id].zip = t.value; return; }
    if (t.dataset.sup) { S.editSupplier[t.dataset.sup] = t.value; return; }
    const i = t.dataset.f && item(t.dataset.id), f = t.dataset.f;
    if (!i || !editable(i) || t.tagName === 'SELECT') return;
    const same = n => s => s.name.trim().toLowerCase() === n.trim().toLowerCase();
    if (['price', 'cost'].includes(f)) i[f] = number(t.value);
    else if (f === 'quantity') i.quantity = /^\d+$/.test(t.value.trim()) ? Math.min(+t.value, 100000) : null;
    else if (['d.ship_cost', 'd.ship_in'].includes(f)) i.data[f.slice(2)] = number(t.value);
    else if (f.startsWith('d.')) i.data[f.slice(2)] = t.value;
    else if (f.startsWith('specname:')) i.data.specifics[+f.slice(9)].name = t.value;
    else if (f.startsWith('specvalue:')) i.data.specifics[+f.slice(10)].value = t.value;
    else if (f.startsWith('aspect:')) {
      const name = f.slice(7), s = i.data.specifics.find(same(name));
      if (s) s.value = t.value; else i.data.specifics.push({ name, value: t.value });
    } else i[f] = t.value;
    touch(i); refresh(i);
  }

  async function onChange(e) {
    const t = e.target, i = t.dataset.id && item(t.dataset.id);
    if (t.id === 'ls-csv') {
      const file = t.files[0]; t.value = '';
      if (!file) return;
      if (file.size > 2e6) return addNote(['That file is too large. Use one under 2 MB.']);
      return void addText(await file.text(), true);
    }
    if ('white' in t.dataset) { S.white = t.checked; return; }
    if ('warmup' in t.dataset) return setWarmup(current(), t.checked);
    if (t.dataset.set) return setSetting(current(), t.dataset.set, t.value);
    if ('selall' in t.dataset) { inView().filter(editable).forEach(x => (t.checked ? S.sel.add(x.id) : S.sel.delete(x.id))); return paint(); }
    if (t.dataset.sel) { if (t.checked) S.sel.add(t.dataset.sel); else S.sel.delete(t.dataset.sel); return paint(); }
    if (t.dataset.bulk) {
      if (!t.value) return;
      for (const x of inView().filter(x => editable(x) && S.sel.has(x.id))) {
        if (t.dataset.bulk === 'condition') { x.data.condition = t.value; if (!x.data.ai) x.data.description = L.buildDescription(x.data.facts, t.value, x.data.condition_note) || x.data.description; } else x[t.dataset.bulk] = t.value;
        if (t.dataset.bulk === 'supplier_id') x.fulfillment = 'wholesale';
        touch(x);
      }
      return paint();
    }
    if (!i || !editable(i)) return;
    if (t.dataset.warn) { i.data.ok = { ...i.data.ok, [t.dataset.warn]: t.checked }; touch(i); return refresh(i); }
    if ('photosok' in t.dataset) { i.data.photos_ok = t.checked; touch(i); return paint(); }
    if ('photos' in t.dataset) {
      const list = S.pending[i.id] = S.pending[i.id] || [];
      list.push(...[...t.files].slice(0, L.MAX_PHOTOS).map(file => ({ file, clean: !!S.white })));
      paint();
      return sendPhotos(i);
    }
    if (t.tagName !== 'SELECT') return;
    if (t.dataset.f === 'category') {
      const cat = (S.suggestions[i.id] || []).find(c => c.id === t.value) || (i.data.category?.id === t.value ? i.data.category : null);
      try { await setCategory(i, cat); } catch (err) { S.message = err.message; }
    } else if (t.dataset.f.startsWith('d.')) i.data[t.dataset.f.slice(2)] = t.value;
    else i[t.dataset.f] = t.value || null;
    touch(i); paint();
  }

  FLPages.register({
    id: 'lister', title: 'Lister', icon: 'tag',
    render(el, app) {
      A = app;
      const who = app.accounts().map(a => a.id).sort()[0] || '';
      if (!S || (S.who && who && S.who !== who)) S = fresh();   // someone else signed in on this device
      S.who = who || S.who;
      if (el !== root) { root = el; skeleton(); }
      paint();
      if (app.db() && Date.now() - S.loadedAt > 30000 && !(S.run && !S.run.finished)) load();
    },
  });
})();
