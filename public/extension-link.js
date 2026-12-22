// Talks to the FlipLedger Chrome extension, which does the looking on eBay and Amazon in this browser.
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
    find: ({ id, title, image }) => ask({ type: 'find', id, title, image }),
  };
})(globalThis);
