/** Small pieces the panel and the finder page share. */
(function (root) {
  'use strict';
  /** Builds an element. Text from web pages only ever goes in as text, never as HTML. */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
    }
    e.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false && x !== ''));
    return e;
  }
  const button = (text, onclick, cls = '', more = {}) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
  const photo = item => (/^https:\/\//.test(item?.image || '') ? h('img', { src: item.image, alt: '', referrerPolicy: 'no-referrer' }) : h('div', { class: 'nopic' }));
  const money = n => (n === null || n === undefined ? '–' : (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2));
  root.FLUi = { h, button, photo, money };
})(globalThis);
