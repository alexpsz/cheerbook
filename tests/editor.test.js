'use strict'; // Shared editor, tapping and sharing cases, file export and the browser bundle.
const {
  cue,
  suite,
  checkEach,
  assert,
  expectAll,
  eventCountAtSize,
  ROOT,
  filesAt,
  repoText,
  readSample,
  vm,
} = require('./helpers.cjs');
const cheer = require('../lib/cheer'),
  suggest = require('../lib/suggest'),
  editorModule = require('../lib/editor'),
  { CheerEditor, UNDO_LIMIT } = require('../lib/editor-model');
const library = require('../spec/mix-library.json');
const {
  newChart,
  calibrationReaction,
  wordTaps,
  wordTapLeadIn,
  wordTapPrompt,
  copyLocalDraft,
  serialize,
  validateChart,
  reviewForSharing,
  shareNote,
  shareOrigin,
  prepareForSharing,
  saveShareCredits,
  eventTitle,
  legibleColor,
  contrastOnBlack,
  bandItems,
  accessibilityLabel,
  normalizedColor,
  localSave,
  wordTappable,
  tKeyAction,
  wordTapWords,
  edgeSteps,
  memberKeyIndex,
  memberPosition,
  memberHint,
  sourceFormRows,
  editSourceRows,
  followSourceRows,
  savedFormRows,
  shareFormRows,
} = editorModule;
const { sharingOf } = cheer,
  shareOutcome = (...args) => reviewForSharing(...args).outcome;
const songQuery = { id: 'local:1', title: 'Synthetic Anthem', artist: 'Fixture Unit', album: 'QA', duration: 200 };
const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);
const assertClean = chart => assert.deepEqual(validateChart(chart), { valid: true, errors: [], warnings: [] });
const emptyChart = () => newChart(songQuery, 'Fixture Maker'),
  makeEmptyEditor = () => new CheerEditor(emptyChart());
function editorWithMembers() {
  const editor = makeEmptyEditor();
  editor.addMember('Alpha', '#E4007F');
  editor.addMember('Beta', '#00A0E9');
  return editor;
}
/** Stands in for lib/lyrics.js's `lyricIssues`: an event whose text holds a whole lyric line. */
const lyricIssues = (chart, lyrics) =>
  chart.events.flatMap((event, i) =>
    typeof event.text === 'string' && lyrics.some(line => line.trim() && event.text.includes(line))
      ? [{ code: 'lyricOverlap', path: `events[${i}].text` }]
      : []
  );
const share = (chart, lyrics, confirmed = false) => shareOutcome(chart, lyrics, confirmed, { lyricIssues });
// Editing
suite.test('parseDuration reads clocks and seconds to the nearest millisecond', () => {
  for (const [input, seconds] of [
    ['3:45', 225],
    [' 03：45.5 ', 225.5],
    ['1：02:03', 3723],
    ['225', 225],
    ['225.5', 225.5],
    ['0.0005', 0.001],
    ['1.0005', 1.001],
    ['00:59.9999', 60],
    ['1:59:59.999', 7199.999],
    ['2:00:00', 7200],
    ['120:00', 7200],
    ['7200.0004', 7200],
  ])
    assert.equal(editorModule.parseDuration(input), seconds, input);
  for (const input of [
    null,
    undefined,
    225,
    {},
    '',
    ' \t',
    '0',
    '0.0004',
    '-1',
    '+1',
    '.5',
    '5.',
    '3:60',
    '0:60:00',
    '0:00:60.1',
    '0.1:01',
    '0:01.5:00',
    '1::3',
    '1:2:3:4',
    ':1',
    '1:',
    '1: 20',
    '2e2',
    'Infinity',
    '1秒',
    '2:00:00.001',
    '7200.0005',
  ])
    assert.equal(editorModule.parseDuration(input), null, String(input));
});
function hold(editor, key, start, end) {
  editor.press(key, start);
  return cue.at(editor, editor.release(key, end));
}
const afterUndo = editor => {
  editor.undo();
  return editor.chart;
};
suite
  .from('place applies offset without compensation and undoes one event', editorWithMembers, editor => {
    editor.edit(chart => {
      chart.offset = 1.25;
    });
    editor.compensation = 0.45;
    assert.equal(editor.place('part', 12, 15, { member: 'm2', echo: true }), 0);
    const before = editor.chart;
    assert.deepEqual(before.events, [{ start: 13.25, end: 16.25, kind: 'part', members: ['m2'] }]);
    assert.equal(editor.place('mix', 4, 6, { member: 'm1', echo: true }), 1);
    expectAll
      .deepEqual(editor.chart.events[1], { start: 5.25, end: 7.25, kind: 'mix', members: ['m1'] })
      .deepEqual(afterUndo(editor), before);
    editor.redo();
    assert.equal(editor.chart.events.length, 2);
  })
  .from('place selects members, echo and default spans by kind', editorWithMembers, editor => {
    editor.edit(chart => {
      chart.offset = -2;
    });
    const placed = (...args) => cue.at(editor, editor.place(...args));
    assert.deepEqual(placed('mix', 1, 0, { member: 'unknown' }), { kind: 'mix', start: 0, end: 4 });
    assert.deepEqual(placed('mix', 1, 3), { kind: 'mix', start: 0, end: 1 });
    assert.deepEqual(placed('part', 5, NaN, { member: 'm2' }), { kind: 'part', start: 3, end: 5, members: ['m2'] });
    assert.deepEqual(placed('call', 5, Infinity, { echo: true, member: 'm1' }), {
      kind: 'call',
      start: 3,
      end: 4,
      echo: true,
    });
    assert.deepEqual(placed('call', 5, 5.049, { echo: 1 }), { kind: 'call', start: 3, end: 4 });
    assert.deepEqual(placed('note', 5, undefined, { echo: true, member: 'm1' }), { kind: 'note', start: 3, end: 4 });
    assert.deepEqual(placed('note', 5, 5.05), { kind: 'note', start: 3, end: 3.05 });
    editor.edit(chart => {
      chart.offset = 0.1;
    });
    close(placed('note', 0.3, 0.35).end, 0.45);
    close(placed('note', 0.3, 0.3499999).end, 1.4);
  })
  .from('place caps the end and rejects invalid spans without an edit', makeEmptyEditor, editor => {
    expectAll
      .equal(editor.place('mix', 204.95, 210), 0)
      .equal(editor.chart.events[0].end, 205)
      .equal(editor.place('mix', 204, '204.5'), 1);
    assert.equal(editor.chart.events[1].end, 205);
    const before = afterUndo(editor);
    for (const args of [
      ['mix', 204.951, 210],
      ['note', 205],
      ['note', 206],
      ['bad', 0, 1],
      ['part', 0, 1],
      ['part', 0, 1, { member: 'unknown' }],
      ...[NaN, Infinity, -Infinity, '1', null].map(start => ['mix', start, 4]),
    ])
      expectAll
        .equal(editor.place(...args), null)
        .equal(editor.chart, before)
        .equal(editor.canRedo, true);
  })
  .from('holding a key records a span with reaction compensation', editorWithMembers, editor => {
    expectAll
      .deepEqual(
        editor.chart.members.map(member => member.id),
        ['m1', 'm2']
      )
      .equal(editor.currentMember, 'm1');
    const pressed = editor.press({ member: 1 }, 10.15);
    const repeated = editor.press({ member: 1 }, 10.5); // Key repeat is not a new span.
    const both = editor.press('mix', 11.15); // Two keys at once record overlapping spans.
    assert.ok(pressed && !repeated && both);
    const mix = editor.release('mix', 14.15),
      part = editor.release({ member: 1 }, 20.15);
    assert.deepEqual(editor.chart.events[mix], { start: 11, end: 14, kind: 'mix', members: ['m2'] });
    assert.deepEqual(editor.chart.events[part], { start: 10, end: 20, kind: 'part', members: ['m2'] });
    assert.deepEqual(cue.span(hold(editor, 'call', 30.15, 30.2)), [30, 31], 'Use the default length for a tap');
    expectAll.equal(editor.press({ member: 5 }, 1), false).equal(editor.release({ member: 5 }, 2), null);
    editor.press('note', 40);
    editor.cancelRecordings();
    expectAll.equal(editor.release('note', 41), null).equal(editor.recordings.size, 0);
    editor.compensation = 0;
    assert.equal(
      hold(editor, 'call', 0, editorModule.MINIMUM_HOLD).end,
      editorModule.MINIMUM_HOLD,
      'A hold exactly at the threshold is not a tap'
    );
  })
  .from(
    'retaining a singer through a reorder does not keep the MIX key of the same name',
    editorWithMembers,
    editor => {
      editor.edit(chart => {
        chart.members[1].id = 'mix';
      });
      editor.press({ member: 1 }, 3.15);
      editor.press('mix', 4);
      editor.edit(chart => {
        chart.members.reverse();
      });
      editor.cancelRecordings([{ member: 'mix' }]);
      assert.deepEqual([...editor.recordings], [['member:0', 3]]);
    }
  )
  .from('a member key may name the member by id', editorWithMembers, editor => {
    assert.ok(editor.press({ member: 'm2' }, 5));
    assert.deepEqual([...editor.recordings.keys()], ['member:1']);
    assert.equal(editor.press({ member: 1 }, 6), false); // The same key, held.
    expectAll
      .deepEqual(cue.at(editor, editor.release({ member: 'm2' }, 8)).members, ['m2'])
      .equal(editor.press({ member: 'nobody' }, 9), false);
  })
  .rows(
    'reordering keeps held IDs and numeric slots distinct',
    () => [
      ['m2', 'm2'],
      [1, 'm1'],
    ],
    ([member, expected]) => {
      const editor = editorWithMembers(),
        key = { member };
      editor.press(key, 3);
      editor.edit(chart => {
        chart.members.reverse();
      });
      assert.deepEqual(cue.at(editor, editor.release(key, 4))?.members, [expected]);
    }
  )
  .from('editor times follow the file offset and stay in the song', editorWithMembers, editor => {
    editor.edit(chart => {
      chart.offset = 1;
    });
    close(editor.fileTime(10), 10.85);
    editor.compensation = 0;
    expectAll.equal(editor.fileTime(-3), 0).equal(editor.fileTime(Number.NaN), 1);
    assert.equal(hold(editor, 'mix', 203, 203.1).end, 205, 'Cap a tap at five seconds past the song end');
  })
  .from('undo, redo and edits', editorWithMembers, editor => {
    hold(editor, { member: 0 }, 5, 9);
    hold(editor, 'call', 6, 7);
    editor.edit(chart => {
      chart.events[1].text = 'Hey!';
    });
    editor.shift(1, { start: -0.05, end: 0.05 });
    close(editor.chart.events[1].start, 5.8);
    close(editor.chart.events[1].end, 6.9);
    assert.equal(editor.shift(1, { start: 2 }), false); // Would cross the end; refused without an undo step.
    close(editor.chart.events[1].start, 5.8);
    assert.equal(afterUndo(editor).events[1].text, 'Hey!');
    close(editor.chart.events[1].start, 5.85);
    expectAll.equal(afterUndo(editor).events[1].text, undefined).ok(editor.canRedo);
    editor.redo();
    editor.redo();
    close(editor.chart.events[1].start, 5.8);
    assert.ok(!editor.canRedo);
    editor.removeMember('m1');
    expectAll
      .deepEqual(
        editor.chart.events.map(event => event.kind),
        ['call']
      )
      .equal(editor.currentMember, 'm2');
    editor.removeEvent(0);
    expectAll.deepEqual(editor.chart.events, []).equal(afterUndo(editor).events.length, 1);
    for (let n = 0; n <= UNDO_LIMIT; n++)
      editor.edit(chart => {
        chart.song.title = String(n);
      });
    for (let i = 0; i < UNDO_LIMIT; i++) assert.equal(editor.undo(), true);
    expectAll
      .equal(editor.chart.song.title, '0', 'The last full undo window is available')
      .equal(editor.canUndo, false);
  })
  .from('the chart is read-only outside edits, and edits may return a new chart', emptyChart, source => {
    const editor = new CheerEditor(source);
    source.song.title = 'Changed outside';
    assert.equal(editor.chart.song.title, 'Synthetic Anthem'); // The editor keeps its own copy.
    assert.throws(() => {
      editor.chart.events.push({});
    }, TypeError);
    expectAll
      .equal(
        editor.edit(chart => ({ ...chart, offset: 2 })),
        true
      )
      .equal(editor.chart.offset, 2);
    assert.equal(
      editor.edit(() => {}),
      false
    ); // No change, no undo step.
    expectAll
      .equal(editor.apply({ ...editor.chart, offset: 2 }), false)
      .equal(afterUndo(editor).offset, 0)
      .ok(!editor.canUndo);
    const readings = Object.freeze({ kana: ['え'] });
    editor.edit(chart => {
      chart.events.push(cue.mix(0, 1, '声', { readings }));
    });
    readings.kana.push('outside');
    assert.deepEqual(editor.chart.events[0].readings.kana, ['え']);
    assert.throws(() => editor.chart.events[0].readings.kana.push('outside'), TypeError);
    const replacement = { ...editor.chart.events[0], text: '新', steps: [0] };
    editor.replaceEvent(0, replacement);
    replacement.steps[0] = 1;
    expectAll.deepEqual(editor.chart.events[0].steps, [0]).equal(editor.appendEvents([]), null);
  })
  .from('a new chart is the listener’s own work', emptyChart, chart => {
    assert.deepEqual(chart.song, { title: 'Synthetic Anthem', artist: 'Fixture Unit', duration: 200, album: 'QA' });
    expectAll
      .equal(chart.credits.permission, 'original')
      .deepEqual(chart.credits.sources, [{ kind: 'self' }])
      .equal(sharingOf(chart.credits), 'shareable');
    assertClean(newChart(songQuery, ''));
    assert.deepEqual(newChart(songQuery, '  ').credits.authors, [], 'Only sharing requires a name');
    assert.ok(
      validateChart(newChart(songQuery, ''), { sharing: true }).errors.some(
        found => found.code === 'authorMissing' && found.path === 'credits.authors'
      )
    );
    assert.equal(newChart(songQuery, '', { generator: 'Other tool' }).generator, 'Other tool');
  })
  .from(
    'calibration takes the median lag',
    () => Array.from({ length: 10 }, (_, i) => i * 0.8),
    pulses => {
      const taps = [0.18, 0.95, 1.79, 2.6, 3.4, 9.0]; // The last tap matches no pulse.
      close(calibrationReaction(taps, pulses), 0.19);
      assert.equal(calibrationReaction([0.2, 1.0, 1.8], pulses), null);
      close(calibrationReaction([0.38, 1.18, 1.98, 2.78], pulses), 0.38);
      assert.equal(calibrationReaction([0.7, 1.5, 2.3, 3.1], pulses), 0); // Early taps clamp to 0.
    }
  );
