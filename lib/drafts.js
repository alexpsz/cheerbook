'use strict';
const E = require('./editor');
const cheer = require('./cheer');
const PREFIX = 'cheerbook.editor.draft.v2.';
const LEGACY = ['cheerbook.editor.draft.v1', 'cheerbook.editor.draft.backup.v1'];
const TAB = 'cheerbook.editor.document.v2';
const HANDOFF = 'cheerbook.editor.handoff.v2';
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
    if (!record.ok) return record;
    const v = record.value;
    return v.version === 2 && v.id === id && validTime(v.updatedAt) ? record
      : { ...failure('corrupt'), updatedAt: validTime(v.updatedAt) ? v.updatedAt : null };
  }
  function list() {
    const items = [];
    try {
      const s = storage();
      for (let i = 0; i < s.length; ++i) {
        const key = s.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const id = key.slice(PREFIX.length), r = read(id);
        if (r.ok) items.push(r.value);
        else if (r.error === 'corrupt') items.push({ id, corrupt: true, updatedAt: r.updatedAt });
        else if (r.error === 'readDenied') return { ...r, items };
      }
    } catch { return { ...failure('readDenied'), items }; }
    const digests = new Set(items.map(r => r.legacyDigest));
    items.push(...legacyRows.filter(r => !r.legacyDigest || !digests.has(r.legacyDigest)));
    return { ok: true, items: items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id)) };
  }
  function save(id, data, time = Date.now()) {
    const value = { ...data, version: 2, id, updatedAt: time };
    const result = write(PREFIX + id, JSON.stringify(value));
    return result.ok ? success(value) : result;
  }
  function remove(id) {
    const stored = read(id);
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
    const entries = [];
    const now = Date.now();
    let error;
    for (const [i, key] of LEGACY.entries()) {
      const old = raw(key);
      if (!old.ok) { if (old.error === 'readDenied') error = old.error; continue; }
      const parsed = decode(old.value);
      if (!parsed.ok) continue;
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
    legacyRows = [];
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
    return error ? { ...failure(error), fallback: legacyRows[0] } : success();
  }
  return { list, read, raw, save, remove, migrate };
}

function documentDraft(store, locks) {
  const stamp = randomId();
  let current, base, data, pending, lease, viewed, suspended = false;
  async function prepare(record) {
    const id = record?.id;
    if (id && lease?.id === id && !suspended) return { lease, record: current };
    let own = id && await acquire(locks, id);
    const busy = !!id && !own;
    const latest = id && store.read(id);
    if (latest && !latest.ok) { own?.release(); return { error: latest.error }; }
    if (!own) own = await acquire(locks, randomId());
    if (!own) return { error: 'writeDenied' };
    return { lease: own, record: latest?.value, busy };
  }
  function release() {
    suspended = true;
    lease?.release();
    lease = null;
  }
  function open(record, snapshot, prepared = {}) {
    if (lease !== prepared.lease) release();
    lease = prepared.lease;
    viewed = record;
    current = prepared.busy ? null : record;
    suspended = false;
    base = data = snapshot;
    pending = false;
  }
  function change(next, force = false) {
    if (!force && !viewed && !pending && E.same(next.chart, base.chart) && !next.grid) return false;
    if (!force && E.same(next, data)) return false;
    data = next;
    pending = true;
    return true;
  }
  function flush() {
    if (!pending) return success(current);
    if (suspended || (locks && !lease)) return failure('writeDenied');
    let id = current?.id;
    if (id && !locks) {
      const read = store.read(id);
      if (!read.ok && read.error !== 'missing') return read;
      if (!read.ok || read.value.updatedAt !== current.updatedAt || read.value.stamp !== current.stamp) id = null;
    }
    if (!id) {
      id = (locks && lease.id) || randomId();
      const exists = store.raw(PREFIX + id);
      if (exists.error !== 'missing') return failure(exists.error || 'changed');
    }
    const digest = current?.legacyDigest || base.legacyDigest;
    const body = { ...data, ...(digest && { legacyDigest: digest }), ...(!locks && { stamp }) };
    const result = store.save(id, body, Math.max(Date.now(), (current?.updatedAt || 0) + 1));
    if (result.ok) { viewed = current = result.value; pending = false; }
    return result;
  }
  async function remove(record) {
    if (lease?.id === record.id) return store.remove(record.id);
    let own;
    try {
      own = await acquire(locks, record.id);
      return own ? store.remove(record.id) : failure('busy');
    } catch { return failure('writeDenied'); }
    finally { own?.release(); }
  }
  async function resume() {
    if (!suspended) return success();
    // A restored page may still have unsaved edits after a failed pagehide flush.
    // Its screen must never overwrite changes made while the page was frozen.
    const before = viewed;
    let prepared = await prepare(before);
    if (prepared.error === 'missing' || (prepared.record && !exactly(prepared.record, before))) {
      discard(prepared);
      prepared = { ...await prepare(null), busy: !!before };
    }
    if (!suspended || before !== viewed) { discard(prepared); return success(); }
    if (prepared.error) return failure(prepared.error);
    lease = prepared.lease;
    current = prepared.busy ? null : before;
    suspended = false;
    return { ok: true, busy: prepared.busy };
  }
  function discard(prepared) {
    if (prepared.lease !== lease) prepared.lease?.release();
  }
  return { open, prepare, release, resume, discard, change, flush, remove,
    get current() { return current; }, get viewed() { return viewed; }, get pending() { return !!pending; } };
}
function choose(items, tab, path) {
  if (path) {
    const draft = items.find(d => d.sourcePath === path);
    return { path, draft: tab?.original === path ? null : draft, related: draft };
  }
  if (tab?.original) return choose(items, tab, tab.original);
  if (tab?.blank) return {};
  if (tab?.id) return { draft: items.find(d => d.id === tab.id) || (tab.legacyDigest && items.find(d => d.legacyDigest === tab.legacyDigest)) };
  return { draft: items[0] };
}
module.exports = { PREFIX, LEGACY, TAB, HANDOFF, repository, documentDraft, choose };
