// Where the song's 0 s is in the loaded video, as the editor shows, remembers and writes
// it. Pure functions, so the screen, this browser's record and the cheer file read one value.

/**
 * The song's start in `video` (seconds in the video; negative when the video begins mid-song), or null
 * while there is nothing to say. YouTube: the start in use, `offset`, whether marked or only nudged —
 * a nudge without marking first must not leave the file a different start from the one heard.
 * Bilibili: the start it was loaded with ("提前 / 推后" there only corrects when "开始" was pressed).
 */
export function songStartOf(video, offset) {
  if (!video || !video.link) return null;
  if (video.mode === 'youtube') return video.loading ? null : Number.isFinite(offset) ? offset : 0;
  if (video.mode === 'bilibili') return video.songStart ?? video.start ?? 0;
  return null;
}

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