suite
  .from('sharing follows the permission and the lyrics', editorWithMembers, editor => {
    hold(editor, 'call', 6, 7);
    editor.edit(chart => {
      chart.events[0].text = '合成的歌词第一行';
    });
    const lyrics = ['合成的歌词第一行'];
    assert.deepEqual(share(editor.chart, lyrics), {
      kind: 'blocked',
      issues: [{ code: 'lyricOverlap', path: 'events[0].text' }],
    });
    editor.edit(chart => {
      chart.events[0].text = 'Hey!';
    });
    const file = share(editor.chart, lyrics);
    expectAll.equal(file.kind, 'file').deepEqual(cheer.parse(Buffer.from(file.text)).chart, editor.chart);
    editor.edit(chart => {
      chart.credits.permission = 'public-only';
      chart.credits.sources = [
        { kind: 'video', title: 'Synthetic clip', url: 'https://example.com/v', retrieved: '2026-10-18' },
      ];
    });
    const note = share(editor.chart, lyrics);
    expectAll
      .equal(note.kind, 'noteOnly')
      .ok(note.note.includes('视频 · Synthetic clip · https://example.com/v · 获取于 2026-10-18'));
    assert.ok(note.note.includes('授权：仅公开可见') && !note.note.includes('Hey!'));
    assert.equal(note.note, shareNote(editor.chart));
    const broken = { ...editor.chart, credits: { ...editor.chart.credits, authors: [] } };
    assert.deepEqual(share(broken, []), {
      kind: 'blocked',
      issues: [{ code: 'authorMissing', path: 'credits.authors' }],
    });
  })
  .from('the share note lists the song, authors, permission and other sources', emptyChart, chart => {
    chart.credits = {
      authors: [{ name: '甲' }, { name: '乙' }],
      sources: [{ kind: 'self' }, { kind: 'call-sheet', url: 'https://example.com/c' }],
      permission: 'unknown',
      note: '合成说明',
    };
    assert.equal(
      shareNote(chart),
      [
        '映场应援 · 来源说明',
        '歌曲：Synthetic Anthem — Fixture Unit',
        '作者：甲、乙',
        '授权：未标明（应援数据只在制作者本机使用，此处只附来源）',
        '来源：',
        '- 粉丝 call 表 · https://example.com/c',
        '说明：合成说明',
        '',
      ].join('\n')
    );
  })
  .from('typing into one field undoes as one step', editorWithMembers, editor => {
    const rename = (i, name) =>
      editor.edit(
        chart => {
          chart.members[i].name = name;
        },
        'members[' + i + '].name'
      );
    for (const name of ['A', 'Al', 'Ali']) rename(0, name);
    rename(1, 'B');
    const undoNames = () => afterUndo(editor).members.map(member => member.name);
    expectAll.deepEqual(undoNames(), ['Ali', 'Beta']).deepEqual(undoNames(), ['Alpha', 'Beta']);
    rename(1, 'C');
    assert.deepEqual(undoNames(), ['Alpha', 'Beta'], 'Typing into the same field after undo is a new edit');
  })
  .from('the editor knows unsaved work', makeEmptyEditor, editor => {
    assert.ok(!editor.hasUnsavedChanges);
    const add = () => editor.addMember('Alpha', '#E4007F');
    add();
    assert.ok(editor.hasUnsavedChanges);
    editor.markSaved();
    assert.ok(!editor.hasUnsavedChanges);
    editor.undo();
    assert.ok(editor.hasUnsavedChanges);
    add();
    assert.equal(editor.hasUnsavedChanges, false, 'Typing the saved values again is clean');
    assert.equal(editor.canRedo, false, 'Editing after undo starts a new history');
  })
  .from('unchecked lyrics need confirmation to share', editorWithMembers, editor => {
    hold(editor, 'call', 6, 7);
    editor.edit(chart => {
      chart.events[0].text = 'Hey!';
    });
    expectAll
      .deepEqual(share(editor.chart, []), { kind: 'unchecked' })
      .deepEqual(share(editor.chart, ['', '  ']), { kind: 'unchecked' });
    assert.equal(share(editor.chart, [], true).kind, 'file');
    const partsOnly = editorWithMembers();
    hold(partsOnly, { member: 0 }, 1, 5);
    assert.equal(share(partsOnly.chart, []).kind, 'file', 'A parts-only file has no chant text to check');
  });
