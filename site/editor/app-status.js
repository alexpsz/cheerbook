// The toolbar's status line and the phone's passing notice.
import { $, root, t } from '/editor/app.js';
import { reducedMotion } from '/editor/app-motion.js';
const BRIEF_SHOWN = 4000; // Announce then fade confirmations. Actions and warnings interrupt. Background reports wait their turn.
let statusTimer, toastTimer, statusMessage, replying, waiting;
export const statusWord = (key, params) => () => t(key, params); // Capture now as later edits may replace the song or video.
const notification = (flash, options) => (key, params) => status(statusWord(key, params), flash, options);
export const notify = {
  action: notification(true),
  brief: notification(true, { brief: true }),
  done: notification(true, { kind: 'done' }),
  info: notification(false),
  hint: notification(false, { brief: true }),
  reply: notification(true, { kind: 'reply' }),
};
export function refreshStatus() {
  const node = $('status');
  if (!node.textContent || !statusMessage) return;
  const toast = $('phone-toast'),
    text = statusMessage();
  if (!toast.hidden && toast.textContent === node.textContent) toast.textContent = text;
  node.title = node.textContent = text;
}
export function status(message, flash = false, { brief = false, kind = 'action' } = {}) {
  if (replying && kind === 'done') {
    waiting = () => status(message, flash, { brief, kind });
    return;
  }
  waiting = null;
  replying = kind === 'reply';
  statusMessage = typeof message === 'function' ? message : null;
  const node = $('status'),
    text = statusMessage ? statusMessage() : message;
  clearTimeout(statusTimer);
  node.classList.remove('fading');
  node.title = node.textContent = text;
  node.classList.toggle('flash', flash);
  if (
    (replying || (flash && !brief && kind !== 'done')) && // Show actions even if clipped status still reaches screen readers.
    (root.dataset.phone || getComputedStyle(node).clipPath !== 'none')
  )
    phoneToast(text);
  if (!brief && !replying) return;
  statusTimer = setTimeout(() => {
    replying = false;
    if (waiting) return waiting();
    const clearIt = () => {
      statusMessage = null;
      node.textContent = '';
      node.title = '';
      node.classList.remove('fading');
    };
    if (reducedMotion()) return clearIt();
    node.classList.add('fading');
    statusTimer = setTimeout(clearIt, 400);
  }, BRIEF_SHOWN);
}
function phoneToast(text) {
  const toast = $('phone-toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  Object.assign(toast, { textContent: text, hidden: false });
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, BRIEF_SHOWN);
}
