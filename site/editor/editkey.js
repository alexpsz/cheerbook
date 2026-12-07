// The edit key (worker/editkey.js). One random key per browser, kept in this browser only and
// sent with every accountless submission: for a new file the service records its hash, and a later change
// that brings the same key is marked on its pull request as the original author's own. Changes are still
// merged by the maintainer. A lost key cannot be recovered, so the panel offers to copy it, and to use one
// saved elsewhere. Words: editor.key.* (i18n/zh-Hans/editor.json).
export const STORE = 'cheerbook.editKey.v1';
export const KEY_FORMAT = /^cbk1_[A-Za-z0-9_-]{43}$/;
const OUTCOMES = {
  registered: 'editor.key.result.registered', verified: 'editor.key.result.verified',
  unverified: 'editor.key.result.unverified', unavailable: 'editor.key.result.unavailable',
  unknown: 'editor.key.result.unknown',
};

/** A new key: `cbk1_` and 32 random bytes in base64url (no padding). */
export function makeKey(random = globalThis.crypto) {
  const bytes = random.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return 'cbk1_' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The key kept in `storage`, or null. Once a key is saved, the browser's current one is read each time, so a
 * key changed in another tab is the one this tab sends too. Only when the browser refused to save does the key
 * set on this page win (`pageOnly()`), so what is shown is what is sent; it lasts until the page is closed.
 */
export function keyStore(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })()) {
  let memory = null, pageOnly = false;
  const stored = () => {
    try { const value = storage?.getItem(STORE); return KEY_FORMAT.test(value || '') ? value : null; } catch { return null; }
  };
  const read = () => (pageOnly ? memory : stored() || memory);
  const write = value => {
    memory = value;
    let kept = false;
    try { storage?.setItem(STORE, value); kept = storage?.getItem(STORE) === value; } catch { kept = false; }
    pageOnly = !kept;
    return kept;
  };
  return {
    get: read,
    /** Whether the key in use lives on this page only (the browser would not save it). */
    pageOnly: () => pageOnly,
    /** The key, made and kept now if there is none yet. */
    ensure(random) { return read() || (write(makeKey(random)), read()); },
    /** Uses a key saved elsewhere: 'saved' (kept in the browser), 'page' (this page only), or false (not a key). */
    use(value) { const key = String(value || '').trim(); if (!KEY_FORMAT.test(key)) return false; return write(key) ? 'saved' : 'page'; },
  };
}

/** What a submission sends: always a key for a new file (made if needed), and the kept one for a change. */
export function keyFields(store, editing, random) {
  const key = editing ? store.get() : store.ensure(random);
  return key ? { editKey: key } : {};
}

function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'text') node.textContent = value;
    else if (name in node && typeof value !== 'string') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

/**
 * Draws the key section in the submission panel, after the contact field (submission.js shows it for a change to a
 * file already in the library, or while the key lives on this page only), and answers
 * { fields(editing), report(result), reset(), pageOnly() } for the editor (site/editor/app.js).
 */