// Sharing
function tappedChart() {
  const chart = newChart(songQuery, '');
  chart.members = [cue.member('m1', 'Alpha', '#E4007F')];
  chart.events = [cue.part(10, 20, ['m1']), cue.call(12, 13, 'Hey!')];
  return chart;
}
suite
  .test('local copies need no name, but shared files do', () => {
    assertClean(tappedChart());
    assert.deepEqual(validateChart(tappedChart(), { sharing: true }).errors, [
      { code: 'authorMissing', path: 'credits.authors' },
    ]);
  })
  .from(
    'the share choice derives the permission',
    () => prepareForSharing(tappedChart(), '  灯海小队 ', { kind: 'selfMade' }),
    own => {
      assert.deepEqual(own.credits.authors, [{ name: '灯海小队' }]);
      expectAll
        .equal(own.credits.permission, 'original')
        .equal(sharingOf(own.credits), 'shareable')
        .equal(share(own, ['合成的歌词第一行']).kind, 'file');

      const link = 'https://example.com/clip',
        agreed = prepareForSharing(tappedChart(), '灯海小队', { kind: 'referenced', link, consented: true });
      expectAll
        .equal(agreed.credits.permission, 'consented')
        .deepEqual(agreed.credits.sources, [{ kind: 'other', url: link }]);
      assert.equal(sharingOf(agreed.credits), 'shareable');
      const unsure = prepareForSharing(tappedChart(), '灯海小队', { kind: 'referenced', link, consented: false });
      expectAll.equal(unsure.credits.permission, 'public-only').equal(sharingOf(unsure.credits), 'localOnly');
      const note = share(unsure, ['合成的歌词第一行']);
      expectAll.equal(note.kind, 'noteOnly').ok(note.note.includes(link) && !note.note.includes('Hey!'));
      // No name, no share.
      assert.deepEqual(share(prepareForSharing(tappedChart(), ' ', { kind: 'selfMade' }), ['x']), {
        kind: 'blocked',
        issues: [{ code: 'authorMissing', path: 'credits.authors' }],
      });
      const licensed = tappedChart(); // An open licence stays when its author agreed; the step reads its own answers back.
      licensed.credits = {
        authors: [{ name: 'A' }],
        sources: [{ kind: 'video', url: 'https://example.com/v' }],
        permission: 'open-license',
        license: 'CC-BY-4.0',
      };
      assert.deepEqual(shareOrigin(licensed.credits), {
        kind: 'referenced',
        link: 'https://example.com/v',
        consented: true,
      });
      const kept = prepareForSharing(licensed, 'A', shareOrigin(licensed.credits));
      expectAll
        .equal(kept.credits.permission, 'open-license')
        .deepEqual(kept.credits.sources, licensed.credits.sources);
      assert.deepEqual(shareOrigin(tappedChart().credits), { kind: 'selfMade' });
      assert.deepEqual(shareOrigin(unsure.credits), { kind: 'referenced', link, consented: false });
      assert.deepEqual(licensed.credits.authors, [{ name: 'A' }], 'Preparing a share must preserve the original chart');
    }
  )
  .from(
    'a personal edition keeps its full credits, canonicalizes a BV number and reopens from the local file',
    tappedChart,
    base => {
      const authors = [{ name: '甲', url: 'https://example.com/a' }, { name: '乙' }];
      const reference = {
        kind: 'video',
        title: '合成现场',
        url: 'https://example.com/concert',
        retrieved: '2026-10-18',
      };
      base.credits = { authors, sources: [reference], permission: 'public-only' };
      const editor = new CheerEditor(base);
      const bv = 'BV1abc123DEF',
        canonical = 'https://www.bilibili.com/video/' + bv + '/';
      const prepare = links => prepareForSharing(editor.chart, '替换作者', { kind: 'selfMade', referenceLinks: links });
      assert.equal(saveShareCredits(editor, prepare([reference.url, bv, canonical])), true);
      const reopened = new CheerEditor(cheer.parse(new TextEncoder().encode(serialize(editor.chart))).chart);
      expectAll
        .deepEqual(shareOrigin(reopened.chart.credits), { kind: 'selfMade' })
        .deepEqual(reopened.chart.credits.authors, authors);
      expectAll
        .deepEqual(reopened.chart.credits.references, [reference, { kind: 'other', url: canonical }])
        .deepEqual(reopened.chart.events, base.events);
      const before = editor.chart;
      assert.equal(saveShareCredits(editor, prepare(['BV1abc'])), false);
      assert.strictEqual(editor.chart, before);
      expectAll.equal(saveShareCredits(editor, prepare([])), true).equal(editor.chart.credits.references, undefined);
    }
  )
  .from('draft repost edits retain source details, other authors and existing licence', tappedChart, chart => {
    const authors = [{ name: '甲' }, { name: '乙', url: 'https://example.com/b' }];
    const sources = [
      { kind: 'official', title: '线下说明' },
      { kind: 'video', title: '参考现场', url: 'https://example.com/a' },
      { kind: 'call-sheet', title: '现场记录', url: 'https://example.com/b' },
    ];
    chart.credits = {
      authors,
      sources,
      references: [{ kind: 'video', title: '参考资料' }],
      permission: 'open-license',
      license: 'CC-BY-4.0',
    };
    const editor = new CheerEditor(chart);
    assert.deepEqual(prepareForSharing(editor.chart, '甲、乙', shareOrigin(chart.credits)).credits, chart.credits);
    const corrected = prepareForSharing(editor.chart, '甲、乙', {
      kind: 'referenced',
      link: 'https://example.com/fixed',
      consented: true,
    });
    assert.deepEqual(corrected.credits.sources[0], { ...sources[1], url: 'https://example.com/fixed' });
    const revised = prepareForSharing(editor.chart, '甲、乙', {
      kind: 'referenced',
      link: sources[2].url,
      consented: true,
    });
    expectAll.equal(saveShareCredits(editor, revised), true).equal(editor.chart.credits.permission, 'open-license');
    expectAll
      .equal(editor.chart.credits.license, chart.credits.license)
      .deepEqual(editor.chart.credits.authors, authors);
    expectAll
      .deepEqual(editor.chart.credits.sources, [sources[2], sources[0]])
      .deepEqual(editor.chart.credits.references, chart.credits.references);
    const published = new CheerEditor({ ...chart, submittedBy: { name: '投稿者' } });
    assert.deepEqual(
      prepareForSharing(published.chart, '甲', { kind: 'selfMade', referenceLinks: [] }),
      published.chart
    );
    expectAll.equal(saveShareCredits(published, revised), false).deepEqual(published.chart.credits, chart.credits);
  })
  .test(
    'the share step can swap the overlap check; whether lyrics can be compared always comes from lib/lyrics.js',
    () => {
      let calls = 0;
      const counting = (chart, lyrics) => {
        calls++;
        return lyricIssues(chart, lyrics);
      };
      assert.equal(shareOutcome(tappedChart(), ['合成的歌词第一行'], false, { lyricIssues: counting }).kind, 'blocked'); // No author: not compared.
      assert.equal(calls, 0);
      const named = prepareForSharing(tappedChart(), 'A', { kind: 'selfMade' });
      expectAll
        .equal(shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues: counting }).kind, 'file')
        .equal(calls, 1);
      // Only overlaps block; other issues from the comparison are left to lib/lyrics.js's `lyricsUnchecked`.
      assert.equal(
        shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues: () => [{ code: 'lyricsUnchecked', path: '' }] })
          .kind,
        'file'
      );
    }
  )
  .test('a niconico entry the reader would skip opens, but blocks sharing, named by its video', () => {
    const named = prepareForSharing(tappedChart(), 'A', { kind: 'selfMade' });
    named.videos = [cue.youtube('Synth0Video', 2), { platform: 'niconico', id: 'sm9', page: 2 }, cue.niconico('sm0')];
    assert.equal(
      validateChart(named).valid,
      true,
      'A platform rule added in v1 must still allow local validation of the restored draft'
    );
    const outcome = shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues });
    assert.equal(outcome.kind, 'blocked');
    assert.deepEqual(outcome.issues, [
      { code: 'unusableVideo', path: 'videos[1]', detail: 'videoPage' },
      { code: 'unusableVideo', path: 'videos[2]', detail: 'videoID' },
    ]);
    assert.equal(
      require('../lib/messages').issueMessage(outcome.issues[1]),
      '第 3 个对时视频：这个视频条目不能用：编号不对，niconico 是 sm、so 或 nm 后接 1 到 12 位数字、首位不是 0（如 sm9）。已跳过这个视频，时间轴照常打开；改正后重新附带这个视频，或者删掉它。'
    );
    named.videos = [named.videos[0], cue.niconico('sm9')];
    assert.equal(
      shareOutcome(named, ['合成的歌词第一行'], false, { lyricIssues }).kind,
      'file',
      'The corrected draft can be shared'
    );
  })
  .from(
    'a public-only draft with an unusable video can still download its source note',
    () =>
      prepareForSharing(tappedChart(), '合成作者', {
        kind: 'referenced',
        link: 'https://example.com/source',
        consented: false,
      }),
    chart => {
      const expected = shareOutcome(chart);
      assert.equal(expected.kind, 'noteOnly');
      chart.videos = [{ platform: 'niconico', id: 'sm9', page: 2 }];
      assert.deepEqual(shareOutcome(chart), expected);
      chart.credits.note = '这是一段用来回归测试的合成歌词';
      assert.equal(shareOutcome(chart, [chart.credits.note]).issues[0].code, 'lyricOverlap');
      chart.credits.authors = [];
      assert.equal(shareOutcome(chart).issues[0].code, 'authorMissing');
    }
  );
// Word taps
const tapGrid = suggest.makeGrid(0.5, 0, 'taps'); // 120 BPM.
const truth = Array.from({ length: 8 }, (_, i) => 194 + 0.5 * i); // One word a beat.
const jitter = [0.03, -0.04, 0.02, 0, -0.03, 0.04, -0.02, 0.01];
const late = 0.15; // The listener's reaction time.
const presses = (times = truth) => times.map((time, i) => time + late + jitter[i % 8]),
  steps = truth.map(time => time - 194);
const synthetic = (events, offset = 0) => cue.timeline(cue.song(240), events, { offset });
const tappingEditor = (start, end, offset, ...more) =>
  new CheerEditor(synthetic([cue.mix(start, end, 'A！B！C！D！E！F！G！H！'), ...more], offset), {
    compensation: late,
  });
suite
  .from(
    'word taps snap back to the beat',
    () => wordTaps(presses(), 8, late, tapGrid, null),
    result => {
      expectAll
        .equal(result.start, 194)
        .deepEqual(result.steps, steps)
        .deepEqual([result.snapped, result.unsnapped, result.filled, result.dropped], [8, 0, 0, 0]);
      assert.equal(result.end, 198); // The last word plus one average step.
      expectAll.equal(result.summary, '已对齐 8 个词到节拍（BPM 120）').equal(result.gridFromPresses, false);
    }
  )
  .from(
    'word taps find the tempo on their own',
    () => wordTaps(presses(), 8, late, null, null),
    result => {
      assert.ok(result.gridFromPresses && Math.abs(result.grid.bpm - 120) < 1.5);
      expectAll.equal(result.snapped, 8).ok(result.steps.every((step, i) => Math.abs(step - steps[i]) < 0.03));
      const two = wordTaps([10.15, 10.65], 2, late, null, null);
      expectAll.equal(two.grid, null, 'Two taps must leave the grid unset').equal(two.summary, '已记录 2 个词');
    }
  )
  .from(
    'word taps leave a stray press where it was',
    () => presses(),
    stray => {
      stray[3] += 0.2; // 0.2 s off a 0.5 s beat, more than a quarter beat.
      const result = wordTaps(stray, 8, late, tapGrid, null);
      assert.deepEqual([result.snapped, result.unsnapped], [7, 1]);
      close(result.steps[3], 1.5 + 0.2);
      assert.ok(result.summary.includes('1 个词偏离较大，未吸附'));
    }
  )
  .from(
    'word taps handle too many or too few presses',
    () => wordTaps(presses([...truth, 198, 198.5]), 8, late, tapGrid, null),
    more => {
      expectAll.equal(more.steps.length, 8).equal(more.dropped, 2).ok(more.summary.includes('多按的 2 下已忽略'));
      const fewer = wordTaps(presses().slice(0, 5), 8, late, tapGrid, null);
      assert.equal(fewer.filled, 3);
      assert.deepEqual(fewer.steps, steps); // The rest at the average step.
      assert.ok(fewer.summary.includes('少按了 3 下'));
      expectAll
        .equal(wordTaps([], 8, late, tapGrid, null), null)
        .equal(wordTaps(presses(), 0, late, tapGrid, null), null);
    }
  )
  .from(
    'word taps never run into the next line',
    () => wordTaps(presses(), 8, late, tapGrid, 197.75),
    result => {
      expectAll.equal(result.end, 197.75).equal(result.steps.at(-1), 3.5);
      const raw = wordTaps(presses(), 8, 0, tapGrid, null);
      assert.ok(raw.snapped < 8 || raw.start !== 194, 'Without compensation these words miss the intended alignment');
    }
  )
  .from(
    'word taps are one undo step',
    () => tappingEditor(193, 210, 0.5),
    editor => {
      const lyricSpans = [
        { start: 186, end: 193.5, estimated: false },
        { start: 203, end: 207, estimated: false },
      ];
      assert.equal(editor.applyWordTaps(0, presses(), tapGrid, lyricSpans).end, 198);
      const event = editor.chart.events[0];
      assert.deepEqual(
        [event.start, event.end, event.steps.length, event.tapped],
        [194.5, 198.5, 8, true],
        'Add chart offset to playback time'
      );
      assertClean(editor.chart);
      expectAll.equal(afterUndo(editor).events[0].start, 193).equal(editor.chart.events[0].steps, undefined);
      assert.equal(
        editor.applyWordTaps(5, presses(), tapGrid, []),
        null,
        'Leave events without words and invalid row indexes untouched'
      );
    }
  )
  .from(
    'word tapping starts from the line before',
    () => [
      { start: 190, end: 192.9, estimated: false },
      { start: 203, end: 207, estimated: false },
    ],
    lyricSpans => {
      expectAll
        .equal(wordTapLeadIn(198, lyricSpans, tapGrid), 189.5)
        .equal(wordTapLeadIn(198, lyricSpans, null), 189.4);
      assert.equal(wordTapLeadIn(230, lyricSpans, tapGrid), 227.5); // The line before is 27 s back: the 2.5 s run-up alone.
      assert.equal(wordTapLeadIn(1, lyricSpans, tapGrid), 0);
      assert.ok(
        Math.abs(wordTapLeadIn(3.1, lyricSpans, tapGrid, [0.6, 6]) - 0.1) < 1e-9,
        'Start one beat before the previous MIX in the intro'
      );
      assert.equal(
        wordTapLeadIn(198, lyricSpans, tapGrid, [197]),
        189.5,
        'Skip a cheer that leaves too little time for a run-up'
      );
      assert.equal(wordTapLeadIn(50, [], tapGrid, [49]), 47.5);
      assert.equal(wordTapLeadIn(50, [], { beat: 1.5 }), 47, 'Keep at least two beats of lead time even in slow songs');
      const editor = tappingEditor(198, 200);
      assert.equal(editor.applyWordTaps(0, presses(), tapGrid, lyricSpans).start, 194);
      assert.deepEqual([editor.chart.events[0].start, editor.chart.events[0].end], [194, 198]);
    }
  )
  .test('the tapping prompt counts in and steps', () => {
    const at = (count, position) => wordTapPrompt(count, 12, position, 194, 0.5);
    expectAll.deepEqual(at(0, 190), { kind: 'waiting' }).deepEqual(at(0, 193.2), { kind: 'countdown', value: 2 });
    expectAll
      .deepEqual(at(0, 193.5), { kind: 'countdown', value: 1 })
      .deepEqual(at(0, 193.9), { kind: 'countdown', value: 1 });
    assert.deepEqual(at(0, 194.2), { kind: 'next', index: 0 }); // Late is fine: the first word is still next.
    expectAll.deepEqual(at(3, 195), { kind: 'next', index: 3 }).deepEqual(at(11, 199), { kind: 'next', index: 11 });
    expectAll.deepEqual(at(12, 199.5), { kind: 'done' }).deepEqual(at(14, 199.5), { kind: 'done' });
    assert.deepEqual(wordTapPrompt(0, 4, 9, 10, Number.NaN), { kind: 'countdown', value: 2 }); // 0.6 s without a beat.
  })
  .from(
    'a tapped mark keeps its start when aligned',
    () => tappingEditor(190, 210, 0, cue.mix(220, 230, 'A！B！')),
    editor => {
      const lyricSpans = [
        { start: 186, end: 193.5, estimated: false },
        { start: 197, end: 201, estimated: false },
      ]; // The next line comes early.
      editor.applyWordTaps(0, presses(), tapGrid, []); // Tapped at 194–198.
      assert.deepEqual(
        [editor.chart.events[0].tapped, editor.chart.events[0].start, editor.chart.events[0].end],
        [true, 194, 198]
      );
      const tappedSteps = editor.chart.events[0].steps;
      editor.fitToLyricGap(0, lyricSpans, tapGrid);
      assert.equal(editor.chart.events[0].start, 194, 'Keep the start when trimming at the next line');
      assert.deepEqual(editor.chart.events[0].steps, tappedSteps);
      assert.equal(editor.chart.events[0].end, 197.55); // Just after its last word.
      editor.fitAllMixToLyricGaps(lyricSpans, tapGrid);
      expectAll.equal(editor.chart.events[0].start, 194).deepEqual(editor.chart.events[0].steps, tappedSteps);
      const named = { ...editor.chart, credits: { ...editor.chart.credits, authors: [{ name: 'Fixture Maker' }] } }; // The mark travels in the file.
      const loaded = cheer.parse(Buffer.from(serialize(named)));
      assert.ok(
        loaded.chart.events.some(event => event.tapped === true) &&
          loaded.chart.events.some(event => event.tapped === undefined)
      );
      editor.fitToLyricGap(
        0,
        [
          { start: 190, end: 195.5, estimated: false },
          { start: 203, end: 207, estimated: false },
        ],
        null,
        { movingStart: true }
      );
      assert.equal(editor.chart.events[0].start, 195.5, 'Move the start clear of a sung line when requested');
      expectAll.notDeepEqual(editor.chart.events[0].steps, tappedSteps).equal(editor.chart.events[0].tapped, undefined);
    }
  );
