// A video's song start as the editor shows it and as it is typed in. Pure functions; which
// start is in use is lib/video.js loadedSongStart, the one value shown, remembered and written.

/** A start typed in: seconds or m:ss(.s), with a leading minus for a video that begins mid-song. Null if unreadable. */
export function parseSignedStart(text) {
  const trimmed = String(text ?? '').trim().replace(/^[−–]/, '-');
  const negative = trimmed.startsWith('-');
  const body = (negative ? trimmed.slice(1) : trimmed).trim().replace('：', ':');
  let seconds = null;
  let match = /^(\d{1,4}):(\d{1,2}(?:\.\d+)?)$/.exec(body);
  if (match) {
    if (Number(match[2]) >= 60) return null;
    seconds = Number(match[1]) * 60 + Number(match[2]);
  } else if ((match = /^\d{1,5}(?:\.\d+)?$/.exec(body))) {
    seconds = Number(body);
  }
  seconds = seconds === null ? null : Math.round(seconds * 1000) / 1000;
  // The format's range for a video's start (lib/video.js FILE_START): −7200 to 86400 seconds.
  if (seconds === null || !Number.isFinite(seconds) || seconds > (negative ? 7200 : 86400)) return null;
  return negative && seconds ? -seconds : seconds;
}

/** A start as the editor shows it, to a tenth of a second: 0:12.3, or −0:01.2 for a video that begins mid-song. */
export function formatSignedStart(seconds) {
  const tenths = Math.round(Math.abs(Number(seconds) || 0) * 10);
  const m = Math.floor(tenths / 600), s = Math.floor((tenths % 600) / 10);
  return `${seconds < 0 && tenths ? '−' : ''}${m}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

/**
 * The start typed into the edit field. The field opens with the start to a tenth of a second
 * (`shown`); a start kept to the millisecond (2.125, say) would be rounded by reading that text
 * back, so Enter on the text as it opened keeps `start` exactly. Anything else is read as typed.
 */
export function typedStart(text, shown, start) {
  if (typeof shown === 'string' && String(text ?? '').trim() === shown.trim() && Number.isFinite(start)) return start;
  return parseSignedStart(text);
}

/**
 * Which of the start's actions apply: "归零" when the start is not 0 already; "恢复文件起点" when the cheer
 * file gives this video a start (not 0) other than the one in use.
 */
export function startActions(offset, fileStart) {
  const now = Number.isFinite(offset) ? offset : 0;
  return {
    zero: now !== 0,
    fileStart: Number.isFinite(fileStart) && fileStart !== 0 && Math.abs(fileStart - now) >= 0.0005,
  };
}
