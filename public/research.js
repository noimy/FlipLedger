// Research page: a seller's active listings, where a product could be bought, and saved matches.
// The thinking is in research-core.js (FLResearch) and profit-core.js (FLProfit); this file shows it.
// Every eBay price on this page is an active listing price, never a sold price, and says so.
(function () {
  'use strict';
  const R = globalThis.FLResearch;
  const PAGE = 'research', STEP = 100, KEEP = 1000;
  const NOT_SOLD = 'active listing prices, not sold prices';
  const AMAZON_RULE = "Research only until it's in hand. eBay does not allow buying from Amazon after a sale and having it shipped to the buyer.";
  const SURE = { exact: 'Exact match', likely: 'Likely match', unsure: 'Unsure match' };
  const $ = id => document.getElementById(id);
  let app = null;

  // Lists are redrawn from here. Forms keep their own text and are never redrawn while someone types.
  const S = { tab: 'find', found: null, seller: '', show: STEP, items: [], sellers: [], sources: [], who: null, loadedAt: 0, trouble: '', edit: null, ticket: 0, repaint: false, hits: new Map(), jobs: new Map(), line: [], looking: false, halt: false, restored: false };

  const esc = v => app.esc(v);
  const usd = n => (n === null || n === undefined ? '—' : app.money(n));
  const day = iso => (iso ? new Date(iso).toLocaleDateString() : '');
  const many = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
  const newId = () => crypto.randomUUID();
  const inView = rows => R.inView(rows, app.view(), app.ALL);
  const cantSave = () => (app.whyNot() || 'Sign in to use this page.').replace('use this page', 'save your research');
  const accountNow = () => (app.view() === app.ALL ? '' : app.view());

  // ── Numbers remembered on this device ──────────────────────
  function prefs() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem('fl_research') || '{}') || {}; } catch { /* start fresh */ }
    const n = (v, or) => R.money(v) ?? or;
    return { min: n(p.min, 5), ad: n(p.ad, 0), tax: n(p.tax, 8), by: n(p.by, 0.01), zip: /^\d{5}$/.test(p.zip || '') ? p.zip : '' };
  }
  function remember(patch) {
    try { localStorage.setItem('fl_research', JSON.stringify({ ...prefs(), ...patch })); } catch { /* only a convenience */ }
  }

  // ── Page ───────────────────────────────────────────────────
  const field = (id, label, control, cls = '') => `<div class="fgrp ${cls}"><label for="${id}">${label}</label>${control}</div>`;
  const input = (id, attrs = '') => `<input id="${id}" autocomplete="off" ${attrs}>`;
  const moneyInput = (id, attrs = '') => input(id, `type="number" inputmode="decimal" min="0" step="0.01" ${attrs}`);

  const CSS = `
    #rs-root .rs-text{font-size:13px;line-height:1.55;color:var(--text2);}
    #rs-root .rs-text ul{margin:4px 0 0 16px;}
    #rs-root .rs-bad{color:var(--red-light);}
    #rs-root .rs-warn{background:var(--yellow-dim);color:var(--yellow-light);border-radius:var(--r);padding:8px 11px;font-size:13px;line-height:1.5;margin-bottom:8px;}
    #rs-root .rs-status:empty,#rs-root .rs-warn:empty,#rs-root .rs-off{display:none;}
    #rs-root .rs-status{margin-top:8px;}
    #rs-root .rs-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;}
    #rs-root .rs-wrap{overflow-x:auto;margin-bottom:10px;}
    #rs-root .rs-go{display:inline-flex;align-items:center;padding:4px 8px;border-radius:4px;border:1px solid var(--border2);color:var(--text2);background:transparent;font-family:var(--font);font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap;cursor:pointer;}
    #rs-root .rs-go:hover{color:var(--accent-light);border-color:var(--accent);}
    #rs-root .rs-thumb{width:44px;height:44px;object-fit:cover;border-radius:4px;background:var(--surface2);display:block;}
    #rs-root .rs-name{color:var(--text);font-weight:500;text-decoration:none;overflow-wrap:anywhere;}
    #rs-root a.rs-name:hover{color:var(--accent-light);}
    #rs-root .rs-meta{font-size:12px;color:var(--text2);margin-top:2px;}
    #rs-root .rs-phrase{display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;}
    #rs-root .rs-phrase .search-inp{width:auto;flex:1 1 200px;min-width:0;background:var(--surface2);}
    #rs-root .rs-main{min-width:300px;}
    #rs-root .rs-num{white-space:nowrap;}
    #rs-root .rs-act .btn{white-space:nowrap;}
    #rs-root .rs-score{display:flex;gap:14px;align-items:flex-start;}
    #rs-root .rs-score .score-ring{color:var(--text2);border-color:var(--border2);}
    #rs-root .rs-reason{display:flex;gap:8px;}
    #rs-root .rs-reason b{color:var(--text);min-width:26px;text-align:right;}
    #rs-root .rs-rivals{max-height:230px;overflow-y:auto;border:1px solid var(--border);border-radius:var(--r);margin-top:8px;}
    #rs-root .rs-rival{display:flex;gap:9px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--border);font-size:13px;color:var(--text2);cursor:pointer;}
    #rs-root .rs-rival:last-child{border-bottom:none;}
    #rs-root .rs-rival span{flex:1;min-width:0;overflow-wrap:anywhere;}
    #rs-root .rs-rival input{accent-color:var(--accent);width:16px;height:16px;flex-shrink:0;}
    #rs-root .rs-hit{display:flex;gap:10px;margin-top:8px;padding:9px;border:1px solid var(--border2);border-radius:var(--r);background:var(--surface2);clear:left;}
    #rs-root .rs-hit>div{flex:1;min-width:0;}
    #rs-root .rs-hit ul{list-style:none;margin:4px 0;}
    #rs-root .rs-hit .rs-row{margin-top:5px;}
    #rs-root .rs-pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:8px 0;}
    #rs-root .rs-pair>div{min-width:0;}
    #rs-root .rs-big{width:100%;height:280px;object-fit:contain;background:#fff;border-radius:var(--r);display:block;margin:4px 0 6px;}
    #rs-root .rs-more{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:5px;margin-bottom:6px;}
    #rs-root .rs-more img{width:100%;height:110px;object-fit:contain;background:#fff;border-radius:4px;}
    #rs-root .rs-pair ul{list-style:none;margin:4px 0;}
    #rs-root .rs-auto{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:0 0 8px;}
    #rs-root .rs-auto label{display:inline-flex;gap:7px;align-items:center;color:var(--text);cursor:pointer;min-height:28px;}
    #rs-root .rs-auto input{accent-color:var(--accent);width:16px;height:16px;}
    #rs-editor{border-color:var(--accent);}
    #rs-editor .card-title{display:flex;justify-content:space-between;align-items:center;gap:8px;outline:none;}
    @media (max-width:768px){
      #rs-root .rs-go,#rs-root .btn,#rs-root .f-btn,#rs-root .modal-close{min-height:36px;}
      #rs-root .rs-go{padding:0 11px;font-size:13px;}
      #rs-root .rs-two{grid-template-columns:1fr 1fr;align-items:end;}
      #rs-root .modal-close{min-width:36px;}
      #rs-root .rs-text,#rs-root .rs-warn{font-size:13.5px;}
      #rs-root .rs-meta{font-size:13px;}
      #rs-root .rs-big{height:170px;}
      #rs-root .rs-more{grid-template-columns:1fr 1fr;}
      #rs-root .rs-more img{height:80px;}
      #rs-root .rs-rival{min-height:40px;}
      /* Rows become blocks, so the buttons aren't off the side of a phone */
      #rs-root .rs-list table,#rs-root .rs-list tbody{display:block;}
      #rs-root .rs-list thead{display:none;}
      #rs-root .rs-list tr{display:block;position:relative;padding:10px 12px;border-bottom:1px solid var(--border);}
      #rs-root .rs-list tr:last-child{border-bottom:none;}
      #rs-root .rs-list td{display:block;border:none;padding:2px 0;font-size:13.5px;}
      #rs-root .rs-list .rs-pic{float:left;margin-right:10px;}
      #rs-root .rs-list .rs-main{min-width:0;}
      #rs-root .rs-list .rs-phrase{clear:left;padding-top:4px;}
      #rs-root .rs-list td[data-l]:not(:empty)::before{content:attr(data-l) ': ';color:var(--text3);}
      #rs-root .rs-list .rs-act{padding-top:7px;}
    }`;

  function build(el) {
    const p = prefs();
    el.innerHTML = `<style>${CSS}</style><div id="rs-root">
      <div class="acct-note" id="rs-note"></div>
      <div class="card" id="rs-editor" style="display:none;"></div>
      <div class="filters" id="rs-tabs"></div>

      <div id="rs-tab-find">
        <div class="sec">Look up an eBay seller</div>
        <form class="card" id="rs-search">
          <div class="form-grid fg4">
            ${field('rs-seller', 'Seller', input('rs-seller', 'placeholder="Username or profile link" autocapitalize="none" spellcheck="false" maxlength="2000"'))}
            ${field('rs-q', 'Keyword', input('rs-q', 'placeholder="e.g. desk lamp" maxlength="100"'))}
            ${field('rs-cat', 'or category', input('rs-cat', 'placeholder="Name, number or link" list="rs-cats" maxlength="2000"'))}
            ${field('rs-zip', 'Your ZIP code', input('rs-zip', `placeholder="Optional, for delivery dates" inputmode="numeric" maxlength="5" value="${p.zip}"`))}
          </div>
          <datalist id="rs-cats">${Object.values(R.CATEGORIES).map(c => `<option value="${app.esc(c)}">`).join('')}</datalist>
          <div class="rs-text">eBay needs a keyword or a category with the seller. Broad categories need a keyword too. Leave the seller empty to search every seller for a keyword. Only active Buy It Now listings are shown: these are ${NOT_SOLD}.</div>
          <div class="form-footer">
            <button type="button" class="btn btn-ghost" data-do="watch-seller">Watch this seller</button>
            <button type="submit" class="btn btn-primary" id="rs-go">Search eBay</button>
          </div>
          <div class="rs-text rs-status" id="rs-status" role="status"></div>
        </form>
        <div class="sec">Or read a CSV file</div>
        <div class="card">
          <div class="rs-row">
            <button type="button" class="btn btn-ghost" data-do="pick-file">Choose a CSV file</button>
            <input type="file" id="rs-file" accept=".csv,.tsv,.txt,text/csv" style="display:none;" aria-label="CSV file">
            <span class="rs-text" style="flex:1 1 240px;">The first row names the columns: title and price are needed; shipping, category, image, link, seller and quantity are used if they are there. The file stays in this browser.</span>
          </div>
          <div class="rs-text rs-status" id="rs-csv" role="status"></div>
        </div>
        <div id="rs-results"></div>
      </div>

      <div id="rs-tab-saved" class="rs-off"><div class="rs-text rs-status" id="rs-savedmsg" role="status" style="margin:0 0 8px;"></div><div class="rs-row" id="rs-finder" style="margin:0 0 8px;"></div><div class="rs-text rs-auto" id="rs-auto"></div><div id="rs-ask"></div><div id="rs-saved"></div></div>

      <div id="rs-tab-sellers" class="rs-off">
        <div class="sec">Add a seller to watch</div>
        <form class="card" id="rs-addseller">
          <div class="form-grid fg3">
            ${field('rs-w-seller', 'Seller', input('rs-w-seller', 'placeholder="Username or profile link" autocapitalize="none" spellcheck="false" maxlength="2000"'))}
            ${field('rs-w-q', 'Keyword to search with', input('rs-w-q', 'placeholder="Optional" maxlength="100"'))}
            ${field('rs-w-note', 'Note', input('rs-w-note', 'placeholder="Optional" maxlength="500"'))}
          </div>
          <div class="form-footer"><button type="submit" class="btn btn-primary">+ Watch seller</button></div>
          <div class="rs-text rs-status" id="rs-sellermsg" role="status"></div>
        </form>
        <div class="sec">Sellers you watch</div>
        <div id="rs-sellers"></div>
      </div>

      <div id="rs-tab-sources" class="rs-off">
        <div class="sec">Add a supplier</div>
        <form class="card" id="rs-addsource">
          <div class="form-grid fg3">
            ${field('rs-s-name', 'Supplier name', input('rs-s-name', 'placeholder="e.g. My wholesaler" maxlength="40"'))}
            ${field('rs-s-url', 'Search link, with {q} where the words go', input('rs-s-url', 'placeholder="https://supplier.example/search?q={q}" autocapitalize="none" spellcheck="false" maxlength="500"'), 'span2')}
          </div>
          <div class="rs-text">Search for anything on the supplier's site, copy the address, and replace your search words with {q}. A button for it then shows next to every product. Suppliers may only ship straight to your buyers if you have a wholesale agreement with them. Anything bought from a store has to be in your hands before you list it.</div>
          <div class="form-footer"><button type="submit" class="btn btn-primary">+ Add supplier</button></div>
          <div class="rs-text rs-status" id="rs-sourcemsg" role="status"></div>
        </form>
        <div class="sec">Your suppliers</div>
        <div id="rs-sources"></div>
      </div>
    </div>`;

    el.addEventListener('click', ev => { const b = ev.target.closest('[data-do]'); if (b) ACTIONS[b.dataset.do]?.(b); });
    el.addEventListener('submit', ev => { ev.preventDefault(); ({ 'rs-search': () => search(), 'rs-addseller': addSeller, 'rs-addsource': addSource })[ev.target.id]?.(); });
    el.addEventListener('input', onInput);
    el.addEventListener('change', onChange);
    el.addEventListener('focusout', () => setTimeout(() => S.repaint && paintFound(), 150));
    el.addEventListener('keydown', ev => { if (ev.key === 'Escape' && S.edit && $('rs-editor').contains(ev.target)) closeEdit(); });
    document.addEventListener('keydown', onKey);
    el.addEventListener('error', ev => { if (ev.target.classList?.contains('rs-thumb')) ev.target.style.visibility = 'hidden'; }, true);
  }

  function render(el, a) {
    app = a;
    if (!$('rs-root')) build(el);
    paint();
    S.loading = load();
  }

  const say = (id, html, bad) => { const el = $(id); el.innerHTML = html; el.classList.toggle('rs-bad', !!bad); };

  // Redraws the lists, not the forms.
  function paint() {
    const n = { saved: inView(S.items).length, sellers: inView(S.sellers).length, sources: S.sources.length };
    $('rs-tabs').innerHTML = [['find', 'Search'], ['saved', `Saved products (${n.saved})`], ['sellers', `Sellers (${n.sellers})`], ['sources', `Suppliers (${n.sources})`]]
      .map(([id, label]) => `<button type="button" class="f-btn${S.tab === id ? ' active' : ''}" aria-pressed="${S.tab === id}" data-do="tab" data-tab="${id}">${label}</button>`).join('');
    for (const id of ['find', 'saved', 'sellers', 'sources']) $('rs-tab-' + id).classList.toggle('rs-off', S.tab !== id);
    $('rs-note').textContent = S.trouble;
    paintFound(); paintSaved(); paintSellers(); paintSources();
  }
  function showTab(id) { S.tab = id; paint(); }

  // ── Database ───────────────────────────────────────────────
  function trouble(error, doing) {
    console.error('Research:', error.code, error.message);
    if (error.code === 'PGRST205' || error.code === '42P01') return 'This page needs the database upgrade first.';
    if (error.code === '23503') return 'That account is no longer there. Reload the page and try again.';
    if (error.code === '23514' || error.code === '22P02') return `Not ${doing}: the database refused one of the values. Check the links and amounts.`;
    return `Not ${doing}. Check your connection and try again.`;
  }
  /** Runs one database call. Returns what to tell the owner if it didn't work, otherwise ''. */
  async function write(doing, call) {
    const db = app.db();
    if (!db) return cantSave();
    try { const { error } = await call(db); return error ? trouble(error, doing) : ''; }
    catch (err) { return trouble(err, doing); }
  }
  // Each new row gets its id here, so pressing Save twice or trying again never makes a second copy.
  const save = (table, row) => write('saved', db => db.from(table).upsert([{ ...row, ...(table === 'research_sources' ? {} : { updated_at: new Date().toISOString() }) }], { onConflict: 'user_id,id' }));
  const update = (table, id, patch) => write('saved', db => db.from(table).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id));
  const remove = (table, id) => write('removed', db => db.from(table).delete().eq('id', id));

  async function load() {
    const db = app.db();
    // Account ids are unique to a login, so this also notices when somebody else signs in.
    const who = db ? app.accounts().map(a => a.id).sort().join() : '';
    if (who !== S.who) {
      if (S.who) closeEdit(true);
      Object.assign(S, { who, items: [], sellers: [], sources: [], loadedAt: 0, hits: new Map(), jobs: new Map(), line: [], halt: S.looking, restored: false });
    }
    if (!db) { S.trouble = `${cantSave()} The CSV import, search links and profit math still work.`; return paint(); }
    if (Date.now() - S.loadedAt < 30000) return;
    S.loadedAt = Date.now();
    const read = table => db.from(table).select('*').order('created_at', { ascending: false }).limit(KEEP);
    try {
      const got = await Promise.all(['research_items', 'research_sellers', 'research_sources'].map(read));
      if (S.who !== who) return;
      const failed = got.find(r => r.error);
      if (failed) { S.trouble = trouble(failed.error, 'loaded').replace('Not loaded.', 'Your saved research could not be loaded.'); S.loadedAt = 0; }
      else {
        [S.items, S.sellers, S.sources] = got.map(r => r.data || []);
        restoreAsks();
        S.trouble = S.items.length === KEEP ? `Only the newest ${KEEP} saved products are shown.` : '';
      }
    } catch (err) { S.trouble = 'Your saved research could not be loaded. Check your connection and open this page again.'; S.loadedAt = 0; console.error('Research:', err.message); }
    paint();
  }

  // ── Search eBay ────────────────────────────────────────────
  const askEbay = body => {
    if (/^Sign in/.test(app.whyNot())) throw new Error('Sign in to search eBay. The CSV import works without signing in.');
    return app.api('/api/ebay-search', { ...body, zip: prefs().zip });
  };
  const withPhrase = i => ({ ...i, phrase: R.cleanPhrase(i.title) });
  const busy = (b, on, label) => { if (!b) return; if (on) { b.dataset.was = b.textContent; b.textContent = label; } else if (b.dataset.was) b.textContent = b.dataset.was; b.disabled = on; };

  async function search(more) {
    const seller = more ? S.found.query.seller : R.readSeller($('rs-seller').value);
    const q = more ? S.found.query.q : $('rs-q').value.trim(), typed = $('rs-cat').value.trim();
    const category = more ? S.found.query.category : R.categoryId(typed);
    if (!more) {
      if (typed && !category) return say('rs-status', 'That category was not recognized. Pick one from the list, or enter the number from an eBay category page.', true);
      if (!seller && !q) return say('rs-status', 'Enter a seller with a keyword or a category.', true);
      if (!q && !category) { say('rs-status', 'Add a keyword or a category as well. eBay does not list a whole shop at once.', true); return $('rs-q').focus(); }
    }
    const ticket = ++S.ticket, b = $('rs-go');
    busy(b, true, 'Searching…'); say('rs-status', 'Asking eBay…');
    try {
      const got = await askEbay({ seller, q, category, offset: more ? S.found.offset + S.found.limit : 0 });
      if (ticket !== S.ticket) return;
      const rows = got.items.map(withPhrase), old = more ? S.found.rows : [], have = new Set(old.map(r => r.restId));
      S.found = { kind: 'ebay', query: { seller, q, category }, rows: [...old, ...rows.filter(r => !have.has(r.restId))], total: got.total, offset: got.offset, limit: got.limit, more: got.more, checkedAt: got.checkedAt };
      if (!more) { S.seller = ''; S.show = STEP; say('rs-csv', ''); }
      say('rs-status', S.found.rows.length ? '' : 'eBay found no active Buy It Now listings for that. Check the username, or try another keyword.');
      paintFound();
      if (!more && seller) noteVisit(seller);
    } catch (err) {
      if (ticket !== S.ticket) return;
      say('rs-status', esc(err.message) + (err.code === 'buy_api_denied' || err.code === 'ebay_limit' ? '<div style="margin-top:6px;"><button type="button" class="btn btn-ghost" data-do="pick-file">Import a CSV instead</button></div>' : ''), true);
    } finally { if (ticket === S.ticket) busy(b, false); }
  }
  /** Notes when the owner last looked at a watched seller, and how many listings there were. The score is never stored. */
  async function noteVisit(seller) {
    const w = S.sellers.find(s => s.seller.toLowerCase() === seller.toLowerCase());
    if (!w) return;
    const f = S.found, patch = { last_checked_at: f.checkedAt, data: { ...w.data, q: f.query.q, category: f.query.category, total: f.total } };
    if (!await update('research_sellers', w.id, patch)) { Object.assign(w, patch); paintSellers(); }
  }

  async function readFile(file) {
    if (file.size > 10e6) return say('rs-csv', 'That file is over 10 MB. Split it into smaller files.', true);
    const bytes = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(bytes);
    if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(bytes);   // how Excel saves a plain CSV
    const got = R.readCsv(text);
    if (got.error) return say('rs-csv', esc(got.error), true);
    S.ticket++; busy($('rs-go'), false); say('rs-status', '');
    S.found = { kind: 'csv', query: {}, rows: got.items.map(withPhrase), total: got.items.length, checkedAt: null };
    S.seller = ''; S.show = STEP;
    const lines = got.skipped.slice(0, 20).map(s => `<li>Line ${s.line}: ${esc(s.why)}</li>`).join('');
    say('rs-csv', `${esc(file.name)}: ${many(got.read, 'row')} read, ${got.items.length} usable${got.skipped.length ? `, ${got.skipped.length} skipped:` : '.'}`
      + (lines ? `<ul>${lines}${got.skipped.length > 20 ? `<li>and ${got.skipped.length - 20} more</li>` : ''}</ul>` : '') + got.notes.map(n => `<div>${esc(n)}</div>`).join(''));
    paintFound();
  }

  // ── Results ────────────────────────────────────────────────
  const out = (href, label) => `<a class="rs-go" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`;
  function searchLinks(phrase) {
    const p = String(phrase || '').trim();
    if (!p) return '<span class="rs-meta">Add search words to get the links.</span>';
    return out(R.amazonLink(p), 'Amazon') + out(R.soldLink(p), 'eBay sold prices') + S.sources.map(s => { const u = R.supplierLink(s.url_template, p); return u ? out(u, s.name) : ''; }).join('');
  }
  const picture = url => `<td class="rs-pic">${R.safeUrl(url) ? `<img class="rs-thumb" src="${esc(R.safeUrl(url))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="rs-thumb"></div>'}</td>`;
  const nameLink = (title, url) => (R.safeUrl(url) ? `<a class="rs-name" href="${esc(R.safeUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(title)}</a>` : `<span class="rs-name">${esc(title)}</span>`);
  const shippingText = n => (n === null || n === undefined ? 'Not shown' : n === 0 ? 'Free' : usd(n));
  const savedFor = r => (r.id ? inView(S.items).find(i => i.ebay_item_id === r.id) : null);

  function scoreCard(f, rows, sellers) {
    if (f.kind === 'ebay' && !R.EBAY_ALLOWS.scoreSellers) return f.query.seller ? '<div class="card rs-text"><b>No dropshipper score for live eBay results.</b> eBay wants written permission before an app rates a seller with its data. The score does work on a CSV file you import.</div>' : '';
    if (sellers.length > 1 && !S.seller) return f.kind === 'csv' ? '<div class="card rs-text">There are listings from several sellers here. Choose one above to see its dropshipper score, which is an estimate.</div>' : '';
    const s = R.score({ items: rows, total: f.kind === 'ebay' ? f.total : rows.length });
    const title = '<div class="card-title" style="margin-bottom:4px;">Dropshipper score (estimate)</div>';
    if (!s.enough) return `<div class="card">${title}<div class="rs-text"><b>${esc(s.message)}.</b> ${esc(s.why)}</div></div>`;
    const color = s.score >= 60 ? 'yellow-light' : s.score >= 30 ? 'blue-light' : 'accent-light';
    return `<div class="card rs-score">
      <div class="score-ring" style="border-color:var(--${color});"><div class="score-ring-val">${s.score}</div></div>
      <div style="flex:1;min-width:0;">${title}
        <div class="rs-text"><b>${s.score} out of 100. ${s.label} of dropshipping.</b>
          ${s.reasons.map(r => `<div class="rs-reason"><b>+${r.points}</b><span>${esc(r.text)}</span></div>`).join('') || '<div>None of the signs this looks for showed up.</div>'}
          ${s.unknown.length ? `<div>Could not check ${esc(s.unknown.join(', '))}, so the score may be too low.</div>` : ''}
          <div style="margin-top:4px;">This is a guess from ${many(s.checked, 'listing')}, not a fact about this shop. Ordinary shops can show the same signs.${f.query.q ? ` The search for "${esc(f.query.q)}" shows only part of the shop.` : ''}</div>
        </div>
      </div></div>`;
  }

  function resultRow(r, i, showSeller) {
    const saved = savedFor(r);
    const meta = [showSeller && r.seller, r.condition, r.hasOptions && 'has options, this is the price of one', r.quantity !== undefined && r.quantity !== null && `${r.quantity} available`].filter(Boolean);
    return `<tr data-i="${i}">${picture(r.image)}
      <td class="rs-main">${nameLink(r.title, r.url)}${meta.length ? `<div class="rs-meta">${esc(meta.join(' · '))}</div>` : ''}
        <div class="rs-phrase"><input class="search-inp" data-phrase="${i}" value="${esc(r.phrase)}" maxlength="200" aria-label="Search words for this product"><span class="rs-row" data-links>${searchLinks(r.phrase)}</span></div></td>
      <td class="rs-num" data-l="Active price">${usd(r.price)}</td><td class="rs-num" data-l="Shipping">${shippingText(r.shipping)}</td><td data-l="Category">${esc(r.category)}</td>
      <td class="rs-act"><div class="rs-row">${saved ? `<button type="button" class="btn btn-ghost" data-do="edit" data-id="${saved.id}">Saved: open</button>`
        : `<button type="button" class="btn btn-primary" data-do="match" data-i="${i}">Match</button><button type="button" class="btn btn-ghost" data-do="watch" data-i="${i}">Watch price</button>`}</div></td></tr>`;
  }

  function paintFound() {
    const box = $('rs-results'), f = S.found, at = document.activeElement;
    // Someone is typing in the table: wait until they leave the field.
    S.repaint = !!(at?.dataset?.phrase && box.contains(at));
    if (S.repaint) return;
    if (!f || !f.rows.length) { box.innerHTML = ''; return; }
    const sellers = [...new Set(f.rows.map(r => r.seller).filter(Boolean))].sort();
    const list = f.rows.map((r, i) => [r, i]).filter(([r]) => !S.seller || r.seller === S.seller), rows = list.map(x => x[0]);
    const leaf = new Map();
    if (f.query.seller) for (const r of f.rows) if (r.categoryId && !R.CATEGORIES[r.categoryId]) leaf.set(r.categoryId, { name: r.category, n: (leaf.get(r.categoryId)?.n || 0) + 1 });
    const cats = [...leaf].filter(([id]) => id !== f.query.category).sort((a, b) => b[1].n - a[1].n).slice(0, 6);
    const heading = f.kind === 'ebay' ? `${f.query.seller ? 'Active listings of ' + f.query.seller : 'Active listings on eBay'}` : 'Listings from your file';
    const count = f.kind === 'csv' ? many(rows.length, 'listing') + '.'
      : f.more ? `eBay has about ${f.total.toLocaleString('en-US')} matching listings. These are the first ${rows.length}.` : `${many(rows.length, 'listing')}, read ${day(f.checkedAt)}.`;
    box.innerHTML = `<div class="sec">${esc(heading)}</div>
      ${f.kind === 'csv' && sellers.length > 1 ? `<div class="filters"><label class="rs-text" for="rs-onlyseller">Seller</label><select class="search-inp" id="rs-onlyseller"><option value="">All ${sellers.length} sellers</option>${sellers.map(s => `<option${s === S.seller ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></div>` : ''}
      ${scoreCard(f, rows, sellers)}
      ${cats.length ? `<div class="filters"><span class="rs-text">See one of this seller's categories:</span>${cats.map(([id, c]) => `<button type="button" class="f-btn" data-do="cat" data-cat="${esc(id)}">${esc(c.name)}</button>`).join('')}</div>` : ''}
      <div class="rs-text" style="margin-bottom:7px;">${esc(count)} Prices are ${NOT_SOLD}${f.kind === 'csv' ? ', and as old as the file' : ''}. The search words can be changed before you use the links.</div>
      <div class="tbl-wrap rs-wrap rs-list"><table><thead><tr><th></th><th>Product and search words</th><th>Active price</th><th>Shipping</th><th>Category</th><th></th></tr></thead>
        <tbody>${list.slice(0, S.show).map(([r, i]) => resultRow(r, i, !f.query.seller && sellers.length > 0)).join('')}</tbody></table></div>
      <div class="rs-row">${list.length > S.show ? `<button type="button" class="btn btn-ghost" data-do="show">Show ${Math.min(STEP, list.length - S.show)} more</button>` : ''}
        ${list.length <= S.show && f.more ? (f.rows.length < KEEP ? `<button type="button" class="btn btn-ghost" data-do="more">Get the next ${f.limit} from eBay</button>` : `<span class="rs-text">That is the most this page shows at once. Use a narrower keyword or category to see others.</span>`) : ''}</div>`;
  }

  // ── Match editor ───────────────────────────────────────────
  // One card for every way in: a search result, a saved product, or the Chrome extension.
  const totalOf = r => r.price + (r.shipping || 0);
  const canUse = r => !r.api || R.EBAY_ALLOWS.suggestPrices;   // api: this price came from eBay's API
  const isMine = r => r.mine || (!!r.seller && app.accounts().some(a => app.ebay(a.id)?.username?.toLowerCase() === r.seller.toLowerCase()));
  // What is kept of a listing. Not the seller's name: eBay's API license doesn't allow storing other people's user IDs.
  const keepListing = r => ({ ...(r.id ? { ebay_url: 'https://www.ebay.com/itm/' + r.id, rest_id: r.restId } : {}), category: r.category, ebay_shipping: r.shipping ?? null, ...(isMine(r) ? { mine: true } : {}) });
  /** Adds listings to compare with. The owner's own listings are left out: undercutting yourself helps nobody. */
  function addRivals(e, list, ticked) {
    const keyOf = r => r.id || r.url || `${r.title}|${r.price}`, have = new Set(e.rivals.map(keyOf));
    for (const r of list) {
      if (!(r.price > 0) || isMine(r) || have.has(keyOf(r))) continue;
      have.add(keyOf(r));
      e.rivals.push({ id: r.id || '', title: r.title, price: r.price, shipping: r.shipping ?? null, seller: r.seller || '', url: r.url || '', ...(r.api ? { api: true } : {}), on: canUse(r) && ticked(r) });
    }
    e.rivals = e.rivals.sort((a, b) => b.on - a.on || totalOf(a) - totalOf(b)).slice(0, 60);
  }
  const lookAlikes = phrase => [
    ...(S.found?.rows || []).map(r => ({ ...r, api: S.found.kind === 'ebay' })), ...S.items.filter(i => i.last_price && !i.data?.ended).map(i => ({ api: !!i.last_checked_at, id: i.ebay_item_id, title: i.title, price: +i.last_price, shipping: i.data?.ebay_shipping, mine: i.data?.mine, url: i.data?.ebay_url })),
  ].filter(r => R.alike(phrase, r.title) >= .6);

  function openEdit({ heading, saved = null, listing = null, v = {} }) {
    if (S.edit?.dirty && !confirm('The match you have open is not saved. Leave it?')) return false;
    const e = S.edit = { id: saved?.id || newId(), saved, listing, rivals: [], dirty: false, priceSet: v.target_price !== null && v.target_price !== undefined, back: window.scrollY };
    if (listing) addRivals(e, [listing], () => true);
    if (saved?.data?.rivals) addRivals(e, saved.data.rivals, r => r.on !== false);
    addRivals(e, lookAlikes(v.phrase), r => R.alike(v.phrase, r.title) >= .8);
    const p = prefs(), val = x => `value="${esc(x ?? '')}"`;
    const option = (value, label, now) => `<option value="${esc(value)}"${value === (now || '') ? ' selected' : ''}>${esc(label)}</option>`;
    const accounts = app.accounts().map(a => option(a.id, a.name, v.account_id)).join('');
    const box = $('rs-editor');
    box.style.display = '';
    box.innerHTML = `<div class="card-title" id="rs-e-top" tabindex="-1"><span>${esc(heading)}</span><button type="button" class="modal-close" data-do="close-edit" aria-label="Close without saving">${FLPages.icon('x')}</button></div>
      <div class="rs-warn" id="rs-e-amazon"></div>
      <div class="form-grid fg4">
        ${field('rs-e-title', 'Product', input('rs-e-title', `maxlength="300" ${val(v.title)}`), 'span2')}
        ${field('rs-e-account', 'For account', `<select id="rs-e-account">${option('', 'Not decided yet', v.account_id)}${accounts}</select>`)}
        ${field('rs-e-confidence', 'How sure is the match', `<select id="rs-e-confidence">${R.CONFIDENCE.map(c => option(c, SURE[c], v.confidence || 'unsure')).join('')}</select>`)}
      </div>
      <div class="form-grid">${field('rs-e-phrase', 'Search words', input('rs-e-phrase', `maxlength="200" ${val(v.phrase)}`))}</div>
      <div class="rs-row" id="rs-e-links" style="margin-bottom:10px;">${searchLinks(v.phrase)}</div>
      <div class="form-grid fg4">
        ${field('rs-e-url', 'Where to buy it (link)', input('rs-e-url', `placeholder="https://" autocapitalize="none" maxlength="2000" ${val(v.source_url)}`), 'span2')}
        ${field('rs-e-source', 'Bought from', `<select id="rs-e-source">${option('other', 'Supplier or other', v.source)}${option('amazon', 'Amazon', v.source)}${option('ebay', 'eBay', v.source)}</select>`)}
        ${field('rs-e-ebay', 'eBay listing to keep an eye on', input('rs-e-ebay', `placeholder="Link or item number" autocapitalize="none" maxlength="2000" ${val(v.ebay)}`))}
      </div>
      <div class="form-grid fg4 rs-two">
        ${field('rs-e-cost', 'Your cost $', moneyInput('rs-e-cost', val(v.cost)))}
        ${field('rs-e-ship', 'Shipping you pay $', moneyInput('rs-e-ship', val(v.shipping_cost)))}
        ${field('rs-e-price', 'Your price $ (free shipping)', moneyInput('rs-e-price', val(v.target_price)))}
        ${field('rs-e-note', 'Note', input('rs-e-note', `maxlength="2000" ${val(v.note)}`))}
      </div>
      <div class="form-grid fg4 rs-two">
        ${field('rs-n-min', 'Your minimum profit $', moneyInput('rs-n-min', val(p.min)))}
        ${field('rs-n-ad', 'Your ad rate %', moneyInput('rs-n-ad', val(p.ad)))}
        ${field('rs-n-tax', "Buyer's sales tax %", moneyInput('rs-n-tax', val(p.tax)))}
        ${field('rs-n-by', 'Undercut by $', moneyInput('rs-n-by', val(p.by)))}
      </div>
      <div class="rs-text">These four are remembered on this device. Sales tax counts because eBay takes its fee on it too. Fees are eBay's usual rate; some categories cost more or less.</div>
      <div class="calc-bar" id="rs-e-profit"></div>
      <div class="sec">The price to beat</div>
      <div class="form-grid fg4 rs-two">${field('rs-e-beat', 'Lowest price you found $ (with shipping)', moneyInput('rs-e-beat', val(saved?.data?.beat)), 'span2')}</div>
      <div class="calc-bar" id="rs-e-under" style="margin-top:0;"></div>
      <div class="rs-text" id="rs-e-undernote" style="margin-top:6px;"></div>
      <div class="rs-row" style="margin-top:8px;"><button type="button" class="btn btn-ghost" data-do="use-suggested" id="rs-e-use">Use the suggested price</button><button type="button" class="btn btn-ghost" data-do="find-rivals" id="rs-e-find">Find this product on eBay</button></div>
      <div class="rs-text rs-status" id="rs-e-findmsg" role="status"></div>
      <div id="rs-e-rivals"></div>
      <div class="form-footer"><button type="button" class="btn btn-ghost" data-do="close-edit">Cancel</button><button type="button" class="btn btn-primary" data-do="save-edit" id="rs-e-save">Save</button></div>
      <div class="rs-text rs-status" id="rs-e-msg" role="status">${app.db() ? '' : esc(cantSave() + ' You can still work out the numbers.')}</div>`;
    paintRivals(); calc();
    box.style.scrollMarginTop = (document.querySelector('.topbar')?.offsetHeight || 0) + 10 + 'px';   // the bar at the top stays in place
    box.scrollIntoView?.({ block: 'start' });
    $('rs-e-top').focus({ preventScroll: true });
    return true;
  }
  function closeEdit(sure) {
    if (!S.edit) return;
    if (sure !== true && S.edit.dirty && !confirm('Close without saving this match?')) return;
    const back = S.edit.back;
    S.edit = null;
    $('rs-editor').style.display = 'none'; $('rs-editor').innerHTML = '';
    if (sure !== true) window.scrollTo?.(0, back);
  }

  function paintRivals() {
    const e = S.edit;
    const some = e.rivals.some(canUse), look = e.rivals.some(r => !canUse(r));
    $('rs-e-rivals').innerHTML = e.rivals.length ? `<div class="rs-text" style="margin-top:8px;">Other listings of this product: ${NOT_SOLD}. ${some ? 'Tick the ones that are really the same product.' : ''} ${look ? "The live eBay ones are here to look at. eBay's rules don't let an app use them to suggest a price, so type the price you want to beat above." : ''}</div><div class="rs-rivals">${e.rivals.map((r, i) =>
      `<label class="rs-rival">${canUse(r) ? `<input type="checkbox" data-rival="${i}"${r.on ? ' checked' : ''}>` : ''}<span>${esc(r.title)}${r.seller ? ` <span class="rs-meta">${esc(r.seller)}</span>` : ''}</span><b class="rs-num">${usd(r.price)} ${r.shipping === null ? '+ shipping?' : r.shipping ? `+ ${usd(r.shipping)}` : 'free ship.'}</b></label>`).join('')}</div>` : '';
  }
  const cell = (label, value, cls = '') => `<div class="calc-item"><div class="calc-item-lbl">${label}</div><div class="calc-item-val ${cls}">${value}</div></div>`;
  const amount = id => R.money($(id).value);

  function calc() {
    const e = S.edit, p = prefs();
    if (!e) return;
    const cost = amount('rs-e-cost'), costs = { cost: cost ?? 0, shippingCost: amount('rs-e-ship') ?? 0, adPct: p.ad, salesTaxPct: p.tax };
    const rivals = e.rivals.filter(r => r.on && canUse(r)), beat = amount('rs-e-beat'), u = FLProfit.undercut({ competitors: beat ? [...rivals, { price: beat }] : rivals, by: p.by, minProfit: p.min, ...costs });
    // Without a cost every price looks profitable, so nothing is suggested until there is one.
    e.suggested = cost === null ? null : u.suggested;
    if (!e.priceSet) $('rs-e-price').value = e.suggested ?? '';
    const price = amount('rs-e-price'), q = cost !== null && price ? FLProfit.quote({ price, ...costs }) : null;
    const sign = n => (n >= 0 ? 'g' : 'r'), most = FLProfit.maxCost({ price, shippingCost: costs.shippingCost, adPct: p.ad, salesTaxPct: p.tax, minProfit: p.min });
    $('rs-e-profit').innerHTML = q
      ? cell('Profit', app.money(q.profit), sign(q.profit)) + cell('Margin', q.marginPct.toFixed(1) + '%', sign(q.profit)) + cell('ROI', q.roiPct === null ? '—' : q.roiPct.toFixed(1) + '%', sign(q.profit)) + cell('Break-even price', usd(q.breakEvenPrice)) + cell('eBay and ad fees', usd(q.feesTotal))
      : ['Profit', 'Margin', 'ROI', 'Break-even price', 'eBay and ad fees'].map(l => cell(l, '—')).join('');
    $('rs-e-profit').innerHTML += cell('Most you can pay', usd(most), 'b');
    $('rs-e-under').innerHTML = cell('Price to beat, with shipping', usd(u.lowest)) + cell('Suggested price', usd(e.suggested), 'b') + cell('Your lowest OK price', cost === null ? '—' : usd(u.floor));
    const guess = rivals.filter(r => r.shipping === null).length;
    $('rs-e-undernote').textContent = [cost === null ? 'Enter your cost to see your profit and a suggested price.' : u.lowest === null ? 'Type the lowest price you found to get a suggested price.' : u.note, guess && `${many(guess, 'listing')} here ${guess === 1 ? 'does' : 'do'} not show shipping, so the real lowest total may be higher.`].filter(Boolean).join(' ');
    $('rs-e-use').style.display = e.suggested !== null && e.suggested !== price ? '' : 'none';
    $('rs-e-amazon').textContent = $('rs-e-source').value === 'amazon' ? AMAZON_RULE : '';
  }

  async function findRivals(b) {
    const e = S.edit, q = $('rs-e-phrase').value.trim();
    if (!q) return say('rs-e-findmsg', 'Add search words first.', true);
    busy(b, true, 'Searching…');
    try {
      const got = await askEbay({ q });
      if (S.edit !== e) return;
      const before = e.rivals.length;
      addRivals(e, got.items.map(r => ({ ...r, api: true })), r => R.alike(q, r.title) >= .8);
      say('rs-e-findmsg', got.items.length ? `eBay showed ${many(got.items.length, 'active listing')}; ${e.rivals.length - before} are new here.` : 'eBay found no active Buy It Now listings for these words. Try fewer words.');
      paintRivals(); calc();
    } catch (err) { if (S.edit === e) say('rs-e-findmsg', esc(err.message), true); }
    finally { busy(b, false); }
  }

  async function saveEdit(b) {
    const e = S.edit, on = $('rs-e-ebay').value.trim(), ebayId = /^\d{9,15}$/.test(on) ? on : R.ebayItemId(R.safeUrl(on));
    if (on && !ebayId) return say('rs-e-msg', 'The eBay listing has to be an item number, or a link like https://www.ebay.com/itm/123456789012', true);
    const old = e.saved || {}, listing = e.listing || {};
    // The last seen price belongs to one listing. Pointing at another one starts over.
    const known = e.saved && ebayId === (old.ebay_item_id || '') ? { price: old.last_price, at: old.last_checked_at, data: old.data }
      : e.listing && ebayId === (listing.id || '') ? { price: listing.price, at: listing.checkedAt, data: keepListing(listing) } : {};
    const { row, error } = R.itemRow({
      id: e.id, account_id: $('rs-e-account').value, title: $('rs-e-title').value, phrase: $('rs-e-phrase').value, source: $('rs-e-source').value, source_url: $('rs-e-url').value,
      image_url: old.image_url || listing.image, cost: $('rs-e-cost').value, shipping_cost: $('rs-e-ship').value, target_price: $('rs-e-price').value,
      confidence: $('rs-e-confidence').value, note: $('rs-e-note').value, ebay_item_id: ebayId, last_price: known.price === null || known.price === undefined ? null : +known.price, last_checked_at: known.at,
      data: { ...(known.data || {}), ...(ebayId ? { ebay_url: 'https://www.ebay.com/itm/' + ebayId } : {}), ...(amount('rs-e-beat') ? { beat: amount('rs-e-beat') } : { beat: undefined }), rivals: e.rivals.filter(r => r.on).slice(0, 20).map(({ seller, ...r }) => r) },
    });
    if (error) return say('rs-e-msg', esc(error), true);
    busy(b, true, 'Saving…');
    const problem = await save('research_items', row);
    busy(b, false);
    if (problem) return S.edit === e && say('rs-e-msg', esc(problem), true);
    putItem(row);
    if (S.edit === e) { const back = e.back; closeEdit(true); window.scrollTo?.(0, back); }
    paint(); app.toast('Saved to your products');
  }
  function putItem(row) {
    const at = S.items.findIndex(i => i.id === row.id);
    if (at >= 0) S.items[at] = { ...S.items[at], ...row }; else S.items.unshift({ created_at: new Date().toISOString(), ...row });
  }

  // ── Saved products ─────────────────────────────────────────
  const whose = id => (id ? app.accountTag(id) : '<span class="acct-tag">no account yet</span>');
  const none = (icon, title, text) => `<div class="tbl-wrap"><div class="empty"><div class="empty-icon">${FLPages.icon(icon)}</div><div class="empty-title">${title}</div><div>${text}</div></div></div>`;

  // ── Finding it on Amazon ───────────────────────────────────
  // The Chrome extension opens the pages, in this browser. Here is the queue: each result on Amazon's first page gets a yes, a no,
  // or a question for the person. A question waits while the other products go on.
  const AT_ONCE = 10, OPEN_MOST = 8, PHOTOS = 8, has = v => v !== null && v !== undefined;
  const toFind = () => inView(S.items).filter(r => !has(r.cost) && !S.hits.has(r.id));
  const hitCost = hit => (has(hit.item.price) ? Math.round((hit.item.price + (hit.item.shipping || 0)) * 100) / 100 : null);
  /** Your own price; without one, what the eBay listing asks. */
  const hitPrice = (r, hit) => +r.target_price || (has(hit.ebay?.price) ? Math.round((hit.ebay.price + (hit.ebay.shipping || 0)) * 100) / 100 : null);
  function hitProfit(r, hit) {
    const p = prefs(), price = hitPrice(r, hit), cost = hitCost(hit);
    return price && cost !== null ? FLProfit.quote({ price, cost, shippingCost: +r.shipping_cost || 0, adPct: p.ad, salesTaxPct: p.tax }).profit : null;
  }
  /** Sure enough, and it makes the minimum: these can all be used with one press. */
  const goodOnes = () => inView(S.items).filter(r => { const hit = S.hits.get(r.id), profit = !has(r.cost) && hit?.state === 'found' && hit.level !== 'unsure' ? hitProfit(r, hit) : null; return profit !== null && profit >= prefs().min; });

  function paintFinder() {
    const n = Math.min(toFind().length, AT_ONCE), good = goodOnes().length;
    $('rs-finder').innerHTML = (S.looking ? `<button type="button" class="btn btn-ghost" data-do="stop-finding"${S.halt ? ' disabled' : ''}>Stop</button><span class="rs-text">Going through Amazon's results${S.line.length ? `, ${S.line.length} waiting` : ''}. Keep Chrome open.</span>`
      : n ? `<button type="button" class="btn btn-primary" data-do="find-all">Find ${n} without a cost on Amazon</button>` : '')
      + (good ? `<button type="button" class="btn btn-ghost" data-do="use-good">Use the ${many(good, 'good match').replace(/matchs$/, 'matches')}</button>` : '');
  }
  function hitFacts(r, hit) {
    const cost = hitCost(hit), profit = hitProfit(r, hit);
    return `<div class="rs-text"><b>${usd(cost)}</b>${has(hit.item.shipping) ? ' with shipping' : ', delivery cost not shown'}${profit === null ? '' : `. <b class="${profit >= prefs().min ? 'g' : 'r'}">${app.money(profit)} profit</b> at ${usd(hitPrice(r, hit))}`}</div>
      <ul class="rs-text">${(hit.reasons || []).slice(0, 6).map(x => `<li><span class="${x.good ? 'g' : 'r'}">${x.good ? '✓' : '✕'}</span> ${esc(x.text)}</li>`).join('')}</ul>`;
  }
  // ── The question ───────────────────────────────────────────
  // In the order they came up, so that the one being looked at is never swapped for another just before a click
  const asking = () => inView(S.items).filter(r => S.hits.get(r.id)?.state === 'ask').sort((a, b) => S.hits.get(a.id).turn - S.hits.get(b.id).turn);
  let asked = '', turn = 0;
  function paintAsk() {
    const rows = asking(), r = rows[0], hit = r && S.hits.get(r.id), pic = (u, cls) => { const url = R.safeUrl(u); return url ? `<img class="${cls}" src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : ''; };
    const side = (name, title, url, photos, more) => `<div><div class="rs-meta">${name}</div>${pic(photos[0], 'rs-big')}${hit.more ? `<div class="rs-more">${photos.slice(1, 9).map(u => pic(u)).join('')}</div>` : ''}${nameLink(title, url)}${more}</div>`;
    const html = !r ? '' : `<div class="card" role="group" aria-label="Is this the same product?"><div class="card-title">Is this the same product?</div>
      <div class="rs-text">${esc(hit.left ? many(hit.left, 'more result') + ' after this one' : 'This is the last result')}${rows.length > 1 ? `. ${many(rows.length - 1, 'more product')} waiting for an answer` : ''}.</div>
      <div class="rs-pair">${side('eBay, what you saved', hit.ebay.title || r.title, r.ebay_item_id ? 'https://www.ebay.com/itm/' + r.ebay_item_id : '', hit.ebay.photos, '')}${side('Amazon', hit.item.title, hit.item.url, hit.item.photos, hitFacts(r, hit))}</div>
      <div class="rs-row"><button type="button" class="btn btn-primary" data-do="ask-yes" data-id="${r.id}">Yes (Y)</button><button type="button" class="btn btn-ghost" data-do="ask-no" data-id="${r.id}">No (N)</button>${hit.more || Math.max(hit.ebay.photos.length, hit.item.photos.length) < 2 ? '' : `<button type="button" class="btn btn-ghost" data-do="ask-more" data-id="${r.id}">More photos (M)</button>`}<button type="button" class="btn btn-ghost" data-do="skip" data-id="${r.id}">Skip this product</button></div>
      <div class="rs-meta">Yes saves its cost and link. Check size, color and how many are in the pack.</div></div>`;
    if (html !== asked || !$('rs-ask').innerHTML) $('rs-ask').innerHTML = asked = html;   // not redrawn while someone is on its buttons
  }
  const ASKS = 'fl_research_asks';
  function keepAsks() {
    if (!S.restored) return;
    const list = [...S.hits].filter(([, h]) => h.state === 'ask').map(([id, hit]) => ({ id, hit, job: S.jobs.get(id) }));
    try { if (list.length) localStorage.setItem(ASKS, JSON.stringify({ who: S.who, list })); else localStorage.removeItem(ASKS); } catch { /* then it is asked again another time */ }
  }
  function restoreAsks() {
    if (S.restored) return;
    S.restored = true;
    try {
      const kept = JSON.parse(localStorage.getItem(ASKS) || 'null');
      if (kept?.who === S.who) for (const { id, hit, job } of kept.list) if (job && !S.hits.has(id) && S.items.some(r => r.id === id && !has(r.cost))) { S.hits.set(id, { ...hit, turn: ++turn }); S.jobs.set(id, job); }
    } catch { /* unreadable: start without */ }
  }
  function onKey(ev) {
    const what = { y: 'ask-yes', n: 'ask-no', m: 'ask-more' }[ev.key?.toLowerCase()];
    if (!what || ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || S.tab !== 'saved' || S.edit || /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName) || !$('rs-ask')?.offsetParent) return;
    const b = $('rs-ask').querySelector(`[data-do="${what}"]`);
    if (b && !b.disabled) { ev.preventDefault(); b.click(); }
  }

  function hitCard(r) {
    const hit = S.hits.get(r.id), line = t => `<div class="rs-meta" role="status">${t}</div>`, site = hit?.site === 'ebay' ? 'eBay' : 'Amazon';
    if (!hit) return '';
    if (hit.state === 'wait') return line('Waiting its turn…');
    if (hit.state === 'busy') return line(esc(hit.doing || 'Reading the eBay listing and searching Amazon…'));
    if (hit.state === 'none') return line(`No match on the first page of Amazon.${hit.seen ? ` ${many(hit.seen, 'result')} checked.` : ''}`);
    if (hit.state === 'check') return line(`${site} wants to check that a person is there. Answer it in its tab, then try again.`);
    if (hit.state === 'ask') return line('Is it this one? The question is at the top of this page.');
    if (hit.state !== 'found') return line(`${site} could not be read. Try again later.`);
    const img = R.safeUrl(hit.item.image);
    return `<div class="rs-hit">${img ? `<img class="rs-thumb" src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : ''}<div>
      <div class="rs-row" style="margin:0 0 3px;"><span class="badge ${{ exact: 'bg', likely: 'by' }[hit.level] || 'bp'}">${SURE[hit.level] || SURE.unsure}</span><span class="rs-meta">on Amazon, ${+hit.score || 0} of 100</span></div>
      ${nameLink(hit.item.title, hit.item.url)}
      ${hitFacts(r, hit)}
      ${hit.ebay?.read === false && r.ebay_item_id ? '<div class="rs-meta">eBay did not show the listing, so only its title and photo were compared.</div>' : ''}
      <div class="rs-row"><button type="button" class="btn btn-primary" data-do="use-hit" data-id="${r.id}">Use this</button><button type="button" class="btn btn-ghost" data-do="drop-hit" data-id="${r.id}">Not this one</button></div></div></div>`;
  }

  /** '' when the extension is there and new enough, otherwise what to do about it. */
  async function missing() {
    const there = await FLExtension.hello(), [big, small] = (there?.version || '0.0').split('.').map(Number);
    return big > 2 || (big === 2 && small >= 4) ? '' : `This needs the FlipLedger Chrome extension, version 2.4.0 or newer, in Chrome on a computer.${there ? ` You have ${esc(there.version)}.` : ''} ${out(FLExtension.DOWNLOAD, 'Download')} Unzip it, open chrome://extensions, press Load unpacked and choose the "extension" folder. Then reload this page.`;
  }
  async function findOn(rows) {
    const lacks = await missing();
    if (lacks) return say('rs-savedmsg', lacks);
    say('rs-savedmsg', '');
    for (const r of rows.slice(0, AT_ONCE)) if (!/wait|busy/.test(S.hits.get(r.id)?.state)) { S.jobs.delete(r.id); queue(r.id); }
    return goOn();
  }
  function queue(id, first) { S.hits.set(id, { state: 'wait' }); S.line[first ? 'unshift' : 'push'](id); }
  async function goOn() {
    paintSaved();
    if (S.looking) return;
    S.looking = true; S.halt = false;
    while (S.line.length) {
      const id = S.line.shift(), hits = S.hits, jobs = S.jobs, r = S.items.find(i => i.id === id);
      if (!r) { hits.delete(id); continue; }
      const job = jobs.get(id) || { left: null, seen: 0 }; jobs.set(id, job);
      const hit = await nextResult(r, job, doing => { if (hits === S.hits) { hits.set(id, { state: 'busy', doing }); paintSaved(); } }).catch(err => { console.error(err); return { state: 'error', site: 'amazon' }; });
      if (hit) hits.set(id, hit); else hits.delete(id);
      if (job.auto && hits === S.hits) await afterAuto(id, hit);
      if (!/ask|found/.test(hit?.state)) jobs.delete(id);
      if (hit?.state === 'check') stopFinding();   // a robot check: the rest is not tried
      if (hits !== S.hits) S.halt = false;   // somebody else signed in meanwhile
      paintSaved();
    }
    S.looking = S.halt = false; paintSaved();
    if (!FLPhotoCheck.works()) say('rs-savedmsg', 'The photo check could not run in this browser, so you are asked about more of them.');
  }
  /** Goes on through the results until one is a match or a question. null: stopped. */
  async function nextResult(r, job, tell) {
    const photo = FLExtension.photo, stopped = () => S.halt;
    if (!job.left) {
      tell('Reading the eBay listing and searching Amazon…');
      const got = await FLExtension.list({ id: r.ebay_item_id || '', title: r.title, image: r.image_url || '' });
      if (got?.state !== 'found') return got || { state: 'error', site: 'amazon' };
      if (stopped()) return null;
      tell('Comparing the photos of the results…');
      job.ebay = got.ebay; job.left = []; job.seen = got.ranked.length;
      const mine = got.ebay.photos.slice(0, PHOTOS), scores = await Promise.all(got.ranked.map(x => (x.item.image ? FLPhotoCheck.compare(mine, [x.item.image], photo) : [])));
      got.ranked.forEach((x, i) => { if (FLPhotoCheck.decide(x.match, scores[i]) !== 'no') job.left.push({ item: x.item, rank: x.match.score / 100 + (scores[i][0] || 0) }); });
      job.left = job.left.sort((a, b) => b.rank - a.rank).slice(0, OPEN_MOST); job.of = job.left.length;
    }
    while (job.left.length) {
      if (stopped()) return null;
      const c = job.left.shift();
      tell(`Looking at ${job.of - job.left.length} of the ${job.of} closest results…`);
      const got = await FLExtension.open(job.ebay, c.item) || { state: 'error', site: 'amazon' };
      if (/check|error/.test(got.state)) return got;
      if (got.state !== 'found' || !has(got.item.price)) continue;   // gone, or out of stock
      const say = FLPhotoCheck.decide(got.match, await FLPhotoCheck.compare(job.ebay.photos.slice(0, PHOTOS), got.item.photos.slice(0, PHOTOS), photo));
      if (say === 'no') continue;
      const level = say === 'yes' && got.match.level !== 'exact' ? 'likely' : got.match.level;
      return { state: say === 'yes' ? 'found' : 'ask', level, score: got.match.score, reasons: got.match.reasons, ebay: job.ebay, item: got.item, left: job.left.length, turn: ++turn };
    }
    return { state: 'none', seen: job.seen };
  }

  // ── By itself ──────────────────────────────────────────────
  // While FlipLedger is open in Chrome, on any of its pages: one product, a pause, the next. The owner switches it on, on this device.
  // Sure matches are saved and can be undone; questions wait and don't hold up the rest. A robot check pauses it until the owner says go on.
  const AUTO = 'fl_research_auto', A_DAY = 20, EVERY = 60e3, AGAIN = 14 * 864e5, NOT_HERE = /noauto/.test(location.hash);
  const today = () => new Date().toLocaleDateString('en-CA');
  function auto(patch) {
    let a = {};
    try { a = JSON.parse(localStorage.getItem(AUTO) || '{}') || {}; } catch { /* start fresh */ }
    a = { on: false, paused: '', day: '', n: 0, seen: {}, ...a, ...patch };
    if (a.day !== today()) { a.day = today(); a.n = 0; }
    if (patch) try { localStorage.setItem(AUTO, JSON.stringify(a)); } catch { a.on = false; }
    return a;
  }
  const autoRows = a => S.items.filter(r => !has(r.cost) && !S.hits.has(r.id) && !(Date.now() - (a.seen[r.id] || 0) < AGAIN));
  function paintAuto() {
    const a = auto(), left = autoRows(a).length;
    $('rs-auto').innerHTML = `<label><input type="checkbox" id="rs-byitself"${a.on ? ' checked' : ''}>Find matches by itself</label>` + (!a.on ? '<span>While FlipLedger is open in this Chrome, it looks up products without a cost.</span>'
      : a.paused === 'check' ? '<span class="y">Paused: a site wants to check that a person is there. Answer it in its tab first.</span><button type="button" class="rs-go" data-do="auto-go">Go on</button>'
      : a.paused === 'extension' ? '<span class="y">Paused: the Chrome extension 2.4.0 or newer was not found.</span><button type="button" class="rs-go" data-do="auto-go">Try again</button>'
      : `<span>${a.n >= A_DAY ? `Done for today: ${A_DAY} products looked up. It goes on tomorrow.` : left ? `${many(left, 'product')} to go, ${a.n} of ${A_DAY} looked up today.` : 'Everything is looked up. New products are picked up when you save them.'}</span>`);
  }
  async function autoStep() {
    let a = auto();
    if (NOT_HERE || !a.on || a.paused || a.n >= A_DAY || S.looking) return;
    app = app || FLApp;
    if (!app.db()) return;
    if (!$('rs-root')) build($('page-' + PAGE));
    if (!S.items.length || Date.now() - S.loadedAt > 30 * 60e3 || app.accounts().map(x => x.id).sort().join() !== S.who) await load();
    const r = autoRows(a)[0];
    if (!r || !S.restored || S.looking) return;
    if (await missing()) { auto({ paused: 'extension' }); return paintSaved(); }
    a = auto(); auto({ n: a.n + 1, seen: { ...a.seen, [r.id]: Date.now() } });
    S.jobs.set(r.id, { left: null, seen: 0, auto: true }); queue(r.id);
    return goOn();
  }
  /** Only one tab does it, also when FlipLedger is open twice. */
  const autoTick = () => { const locks = globalThis.navigator?.locks; return (locks ? locks.request('fl-auto', { ifAvailable: true }, lock => lock && autoStep()) : autoStep()).catch(err => console.error('Research:', err)); };
  async function afterAuto(id, hit) {
    const r = S.items.find(i => i.id === id);
    if (hit?.state === 'check') auto({ paused: 'check' });
    if (!hit || /check|error/.test(hit.state)) { const { [id]: _, ...seen } = auto().seen; auto({ seen }); }   // not looked up after all
    if (hit?.state === 'ask' && !$('rs-ask').offsetParent) app.toast('Research has a question about a match');
    if (hit?.state === 'found' && r && !has(r.cost) && await useHit(r, true)) app.toast('Match saved: ' + r.title.slice(0, 40));
  }
  async function undoAuto(b) {
    const r = S.items.find(i => i.id === b.dataset.id);
    if (!r?.data?.auto) return;
    const { auto: _, ...data } = r.data, patch = { cost: null, source: 'other', source_url: null, confidence: 'unsure', data };
    busy(b, true, 'Removing…');
    const problem = await update('research_items', r.id, patch);
    busy(b, false);
    if (problem) return say('rs-savedmsg', esc(problem), true);
    auto({ seen: { ...auto().seen, [r.id]: Date.now() } });   // or it would find the same one again
    putItem({ ...r, ...patch }); paintSaved();
  }

  function stopFinding() { S.halt = S.looking; for (const id of S.line.splice(0)) { S.hits.delete(id); S.jobs.delete(id); } paintSaved(); }
  /** Not this one: on to the next result. */
  function notThis(id) { queue(id, true); return goOn(); }

  /** Puts what was found into the saved product. Your price, note and account stay. */
  async function useHit(r, byItself) {
    const hit = S.hits.get(r.id), patch = { source: 'amazon', source_url: hit.item.url, cost: hitCost(hit), confidence: SURE[hit.level] ? hit.level : 'unsure', ...(+r.target_price ? {} : { target_price: hitPrice(r, hit) }), ...(byItself ? { data: { ...r.data, auto: today() } } : {}) };
    const problem = await update('research_items', r.id, patch);
    if (problem) { say('rs-savedmsg', esc(problem), true); return false; }
    putItem({ ...r, ...patch }); S.hits.delete(r.id); S.jobs.delete(r.id);
    return true;
  }
  async function useHits(b, rows) {
    busy(b, true, 'Saving…');
    let n = 0;
    for (const r of rows) { if (!await useHit(r)) break; n++; }
    busy(b, false); paintSaved();
    if (n) app.toast('Cost and link saved for ' + many(n, 'product'));
  }

  function paintSaved() {
    paintFinder(); paintAuto(); paintAsk(); keepAsks();
    const rows = inView(S.items), p = prefs();
    if (!rows.length) { $('rs-saved').innerHTML = none('bookmark', 'No saved products', 'Search a seller or read a CSV file, then press Match or Watch price.'); return; }
    $('rs-saved').innerHTML = `<div class="rs-text" style="margin-bottom:7px;">Profit uses your ad rate of ${p.ad}% and ${p.tax}% sales tax from this device. eBay prices are ${NOT_SOLD}, and only change when you press Check price.</div>
      <div class="tbl-wrap rs-wrap rs-list"><table><thead><tr><th></th><th>Product</th><th>Your cost</th><th>Last active price</th><th>Your price</th><th>Profit</th><th></th></tr></thead><tbody>${rows.map(r => {
      const d = r.data || {}, matched = has(r.cost) || (r.source_url && r.source !== 'ebay');
      const q = has(r.cost) && +r.target_price ? FLProfit.quote({ price: +r.target_price, cost: +r.cost, shippingCost: +r.shipping_cost || 0, adPct: p.ad, salesTaxPct: p.tax }) : null;
      const most = !has(r.cost) && +r.target_price ? FLProfit.maxCost({ price: +r.target_price, shippingCost: +r.shipping_cost || 0, adPct: p.ad, salesTaxPct: p.tax, minProfit: p.min }) : null;
      const seen = !has(r.last_price) ? (r.ebay_item_id ? 'Not checked yet' : '—')
        : `${usd(+r.last_price)}${d.ebay_shipping ? ` + ${usd(+d.ebay_shipping)}` : ''}<div class="rs-meta">${r.last_checked_at ? day(r.last_checked_at) : 'from a file'}${d.ended ? `, ended by ${day(d.ended)}` : d.out ? ', out of stock' : ''}</div>`;
      return `<tr>${picture(r.image_url)}<td class="rs-main">${nameLink(r.title, r.source_url || d.ebay_url)}
          <div class="rs-row" style="margin-top:4px;">${matched ? `<span class="badge ${{ exact: 'bg', likely: 'by', unsure: 'bp' }[r.confidence]}">${SURE[r.confidence]}</span>` : '<span class="badge bp">No match yet</span>'}${whose(r.account_id)}</div>
          ${r.source === 'amazon' ? `<div class="rs-meta y">Amazon. Research only until it's in hand.</div>` : ''}${r.data?.auto && has(r.cost) ? `<div class="rs-meta">Match saved by itself on ${esc(r.data.auto)}. Check size and pack. <button type="button" class="rs-go" data-do="undo-auto" data-id="${r.id}">Wrong, undo</button></div>` : ''}${r.note ? `<div class="rs-meta">${esc(r.note)}</div>` : ''}
          <div class="rs-row" style="margin-top:5px;"><button type="button" class="rs-go" data-do="find-one" data-id="${r.id}"${/wait|busy/.test(S.hits.get(r.id)?.state) ? ' disabled' : ''}>Find on Amazon</button>${searchLinks(r.phrase || r.title)}</div>${hitCard(r)}</td>
        <td class="rs-num" data-l="Your cost">${has(r.cost) ? usd(+r.cost) + (+r.shipping_cost ? ` + ${usd(+r.shipping_cost)}` : '') : most === null ? '—' : most > 0 ? `Up to ${usd(most)}<div class="rs-meta">to make ${usd(p.min)}</div>` : `<span class="rs-meta">Price too low to make ${usd(p.min)}</span>`}</td>
        <td class="rs-num" data-l="Last active price">${seen}</td><td class="rs-num" data-l="Your price">${+r.target_price ? usd(+r.target_price) : '—'}</td>
        <td class="rs-num" data-l="Profit">${q ? `<b class="${q.profit >= 0 ? 'g' : 'r'}">${app.money(q.profit)}</b><div class="rs-meta">${q.marginPct.toFixed(1)}% margin${q.roiPct === null ? '' : `, ${q.roiPct.toFixed(1)}% ROI`}<br>break-even ${usd(q.breakEvenPrice)}</div>` : '—'}</td>
        <td class="rs-act"><div class="rs-row">${r.ebay_item_id ? `<button type="button" class="btn btn-ghost" data-do="refresh" data-id="${r.id}">Check price</button>` : ''}<button type="button" class="btn btn-ghost" data-do="edit" data-id="${r.id}">Edit</button><button type="button" class="btn btn-ghost" data-do="remove-item" data-id="${r.id}">Remove</button></div></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  async function refresh(b) {
    const row = S.items.find(i => i.id === b.dataset.id);
    if (!row) return;
    const name = `"${esc(row.title.slice(0, 60))}"`, before = row.last_price === null || row.last_price === undefined ? null : +row.last_price;
    busy(b, true, 'Checking…');
    try {
      const got = await askEbay({ action: 'item', id: row.data?.rest_id || row.ebay_item_id });
      if (got.unavailable) return say('rs-savedmsg', `eBay can't show ${name} right now. The seller may be changing it. Try again later.`);
      const data = { ...row.data };
      delete data.ended; delete data.out;
      let patch, told;
      if (got.ended) { patch = { data: { ...data, ended: got.checkedAt } }; told = `${name} is no longer for sale on eBay. The last price seen stays.`; }
      else {
        patch = { last_price: got.price, last_checked_at: got.checkedAt, data: { ...data, ebay_shipping: got.shipping, ...(got.outOfStock ? { out: true } : {}), ...(data.rivals ? { rivals: data.rivals.map(r => (r.id === row.ebay_item_id ? { ...r, price: got.price, shipping: got.shipping, api: true } : r)) } : {}) } };
        told = `${name}: ${usd(got.price)} now${before !== null && before !== got.price ? `, was ${usd(before)}` : ', no change'}${got.auction ? '. This is an auction, so it is the current bid' : ''}${got.options && !row.data?.rest_id ? '. It has options, and this is the cheapest one' : ''}${got.outOfStock ? '. It is out of stock' : ''}.`;
      }
      const problem = await update('research_items', row.id, patch);
      if (problem) return say('rs-savedmsg', esc(problem), true);
      putItem({ ...row, ...patch }); say('rs-savedmsg', told); paint();
    } catch (err) { say('rs-savedmsg', esc(err.message), true); }
    finally { busy(b, false); }
  }

  /** Saves a listing without opening the match card: only its price is followed for now. */
  async function watch(b) {
    const r = S.found.rows[b.dataset.i], url = R.safeUrl(r.url);
    busy(b, true, 'Saving…');
    const { row, error } = R.itemRow({
      id: r.saveAs ||= newId(), account_id: accountNow(), title: r.title, phrase: r.phrase, source: 'ebay', source_url: url, image_url: r.image, confidence: 'unsure',
      ebay_item_id: r.id, last_price: r.price, last_checked_at: S.found.checkedAt, data: keepListing(r),
    });
    const problem = error || await save('research_items', row);
    busy(b, false);
    if (problem) return app.toast(problem);
    putItem(row); paint(); app.toast('Added to your products');
  }

  async function removeFrom(table, list, id, question, msg) {
    if (!confirm(question)) return;
    const problem = await remove(table, id);
    if (problem) return say(msg, esc(problem), true);
    S[list] = S[list].filter(x => x.id !== id);
    if (S.edit?.id === id) closeEdit(true);
    say(msg, ''); paint();
  }

  // ── Watched sellers and suppliers ──────────────────────────
  async function watchSeller(name, extra, msg) {
    const seller = R.readSeller(name);
    if (!seller || seller.length > 64 || /\s/.test(seller)) { say(msg, 'Enter the seller\'s eBay username, without spaces.', true); return false; }
    const there = S.sellers.find(s => s.seller.toLowerCase() === seller.toLowerCase());
    if (there) { say(msg, `${esc(seller)} is already on your list${there.account_id && app.account(there.account_id) ? ', under ' + esc(app.account(there.account_id).name) : ''}.`); return false; }
    const row = { id: newId(), account_id: accountNow() || null, seller, note: extra.note || null, data: { q: extra.q || '', category: extra.category || '' } };
    const problem = await save('research_sellers', row);
    if (problem) { say(msg, esc(problem), true); return false; }
    S.sellers.unshift({ last_checked_at: null, ...row });
    say(msg, `${esc(seller)} is on your list.`); paint();
    return true;
  }
  async function addSeller() {
    if (await watchSeller($('rs-w-seller').value, { q: $('rs-w-q').value.trim(), note: $('rs-w-note').value.trim() }, 'rs-sellermsg')) for (const id of ['rs-w-seller', 'rs-w-q', 'rs-w-note']) $(id).value = '';
  }
  function paintSellers() {
    const rows = inView(S.sellers);
    $('rs-sellers').innerHTML = rows.length ? `<div class="tbl-wrap rs-wrap rs-list"><table><thead><tr><th>Seller</th><th>Last looked</th><th>Listings found</th><th></th></tr></thead><tbody>${rows.map(s => {
      const d = s.data || {}, words = [d.q && `"${d.q}"`, d.category && (R.CATEGORIES[d.category] || 'category ' + d.category)].filter(Boolean).join(' in ');
      return `<tr><td>${nameLink(s.seller, 'https://www.ebay.com/usr/' + encodeURIComponent(s.seller))} ${whose(s.account_id)}${words ? `<div class="rs-meta">Searched with ${esc(words)}</div>` : ''}${s.note ? `<div class="rs-meta">${esc(s.note)}</div>` : ''}</td>
        <td data-l="Last looked">${day(s.last_checked_at) || 'Not yet'}</td><td data-l="Listings found">${Number.isFinite(d.total) ? d.total.toLocaleString('en-US') : '—'}</td>
        <td class="rs-act"><div class="rs-row"><button type="button" class="btn btn-ghost" data-do="look" data-id="${s.id}">Look now</button><button type="button" class="btn btn-ghost" data-do="remove-seller" data-id="${s.id}">Remove</button></div></td></tr>`;
    }).join('')}</tbody></table></div><div class="rs-text">Nothing is checked in the background. Press Look now to search a seller again.</div>` : none('eye', 'No sellers yet', 'Add a username above, or press Watch this seller next to a search.');
  }

  async function addSource() {
    const got = R.readSupplier($('rs-s-name').value, $('rs-s-url').value);
    if (got.error) return say('rs-sourcemsg', esc(got.error), true);
    const row = { id: newId(), ...got }, problem = await save('research_sources', row);
    if (problem) return say('rs-sourcemsg', esc(problem), true);
    S.sources.unshift(row); $('rs-s-name').value = ''; $('rs-s-url').value = '';
    say('rs-sourcemsg', ''); paint();
  }
  function paintSources() {
    $('rs-sources').innerHTML = S.sources.length ? `<div class="tbl-wrap rs-wrap rs-list"><table><thead><tr><th>Supplier</th><th>Search link</th><th></th></tr></thead><tbody>${S.sources.map(s =>
      `<tr><td class="fw">${esc(s.name)}</td><td style="overflow-wrap:anywhere;">${esc(s.url_template)}</td><td class="rs-act"><div class="rs-row">${out(R.supplierLink(s.url_template, 'desk lamp') || '#', 'Try it')}<button type="button" class="btn btn-ghost" data-do="remove-source" data-id="${s.id}">Remove</button></div></td></tr>`).join('')}</tbody></table></div>`
      : none('store', 'No suppliers yet', 'Amazon and eBay sold prices always have a button. Your own suppliers get one here.');
  }

  // ── Clicks and typing ──────────────────────────────────────
  const ACTIONS = {
    tab: b => showTab(b.dataset.tab),
    'watch-seller': () => watchSeller($('rs-seller').value, { q: $('rs-q').value.trim(), category: R.categoryId($('rs-cat').value) }, 'rs-status'),
    'pick-file': () => $('rs-file').click(),
    more: () => search(true),
    show: () => { S.show += STEP; paintFound(); },
    cat: b => { $('rs-cat').value = b.dataset.cat; $('rs-q').value = ''; search(); },
    match: b => {
      const r = S.found.rows[b.dataset.i];
      openEdit({ heading: 'Match this product', listing: { ...r, checkedAt: S.found.checkedAt, api: S.found.kind === 'ebay' }, v: { title: r.title, phrase: r.phrase, account_id: accountNow(), source: 'other', ebay: r.id ? 'https://www.ebay.com/itm/' + r.id : '' } });
    },
    watch,
    edit: b => {
      const s = S.items.find(i => i.id === b.dataset.id);
      if (s) openEdit({ heading: 'Edit saved product', saved: s, v: { ...s, phrase: s.phrase || R.cleanPhrase(s.title), ebay: s.data?.ebay_url || s.ebay_item_id } });
    },
    refresh,
    'find-one': b => { const r = S.items.find(i => i.id === b.dataset.id); return r && findOn([r]); },
    'find-all': () => findOn(toFind()),
    'stop-finding': () => { if (auto().on) auto({ on: false }); stopFinding(); },
    'auto-go': () => { auto({ paused: '' }); paintSaved(); return autoTick(); },
    'undo-auto': undoAuto,
    'use-hit': b => {
      const r = S.items.find(i => i.id === b.dataset.id);
      if (r && (!has(r.cost) || confirm(`Replace your cost of ${usd(+r.cost)} and the link with this one?`))) return useHits(b, [r]);
    },
    'use-good': b => useHits(b, goodOnes()),
    'drop-hit': b => notThis(b.dataset.id),
    'ask-yes': b => {
      const r = S.items.find(i => i.id === b.dataset.id), hit = r && S.hits.get(r.id);
      if (hit?.state !== 'ask' || (has(r.cost) && !confirm(`Replace your cost of ${usd(+r.cost)} and the link with this one?`))) return;
      if (hit.level !== 'exact') hit.level = 'likely';   // a person looked at it
      return useHits(b, [r]);
    },
    'ask-no': b => S.hits.get(b.dataset.id)?.state === 'ask' && notThis(b.dataset.id),
    'ask-more': b => { S.hits.get(b.dataset.id).more = true; paintAsk(); },
    skip: b => { S.hits.delete(b.dataset.id); S.jobs.delete(b.dataset.id); paintSaved(); },
    'remove-item': b => removeFrom('research_items', 'items', b.dataset.id, 'Remove this product from your saved list? This can\'t be undone.', 'rs-savedmsg'),
    'remove-seller': b => removeFrom('research_sellers', 'sellers', b.dataset.id, 'Stop watching this seller?', 'rs-sellermsg'),
    'remove-source': b => removeFrom('research_sources', 'sources', b.dataset.id, 'Remove this supplier? Products you saved stay.', 'rs-sourcemsg'),
    look: b => {
      const s = S.sellers.find(x => x.id === b.dataset.id);
      if (!s) return;
      $('rs-seller').value = s.seller; $('rs-q').value = s.data?.q || ''; $('rs-cat').value = s.data?.category || '';
      showTab('find'); search();
    },
    'close-edit': () => closeEdit(),
    'use-suggested': () => { S.edit.priceSet = false; S.edit.dirty = true; calc(); },
    'find-rivals': findRivals,
    'save-edit': saveEdit,
  };

  function onInput(ev) {
    const t = ev.target;
    if (t.dataset.phrase) {
      S.found.rows[t.dataset.phrase].phrase = t.value;
      t.parentElement.querySelector('[data-links]').innerHTML = searchLinks(t.value);
    }
    if (t.id === 'rs-zip' && /^(\d{5})?$/.test(t.value)) remember({ zip: t.value });
    const pref = { 'rs-n-min': 'min', 'rs-n-ad': 'ad', 'rs-n-tax': 'tax', 'rs-n-by': 'by' }[t.id];
    if (pref) remember({ [pref]: R.money(t.value) ?? 0 });
    if (!S.edit || !$('rs-editor').contains(t)) return;
    if (!pref) S.edit.dirty = true;
    if (t.id === 'rs-e-price') S.edit.priceSet = t.value !== '';
    if (t.id === 'rs-e-phrase') $('rs-e-links').innerHTML = searchLinks(t.value);
    if (t.id === 'rs-e-url' && R.safeUrl(t.value)) $('rs-e-source').value = R.sourceOf(R.safeUrl(t.value));
    if (t.dataset.rival) S.edit.rivals[t.dataset.rival].on = t.checked;
    calc();
  }
  function onChange(ev) {
    const t = ev.target;
    if (t.id === 'rs-file' && t.files[0]) { const file = t.files[0]; readFile(file).catch(err => { console.error(err); say('rs-csv', 'That file could not be read.', true); }); t.value = ''; }
    if (t.id === 'rs-byitself') {
      const on = t.checked && confirm(`Find matches by itself?\n\nWhile FlipLedger is open in this Chrome, the extension opens eBay and Amazon pages in tabs behind it: up to ${A_DAY} products a day, one at a time. Sure matches are saved with their cost, and you can undo them.\n\nAmazon's terms don't allow automated reading, so this is your choice.`);
      auto({ on, paused: '' }); if (!on) S.halt = S.looking; paintSaved();
      return autoTick();
    }
    if (t.id === 'rs-onlyseller') { S.seller = t.value; S.show = STEP; paintFound(); }
    if (/^rs-n-/.test(t.id)) paintSaved();
  }

  // ── From the Chrome extension ──────────────────────────────
  /** Opens the page with what the extension sent filled in. Nothing is saved until the owner presses Save. */
  function prefill(payload) {
    app = app || FLApp;
    const p = R.readPayload(payload);
    if (!p) { app.toast('The extension sent something this page can\'t read'); return false; }
    app.goTo(PAGE);
    const id = R.ebayItemId(p.url);   // an eBay page is somebody's listing, not a place to buy stock
    const opened = openEdit({
      heading: 'Add from the extension',
      // The amounts are the ones in the extension's boxes. They start from the pages the owner compared, and can be changed here.
      v: { title: p.title, phrase: R.cleanPhrase(p.title), account_id: accountNow(), source: id ? 'other' : p.source, source_url: id ? '' : p.url, ebay: id ? 'https://www.ebay.com/itm/' + id : p.ebay, confidence: p.confidence, cost: p.cost, shipping_cost: p.shipping, target_price: p.price },
    });
    // Already saved without a cost? Then this is its match, and not a second product. Your price, note and account stay.
    const e = S.edit, on = id || R.ebayItemId(p.ebay);
    if (opened && on) Promise.resolve(S.loading).then(() => {
      const was = S.edit === e && !e.dirty && inView(S.items).find(i => i.ebay_item_id === on && (i.cost === null || i.cost === undefined));
      if (was) openEdit({ heading: 'Add the match to your saved product', saved: was, v: { ...was, phrase: was.phrase || R.cleanPhrase(was.title), ebay: was.data?.ebay_url || on, target_price: was.target_price ?? p.price, cost: p.cost, shipping_cost: p.shipping, ...(id ? {} : { source: p.source, source_url: p.url, confidence: p.confidence }) } });
    });
    return opened;
  }

  FLPages.register({ id: PAGE, title: 'Research', icon: 'search', render });
  setInterval(autoTick, EVERY);
  globalThis.FLResearchPage = { prefill, autoTick };
})();