// Playback
const timeline = cue.timeline(
  cue.song(60),
  [
    cue.part(0, 10, ['a']),
    cue.part(10, 20, ['b']),
    cue.mix(1, 3, 'Go {name}!', { members: ['a'] }),
    cue.call(12, 13, 'Hey!'),
    cue.echo(14, 16),
    cue.note(30, 31, 'Lights'),
  ],
  { members: [cue.member('a', 'Alpha', '#E4007F'), cue.member('b', 'Beta', '#101010')], author: 'Fixture Maker' }
);
const content = {
  lines: [cue.line(0, 'L1'), cue.line(4, 'L2'), cue.line(11, 'L3'), cue.line(14, 'Sing along'), cue.line(17, 'L5')],
};
const band = (chart, time, options = {}) => bandItems(chart, time, { lyrics: content, lead: 2, library, ...options });
suite
  .from(
    'the band shows current events and singers',
    () => band(timeline, 1.5, { hint: 15 }),
    now => {
      expectAll
        .deepEqual(
          now.singers.map(singer => singer.name),
          ['Alpha']
        )
        .deepEqual(
          now.current.map(item => item.text),
          ['Go Alpha!']
        );
      assert.equal(now.current[0].label, 'MIX');
      expectAll
        .equal(now.upcoming.label, 'Call', 'The accessible call label excludes seconds within the 15 s hint window')
        .equal(now.countdown, 11);
      assert.ok(!now.imminent && !now.showsUpcomingText);
      assert.equal(accessibilityLabel(now), '演唱：Alpha。MIX：Go Alpha!。下一条，Call：Hey!');
      const quiet = band(timeline, 40);
      assert.ok(quiet.isEmpty);
      assert.equal(accessibilityLabel(quiet), '应援：暂无');
    }
  )
  .from(
    'a sing-along shows the listener’s own lyric',
    () => band(timeline, 14.5),
    now => {
      expectAll
        .deepEqual(
          now.current.map(item => item.label),
          ['跟唱']
        )
        .deepEqual(
          now.current.map(item => item.text),
          ['Sing along']
        );
      assert.deepEqual(
        band(timeline, 14.5, { lyrics: { lines: [] } }).current.map(item => item.text),
        ['']
      );
      assert.deepEqual(
        band(timeline, 14.5, { lyrics: null }).current.map(item => item.text),
        ['']
      );
      const shifted = { ...timeline, offset: 0.5 };
      assert.deepEqual(
        band(shifted, 14.5, { userOffset: 0.3 }).current.map(item => item.text),
        ['L3 / Sing along'],
        'Use both offsets'
      );
    }
  )
  .test('practice preview counts down and wakes on time', () => {
    assert.equal(
      band(timeline, 20, { practice: true }).upcoming,
      null,
      'A note beyond the default practice lead stays out of the preview'
    );
    const early = band(timeline, 20, { practice: true, lead: 10 });
    expectAll.equal(early.upcoming.text, 'Lights').equal(early.countdown, 10).ok(early.showsUpcomingText);
    const hinted = band(timeline, 25.5, { practice: true });
    expectAll.equal(hinted.countdown, 5).ok(!hinted.showsUpcomingText);
    const near = band(timeline, 27.5, { practice: true });
    expectAll.equal(near.countdown, 3).ok(near.imminent && near.showsUpcomingText);
    assert.equal(accessibilityLabel(near), '提示：Lights 即将开始');
    const quiet = band(timeline, 28.3);
    assert.ok(
      quiet.upcoming === null && quiet.isEmpty,
      'Without a previewable cue the band stays empty outside practice'
    );
  })
  .test('member colours are lifted until legible on the dark backdrop', () => {
    assert.ok(contrastOnBlack(legibleColor('#101010', false)) >= 3);
    assert.ok(contrastOnBlack(legibleColor('#101010', true)) >= 4.5);
    expectAll.equal(legibleColor('#E4007F', true), '#e4007f').equal(legibleColor('#FFFFFF', true), '#ffffff');
    expectAll.equal(legibleColor('#fff'), '#ffffff').equal(legibleColor('not a colour'), '#ffffff');
    assert.deepEqual(band(timeline, 15).singers, [{ id: 'b', name: 'Beta', color: legibleColor('#101010', false) }]);
  });
const mixTimeline = cue.timeline(cue.song(60), [
  cue.mix(20, 26, '有明！十六夜！朧月！'),
  cue.mix(40, 44, 'A！B！', { steps: [0, 3] }),
]);
suite
  .test('a MIX lights word by word', () => {
    const at = time => band(mixTimeline, time).current[0];
    expectAll
      .deepEqual(at(20.5).words, ['有明！', '十六夜！', '朧月！'])
      .deepEqual(at(20.5).steps, [20, 22, 24])
      .equal(at(20.5).activeWord, 0);
    expectAll.equal(at(23.5).activeWord, 1).equal(at(25.9).activeWord, 2).equal(at(42).activeWord, 0);
    assert.equal(at(43.1).activeWord, 1); // Stored steps win.
  })
  .test('a countdown leads into the MIX', () => {
    const at = time => band(mixTimeline, time);
    assert.ok(at(2).isEmpty && at(14.5).isEmpty); // Beyond 5 s: nothing drawn.
    expectAll.equal(at(15.5).upcoming.label, 'MIX').equal(at(15.5).countdown, 5).ok(!at(15.5).imminent);
    assert.ok(at(17.2).countdown === 3 && at(17.2).imminent);
    expectAll
      .equal(at(18.5).countdown, 2)
      .equal(at(19.9).countdown, 1)
      .equal(accessibilityLabel(at(18.5)), '有明！十六夜！… 即将开始');
    const early = band(mixTimeline, 8, { hint: 12 });
    assert.ok(early.countdown === 12 && !early.imminent, 'A twelve-second hint is still outside the countdown');
    assert.equal(band(mixTimeline, 17.5, { hint: 1 }).countdown, 3);
  })
  .test('the plate shows only for something to call', () => {
    const at = time => band(timeline, time);
    assert.ok(at(1.5).needsPlate); // A MIX now.
    assert.ok(
      at(7.5)
        .singers.map(singer => singer.name)
        .join() === 'Alpha' && at(7.5).needsPlate
    ); // A call 4.5 s ahead.
    assert.ok(
      at(5)
        .singers.map(singer => singer.name)
        .join() === 'Alpha' && !at(5).needsPlate
    ); // 7 s ahead is beyond the hint.
    assert.ok(!at(18).needsPlate && !at(18).isEmpty); // Beta sings, nothing to call.
    assert.ok(!at(40).needsPlate && at(40).isEmpty);
  })
  .from(
    'the countdown names the next event',
    () => ({ members: [cue.member('a', 'Alpha', '#e4007f')] }),
    roster => {
      const oborozuki = suggest.mixEvent(suggest.entryById(library, 'oborozuki'), 0, 16, null);
      assert.equal(eventTitle(oborozuki, roster, library), '朧月MIX'); // The library's name.
      const ppph = suggest.mixEvent(suggest.entryById(library, 'ppph'), 0, 8, null);
      assert.equal(eventTitle(ppph, roster, library), 'PPPH'); // A library call, by its text.
      assert.equal(
        eventTitle(cue.mix(0, 4, '有明！十六夜！朧月！', { name: '我的 MIX' }), roster, library),
        '我的 MIX'
      );
      assert.equal(eventTitle(cue.mix(0, 4, '有明！十六夜！朧月！'), roster, library), '有明！十六夜！…');
      assert.equal(eventTitle(cue.mix(0, 4, '虎！火！'), roster, library), '虎！火！');
      assert.equal(
        eventTitle(cue.call(0, 1, '{name}大好き！ずっと一緒！', { members: ['a'] }), roster, library),
        'Call：Alpha大好き…'
      );
      assert.equal(eventTitle(cue.echo(0, 1), roster, library), '跟唱');
      expectAll
        .equal(eventTitle(cue.note(0, 1, ''), roster, library), '提示')
        .equal(eventTitle(cue.part(0, 1, ['a']), roster, library), '演唱');
      assert.equal(
        eventTitle(cue.mix(0, 4, '虎！火！', { mixRef: 'tradition:standard', name: ' ' }), null, null),
        '虎！火！'
      );
      const named = cue.timeline(
        cue.song(60),
        [
          // A name is for a MIX or call, short and on one line.
          cue.mix(1, 3, '虎！火！', { name: '我的 MIX' }),
          cue.note(4, 5, 'Lights', { name: 'x' }),
          cue.call(6, 7, 'Hey!', { name: '长'.repeat(33) }),
        ],
        { members: roster.members, author: 'Fixture Maker' }
      );
      assert.deepEqual(
        validateChart(named)
          .errors.filter(found => found.code === 'eventName')
          .map(found => found.path),
        ['events[1].name', 'events[2].name']
      );
      const valid = { ...named, events: named.events.slice(0, 1) };
      assert.equal(cheer.parse(Buffer.from(serialize(valid))).chart.events[0].name, '我的 MIX');
      const item = band(
        { ...timeline, events: [suggest.mixEvent(suggest.entryById(library, 'gachikoi'), 0, 40, 'a')] },
        1
      ).current[0];
      expectAll
        .equal(item.title, 'ガチ恋口上', 'Use the library title in the band')
        .ok(item.text.includes('やっぱりAlphaはかわいいよ'));
      expectAll.equal(item.kana[1], 'やっぱりAlphaはかわいいよ').equal(item.romaji.length, item.words.length);
      const yossha = suggest.entryById(library, 'standard-yossha');
      const old = cue.mix(
        0,
        8,
        '（よっしゃー！いくぞー！）タイガー！ファイヤー！サイバー！ファイバー！ダイバー！バイバー！ジャージャー！',
        { mixRef: 'tradition:standard' }
      );
      const oldItem = band({ ...timeline, events: [old] }, 1).current[0];
      assert.equal(
        oldItem.title,
        'スタンダードMIX',
        'Resolve the title on スタンダードMIX files saved before 2026-11-30'
      );
      expectAll
        .deepEqual(oldItem.kana, yossha.readings.kana)
        .deepEqual(oldItem.romaji, yossha.readings.romaji)
        .equal(oldItem.romaji[0], 'Yossha');
    }
  );
