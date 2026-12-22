/**
 * The FlipLedger buttons on eBay and Amazon pages. It only draws what background.js tells it to, and passes on what is
 * pressed. It opens nothing by itself. Everything is in shadow roots, so the page's styles and ours stay apart.
 */
(function () {
  'use strict';
  if (globalThis.flButtons) return;
  globalThis.flButtons = true;
  const CSS = `:host{all:initial}*{box-sizing:border-box;margin:0;font:500 13px/1.4 Geist,Inter,system-ui,'Segoe UI',sans-serif}
    .bar{position:fixed;left:16px;bottom:16px;z-index:2147483000;max-width:min(620px,calc(100vw - 32px));display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 8px 8px 14px;background:#121417;color:#eceef1;border:1px solid #2e333b;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.35)}
    .text{color:#a9b0ba;margin-right:4px}.text b{color:#eceef1;font-weight:650}
    button{height:32px;padding:0 12px;border:1px solid #2e333b;border-radius:7px;background:#181b1f;color:#eceef1;font-weight:600;cursor:pointer;white-space:nowrap}
    button:hover{border-color:#4a515c}button.main{background:#eceef1;border-color:#eceef1;color:#111316}button.main:hover{background:#fff}
    button:focus-visible{outline:2px solid #4cc38f;outline-offset:2px}button:disabled{opacity:.5;cursor:default}button.x{border-color:transparent;background:none;color:#a9b0ba;padding:0 8px}
    button.mark{height:26px;font-size:12px;padding:0 9px;background:#121417;margin:4px 0}`;
  const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  function host(inside, tag = 'div') {
    const e = document.createElement(tag); e.dataset.flipledger = '';
    e.attachShadow({ mode: 'open' }).append(make('style', { textContent: CSS }), inside);
    return e;
  }
  const ask = message => { try { return chrome.runtime.sendMessage(message).catch(() => null); } catch { return Promise.resolve(null); } };   // the extension was reloaded in the meantime
  let bar = null, marks = [];

  function press(action, id) {
    return async e => {
      e.preventDefault(); e.stopPropagation();
      const b = e.currentTarget, was = b.textContent; b.disabled = true;
      const got = await ask({ do: action, id });
      b.disabled = false; b.textContent = got?.said || was;
      if (got?.gone) { bar?.remove(); marks.forEach(m => m.remove()); bar = null; marks = []; }
    };
  }
  /** Next to the name of each product: the link to it with the most text. */
  function mark(list) {
    const links = new Map();
    for (const a of document.querySelectorAll('a[href*="/dp/"], a[href*="/itm/"], a[href*="/gp/product/"]')) {
      const id = (a.href.match(/\/(?:dp|gp\/product|itm)\/(?:[^/?#]+\/)?([A-Z0-9]{9,15})(?=[/?#]|$)/i) || [])[1]?.toUpperCase(), size = a.textContent.trim().length;
      if (id && size > 3 && size > (links.get(id)?.size || 0)) links.set(id, { a, size });
    }
    for (const { id, label, action } of list) {
      const at = links.get(id)?.a;
      if (!at || at.dataset.flMarked) continue;
      at.dataset.flMarked = '1';
      const m = host(make('button', { type: 'button', className: 'mark', textContent: label, onclick: press(action, id) }), 'span');
      m.style.cssText = 'display:block;position:relative;z-index:1'; at.after(m); marks.push(m);
    }
  }
  async function draw() {
    const see = await ask({ page: true });
    if (!see || see.off) return;
    bar?.remove();
    bar = see.buttons?.length ? host(make('div', { className: 'bar', role: 'region', ariaLabel: 'FlipLedger' },
      make('span', { className: 'text' }, ...see.text.map((t, i) => (i % 2 ? make('b', { textContent: t }) : t))),
      ...see.buttons.map(b => make('button', { type: 'button', className: b.main ? 'main' : '', textContent: b.label, onclick: press(b.action) })),
      make('button', { type: 'button', className: 'x', textContent: '×', title: 'Hide until you open another page', ariaLabel: 'Hide', onclick: () => bar.remove() }))) : null;
    if (bar) document.body.append(bar);
    mark(see.marks || []);
  }
  draw();
  // Best seller pages load more while you scroll
  let height = 0, wait = 0;
  addEventListener('scroll', () => { clearTimeout(wait); wait = setTimeout(() => { const now = document.documentElement.scrollHeight; if (Math.abs(now - height) > 400) { height = now; draw(); } }, 900); }, { passive: true });
})();
