'use strict'; // Use a minimal DOM with real call table parsing and editing.
const { cue, suite, test, assert, expectAll, eventCountAtSize, ROOT } = require('./helpers.cjs'),
  { editorAsset } = require('./fixtures/editor-script.cjs');
const { editorAppSource } = require('./fixtures/editor-words'),
  { createDocument, Element } = require('./fixtures/dom.cjs');
const editorModule = require('./fixtures/editor-module.cjs'),
  { loadCatalogs, buildTranslator } = require('../tools/i18n');
const lib = {
  calltable: require('../lib/calltable'),
  editor: require('../lib/editor'),
  cheer: require('../lib/cheer'),
};
const library = require('../spec/mix-library.json'),
  t = buildTranslator(loadCatalogs(ROOT), 'zh-Hans');
let setupCalltableDialog;
test.before(async () => {
  ({ setupCalltableDialog } = await editorModule('calltable-dialog'));
  Object.assign(globalThis, { document: createDocument(), Node: Element });
});
test.after(() => {
  delete globalThis.Node;
  delete globalThis.document;
});
test.beforeEach(() => test.mock.timers.enable({ apis: ['setTimeout'] }));
test.afterEach(() => test.mock.timers.reset());
function setup({
  lyrics = null,
  events = [],
  members = [],
  maxEvents = 2000,
  song = { duration: 60 },
  offset,
  phone = false,
} = {}) {
  const host = document.createElement('div');
  if (phone) host.dataset.phone = 'narrow';
  const opener = document.createElement('button'),
    back = document.createElement('button'),
    imported = [];
  let lyricsOpened = 0;
  const chart = { members, events, song, offset };
  const api = setupCalltableDialog({
    t,
    lib,
    host,
    opener,
    returnFocus: back,
    loadLyrics: () => {
      lyricsOpened += 1;
    },
    context: () => ({ chart, lyrics, library, entries: [], maxEvents }),
    onImport: (list, message) => imported.push({ list, message }),
  });
  const dialog = host.children[0],
    field = dialog.querySelector('textarea'),
    [lyricsButton, cancel, apply] = dialog.querySelectorAll('button');
  const summary = dialog.querySelector('#calltable-summary'),
    [problems, preview] = dialog.querySelectorAll('ul'),
    details = dialog.querySelector('details');
  return {
    api,
    dialog,
    opener,
    field,
    lyricsButton,
    cancel,
    apply,
    summary,
    details,
    back,
    problems,
    preview,
    imported,
    type(text) {
      field.value = text;
      field.dispatch('input');
      test.mock.timers.tick(150);
      return this;
    },
    importTable() {
      apply.dispatch('click');
      return imported;
    },
    lyricsOpened: () => lyricsOpened,
  };
}
/** The dialog, opened from its button. */ function opened(options) {
  const ui = setup(options);
  ui.opener.dispatch('click');
  return ui;
}
const openDialog = () => opened();
suite
  .from('the dialog opens inside the editor and says whether timed lyrics will help', openDialog, ui => {
    expectAll
      .equal(ui.dialog.open, true)
      .equal(ui.dialog.getAttribute('aria-labelledby'), 'calltable-title')
      .match(ui.dialog.textContent, /还没有带时间的歌词/);
    expectAll.equal(ui.lyricsButton.hidden, false).equal(ui.field.focused, 1).equal(ui.apply.disabled, true);
    ui.type('あ（ハイ）');
    ui.lyricsButton.dispatch('click');
    assert.deepEqual(
      [ui.dialog.open, ui.lyricsOpened(), ui.back.focused, ui.field.value],
      [false, 1, 0, 'あ（ハイ）'],
      'Keep input when loading lyrics'
    );
    const withLyrics = opened({ lyrics: { lines: [cue.line(10, 'あかいそら')] } });
    expectAll.match(withLyrics.dialog.textContent, /已加载带时间的歌词/).equal(withLyrics.lyricsButton.hidden, true);
  })
  .from(
    'on a phone the sheet takes the focus, not the text field',
    () => opened({ phone: true }),
    ui => assert.deepEqual([ui.dialog.focused, ui.field.focused, ui.dialog.tabIndex], [1, 0, -1])
  );
