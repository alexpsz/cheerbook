// Set text and attributes directly so file and lyric content can never become HTML.
export const pageTranslator = i18n =>
  i18n.liveTranslator(() => globalThis.CB_MESSAGES, {
    strict: /[?&]i18n-debug(?:[=&]|$)/.test(location.search || ''),
    warn: message => console.warn(message),
  });
/** An element: `h('button', { class: 'x', onclick }, 'text', child)`. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  if (tag === 'button' && !Object.hasOwn(props, 'type')) node.setAttribute('type', 'button');
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'style' && typeof value === 'object')
      for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
/** Flag a scroller with data-more-below while content lies past its lower edge; the stylesheet fades that edge. */
export function markMoreBelow(scroller) {
  const mark = () =>
    scroller.toggleAttribute('data-more-below', scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 1);
  scroller.addEventListener('scroll', mark, { passive: true });
  const sizes = new ResizeObserver(mark); // Opening, a resized window and rows that grow or appear all change a size.
  for (const node of [scroller, ...scroller.children]) sizes.observe(node);
}
export function clear(node) {
  while (node.firstChild) node.firstChild.remove();
  return node;
}
/** Replacing unchanged text between pointer down and up loses the click in WebKit. */
export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
export function optionalAttribute(node, name, value) {
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
}
/** Copy fresh presentation onto live controls, preserving value, listeners, focus, selection and composition. */ function refreshLabels(
  live,
  next
) {
  if (live.nodeType !== next.nodeType || live.nodeName !== next.nodeName) return;
  if (live.nodeType === Node.TEXT_NODE) {
    if (live.data !== next.data) live.data = next.data;
    return;
  }
  for (const attr of ['aria-label', 'title', 'placeholder'])
    if (next.hasAttribute(attr)) live.setAttribute(attr, next.getAttribute(attr));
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
function clockFace(seconds, tenths) {
  const scale = tenths ? 10 : 1,
    ticks = Math.max(0, Math.round((Number(seconds) || 0) * scale)),
    minute = 60 * scale,
    rest = Math.floor((ticks % minute) / scale);
  return Math.floor(ticks / minute) + ':' + String(rest).padStart(2, '0') + (tenths ? '.' + (ticks % 10) : '');
}
/** 75.36 → "1:15.4"; negative times read as 0. */
export function formatTime(seconds) {
  return clockFace(seconds, true);
}
/** 241 → "4:01". */
export function formatClock(seconds) {
  return clockFace(seconds, false);
}
export function debounce(fn, ms) {
  let timer = null;
  const run = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  run.flush = (...args) => {
    clearTimeout(timer);
    timer = null;
    return fn(...args);
  };
  run.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  run.pending = () => timer !== null;
  return run;
}
export const onSubmit = (form, apply) =>
  form.addEventListener('submit', event => {
    event.preventDefault();
    apply?.();
  });
export const onUpload =
  read =>
  ({ target }) => {
    const file = target.files[0];
    target.value = ''; // Allow the very next selection to be the same file.
    if (file) read(file);
  };
export async function uploadBytes(file, limit) {
  // Read one byte past the limit to trigger the format's own size error.
  return new Uint8Array(await (file.size > limit ? file.slice(0, limit + 1) : file).arrayBuffer());
}
/** Saves a file through the browser's download, from text or bytes. */
export function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type })),
    link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const REPO = 'https://github.com/alexpsz/cheerbook';
// Prefill GitHub only for new files within 7500 URL characters. Otherwise report the clipboard or download result.
export async function openOnGitHub({ path, editing, text, name }) {
  const base = editing
    ? `${REPO}/edit/main/${path.split('/').map(encodeURIComponent).join('/')}`
    : `${REPO}/new/main?filename=${encodeURIComponent(path)}`;
  if (!editing) {
    const full = `${base}&value=${encodeURIComponent(text)}`;
    if (full.length <= 7500) {
      window.open(full, '_blank', 'noopener');
      return 'opened';
    }
  }
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    download(name, text);
  }
  window.open(base, '_blank', 'noopener');
  return copied ? 'copied' : 'downloaded';
}
/** A dialog's close event can arrive after the user has already selected another menu item. */
export const focusInOverlay = () => document.activeElement?.closest('dialog[open], :popover-open');
export function focusOnClose(dialog, target, wanted = () => true) {
  dialog.addEventListener('close', () => {
    if (target && !target.hidden && wanted() && !focusInOverlay()) target.focus({ preventScroll: true });
  });
}
/** Browser storage that never throws: private windows and blocked storage just remember nothing. */
export const storage = {
  get(key) {
    try {
      const text = localStorage.getItem(key);
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing stored */
    }
  },
};
/** True while the keyboard belongs to a text field, a menu or a dialog rather than the editor. */
export function typingTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('dialog[open], .menu:popover-open, #rate')) return true;
  return target.matches(
    'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="color"]), textarea, select, [contenteditable="true"]'
  );
}
