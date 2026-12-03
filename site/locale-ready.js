// Runs after parsing, before the page's own deferred scripts/modules. English UI
// scripts can still initialize when either the bootstrap or its page pack failed.
(() => {
  const here = document.currentScript;
  function fallback() {
    if (!here.dataset.fallback) return Promise.resolve();
    return new Promise(resolve => {
      const script = document.createElement('script');
      const done = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(done, 3000);
      script.onload = script.onerror = done;
      script.src = here.dataset.fallback;
      document.head.append(script);
    });
  }
  if (globalThis.CBLocale) globalThis.CBLocale.start(fallback);
  else globalThis.CBLocale = { ready: fallback() };
})();
