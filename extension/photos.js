/**
 * How alike are two products' photos? The small free model that answers this can't be loaded inside an extension, so it
 * runs in FlipLedger's own page photos.html, in a frame nobody sees. The photos are handed to it and stay on this computer.
 */
(function (root) {
  'use strict';
  const HOME = 'https://flipledger-seven.vercel.app', WAIT = 180e3;
  let frame = null, ready = null, next = 0, works = true;
  const waiting = new Map();

  function start() {
    return ready ??= new Promise(ok => {
      frame = document.createElement('iframe');
      frame.src = HOME + '/photos.html'; frame.hidden = true; frame.title = 'Photo check';
      addEventListener('message', async ({ origin, source, data }) => {
        if (origin !== HOME || source !== frame.contentWindow || !data) return;
        if (data.ready) ok(true);
        else if (typeof data.want === 'string') source.postMessage({ photo: data.want, data: await root.FLFinder.photo(data.want).catch(() => null) }, HOME);
        else if (waiting.has(data.id)) { works = data.works !== false; waiting.get(data.id)(Array.isArray(data.scores) ? data.scores.filter(Number.isFinite) : []); waiting.delete(data.id); }
      });
      document.body.append(frame);
      setTimeout(() => ok(false), 20e3);
    });
  }
  /** For each of their photos, 0 to 1. Empty when it can't tell: then the person is asked more often. */
  async function compare(mine, theirs) {
    if (!mine.length || !theirs.length) return [];
    if (!await start()) { works = false; return []; }
    return new Promise(done => {
      const id = ++next;
      waiting.set(id, done); frame.contentWindow.postMessage({ id, mine, theirs }, HOME);
      setTimeout(() => { if (waiting.delete(id)) { works = false; done([]); } }, WAIT);
    });
  }
  root.FLPhotos = { compare, works: () => works };
})(globalThis);