// MARK: Editing a library MIX or call word by word
const applied = (event, patch) => {
  const next = { ...event, ...patch };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  return next;
};
suite
  .test('dropping words of a library call keeps the other words’ readings and times, and names it as changed', () => {
    const entry = suggest.entryById(library, 'haiseno-oi'),
      call = suggest.mixEvent(entry, 10, 14, null);
    assert.deepEqual(editorModule.libraryOrigin(call, library), { entry, edited: false });
    const once = applied(call, editorModule.removeWordPatch(call, 1, library)),
      short = applied(once, editorModule.removeWordPatch(once, 1, library));
    assert.equal(short.text, 'はいせーの！おいおいおいおい！', 'Drop おーい！ and then おい！ for the short intro');
    expectAll
      .deepEqual(short.readings, { kana: ['はいせーの', 'おいおいおいおい'], romaji: ['Hai sēno', 'Oioioioi'] })
      .deepEqual(short.steps, [0, 3]);
    expectAll
      .equal(short.start, 10)
      .equal(short.name, 'はいせーの（おーいおい）（改）')
      .equal(eventTitle(short, null, library), 'はいせーの（おーいおい）（改）');
    expectAll
      .deepEqual(editorModule.libraryOrigin(short, library), { entry, edited: true })
      .ok(validateChart(synthetic([short])).valid);
    const single = applied(short, editorModule.removeWordPatch(short, 0, library));
    assert.equal(editorModule.removeWordPatch(single, 0, library), null, 'Keep the final word of a chant');
    assert.equal(editorModule.removeWordPatch(cue.echo(0, 2), 0, library), null);
    assert.deepEqual(
      applied(short, editorModule.retextPatch(short, entry.text, library)),
      call,
      'Restore the original library entry'
    );
    const own = { ...call, name: '前奏用' };
    assert.equal(
      applied(own, editorModule.removeWordPatch(own, 1, library)).name,
      '前奏用',
      'Keep the user’s chosen name'
    );
  })
  .test('a library MIX whose words change drops its mixRef, so it is not shown under the library name', () => {
    const mix = suggest.mixEvent(suggest.entryById(library, 'standard'), 0, 8, null),
      steps = suggest.effectiveSteps(mix);
    const trimmed = applied(mix, editorModule.removeWordPatch(mix, 0, library));
    expectAll
      .equal(trimmed.mixRef, undefined, 'Trimming the first word must detach the library reference')
      .equal(trimmed.name, 'スタンダードMIX（改）');
    expectAll
      .equal(trimmed.start, Math.round(steps[1] * 1000) / 1000)
      .equal(trimmed.steps.length, cheer.words(trimmed.text).length);
    expectAll
      .equal(trimmed.steps[0], 0)
      .equal(trimmed.readings.romaji[0], 'Ikuzō')
      .ok(validateChart(synthetic([trimmed])).valid);
    const yossha = suggest.entryById(library, 'standard-yossha'),
      retyped = applied(trimmed, editorModule.retextPatch(trimmed, yossha.text, library));
    assert.equal(
      retyped.mixRef,
      'tradition:standard-yossha',
      'Switching to another entry’s text must select that entry'
    );
    expectAll
      .equal(retyped.name, undefined)
      .equal(retyped.steps, undefined)
      .equal(eventTitle(retyped, null, library), yossha.name);
    const own = applied(mix, editorModule.retextPatch(mix, 'タイガー！ファイヤー！', library));
    expectAll
      .equal(own.mixRef, undefined, 'Custom text must clear the library reference')
      .equal(own.name, 'スタンダードMIX（改）')
      .equal(own.readings, undefined);
    const ppph = suggest.entryById(library, 'ppph');
    assert.equal(
      applied(mix, editorModule.retextPatch(mix, ppph.text, library)).mixRef,
      undefined,
      'No MIX reference for call text (§4.3)'
    );
    const oldFile = {
      start: 0,
      end: 8,
      kind: 'mix',
      text: yossha.text,
      mixRef: 'tradition:standard',
      readings: { kana: yossha.readings.kana.map(() => 'あ') },
    };
    assert.deepEqual(
      editorModule.retextPatch(oldFile, oldFile.text, library),
      { text: oldFile.text },
      'Retain old mixRef and readings on no edit'
    );
    const custom = { ...trimmed, readings: { kana: yossha.readings.kana.map(() => 'あ') } };
    assert.deepEqual(
      applied(custom, editorModule.retextPatch(custom, yossha.text, library)).readings,
      custom.readings,
      'Keep fitting readings'
    );
    const plain = cue.call(0, 2, 'あ！い！');
    assert.deepEqual(
      editorModule.retextPatch(plain, 'あ！', library),
      { text: 'あ！' },
      'Only the text changes for a non-library event'
    );
  });
const SAMPLE = 'valid/saved-by-liveglow.cheer.json'; // Local files and browser export
const sampleChart = (file = SAMPLE) => cheer.parse(readSample(file)).chart,
  savedText = readSample(SAMPLE, 'utf8');
suite
  .from(
    'saving a chart reads its credits before projecting unfinished rows',
    () => new Error('credits unavailable'),
    unavailable => {
      const chart = {
        get credits() {
          throw unavailable;
        },
        members: [null],
      };
      assert.throws(
        () => serialize(chart),
        error => error === unavailable
      );
    }
  )
  .rows(
    'saving an unfinished event sorts its original time and reports its original row',
    () => [0.05, 1, 60],
    start => {
      const saved = localSave(
        synthetic([cue.note(start, start + 1, 'later'), cue.note(null, start + 2, 'unfinished')])
      );
      assert.deepEqual(
        JSON.parse(saved.text).events.map(event => event.text),
        ['unfinished', 'later']
      );
      assert.deepEqual(saved.errors, [{ code: 'malformed', path: 'events[1].start' }]);
    }
  )
  .from(
    'serialize writes a file exactly as Liveglow saves it',
    () => sampleChart(),
    chart => {
      assert.equal(serialize(chart), savedText);
      const editor = new CheerEditor(chart);
      editor.edit(value => {
        value.events.reverse();
      });
      assert.equal(serialize(editor.chart), savedText, 'Match the saved text when serializing the editor chart');
    }
  )
  .from(
    'serialize writes videos as Liveglow saves them, and nothing when there are none',
    () => readSample('valid/videos-saved.cheer.json'),
    bytes => {
      const { chart } = cheer.parse(bytes);
      expectAll.equal(chart.videos.length, 2).equal(serialize(chart), bytes.toString('utf8'));
      const plain = sampleChart(); // Without videos (absent, null or empty) the file is exactly what it was before the field existed.
      for (const videos of [undefined, null, []]) assert.equal(serialize({ ...plain, videos }), savedText);
      const extra = {
          ...plain,
          videos: [
            { platform: 'youtube', id: 'Synth0Video', start: null, kind: null, page: null, title: '不写', ui: true },
          ],
        },
        text = serialize(extra);
      assert.ok(
        text.includes('"videos" : [\n    {\n      "id" : "Synth0Video",\n      "platform" : "youtube"\n    }\n  ]'),
        'Omit null video keys'
      );
      assert.ok(!text.includes('不写') && !text.includes('"ui"'));
      // validateChart checks them as the reader does.
      assert.deepEqual(validateChart({ ...plain, videos: [cue.youtube('short', 2)] }).errors, [
        { code: 'videoID', path: 'videos[0].id' },
      ]);
    }
  )
  .test('serialize writes numbers, empty lists and text as Swift’s JSONEncoder does', () => {
    // Expected forms checked against JSONEncoder (.prettyPrinted, .sortedKeys, .withoutEscapingSlashes) on macOS 26.
    const value = synthetic([
      cue.call(1e-7, 2 ** 53 + 2, 'a"b\\c/d\n\t\u{1}\u{7f}\u{2028}é', {
        steps: [0.0001, 9.99e-5, 1e16, 1e15, 123456789.123],
      }),
    ]);
    value.offset = -0;
    const text = serialize(value);
    assert.ok(text.includes('"members" : [\n\n  ],'));
    assert.ok(text.includes('"sources" : [\n\n    ]'));
    assert.ok(text.includes('"offset" : -0,'));
    assert.ok(text.includes('"start" : 1e-07'));
    assert.ok(text.includes('"end" : 9.007199254740994e+15'));
    assert.ok(
      text.includes('0.0001,\n        9.99e-05,\n        1e+16,\n        1000000000000000,\n        123456789.123\n')
    );
    assert.ok(text.includes(String.raw`"text" : "a\"b\\c/d\n\t\u0001` + '\u{7f}\u{2028}é"'));
    assert.ok(text.startsWith('{\n  "credits" : {') && text.endsWith('\n  "version" : 1\n}'));
    const extra = { ...synthetic([cue.note(1, 2, 'x', { mixRef: null, ui: true })]), draft: 1 }; // Omit unknown fields and null optional fields.
    assert.ok(
      !serialize(extra).includes('ui') && !serialize(extra).includes('draft') && !serialize(extra).includes('mixRef')
    );
    assert.throws(() => serialize(synthetic([cue.note(Number.NaN, 2, 'x')])), TypeError); // Numbers JSON cannot hold.
    assert.deepEqual(validateChart(synthetic([cue.note(Infinity, 2, 'x')])).errors, [{ code: 'malformed', path: '' }]);
  })
  .from(
    'validateChart names events by their place in the chart, not sorted',
    () => synthetic([cue.note(10, 11, 'ok'), cue.note(1, 2, ' ')]),
    value => {
      assert.deepEqual(validateChart(value).errors, [{ code: 'textRequired', path: 'events[1].text' }]);
      const derived = synthetic([]);
      derived.credits.sources = [{ kind: 'video' }];
      assert.deepEqual(validateChart(derived).warnings, [
        { code: 'derivedMarkedOriginal', path: 'credits.permission' },
      ]);
    }
  );
