'use strict';
// Draft hand-over between Liveglow and the web editor.
// The format is written down in docs/draft-handoff.md; Liveglow's Swift copy of these rules is
// native/MiraNative/Sources/MiraStageHost/CheerDraftEnvelope.swift; it decodes the copy of
// tests/fixtures/draft-handoff.json it pinned. This is not part of the cheer file format (spec/).
//
// An envelope is `{ chart, grid?, source? }`: a cheer file's object, the tempo typed in or tapped
// (`{ bpm, anchor }`, playback seconds) and the community file it was opened from
// (`{ path, sha256 }`). Never lyrics, local paths, accounts or library identifiers.
// It travels as `v1.` + base64url(raw deflate(UTF-8 JSON)) after `#draft=` in the editor's
// address, which a browser does not send to the server.

const cheer = require('./cheer');

const VERSION_PREFIX = 'v1.';
/** Largest envelope text accepted once inflated: a cheer file's limit plus room for the rest. */
const MAX_ENVELOPE_BYTES = cheer.MAX_BYTES + 4096;
/** Largest payload (after `v1.`) looked at; well above what a full-size envelope deflates to. */
const MAX_PAYLOAD_CHARS = Math.ceil((MAX_ENVELOPE_BYTES + 1024) / 3) * 4;
const GRID_BPM = { min: 40, max: 320 };
const EDITOR_URL = 'https://cheerbook.kozueginko.com/editor/';
/**
 * The longest `#draft=` address Liveglow opens; longer drafts go by the clipboard (`#paste`).
 * Current Chrome, Firefox and Safari accept much longer addresses, but how far each one and
 * macOS's hand-off of a link to the default browser really go is not measured here; 32 000
 * characters keeps well below every documented limit we know of (unverified on real browsers).
 */
const MAX_URL_CHARS = 32000;
/** The longest `liveglow://` link Liveglow reads (CheerDraftHandoff.swift). */
const MAX_LIVEGLOW_LINK = 8192;

const ENVELOPE_KEYS = ['chart', 'grid', 'source'];
const GRID_KEYS = ['bpm', 'anchor'];
const SOURCE_KEYS = ['path', 'sha256'];
const SHA256 = /^[0-9a-f]{64}$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;

const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key));
const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

/**
 * A community file's repository path as the site stores them: `cheers/<artist>/<song>/<file>.cheer.json`,
 * each part a plain name (no `.`/`..`, backslash or control or format character, under 1024 bytes).
 */
function validSourcePath(path) {
  if (typeof path !== 'string') return false;
  const parts = path.split('/');
  if (parts.length !== 4 || parts[0] !== 'cheers' || !parts[3].endsWith('.cheer.json') || parts[3] === '.cheer.json') return false;
  return parts.slice(1).every(part => part !== '' && part !== '.' && part !== '..' &&
    new TextEncoder().encode(part).length < 1024 && !/[\\\p{Cc}\p{Cf}]/u.test(part));
}

/** `{ bpm, anchor }` for a song `duration` seconds long, or null. */
function validGrid(grid, duration) {
  return isPlainObject(grid) && onlyKeys(grid, GRID_KEYS) &&
    typeof grid.bpm === 'number' && Number.isFinite(grid.bpm) && grid.bpm >= GRID_BPM.min && grid.bpm <= GRID_BPM.max &&
    typeof grid.anchor === 'number' && Number.isFinite(grid.anchor) && grid.anchor >= 0 &&
    Number.isFinite(duration) && grid.anchor <= duration;
}

function validSource(source) {
  return isPlainObject(source) && onlyKeys(source, SOURCE_KEYS) && validSourcePath(source.path) &&
    typeof source.sha256 === 'string' && SHA256.test(source.sha256);
}

// MARK: Bytes

