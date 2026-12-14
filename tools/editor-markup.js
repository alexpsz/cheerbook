'use strict';
const { GRID_BPM } = require('../lib/suggest'),
  { cueDisplay, mixDisplay } = require('../lib/lyricsview');
// Static editor dialogs share one labelled heading, scrolling content area and footer.
function dialog(
  name,
  title,
  contents,
  actions,
  { heading = name + '-title', description, form, footer = 'dialog-row end', alternative = '' } = {}
) {
  const body = form ? '<form ' + form + '>' : '<div class="dialog-body">',
    described = description ? ' aria-describedby="' + description + '"' : '';
  return `<dialog class="dialog" id="${name}-dialog" aria-labelledby="${heading}"${described}>
  ${body}
    <h2 id="${heading}">{{t:${title}}}</h2>
    <div class="dialog-scroll">${contents}</div>
    <div class="${footer}">${actions}</div>${alternative}
  </${form ? 'form' : 'div'}>
</dialog>`;
}
const cancel = '<button type="button" data-close>{{t:editor.dialog.cancel}}</button>';
const close = '<button type="button" data-close>{{t:editor.dialog.close}}</button>',
  dialogForm = 'method="dialog" class="dialog-body"';
const primary = (label, attributes = 'type="submit"', { back = cancel, disabled = false } = {}) => `
      ${back}
      <button ${attributes} class="button primary"${disabled ? ' disabled' : ''}>{{t:editor.${label}}}</button>
    `;
