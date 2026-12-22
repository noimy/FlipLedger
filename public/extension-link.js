// Talks to the FlipLedger Chrome extension: puts products into its finder and reads what came out. It can't start a search.
// Chrome only lets this site through (see externally_connectable in extension/manifest.json).
(function (root) {
  'use strict';
  const ID = 'nmgdbiphcaijpaifhmpaogpkdhecbbin';   // follows from "key" in extension/manifest.json
  /** What the extension answers, or null when it isn't there. */
  const ask = message => new Promise(done => {
    const to = root.chrome?.runtime;
    if (!to?.sendMessage) return done(null);
    try { to.sendMessage(ID, message, reply => done(to.lastError ? null : reply ?? null)); } catch { done(null); }
  });
  root.FLExtension = {
    ID, DOWNLOAD: 'https://github.com/noimy/FlipLedger/archive/refs/heads/main.zip',
    hello: () => ask({ type: 'hello' }),
    /** Opens the hunter, or page 'scanner' or 'tracker'. */
    show: page => ask({ type: 'show', page }),
    /** Amazon products whose price and stock it should follow: [{ id, title, sell, live }]. watched: what it saw last. */
    watch: items => ask({ type: 'watch', items }),
    watched: () => ask({ type: 'watched' }),
    /** eBay products to look up: [{ id, title, image, price, shipping, sold, row, own }]. { added, known, full } */
    add: items => ask({ type: 'add', items }),
    /** Everything in the finder, each with its state, match and profit. */
    finds: () => ask({ type: 'finds' }),
    got: ids => ask({ type: 'got', ids }),
    drop: ids => ask({ type: 'drop', ids }),
  };
})(globalThis);
