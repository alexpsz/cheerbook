import { formatTime } from '/editor/dom.js';
export function parseSignedStart(text) {
  // A video may begin mid-song. Accept a signed seconds or m:ss value with fractional seconds.
  const trimmed = String(text ?? '')
      .trim()
      .replace(/^[−–]/, '-'),
    negative = trimmed.startsWith('-');
  const body = (negative ? trimmed.slice(1) : trimmed).trim().replace('：', ':');
  const match = /^(?:(\d{1,4}):(\d{1,2}(?:\.\d+)?)|(\d{1,5}(?:\.\d+)?))$/.exec(body);
  if (!match) return null;
  const [, minutes, part, whole] = match;
  if (minutes && Number(part) >= 60) return null;
  const value = minutes ? Number(minutes) * 60 + Number(part) : Number(whole),
    seconds = Math.round(value * 1000) / 1000;
  if (seconds > (negative ? 7200 : 86400)) return null;
  return negative && seconds ? -seconds : seconds;
}
/** Suppress the sign if the displayed value rounds to zero. */
export function formatSignedStart(seconds) {
  const shown = formatTime(Math.abs(Number(seconds)));
  return seconds < 0 && shown !== '0:00.0' ? '−' + shown : shown;
}
/** An untouched field displays tenths but must keep the original millisecond precision. */
export function typedStart(text, shown, start) {
  return typeof shown === 'string' && String(text ?? '').trim() === shown.trim() && Number.isFinite(start)
    ? start
    : parseSignedStart(text);
}
/** Zero already has its own button. Offer file timing only when it differs by at least half a millisecond. */
export function startActions(offset, fileStart) {
  const now = Number.isFinite(offset) ? offset : 0;
  return {
    zero: now !== 0,
    fileStart: Number.isFinite(fileStart) && fileStart !== 0 && Math.abs(fileStart - now) >= 0.0005,
  };
}
