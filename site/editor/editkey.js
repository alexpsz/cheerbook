// Anonymous submissions send one random key per browser. Only its hash is recorded. Authorship still requires review.
import { h } from '/editor/dom.js';
export const STORE = 'cheerbook.editKey.v1',
  KEY_FORMAT = /^cbk1_[A-Za-z0-9_-]{43}$/;
const OUTCOMES = {
  registered: 'editor.key.result.registered',
  verified: 'editor.key.result.verified',
  unverified: 'editor.key.result.unverified',
  unavailable: 'editor.key.result.unavailable',
  unknown: 'editor.key.result.unknown',
};
/** A new key: `cbk1_` and 32 random bytes in base64url (no padding). */
export function makeKey(random = globalThis.crypto) {
  const bytes = random.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return 'cbk1_' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** Reread saved keys to see other tabs' changes. If saving failed, send the key still shown on this page. */
export function keyStore(
  storage = (() => {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  })()
) {
  let memory = null,
    pageOnly = false;
  const stored = () => {
    try {
      const value = storage?.getItem(STORE);
      return KEY_FORMAT.test(value || '') ? value : null;
    } catch {
      return null;
    }
  };
  const read = () => (pageOnly ? memory : stored() || memory);
  const write = value => {
    memory = value;
    let kept = false;
    try {
      storage?.setItem(STORE, value);
      kept = storage?.getItem(STORE) === value;
    } catch {
      kept = false;
    }
    pageOnly = !kept;
    return kept;
  };
  return {
    get: read,
    /** Whether the key in use lives on this page only (the browser would not save it). */
    pageOnly: () => pageOnly,
    /** The key, made and kept now if there is none yet. */
    ensure(random) {
      return read() || (write(makeKey(random)), read());
    },
    /** Uses a key saved elsewhere: 'saved' (kept in the browser), 'page' (this page only), or false (not a key). */
    use(value) {
      const key = String(value || '').trim();
      if (!KEY_FORMAT.test(key)) return false;
      return write(key) ? 'saved' : 'page';
    },
  };
}
/** What a submission sends: always a key for a new file (made if needed), and the kept one for a change. */
export function keyFields(store, editing, random) {
  const key = editing ? store.get() : store.ensure(random);
  return key ? { editKey: key } : {};
}
/** Mount edit key controls after contact details. Keep storage and receipt state in this panel. */
export function setupEditKey(panel, t, store = keyStore()) {
  document.head.append(h('link', { rel: 'stylesheet', href: '/editor/editkey.css' })); // Use a separate, build-versioned stylesheet.
  const button = (label, props) => h('button', { class: 'button', ...props }, t(label));
  const input = (id, props) => h('input', { id, class: 'field', spellcheck: 'false', autocomplete: 'off', ...props });
  const row = (...fields) => h('div', { class: 'ed-key-row' }, fields);
  const value = input('edit-key-value', { readonly: '', type: 'password', 'aria-label': t('editor.key.valueLabel') });
  const show = button('editor.key.show', { 'aria-controls': value.id });
  const copy = button('editor.key.copy'),
    paste = input('edit-key-use', { placeholder: 'cbk1_…' }),
    apply = button('editor.key.useApply');
  const status = { role: 'status', 'aria-live': 'polite' },
    message = h('p', { class: 'meta', ...status }); // Feedback follows its controls.
  const none = h('p', { class: 'meta' }, t('editor.key.none')),
    current = row(value, show, copy),
    summary = h('summary');
  const details = h(
    'details',
    { class: 'ed-key', id: 'edit-key' },
    summary,
    h('p', { class: 'meta ed-key-notice' }, t('editor.key.notice')),
    h('p', { class: 'meta' }, t('editor.key.intro')),
    h('p', { class: 'meta ed-key-warning' }, t('editor.key.lost')),
    none,
    current,
    h('label', { class: 'ed-field block', for: paste.id }, h('span', {}, t('editor.key.useLabel'))),
    row(paste, apply),
    message
  );
  const outcomeText = h('span'),
    copyAgain = button('editor.key.copy', { hidden: true }); // Repeat the result and copy button beside the receipt.
  const outcome = h(
    'div',
    { class: 'meta ed-key-outcome', id: 'edit-key-outcome', ...status, hidden: true },
    outcomeText,
    copyAgain
  );
  const anchor = panel.querySelector('#submission-verification');
  if (anchor) anchor.before(details);
  else panel.append(details);
  const receipt = panel.querySelector('#submission-receipt')?.closest('p');
  if (receipt) receipt.after(outcome);
  else panel.append(outcome);

  function render() {
    const key = store.get();
    none.hidden = !!key;
    current.hidden = !key;
    value.value = key || '';
    summary.textContent = t(
      !key ? 'editor.key.summaryNone' : store.pageOnly() ? 'editor.key.summaryPage' : 'editor.key.summarySaved'
    );
  }
  let sent = null; // The key the last submission actually sent: the receipt's copy button backs up that one, whatever is in use now.
  function clearOutcome() {
    outcome.hidden = true;
    outcomeText.textContent = '';
    copyAgain.hidden = true;
  }
  const reveal = shown => {
    value.type = shown ? 'text' : 'password';
    show.textContent = t(shown ? 'editor.key.hide' : 'editor.key.show');
  };
  show.addEventListener('click', () => reveal(value.type === 'password'));
  async function copyKey(key, say) {
    try {
      await navigator.clipboard.writeText(key || '');
      say(t('editor.key.copied'));
    } catch {
      Object.assign(details, { hidden: false, open: true }); // Select the same key in the field, even when a new file hides the panel.
      render();
      value.value = key || '';
      reveal(true);
      value.select();
      say(t('editor.key.copyFailed'));
    }
  }
  copy.addEventListener('click', () =>
    copyKey(store.get(), text => {
      message.textContent = text;
    })
  );
  copyAgain.addEventListener('click', () =>
    copyKey(sent, text => {
      outcomeText.textContent = text;
    })
  );
  apply.addEventListener('click', () => {
    const next = paste.value.trim();
    if (!KEY_FORMAT.test(next)) {
      message.textContent = t('editor.key.useInvalid');
      paste.focus();
      return;
    }
    const before = store.get();
    if (before && before !== next && !window.confirm(t('editor.key.replaceConfirm'))) return;
    const kept = store.use(next);
    paste.value = '';
    render();
    message.textContent = t(kept === 'saved' ? 'editor.key.useDone' : 'editor.key.useSession');
  });
  details.addEventListener('toggle', () => {
    if (details.open) render();
  });
  render();
  return {
    fields(editing) {
      clearOutcome(); // A new submission starts: the last one's outcome no longer applies.
      const fields = keyFields(store, editing);
      sent = fields.editKey ?? null;
      render();
      return fields;
    },
    /** Says what became of the key, from the service's answer (nothing when it says nothing). */ report(result) {
      const said = Object.hasOwn(OUTCOMES, result?.editKey ?? '') ? OUTCOMES[result.editKey] : null;
      if (!said) {
        clearOutcome();
        return;
      }
      outcome.hidden = false;
      const fragile = said === OUTCOMES.registered && store.pageOnly() && store.get() === sent; // Warn at receipt if the key dies on close.
      outcomeText.textContent = t(said) + (fragile ? ' ' + t('editor.key.result.pageOnly') : '') + ' ';
      copyAgain.hidden = said !== OUTCOMES.registered || !sent; // Offer the actual submitted key by the receipt. New keys are unrecoverable.
      render();
    },
    reset() {
      clearOutcome();
      message.textContent = '';
      paste.value = '';
      reveal(false);
      details.open = false;
    },
    /** Whether there is a key and it lives on this page only: it is lost when the page closes unless copied. */
    pageOnly: () => !!store.get() && store.pageOnly(),
  };
}
