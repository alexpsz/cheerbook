'use strict'; // Source rows keep their saved records across edits, previews and saves.
const cheer = require('./cheer'),
  { bucket, takeIndex } = require('./occurrences');
/** The sources that are not the maker's own work; nothing else filters them. */
const otherSources = credits => (credits.sources || []).filter(source => source.kind !== 'self');
/** The repost field lists non-self sources. Citations also include references first. */
const formSources = (credits, repost) =>
  repost ? otherSources(credits) : [...(credits.references || []), ...otherSources(credits)];
/** Accept the BV number printed by Bilibili alongside ordinary reference URLs. */ function shareLink(value) {
  const text = typeof value === 'string' ? cheer.trimmed(value) : '';
  return /^BV[A-Za-z0-9]{10}$/.test(text) ? 'https://www.bilibili.com/video/' + text + '/' : text;
}
const sourceFormRows = sources => sources.filter(source => source.url).map(saved => ({ text: saved.url, saved }));
/** A field's rows as the form opens; the repost link edits only the first linked source. */
const shareFormRows = (credits, repost) =>
  sourceFormRows(formSources(credits, repost)).slice(0, repost ? 1 : undefined);
/** Match each occurrence once. A stronger match in a later row wins over a weaker one in an earlier row. */
const identity = value => value,
  serialized = value => JSON.stringify(value);
function pairRows(originals, inputs, ...passes) {
  const used = new Set(),
    indices = [];
  for (const [read, lookup = identity] of passes) {
    if (used.size === inputs.length || used.size === originals.length) break;
    const take = takeIndex(originals, (item, i) => (used.has(i) ? undefined : read(item, i)));
    inputs.forEach((input, i) => {
      if (indices[i] !== undefined) return;
      const key = lookup(input, i),
        index = key === undefined ? undefined : take(key);
      if (index !== undefined) {
        indices[i] = index;
        used.add(index);
      }
    });
  }
  return { used, indices };
}
function editSourceRows(previous, lines) {
  let head = 0,
    end = lines.length;
  const delta = previous.length - end;
  while (head < Math.min(end, previous.length) && previous[head].text === lines[head]) head++;
  if (!delta && head === end) return previous;
  while (end > head && end + delta > head && previous[end + delta - 1].text === lines[end - 1]) end--;
  const middle = lines.slice(head, end),
    old = previous.slice(head, end + delta);
  const passes = [[row => row.text], [row => row.saved?.url]]; // Keep unchanged rows on equal-size pastes. Match split lines by text, then saved URL.
  if (!delta) passes.unshift([(row, i) => (row.text === middle[i] ? i : undefined), (_, i) => i]);
  const { used, indices } = pairRows(old, middle, ...passes);
  let left = 0,
    right = 0;
  const rows = Array.from(middle, (text, i) => {
    if (indices[i] !== undefined) {
      left = indices[i] + 1;
      right = i + 1;
      return { ...old[indices[i]], text };
    }
    while (right < middle.length && indices[right] === undefined) right++; // Inherit only between neighbors. Moves can overlap.
    const stop = indices[right] ?? old.length;
    while (left < stop && used.has(left)) left++;
    if (left >= stop) return { text, saved: null };
    used.add(left);
    return { text, saved: old[left++].saved };
  });
  return [...previous.slice(0, head), ...rows, ...previous.slice(end + delta)];
}
function sourceRecord(row) {
  const url = shareLink(row.text);
  return !url ? null : { ...(row.saved || { kind: 'other' }), url };
}
/** Saved rows claim first, then new rows, preserving form order within each group. */ function claimOrder(rows) {
  const indices = [...rows.keys()];
  return [...indices.filter(i => rows[i].saved), ...indices.filter(i => !rows[i].saved)];
}
/** Bind each committed record once. Even for the same URL, title, kind and date can differ. */ function claimSources(
  rows,
  sources,
  same
) {
  const byURL = new Map(),
    claimed = rows.slice();
  for (const source of sources) bucket(byURL, source?.url).push(source);
  // Only split repeated URLs. Equal records have the same string fields, and same() still decides collisions.
  const key = record =>
    Object.keys(record || {})
      .sort()
      .map(k => record[k])
      .filter(v => typeof v === 'string')
      .join('\n');
  for (const [url, items] of byURL)
    if (items.length > 1) {
      const groups = new Map();
      for (const item of items) bucket(groups, key(item)).push(item);
      for (const list of groups.values()) list.reverse(); // Take the oldest match from the end without shifting every later row.
      byURL.set(url, groups);
    }
  for (const i of claimOrder(rows)) {
    const wanted = sourceRecord(rows[i]),
      group = byURL.get(wanted?.url);
    const free = group instanceof Map ? group.get(key(wanted)) : group,
      at = free?.findLastIndex(source => same(source, wanted));
    if (at >= 0) claimed[i] = { text: rows[i].text, saved: free.splice(at, 1)[0] };
  }
  return claimed;
}
/** Preserve intentional saved duplicates. New rows cannot repeat an address already claimed. */ function rowRecords(
  rows
) {
  const linked = new Set(),
    written = [];
  for (const i of claimOrder(rows)) {
    const entry = sourceRecord(rows[i]);
    if (!entry || (!rows[i].saved && linked.has(entry.url))) continue;
    written[i] = entry;
    if (cheer.isWebURL(entry.url)) linked.add(entry.url);
  }
  return written.filter(Boolean);
}
/** A retyped address may reclaim a saved record only if another row does not hold it. */ function rebindSourceRows(
  rows,
  sources
) {
  if (!sources?.length || rows.every(row => row.saved)) return rows.slice();
  const { indices } = pairRows(
    sources,
    rows, // Prefer the exact record, then copies from an undo, then the URL of a newly typed row.
    [identity, row => row.saved ?? undefined],
    [serialized, row => (row.saved ? serialized(row.saved) : undefined)],
    [source => source.url, row => (row.saved ? undefined : shareLink(row.text) || undefined)]
  );
  return rows.map((row, i) =>
    row.saved || indices[i] === undefined ? row : { text: row.text, saved: sources[indices[i]] }
  );
}
const followSourceRows = (rows, lines, credits, repost) =>
  rebindSourceRows(editSourceRows(rows, lines), formSources(credits, repost));
module.exports = {
  shareLink,
  otherSources,
  formSources,
  sourceFormRows,
  shareFormRows,
  editSourceRows,
  sourceRecord,
  claimSources,
  rowRecords,
  rebindSourceRows,
  followSourceRows,
};
