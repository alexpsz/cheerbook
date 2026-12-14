// Both MIX forms use lib/mixes.js for file formats, validation and submission paths.
import lib from '/editor/lib.js';
import {
  pageTranslator,
  h,
  clear,
  setText,
  retranslate,
  debounce,
  download,
  storage,
  openOnGitHub,
  uploadBytes,
  onUpload,
  onSubmit,
  optionalAttribute,
} from '/editor/dom.js';
await globalThis.CBLocale?.ready;
const { cheer, mixes: X, paths: P, editor: E, contentlang: CL } = lib;
// Load mix-form translations first. Missing keys throw in i18n-debug. Otherwise warn once and fall back.
const t = pageTranslator(lib.i18n),
  joinList = items => items.join(t('mixForm.list.separator'));
const contentLang = text => CL.textLang(text) || undefined; // Only contributor text gets a script-based language tag.
function setAttribute(node, name, value) {
  if ((node.getAttribute(name) || '') !== value) optionalAttribute(node, name, value || null);
}
const markLang = input => setAttribute(input, 'lang', contentLang(input.value) || '');
const DRAFT_KEY = 'cheerbook.mixform.draft.v1';
const $ = id => document.getElementById(id),
  root = $('mixform'),
  form = $('mf-form');
const groups = new Map([...root.querySelectorAll('[data-group]')].map(node => [node.dataset.group, node]));
const fieldSelector = 'input:not([type="file"]), select, textarea';
const { isString, isPlainObject: isObject } = cheer;
const str = value => (isString(value) ? value : ''),
  strings = value => (Array.isArray(value) ? value.map(str) : []);
const blank = value => cheer.isBlank(str(value)),
  clean = value => cheer.trimmed(str(value));
const licenseName = P.licenseName;
const sameList = (a, b) => a.length === b.length && a.every((item, i) => item === b[i]);
function alignReadings(words, list) {
  const values = strings(list);
  return words.map((_, i) => values[i] ?? '');
}
const columns = read => Object.fromEntries(X.READING_KEYS.map(key => [key, read(key)]));
/** Today in the visitor's time zone, YYYY-MM-DD. */ function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
let state = null;
const env = {
  library: null,
  libraryFailed: false,
  saved: null,
  current: null,
  previewKey: '',
  summaryKey: '',
  announced: null,
  readingNoteShown: false,
  touched: new Set(),
  showAll: false,
}; // Show all issues. Mark groups on edit or blur, all groups on open or download.
// The form's state. One object holds both kinds' fields, so switching kinds loses nothing.
const positionsOf = list =>
  Array.isArray(list) ? [...new Set(list.filter(position => X.POSITIONS.includes(position)))] : [];
const sourceRows = list => (Array.isArray(list) ? list.filter(isObject).map(source => ({ ...source })) : []);
const authorRow = author => ({ name: str(author?.name), url: str(author?.url) });
function stateFromFile(file) {
  // Only read active form fields. Never accept draft flags or edit paths from files.
  const { id, name, kind, text, romaji, positions, note, readingNote, readings, artist, songs } = file;
  const bar = i => (Array.isArray(file.bars) && Number.isFinite(file.bars[i]) ? String(file.bars[i]) : '');
  const credits = isObject(file.credits) ? file.credits : {};
  const fields =
    file.format === X.ARTIST_FORMAT
      ? {
          type: 'artist',
          artist,
          songs,
          readingsOn: columns(key => Array.isArray(readings?.[key])),
          authors: credits.authors,
          permission: credits.permission,
          license: credits.license,
          creditSources: credits.sources,
          creditReferences: credits.references,
          creditNote: credits.note,
        }
      : { sources: file.sources, retrieved: blank(file.retrieved) ? today() : file.retrieved };
  return formState(
    {
      id,
      idEdited: !blank(id),
      name,
      kind,
      text,
      romaji,
      positions,
      note,
      readingNote,
      readings,
      barsMin: bar(0),
      barsMax: bar(1),
      ...fields,
    },
    true
  );
}
/** An empty string in a draft is editable. Supply defaults only for missing or malformed fields. */ function formState(
  f,
  imported = false
) {
  const empty = X.newProposal(),
    type = f.type === 'artist' ? 'artist' : 'proposal',
    words = X.chantWords(clean(f.text)),
    sources = strings(f.sources);
  while (sources.length < empty.sources.length) sources.push('');
  const rows = Array.isArray(f.authors) ? f.authors : [],
    authors = (imported ? rows : rows.filter(isObject)).map(authorRow); // Keep bad rows editable.
  const permission = imported && type === 'artist' ? '' : X.newArtistMix().credits.permission;
  const bar = (n, i) => (isString(n) ? n : String(empty.bars[i]));
  const path = str(f.editPath);
  return {
    type,
    id: str(f.id),
    idEdited: f.idEdited === true,
    name: str(f.name),
    kind: ['mix', 'call', ''].includes(f.kind) ? f.kind : imported ? '' : empty.kind,
    text: str(f.text),
    romaji: str(f.romaji),
    barsMin: bar(f.barsMin, 0),
    barsMax: bar(f.barsMax, 1),
    positions: positionsOf(f.positions),
    note: str(f.note),
    readingNote: str(f.readingNote),
    words,
    readings: columns(key => alignReadings(words, f.readings?.[key])),
    readingsOn: columns(key => f.readingsOn?.[key] !== false),
    sources,
    retrieved: isString(f.retrieved) ? f.retrieved : today(),
    artist: str(f.artist),
    songs: strings(f.songs),
    authors: authors.length ? authors : [authorRow()],
    permission: X.SHAREABLE.includes(f.permission) || f.permission === '' ? f.permission : permission,
    license: P.LICENSES.includes(f.license) ? f.license : '',
    creditSources: sourceRows(f.creditSources),
    creditReferences: sourceRows(f.creditReferences),
    creditNote: str(f.creditNote),
    editPath: path.startsWith(X.ARTISTS_DIR + '/') && path.endsWith(X.SUFFIX) ? path : null,
  };
}
const blankState = (type = 'artist', artist = '') => formState({ type, artist });
const fromDraft = saved =>
  isObject(saved) && saved.version === 1 && isObject(saved.form) ? formState(saved.form) : null;