function exportItem(format) {
  const id = 'export-' + format;
  const action = (key, button) =>
    `<button type="button" id="${button}" aria-labelledby="${button} ${id}-name">{{t:editor.export.${key}}}</button>`;
  const copy = format === 'stamps' ? action('copy', id + '-copy') + '\n          ' : '';
  return `<li>
          <p><strong id="${id}-name">{{t:editor.export.${format}}}</strong><span class="meta">{{t:editor.export.${format}Note}}</span></p>
          ${copy}${action('download', id)}
        </li>`;
}
const dialogs = [
  dialog(
    'video',
    'editor.video.dialog.title',
    `
      <label class="ed-field block"><span>{{t:editor.video.dialog.link}}</span><input id="video-link" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="{{t:editor.video.dialog.linkPlaceholder}}" class="field"></label>
      <p id="video-recognized" role="status" aria-live="polite"></p>
      <label class="ed-field" id="video-start-row" hidden><span>{{t:editor.video.dialog.start}}</span><input id="video-start" autocomplete="off" inputmode="numeric" maxlength="12" placeholder="{{t:editor.video.dialog.startPlaceholder}}" aria-describedby="video-start-note" class="field"></label>
      <p class="meta" id="video-start-note" hidden>{{t:editor.video.dialog.startNote}}</p>
    `,
    primary('video.load', 'type="button" id="video-load"', { disabled: true }),
    {
      heading: 'video-dialog-title',
      alternative: `
    <p class="meta dialog-alternative"><button type="button" id="video-external">{{t:editor.video.dialog.manualAlternative}}</button></p>`,
    }
  ),
  dialog(
    'lyrics',
    'editor.lyrics.title',
    `
      <p class="meta">{{t:editor.lyrics.privacy}}</p>
      <label class="ed-field block"><span>{{t:editor.lyrics.paste}}</span><textarea id="lyrics-text" rows="10" spellcheck="false" class="field"></textarea></label>
      <div class="dialog-row">
        <button type="button" id="lyrics-file-button">{{t:editor.lyrics.importFile}}</button>
        <input type="file" id="lyrics-file" accept=".lrc,.txt,text/plain" class="visually-hidden" tabindex="-1">
        <button type="button" id="karaoke-file-button">{{t:editor.lyrics.importKaraoke}}</button>
        <input type="file" id="karaoke-file" accept=".ass" class="visually-hidden" tabindex="-1">
        <button type="button" id="lyrics-online">{{t:editor.lyrics.lookup}}</button>
      </div>
      <p class="meta" id="lyrics-online-note">{{t:editor.lyrics.lookupPrivacy}}</p>
      <p class="meta" id="lyrics-candidates-note" hidden>{{t:editor.lyrics.chooseVersion}}</p>
      <ul id="lyrics-candidates" class="candidates ph-list" aria-label="{{t:editor.lyrics.candidatesLabel}}"></ul>
      <p id="lyrics-result" role="status" aria-live="polite"></p>
    `,
    primary('lyrics.apply', 'value="apply" id="lyrics-apply"'),
    { form: dialogForm }
  ),
  dialog(
    'more',
    'editor.more.title',
    `
      <label class="ed-field"><span>{{t:editor.more.compensation}}</span><input id="compensation" type="number" min="0" max="0.5" step="0.01" class="field"></label>
      <p class="meta">{{t:editor.more.compensationHint}}</p>
      <div class="dialog-row"><button type="button" id="calibrate">{{t:editor.more.calibrate}}</button><span id="calibrate-result" class="meta"></span></div>
      <label class="ed-field"><span>{{t:editor.more.offset}}</span><input id="offset" type="number" min="-10" max="10" step="0.05" aria-describedby="offset-note" class="field"></label>
      <p class="meta" id="offset-note">{{t:editor.more.offsetHint}}</p>
      <div class="dialog-row">
        <button type="button" id="grid-open">{{t:editor.beat.setGrid}}</button>
        <button type="button" id="sort-events">{{t:editor.more.sortEvents}}</button>
        <button type="button" id="fit-all-mix" title="{{t:editor.more.fitMixHint}}">{{t:editor.more.fitMix}}</button>
      </div>
      <details>
        <summary>{{t:editor.more.songInfo}}</summary>
        <label class="ed-field"><span>{{t:editor.more.album}}</span><input id="song-album" maxlength="200" class="field"></label>
        <label class="ed-field"><span>{{t:editor.more.isrc}}</span><input id="song-isrc" maxlength="20" autocomplete="off" class="field"></label>
        <label class="ed-field"><span>{{t:editor.more.appleMusicId}}</span><input id="song-amid" maxlength="20" inputmode="numeric" autocomplete="off" class="field"></label>
      </details>
      <div class="dialog-row">
        <button type="button" id="new-chart">{{t:editor.more.newChart}}</button>
      </div>
    `,
    `<button value="close" class="button primary">{{t:editor.song.done}}</button>`,
    { form: dialogForm }
  ),
  dialog(
    'grid',
    'editor.grid.title',
    `
      <p class="meta" id="grid-intro">{{t:editor.grid.intro}}</p>
      <label class="ed-field"><span>{{t:editor.grid.bpm}}</span><input id="grid-bpm" type="number" min="${GRID_BPM.min}" max="${GRID_BPM.max}" step="any" inputmode="decimal" required class="field"></label>
      <label class="ed-field"><span>{{t:editor.grid.anchor}}</span><input id="grid-anchor" type="number" min="0" step="0.001" inputmode="decimal" required aria-describedby="grid-anchor-note" class="field"></label>
      <p class="meta" id="grid-anchor-note">{{t:editor.grid.anchorHint}}</p>
      <div class="dialog-row">
        <button type="button" id="grid-here">{{t:editor.grid.usePosition}}</button>
        <button type="button" id="grid-auto" hidden>{{t:editor.grid.restoreAuto}}</button>
      </div>
    `,
    primary('grid.apply', 'value="apply"'),
    { description: 'grid-intro', form: dialogForm }
  ),
  dialog(
    'drafts',
    'editor.drafts.title',
    `<ul id="draft-list"></ul>`,
    `
      <button type="button" id="draft-new">{{t:editor.more.newChart}}</button>
      ${close}
    `
  ),
  dialog(
    'draft',
    'editor.draft.title',
    `
      <p>{{t:editor.draft.intro}}</p>
      <p id="draft-result" role="status" aria-live="polite"></p>
    `,
    `
      ${close}
      <button type="button" id="draft-copy" class="button primary">{{t:editor.draft.copy}}</button>
      <a id="draft-launch" hidden>{{t:editor.draft.launch}}</a>
    `
  ),
  dialog(
    'shout',
    'editor.timeline.callName',
    `
      <label class="ed-field block"><span>{{t:editor.shout.callName}}</span><input id="shout-name" required autocomplete="off" spellcheck="false" class="field"></label>
      <output id="shout-preview" for="shout-name" aria-live="polite"></output>
    `,
    primary('shout.insert'),
    { form: 'class="dialog-body" id="shout-form"' }
  ),
  dialog(
    'member-order',
    'editor.memberOrder.title',
    `
      <label class="ed-field block">{{t:editor.memberOrder.position}}<select id="member-order-position" class="field"></select></label>
    `,
    primary('memberOrder.move'),
    { form: 'class="dialog-body" id="member-order-form"' }
  ),
  dialog(
    'rename',
    'editor.rename.title',
    `
      <div id="rename-calls" class="rename-calls" hidden>
        <p id="rename-calls-note"></p>
        <div id="rename-choices" class="dialog-row" role="group" aria-labelledby="rename-calls-note"></div>
      </div>
      <label class="ed-field block"><span id="rename-label">{{t:editor.members.name}}</span><input id="rename-name" maxlength="32" autocomplete="off" spellcheck="false" aria-describedby="rename-hint" class="field"></label>
      <p id="rename-hint" class="meta">{{t:editor.rename.hint}}</p>
      <p id="rename-result" role="status" aria-live="polite"></p>
      <button type="button" class="danger" id="member-remove" hidden>{{t:editor.rename.remove}}</button>
    `,
    primary('members.rename', 'type="submit" id="rename-apply"'),
    { form: 'class="dialog-body" id="rename-form" novalidate' }
  ),
  dialog(
    'callnames',
    'editor.callNames.title',
    `
      <p id="callnames-intro">{{t:editor.callNames.intro}}</p>
      <fieldset class="ed-choice" id="callnames-script"><legend>{{t:editor.callNames.script}}</legend>
        <label class="ph-pill"><input type="radio" name="callname-script" value="katakana" checked> {{t:editor.callNames.katakana}}<span class="ph-check" aria-hidden="true"></span></label>
        <label class="ph-pill"><input type="radio" name="callname-script" value="hiragana"> {{t:editor.callNames.hiragana}}<span class="ph-check" aria-hidden="true"></span></label>
      </fieldset>
      <div id="callnames-list" class="callnames ph-list"></div>
    `,
    primary('callNames.apply', 'type="submit" id="callnames-apply"'),
    { description: 'callnames-intro', form: 'class="dialog-body" id="callnames-form" novalidate' }
  ),
  dialog(
    'paste',
    'editor.paste.title',
    `
      <p id="paste-intro">{{t:editor.paste.desktopIntro}}</p>
      <label class="ed-field block"><span>{{t:editor.paste.content}}</span><textarea id="paste-text" rows="4" spellcheck="false" autocomplete="off" class="field"></textarea></label>
      <p id="paste-result" role="status" aria-live="polite"></p>
    `,
    primary('paste.load', 'type="button" id="paste-load"', { back: close }),
    { description: 'paste-intro' }
  ),
  dialog(
    'link',
    'editor.menu.copyLink',
    `
      <label class="ed-field block"><span>{{t:editor.link.manual}}</span><input id="link-field" type="text" readonly spellcheck="false" translate="no" class="field"></label>
    `,
    `
      ${close}
    `
  ),
  dialog(
    'export',
    'editor.export.title',
    `
      <p class="meta" id="export-intro">{{t:editor.export.intro}}</p>
      <div class="export-clock" id="export-clock" role="radiogroup" aria-labelledby="export-clock-name" aria-describedby="export-clock-note">
        <span class="meta" id="export-clock-name">{{t:editor.export.clock}}</span>
        <label class="ph-pill"><input type="radio" name="export-clock" value="video"> {{t:editor.export.clockVideo}}<span class="ph-check" aria-hidden="true"></span></label>
        <label class="ph-pill"><input type="radio" name="export-clock" value="song"> {{t:editor.export.clockSong}}<span class="ph-check" aria-hidden="true"></span></label>
      </div>
      <p class="meta" id="export-clock-note"></p>
      <label class="check" id="export-parts-row" hidden><input type="checkbox" id="export-parts"> {{t:editor.export.parts}}</label>
      <ul class="export-list" id="export-list">
        ${['ass', 'srt', 'stamps'].map(exportItem).join('\n        ')}
      </ul>
      <div class="export-credit" id="export-credit" role="group" aria-labelledby="export-credit-name" hidden>
        <span class="meta" id="export-credit-name">{{t:editor.export.credit}}</span>
        <div class="dialog-row">
          <p id="export-credit-text" translate="no"></p>
          <button type="button" id="export-credit-copy" aria-labelledby="export-credit-copy export-credit-name" aria-describedby="export-credit-note">{{t:editor.export.copy}}</button>
        </div>
        <p class="meta" id="export-credit-note"></p>
      </div>
    `,
    `
      <p class="meta" id="export-status" role="status" aria-live="polite"></p>
      ${close}
    `,
    { description: 'export-intro', footer: 'dialog-row end export-foot' }
  ),
].join('\n\n');
const noSpelling = ' spellcheck="false"';
const mixFields = {
  artist: { typing: noSpelling },
  name: {},
  text: { attributes: ' translate="no"', typing: noSpelling, hint: '{{rich:mixForm.text.hint}}' },
  romaji: { attributes: ' lang="ja-Latn"', typing: noSpelling, optional: true },
  id: { typing: noSpelling + ' autocapitalize="off" inputmode="url"', hint: '' },
  note: { label: 'mixForm.note.label' },
  readingNote: { id: 'mf-reading-note', label: 'mixForm.readingNote.label', group: ' id="mf-reading-note-group"' },
  retrieved: { attributes: ' type="date"' },
};
function mixField(name) {
  const {
    id = 'mf-' + name,
    label = 'mixForm.group.' + name,
    optional,
    attributes = '',
    typing = '',
    group = '',
    hint = `{{t:mixForm.${name}.hint}}`,
  } = mixFields[name];
  const suffix = optional ? '<span data-only="artist">{{t:mixForm.optional}}</span>' : '';
  return `<div class="mf-group" data-group="${name}"${group}>
      <label for="${id}">{{t:${label}}}${suffix}</label>
      <input class="field" id="${id}" data-bind="${name}"${attributes} aria-describedby="${id}-hint"${typing}>
      <p class="mf-hint" id="${id}-hint">${hint}</p>
      <div class="mf-error" id="mf-err-${name}" hidden></div>
    </div>`;
}
function mixList(indent, name) {
  const group = name === 'songs' || name === 'sources',
    key = 'mixForm.' + name;
  const attrs = group ? `class="mf-group mf-fieldset" data-group="${name}"` : 'class="mf-fieldset"';
  return [
    `<fieldset ${attrs}>`,
    `  <legend>{{t:${key}.legend}}</legend>`,
    name !== 'references' && `  <p class="mf-hint" id="mf-${name}-hint">{{t:${key}.hint}}</p>`,
    `  <ul class="mf-rows" id="mf-${name}"></ul>`,
    `  <div><button class="button" type="button" id="mf-add-${name.slice(0, -1)}">{{t:${key}.add}}</button></div>`,
    group && `  <div class="mf-error" id="mf-err-${name}" hidden></div>`,
    '</fieldset>',
  ]
    .filter(Boolean)
    .map(line => indent + line)
    .join('\n');
}
// The wide toolbar proxies the same actions in the menu. Only the video button uses a shorter label.
const sources = [
  ['open-video', 'menu.pasteVideo', 'toolbar.videoLink'],
  ['open-lyrics', 'menu.loadLyrics'],
  ['open-import', 'menu.importCheer'],
];
const action = (id, label, attrs = '', key = 'id') =>
  `<button type="button" ${key}="${id}"${attrs}>{{t:editor.${label}}}</button>`;
