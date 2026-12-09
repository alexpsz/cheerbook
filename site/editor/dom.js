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

/**
 * Set the words of a node that is rendered again and again. Assigning textContent replaces the
 * text node even when the words are the same, and Safari sends no click when the text node under
 * the pointer goes away between mousedown and mouseup (a field's change event fires in that gap).
 */
export function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

/** Copy presentation from a fresh render of the same component. Live controls
 * keep their value, listeners, focus, selection, and in-progress composition. */
function refreshLabels(live, next) {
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

/** `render` draws `live` again on an empty copy, and only the copy's words go over (refreshLabels). */
export function retranslate(live, render) {
  const next = live.cloneNode(false);
  render(next);
  refreshLabels(live, next);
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
  run.flush = (...args) => { clearTimeout(timer); timer = null; return fn(...args); };
  run.cancel = () => { clearTimeout(timer); timer = null; };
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

const REPO = 'https://github.com/alexpsz/cheerbook';

/**
 * Opens GitHub's page for `path` in this repository: its edit page when `editing`, else a new file with `text`
 * in the address when that stays within 7500 characters. GitHub's edit page cannot be prefilled, so there (and
 * for a longer text) `text` goes to the clipboard, or a download named `name`. Says 'opened', 'copied' or 'downloaded'.
 */
export async function openOnGitHub({ path, editing, text, name }) {
  const base = editing ? `${REPO}/edit/main/${path.split('/').map(encodeURIComponent).join('/')}` : `${REPO}/new/main?filename=${encodeURIComponent(path)}`;
  if (!editing) {
    const full = `${base}&value=${encodeURIComponent(text)}`;
    if (full.length <= 7500) { window.open(full, '_blank', 'noopener'); return 'opened'; }
  }
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch { download(name, text); }
  window.open(base, '_blank', 'noopener');
  return copied ? 'copied' : 'downloaded';
}

/**
 * A dialog opened from a menu gives the focus to `target` (the menu's button) when it closes: the
 * menu item it was opened from is hidden by then. Not when `target` is hidden, or `wanted()` says no.
 */
export function focusOnClose(dialog, target, wanted = () => true) {
  dialog.addEventListener('close', () => { if (target && !target.hidden && wanted()) target.focus({ preventScroll: true }); });
}

/** Browser storage that never throws: private windows and blocked storage just remember nothing. */
export const storage = {
  get(key) { try { const text = localStorage.getItem(key); return text ? JSON.parse(text) : null; } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* nothing stored */ } },
};

/** True while the keyboard belongs to a text field, a menu or a dialog rather than the editor. */
export function typingTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog[open], .menu:popover-open, #rate')) return true;
  return target.matches('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="color"]), textarea, select, [contenteditable="true"]');
}
