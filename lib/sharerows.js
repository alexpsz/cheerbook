'use strict';
// The share step's source rows: which saved records each field of the form lists, how the rows
// follow the field's text while it is edited, and what a row writes back. The page and
// lib/editor.js (prepareForSharing, saveShareCredits) both take their rows from here.
// No Node APIs, so the browser bundle can load it.

const cheer = require('./cheer');

/** The sources that are not the maker's own work; nothing else filters them. */
function otherSources(credits) {
  return (credits.sources || []).filter(source => source.kind !== 'self');
}

/**
 * The committed records behind a field of the share form: the other sources for the repost link
 * (`repost` true); for the citation box the references, then those sources.
 */
function formSources(credits, repost) {
  return repost ? otherSources(credits) : [...(credits.references || []), ...otherSources(credits)];
}

/** Accept the BV number printed by Bilibili alongside ordinary reference URLs. */
function shareLink(value) {
  const text = typeof value === 'string' ? cheer.trimmed(value) : '';
  return /^BV[A-Za-z0-9]{10}$/.test(text) ? 'https://www.bilibili.com/video/' + text + '/' : text;
}

/** The textarea retains a saved record for each logical line across insertions, moves and edits. */
function sourceFormRows(sources) {
  return sources.filter(source => source.url).map(saved => ({ text: saved.url, saved }));
}

/** A field's rows as the form opens; the repost link edits only the first linked source. */
function shareFormRows(credits, repost) {
  return sourceFormRows(formSources(credits, repost)).slice(0, repost ? 1 : undefined);
}

function editSourceRows(previous, lines) {
  // Unchanged neighbours stay bound even when the edited line temporarily has
  // the same text as a neighbour (for example while pasting over a URL).
  let head = 0;
  while (head < previous.length && head < lines.length && previous[head].text === lines[head]) head++;
  if (head === lines.length && head === previous.length) return previous;
  let tail = 0;
  while (tail < previous.length - head && tail < lines.length - head &&
         previous[previous.length - tail - 1].text === lines[lines.length - tail - 1]) tail++;
  const before = previous.slice(0, head);
  const after = previous.slice(previous.length - tail);
  previous = previous.slice(head, previous.length - tail);
  lines = lines.slice(head, lines.length - tail);
  const used = new Set();
  const anchors = new Array(lines.length);
  // Match unchanged URLs first. If typing split an existing line in two,
  // the part with the saved URL keeps its record.
  for (const textOf of [row => row.text, row => row.saved?.url]) {
    const available = new Map();
    for (let i = previous.length - 1; i >= 0; i--) {
      const text = textOf(previous[i]);
      if (used.has(i) || text === undefined) continue;
      if (!available.has(text)) available.set(text, []);
      available.get(text).push(i);
    }
    lines.forEach((text, i) => {
      if (anchors[i] !== undefined || !available.get(text)?.length) return;
      anchors[i] = available.get(text).pop();
      used.add(anchors[i]);
    });
  }
  const rows = [];
  for (let i = 0; i < lines.length;) {
    if (anchors[i] !== undefined) {
      rows.push({ ...previous[anchors[i]], text: lines[i] });
      i++;
      continue;
    }
    // Match edited lines only within the replaced part of the form. Inserting
    // a line before a surviving row cannot borrow that row's saved identity.
    const start = i;
    while (i < lines.length && anchors[i] === undefined) i++;
    let old = (anchors[start - 1] ?? -1) + 1;
    const end = anchors[i] ?? previous.length;
    for (let j = start; j < i; j++) {
      while (old < end && used.has(old)) old++;
      const saved = old < end ? previous[old++].saved : null;
      rows.push({ text: lines[j], saved });
    }
  }
  return [...before, ...rows, ...after];
}

function sourceRecord(row) {
  const url = shareLink(row.text);
  if (!url) return null;
  return { ...(row.saved || { kind: 'other' }), url };
}

/**
 * The order in which a field's rows claim records and addresses (indices into `rows`): rows that
 * already hold a record first, then the new ones, each in form order. A new line can equal an
 * address-only record exactly, and must take neither that record nor its address from the line that held it.
 */
function claimOrder(rows) {
  const indices = [...rows.keys()];
  return [...indices.filter(i => rows[i].saved), ...indices.filter(i => !rows[i].saved)];
}

/**
 * Hands committed records to rows in `claimOrder`, one row per record: the first row that `wants` a
 * record takes it and it is gone for the rest (two lines with one address must not both claim a single record).
 */
function claimSources(rows, sources, wants) {
  const free = [...sources];
  const claimed = new Map();
  for (const i of claimOrder(rows)) {
    const at = free.findIndex(source => wants(rows[i], source));
    if (at >= 0) claimed.set(i, free.splice(at, 1)[0]);
  }
  return rows.map((row, i) => claimed.has(i) ? { text: row.text, saved: claimed.get(i) } : row);
}

/**
 * The records a field's rows write, in form order. An address is written once: rows take addresses
 * in `claimOrder`, so a line that holds a record keeps its address over a new line above or below it.
 * Records that were already saved alike each keep their own line.
 */
function rowRecords(rows) {
  const linked = new Set(), written = new Set();
  for (const i of claimOrder(rows)) {
    const entry = sourceRecord(rows[i]);
    if (!entry || (!rows[i].saved && linked.has(entry.url))) continue;
    written.add(i);
    if (cheer.isWebURL(entry.url)) linked.add(entry.url);
  }
  return [...rows.keys()].filter(i => written.has(i)).map(i => sourceRecord(rows[i]));
}

/**
 * A row whose line was removed and typed back has lost its binding. Give it
 * the committed record with the same address, unless another row holds it.
 */
function rebindSourceRows(rows, sources) {
  const held = new Set(rows.filter(row => row.saved).map(row => JSON.stringify(row.saved)));
  return claimSources(rows, (sources || []).filter(source => !held.has(JSON.stringify(source))),
    (row, source) => !row.saved && !!shareLink(row.text) && source.url === shareLink(row.text));
}

/** The field's rows after its text changed to `lines`: `editSourceRows`, then `rebindSourceRows` among the field's own records. */
function followSourceRows(rows, lines, credits, repost) {
  return rebindSourceRows(editSourceRows(rows, lines), formSources(credits, repost));
}

module.exports = { shareLink, otherSources, formSources, sourceFormRows, shareFormRows, editSourceRows, sourceRecord, claimSources, rowRecords, rebindSourceRows, followSourceRows };
