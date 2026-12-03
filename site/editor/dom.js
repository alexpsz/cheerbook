// Small helpers for the web editor. Every piece of text goes in through textContent or attributes,
// never innerHTML, so nothing a file or a lyric holds can become markup.

/** An element: `h('button', { class: 'x', onclick }, 'text', child)`. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'style' && typeof value === 'object') for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) { while (node.firstChild) node.firstChild.remove(); return node; }

/** Copy presentation from a fresh render of the same component. Live controls
 * keep their value, listeners, focus, selection, and in-progress composition. */
export function refreshLabels(live, next) {
  if (live.nodeType !== next.nodeType || live.nodeName !== next.nodeName) return;
  if (live.nodeType === Node.TEXT_NODE) {
    if (live.data !== next.data) live.data = next.data;
    return;
  }
  for (const attr of ['aria-label', 'title', 'placeholder']) {
    if (next.hasAttribute(attr)) live.setAttribute(attr, next.getAttribute(attr));
  }
  if (live.matches('textarea,input')) return;
  const count = Math.min(live.childNodes.length, next.childNodes.length);
  for (let index = 0; index < count; index++) refreshLabels(live.childNodes[index], next.childNodes[index]);
}

/** 75.36 → "1:15.4"; negative times read as 0. */
export function formatTime(seconds) {
  const tenths = Math.max(0, Math.round((Number(seconds) || 0) * 10));
  const m = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

/** 241 → "4:01". */
export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function debounce(fn, ms) {
  let timer = null;
  const run = (...args) => { clearTimeout(timer); timer = setTimeout(() => { timer = null; fn(...args); }, ms); };
  run.flush = (...args) => { clearTimeout(timer); timer = null; fn(...args); };
  run.pending = () => timer !== null;
  return run;
}

/** Saves a file through the browser's download, from text or bytes. */
export function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Browser storage that never throws: private windows and blocked storage just remember nothing. */
export const storage = {
  get(key) { try { const text = localStorage.getItem(key); return text ? JSON.parse(text) : null; } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* nothing stored */ } },
};

/**
 * Before the draft is replaced: a pending (debounced) save is written first, then the backup is
 * made from the editor as it is now (`record()`), so it holds the last edit even when saving the
 * draft failed; with no editor yet, the stored draft is copied. Returns whether a backup was written.
 */
export function backUpDraft(store, { save, record, draftKey, backupKey }) {
  if (save && save.pending()) save.flush();
  const value = record ? record() : store.get(draftKey);
  return value ? store.set(backupKey, value) : false;
}

/**
 * Before the draft is replaced (opening a file, a draft from Liveglow, "新建"): a draft
 * with unsaved changes of any kind (members and their names count, not only cheers) is asked about
 * first, then backed up; if the backup cannot be written the maker is asked again, without the
 * promise. A draft with nothing unsaved is replaced as it is and the backup slot is left alone, so
 * an earlier backup is not overwritten by a file opened and left unchanged. True to go on.
 *
 * The backup can be brought back from the menu, so a draft that was backed up is
 * replaced without a question and `kept()` says where it went; only a backup that could not be
 * written still asks, because then the draft really would be gone.
 */
export function confirmReplace({ unsaved, action, t, ask, backUp, kept = null }) {
  if (!unsaved) return true;
  if (backUp()) { kept?.(); return true; }
  return ask(t('editor.draft.confirmWithoutBackup', { action }));
}

/** True while the keyboard belongs to a text field, a menu or a dialog rather than the editor. */
export function typingTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog[open], .menu:popover-open, #rate')) return true;
  return target.matches('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="color"]), textarea, select, [contenteditable="true"]');
}