/** True when the form holds something the visitor wrote (an artist alone does not count). */ function hasContent(s) {
  const any = list => list.some(item => !blank(item));
  return (
    any([s.name, s.text, s.romaji, s.note, s.readingNote, s.creditNote]) ||
    (s.idEdited && !blank(s.id)) ||
    any(s.readings.kana) ||
    any(s.readings.romaji) ||
    any(s.sources) ||
    any(s.songs) ||
    s.authors.some(author => !blank(author.name) || !blank(author.url)) ||
    s.creditSources.some(hasSourceContent) ||
    s.creditReferences.some(hasSourceContent)
  );
}
const readingsOn = s => (s.type === 'proposal' ? { kana: true, romaji: true } : s.readingsOn);
/** The one credits source the form edits: the first that is not the author's own ('self'). */
const linkIndex = s => s.creditSources.findIndex(source => source.kind !== 'self');
const hasSourceContent = source => !blank(source.url) || !blank(source.title);
// The file: built from the form, checked and written by lib/mixes.js.
function barNumber(text) {
  const value = blank(text) ? NaN : Number(text);
  return Number.isFinite(value) ? value : null;
}
const optional = fields =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== ''));
const nonempty = list => (list.length ? list : undefined);
const cleanSource = source =>
  optional(
    Object.fromEntries(X.SOURCE_KEYS.map(key => [key, isString(source[key]) ? clean(source[key]) : source[key]]))
  );
const chosenLicense = (permission, license) =>
  permission === 'original' && license === P.DEFAULT_LICENSE ? '' : license;
function buildCredits(s) {
  const references = s.creditReferences.filter(source => source.kind || hasSourceContent(source));
  return optional({
    authors: s.authors.map(({ name, url }) => ({ name: clean(name), ...optional({ url: clean(url) }) })),
    permission: s.permission,
    license: chosenLicense(s.permission, s.license),
    sources: nonempty(s.creditSources.map(cleanSource)),
    references: nonempty(references.map(source => cleanSource({ ...source, kind: source.kind || 'other' }))),
    note: clean(s.creditNote),
  });
}
/** The file's content as the form describes it; optional fields left empty are omitted. */ function buildValue(
  s = state
) {
  const proposal = s.type === 'proposal',
    on = readingsOn(s),
    readings = optional(columns(key => (on[key] ? s.readings[key].map(clean) : undefined)));
  return {
    format: proposal ? X.PROPOSAL_FORMAT : X.ARTIST_FORMAT,
    version: X.VERSION,
    ...(!proposal && { artist: clean(s.artist), ...optional({ songs: nonempty(s.songs.map(clean).filter(Boolean)) }) }),
    id: clean(s.id),
    name: clean(s.name),
    kind: s.kind,
    text: clean(s.text),
    ...((proposal || !blank(s.romaji)) && { romaji: clean(s.romaji) }),
    bars: [barNumber(s.barsMin), barNumber(s.barsMax)],
    positions: [...s.positions],
    ...optional({
      note: clean(s.note),
      readings: Object.keys(readings).length ? readings : undefined,
      readingNote: clean(s.readingNote),
    }),
    ...(proposal ? { sources: s.sources.map(clean), retrieved: s.retrieved } : { credits: buildCredits(s) }),
  };
}
const serialize = (value, type = state.type) =>
  type === 'proposal' ? X.serializeProposal(value) : X.serializeArtistMix(value);
function problemsOf(value) {
  const { library } = env;
  return state.type === 'proposal'
    ? X.proposalProblems(value, { library, today: today() })
    : X.artistMixProblems(value, { library });
}
/** Where the file goes, and whether it is the site file this form was opened from. */ function target(value) {
  const path = state.type === 'proposal' ? X.proposalPath(value.id) : X.artistMixPath(value.artist, value.id);
  return {
    path,
    editing: state.type === 'artist' && state.editPath !== null && P.nameKey(path) === P.nameKey(state.editPath),
  };
}
const fileName = value => `${X.ID.test(value.id) ? value.id : 'mix'}${X.SUFFIX}`;
// Rendering the form from the state.
const status = message => {
  $('mf-status').textContent = message;
};
const renderKindHint = () => {
  $('mf-kind-hint').textContent = t('mixForm.kind.hint', { mix: cheer.TEXT_LIMIT.mix, call: cheer.TEXT_LIMIT.call });
};
const choose = (parent, name, value) => {
  for (const radio of parent.querySelectorAll('input[name="mf-' + name + '"]')) radio.checked = radio.value === value;
};
function renderTypeAndCredits() {
  renderTypeParts();
  renderCredits();
}
function renderTypeParts() {
  root.dataset.type = state.type;
  choose(document, 'type', state.type);
  $('mf-id-hint').textContent = t(state.type === 'proposal' ? 'mixForm.id.hintProposal' : 'mixForm.id.hintArtist');
  $('mf-reading-note-group').hidden = state.type === 'artist' && !env.readingNoteShown;
  const note = $('mf-editing');
  note.hidden = state.editPath === null || state.type !== 'artist'; // A proposal creates a file. Only artist MIX edits update in place.
  note.textContent = state.editPath === null ? '' : t('mixForm.editing', { path: state.editPath });
}
const field = (value, dataset, attributes) =>
  h('input', { class: 'field', value, spellcheck: 'false', dataset, 'aria-describedby': dataset.hint, ...attributes });
