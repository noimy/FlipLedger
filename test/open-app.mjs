// Runs the real page script (public/index.html) with a bare-bones page, so tests use the code that ships.
import fs from 'node:fs';
import vm from 'node:vm';
import { makeSupabase } from './fake-cloud.mjs';

const read = f => fs.readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
const html = read('index.html');
const pageScript = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

const decode = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x?(27|39);/g, "'").replace(/&amp;/g, '&');

function makePage() {
  const els = new Map();
  const element = (attrs = {}) => {
    const cls = new Set();
    let inner = '';
    return {
      value: attrs.value || '', textContent: '', style: { setProperty() {} }, dataset: { ...attrs.dataset }, options: [], files: [],
      checked: false, disabled: false,
      classList: { add: c => cls.add(c), remove: (...c) => c.forEach(x => cls.delete(x)), contains: c => cls.has(c), toggle: (c, on) => (on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c) },
      get innerHTML() { return inner; },
      set innerHTML(v) {
        inner = String(v); register(inner);
        const opts = [...inner.matchAll(/<option value="([^"]*)"( selected)?/g)];
        if (opts.length) this.value = (opts.find(o => o[2]) || opts[0])[1];
      },
      insertAdjacentHTML(where, v) { register(String(v)); },
      addEventListener() {}, setAttribute() {}, focus() {}, click() {}, remove() {}, appendChild() {}, querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    };
  };
  const register = text => {
    for (const [tag] of text.matchAll(/<[a-z]+[^>]*\bid="[^"]+"[^>]*>/g)) {
      const at = n => decode((tag.match(new RegExp(`\\b${n}="([^"]*)"`)) || [])[1] || '');
      els.set(at('id'), element({ value: at('value'), dataset: { label: at('data-label') } }));
    }
  };
  register(html);
  return { els, element };
}

export async function openApp({ cloud, user = { id: 'user-1', email: 'test@example.com', user_metadata: {} }, storage = new Map(), host = 'flipledger-seven.vercel.app', fetch, hash = '' } = {}) {
  const { els, element } = makePage();
  const alerts = [], downloads = [], toasts = [];
  let confirmAnswer = true, activePage = 'dashboard', importMode = 'replace';
  const document = {
    getElementById: id => els.get(id) || null,
    querySelector: s => (s === '#sidebar .nav' ? element() : s === '.page.active' ? { id: 'page-' + activePage } : s.startsWith('input[name="importMode"]') ? { value: importMode } : null),
    querySelectorAll: s => (s === '.nav-item' ? Array.from({ length: 30 }, () => element()) : []),
    createElement: tag => {
      const el = element();
      if (tag === 'a') el.click = () => downloads.push({ name: el.download, text: el.href });
      if (tag === 'textarea') Object.defineProperty(el, 'innerHTML', { set(v) { el.value = decode(v); } });
      return el;
    },
    addEventListener() {}, body: { style: {}, appendChild: el => toasts.push(el.textContent) }, visibilityState: 'visible',
  };
  const ctx = vm.createContext({
    document, console: { ...console, warn() {}, error() {}, debug() {} }, crypto: globalThis.crypto, URLSearchParams, atob, btoa, TextDecoder, TextEncoder, setInterval: () => 0, clearInterval() {},
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) },
    location: { hostname: host, hash, pathname: '/', search: '' }, history: { replaceState() {} },
    matchMedia: () => ({ matches: true }), requestAnimationFrame: f => f(), addEventListener() {},
    // Short waits run as normal; the 2-second save delay and the 4-second eBay start are left to the test.
    setTimeout: (f, ms) => (ms >= 1000 ? 0 : setTimeout(f, 0)), clearTimeout: id => id && clearTimeout(id),
    alert: m => alerts.push(m), confirm: m => { alerts.push(m); return confirmAnswer; },
    Blob: class { constructor(p) { this.text = p.join(''); } }, URL: { createObjectURL: b => b.text }, fetch,
    supabase: { createClient: () => makeSupabase(cloud, user) },
  });
  ctx.window = ctx;
  // The same scripts the page loads, in the same order.
  for (const [, file] of html.matchAll(/<script src="\/([\w-]+\.js)"><\/script>/g)) vm.runInContext(read(file), ctx, { filename: file });
  vm.runInContext(pageScript, ctx);
  const run = code => vm.runInContext(code, ctx);
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 1)); };
  await settle();
  return {
    run, settle, storage, alerts, downloads, toasts, els,
    el: id => els.get(id),
    set: values => { for (const [id, v] of Object.entries(values)) els.get(id).value = String(v); },
    json: code => JSON.parse(run(`JSON.stringify(${code})`)),
    account: name => run(`accounts.find(a=>a.name===${JSON.stringify(name)}).id`),
    view(name) { run(`setActiveAccount(${JSON.stringify(name === 'All' ? 'all' : this.account(name))})`); },
    async sync() { const r = await run('_doSync()'); await settle(); return r; },
    set confirms(v) { confirmAnswer = v; }, set page(v) { activePage = v; }, set importMode(v) { importMode = v; },
  };
}
