'use strict'; // Share only chart, grid and community source. Exclude lyrics, local paths and account data (docs/draft-handoff.md).
const cheer = require('./cheer'),
  { gridFromBPM, GRID_BPM } = require('./suggest');
const VERSION_PREFIX = 'v1.';
/** Largest envelope text accepted once inflated: a cheer file's limit plus room for the rest. */ const MAX_ENVELOPE_BYTES =
  cheer.MAX_BYTES + 4096;
/** Largest payload (after `v1.`) looked at; well above what a full-size envelope deflates to. */
const MAX_PAYLOAD_CHARS = Math.ceil((MAX_ENVELOPE_BYTES + 1024) / 3) * 4,
  EDITOR_URL = 'https://cheerbook.kozueginko.com/editor/';
/** Use #paste above the conservative link length shared with Liveglow. */ const MAX_URL_CHARS = 32000;
/** The longest `liveglow://` link Liveglow reads (CheerDraftHandoff.swift). */
const MAX_LIVEGLOW_LINK = 8192,
  ENVELOPE_KEYS = ['chart', 'grid', 'source'],
  GRID_KEYS = ['bpm', 'anchor'];
const SOURCE_KEYS = ['path', 'sha256'],
  SHA256 = /^[0-9a-f]{64}$/,
  BASE64URL = /^[A-Za-z0-9_-]*$/;
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key)),
  fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
/** Accept a community file path with three plain components under cheers/. */ function validSourcePath(path) {
  if (typeof path !== 'string') return false;
  const parts = path.split('/');
  if (parts.length !== 4 || parts[0] !== 'cheers' || !parts[3].endsWith('.cheer.json') || parts[3] === '.cheer.json')
    return false;
  return parts
    .slice(1)
    .every(
      part =>
        part !== '' &&
        part !== '.' &&
        part !== '..' &&
        new TextEncoder().encode(part).length < 1024 &&
        !/[\\\p{Cc}\p{Cf}]/u.test(part)
    );
}
const validGrid = (grid, duration) =>
  cheer.isPlainObject(grid) &&
  onlyKeys(grid, GRID_KEYS) &&
  Number.isFinite(duration) &&
  gridFromBPM(grid.bpm, grid.anchor, duration) !== null;
const validSource = source =>
  cheer.isPlainObject(source) &&
  onlyKeys(source, SOURCE_KEYS) &&
  validSourcePath(source.path) &&
  typeof source.sha256 === 'string' &&
  SHA256.test(source.sha256);
// MARK: Bytes
function toBase64URL(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64URL(text) {
  if (!BASE64URL.test(text) || text.length % 4 === 1) return null;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)),
      bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
