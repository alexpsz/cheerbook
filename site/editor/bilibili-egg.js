// The hidden way to "Bilibili 自动跟随": nobody is asked to install anything. Under the
// Bilibili note in the video menu sits a small penlight; waved five times (a click, Enter or Space,
// each said aloud), it shows where the user script is, its source, and what it does and does not do.
// After the script has answered once, this browser remembers it, and the page says so once.
import { storage } from '/editor/dom.js';

const UNLOCKED_KEY = 'cheerbook.editor.bilibili-sync.v1';
const HINTS = ['', '亮了一下', '再挥几下', '快满格了', '还差一下'];
let taps = 0;

/** Whether the script has answered in this browser before. */
export const bilibiliUnlocked = () => storage.get(UNLOCKED_KEY) === true;
export const markBilibiliUnlocked = () => storage.set(UNLOCKED_KEY, true);

export function setupBilibiliEgg($) {
  const tap = $('bili-egg-tap'), hint = $('bili-egg-hint'), body = $('bili-egg-body');
  tap.addEventListener('click', () => {
    if (!body.hidden) { $('bili-egg-install').focus(); return; }
    taps = Math.min(5, taps + 1);
    tap.dataset.taps = String(taps);
    if (taps < 5) { hint.textContent = HINTS[taps]; return; }
    hint.textContent = '';
    body.hidden = false;
    tap.setAttribute('aria-expanded', 'true');
    $('bili-egg-install').focus();
  });
}
