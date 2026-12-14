'use strict'; // Check the frame, origin and video before handing over a private MessagePort. Use that port for all later traffic.
const NAMESPACE = 'cheerbook-bilibili-sync',
  PROTOCOL = 1;
// Where the script may be embedded: the site itself, nothing else (no preview hosts, no localhost).
const HOST_ORIGINS = Object.freeze(['https://cheerbook.kozueginko.com']);
const PLAYER_ORIGIN = 'https://player.bilibili.com'; // Where the editor accepts the script's messages from: the embed player only.
// `stop`: the page is done with this player; the script lets its port go and stops watching.
const COMMANDS = Object.freeze(['play', 'pause', 'seek', 'setRate', 'stop']),
  RATE = Object.freeze({ min: 0.25, max: 2 }),
  MAX_TIME = 86400;
const ACK_ERRORS = Object.freeze(['notAllowed', 'noMedia', 'rejected', 'failed']),
  BVID = /^BV[0-9A-Za-z]{10}$/,
  AID = /^[1-9][0-9]{0,14}$/;
const plain = value =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
function matches(data, type, fields) {
  if (!plain(data) || data.ns !== NAMESPACE || data.v !== PROTOCOL || data.type !== type) return false;
  const keys = ['ns', 'v', 'type', ...fields];
  return Object.keys(data).every(key => keys.includes(key));
}
const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_TIME;
/** Validate the script version string and a single video identifier in a hello. */ function readHello(data) {
  if (!matches(data, 'hello', ['bvid', 'aid', 'page', 'script'])) return null;
  const { bvid = null, aid = null, page = 1, script = '' } = data;
  if (bvid !== null && !(typeof bvid === 'string' && BVID.test(bvid))) return null;
  if (aid !== null && !(typeof aid === 'string' && AID.test(aid))) return null;
  if ((bvid === null) === (aid === null) || !Number.isInteger(page) || page < 1 || page > 1000) return null;
  return typeof script !== 'string' || script.length > 20 || !/^[0-9.]*$/.test(script)
    ? null
    : { bvid, aid, page, script };
}
/** Whether a hello names the video of a link lib/video.js read (`{ platform: 'bilibili', bvid, aid, page }`). */
function helloMatches(hello, link) {
  if (!hello || !link || link.platform !== 'bilibili' || hello.page !== (link.page || 1)) return false;
  return link.bvid ? hello.bvid !== null && hello.bvid === link.bvid : hello.aid !== null && hello.aid === link.aid; // BV IDs differ by case.
}
/** The editor's answer to a hello; the MessagePort travels beside it. */ const connectMessage = () => ({
  ns: NAMESPACE,
  v: PROTOCOL,
  type: 'connect',
});
/** Validate the playback snapshot, including states sent while the player has no media. */ function readState(data) {
  if (!matches(data, 'state', ['media', 'time', 'duration', 'paused', 'rate', 'ended', 'event'])) return null;
  const { media, paused, ended, rate, event = null } = data;
  if (
    typeof media !== 'boolean' ||
    typeof paused !== 'boolean' ||
    typeof ended !== 'boolean' ||
    !time(data.time) ||
    !time(data.duration)
  )
    return null;
  if (typeof rate !== 'number' || !(rate >= 0.0625 && rate <= 16)) return null;
  if (event !== null && !['play', 'pause', 'seeked', 'ended', 'ratechange', 'durationchange', 'media'].includes(event))
    return null;
  return { media, time: data.time, duration: data.duration, paused, rate, ended, event };
}
/** An `ack` from the script for command `id`, or null. */ function readAck(data) {
  if (
    !matches(data, 'ack', ['id', 'ok', 'error']) ||
    !Number.isSafeInteger(data.id) ||
    data.id < 1 ||
    typeof data.ok !== 'boolean'
  )
    return null;
  if (data.ok ? data.error !== undefined : !ACK_ERRORS.includes(data.error)) return null;
  return { id: data.id, ok: data.ok, error: data.ok ? null : data.error };
}
/** A command for the script, or null when the page itself asks for something the script would refuse. */
function commandMessage(id, action, value) {
  const message = { ns: NAMESPACE, v: PROTOCOL, type: 'cmd', id, action };
  if (action === 'seek' || action === 'setRate') message.value = value;
  return readCommand(message) ? message : null;
}
/** Match the standalone script's command checks, including value bounds. */ function readCommand(data) {
  if (!matches(data, 'cmd', ['id', 'action', 'value'])) return null;
  const { id, action, value } = data;
  if (!Number.isSafeInteger(id) || id < 1 || !COMMANDS.includes(action)) return null;
  if (action === 'seek') return time(value) ? { id, action, value } : null;
  if (action === 'setRate')
    return typeof value === 'number' && value >= RATE.min && value <= RATE.max ? { id, action, value } : null;
  return value === undefined ? { id, action, value: null } : null;
}
module.exports = {
  NAMESPACE,
  PROTOCOL,
  HOST_ORIGINS,
  PLAYER_ORIGIN,
  COMMANDS,
  RATE,
  MAX_TIME,
  ACK_ERRORS,
  readHello,
  helloMatches,
  connectMessage,
  readState,
  readAck,
  commandMessage,
  readCommand,
};