/** One of the form's lists (LISTS): a row per item, its fields from `fields`, a remove button (off at `min` rows) and the add button (off at `limit`). */
function renderList(key, focus = null, list = $(LISTS[key].id)) {
  const { add, limit, min = 0, hint, remove, fields } = LISTS[key],
    rows = state[key];
  clear(list);
  rows.forEach((item, i) => {
    const label = message => t(message, { n: i + 1 }),
      input = (part, title, attrs) => {
        const dataset = { list: key, index: String(i) };
        if (part) dataset.part = part;
        if (hint) dataset.hint = hint;
        return field(part ? str(item[part]) : item, dataset, { 'aria-label': label(title), ...attrs });
      };
    const button = h(
      'button',
      {
        class: 'button quiet',
        'aria-label': label(remove),
        disabled: rows.length <= min,
        onclick: () => changeRows(key, i),
      },
      t('mixForm.row.remove')
    );
    list.append(h('li', { class: isObject(item) ? 'mf-line mf-author' : 'mf-line' }, fields(input), button));
  });
  $(add).disabled = rows.length >= limit;
  if (focus !== null) (list.children[Math.min(focus, rows.length - 1)]?.querySelector('input') ?? $(add)).focus();
}
const urlField = { type: 'url', inputmode: 'url', placeholder: 'https://' };
const LISTS = {
  songs: {
    id: 'mf-songs',
    add: 'mf-add-song',
    limit: X.SONG_LIMIT,
    hint: 'mf-songs-hint',
    remove: 'mixForm.songs.remove',
    fields: input => input(null, 'mixForm.songs.rowLabel', { translate: 'no' }),
  },
  sources: {
    id: 'mf-sources',
    add: 'mf-add-source',
    limit: X.SOURCE_LIMIT,
    min: X.newProposal().sources.length,
    hint: 'mf-sources-hint',
    remove: 'mixForm.sources.remove',
    fields: input => input(null, 'mixForm.sources.rowLabel', urlField),
  },
  authors: {
    id: 'mf-authors',
    empty: authorRow,
    add: 'mf-add-author',
    limit: P.AUTHOR_LIMIT,
    min: 1,
    hint: 'mf-authors-hint',
    remove: 'mixForm.authors.remove',
    fields: input => [
      input('name', 'mixForm.authors.nameLabel', {
        placeholder: t('mixForm.authors.namePlaceholder'),
        autocomplete: 'nickname',
        translate: 'no',
      }),
      input('url', 'mixForm.authors.urlLabel', { ...urlField, placeholder: t('mixForm.authors.urlPlaceholder') }),
    ],
  },
  creditReferences: {
    id: 'mf-references',
    empty: () => ({ title: '', url: '' }),
    add: 'mf-add-reference',
    limit: X.SOURCE_LIMIT,
    remove: 'mixForm.references.remove',
    fields: input => [
      input('url', 'mixForm.references.urlLabel', urlField),
      input('title', 'mixForm.references.titleLabel', { placeholder: t('mixForm.references.titlePlaceholder') }),
    ],
  },
};
/** After removal focus the next row, the last remaining row, or the add button for an empty list. */
function changeRows(key, index = state[key].length) {
  const rows = state[key];
  if (index < rows.length) rows.splice(index, 1);
  else rows.push(LISTS[key].empty?.() ?? '');
  renderList(key, index);
  schedule();
}
const licenses = [P.DEFAULT_LICENSE, ...P.LICENSES.filter(id => id !== P.DEFAULT_LICENSE)]; // Keep selection and pending clicks until labels change.
function renderLicense() {
  const { permission, license } = state,
    original = permission === 'original',
    select = $('mf-license'),
    name = licenseName(P.DEFAULT_LICENSE);
  const options = licenses.map(id => [
    id,
    original && id === P.DEFAULT_LICENSE ? t('mixForm.license.default', { name }) : licenseName(id),
  ]);
  if (!original)
    options.unshift(['', t(permission === 'consented' ? 'mixForm.license.none' : 'mixForm.license.choose')]);
  const key = JSON.stringify(options);
  if (select.dataset.key !== key) {
    select.replaceChildren(...options.map(([value, label]) => h('option', { value }, label)));
    select.dataset.key = key;
  }
  select.value = license || (original ? P.DEFAULT_LICENSE : '');
  $('mf-license-hint').textContent = original
    ? t('mixForm.license.hintOriginal', { name })
    : permission === 'open-license'
      ? t('mixForm.license.hintOpenLicense')
      : permission === 'consented'
        ? t('mixForm.license.hintConsented')
        : t('mixForm.license.hintNone');
}
function renderCredits() {
  choose(form, 'permission', state.permission);
  renderLicense();
  const original = state.permission === 'original';
  $('mf-source-row').hidden = original || !state.permission;
  const index = linkIndex(state),
    link = $('mf-source-link'),
    url = str(state.creditSources[index]?.url);
  if (link.value !== url && document.activeElement !== link) link.value = url;
  $('mf-source-hint').textContent = t(
    state.permission === 'consented' ? 'mixForm.sourceLink.hintConsented' : 'mixForm.sourceLink.hint'
  );
  const others = state.creditSources.filter(
    (source, i) => hasSourceContent(source) && (original ? source.kind !== 'self' : i !== index)
  ).length;
  const extra = $('mf-extra-sources');
  Object.assign(extra, {
    hidden: others === 0,
    textContent: t(original ? 'mixForm.sourceLink.extraOriginal' : 'mixForm.sourceLink.extraKept', { count: others }),
  });
}
/** The readings table: one row per word, a column for each kind of reading that is on. */ function renderReadings(
  body = $('mf-readings')
) {
  const on = readingsOn(state),
    active = document.activeElement;
  const focus = body.contains(active)
    ? { row: active.dataset.row, column: active.dataset.column, start: active.selectionStart, end: active.selectionEnd }
    : null;
  clear(body);
  const any = on.kana || on.romaji;
  for (const key of X.READING_KEYS) $('mf-use-' + key).checked = state.readingsOn[key];
  $('mf-readings-empty').hidden = state.words.length > 0 || !any;
  $('mf-readings-off').hidden = any;
  $('mf-readings-wrap').hidden = !state.words.length || !any;
  for (const cell of root.querySelectorAll('th[data-column]')) cell.hidden = !on[cell.dataset.column];
  const titles = { kana: t('mixForm.readings.kana'), romaji: t('mixForm.readings.romaji') };
  state.words.forEach((word, i) => {
    const cell = column =>
      on[column] &&
      h(
        'td',
        {},
        field(
          state.readings[column][i] ?? '',
          { row: String(i), column, hint: 'mf-readings-hint' },
          {
            lang: column === 'kana' ? 'ja' : 'ja-Latn',
            'aria-label': t('mixForm.readings.cellLabel', { n: i + 1, word, column: titles[column] }),
          }
        )
      );
    body.append(
      h(
        'tr',
        {},
        h('th', { scope: 'row', lang: contentLang(word), translate: 'no' }, h('span', { class: 'mf-word' }, word)),
        cell('kana'),
        cell('romaji')
      )
    );
  });
  if (!focus) return;
  const input = body.querySelector(`input[data-row="${focus.row}"][data-column="${focus.column}"]`);
  input?.focus();
  input?.setSelectionRange(focus.start, focus.end);
}
/** Puts the whole state into the form, after loading a draft, a file or a blank form. */ function showForm(
  next,
  showAll
) {
  state = next;
  Object.assign(env, { showAll, readingNoteShown: !blank(state.readingNote) });
  renderTypeParts();
  for (const input of form.querySelectorAll('[data-bind]')) {
    input.value = state[input.dataset.bind] ?? '';
    if (input.type === 'date' || input.type === 'number') state[input.dataset.bind] = input.value; // Use only the date or number the field can show.
  }
  choose(form, 'kind', state.kind);
  for (const box of form.querySelectorAll('input[name="mf-positions"]'))
    box.checked = state.positions.includes(box.value);
  for (const id of ['mf-name', 'mf-text']) markLang($(id));
  $('mf-source-link').value = '';
  renderKindHint();
  for (const key of Object.keys(LISTS)) renderList(key);
  $('mf-publishing-options').open = state.permission !== 'original';
  renderCredits();
  renderReadings();
  env.previewKey = env.summaryKey = '';
  schedule.flush();
}
// Live checking, preview and file text.
/** New words keep their readings: by position while the count is the same, else by equal word. */ function realign(
  oldWords,
  newWords,
  readings
) {
  const indices = newWords.map(oldWords.length === newWords.length ? (_, i) => i : lib.occurrences.takeIndex(oldWords));
  return columns(key => indices.map(i => (i === undefined ? '' : (readings[key][i] ?? ''))));
}
function syncWords() {
  const text = clean(state.text);
  if (text === env.current?.value.text) return;
  const words = X.chantWords(text);
  if (sameList(words, state.words)) return;
  Object.assign(state, { readings: realign(state.words, words, state.readings), words });
  renderReadings();
}
function autoID() {
  if (state.idEdited) return;
  const on = readingsOn(state),
    romaji = !blank(state.romaji)
      ? clean(state.romaji)
      : on.romaji
        ? state.readings.romaji.map(clean).filter(Boolean).join(' ')
        : '';
  const id = X.suggestedID(romaji);
  if (id !== state.id) state.id = id;
  if ($('mf-id').value !== id) $('mf-id').value = id;
}
function groupOf(field) {
  const top = str(field).split(/[.[]/)[0];
  return groups.has(top) ? top : null;
}
function invalidControls(name, list, controls) {
  if (['readings', 'songs', 'sources'].includes(name)) {
    const texts = controls.filter(input =>
      input.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="file"])')
    );
    const bad = texts.filter(input => (name === 'sources' ? !cheer.isWebURL(clean(input.value)) : blank(input.value)));
    return bad.length ? bad : texts;
  }
  if (name !== 'credits') return controls;
  const fields = new Set(list.map(problem => problem.field.replace(/\[\d+\].*$/, ''))),
    out = [];
  if (fields.has('credits.authors')) {
    const inputs = [...$('mf-authors').querySelectorAll('input')],
      names = inputs.filter(input => input.dataset.part === 'name' && blank(input.value));
    const urls = inputs.filter(
      input => input.dataset.part === 'url' && !blank(input.value) && !cheer.isWebURL(clean(input.value))
    );
    out.push(...(names.length || urls.length ? [...names, ...urls] : inputs));
  }
  if (fields.has('credits.permission')) out.push(...form.querySelectorAll('input[name="mf-permission"]'));
  if (fields.has('credits.license')) out.push($('mf-license'));
  if (fields.has('credits.sources')) out.push($('mf-source-link'));
  if (fields.has('credits.references')) out.push(...$('mf-references').querySelectorAll('input'));
  if (fields.has('credits.note')) out.push($('mf-credit-note'));
  return out.length ? out : controls;
}
/** A problem of lib/mixes.js in the page's language (its `code` and `params`; mixForm.problem.*). */
const problemText = problem => X.problemText(problem, t);
function renderFieldProblems(problems) {
  const byGroup = Object.create(null);
  for (const problem of problems) (byGroup[problem.group] ??= []).push(problem);
  for (const [name, group] of groups) {
    const list = env.showAll || env.touched.has(name) ? (byGroup[name] ?? []) : [],
      box = $('mf-err-' + name);
    if (!list.length && box.hidden) continue; // New hints are linked. Visit groups with current or past errors only.
    const texts = list.map(problem => problem.text),
      key = JSON.stringify(texts);
    if (box.dataset.key !== key) {
      clear(box);
      for (const text of texts) box.append(h('p', {}, text));
      box.hidden = !list.length;
      box.dataset.key = key;
    }
    const controls = [...group.querySelectorAll(fieldSelector)],
      bad = new Set(list.length ? invalidControls(name, list, controls) : []);
    for (const control of controls) {
      setAttribute(
        control,
        'aria-describedby',
        [control.dataset.hint, list.length ? box.id : ''].filter(Boolean).join(' ')
      );
      setAttribute(control, 'aria-invalid', bad.has(control) ? 'true' : '');
    }
  }
}
function focusGroup(name) {
  if (!env.touched.has(name)) {
    env.touched.add(name);
    schedule.flush();
  }
  const group = groups.get(name),
    control =
      group &&
      (group.querySelector('[aria-invalid="true"]') ||
        [...group.querySelectorAll(fieldSelector + ', button')].find(item => item.offsetParent !== null));
  (control || (name === 'readings' ? $('mf-text') : null))?.focus();
}
const summaryCount = (count, empty) => (count ? t('mixForm.summary.count', { count }) : t(empty));
function renderSummary(problems) {
  const notice = env.libraryFailed
    ? t('mixForm.summary.libraryFailed')
    : env.library
      ? ''
      : t('mixForm.summary.libraryLoading');
  const key = JSON.stringify([problems.map(p => p.text), notice]);
  if (key === env.summaryKey) return;
  env.summaryKey = key;
  const box = clear($('mf-summary'));
  box.classList.toggle('ok', problems.length === 0);
  box.append(h('p', { class: 'mf-summary-title' }, summaryCount(problems.length, 'mixForm.summary.ok')));
  const jump = group =>
    h(
      'button',
      {
        class: 'button quiet mf-jump',
        onclick: () => focusGroup(group),
        'aria-label': t('mixForm.summary.jumpLabel', { group: t('mixForm.group.' + group) }),
      },
      t('mixForm.summary.jump')
    );
  if (problems.length)
    box.append(
      h(
        'ul',
        {},
        problems.map(({ text, group }) => h('li', {}, text, group && jump(group)))
      )
    );
  if (notice) box.append(h('p', { class: 'mf-hint' }, notice));
}
const announce = debounce(text => {
  // Announce changed counts once after typing pauses, using one polite live region.
  if (text === env.announced) return;
  env.announced = text;
  $('mf-live').textContent = text;
}, 1200);
/** Text with name slots shown as a placeholder (the editor fills them with the member's name). */ function slotted(
  text
) {
  const tokens = cheer.parseSlots(text);
  if (!tokens) return [text];
  return tokens.map(token =>
    Object.hasOwn(token, 'literal')
      ? token.literal
      : h('span', { class: 'mf-slot' }, token.name === null ? t('mixForm.preview.member') : token.name)
  );
}
function renderPreview(value) {
  const key = JSON.stringify([
    state.type,
    value.name,
    value.kind,
    value.text,
    value.romaji,
    value.readings,
    value.bars,
    value.positions,
    value.note,
    value.artist,
    value.songs,
  ]);
  if (key === env.previewKey) return;
  env.previewKey = key;
  const box = clear($('mf-preview')),
    { words } = state,
    kind = value.kind === 'call' ? 'call' : 'mix';
  box.append(
    h(
      'div',
      { class: 'mf-preview-head' },
      value.name
        ? h('span', { class: 'mf-preview-name', lang: contentLang(value.name), translate: 'no' }, value.name)
        : h('span', { class: 'mf-preview-name' }, t('mixForm.preview.noName')),
      h('span', { class: 'badge' }, kind === 'call' ? 'CALL' : 'MIX')
    )
  );
  const band = h('div', { class: 'band mf-band', role: 'group', 'aria-label': t('mixForm.preview.label') });
  if (words.length) {
    const { kana, romaji } = value.readings || {};
    band.append(
      h(
        'span',
        { class: 'item', translate: 'no' },
        h('span', { class: 'kind meta' }, E.eventLabel(kind)),
        words.map((word, i) =>
          h(
            'span',
            { class: 'w on' },
            kana ? h('span', { class: 'kana', lang: 'ja' }, slotted(kana[i])) : null,
            h('span', { class: 'orig', lang: contentLang(word) }, slotted(word)),
            romaji ? h('span', { class: 'romaji', lang: 'ja-Latn' }, slotted(romaji[i])) : null
          )
        )
      )
    );
  } else band.append(h('span', { class: 'idle' }, t('mixForm.preview.idle')));
  box.append(band);
  if (value.romaji)
    box.append(h('p', { class: 'mf-preview-romaji', lang: 'ja-Latn', translate: 'no' }, slotted(value.romaji)));
  const facts = [],
    [low, high] = value.bars;
  if (Number.isInteger(low) && Number.isInteger(high))
    facts.push([
      t('mixForm.preview.length'),
      low === high ? t('mixForm.preview.bars', { count: low }) : t('mixForm.preview.barsRange', { low, high }),
    ]);
  facts.push([
    t('mixForm.group.positions'),
    value.positions.length
      ? joinList(value.positions.map(position => t(X.POSITION_KEYS[position])))
      : t('mixForm.preview.noPositions'),
  ]);
  // A note is the contributor's sentence: left to the browser's translation.
  if (value.note) facts.push([t('mixForm.group.note'), value.note, { 'data-user-content': '' }]);
  if (state.type === 'artist') {
    const artist = value.artist || t('mixForm.preview.noArtist');
    facts.push([
      t('mixForm.preview.scope'),
      value.songs
        ? t('mixForm.preview.scopeSongs', { artist, songs: joinList(value.songs) })
        : t('mixForm.preview.scopeAll', { artist }),
    ]);
  }
  box.append(
    h(
      'dl',
      { class: 'facts mf-facts' },
      facts.flatMap(([term, detail, props = {}]) => [h('dt', {}, term), h('dd', props, detail)])
    )
  );
}
function renderActions(value, problems) {
  const { path, editing } = target(value),
    submit = $('mf-submit');
  setText(submit, t(editing ? 'mixForm.submit.edit' : 'mixForm.submit.new'));
  submit.disabled = problems.length > 0;
  let note;
  if (problems.length) note = t('mixForm.submit.noteProblems', { count: problems.length });
  else if (editing) note = t('mixForm.submit.noteEditing', { path: state.editPath });
  else {
    note = t(state.type === 'artist' ? 'mixForm.submit.noteNewArtist' : 'mixForm.submit.noteNewProposal', { path });
    if (state.editPath !== null) note += t('mixForm.submit.noteNewFile', { path: state.editPath });
  }
  if (!problems.length && state.type === 'artist' && state.permission === 'consented')
    note += t('mixForm.submit.noteConsented');
  setText($('mf-submit-note'), note);
}
function saveDraft(saved = env.saved) {
  env.saved = saved;
  storage.set(DRAFT_KEY, { version: 1, form: state, saved });
}
/** What the page says of the file as it now is (env.current): its problems beside their groups and in the summary, the preview, the submit button. */
function renderResult({ value, problems } = env.current) {
  const messages = problems.map(problem => ({
    field: problem.field,
    group: groupOf(problem.field),
    text: problemText(problem),
  }));
  renderFieldProblems(messages);
  renderSummary(messages);
  renderPreview(value);
  renderActions(value, problems);
}
function refresh() {
  syncWords();
  autoID();
  const value = buildValue(),
    problems = problemsOf(value),
    text = serialize(value);
  env.current = { value, problems, text };
  renderResult();
  if ($('mf-file').value !== text) $('mf-file').value = text;
  const count = summaryCount(problems.length, 'mixForm.summary.none');
  if (env.announced === null) env.announced = count;
  else announce(count);
  saveDraft();
}
const schedule = debounce(refresh, 150),
  isDirty = () => hasContent(state) && env.current !== null && env.current.text !== env.saved;