export function setupEditKey(panel, t, store = keyStore()) {
  // Its own small stylesheet, so the editor's sheet is untouched; the build stamps the address with its version.
  document.head.append(element('link', { rel: 'stylesheet', href: '/editor/editkey.css' }));
  const value = element('input', { id: 'edit-key-value', class: 'field', readonly: '', spellcheck: 'false', autocomplete: 'off', type: 'password', 'aria-label': t('editor.key.valueLabel') });
  const show = element('button', { type: 'button', class: 'button', 'aria-controls': 'edit-key-value', text: t('editor.key.show') });
  const copy = element('button', { type: 'button', class: 'button', text: t('editor.key.copy') });
  const paste = element('input', { id: 'edit-key-use', class: 'field', spellcheck: 'false', autocomplete: 'off', placeholder: 'cbk1_…' });
  const apply = element('button', { type: 'button', class: 'button', text: t('editor.key.useApply') });
  // Feedback sits right under the controls it answers.
  const message = element('p', { class: 'meta', role: 'status', 'aria-live': 'polite' });
  const none = element('p', { class: 'meta', text: t('editor.key.none') });
  const current = element('div', { class: 'ed-key-row' }, [value, show, copy]);
  const summary = element('summary');
  const details = element('details', { class: 'ed-key', id: 'edit-key' }, [
    summary,
    // The dialog asks for one agreement to the guide; what is the key's own to say is said with the key.
    element('p', { class: 'meta ed-key-notice', text: t('editor.key.notice') }),
    element('p', { class: 'meta', text: t('editor.key.intro') }),
    element('p', { class: 'meta ed-key-warning', text: t('editor.key.lost') }),
    none, current,
    element('label', { class: 'ed-field block', for: 'edit-key-use' }, [element('span', { text: t('editor.key.useLabel') })]),
    element('div', { class: 'ed-key-row' }, [paste, apply]),
    message,
  ]);
  // After a new file, where the person is looking (by the receipt): what happened, and the copy button again.
  const outcomeText = element('span');
  const copyAgain = element('button', { type: 'button', class: 'button', text: t('editor.key.copy'), hidden: true });
  const outcome = element('div', { class: 'meta ed-key-outcome', id: 'edit-key-outcome', role: 'status', 'aria-live': 'polite', hidden: true }, [outcomeText, copyAgain]);
  const anchor = panel.querySelector('#submission-verification');
  if (anchor) anchor.before(details); else panel.append(details);
  const receipt = panel.querySelector('#submission-receipt')?.closest('p');
  if (receipt) receipt.after(outcome); else panel.append(outcome);

  function render() {
    const key = store.get();
    none.hidden = !!key;
    current.hidden = !key;
    value.value = key || '';
    summary.textContent = t(!key ? 'editor.key.summaryNone' : store.pageOnly() ? 'editor.key.summaryPage' : 'editor.key.summarySaved');
  }
  // The key the last submission actually sent: the receipt's copy button backs up that one, whatever is in use now.
  let sent = null;
  function clearOutcome() { outcome.hidden = true; outcomeText.textContent = ''; copyAgain.hidden = true; }
  const reveal = shown => {
    value.type = shown ? 'text' : 'password';
    show.textContent = t(shown ? 'editor.key.hide' : 'editor.key.show');
  };
  show.addEventListener('click', () => reveal(value.type === 'password'));
  async function copyKey(key, say) {
    try { await navigator.clipboard.writeText(key || ''); say(t('editor.key.copied')); }
    catch {
      // By hand, the same key: shown and selected in the key field (the panel may be hidden for a new file).
      details.hidden = false;
      details.open = true;
      render();
      value.value = key || '';
      reveal(true);
      value.select();
      say(t('editor.key.copyFailed'));
    }
  }
  copy.addEventListener('click', () => copyKey(store.get(), text => { message.textContent = text; }));
  copyAgain.addEventListener('click', () => copyKey(sent, text => { outcomeText.textContent = text; }));
  apply.addEventListener('click', () => {
    const next = paste.value.trim();
    if (!KEY_FORMAT.test(next)) { message.textContent = t('editor.key.useInvalid'); paste.focus(); return; }
    const before = store.get();
    if (before && before !== next && !window.confirm(t('editor.key.replaceConfirm'))) return;
    const kept = store.use(next);
    paste.value = '';
    render();
    message.textContent = t(kept === 'saved' ? 'editor.key.useDone' : 'editor.key.useSession');
  });
  details.addEventListener('toggle', () => { if (details.open) render(); });
  render();

  return {
    fields(editing) {
      // A new submission starts: the last one's outcome no longer applies.
      clearOutcome();
      const fields = keyFields(store, editing);
      sent = fields.editKey ?? null;
      render();
      return fields;
    },
    /** Says what became of the key, from the service's answer (nothing when it says nothing). */
    report(result) {
      const said = Object.hasOwn(OUTCOMES, result?.editKey ?? '') ? OUTCOMES[result.editKey] : null;
      if (!said) { clearOutcome(); return; }
      outcome.hidden = false;
      // A key the browser would not save is gone when the page closes: say so with the receipt.
      const fragile = said === OUTCOMES.registered && store.pageOnly() && store.get() === sent;
      outcomeText.textContent = t(said) + (fragile ? ' ' + t('editor.key.result.pageOnly') : '') + ' ';
      // A key made just now cannot be recovered: offer to copy the key this submission sent, beside the receipt.
      copyAgain.hidden = said !== OUTCOMES.registered || !sent;
      render();
    },
    reset() { clearOutcome(); message.textContent = ''; paste.value = ''; reveal(false); details.open = false; },
    /** Whether there is a key and it lives on this page only: it is lost when the page closes unless copied. */
    pageOnly: () => !!store.get() && store.pageOnly(),
  };
}
