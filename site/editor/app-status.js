// The toolbar's status line and the phone's passing notice.
import { $, root, t } from '/editor/app.js';
import { reducedMotion } from '/editor/app-motion.js';

// A message that only confirms something done, needing nothing from the maker (`brief`), is read out
// and shown for a few seconds, then fades from the toolbar: a confirmation like "已加载 YouTube 视频"
// left standing there says nothing. Errors and messages that ask for a step stay until the next one.
// `kind` says what a message is, never its wording (the words change with the page's language):
// 'done' reports something finished and is not repeated as a toast where the toolbar is clipped;
// 'reply' answers what the user just did where the page shows nothing else for it ("已复制", "已保存"):
// brief, shown on screen too where the toolbar is clipped, and not covered by a 'done' report while it
// shows: the last such report waits and shows after it;
// 'action' (the default) asks for a step, warns, or reports a problem, and shows at once.
const BRIEF_SHOWN = 4000;
let statusTimer = 0;
let statusMessage = null;
let replying = false;
let waiting = null;
// Capture the parameters when the action happens; a later edit may replace that song or video.
export const statusWord = (key, params) => () => t(key, params);
export function refreshStatus() {
  const node = $('status');
  if (!node.textContent || !statusMessage) return;
  const toast = $('phone-toast');
  if (!toast.hidden && toast.textContent === node.textContent) toast.textContent = statusMessage();
  node.title = node.textContent = statusMessage();
}
export function status(message, flash = false, { brief = false, kind = 'action' } = {}) {
  if (replying && kind === 'done') { waiting = [message, flash, { brief, kind }]; return; }
  waiting = null;
  replying = kind === 'reply';
  if (replying) brief = true;
  statusMessage = typeof message === 'function' ? message : null;
  const text = statusMessage ? statusMessage() : message;
  const node = $('status');
  clearTimeout(statusTimer);
  node.classList.remove('fading');
  node.textContent = text;
  // It sits in the toolbar's one line, cut short when long: the whole message on hover (and read out).
  node.title = text;
  node.classList.toggle('flash', flash);
  // A clipped toolbar still announces the status. Also show actionable messages on screen.
  if ((replying || (flash && !brief && kind !== 'done'))
      && (root.dataset.phone || getComputedStyle(node).clipPath !== 'none')) phoneToast(text);
  if (!brief) return;
  statusTimer = setTimeout(() => {
    replying = false;
    if (waiting) { status(...waiting); return; }
    const clearIt = () => { statusMessage = null; node.textContent = ''; node.title = ''; node.classList.remove('fading'); };
    if (reducedMotion()) { clearIt(); return; }
    node.classList.add('fading');
    statusTimer = setTimeout(clearIt, 400);
  }, BRIEF_SHOWN);
}

let toastTimer = 0;
function phoneToast(text) {
  const toast = $('phone-toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, BRIEF_SHOWN);
}