// MARK: The browser bundle
suite
  .from(
    'lib/editor.js and lib/suggest.js load in a bundle without Node APIs',
    () => require('../tools/build-site'),
    ({ bundleLib }) => {
      const names = filesAt(ROOT, 'lib'),
        bundle = bundleLib(file => {
          const source = repoText(file),
            code = source.replace(/\/\/.*$/gm, '');
          assert.ok(!/\b(Buffer|process|__dirname|__filename|setImmediate)\b/.test(code), file);
          for (const [, target] of code.matchAll(/require\(([^)]*)\)/g))
            expectAll
              .match(target, /^'\.\/[a-z][a-z0-9-]*'$/, file)
              .ok(names.includes(target.slice(3, -1) + '.js'), target);
          return source;
        }, names);
      assert.match(bundle, /^export default lib;$/m, 'The browser must receive the default module export');
      const {
        editor: bundled,
        'editor-model': model,
        cheer,
        suggest,
      } = vm.runInNewContext(bundle.replace(/^export default lib;$/m, 'lib;'), { TextEncoder, TextDecoder, URL });
      const sample = savedText,
        chart = cheer.parse(new TextEncoder().encode(sample)).chart;
      assert.equal(bundled.serialize(chart), sample);
      const editor = new model.CheerEditor(chart);
      const inserted = suggest.insertMix(
        editor.chart,
        suggest.entryById(JSON.parse(JSON.stringify(library)), 'standard'),
        100,
        null,
        editor.currentMember
      );
      assert.equal(inserted.index, 7);
      editor.apply(inserted.chart);
      assert.equal(bundled.eventTitle(editor.chart.events[7], editor.chart, library), 'スタンダードMIX');
    }
  )
  .from(
    'local handoff writes the exact anonymous chart and hashes only the UTF-8 payload',
    () => require('node:crypto'),
    async ({ createHash }) => {
      const draft = newChart({ title: '合成曲', artist: ' Fixture & Unit ', duration: 20 }, '');
      Object.assign(draft, {
        events: [{ kind: 'note', text: '举灯', start: 1, end: 3 }],
        audioName: 'private-audio',
        lyricsText: 'private-lyrics',
      });
      let written;
      const pending = copyLocalDraft(draft, text => {
        written = text;
      });
      expectAll
        .equal(written, serialize(draft), 'clipboard write starts in the initiating click turn')
        .ok(!written.includes('private-'));
      const digest = createHash('sha256').update(written, 'utf8').digest('hex');
      assert.deepEqual(await pending, { url: 'liveglow://cheer/draft?sha256=' + digest });
    }
  )
  .test('malformed or oversized local handoffs never write, and clipboard denial yields no URL', async () => {
    const draft = newChart({ title: 'Sample', artist: 'Fixture', duration: 20 }, '');
    const noWrite = () => assert.fail('invalid handoff should never touch clipboard');
    assert.ok((await copyLocalDraft({ ...draft, song: { ...draft.song, duration: 0 } }, noWrite)).errors.length);
    const tooLarge = {
      ...draft,
      events: Array.from({ length: 1800 }, () => ({ kind: 'mix', start: 1, end: 3, text: '字'.repeat(120) })),
    };
    assert.equal((await copyLocalDraft(tooLarge, noWrite)).errors[0].code, 'tooLarge');
    await assert.rejects(
      copyLocalDraft(draft, async () => {
        throw new Error('denied');
      }),
      /denied/
    );
  })
  .test('a public submitter survives export separately from the original authors', () => {
    const output = JSON.parse(serialize(sampleChart('valid/full-fields.cheer.json')));
    expectAll
      .deepEqual(output.submittedBy, { name: '合成投稿者', url: 'https://example.com/sender' })
      .equal(output.credits.authors[0].name, '合成作者');
  });
suite
  .test('only a MIX or call with words can be tapped word by word', () => {
    // Pure rules for app.js word taps and timing changes.
    assert.equal(wordTappable(cue.mix(1, 2, 'A！B！')), true);
    expectAll
      .equal(wordTappable(cue.call(1, 2, 'Hey')), true)
      .equal(wordTappable({ start: 1, end: 2, kind: 'call', echo: true, text: 'Hey' }), false);
    expectAll.equal(wordTappable(cue.call(1, 2, '　')), false).equal(wordTappable(cue.note(1, 2, '举灯')), false);
    expectAll
      .equal(wordTappable({ start: 1, end: 2, kind: 'part', members: ['m1'] }), false)
      .equal(wordTappable(null), false);
  })
  .from(
    'T taps words on a selected MIX or call, else the tempo',
    () => cue.mix(1, 2, 'A！B！'),
    mix => {
      expectAll
        .equal(tKeyAction({ selected: mix }), 'start')
        .equal(tKeyAction({ selected: cue.note(1, 2, '举灯') }), 'tempo')
        .equal(tKeyAction({}), 'tempo');
      expectAll
        .equal(tKeyAction({ wordTapping: true, selected: null }), 'finish')
        .equal(tKeyAction({ wordTapping: true, tempoTapping: true, selected: mix }), 'finish');
      assert.equal(
        tKeyAction({ tempoTapping: true, selected: mix }),
        'tempo',
        'Selecting a MIX must preserve the tapping sequence'
      );
    }
  )
  .from(
    'the tapping prompt shows the words with names and readings filled',
    () => ({
      song: cue.song(200),
      members: [cue.member('m1', 'Alpha', '#E4007F')],
      events: [
        cue.mix(10, 14, '{name}！いくぞ！', {
          members: ['m1'],
          readings: { kana: ['{name}！', 'いくぞ！'], romaji: ['{name}!', 'ikuzo!'] },
        }),
        cue.echo(20, 21),
        cue.call(30, 31, 'ハイ！ハイ！'),
      ],
      credits: { authors: [], sources: [{ kind: 'self' }], permission: 'original' },
    }),
    chart => {
      assert.deepEqual(wordTapWords(chart, 0), {
        words: ['Alpha！', 'いくぞ！'],
        kana: ['Alpha！', 'いくぞ！'],
        romaji: ['Alpha!', 'ikuzo!'],
      });
      expectAll
        .deepEqual(wordTapWords(chart, 2), { words: ['ハイ！', 'ハイ！'], kana: [], romaji: [] })
        .equal(wordTapWords(chart, 1), null);
      assert.equal(wordTapWords(chart, 9), null);
    }
  )
  .test('edges move by 0.1 s, and by a beat only when the beat is known', () => {
    assert.deepEqual(edgeSteps(null), [
      { seconds: -0.1, beat: false },
      { seconds: 0.1, beat: false },
    ]);
    expectAll
      .deepEqual(
        edgeSteps(suggest.makeGrid(0.5, 0, 'taps')).map(step => step.seconds),
        [-0.5, -0.1, 0.1, 0.5]
      )
      .deepEqual(edgeSteps({ beat: 0 }).length, 2);
    const editor = new CheerEditor(synthetic([cue.mix(10, 12, 'A！B！', { steps: [0, 1] })], 0));
    assert.equal(editor.shift(0, { start: 0.5, end: 0.5 }), true, 'Allow shifting a whole event by one beat');
    assert.deepEqual(
      [editor.chart.events[0].start, editor.chart.events[0].end, editor.chart.events[0].steps],
      [10.5, 12.5, [0, 1]]
    );
  })
  .test('saving to this computer refuses a file the reader could not open again', () => {
    const text = 'ア'.repeat(cheer.TEXT_LIMIT.call); // Made-up calls of the longest allowed text until the file is just under 512 KiB.
    const base = {
      ...synthetic([]),
      song: cue.song(4000),
      credits: { authors: [{ name: 'Fixture Maker' }], sources: [{ kind: 'self' }], permission: 'original' },
    };
    const withCalls = count => ({ ...base, events: Array.from({ length: count }, (_, i) => cue.call(i, i + 1, text)) });
    const count = eventCountAtSize(withCalls, cheer.MAX_BYTES + 1) - 1;
    assert.ok(count < 2000, 'the size limit comes before the event limit');
    const under = withCalls(count),
      over = withCalls(count + 1),
      saved = localSave(under);
    assert.deepEqual(saved.errors, [], 'Save without errors just under the size limit');
    assert.equal(cheer.parse(new TextEncoder().encode(saved.text), { sharedFile: false }).valid, true);
    assert.deepEqual(
      validateChart(over).errors.map(found => found.code),
      ['tooLarge'],
      'The live check must catch one extra cheer before writing'
    );
    assert.deepEqual(localSave(over), { text: null, errors: [{ code: 'tooLarge', path: '' }] });
    const kept = localSave({ ...under, events: [cue.call(5, 1, 'Hey')] });
    expectAll
      .equal(typeof kept.text, 'string', 'Keep a serializable draft despite the other validation error')
      .ok(kept.errors.length > 0);
    assert.equal(cheer.parse(new TextEncoder().encode(kept.text), { sharedFile: false }).valid, false);
  });