const quickActions = sources
  .map(([id, title, short]) => action(id, short || title, '', 'data-proxy'))
  .join('\n        ');
function menuGroup(name, items, attrs = '') {
  return `<div class="menu-group" role="group" aria-label="{{t:editor.menu.${name}}}"${attrs}>\n      ${items.join('\n      ')}\n    </div>`;
}
const sourceMenu = menuGroup('sources', [
  action('pick-audio', 'menu.pickAudio'),
  ...sources.map(([id, title]) => action(id, title)),
  action('open-calltable', 'calltable.open', ' data-edit-only'),
  action('copy-link', 'menu.copyLink', ' hidden'),
  action('open-export', 'export.open', ' aria-haspopup="dialog" hidden'),
]);
const fileMenu = [
  menuGroup(
    'save',
    [action('save-local', 'menu.saveLocal'), action('open-draft', 'menu.openDraft')],
    ' data-edit-only'
  ),
  menuGroup('settings', [action('open-more', 'menu.openMore')], ' data-edit-only'),
].join('\n    ');
function displayGroup(id, label, defaults) {
  const boxes = Object.keys(defaults).map(key => {
    const text = 'editor.menu.show' + key[0].toUpperCase() + key.slice(1);
    return `<label class="ph-pill"><input type="checkbox" id="show-${key}"><span class="ph-check" aria-hidden="true"></span> {{t:${text}}}</label>`;
  });
  return `<div class="menu-choice" role="group" aria-labelledby="${id}-display-title">
        <span class="menu-choice-title" id="${id}-display-title">${label}</span>
        ${boxes.join('\n        ')}
      </div>`;
}
const display = [
  displayGroup('cue', '{{t:editor.menu.whenWatching}}', cueDisplay()),
  displayGroup('mix', 'MIX', mixDisplay()),
].join('\n      ');
const expandEditorMarkup = html =>
  html
    .replace('<!-- editor dialogs -->', () => dialogs)
    .replace('<!-- editor display -->', () => display)
    .replace('<!-- editor quick -->', () => quickActions)
    .replace('<!-- editor sources -->', () => sourceMenu)
    .replace('<!-- editor files -->', () => fileMenu)
    .replace(/<!-- mix field (\w+) -->/g, (_, name) => mixField(name))
    .replace(/^( *)<!-- mix list (\w+) -->/gm, (_, indent, name) => mixList(indent, name));
module.exports = { expandEditorMarkup };