/** Feed the compression stream on demand. Stop as soon as the output exceeds its limit. */ async function pump(
  stream,
  bytes,
  limit = Infinity
) {
  const writer = stream.writable.getWriter(),
    reader = stream.readable.getReader();
  const piece = limit === Infinity ? Math.max(1, bytes.length) : 1024; // Write one piece at a time so cancellation stops further writes.
  const feeding = (async () => {
    for (let at = 0; at < bytes.length; at += piece) await writer.write(bytes.subarray(at, at + piece));
    await writer.close();
  })().catch(() => {}); // The reader reports transform errors.
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      reader.cancel().catch(() => {});
      writer.abort().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  await feeding;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
const deflate = bytes => pump(new CompressionStream('deflate-raw'), bytes);
/** Inflates at most `limit` bytes: `{ bytes }`, `{ tooLarge: true }` or `{ broken: true }` (truncated, trailing data, not deflate). */
async function inflate(bytes, limit) {
  try {
    const out = await pump(new DecompressionStream('deflate-raw'), bytes, limit);
    return out ? { bytes: out } : { tooLarge: true };
  } catch {
    return { broken: true };
  }
}
// MARK: Envelope
/** Encode the validated chart and any valid optional fields. Long payloads have no direct URL. */
async function encode({ chart, grid = null, source = null }) {
  const envelope = { chart },
    checked = checkChart(chart);
  if (!checked.valid) return fail('chart', { errors: checked.errors });
  if (grid && validGrid(grid, chart.song.duration)) envelope.grid = { bpm: grid.bpm, anchor: grid.anchor };
  if (source && validSource(source)) envelope.source = { path: source.path, sha256: source.sha256 };
  const text = new TextEncoder().encode(JSON.stringify(envelope));
  if (text.length > MAX_ENVELOPE_BYTES) return fail('tooLarge');
  const payload = VERSION_PREFIX + toBase64URL(await deflate(text)),
    url = EDITOR_URL + '#draft=' + payload;
  return { ok: true, payload, url: url.length <= MAX_URL_CHARS ? url : null };
}
/** Measure the chart alone as compact JSON, then run the same checks as a local file. */ function checkChart(chart) {
  const invalid = code => ({ errors: [{ code, path: '' }] });
  if (!cheer.isPlainObject(chart)) return invalid('malformed');
  let text;
  try {
    text = JSON.stringify(chart);
  } catch {
    return invalid('tooDeep');
  }
  return cheer.parse(new TextEncoder().encode(text), { sharedFile: false });
}
function readEnvelope(bytes) {
  // Reject unknown or repeated keys and bad options. Validate locally to allow unsigned drafts.
  if (bytes.length > MAX_ENVELOPE_BYTES) return fail('tooLarge');
  const { value: root, unreadable, notJSON, duplicate } = cheer.readJSON(bytes, { objectOnly: true });
  if (unreadable || notJSON) return fail('notJSON');
  if (duplicate) return fail('duplicateKey');
  if (!onlyKeys(root, ENVELOPE_KEYS) || !('chart' in root)) return fail('unknownField');
  const { chart, warnings, errors } = checkChart(root.chart);
  if (errors) return fail('chart', { errors });
  if ('grid' in root && !validGrid(root.grid, chart.song.duration)) return fail('grid');
  if ('source' in root && !validSource(root.source)) return fail('source');
  return {
    ok: true,
    chart,
    warnings,
    grid: root.grid ? { bpm: root.grid.bpm, anchor: root.grid.anchor } : null,
    source: root.source ? { path: root.source.path, sha256: root.source.sha256 } : null,
  };
}
/** Decodes a `v1.…` payload (what follows `#draft=`): readEnvelope's result, or reason 'payload' / 'version' / 'tooLarge'. */
async function decode(payload) {
  if (typeof payload !== 'string') return fail('payload');
  if (!payload.startsWith(VERSION_PREFIX)) return fail(/^v\d+\./.test(payload) ? 'version' : 'payload');
  const body = payload.slice(VERSION_PREFIX.length);
  if (body.length > MAX_PAYLOAD_CHARS) return fail('tooLarge');
  const bytes = fromBase64URL(body);
  if (!bytes || !bytes.length) return fail('payload');
  const inflated = await inflate(bytes, MAX_ENVELOPE_BYTES);
  return inflated.tooLarge ? fail('tooLarge') : inflated.broken ? fail('payload') : readEnvelope(inflated.bytes);
}
/** Recognize #draft and #paste. The page removes either fragment before processing it. */ function fromHash(hash) {
  if (typeof hash !== 'string') return null;
  return hash.startsWith('#draft=')
    ? { kind: 'draft', payload: hash.slice('#draft='.length) }
    : hash === '#paste'
      ? { kind: 'paste' }
      : null;
}
/** The Liveglow link names the clipboard text by SHA-256 and may carry grid and source. */
function liveglowLink(digest, { grid = null, source = null, duration } = {}) {
  let url = 'liveglow://cheer/draft?sha256=' + digest;
  if (grid && validGrid(grid, duration))
    url += `&bpm=${encodeURIComponent(String(grid.bpm))}&anchor=${encodeURIComponent(String(grid.anchor))}`;
  const withSource =
    source && validSource(source) ? `${url}&path=${encodeURIComponent(source.path)}&source=${source.sha256}` : url;
  return withSource.length <= MAX_LIVEGLOW_LINK ? withSource : url; // Drop a long source path to keep the draft within Liveglow's link limit.
}
/** Digest for protocols that support it. Insecure HTTP origins can still edit local files. */ async function sha256(
  bytes
) {
  try {
    const hash = await globalThis.crypto?.subtle?.digest('SHA-256', bytes);
    return hash ? Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') : null;
  } catch {
    return null;
  }
}
module.exports = {
  sha256,
  VERSION_PREFIX,
  MAX_ENVELOPE_BYTES,
  MAX_PAYLOAD_CHARS,
  MAX_URL_CHARS,
  MAX_LIVEGLOW_LINK,
  EDITOR_URL,
  GRID_BPM,
  encode,
  decode,
  readEnvelope,
  fromHash,
  liveglowLink,
  validGrid,
  validSource,
  validSourcePath,
  toBase64URL,
  fromBase64URL,
};
