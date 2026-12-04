'use strict';
// Browsers without Web Locks (before 2022) allow concurrent writers. The last save wins.
const E = require('./editor');
const cheer = require('./cheer');
const { sha256 } = require('./handoff');
const COMPENSATION = 'cheerbook.editor.compensation.v1';
const PREFIX = 'cheerbook.editor.draft.v2.';
const LEGACY = ['cheerbook.editor.draft.v1', 'cheerbook.editor.draft.backup.v1'];
const success = value => ({ ok: true, value });
const failure = error => ({ ok: false, error });
const randomId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const validTime = n => Number.isFinite(n) && Number.isFinite(new Date(n).getTime());
const blank = E.newChart({ title: '', artist: '', duration: 0 }, '');

const legacyIdentity = row => row.legacyDigest || row.legacyText;

function exactly(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && exactly(a[k], b[k]));
}
function decode(raw) {
  let value;
  try {
    value = JSON.parse(raw);
    const chart = value.chart;
    const editable = cheer.readDraftChart(chart);
    if (editable) return { ...success({ ...value, chart: editable }), defaultChart: exactly(chart, blank) };
  } catch { /* malformed JSON or record */ }
  return { ...failure('corrupt'), updatedAt: validTime(value?.updatedAt) ? value.updatedAt : null };
}

