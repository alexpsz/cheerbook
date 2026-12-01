'use strict';
// "Bilibili 自动跟随": the messages between this site's editor and the user script a
// visitor may install themselves (site/extras/bilibili-sync.user.js). The script runs only inside
// Bilibili's own embed player (player.bilibili.com/player.html) while CheerBook embeds it, reads the
// standard <video> element there and answers a few commands. Nothing here asks Bilibili for anything.
//
// The user script cannot load this file (it has no @require), so it carries its own copy of the
// constants and checks below; tests/bilisync.test.js holds the two to the same values and behaviour.
//
// Handshake: the script posts `hello` to its parent with the site's origin as targetOrigin (never
// '*'); the editor checks that the message comes from the frame it made, from Bilibili's player
// origin, for the video it loaded, and answers `connect` with a MessagePort. From then on only the
// private port carries messages: `state` from the script (on every media event, 4 times a second
// while playing, once a second while paused), `cmd` from the editor, `ack` for each command.
const NAMESPACE = 'cheerbook-bilibili-sync';
const PROTOCOL = 1;
// Where the script may be embedded: the site itself, nothing else (no preview hosts, no localhost).
const HOST_ORIGINS = Object.freeze(['https://cheerbook.kozueginko.com']);
// Where the editor accepts the script's messages from: the embed player only.
const PLAYER_ORIGIN = 'https://player.bilibili.com';
// `stop`: the page is done with this player; the script lets its port go and stops watching.
const COMMANDS = Object.freeze(['play', 'pause', 'seek', 'setRate', 'stop']);
const RATE = Object.freeze({ min: 0.25, max: 2 });
const MAX_TIME = 86400;
const ACK_ERRORS = Object.freeze(['notAllowed', 'noMedia', 'rejected', 'failed']);
const BVID = /^BV[0-9A-Za-z]{10}$/;
const AID = /^[1-9][0-9]{0,14}$/;

const plain = value => !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const ours = data => plain(data) && data.ns === NAMESPACE && data.v === PROTOCOL && typeof data.type === 'string';
const onlyKeys = (data, keys) => Object.keys(data).every(key => keys.includes(key));
const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_TIME;

/**
 * The script's `hello` (posted to the parent window): which video the player shows and the script's
 * version. Null for anything else, including another protocol version.
 */
function readHello(data) {
  if (!ours(data) || data.type !== 'hello' || !onlyKeys(data, ['ns', 'v', 'type', 'bvid', 'aid', 'page', 'script'])) return null;
  const { bvid = null, aid = null, page = 1, script = '' } = data;
  if (bvid !== null && !(typeof bvid === 'string' && BVID.test(bvid))) return null;
  if (aid !== null && !(typeof aid === 'string' && AID.test(aid))) return null;
  if ((bvid === null) === (aid === null)) return null;
  if (!Number.isInteger(page) || page < 1 || page > 1000) return null;
  if (typeof script !== 'string' || script.length > 20 || !/^[0-9.]*$/.test(script)) return null;
  return { bvid, aid, page, script };
}

/** Whether a hello names the video of a link lib/video.js read (`{ platform: 'bilibili', bvid, aid, page }`). */
function helloMatches(hello, link) {
  if (!hello || !link || link.platform !== 'bilibili') return false;
  const page = link.page || 1;
  if (hello.page !== page) return false;
  // BV ids are case-sensitive (two that differ only in case are two videos), as lib/video.js compares them.
  if (link.bvid) return hello.bvid !== null && hello.bvid === link.bvid;
  return hello.aid !== null && hello.aid === link.aid;
}

/** The editor's answer to a hello; the MessagePort travels beside it. */
const connectMessage = () => ({ ns: NAMESPACE, v: PROTOCOL, type: 'connect' });

/**
 * A `state` from the script, or null. `media` false: the player has no usable <video> (yet, or any
 * more); then the numbers are 0. `event` names what just happened, when something did.
 */
function readState(data) {
  if (!ours(data) || data.type !== 'state' || !onlyKeys(data, ['ns', 'v', 'type', 'media', 'time', 'duration', 'paused', 'rate', 'ended', 'event'])) return null;
  const { media, paused, ended, rate, event = null } = data;
  if (typeof media !== 'boolean' || typeof paused !== 'boolean' || typeof ended !== 'boolean') return null;
  if (!time(data.time) || !time(data.duration)) return null;
  if (typeof rate !== 'number' || !(rate >= 0.0625 && rate <= 16)) return null;
  if (event !== null && !['play', 'pause', 'seeked', 'ended', 'ratechange', 'durationchange', 'media'].includes(event)) return null;
  return { media, time: data.time, duration: data.duration, paused, rate, ended, event };
}

/** An `ack` from the script for command `id`, or null. */
function readAck(data) {
  if (!ours(data) || data.type !== 'ack' || !onlyKeys(data, ['ns', 'v', 'type', 'id', 'ok', 'error'])) return null;
  if (!Number.isSafeInteger(data.id) || data.id < 1 || typeof data.ok !== 'boolean') return null;
  if (data.ok ? data.error !== undefined : !ACK_ERRORS.includes(data.error)) return null;
  return { id: data.id, ok: data.ok, error: data.ok ? null : data.error };
}

/** A command for the script, or null when the page itself asks for something the script would refuse. */
function commandMessage(id, action, value) {
  if (!Number.isSafeInteger(id) || id < 1 || !COMMANDS.includes(action)) return null;
  const message = { ns: NAMESPACE, v: PROTOCOL, type: 'cmd', id, action };
  if (action === 'seek') { if (!time(value)) return null; message.value = value; }
  if (action === 'setRate') { if (!(typeof value === 'number' && value >= RATE.min && value <= RATE.max)) return null; message.value = value; }
  return message;
}

/**
 * The script's reading of a command (its own copy is held to this one by the tests): `{ id, action,
 * value }`, or null for anything that is not exactly one of the four with a value in range.
 */
function readCommand(data) {
  if (!ours(data) || data.type !== 'cmd' || !onlyKeys(data, ['ns', 'v', 'type', 'id', 'action', 'value'])) return null;
  const { id, action, value } = data;
  if (!Number.isSafeInteger(id) || id < 1 || !COMMANDS.includes(action)) return null;
  if (action === 'seek') return time(value) ? { id, action, value } : null;
  if (action === 'setRate') return typeof value === 'number' && value >= RATE.min && value <= RATE.max ? { id, action, value } : null;
  return value === undefined ? { id, action, value: null } : null;
}

module.exports = {
  NAMESPACE, PROTOCOL, HOST_ORIGINS, PLAYER_ORIGIN, COMMANDS, RATE, MAX_TIME, ACK_ERRORS,
  readHello, helloMatches, connectMessage, readState, readAck, commandMessage, readCommand,
};
