'use strict';
// Browsers without Web Locks (before 2022) allow concurrent writers. The last save wins.
const E = require('./editor');
const cheer = require('./cheer');
const PREFIX = 'cheerbook.editor.draft.v2.';
const LEGACY = ['cheerbook.editor.draft.v1', 'cheerbook.editor.draft.backup.v1'];
const success = value => ({ ok: true, value });
const failure = error => ({ ok: false, error });
const randomId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const validTime = n => Number.isFinite(n) && Number.isFinite(new Date(n).getTime());
const blank = E.newChart({ title: '', artist: '', duration: 0 }, '');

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
    let denied = false;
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
    const digests = new Set(items.map(r => r.legacyDigest));
    items.push(...legacyRows.filter(r => !r.legacyDigest || !digests.has(r.legacyDigest)));
    return { ...(denied ? failure('readDenied') : success()), items: items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id)) };
  }
  function save(id, data, time = Date.now()) {
    const value = { ...data, version: 2, id, updatedAt: time };
    const text = JSON.stringify(value);
    const result = write(PREFIX + id, text);
    return result.ok ? success(rememberText(value, text)) : result;
  }
  function remove(seen) {
    const id = seen.id;
    const found = raw(PREFIX + id);
    if (!found.ok) return found;
    if (found.value !== seen.savedText) return failure('changed');
    const stored = decode(found.value);
    if (stored.error === 'readDenied') return stored;
    if (stored.value?.legacyDigest) {
      for (const e of legacySources.filter(e => e.digest === stored.value.legacyDigest)) {
        const old = raw(e.key);
        if (old.error === 'readDenied') return old;
        if (old.value !== e.text || raw(e.marker).value === e.digest) continue;
        const marked = write(e.marker, e.digest);
        if (!marked.ok) return marked;
      }
    }
    try { storage().removeItem(PREFIX + id); return success(); } catch { return failure('writeDenied'); }
  }
  async function migrate() {
    const entries = [], unreadable = [];
    const now = Date.now();
    let error;
    for (const [i, key] of LEGACY.entries()) {
      const old = raw(key);
      if (!old.ok) { if (old.error === 'readDenied') error = old.error; continue; }
      const parsed = decode(old.value);
      if (!parsed.ok) { unreadable.push({ id: key, legacy: true, corrupt: true, updatedAt: parsed.updatedAt }); continue; }
      const { sourceUnchanged, dirty, savedAt, ...data } = parsed.value;
      if (parsed.defaultChart && !data.lyricsText && !data.grid) continue;
      const entry = { key, text: old.value, marker: key + '.copied-sha256', data, time: Date.parse(savedAt) || now - i };
      try {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(old.value));
        entry.digest = [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
      } catch { error = 'writeDenied'; }
      entries.push(entry);
    }
    legacySources = entries;
    legacyRows = unreadable;
    const existing = list();
    const copied = new Set(existing.items.map(d => d.legacyDigest).filter(Boolean));
    for (const e of entries) if (e.digest && raw(e.marker).value === e.digest) copied.add(e.digest);
    for (const e of entries) {
      const receipt = raw(e.marker);
      if (e.digest && receipt.value === e.digest) continue;
      let result = success();
      if (!e.digest || !existing.ok || receipt.error === 'readDenied') result = failure(existing.error || receipt.error || 'writeDenied');
      else if (!copied.has(e.digest)) {
        const id = randomId();
        let lock;
        try {
          if (locks) lock = await acquire(locks, id);
          const available = raw(PREFIX + id);
          if (locks && !lock) result = failure('busy');
          else if (available.error !== 'missing') result = failure(available.error || 'changed');
          else {
            const written = save(id, { ...e.data, legacyDigest: e.digest }, e.time);
            result = written.ok ? read(id) : written;
            if (result.ok && !exactly(result.value, written.value)) result = failure('changed');
          }
        } catch { result = failure('writeDenied'); }
        finally { lock?.release(); }
        if (result.ok) copied.add(e.digest);
      }
      if (result.ok) write(e.marker, e.digest);
      else {
        error = result.error;
        if (!legacyRows.some(r => e.digest && r.legacyDigest === e.digest)) legacyRows.push({
          ...e.data, id: e.key, legacy: true, legacyDigest: e.digest, updatedAt: e.time, error,
        });
      }
    }
    return error ? { ...failure(error), fallback: legacyRows.find(row => !row.corrupt) } : success();
  }
  async function create(data) {
    const id = randomId();
    let lease;
    try {
      lease = await acquire(locks, id);
      if (!lease) return failure('busy');
      const exists = raw(PREFIX + id);
      return exists.error === 'missing' ? save(id, data) : failure(exists.error || 'changed');
    } catch { return failure('writeDenied'); }
    finally { lease?.release(); }
  }
  return { list, read, raw, save, remove, create, migrate };
}

// The page owns one document. Reserve a fresh ID for its first real edit when it
// has no writable identity. This also makes the first pagehide save synchronous.
function documentDraft(store, locks) {
  let current, base, data, pending, lease, viewed, generation = 0;
  async function prepare(record) {
    const requested = generation;
    const id = record?.id;
    let own;
    try {
      own = id ? await acquire(locks, id) : null;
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
        E.same(next.grid, base.grid) && (next.lyricsText || '') === (base.lyricsText || '')) return false;
    if (!force && E.same(next, data)) return false;
    data = next;
    pending = true;
    return true;
  }
  function flush() {
    if (!pending) return success(current);
    if (locks && !lease) return failure('writeDenied');
    const id = current?.id || lease?.id || randomId();
    if (!current) {
      const exists = store.raw(PREFIX + id);
      if (exists.error !== 'missing') return failure(exists.error || 'changed');
    }
    const digest = current?.legacyDigest || base.legacyDigest;
    const result = store.save(id, { ...data, ...(digest && { legacyDigest: digest }) },
      Math.max(Date.now(), (current?.updatedAt || 0) + 1));
    if (result.ok) { viewed = current = result.value; pending = false; }
    return result;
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
  async function resume() {
    const prepared = await prepare(viewed);
    if (prepared.error === 'left') return prepared;
    if (prepared.error || prepared.busy || prepared.record?.savedText !== viewed?.savedText) {
      release();
      return { reload: true };
    }
    current = viewed;
    return success();
  }
  return { open, prepare, release, resume, change, flush, remove,
    get current() { return current; }, get viewed() { return viewed; }, get pending() { return !!pending; } };
}

function choose(items, query, path) {
  if (query.has('draft')) {
    const id = query.get('draft');
    return { id, draft: items.find(d => d.id === id || (query.get('from') && d.legacyDigest === query.get('from'))) };
  }
  if (path) {
    const related = items.find(d => d.sourcePath === path && !d.corrupt);
    return { path, draft: query.has('original') ? null : related, related };
  }
  return query.has('new') ? {} : { draft: items[0] };
}
module.exports = { PREFIX, LEGACY, repository, documentDraft, choose };
