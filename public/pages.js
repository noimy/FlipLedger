// Pages that live in their own file register here; index.html adds them to the menu and shows them.
//
//   FLPages.register({ id:'research', title:'Research', icon:'🔎', render(el, app) { … } });
//
// render() is called every time the page is opened, the account toggle changes, or data reloads.
// It must fill `el` from scratch or update it in place, and must not lose text the user is typing.
// `app` is described in index.html, next to "const FLApp".
(function () {
  'use strict';
  const pages = [];
  globalThis.FLPages = {
    all: () => pages,
    register(page) {
      if (pages.some(p => p.id === page.id)) throw new Error('Page registered twice: ' + page.id);
      pages.push(page);
    },
  };
})();
