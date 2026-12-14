'use strict'; // Enable the short-link button only once its local clipboard handler is ready.
(() => {
  const LINK = /^\/s\/[0-9a-f]{8}\/$/;
  const SHOWN = 2000; // "已复制" stays just long enough to be read, then the button offers the copy again.
  const timers = new WeakMap();

  async function write(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  /** The browser refused the clipboard: the link is shown in a field, selected, to be copied by hand. */ function showManual(
    button,
    link
  ) {
    const row = button.closest('.actions') || button;
    let manual = row.nextElementSibling;
    if (!manual || !manual.classList.contains('share-manual')) {
      manual = document.createElement('p');
      manual.className = 'share-manual';
      const label = document.createElement('label'),
        text = document.createElement('span'),
        field = document.createElement('input');
      Object.assign(field, { type: 'text', readOnly: true, className: 'field', spellcheck: false });
      field.setAttribute('translate', 'no');
      field.addEventListener('focus', () => field.select());
      label.append(text, field);
      manual.append(label);
      row.after(manual);
    }
    manual.querySelector('span').textContent = button.dataset.failedLabel || '';
    const field = manual.querySelector('input');
    field.value = link;
    field.focus();
    field.select();
  }
  function showCopied(button) {
    const idle = button.querySelector('[data-share-idle]'),
      done = button.querySelector('[data-share-done]');
    const status = button.parentElement && button.parentElement.querySelector('[data-share-status]');
    if (!idle || !done) return;
    idle.hidden = true;
    done.hidden = false;
    if (status) status.textContent = done.textContent;
    clearTimeout(timers.get(button));
    timers.set(
      button,
      setTimeout(() => {
        idle.hidden = false;
        done.hidden = true;
        if (status) status.textContent = '';
      }, SHOWN)
    );
  }
  function setup() {
    for (const button of document.querySelectorAll('button[data-share-link]')) button.hidden = false;
    document.addEventListener('click', async event => {
      const button = event.target instanceof Element ? event.target.closest('button[data-share-link]') : null;
      if (!button || !LINK.test(button.dataset.shareLink || '')) return;
      const link = location.origin + button.dataset.shareLink;
      if (await write(link)) showCopied(button);
      else showManual(button, link);
    });
  }
  if (globalThis.CBLocale && globalThis.CBLocale.ready) globalThis.CBLocale.ready.then(setup);
  else setup();
})();