suite
  .test('typing a table previews what it reads and enables the import with its count', () => {
    const ui = opened({ lyrics: { lines: [cue.line(10, 'あかいそら'), cue.line(14, 'あおいうみ')] } });
    ui.type(
      '（MIX）\nあかいそら（ハイ！）\nないしょ（オイ！）\nあおい（ハイ！そら\n（ガチ恋口上）\nあおいうみ（一緒に）'
    );
    expectAll
      .equal(ui.summary.textContent, '识别到 5 条：3 条已估出时间，1 条按顺序暂排，1 条不导入。')
      .equal(ui.apply.disabled, false)
      .equal(ui.apply.textContent, '导入 4 条');
    assert.deepEqual(
      ui.problems.children.map(item => [item.attributes.get('class'), item.textContent]),
      [
        ['error', '第 4 行：括号没有闭合，未闭合的部分按歌词处理。'],
        [undefined, '1 行在已加载的歌词里没找到，会按顺序暂排。行号：3'],
      ]
    );
    expectAll.equal(ui.details.open, true).match(ui.details.textContent, /^需要留意的行（2）/);
    const rows = ui.preview.children.map(item => item.textContent);
    expectAll
      .match(rows[0], /^0:06\.0MIX · /)
      .match(rows[0], /只写了“MIX”/)
      .match(rows[2], /^暂排至 0:14\.0Call · オイ！/);
    expectAll
      .match(rows[3], /^不导入MIX · .*\{name\}/)
      .match(rows[3], /选好成员后插入/)
      .match(rows[4], /^0:14\.0跟唱 · あおいうみ第 6 行$/);
  })
  .test('lines only missing from the lyrics leave the list folded; times are not shown when nothing has one', () => {
    const ui = opened({ lyrics: { lines: [cue.line(10, 'あかいそら')] } }).type('ないしょ（オイ！）');
    expectAll
      .equal(ui.details.hidden, false)
      .equal(ui.details.open, false)
      .equal(ui.summary.textContent, '识别到 1 条：1 条按顺序暂排。');
    assert.match(ui.preview.children[0].textContent, /^暂排Call/);
  })
  .test('importing hands over the events and a message, then closes, clears and gives the focus back', () => {
    const ui = opened({ events: [{}, {}] }).type('（MIX）\nあかい（ハイ！）');
    expectAll.equal(ui.dialog.textContent.includes('会加在现有的 2 条之后'), true).equal(ui.importTable().length, 1);
    assert.deepEqual(
      ui.imported[0].list.map(event => [event.kind, event.start, event.end]),
      [
        ['mix', 0, 4],
        ['call', 4, 5],
      ]
    );
    expectAll
      .equal(ui.imported[0].message, '已导入 2 条（2 条暂排），请播放核对，可撤销。')
      .equal(ui.dialog.open, false)
      .equal(ui.field.value, '');
    assert.equal(ui.back.focused, 1);
  })
  .test('imported times carry the chart offset; lines past the song end are not imported', () => {
    const ui = opened({ offset: 2, lyrics: { lines: [cue.line(10, 'あかいそら')] } });
    ui.type('（せーの）あかいそら\n[05:00.00] （ハイ）');
    const rows = ui.preview.children.map(item => item.textContent);
    assert.match(rows[0], /^0:09\.0Call/); // the preview shows playback time
    expectAll.match(rows[1], /^不导入Call · ハイ第 2 行 · 超出了歌曲时长/).deepEqual(
      ui.importTable()[0].list.map(event => [event.start, event.end]),
      [[11, 12]]
    );
  })
  .from(
    'an offset that would put an event before 0 shows where it ends up, marked as moved',
    () => opened({ offset: -10 }),
    ui => {
      ui.type('[00:03.00]（ハイ）\n[00:20.00]（オイ）');
      const rows = ui.preview.children.map(item => item.textContent);
      expectAll
        .match(rows[0], /^0:10\.0Call · ハイ第 1 行 · 偏移会让它早于 0 秒，已挪到开头$/)
        .match(rows[1], /^0:20\.0Call · オイ第 2 行$/);
      assert.deepEqual(
        ui.importTable()[0].list.map(event => [event.start, event.end]),
        [
          [0, 1],
          [10, 11],
        ]
      );
    }
  )
  .test('the draft plus the new events over the 512 KiB file limit cannot be imported', () => {
    // Synthetic notes bring the draft near its limit.
    const note = i => ({ kind: 'note', start: i, end: i + 1, text: '合成'.repeat(29) + String(i % 10) });
    const chart = count => ({
      members: [],
      song: { duration: 60 },
      offset: 0,
      events: Array.from({ length: count }, (_, i) => note(i)),
    });
    const { events } = chart(eventCountAtSize(chart, lib.cheer.MAX_BYTES - 600)),
      ui = opened({ events, maxEvents: 100000 }).type('（ハイ）');
    assert.equal(ui.apply.disabled, false); // one more still fits
    expectAll
      .match(ui.type(new Array(20).fill('（ハイ）').join('\n')).summary.textContent, /超过 512 KiB/)
      .equal(ui.apply.disabled, true);
    assert.equal(ui.importTable().length, 0);
  })
  .from('problems are listed once per line and kind, and a long list is cut short with a count', openDialog, ui => {
    ui.type(new Array(80).fill('あ（ハイ（オイ').join('\n'));
    const items = ui.problems.children.map(item => item.textContent);
    expectAll
      .equal(items.length, 51)
      .equal(items[0], '第 1 行：括号没有闭合，未闭合的部分按歌词处理。')
      .equal(items[50], '另有 30 处没有列出。');
    assert.match(ui.details.textContent, /^需要留意的行（80）/);
  })
  .from(
    'far over the event limit, the count is still right and the file is not written out to measure',
    () => setup({ song: {} }),
    ui => {
      // no duration yet: nothing is cut at the song's end
      let serialized = 0;
      const serialize = lib.editor.serialize;
      lib.editor.serialize = chart => {
        serialized += 1;
        return serialize(chart);
      };
      try {
        ui.opener.dispatch('click');
        assert.equal(
          ui.type(new Array(500).fill('（MIX）×16').join('\n')).summary.textContent,
          '可导入 8000 条，但这份应援最多还能加 2000 条（上限 2000 条）。请删减后再导入。'
        );
        expectAll.equal(ui.apply.disabled, true).equal(serialized, 0);
      } finally {
        lib.editor.serialize = serialize;
      }
    }
  )
  .from('a repeated MIX is imported once per repeat', openDialog, ui => {
    assert.equal(ui.type('（MIX）×2').apply.textContent, '导入 2 条');
    assert.deepEqual(
      ui.importTable()[0].list.map(event => [event.kind, event.start, event.end]),
      [
        ['mix', 0, 4],
        ['mix', 4, 8],
      ]
    );
  })
  .from(
    'Esc after "加载歌词…" still gives the focus back, and the problem list keeps the reader\'s choice',
    openDialog,
    ui => {
      ui.lyricsButton.dispatch('click');
      ui.opener.dispatch('click');
      ui.dialog.open = false;
      ui.dialog.dispatch('close');
      assert.equal(ui.back.focused, 1, 'Restore focus on Escape even with a stale dialog return value');
      const folded = opened({ lyrics: { lines: [cue.line(10, 'あかいそら')] } }).type('ないしょ（オイ！）');
      assert.equal(folded.details.open, false);
      folded.details.open = true;
      assert.equal(folded.type('ないしょ（オイ！）\nないしょ（ハイ！）').details.open, true);
    }
  )
  .from(
    'nothing to import, too many events, or cancel never call onImport',
    () => opened({ events: new Array(1999).fill({}) }),
    ui => {
      expectAll.match(ui.type('ただのうた').summary.textContent, /没有识别到应援内容/).equal(ui.apply.disabled, true);
      expectAll
        .equal(
          ui.type('あ（ハイ）\nい（ハイ）').summary.textContent,
          '可导入 2 条，但这份应援最多还能加 1 条（上限 2000 条）。请删减后再导入。'
        )
        .equal(ui.apply.disabled, true);
      ui.importTable();
      ui.cancel.dispatch('click');
      expectAll.equal(ui.dialog.open, false).equal(ui.imported.length, 0);
      assert.equal(
        opened({ events: new Array(2000).fill({}) }).type('あ（ハイ）').summary.textContent,
        '这份应援已经有 2000 条，不能再加了。请先删掉一些已有条目。'
      );
    }
  )
  .from(
    'the editor page and app.js hook the dialog up with one menu item and one call',
    () => editorAsset('page.html'),
    page => {
      const app = editorAppSource();
      assert.match(
        page,
        /<button type="button" id="open-calltable" data-edit-only>\{\{t:editor\.calltable\.open\}\}<\/button>/
      );
      expectAll
        .match(app, /import \{ setupCalltableDialog \} from '\/editor\/calltable-dialog\.js';/)
        .equal(app.match(/setupCalltableDialog\(/g).length, 1);
      assert.match(
        app,
        /watcher\.observe\(calltable\.dialog, \{ attributes: true, attributeFilter: \['open'\] \}\);/,
        'Observe dialog visibility'
      );
    }
  );