// Editing.
function touch(event) {
  const group = event.target instanceof Element ? event.target.closest('[data-group]') : null;
  if (!group || env.touched.has(group.dataset.group)) return;
  env.touched.add(group.dataset.group);
  schedule();
}
function setPermission(value) {
  if (value === 'original' && state.permission !== 'original') {
    state.creditReferences.push(...state.creditSources.filter(source => source.kind !== 'self'));
    state.creditSources = state.creditSources.filter(source => source.kind === 'self');
    renderList('creditReferences');
  }
  state.permission = value;
  renderCredits();
}
function onEdit(event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
  if (event.type === 'change') touch(event);
  const {
    name,
    id,
    value,
    checked,
    dataset: { bind, list, index, part, row, column },
  } = input;
  if (bind) {
    state[bind] = value;
    if (bind === 'name' || bind === 'text') markLang(input);
    if (bind === 'id' && (event.type === 'input' || blank(value))) state.idEdited = event.type === 'input'; // Clear to resume ID suggestions.
  } else if (list) {
    if (part) state[list][index][part] = value;
    else state[list][index] = value;
  } else if (row !== undefined && column) state.readings[column][Number(row)] = value;
  else if (name === 'mf-kind') state.kind = value;
  else if (name === 'mf-positions') {
    state.positions = state.positions.filter(position => position !== value);
    if (checked) state.positions.push(value);
  } else if (id === 'mf-use-kana' || id === 'mf-use-romaji') {
    state.readingsOn[id.slice('mf-use-'.length)] = checked;
    renderReadings();
  } else if (name === 'mf-permission') setPermission(value);
  else if (id === 'mf-license') state.license = chosenLicense(state.permission, value);
  else if (id === 'mf-source-link') {
    const item = linkIndex(state);
    if (item >= 0) state.creditSources[item] = { ...state.creditSources[item], url: value };
    else if (!blank(value)) state.creditSources.push({ kind: 'other', url: value });
  } else return;
  schedule();
}
function setType(type) {
  if (type === state.type) return;
  state.type = type;
  env.readingNoteShown = !blank(state.readingNote);
  renderTypeAndCredits();
  renderReadings();
  schedule.flush();
}
// Opening files: a local import, or an artist MIX of this site (?mix=).
/** Fields of the file the form could not take, so the visitor knows they are gone. */ function dropped(raw, built) {
  const missing = (input, output) => Object.keys(input).filter(key => output[key] === undefined),
    out = missing(raw, built);
  if (!isObject(raw.credits) || !isObject(built.credits)) return out;
  const implied = raw.credits.license === P.DEFAULT_LICENSE && built.credits.permission === 'original';
  return out.concat(
    missing(raw.credits, built.credits)
      .filter(key => !(implied && key === 'license'))
      .map(key => 'credits.' + key)
  );
}
/** Local imports replace unsaved edits; opening a link also checks a saved draft for differences. */
function openMix({ problems, value }, { path, file = path }) {
  if (problems) return status(t('mixForm.open.cannot', { file, reason: problems.map(problemText).join(' ') }));
  const artist = isObject(value) && value.format === X.ARTIST_FORMAT;
  if (path && !artist) return status(t('mixForm.open.notArtist', { path }));
  if (!artist && (!isObject(value) || value.format !== X.PROPOSAL_FORMAT))
    return status(
      t('mixForm.open.notMix', {
        file,
        proposal: JSON.stringify(X.PROPOSAL_FORMAT),
        artist: JSON.stringify(X.ARTIST_FORMAT),
      })
    );
  const next = stateFromFile(value);
  if (path) {
    if (
      hasContent(state) &&
      serialize(buildValue()) !== serialize(buildValue(next), next.type) &&
      !confirm(t('mixForm.open.confirm', { path }))
    )
      return status(t('mixForm.open.kept'));
  } else {
    schedule.flush();
    if (isDirty() && !confirm(t('mixForm.import.confirm'))) return;
  }
  next.editPath = path ?? null;
  showForm(next, true);
  saveDraft(env.current.text);
  const notes = [],
    lost = dropped(value, env.current.value);
  if (lost.length) notes.push(t('mixForm.import.dropped', { fields: joinList(lost) }));
  if (
    X.READING_KEYS.some(
      key => Array.isArray(value.readings?.[key]) && value.readings[key].length !== state.words.length
    )
  )
    notes.push(t('mixForm.import.realigned'));
  const note = notes.join('');
  if (path) status(t('mixForm.open.opened', { path, note }));
  else status(t(artist ? 'mixForm.import.openedArtist' : 'mixForm.import.openedProposal', { file, note }));
}
async function importFile(file) {
  openMix(X.readFile(await uploadBytes(file, X.MAX_BYTES)), { file: file.name });
}
function siteFile(param) {
  // Check same-origin artist MIX paths before URL normalisation. Reject decoded dot segments but allow double dots inside IDs.
  let url, decoded, raw;
  try {
    url = new URL(param, location.href);
    decoded = decodeURIComponent(url.pathname);
    raw = decodeURIComponent(param);
  } catch {
    return null;
  }
  if (url.origin !== location.origin || !decoded.startsWith('/' + X.ARTISTS_DIR + '/') || !decoded.endsWith(X.SUFFIX))
    return null;
  const dotted = text => text.split(/[/\\]/).some(part => part === '.' || part === '..');
  if (!raw || dotted(raw) || dotted(decoded) || decoded.includes('\\') || decoded.includes('//')) return null;
  return { fetchPath: url.pathname, repoPath: decoded.slice(1) };
}
async function openSiteFile(param) {
  const file = siteFile(param);
  if (!file) {
    status(t('mixForm.open.badParam'));
    return;
  }
  let result;
  try {
    const reply = await fetch(file.fetchPath);
    if (!reply.ok) {
      status(
        reply.status === 404
          ? t('mixForm.open.notFound', { path: file.repoPath })
          : t('mixForm.open.serverError', { path: file.repoPath, status: reply.status })
      );
      return;
    }
    result = X.readFile(new Uint8Array(await reply.arrayBuffer()));
  } catch {
    status(t('mixForm.open.network', { path: file.repoPath }));
    return;
  }
  openMix(result, { path: file.repoPath });
}
// Download and submit.
function checkedFile() {
  env.showAll = true;
  schedule.flush();
  return env.current;
}
function downloadFile() {
  const { value, problems, text } = checkedFile();
  download(fileName(value), text);
  saveDraft(text);
  status(
    problems.length
      ? t('mixForm.download.problems', { file: fileName(value), count: problems.length })
      : t('mixForm.download.done', { file: fileName(value) })
  );
}
async function submitFile() {
  const { value, problems, text } = checkedFile();
  if (problems.length) return;
  const { path, editing } = target(value),
    how = await openOnGitHub({ path: editing ? state.editPath : path, editing, text, name: fileName(value) });
  if (editing) status(t(how === 'copied' ? 'mixForm.submit.editCopied' : 'mixForm.submit.editDownloaded'));
  else if (how === 'opened') status(t('mixForm.submit.opened'));
  else status(t(how === 'copied' ? 'mixForm.submit.longCopied' : 'mixForm.submit.longDownloaded'));
  saveDraft(text);
}
// Start.
function wire() {
  $('mf-credit-note').dataset.bind = 'creditNote';
  const positions = $('mf-positions');
  for (const position of X.POSITIONS)
    positions.append(
      h(
        'label',
        {},
        h('input', {
          class: 'choice',
          type: 'checkbox',
          name: 'mf-positions',
          value: position,
          'aria-describedby': 'mf-positions-hint',
        }),
        ' ' + t(X.POSITION_KEYS[position])
      )
    );
  // The hints a control is always described by; problems are added to them while there are any.
  for (const control of form.querySelectorAll('[aria-describedby]'))
    control.dataset.hint = control.getAttribute('aria-describedby');
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  form.addEventListener('focusout', touch);
  onSubmit(form);
  for (const radio of document.querySelectorAll('input[name="mf-type"]'))
    radio.addEventListener('change', () => {
      if (radio.checked) setType(radio.value);
    });
  for (const [key, { add }] of Object.entries(LISTS)) $(add).addEventListener('click', () => changeRows(key));
  $('mf-import').addEventListener('click', () => $('mf-import-file').click());
  $('mf-import-file').addEventListener(
    'change',
    onUpload(file => {
      importFile(file).catch(() => status(t('mixForm.import.failed', { file: file.name })));
    })
  );
  $('mf-reset').addEventListener('click', () => {
    schedule.flush();
    if (hasContent(state) && !confirm(t('mixForm.reset.confirm'))) return;
    env.saved = null;
    env.touched.clear();
    showForm(blankState(state.type), false);
    status(t('mixForm.reset.done'));
    $(state.type === 'artist' ? 'mf-artist' : 'mf-name').focus();
  });
  $('mf-download').addEventListener('click', downloadFile);
  $('mf-submit').addEventListener('click', () => {
    submitFile().catch(() => status(t('mixForm.submit.failed')));
  });
  addEventListener('pagehide', () => {
    if (schedule.pending()) schedule.flush();
  });
}
async function loadLibrary() {
  try {
    const reply = await fetch('/spec/mix-library.json');
    if (!reply.ok) throw new Error(String(reply.status));
    const library = await reply.json();
    if (!isObject(library) || !Array.isArray(library.entries)) throw new Error('not a library');
    env.library = new X.ChantIndex(library);
  } catch {
    env.libraryFailed = true;
  }
  schedule.flush();
}
/** Keep an existing draft on screen while the linked file loads, even if the request fails. */ function initialForm(
  draft,
  type,
  artist,
  mix
) {
  if (!draft) return [blankState(type || 'artist', artist)];
  if (mix !== null) return [draft];
  if (!hasContent(draft)) return [blankState(type || draft.type, artist || (blank(draft.artist) ? '' : draft.artist))];
  if (artist && cheer.normalizedName(artist) !== cheer.normalizedName(draft.artist)) {
    const question =
      draft.type === 'artist' && !blank(draft.artist)
        ? t('mixForm.start.replaceArtist', { artist, draft: clean(draft.artist) })
        : t('mixForm.start.replaceProposal', { artist });
    if (!confirm(question)) return [draft, t('mixForm.start.continue')];
    env.saved = null;
    return [blankState('artist', artist)];
  }
  if (type) draft.type = type;
  return [draft, t('mixForm.start.restored')];
}
async function start() {
  wire();
  const params = new URLSearchParams(location.search),
    type = params.get('type'),
    artist = params.get('artist'),
    mix = params.get('mix');
  // Consume link parameters once, so a refresh returns to the draft.
  if ([type, artist, mix].some(value => value !== null))
    history.replaceState(history.state, '', location.pathname + location.hash);
  const saved = storage.get(DRAFT_KEY),
    draft = fromDraft(saved);
  env.saved = draft && isString(saved.saved) ? saved.saved : null;
  const requested = ['artist', 'proposal'].includes(type) ? type : artist === null ? null : 'artist';
  const [initial, message] = initialForm(draft, requested, clean(artist), mix);
  showForm(initial, hasContent(initial));
  if (message) status(message);
  if (mix !== null) await openSiteFile(mix);
  root.dataset.ready = 'true';
  loadLibrary();
}
start(); // Not while /locale.js is moving the visitor to this page in their language (the draft stays as it is).
document.addEventListener('cb-locale-change', () => {
  for (const [key, { id }] of Object.entries(LISTS)) retranslate($(id), next => renderList(key, null, next));
  retranslate($('mf-readings'), renderReadings);
  env.previewKey = env.summaryKey = '';
  renderKindHint();
  renderTypeAndCredits();
  if (env.current) renderResult();
});
