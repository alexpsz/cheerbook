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

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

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
    let denied = false;
    legacyReadDenied = false;
    const now = Date.now();
    let error;
    for (const [i, key] of LEGACY.entries()) {
      const old = raw(key);
      if (!old.ok) { if (old.error === 'readDenied') { denied = true; error = old.error; } continue; }
      const parsed = decode(old.value);
      if (!parsed.ok) { unreadable.push({ id: key, legacy: true, corrupt: true, updatedAt: parsed.updatedAt }); continue; }
      const { sourceUnchanged, dirty, savedAt, ...data } = parsed.value;
      if (parsed.defaultChart && !data.lyricsText && !data.grid) continue;
      const entry = { key, text: old.value, marker: key + '.copied-sha256', data, time: Date.parse(savedAt) || now - i };
      try {
        entry.digest = await sha256(new TextEncoder().encode(old.value));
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
        const written = await create({ ...e.data, legacyDigest: e.digest }, e.time);
        result = written.ok ? read(written.value.id) : written;
        if (result.ok && !exactly(result.value, written.value)) result = failure('changed');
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
    legacyReadDenied = denied;
    return error ? { ...failure(error), fallback: legacyRows.find(row => !row.corrupt) } : success();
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
  async function importDraft(digest, data) {
    async function findOrCreate() {
      const listing = list();
      const match = listing.items.find(row => row.importDigest === digest);
      if (match) return success(match);
      if (!listing.ok) return listing;
      return create({ ...data, importDigest: digest });
    }
    try {
      return locks ? await locks.request('cheerbook.import.' + digest, findOrCreate) : await findOrCreate();
    } catch { return failure('writeDenied'); }
  }
  return { list, read, raw, json, write, save, insert, remove, create, importDraft, migrate };
}

// The page owns one document. Reserve a fresh ID for its first real edit when it
// has no writable identity. This also makes the first pagehide save synchronous.
function documentDraft(store, locks) {
  let current, base, data, pending, lease, viewed, generation = 0;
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
  function flush() {
    if (!pending) return success(current);
    if (locks && !lease) return failure('writeDenied');
    const id = current?.id || lease?.id || randomId();
    const digest = current?.legacyDigest || base.legacyDigest;
    const body = { ...data, ...(digest && { legacyDigest: digest }),
      ...(current?.importDigest && { importDigest: current.importDigest }) };
    const result = current ? store.save(id, body, Math.max(Date.now(), current.updatedAt + 1)) : store.insert(id, body);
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
  return { open, prepare, release, change, flush, remove,
    get current() { return current; }, get viewed() { return viewed; }, get pending() { return !!pending; }, get pendingContent() { return pending ? data : null; } };
}

function choose(items, query, path) {
  const identities = ['draft', 'cheer', 'new'].filter(key => query.has(key));
  if (identities.length > 1 || identities.some(key => query.getAll(key).length !== 1)) return failure('link');
  const from = query.get('from');
  if (query.has('draft')) {
    const id = query.get('draft');
    const draft = id && items.find(row => from && LEGACY.includes(id) ? row.legacyDigest === from : row.id === id);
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