function toBase64URL(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64URL(text) {
  if (!BASE64URL.test(text) || text.length % 4 === 1) return null;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch { return null; }
}

/**
 * Pushes `bytes` through a (de)compression stream in small pieces, each written only when the
 * stream asks for more, and stops feeding once the output passes `limit`. A browser expands a
 * whole write before handing it on, so one large write could inflate far past the limit first.
 */
const PIECE = 1024;
async function pump(stream, bytes, limit) {
  const writer = stream.writable.getWriter();
  let stopped = false;
  // Errors on the writing side surface on the reading side, which reports them.
  const feeding = (async () => {
    for (let at = 0; at < bytes.length && !stopped; at += PIECE) {
      await writer.ready;
      // Waiting for each piece to be taken keeps the rest out of the stream once the output is over the limit.
      if (!stopped) await writer.write(bytes.subarray(at, at + PIECE));
    }
    if (!stopped) await writer.close();
  })().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      stopped = true;
      reader.cancel().catch(() => {});
      writer.abort().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  await feeding;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

const deflate = bytes => pump(new CompressionStream('deflate-raw'), bytes, Infinity);

/** Inflates at most `limit` bytes: `{ bytes }`, `{ tooLarge: true }` or `{ broken: true }` (truncated, trailing data, not deflate). */
async function inflate(bytes, limit) {
  try {
    const out = await pump(new DecompressionStream('deflate-raw'), bytes, limit);
    return out ? { bytes: out } : { tooLarge: true };
  } catch { return { broken: true }; }
}

// MARK: Envelope

/**
 * The envelope for `chart` (already the object a cheer file holds, e.g. `JSON.parse(editor.serialize(chart))`),
 * with `grid` and `source` only when valid. Returns `{ ok: true, payload, url }` (`url` null when
 * longer than MAX_URL_CHARS) or `{ ok: false, reason }` when the chart itself would not be accepted.
 */
async function encode({ chart, grid = null, source = null }) {
  const envelope = { chart };
  const checked = checkChart(chart);
  if (!checked.ok) return checked;
  if (grid && validGrid(grid, chart.song.duration)) envelope.grid = { bpm: grid.bpm, anchor: grid.anchor };
  if (source && validSource(source)) envelope.source = { path: source.path, sha256: source.sha256 };
  const text = new TextEncoder().encode(JSON.stringify(envelope));
  if (text.length > MAX_ENVELOPE_BYTES) return fail('tooLarge');
  const payload = VERSION_PREFIX + toBase64URL(await deflate(text));
  const url = EDITOR_URL + '#draft=' + payload;
  return { ok: true, payload, url: url.length <= MAX_URL_CHARS ? url : null };
}

function checkChart(chart) {
  if (!isPlainObject(chart)) return fail('chart', { errors: [{ code: 'malformed', path: '' }] });
  let text;
  // Nesting deep enough to exhaust the engine's stack is refused like any chart nested too deep.
  try { text = JSON.stringify(chart); } catch { return fail('chart', { errors: [{ code: 'tooDeep', path: '' }] }); }
  const parsed = cheer.parse(new TextEncoder().encode(text), { sharedFile: false });
  return parsed.valid ? { ok: true, parsed } : fail('chart', { errors: parsed.errors });
}

/**
 * Reads an envelope's JSON text (UTF-8 bytes). Untrusted: only `chart`, `grid` and `source` are
 * allowed, no duplicate keys anywhere, the chart must pass the reader's full check (§6, local
 * draft: no author needed), grid and source are checked field by field.
 * Returns `{ ok: true, chart, warnings, grid, source }` (grid / source null when absent) or
 * `{ ok: false, reason, errors? }` with reason one of
 * 'tooLarge' | 'notJSON' | 'duplicateKey' | 'unknownField' | 'chart' | 'grid' | 'source'.
 */
function readEnvelope(bytes) {
  if (bytes.length > MAX_ENVELOPE_BYTES) return fail('tooLarge');
  let text, root;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    root = JSON.parse(text);
  } catch { return fail('notJSON'); }
  if (!isPlainObject(root)) return fail('notJSON');
  const scanned = cheer.scanText(text);
  if (scanned.notJSON) return fail('notJSON');
  if (scanned.duplicate) return fail('duplicateKey');
  if (!onlyKeys(root, ENVELOPE_KEYS) || !('chart' in root)) return fail('unknownField');
  const checked = checkChart(root.chart);
  if (!checked.ok) return checked;
  const chart = checked.parsed.chart;
  if ('grid' in root && !validGrid(root.grid, chart.song.duration)) return fail('grid');
  if ('source' in root && !validSource(root.source)) return fail('source');
  return {
    ok: true, chart, warnings: checked.parsed.warnings,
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
  if (inflated.tooLarge) return fail('tooLarge');
  if (inflated.broken) return fail('payload');
  return readEnvelope(inflated.bytes);
}

/**
 * What the editor's address carries: `{ kind: 'draft', payload }` for `#draft=…`, `{ kind: 'paste' }`
 * for `#paste`, null otherwise. The page removes either from the address before using it.
 */
function fromHash(hash) {
  if (typeof hash !== 'string') return null;
  if (hash.startsWith('#draft=')) return { kind: 'draft', payload: hash.slice('#draft='.length) };
  if (hash === '#paste') return { kind: 'paste' };
  return null;
}

/**
 * Liveglow's launch link for a draft whose canonical text is on the clipboard: the text's
 * SHA-256, then, only when there are any, the tempo (`bpm`, `anchor`) and the community file
 * (`path`, `source`). Without either it is exactly the link older Liveglow versions read.
 */
function liveglowLink(digest, { grid = null, source = null, duration } = {}) {
  let url = 'liveglow://cheer/draft?sha256=' + digest;
  if (grid && validGrid(grid, duration)) url += `&bpm=${encodeURIComponent(String(grid.bpm))}&anchor=${encodeURIComponent(String(grid.anchor))}`;
  const withSource = source && validSource(source) ? `${url}&path=${encodeURIComponent(source.path)}&source=${source.sha256}` : url;
  // Liveglow ignores links longer than this; a very long community path is left out rather than losing the draft.
  return withSource.length <= MAX_LIVEGLOW_LINK ? withSource : url;
}

/** Digest for protocols that support it. Insecure HTTP origins can still edit local files. */
async function sha256(bytes) {
  try {
    const hash = await globalThis.crypto?.subtle?.digest('SHA-256', bytes);
    return hash ? Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') : null;
  } catch { return null; }
}

module.exports = {
  sha256,
  VERSION_PREFIX, MAX_ENVELOPE_BYTES, MAX_PAYLOAD_CHARS, MAX_URL_CHARS, MAX_LIVEGLOW_LINK, EDITOR_URL, GRID_BPM,
  encode, decode, readEnvelope, fromHash, liveglowLink, validGrid, validSource, validSourcePath, toBase64URL, fromBase64URL,
};
