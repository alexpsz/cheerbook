'use strict'; // Browsers without Web Locks (before 2022) allow concurrent writers. The last save wins.
const E = require('./editor'),
  cheer = require('./cheer'),
  { sha256 } = require('./handoff');
const COMPENSATION = 'cheerbook.editor.compensation.v1',
  PREFIX = 'cheerbook.editor.draft.v2.';
const LEGACY = ['cheerbook.editor.draft.v1', 'cheerbook.editor.draft.backup.v1'];
const success = value => ({ ok: true, value }),
  failure = error => ({ ok: false, error });
const randomId = () =>
  globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const validTime = n => Number.isFinite(n) && Number.isFinite(new Date(n).getTime());
const blank = E.newChart({ title: '', artist: '', duration: 0 }, '');
const legacyIdentity = row => row.legacyDigest || row.legacyText,
  exactly = (a, b) => E.same(a, b, { exact: true });
const fingerprint = text => sha256(new TextEncoder().encode(text));
function decode(text, accepts) {
  let value;
  try {
    value = JSON.parse(text);
    const chart = value.chart,
      editable = cheer.readDraftChart(chart);
    if (editable && (!accepts || accepts(value))) {
      const draft = { ...value, chart: editable };
      return { ...success(accepts ? rememberText(draft, text) : draft), defaultChart: exactly(chart, blank) };
    }
  } catch {
    /* malformed JSON or record */
  }
  return {
    ...failure('corrupt'),
    updatedAt: validTime(value?.updatedAt) ? value.updatedAt : null,
    ...(accepts && { text }),
  };
}
/** Resolve on acquisition. The Web Locks callback stays alive until the document releases it. */ function acquire(
  manager,
  id
) {
  if (!manager) return Promise.resolve({ id, release() {} });
  return new Promise((resolve, reject) => {
    manager
      .request('cheerbook.draft.' + id, { ifAvailable: true }, lock => {
        return lock ? new Promise(release => resolve({ id, release })) : resolve(null);
      })
      .catch(reject);
  });
}
async function withLease(manager, id, action) {
  // Hold the ID lock through the synchronous storage operation.
  let lease;
  try {
    lease = await acquire(manager, id);
    return lease ? action() : failure('busy');
  } catch {
    return failure('writeDenied');
  } finally {
    lease?.release();
  }
}
const rememberText = (value, text) => Object.defineProperty(value, 'savedText', { value: text });
function repository(storage, locks) {
  let legacyRows = [],
    legacySources = [],
    legacyReadDenied = false;
  function raw(key) {
    try {
      const value = storage().getItem(key);
      return value === null ? failure('missing') : success(value);
    } catch {
      return failure('readDenied');
    }
  }
  function write(key, value) {
    try {
      storage().setItem(key, value);
      return success();
    } catch (err) {
      return failure(['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(err.name) ? 'quota' : 'writeDenied');
    }
  }
  function json(key) {
    const found = raw(key);
    if (!found.ok) return found;
    try {
      return success(JSON.parse(found.value));
    } catch {
      return failure('corrupt');
    }
  }
  function updateJSON(key, change) {
    const stored = json(key);
    return !stored.ok && stored.error !== 'missing' ? stored : write(key, JSON.stringify(change(stored.value)));
  }
  const compensation = () => E.clampedCompensation(json(COMPENSATION).value),
    setCompensation = seconds => write(COMPENSATION, String(E.clampedCompensation(seconds)));
  const fromStorage = (id, text) => decode(text, v => v.version === 2 && v.id === id && validTime(v.updatedAt));
  function read(id) {
    const found = raw(PREFIX + id);
    return found.ok ? fromStorage(id, found.value) : found;
  }
  function* storedDrafts() {
    // Ignore vanished bodies, but report denied reads.
    if (legacyReadDenied) yield failure('readDenied');
    try {
      const s = storage();
      for (let i = 0; i < s.length; ++i) {
        const key = s.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const found = raw(key);
        if (found.error !== 'missing') yield { ...found, id: key.slice(PREFIX.length) };
      }
    } catch {
      yield failure('readDenied');
    }
  }
  const hasDrafts = () => legacyRows.length > 0 || !storedDrafts().next().done,
    list = include => collect(storedDrafts(), include);
  function collect(rows, include = () => true) {
    const items = [];
    let denied = false;
    for (const { id, value, error } of rows) {
      if (error) {
        denied = true;
        continue;
      }
      if (!include(id, value)) continue;
      const r = fromStorage(id, value);
      items.push(r.ok ? r.value : rememberText({ id, corrupt: true, updatedAt: r.updatedAt }, value));
    }
    const digests = new Set(items.map(legacyIdentity));
    items.push(...legacyRows.filter(r => !legacyIdentity(r) || !digests.has(legacyIdentity(r))));
    return {
      ...(denied ? failure('readDenied') : success()),
      items: items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.id.localeCompare(b.id)),
    };
  }
  function save(id, data, time = Date.now()) {
    const { compensation: oldCalibration, ...draft } = data,
      value = { ...draft, version: 2, id, updatedAt: time };
    const text = JSON.stringify(value),
      result = write(PREFIX + id, text);
    return result.ok ? success(rememberText(value, text)) : result;
  }
  function insert(id, data, time) {
    const existing = raw(PREFIX + id);
    return existing.error === 'missing' ? save(id, data, time) : failure(existing.error || 'changed');
  }
  function remove(seen) {
    const key = PREFIX + seen.id,
      found = raw(key);
    if (!found.ok) return found;
    if (found.value !== seen.savedText) return failure('changed');
    const draft = legacySources.length && decode(found.value).value;
    if (draft && legacyIdentity(draft)) {
      for (const e of legacySources.filter(e => e.identity === legacyIdentity(draft) || e.text === draft.legacyText)) {
        const old = raw(e.key);
        if (old.error === 'readDenied') return old;
        if (old.value !== e.text || raw(e.marker).value === e.identity) continue;
        const marked = write(e.marker, e.identity);
        if (!marked.ok) return marked;
      }
    }
    try {
      storage().removeItem(key);
      return success();
    } catch {
      return failure('writeDenied');
    }
  }
  async function migrate() {
    const now = Date.now(),
      entries = [],
      unreadable = [];
    legacyReadDenied = false;
    let denied = false,
      error,
      needCalibration = raw(COMPENSATION).error === 'missing';
    function recoverCalibration(value) {
      if (!needCalibration || !Number.isFinite(value)) return;
      const saved = setCompensation(value);
      if (!saved.ok) error = saved.error;
      needCalibration = false;
    }
    for (const [i, key] of LEGACY.entries()) {
      const old = raw(key);
      if (!old.ok) {
        if (old.error === 'readDenied') {
          denied = true;
          error = old.error;
          needCalibration = false;
        }
        continue;
      }
      const parsed = decode(old.value);
      if (!parsed.ok) {
        unreadable.push({ id: key, legacy: true, corrupt: true, updatedAt: parsed.updatedAt });
        continue;
      }
      const { sourceUnchanged, dirty, savedAt, compensation: oldCalibration, ...data } = parsed.value;
      recoverCalibration(oldCalibration);
      if (data.lyricsText === '') delete data.lyricsText; // The v1 writer also used an empty string when no lyrics had ever been set.
      if (parsed.defaultChart && !data.lyricsText && !data.grid) continue;
      const text = old.value,
        time = Date.parse(savedAt) || now - i,
        digest = await fingerprint(text);
      entries.push({
        key,
        text,
        marker: key + '.copied-sha256',
        data,
        time,
        provenance: digest ? { legacyDigest: digest } : { legacyText: text },
        identity: digest || text,
      });
    }
    legacySources = entries;
    legacyRows = unreadable;
    const existing =
      entries.length || needCalibration // Only receipts and old calibration affect migration. Read escaped keys in full.
        ? list((id, text) => /"compensation"|"legacy(?:Digest|Text)"|\\u/.test(text))
        : { items: [] };
    const calibrated = row => !row.legacy && Number.isFinite(row.compensation);
    if (needCalibration && existing.ok) recoverCalibration(existing.items.find(calibrated)?.compensation);
    const copied = new Set(existing.items.map(legacyIdentity).filter(Boolean));
    for (const e of entries) {
      // Text receipts from browsers without Web Crypto remain valid when hashing returns.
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
        if (!legacyRows.some(r => legacyIdentity(r) === e.identity))
          legacyRows.push({ ...e.data, id: e.key, legacy: true, ...e.provenance, updatedAt: e.time, error });
      }
    }
    legacyReadDenied = denied;
    return error ? { ...failure(error), fallback: legacyRows.find(row => !row.corrupt) } : success();
  }
  async function legacyProof(id, pinnedText) {
    const entry = legacySources.find(e => e.key === id);
    if (entry && (!pinnedText || pinnedText === entry.text))
      return { text: entry.text, digest: entry.provenance.legacyDigest };
    if (pinnedText) return { text: pinnedText, digest: await fingerprint(pinnedText) };
  }
  async function create(data, time) {
    const id = randomId();
    return withLease(locks, id, () => insert(id, data, time));
  }
  async function importDraft(digest, data, text) {
    if (!digest && typeof text !== 'string') return failure('corrupt');
    async function findOrCreate() {
      // A read error must still report every readable draft. Any row can hide a legacy duplicate.
      const rows = [...storedDrafts()],
        needAll = legacyRows.length || rows.some(row => row.error);
      const marker = typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest) ? digest : '"importDigest"'; // Escapes can hide a JSON key or value.
      const candidate = (_, body) => /"importText"|\\u/.test(body) || (digest && body.includes(marker)),
        listing = collect(rows, needAll ? undefined : candidate);
      const match = listing.items.find(
        row => (digest && row.importDigest === digest) || (typeof text === 'string' && row.importText === text)
      );
      if (match) return success(match);
      return listing.ok ? create({ ...data, ...(digest ? { importDigest: digest } : { importText: text }) }) : listing;
    }
    try {
      return locks ? await locks.request('cheerbook.import.' + (digest || 'raw'), findOrCreate) : await findOrCreate();
    } catch {
      return failure('writeDenied');
    }
  }
  return {
    list,
    hasDrafts,
    read,
    raw,
    json,
    updateJSON,
    compensation,
    setCompensation,
    write,
    save,
    insert,
    remove,
    create,
    importDraft,
    migrate,
    legacyProof,
  };
}
/** Reserve a writable ID on open so even the first pagehide save can be synchronous. */ function documentDraft(
  store,
  locks
) {
  let current,
    base,
    data,
    pending,
    lease,
    viewed,
    generation = 0,
    pendingCompensation = null;
  async function prepare(record, detached = false) {
    const requested = generation,
      id = record?.id;
    let own;
    try {
      own = id && !detached ? await acquire(locks, id) : null;
      if (requested !== generation) return failure('left');
      const busy = !!id && !own,
        latest = id && store.read(id);
      if (latest && !latest.ok) return latest;
      if (!own) own = await acquire(locks, randomId());
      if (requested !== generation) return failure('left');
      if (!own) return failure('writeDenied');
      lease = own;
      own = null;
      return { record: latest?.value, busy };
    } catch {
      return failure(requested === generation ? 'writeDenied' : 'left');
    } finally {
      own?.release();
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
    if (
      !force &&
      !current &&
      !pending &&
      E.same(next.chart, base.chart) &&
      E.same(next.grid, base.grid) &&
      next.lyricsText === base.lyricsText
    )
      return false;
    if (!force && E.same(next, data)) return false;
    data = next;
    pending = true;
    return true;
  }
  function flushChart() {
    if (!pending) return success(current);
    if (locks && !lease) return failure('writeDenied');
    const id = current?.id || lease?.id || randomId(),
      body = { ...data };
    for (const key of ['legacyDigest', 'legacyText', 'importDigest', 'importText', 'importWarnings']) {
      // Keep provenance and reader notices per ID.
      if (current?.[key]) body[key] = current[key];
      else delete body[key];
    }
    const result = current ? store.save(id, body, Math.max(Date.now(), current.updatedAt + 1)) : store.insert(id, body);
    if (result.ok) {
      viewed = current = result.value;
      pending = false;
    }
    return result;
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
    const { importWarnings, ...body } = current,
      result = store.save(current.id, body, current.updatedAt);
    if (result.ok) current = viewed = result.value;
    return importWarnings.filter(issue => typeof issue?.code === 'string');
  }
  async function remove(seen) {
    function removeSeen() {
      const removed = store.remove(seen);
      if (removed.ok && viewed?.id === seen.id) {
        pending = false; // A pagehide save could recreate the deleted draft using the space just freed.
        current = null;
        release();
      }
      return removed;
    }
    try {
      return lease?.id === seen.id ? removeSeen() : withLease(locks, seen.id, removeSeen);
    } catch {
      return failure('writeDenied');
    }
  }
  return {
    open,
    prepare,
    release,
    change,
    changeCompensation(seconds) {
      pendingCompensation = seconds;
    },
    flush,
    remove,
    takeWarnings,
    get current() {
      return current;
    },
    get viewed() {
      return viewed;
    },
    get pending() {
      return !!pending || pendingCompensation !== null;
    },
    get pendingContent() {
      return pending ? data : pendingCompensation;
    },
  };
}
function choose(items, query, path, proof) {
  if (['draft', 'cheer', 'new'].flatMap(key => query.getAll(key)).length > 1) return failure('link');
  const from = query.get('from');
  if (query.has('draft')) {
    const id = query.get('draft'),
      pinned = LEGACY.includes(id) && (from || proof),
      draft =
        id &&
        items.find(row => {
          if (!pinned) return row.id === id;
          return from
            ? row.legacyDigest === from
            : row.legacyText === proof.text || (proof.digest && row.legacyDigest === proof.digest);
        });
    return draft ? { id, draft } : failure('missing');
  }
  if (query.has('cheer') || path) {
    if (!path) return failure('link');
    const related = items.find(row => row.sourcePath === path && !row.corrupt && (!from || row.id === from));
    return { path, related, draft: query.has('original') ? null : related };
  }
  return query.has('new') ? {} : query.size ? failure('link') : { draft: items[0] };
}
module.exports = { sha256, PREFIX, LEGACY, repository, documentDraft, choose };