// Resolve on acquisition. The Web Locks callback stays alive until the document releases it.
function acquire(manager, id) {
  if (!manager) return Promise.resolve({ id, release() {} });
  return new Promise((resolve, reject) => {
    manager.request('cheerbook.draft.' + id, { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise(release => resolve({ id, release }));
    }).catch(reject);
  });
}
function rememberText(value, text) {
  Object.defineProperty(value, 'savedText', { value: text });
  return value;
}
function repository(storage, locks) {
  let legacyRows = [];
  let legacySources = [];
  let legacyReadDenied = false;
  function raw(key) {
    try {
      const value = storage().getItem(key);
      return value === null ? failure('missing') : success(value);
    } catch { return failure('readDenied'); }
  }
  function write(key, value) {
    try { storage().setItem(key, value); return success(); }
    catch (err) { return failure(['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(err.name) ? 'quota' : 'writeDenied'); }
  }
  function json(key) {
    const found = raw(key);
    if (!found.ok) return found;
    try { return success(JSON.parse(found.value)); }
    catch { return failure('corrupt'); }
  }
  function updateJSON(key, change) {
    const stored = json(key);
    if (!stored.ok && stored.error !== 'missing') return stored;
    return write(key, JSON.stringify(change(stored.value)));
  }
  const compensation = () => E.clampedCompensation(json(COMPENSATION).value);
  const setCompensation = seconds => write(COMPENSATION, String(E.clampedCompensation(seconds)));
  function read(id) {
    const found = raw(PREFIX + id);
    if (!found.ok) return found;
    const record = decode(found.value);
    if (!record.ok) return { ...record, text: found.value };
    const v = record.value;
    rememberText(v, found.value);
    return v.version === 2 && v.id === id && validTime(v.updatedAt) ? record
      : { ...failure('corrupt'), updatedAt: validTime(v.updatedAt) ? v.updatedAt : null, text: found.value };
  }
  function list() {
    const items = [];
    let denied = legacyReadDenied;
    try {
      const s = storage();
      for (let i = 0; i < s.length; ++i) {
        const key = s.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const id = key.slice(PREFIX.length), r = read(id);
        if (r.ok) items.push(r.value);
        else if (r.error === 'corrupt') items.push(rememberText({ id, corrupt: true, updatedAt: r.updatedAt }, r.text));
        else if (r.error === 'readDenied') denied = true;
      }
    } catch { denied = true; }
    const digests = new Set(items.map(legacyIdentity));
    items.push(...legacyRows.filter(r => !legacyIdentity(r) || !digests.has(legacyIdentity(r))));
    return { ...(denied ? failure('readDenied') : success()), items: items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id)) };
  }
  function save(id, data, time = Date.now()) {
    const { compensation: oldCalibration, ...draft } = data;
    const value = { ...draft, version: 2, id, updatedAt: time };
    const text = JSON.stringify(value);
    const result = write(PREFIX + id, text);
    return result.ok ? success(rememberText(value, text)) : result;
  }
  function insert(id, data, time) {
    const existing = raw(PREFIX + id);
    return existing.error === 'missing' ? save(id, data, time) : failure(existing.error || 'changed');
  }
  function remove(seen) {
    const id = seen.id;
    const found = raw(PREFIX + id);
    if (!found.ok) return found;
    if (found.value !== seen.savedText) return failure('changed');
    const stored = decode(found.value);
    if (stored.error === 'readDenied') return stored;
    if (stored.ok && legacyIdentity(stored.value)) {
      for (const e of legacySources.filter(e => e.identity === legacyIdentity(stored.value) || e.text === stored.value.legacyText)) {
        const old = raw(e.key);
        if (old.error === 'readDenied') return old;
        if (old.value !== e.text || raw(e.marker).value === e.identity) continue;
        const marked = write(e.marker, e.identity);
        if (!marked.ok) return marked;
      }
    }
    try { storage().removeItem(PREFIX + id); return success(); } catch { return failure('writeDenied'); }
  }
  async function migrate() {
    const entries = [], unreadable = [];
    let denied = false;
    legacyReadDenied = false;
    const now = Date.now();
    let error;
    let needCalibration = raw(COMPENSATION).error === 'missing';
    for (const [i, key] of LEGACY.entries()) {
      const old = raw(key);
      if (!old.ok) { if (old.error === 'readDenied') { denied = true; error = old.error; needCalibration = false; } continue; }
      const parsed = decode(old.value);
      if (!parsed.ok) { unreadable.push({ id: key, legacy: true, corrupt: true, updatedAt: parsed.updatedAt }); continue; }
      const { sourceUnchanged, dirty, savedAt, compensation: oldCalibration, ...data } = parsed.value;
      if (needCalibration && Number.isFinite(oldCalibration)) {
        const saved = setCompensation(oldCalibration);
        if (!saved.ok) error = saved.error;
        needCalibration = false;
      }
      // The v1 writer also used an empty string when no lyrics had ever been set.
      if (data.lyricsText === '') delete data.lyricsText;
      if (parsed.defaultChart && !data.lyricsText && !data.grid) continue;
      const entry = { key, text: old.value, marker: key + '.copied-sha256', data, time: Date.parse(savedAt) || now - i };
      const digest = await sha256(new TextEncoder().encode(old.value));
      entry.provenance = digest ? { legacyDigest: digest } : { legacyText: old.value };
      entry.identity = digest || old.value;
      entries.push(entry);
    }
    legacySources = entries;
    legacyRows = unreadable;
    const existing = list();
    if (needCalibration && existing.ok) {
      const previous = existing.items.find(row => !row.legacy && Number.isFinite(row.compensation));
      if (previous) {
        const saved = setCompensation(previous.compensation);
        if (!saved.ok) error = saved.error;
      }
    }
    const copied = new Set(existing.items.map(legacyIdentity).filter(Boolean));
    // Old receipts are SHA-256. Where hashing is unavailable the exact v1
    // text is the receipt, including after Web Crypto becomes available again.
    for (const e of entries) {
      const receipt = raw(e.marker).value;
      if (receipt === e.identity || receipt === e.text || copied.has(e.text)) copied.add(e.identity);
    }
    for (const e of entries) {
      const receipt = raw(e.marker);
      if (receipt.value === e.identity || receipt.value === e.text) continue;
      let result = success();
      if (!existing.ok || receipt.error === 'readDenied') result = failure(existing.error || receipt.error);
      else if (!copied.has(e.identity)) {
        const written = await create({ ...e.data, ...e.provenance }, e.time);
        result = written.ok ? read(written.value.id) : written;
        if (result.ok && !exactly(result.value, written.value)) result = failure('changed');
        if (result.ok) copied.add(e.identity);
      }
      if (result.ok) write(e.marker, e.identity);
      else {
        error = result.error;
        if (!legacyRows.some(r => legacyIdentity(r) === e.identity)) legacyRows.push({
          ...e.data, id: e.key, legacy: true, ...e.provenance, updatedAt: e.time, error,
        });
      }
    }
    legacyReadDenied = denied;
    return error ? { ...failure(error), fallback: legacyRows.find(row => !row.corrupt) } : success();
  }
  async function legacyProof(id, pinnedText) {
    const entry = legacySources.find(e => e.key === id);
    if (entry && (!pinnedText || pinnedText === entry.text)) {
      return { text: entry.text, digest: entry.provenance.legacyDigest };
    }
    if (pinnedText) return { text: pinnedText, digest: await sha256(new TextEncoder().encode(pinnedText)) };
  }
  async function create(data, time) {
    const id = randomId();
    let lease;
    try {
      lease = await acquire(locks, id);
      if (!lease) return failure('busy');
      return insert(id, data, time);
    } catch { return failure('writeDenied'); }
    finally { lease?.release(); }
  }
  async function importDraft(digest, data, text) {
    if (!digest && typeof text !== 'string') return failure('corrupt');
    async function findOrCreate() {
      const listing = list();
      const match = listing.items.find(row => (digest && row.importDigest === digest) ||
        (typeof text === 'string' && row.importText === text));
      if (match) return success(match);
      if (!listing.ok) return listing;
      return create({ ...data, ...(digest ? { importDigest: digest } : { importText: text }) });
    }
    try {
      return locks ? await locks.request('cheerbook.import.' + (digest || 'raw'), findOrCreate) : await findOrCreate();
    } catch { return failure('writeDenied'); }
  }
  return { list, read, raw, json, updateJSON, compensation, setCompensation, write, save, insert, remove, create, importDraft, migrate, legacyProof };
}

// The page owns one document. Reserve a fresh ID for its first real edit when it
// has no writable identity. This also makes the first pagehide save synchronous.
function documentDraft(store, locks) {
  let current, base, data, pending, lease, viewed, generation = 0;
  let pendingCompensation = null;
  async function prepare(record, detached = false) {
    const requested = generation;
    const id = record?.id;
    let own;
    try {
      own = id && !detached ? await acquire(locks, id) : null;
      if (requested !== generation) { own?.release(); return failure('left'); }
      const busy = !!id && !own;
      const latest = id && store.read(id);
      if (latest && !latest.ok) { own?.release(); return latest; }
      if (!own) own = await acquire(locks, randomId());
      if (requested !== generation) { own?.release(); return failure('left'); }
      if (!own) return failure('writeDenied');
      lease = own;
      return { record: latest?.value, busy };
    } catch {
      own?.release();
      return failure(requested === generation ? 'writeDenied' : 'left');
    }
  }
  function release() {
    ++generation;
    lease?.release();
    lease = null;
  }
  function open(record, snapshot, prepared = {}) {
    viewed = record;
    current = prepared.busy ? null : record;
    base = data = snapshot;
    pending = false;
  }
  function change(next, force = false) {
    if (!force && !current && !pending && E.same(next.chart, base.chart) &&
        E.same(next.grid, base.grid) && next.lyricsText === base.lyricsText) return false;
    if (!force && E.same(next, data)) return false;
    data = next;
    pending = true;
    return true;
  }
  function flushChart() {
    if (!pending) return success(current);
    if (locks && !lease) return failure('writeDenied');
    const id = current?.id || lease?.id || randomId();
    const body = { ...data };
    // Provenance and pending reader notices belong only to the original ID.
    for (const key of ['legacyDigest', 'legacyText', 'importDigest', 'importText', 'importWarnings']) {
      if (current?.[key]) body[key] = current[key];
      else delete body[key];
    }
    const result = current ? store.save(id, body, Math.max(Date.now(), current.updatedAt + 1)) : store.insert(id, body);
    if (result.ok) { viewed = current = result.value; pending = false; }
    return result;
  }
  function changeCompensation(seconds) {
    pendingCompensation = seconds;
  }
  function flush() {
    const chart = flushChart();
    if (pendingCompensation === null) return chart;
    const setting = store.setCompensation(pendingCompensation);
    if (setting.ok) pendingCompensation = null;
    return chart.ok && !setting.ok ? setting : chart;
  }
  function takeWarnings() {
    if (!Array.isArray(current?.importWarnings) || !current.importWarnings.length) return [];
    const { importWarnings, ...body } = current;
    const result = store.save(current.id, body, current.updatedAt);
    if (result.ok) current = viewed = result.value;
    return importWarnings.filter(issue => typeof issue?.code === 'string');
  }
  async function remove(seen) {
    let own;
    try {
      if (lease?.id !== seen.id) {
        own = await acquire(locks, seen.id);
        if (!own) return failure('busy');
      }
      const removed = store.remove(seen);
      if (removed.ok && viewed?.id === seen.id) {
        // Deletion can free the quota that blocked this edit. The departing
        // page must not recreate the deleted body in its pagehide flush.
        pending = false;
        current = null;
        release();
      }
      return removed;
    } catch { return failure('writeDenied'); }
    finally { own?.release(); }
  }
  return { open, prepare, release, change, changeCompensation, flush, remove, takeWarnings,
    get current() { return current; }, get viewed() { return viewed; }, get pending() { return !!pending || pendingCompensation !== null; }, get pendingContent() { return pending ? data : pendingCompensation; } };
}

function choose(items, query, path, proof) {
  const identities = ['draft', 'cheer', 'new'].filter(key => query.has(key));
  if (identities.length > 1 || identities.some(key => query.getAll(key).length !== 1)) return failure('link');
  const from = query.get('from');
  if (query.has('draft')) {
    const id = query.get('draft');
    const draft = id && items.find(row => {
      if (!LEGACY.includes(id)) return row.id === id;
      if (from) return row.legacyDigest === from;
      if (proof) return row.legacyText === proof.text || (proof.digest && row.legacyDigest === proof.digest);
      return row.id === id;
    });
    return draft ? { id, draft } : failure('missing');
  }
  if (query.has('cheer') || path) {
    if (!path) return failure('link');
    const related = items.find(row => row.sourcePath === path && !row.corrupt && (!from || row.id === from));
    return { path, related, draft: query.has('original') ? null : related };
  }
  if (query.has('new')) return {};
  return query.size ? failure('link') : { draft: items[0] };
}
module.exports = { sha256, PREFIX, LEGACY, repository, documentDraft, choose };
