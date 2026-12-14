'use strict'; // Compare both literal messages and the labels selected at runtime with the Chinese catalog.
const { cue, suite, checkEach, assert, expectAll, repoText, catalogMessages } = require('./helpers.cjs'),
  I = require('../lib/i18n'),
  E = require('../lib/editor');
const source = repoText('lib/editor.js'),
  catalog = catalogMessages('zh-Hans', 'editor');
const phrases = [...source.matchAll(/say\('(editor\.[^']+)', '([^']*)'/g)].map(([, key, text]) => [key, text]);
const labels = require('../lib/cheer').KINDS.map(kind => [E.eventLabelKey(kind), E.eventLabel(kind)]);
labels.push([E.eventLabelKey('echo'), E.eventTitle({ kind: 'call', echo: true })]);
const tables = {
  SOURCE: [E.SOURCE_TITLES, 'editor.share.source.'],
  PERMISSION: [E.PERMISSION_TITLES, 'editor.share.permission.'],
};
suite
  .test('every phrase of lib/editor.js has its key, with the same Chinese', () => {
    assert.ok(phrases.length >= 20, `found ${phrases.length}`);
    checkEach(
      [...phrases, ...labels],
      ([key, zh]) => catalog[key],
      (entry, [key, zh]) => {
        assert.ok(entry !== undefined, `editor.json lacks ${key}`);
        assert.equal(typeof entry === 'string' ? entry : entry.other, zh, key);
      }
    );
    const camel = name => name.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
    for (const [table, prefix] of Object.values(tables))
      for (const [kind, zh] of Object.entries(table)) assert.equal(catalog[prefix + camel(kind)], zh, kind);
  })
  .test('with the Chinese catalog the words are as before; another language reaches each phrase', () => {
    const members = [
      { id: 'a', name: '合成甲' },
      { id: 'b', name: '合成乙' },
    ];
    const band = {
      singers: [{ name: '合成甲' }],
      current: [{ label: 'MIX', text: 'Go!' }],
      upcoming: { title: 'Call', text: 'Hey!' },
      imminent: true,
      showsUpcomingText: true,
    };
    const tap = { grid: { bpm: 120 }, snapped: 3, steps: [1, 2, 3, 4], filled: 1, unsnapped: 1, dropped: 2 };
    const chart = {
      song: { title: '合成之歌', artist: '合成组合' },
      credits: {
        authors: [{ name: '合成者' }],
        permission: 'public-only',
        sources: [{ kind: 'video', title: '某视频', url: 'https://example.com/v', retrieved: '2026-01-01' }],
        note: '合成说明',
      },
    };
    const read = () => [
      E.memberPosition(members, 'b'),
      E.accessibilityLabel(band),
      E.tapSummary(tap),
      E.shareNote(chart),
      E.eventLabel('part'),
      E.eventTitle(cue.echo(0, 1), null, null),
      E.eventTitle(cue.note(0, 1, '举起来'), null, null),
    ];
    const before = read();
    assert.equal(before[1], '演唱：合成甲。MIX：Go!。Call 即将开始：Hey!');
    try {
      E.useWords(I.translator({ locale: 'zh-Hans', messages: catalog, strict: true }));
      assert.deepEqual(read(), before);
      const all = Object.fromEntries(
        Object.keys(catalog)
          .filter(key => key.startsWith('editor.'))
          .map(key => [key, typeof catalog[key] === 'string' ? `«${catalog[key]}»` : catalog[key]])
      );
      E.useWords(I.translator({ locale: 'en', messages: all }));
      const other = read();
      for (let i = 0; i < other.length; i++) assert.notEqual(other[i], before[i], `phrase ${i} stayed Chinese`);
      assert.match(other[0], /^«合成乙，第 2 位，共 2 位»$/);
    } finally {
      E.useWords(null);
    }
    assert.deepEqual(read(), before);
  })
  .test('the Chinese default keeps literal braces as i18n does', () =>
    expectAll
      .equal(E.useWords(null), undefined)
      .equal(E.memberPosition([{ id: 'a', name: '{{x}}' }], 'a'), '{{x}}，第 1 位，共 1 位')
  );