suite
  .test('drag previews use resting midpoints and survive reversing over uneven-height rows', () => {
    // Digits through ten, then P for later members.
    const boxes = [
      { top: 0, bottom: 44 },
      { top: 46, bottom: 110 },
      { top: 112, bottom: 156 },
      { top: 158, bottom: 202 },
    ];
    const target = dy => editorModule.memberDropIndex(boxes, 1, dy);
    assert.deepEqual([0, 23, 25, 90, 30, 2, -26].map(target), [1, 1, 2, 3, 2, 1, 0]);
    assert.equal(editorModule.memberDropIndex([boxes[0]], 0, 0), 0);
  })
  .from('member grip arrow keys and edge keys announce the destination and total', editorWithMembers, editor => {
    editor.addMember('Gamma', '#33AA66');
    const key = (name, destination) => {
      const list = editor.chart.members,
        from = list.findIndex(member => member.id === 'm2'),
        to = memberKeyIndex(from, list.length, name);
      assert.equal(to, destination, name);
      return editor.moveMemberTo('m2', to);
    };
    assert.ok(key('ArrowUp', 0));
    expectAll
      .equal(memberPosition(editor.chart.members, 'm2'), 'Beta，第 1 位，共 3 位')
      .equal(key('ArrowUp', 0), false)
      .ok(key('ArrowDown', 1));
    expectAll.equal(memberPosition(editor.chart.members, 'm2'), 'Beta，第 2 位，共 3 位').ok(key('End', 2));
    expectAll.equal(key('ArrowDown', 2), false).ok(key('Home', 0));
    expectAll.equal(memberKeyIndex(0, 3, 'Escape'), null).equal(memberPosition(editor.chart.members, 'absent'), '');
  })
  .from(
    'one multi-row drop preserves stable event/member IDs, reassigns 1–0 and undoes in one step',
    emptyChart,
    initial => {
      initial.members = Array.from({ length: 12 }, (_, i) => cue.member('m' + (i + 1), 'Member ' + (i + 1), '#123456'));
      initial.events = [cue.part(1, 2, ['m1'])];
      const editor = new CheerEditor(initial);
      editor.selectMember('m12');
      const start = editor.chart;
      const boxes = initial.members.map((_, i) => ({ top: i * 48, bottom: (i + 1) * 48 })),
        drop = dy => editorModule.memberDropIndex(boxes, 0, dy);
      [48, 96, 144, 192].forEach(drop);
      assert.equal(
        editor.canUndo,
        false,
        'Crossing nine neighbours before release must leave history and draft untouched'
      );
      assert.equal(editor.moveMemberTo('m1', drop(9 * 48)), true);
      const ids = editor.chart.members.map(member => member.id);
      assert.deepEqual(ids, ['m2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm1', 'm11', 'm12']);
      assert.equal(ids[0], 'm2'); // Digit 1.
      assert.equal(ids[9], 'm1'); // Digit 0.
      assert.equal(editorModule.memberHint(ids.indexOf('m1')), '0');
      expectAll
        .equal(editor.currentMember, 'm12')
        .deepEqual(editor.chart.events, start.events)
        .equal(editor.undo(), true);
      expectAll.equal(editor.chart, start).equal(editor.canUndo, false).equal(editor.redo(), true);
      for (const invalid of [-1, 12, NaN, 1.5, null, 9]) assert.equal(editor.moveMemberTo('m1', invalid), false);
      assert.ok(editor.press({ member: 9 }, 10));
      expectAll
        .equal(editor.moveMemberTo('m1', 1), false)
        .equal(editor.release({ member: 9 }, 11), 1)
        .deepEqual(editor.chart.events[1].members, ['m1']);
    }
  )
  .from('members past the ninth record with 0 and with P for the current member', makeEmptyEditor, editor => {
    for (let i = 1; i <= 12; i++) editor.addMember('Member ' + i, '#E4007F');
    assert.deepEqual([0, 8, 9, 10, 11].map(memberHint), ['1', '9', '0', '', '']);
    assert.ok(editor.press({ member: 9 }, 10));
    editor.release({ member: 9 }, 12);
    expectAll
      .deepEqual(editor.chart.events.at(-1).members, ['m10'])
      .equal(editor.currentMember, 'm10')
      .equal(editor.press('current', 20), true);
    assert.equal(editor.press('current', 20.5), false, 'a held P is not pressed again');
    editor.selectMember('m1');
    editor.release('current', 22);
    assert.deepEqual(editor.chart.events.at(-1).members, ['m10'], 'P keeps the member it was pressed for');
    expectAll.equal(editor.selectMember('m12'), true).equal(editor.selectMember('nobody'), false);
    hold(editor, 'current', 30, 31);
    expectAll.deepEqual(editor.chart.events.at(-1).members, ['m12']).equal(editor.cycleMember(1), 'm1', 'wraps round');
    assert.equal(editor.cycleMember(-1), 'm12');
    editor.press('current', 40);
    editor.cancelRecordings();
    assert.equal(editor.release('current', 41), null);
  })
  .from('a member moves in the list, keeping its events, and undo puts it back', editorWithMembers, editor => {
    hold(editor, { member: 1 }, 1, 3);
    expectAll.equal(editor.moveMemberTo('m2', 0), true).deepEqual(
      editor.chart.members.map(member => member.id),
      ['m2', 'm1']
    );
    expectAll
      .deepEqual(editor.chart.events[0].members, ['m2'])
      .equal(editor.moveMemberTo('m2', -1), false, 'already first');
    assert.equal(editor.moveMemberTo('nobody', 0), false);
    editor.press({ member: 0 }, 5);
    assert.equal(editor.moveMemberTo('m1', 0), false, 'not while a span is held');
    editor.cancelRecordings();
    assert.deepEqual(
      afterUndo(editor).members.map(member => member.id),
      ['m1', 'm2']
    );
  })
  .test('penlight colours can be typed as a code', () => {
    assert.equal(normalizedColor('#e4007f'), '#E4007F');
    expectAll
      .equal(normalizedColor(' E4007F '), '#E4007F')
      .equal(normalizedColor('#f0a'), '#FF00AA')
      .equal(normalizedColor('fff'), '#FFFFFF');
    for (const bad of ['', '#', '#12345', '#1234567', 'red', 'rgb(1,2,3)', '#GGGGGG', '＃E4007F', null])
      assert.equal(normalizedColor(bad), null, String(bad));
  })
  .from(
    'leaving checks the complete draft after a synchronous save',
    () => require('../lib/drafts'),
    D => {
      const memory = new Map();
      let reject = false;
      const doc = D.documentDraft(
        D.repository(() => ({
          getItem: k => memory.get(k) ?? null,
          setItem(k, v) {
            if (reject) throw Error();
            memory.set(k, v);
          },
        }))
      );
      const initial = { chart: newChart(cue.song(0, '', ''), '') };
      doc.open(null, initial);
      assert.ok(doc.flush().ok);
      doc.change({ ...initial, grid: { bpm: 90 } });
      reject = true;
      expectAll.equal(doc.flush().ok, false).ok(doc.pending);
      reject = false;
      assert.ok(doc.flush().ok);
      assert.equal(doc.pending, false);
    }
  )
  .from(
    'serialize keeps the content language of a file that names one, and writes nothing when it has none',
    () => sampleChart(),
    plain => {
      for (const language of [undefined, null]) assert.equal(serialize({ ...plain, language }), savedText);
      const text = serialize({ ...plain, language: 'zh-Hans' });
      assert.ok(text.includes('\n  "language" : "zh-Hans",\n'));
      const again = cheer.parse(Buffer.from(text));
      expectAll.equal(again.valid, true).equal(again.chart.language, 'zh-Hans');
    }
  )
  .test(
    'a local save writes back the unknown top-level fields and a language that is not a tag; sharing leaves them out (§14 rule 7)',
    () => {
      const file = {
        ...JSON.parse(savedText),
        language: 'ja_JP',
        'x-tool': { a: [1, null, 'b'], n: null },
        zz: null,
        ['__proto__']: 'extension',
      };
      const read = cheer.parse(Buffer.from(JSON.stringify(file)));
      expectAll.equal(read.valid, true).deepEqual(read.warnings, [{ code: 'language', path: 'language' }]);
      const editor = new CheerEditor(read.chart);
      editor.edit(value => {
        value.offset = 1;
      });
      const saved = localSave(editor.chart);
      assert.deepEqual(saved.errors, [], 'Saving after an edit must accept preserved unknown fields');
      const again = JSON.parse(saved.text);
      expectAll.equal(again.language, 'ja_JP').deepEqual(again['x-tool'], { a: [1, null, 'b'], n: null });
      expectAll.equal(again['__proto__'], 'extension').equal(again.zz, null).equal(again.offset, 1);
      assert.equal(
        localSave(cheer.parse(Buffer.from(saved.text)).chart).text,
        saved.text,
        'The saved chart must survive a round trip'
      );
      assert.equal(
        JSON.parse(localSave({ ...editor.chart, language: 'ko' }).text).language,
        'ko',
        'Recognized language overrides the saved value'
      );
      const shared = JSON.parse(serialize(editor.chart));
      assert.equal(
        Object.hasOwn(shared, '__proto__'),
        false,
        'Exclude unknown keys even when they are named __proto__'
      );
      assert.ok(!('language' in shared) && !('x-tool' in shared) && !('zz' in shared));
      assert.ok(!('unknownFields' in again) && !('unknownFields' in shared));
      assert.equal(
        localSave(sampleChart()).text,
        savedText,
        'Keep local saves byte-identical when no unknown fields are present'
      );
    }
  )
  .from(
    'a partial reference does not discard complete share form rows',
    () => new CheerEditor(tappedChart()),
    ed => {
      const url = 'https://example.com/finished';
      saveShareCredits(
        ed,
        prepareForSharing(ed.chart, 'Synthetic', { kind: 'selfMade', referenceLinks: [url, 'https://'] })
      );
      assert.deepEqual(
        ed.chart.credits.references.map(row => row.url),
        [url]
      );
    }
  )
  .from('an unfinished replacement keeps both complete repost source records', tappedChart, chart => {
    const sources = ['a', 'b'].map(name => ({
      kind: 'video',
      url: 'https://example.com/' + name,
      title: name,
      retrieved: '2026-01-01',
    }));
    chart.credits.sources = sources;
    const editor = new CheerEditor(chart),
      prepared = prepareForSharing(chart, '', { kind: 'referenced', link: 'https://', consented: true });
    expectAll.equal(saveShareCredits(editor, prepared), false).deepEqual(editor.chart.credits.sources, sources);
  });
suite.test('a clipboard handoff without a digest copies the chart and supplies no launch URL', async t => {
  t.mock.method(globalThis.crypto.subtle, 'digest', async () => {
    throw Error('unavailable');
  });
  let copied;
  const chart = newChart(cue.song(20, 'Synthetic', 'Group'), ''),
    result = await copyLocalDraft(chart, text => {
      copied = text;
    });
  expectAll.equal(copied, serialize(chart)).equal(result.url, null);
});
function withReferences(...references) {
  const chart = tappedChart();
  chart.credits.references = references;
  return chart;
}
const editedRows = (sources, ...edits) => edits.reduce(editSourceRows, sourceFormRows(sources));
const citations = (credits, ...edits) =>
  edits.reduce((rows, lines) => followSourceRows(rows, lines, credits), shareFormRows(credits));
const videoSource = title => ({ kind: 'video', title, url: 'https://example.com/' + title });
const prepareRows = (chart, rows) => prepareForSharing(chart, 'A', { kind: 'selfMade', rows });
const saveRows = (editor, rows) => saveShareCredits(editor, prepareRows(editor.chart, rows), rows);
suite
  .from(
    'editing a citation through another row’s URL keeps the identity of both rows',
    () => ['a', 'b'].map(videoSource),
    ([a, b]) => {
      assert.deepEqual(
        editedRows([a, b], [b.url, b.url], ['https://', b.url]).map(row => row.saved),
        [a, b]
      );
    }
  )
  .from('unchanged citation rows with the same URL preserve both saved records', tappedChart, chart => {
    const references = ['first', 'second'].map(title => ({ title, kind: 'video', url: 'https://example.com/source' }));
    chart.credits.references = references;
    const rows = sourceFormRows(references);
    assert.deepEqual(prepareForSharing(chart, '', { kind: 'selfMade', rows }).credits.references, references);
    checkEach(
      [0, 1, 2],
      at => references.toSpliced(at, 0, { kind: 'official', title: 'Offline' }),
      ordered => assert.deepEqual(prepareRows(withReferences(...ordered), rows).credits.references, ordered)
    );
  })
  .test('typing a citation before the first URL and then splitting the line preserves the original binding', () => {
    const saved = { kind: 'video', title: 'First', url: 'https://example.com/first' },
      added = 'https://example.com/added';
    const rows = editedRows([saved], [added + saved.url], [added, saved.url]);
    expectAll.equal(rows[0].saved ?? null, null).deepEqual(rows[1].saved, saved);
  })
  .test('a source line removed and typed back keeps its saved title, kind and date', () => {
    const a = { kind: 'video', url: 'https://example.com/a', title: 'A', retrieved: '2026-01-01' };
    const b = { kind: 'video', url: 'https://example.com/b', title: 'B', retrieved: '2026-01-02' };
    const credits = { references: [a], sources: [{ kind: 'self' }, b] };
    let rows = citations(credits, [a.url], [a.url, b.url]);
    assert.deepEqual(
      JSON.parse(JSON.stringify(rows.map(row => row.saved))),
      [a, b],
      'Include both references and other sources in citations'
    );
    rows = followSourceRows(sourceFormRows([a]), [b.url, b.url], credits);
    assert.equal(
      rows.filter(row => row.saved && row.saved.url === b.url).length,
      1,
      'Only one duplicate URL can claim a single saved record'
    );
  })
  .from(
    'two typed lines with one address stay one record however often the form is saved',
    () => new CheerEditor(tappedChart()),
    editor => {
      const url = 'https://example.com/x';
      let rows = [];
      for (let round = 0; round < 3; round++) {
        rows = followSourceRows(rows, [url, url], editor.chart.credits);
        assert.equal(saveRows(editor, rows), true);
        rows = savedFormRows(rows, editor.chart.credits);
        assert.deepEqual(editor.chart.credits.references, [{ kind: 'other', url }]);
      }
      // A line typed above the line that already holds the address is the same address written twice as well.
      const [a, x] = ['a', 'x'].map(videoSource),
        saved = withReferences(a, x),
        above = citations(saved.credits, [x.url, a.url, x.url]);
      assert.deepEqual(
        above.map(row => row.saved),
        [null, a, x],
        'the new line cannot take the record its neighbour holds'
      );
      assert.deepEqual(prepareRows(saved, above).credits.references, [a, x]);
      const twice = Array.from({ length: 2 }, () => ({ kind: 'video', title: 'T', url }));
      const kept = savedFormRows(followSourceRows([], [url, url], { references: twice }), { references: twice });
      expectAll
        .deepEqual(
          kept.map(row => row.saved),
          twice,
          'Two identical saved records must each keep their own line'
        )
        .notEqual(kept[0].saved, kept[1].saved);
    }
  )
  .rows(
    'retyping identical saved citations before saving recovers each original record exactly once',
    () => [2, 3, 6],
    count => {
      const references = Array.from({ length: count }, () => videoSource('x')),
        urls = references.map(source => source.url),
        credits = { references };
      for (let keep = 1; keep < count; keep++) {
        const restored = citations(credits, urls.slice(0, keep), [...urls, urls[0]]);
        assert.deepEqual(
          restored.map(row => references.indexOf(row.saved)),
          [...references.keys(), -1]
        );
        assert.deepEqual(prepareRows(withReferences(...references), restored).credits.references, references);
      }
    }
  );
const editorWithURL = () => {
  const url = 'https://example.com/x';
  return { editor: new CheerEditor(withReferences({ kind: 'other', url })), url };
};
suite
  .from(
    'an address written again above a saved address-only source stays one record however often it is saved',
    editorWithURL,
    ({ editor, url }) => {
      let rows = citations(editor.chart.credits, ['typing', url], [url, url]);
      assert.deepEqual(
        rows.map(row => row.saved ?? null),
        [null, { kind: 'other', url }],
        'Save the record on its original line to avoid duplicates'
      );
      for (let round = 0; round < 3; round++) {
        assert.equal(saveRows(editor, rows), true);
        rows = savedFormRows(rows, editor.chart.credits);
        assert.deepEqual(editor.chart.credits.references, [{ kind: 'other', url }], `save ${round + 1}`);
        assert.deepEqual(
          rows.map(row => row.saved ?? null),
          [null, { kind: 'other', url }],
          `the line that held the record keeps it after save ${round + 1}`
        );
      }
    }
  )
  .from(
    'clearing the only line of a saved source and saving removes the reference',
    editorWithURL,
    ({ editor, url }) => {
      const rows = citations(editor.chart.credits, ['']);
      assert.deepEqual(rows, [{ text: '', saved: { kind: 'other', url } }], 'the emptied line still holds its record');
      expectAll.equal(saveRows(editor, rows), true).equal(editor.chart.credits.references, undefined);
    }
  )
  .from(
    'each share form field takes its rows from one list, which the page does not assemble itself',
    () => ['a', 'b', 'c'].map(videoSource),
    ([a, b, c]) => {
      const credits = {
        authors: [{ name: 'A' }],
        references: [a, { kind: 'official', title: 'no link' }],
        sources: [{ kind: 'self' }, { kind: 'official', title: 'offline' }, b, c],
        permission: 'public-only',
      };
      assert.deepEqual(
        shareFormRows(credits).map(row => row.saved),
        [a, b, c]
      );
      expectAll
        .deepEqual(
          shareFormRows(credits, true).map(row => row.saved),
          [b]
        )
        .equal(shareOrigin(credits).link, b.url);
      const chart = { ...tappedChart(), credits }; // Opening the form and preparing without rows read the same records in the same order.
      assert.deepEqual(
        prepareForSharing(chart, '', { kind: 'selfMade', rows: shareFormRows(credits) }),
        prepareForSharing(chart, '', { kind: 'selfMade' })
      );
      assert.doesNotMatch(
        require('./fixtures/editor-words').editorAppSource(),
        /E\.(?:sourceFormRows|editSourceRows|rebindSourceRows)\(/
      );
    }
  )
  .test("a menu keeps to its button's side of the player when it fits there, and never lies over the player", () => {
    const { menuRoom } = require('../lib/watchview'),
      viewport = { width: 1512, height: 827 };
    const frame = { left: 16, top: 128, right: 1096, bottom: 736, width: 1080 },
      strip = ({ left, ceiling, floor }) => ({ left, ceiling, floor });
    const room = (anchor, options = {}) =>
      menuRoom({ anchor: { left: 81, right: 200, ...anchor }, frame, viewport, width: 160, ...options });
    // Under the player the strip beneath it is the menu's, however much taller the one above is.
    assert.deepEqual(strip(room({ top: 777, bottom: 807 }, { start: true, needs: 50 })), {
      left: 81,
      ceiling: 744,
      floor: 819,
    });
    assert.deepEqual(
      strip(room({ top: 777, bottom: 807 }, { start: true })),
      { left: 81, ceiling: 744, floor: 819 },
      'a menu that says nothing of its height stays'
    );
    assert.deepEqual(strip(room({ top: 60, bottom: 92 }, { needs: 112 })), { left: 40, ceiling: 8, floor: 120 });
    // Use the taller strip when the button is level with the player or its own side would clip the menu.
    assert.deepEqual(strip(room({ top: 777, bottom: 807 }, { start: true, needs: 76 })), {
      left: 81,
      ceiling: 8,
      floor: 120,
    });
    assert.deepEqual(
      strip(
        menuRoom({
          anchor: { left: 200, right: 250, top: 84, bottom: 116 },
          frame: { left: 16, top: 120, right: 374, bottom: 322, width: 358 },
          viewport: { width: 390, height: 720 },
          width: 288,
          needs: 380,
        })
      ),
      { left: 8, ceiling: 330, floor: 712 }
    );
    assert.deepEqual(strip(room({ top: 400, bottom: 430 }, { start: true })), { left: 81, ceiling: 8, floor: 120 });
    assert.deepEqual(
      strip(
        menuRoom({
          anchor: { left: 81, right: 200, top: 400, bottom: 430 },
          frame: { ...frame, top: 28, bottom: 636 },
          viewport,
          width: 160,
          start: true,
        })
      ),
      { left: 81, ceiling: 644, floor: 819 }
    );
    // Beside the player, or with none, the whole window; and always inside the window.
    assert.deepEqual(strip(room({ left: 1300, right: 1400, top: 777, bottom: 807 }, { needs: 2000 })), {
      left: 1240,
      ceiling: 8,
      floor: 819,
    });
    assert.deepEqual(
      strip(
        menuRoom({
          anchor: { left: 81, right: 200, top: 777, bottom: 807 },
          frame: { left: 0, top: 0, right: 0, bottom: 0, width: 0 },
          viewport,
          width: 160,
          start: true,
        })
      ),
      { left: 81, ceiling: 8, floor: 819 }
    );
    assert.deepEqual(
      [
        room({ left: 1450, right: 1500, top: 10, bottom: 40 }, { start: true }).left,
        room({ left: 10, right: 60, top: 10, bottom: 40 }).left,
      ],
      [1344, 8]
    );
    const placed = ({ top, bottom, height }) => ({ top, bottom, height }); // Overlap the button only to fit 120px. Stay inside the strip.
    assert.deepEqual(placed(room({ left: 1300, right: 1400, top: 777, bottom: 807 }, { up: true })), {
      top: undefined,
      bottom: 771,
      height: 763,
    });
    assert.deepEqual(placed(room({ top: 777, bottom: 807 }, { start: true, up: true })), {
      top: undefined,
      bottom: 819,
      height: 75,
    });
    assert.deepEqual(
      placed(
        menuRoom({
          anchor: { left: 81, right: 200, top: 610, bottom: 640 },
          frame: { ...frame, bottom: 592 },
          viewport: { width: 1512, height: 808 },
          width: 160,
          start: true,
          up: true,
        })
      ),
      { top: undefined, bottom: 720, height: 120 },
      'a button high in a tall strip: 120px, not the strip'
    );
    assert.deepEqual(placed(room({ top: 60, bottom: 92 }, { needs: 112 })), { top: 8, bottom: undefined, height: 112 });
    assert.deepEqual(placed(room({ left: 1300, right: 1400, top: 60, bottom: 92 })), {
      top: 98,
      bottom: undefined,
      height: 721,
    });
  })
  .from(
    "the watching list says a cheer's real name over all its words",
    () => require('../lib/watchview'),
    W => {
      const chart = {
          members: [
            { id: 'a', name: '合成甲' },
            { id: 'b', name: '合成乙' },
          ],
        },
        library = require('./fixtures/snapshot/spec/mix-library.json');
      const E = editorModule,
        hint = '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高',
        words = 'あー！よっしゃいくぞー！合成タイガー！合成ファイヤー！';
      assert.equal(
        E.eventTitle({ kind: 'note', text: hint }, chart, library),
        '提示：合成提示：副歌前…',
        'A long note receives a shortened title'
      );
      assert.deepEqual(W.watchRow({ kind: 'note', start: 1, end: 2, text: hint }, chart, library), {
        name: '',
        text: hint,
      });
      assert.deepEqual(W.watchRow({ kind: 'note', start: 1, end: 2, text: '短提示' }, chart, library), {
        name: '',
        text: '短提示',
      });
      assert.deepEqual(
        W.watchRow({ kind: 'call', start: 1, end: 2, text: '{name}ちゃーん', members: ['a', 'b'] }, chart, library),
        { name: '', text: '合成甲・合成乙ちゃーん' }
      );
      assert.equal(E.eventTitle({ kind: 'mix', text: words }, chart, library), 'あー！よっしゃいくぞー！…');
      assert.deepEqual(W.watchRow({ kind: 'mix', start: 1, end: 2, text: words }, chart, library), {
        name: '',
        text: words,
      });
      // A real name is said too, above the words: the event's own, or the library's by reference or by the same text.
      assert.deepEqual(
        W.watchRow({ kind: 'call', start: 1, end: 2, name: ' 合成口号 ', text: 'おーれーの合成' }, chart, library),
        { name: '合成口号', text: 'おーれーの合成' }
      );
      assert.deepEqual(
        W.watchRow(
          { kind: 'mix', start: 1, end: 2, mixRef: 'tradition:synthetic-one', text: 'ゴウセイ！ミックス！' },
          chart,
          library
        ),
        { name: 'ゴウセイMIX', text: 'ゴウセイ！ミックス！' }
      );
      assert.deepEqual(W.watchRow({ kind: 'mix', start: 1, end: 2, text: 'ゴウセイ！ミックス！' }, chart, library), {
        name: 'ゴウセイMIX',
        text: 'ゴウセイ！ミックス！',
      });
      assert.equal(E.eventName({ kind: 'note', text: hint }, library), '');
      assert.deepEqual(
        W.watchRow({ kind: 'call', start: 1, end: 2, name: '合成口号' }, chart, library),
        { name: '', text: '合成口号' },
        'Show title once'
      );
    }
  );
