'use strict';
const { cue, suite, integers, pairs, checkEach, assert, expectAll } = require('./helpers.cjs'),
  E = require('../lib/editor'),
  { CheerEditor } = require('../lib/editor-model'),
  C = require('../lib/cheer');
const L = require('../lib/lyrics'),
  H = require('../lib/handoff'),
  B = require('../lib/browse'),
  V = require('../lib/video');
const view = require('../lib/lyricsview'),
  W = require('../lib/watchview'),
  { phone, tablet, safari } = require('./browser-matrix.cjs');
const song = cue.song(120, 'Example', 'Synthetic Group'),
  chart = () => E.newChart(song, 'Fixture');
const bool = [false, true];
suite
  .rows(
    'a phone menu either leaves the visible player clear or declines to open as a sheet',
    () => [...Object.values(phone), ...Object.values(tablet), ...Object.values(safari)],
    viewport => {
      const { width, height } = viewport;
      for (const left of [-1, 0, 239, 240, width / 2])
        for (const right of [width - 240, width - 239, width, width + 1]) {
          if (right <= left) continue;
          for (const bottom of [height / 3, height - 168, height - 167, height]) {
            const box = view.sheetBox(viewport, { left, right, top: 0, bottom, width: right - left, height: bottom });
            const fits = Math.max(left, width - right) >= 240 || height - bottom >= 168;
            assert.equal(!!box, fits);
            if (!box) continue;
            assert.ok(box.maxHeight >= 160 && box.left + box.right < width);
            assert.ok(box.left >= right + 8 || width - box.right <= left - 8 || height - box.maxHeight >= bottom + 8);
          }
        }
    }
  )
  .rows(
    'all shorthand colours meet the requested contrast after rounding to display bytes',
    () => integers(0, 4095),
    n => {
      const input = '#' + n.toString(16).padStart(3, '0');
      checkEach(
        bool,
        increased => E.legibleColor(input, increased),
        (shown, increased) => {
          const target = increased ? 4.5 : 3;
          assert.ok(E.contrastOnBlack(shown) >= target, `${input} became ${shown}, below ${target}:1`);
        }
      );
    }
  )
  .rows(
    'local saves preserve extensions across edits, canonicalize once and omit private fields on sharing',
    () => [null, 0, false, '', '🟠', [1, null, 'Å'], { z: null, a: [23] }],
    value => {
      for (const language of ['en', 'ja-JP', 'ja_JP', 'x-demo', 'bad_tag']) {
        const input = { ...JSON.parse(E.serialize(chart())), language, extra: value, oldField: {} },
          read = C.parse(Buffer.from(JSON.stringify(input)));
        assert.ok(read.valid);
        const editor = new CheerEditor(read.chart);
        editor.edit(c => {
          const { oldField, ...rest } = c.unknownFields;
          c.unknownFields = { ...rest, ['__proto__']: oldField };
        });
        editor.edit(c => {
          c.offset = 1;
        });
        const local = E.localSave(editor.chart),
          again = C.parse(Buffer.from(local.text));
        assert.ok(again.valid);
        assert.deepEqual(JSON.parse(local.text).extra, value);
        expectAll
          .equal(Object.hasOwn(again.chart.unknownFields, '__proto__'), true)
          .equal(Object.hasOwn(again.chart.unknownFields, 'oldField'), false);
        expectAll.equal(JSON.parse(local.text).language, language).equal(E.localSave(again.chart).text, local.text);
        const shared = JSON.parse(E.serialize(editor.chart));
        assert.ok(!Object.hasOwn(shared, 'extra'));
        assert.equal(shared.language, C.isLanguageTag(language) ? language : undefined);
      }
    }
  )
  .from(
    'the local save limit is in UTF-8 bytes, even when one more character crosses it',
    () => ({ ...chart(), unknownFields: { extension: '' } }),
    draft => {
      const room = C.MAX_BYTES - Buffer.byteLength(E.serialize(draft, { keepUnknown: true }));
      checkEach(
        ['x', '合', '🟠'],
        unit => Buffer.byteLength(unit),
        (width, unit) => {
          for (const delta of [-1, 0, 1]) {
            draft.unknownFields.extension =
              unit.repeat(Math.floor((room + delta) / width)) + 'x'.repeat((room + delta) % width);
            const saved = E.localSave(draft);
            if (delta > 0) assert.deepEqual(saved, { text: null, errors: [{ code: 'tooLarge', path: '' }] });
            else assert.equal(Buffer.byteLength(saved.text), C.MAX_BYTES + delta);
          }
        }
      );
    }
  )
  .from(
    'draft handoff round trips valid metadata and ignores out-of-range settings independently',
    () => JSON.parse(E.serialize(chart())),
    async draft => {
      const source = { path: 'cheers/Group/Song/Example.cheer.json', sha256: 'a'.repeat(64) };
      for (const bpm of [39, 40, 120, 320, 321])
        for (const anchor of [-1, 0, 120, 121]) {
          const grid = { bpm, anchor },
            valid = bpm >= 40 && bpm <= 320 && anchor >= 0 && anchor <= 120;
          const result = await H.encode({ chart: draft, source, grid });
          assert.ok(result.ok);
          const restored = await H.decode(H.fromHash(new URL(result.url).hash).payload);
          assert.ok(restored.ok);
          expectAll
            .deepEqual(restored.grid, valid ? grid : null)
            .deepEqual(restored.source, source)
            .equal(E.serialize(restored.chart), E.serialize(chart()));
        }
    }
  )
  .from(
    'every duplicate reference placement keeps the saved row and its attribution on repeated saves',
    () => 'https://example.com/item',
    url => {
      for (const details of [{}, { title: 'Example', retrieved: '2025-01-01' }]) {
        for (let length = 1; length <= 6; length++)
          for (let at = 0; at < length; at++) {
            const reference = { kind: 'other', url, ...details },
              original = chart();
            original.credits.references = [reference];
            const editor = new CheerEditor(original);
            let rows = Array.from({ length }, (_, i) =>
              i === at ? { text: url, saved: reference } : { text: 'typing' }
            );
            rows = E.followSourceRows(rows, Array(length).fill(url), editor.chart.credits);
            for (let i = 0; i < 3; i++) {
              assert.ok(
                E.saveShareCredits(
                  editor,
                  E.prepareForSharing(editor.chart, 'Fixture', { kind: 'selfMade', rows }),
                  rows
                )
              );
              rows = E.savedFormRows(rows, editor.chart.credits);
              expectAll.deepEqual(editor.chart.credits.references, [reference]).deepEqual(
                rows.flatMap((r, j) => (r.saved ? [j] : [])),
                [at]
              );
            }
          }
      }
    }
  )
  .rows(
    'saving reordered sources keeps record identity without rereading every field for each match',
    () => pairs(bool, [2, 12, 100]),
    ([shared, length]) => {
      let reads = 0,
        titles = 0;
      const references = Array.from({ length }, (_, i) =>
        shared
          ? {
              url: 'https://example.com/same',
              kind: 'other',
              get title() {
                titles++;
                return 'Title ' + i;
              },
            }
          : { url: 'https://example.com/' + i, kind: 'other' }
      );
      const reversed = references.toReversed(),
        rows = reversed.map(source => ({
          get text() {
            reads++;
            return source.url;
          },
          saved: shared ? { ...source } : undefined,
        }));
      E.savedFormRows(rows, { references }).forEach((row, i) => assert.equal(row.saved, reversed[i]));
      assert.ok(reads <= length * 2, `${reads} reads for ${length} addresses`);
      if (shared) assert.ok(titles <= 6 * length, `${titles} title reads for ${length} records at the same address`);
    }
  )
  .rows(
    'the same URL and text in different fields use each matching record in file order',
    () => integers(2, 12),
    n => {
      const references = Array.from({ length: n }, (_, i) => ({
        kind: 'other',
        url: 'https://example.com/x',
        [i % 2 ? 'title' : 'retrieved']: '2021-02-13',
      }));
      const rows = E.sourceFormRows(references.toReversed()),
        remaining = references.slice();
      const saved = E.savedFormRows(rows, { references });
      assert.equal(saved.length, n);
      for (let i = 0; i < n; i++) {
        const first = remaining.findIndex(source => source.title === rows[i].saved.title);
        assert.equal(saved[i].saved, remaining.splice(first, 1)[0]);
      }
    }
  )
  .rows(
    'undo and redo keep the recording member in the roster or leave it empty',
    () => integers(0, 12),
    n => {
      const editor = new CheerEditor(chart()),
        add = i => editor.addMember('Name ' + i, '#336699');
      const ids = integers(1, n).map(add),
        last = add(n + 1);
      editor.press({ member: last }, 1);
      editor.press('current', 1);
      editor.press('mix', 2);
      editor.undo();
      editor.release({ member: last }, 3);
      expectAll.deepEqual([...editor.recordings.keys()], ['mix']).equal(editor.currentMember, ids[0] ?? null);
      editor.redo();
      assert.equal(editor.currentMember, ids[0] ?? last);
    }
  )
  .rows(
    'all member moves preserve event bindings and are one reversible edit',
    () => integers(1, 12),
    n => {
      const members = Array.from({ length: n }, (_, i) => ({ id: 'm' + i, name: 'Member ' + i })),
        events = members.map(({ id }, i) => cue.part(i, i + 1, [id]));
      for (let from = 0; from < n; from++)
        for (let to = 0; to < n; to++) {
          const editor = new CheerEditor({ members, events }),
            original = editor.chart;
          assert.equal(editor.moveMemberTo(members[from].id, to), from !== to);
          const moved = editor.chart;
          expectAll.deepEqual(moved.events, events).equal(moved.members[to].id, members[from].id);
          expectAll
            .deepEqual(
              moved.members.filter((_, i) => i !== to),
              members.filter((_, i) => i !== from)
            )
            .equal(editor.undo(), from !== to);
          expectAll
            .equal(editor.chart, original)
            .equal(editor.redo(), from !== to)
            .equal(editor.chart, moved);
        }
    }
  );
const videos = [
  cue.youtube('SYNTHETIC01'),
  cue.niconico('sm123'),
  cue.bilibili('BV1234567890'),
  { platform: 'bilibili', id: 'BV1234567890', page: 2 },
];
suite
  .rows(
    'every supported video keeps its identity, page, position and kind through replacement',
    () => pairs(videos.entries(), [-7200, -0.501, 0, 0.001, 37.258, 86400]),
    ([[index, video], start]) => {
      const link = V.linkFromFile(video),
        replacement = V.fileEntry(link, start);
      assert.ok(V.sameVideo(replacement, video));
      const list = videos.map(item => ({ ...item, start: 2, kind: 'live' })),
        updated = V.withFileVideo(list, replacement);
      assert.ok(updated.replaced);
      expectAll
        .deepEqual(
          updated.videos,
          list.map((v, i) => (i === index ? { ...v, start } : v))
        )
        .equal(list[index].start, 2);
      assert.ok(V.matchesFile(link, start, updated.videos));
      assert.equal(V.withFileVideo(list, { ...videos[0], id: 'SYNTHETIC02' }), null);
    }
  )
  .from(
    'cards and link pastes agree on a remembered choice, including legacy unmarked zero starts',
    () => videos.map(file => ({ ...file, start: 4 })),
    files => {
      for (const [index, file] of files.entries())
        for (const legacy of bool)
          for (const marked of bool) {
            for (const custom of [undefined, ...bool])
              for (const offset of [0, 4, -1]) {
                const link = V.linkFromFile(file),
                  saved = { link, custom, marked, offset, songStart: offset, v: legacy ? 1 : V.RECORD_VERSION };
                const own = !(legacy && !marked && offset === 0) && (custom ?? offset !== file.start);
                assert.deepEqual(B.cardChoice(files, saved), own ? { own: true, link } : { index });
                const choose = options => V.pastedVideoChoice({ link, saved, fileVideos: files, ...options });
                assert.deepEqual(choose({}), own ? { kind: 'saved' } : { kind: 'file', index });
                [{ typedStart: 0 }, { changing: true }, { link: { ...link, start: 2 } }].forEach(options =>
                  assert.deepEqual(choose(options), { kind: 'plain' })
                );
              }
          }
    }
  )
  .from(
    'song history is bounded, newest first, and cannot cross artist or title boundaries',
    () => new Map(),
    model => {
      let store = {};
      for (let i = 0; i < 120; i++) {
        const identity = { title: 'T' + (i % 6), artist: 'A' + (i % 7) },
          key = L.songLyricsKey(identity),
          value = i % 11 ? 'sample ' + i : '';
        model.delete(key);
        if (value) model.set(key, value);
        if (model.size > L.SONG_LYRICS_KEEP) model.delete(model.keys().next().value);
        store = L.rememberSongLyrics(store, key, value, i);
        assert.deepEqual(Object.keys(store), [...model.keys()].reverse());
        for (const [k, text] of model) assert.equal(L.songLyrics(store, k), text);
        for (const match of bool)
          for (const owned of [undefined, ...bool]) {
            const meta = { ti: identity.title.toLowerCase(), ar: match ? identity.artist : 'Other' };
            assert.equal(L.restoredLyricsOwned({ lyricsOwned: owned }, meta, identity), owned ?? match);
          }
      }
    }
  )
  .rows(
    'hidden rows anchor to the nearest visible predecessor; a short list never moves above zero',
    () => pairs(integers(0, 255), integers(-1, 7)),
    ([mask, i]) => {
      const visible = j => !!(mask & (1 << j)),
        drawn = Array.from({ length: i + 1 }, (_, j) => j).filter(visible);
      expectAll
        .equal(view.anchorRow(i, visible), drawn.at(-1) ?? -1)
        .ok(view.anchorScroll(Math.max(0, i) * 40, 500, 0.3, 40, 320) >= 0);
    }
  )
  .rows(
    'layout hysteresis holds in either direction, including at the exact fit threshold',
    () => pairs(integers(-2, 19), integers(-2, 19)),
    ([dw, dh]) => {
      const fit = previous => W.fitsBench(800 + dw, 600 + dh, 800, 600, previous);
      expectAll.equal(fit('bench'), Math.min(dw, dh) >= 0).equal(fit('page'), Math.min(dw, dh) >= 16);
      expectAll
        .equal(fit(fit('page') ? 'bench' : 'page'), fit('page'))
        .equal(fit(fit('bench') ? 'bench' : 'page'), fit('bench'));
    }
  )
  .test('reordering and replacing rows cannot give two different lines the same saved attribution', () => {
    const refs = ['a', 'b', 'c'].map(title => ({ kind: 'video', url: 'https://example.com/' + title, title }));
    const previous = E.sourceFormRows(refs),
      alphabet = [...refs.map(r => r.url), 'https://example.com/x', 'https://example.com/y'];
    for (let length = 0; length <= 5; length++)
      for (let code = 0; code < alphabet.length ** length; code++) {
        const lines = Array.from(
          { length },
          (_, i) => alphabet[Math.floor(code / alphabet.length ** i) % alphabet.length]
        );
        const rows = E.editSourceRows(previous, lines);
        assert.deepEqual(
          rows.map(r => r.text),
          lines
        );
        const saved = rows.flatMap(row => (row.saved ? [row.saved] : []));
        assert.equal(new Set(saved).size, saved.length, JSON.stringify(lines));
        for (const ref of refs)
          if (lines.includes(ref.url)) assert.ok(rows.some(row => row.text === ref.url && row.saved === ref));
      }
  })
  .rows(
    'editing song fields shares frozen events and preserves the same undo history as a full edit',
    () => [{}, { nested: { unfinished: undefined } }, { start: NaN }],
    extra => {
      const editors = ['edit', 'editMetadata'].map(() => new CheerEditor(chart())),
        apply = (operation, ...args) => {
          const results = editors.map((ed, i) => ed[operation || (i ? 'editMetadata' : 'edit')](...args));
          expectAll.equal(results[1], results[0]).deepEqual(editors[1].chart, editors[0].chart);
        };
      apply('edit', draft => {
        draft.events.push({ kind: 'call', start: 1, end: 2, text: 'A', ...extra });
      });
      const rows = editors[1].chart.events;
      for (const title of ['X', 'XY', 'XY'])
        apply(
          null,
          draft => {
            draft.song.title = title;
          },
          'song:title'
        );
      if (!Object.keys(extra).length) assert.equal(editors[1].chart.events, rows);
      for (const op of ['undo', 'redo', 'undo']) apply(op);
      assert.equal(editors[1].chart.song.title, song.title);
    }
  )
  .rows(
    'timing edits after a form or list change keep untouched events through undo and redo',
    () => [
      ed =>
        ed.editMetadata(c => {
          c.song.title = 'New';
        }),
      ed => ed.place('note', 5, 6),
      ed => ed.addMember('B', '#001122'),
      ed => ed.apply({ ...ed.chart, offset: 1 }),
      ed => ed.edit(c => ({ ...c, offset: 1 })),
      ...['', 'Edited'].map(title => ed => {
        if (title)
          ed.editMetadata(c => {
            c.song.title = title;
          });
        ed.place('note', 2, 3);
        ed.sortEvents();
        assert.deepEqual(
          ed.chart.events.map(e => e.start),
          [1, 2, 3]
        );
      }),
    ],
    change => {
      const ed = new CheerEditor({
        ...chart(),
        events: [1, 3].map(start => ({ kind: 'call', start, end: start + 1, text: 'A B' })),
      });
      change(ed);
      const [first, other] = ed.chart.events;
      for (const edit of [() => ed.shift(0, { start: 0.1 }), () => ed.redistributeSteps(0)]) {
        assert.ok(edit());
        expectAll.equal(ed.chart.events[1], other).ok(Object.isFrozen(ed.chart.events[0]));
        assert.ok(ed.undo());
        expectAll.equal(ed.chart.events[0], first).ok(ed.redo());
        expectAll.equal(ed.chart.events[1], other).ok(ed.undo());
      }
    }
  )
  .rows(
    'unfinished values still get a full comparison after applying, returning or sorting a chart',
    () => pairs(['apply', 'edit', 'sort'], ['song', 'event']),
    ([operation, field]) => {
      const ed = new CheerEditor(chart()),
        source = { ...chart(), events: [cue.call(3, 4, 'A'), cue.call(1, 2, 'B')] };
      (field === 'song' ? source.song : source.events[operation === 'sort' ? 0 : 1]).unfinished = { value: NaN };
      if (operation === 'edit') ed.edit(() => source);
      else ed.apply(source);
      if (operation === 'sort') ed.sortEvents();
      const full = new CheerEditor(ed.chart);
      assert.equal(
        ed.shift(0, {}),
        full.edit(() => {})
      );
    }
  )
  .rows(
    'a no-op replacement leaves caller-owned rows writable even with a custom array copy',
    () => pairs(bool, ['own', 'proxy', 'species']),
    ([apply, source]) => {
      const rows = [{ kind: 'call', start: 0, end: 1, text: 'A' }],
        ed = new CheerEditor({ events: rows });
      const map = () => rows,
        handlers =
          source === 'proxy'
            ? { map }
            : {
                constructor: {
                  [Symbol.species]: function () {
                    return rows;
                  },
                },
              };
      const events =
        source === 'own'
          ? Object.assign([], { map })
          : new Proxy([], {
              get: (list, key) => (Object.hasOwn(handlers, key) ? handlers[key] : list[key]),
            });
      const next = { events };
      assert.equal(apply ? ed.apply(next) : ed.edit(() => next), false);
      expectAll.equal(Object.isFrozen(rows), false).equal(Object.isFrozen(rows[0]), false).equal(ed.canUndo, false);
    }
  )
  .rows(
    'edits do not fill an absent slot in an unfinished list',
    () => integers(1, 5),
    gap => {
      const events = [cue.call(1, 2, 'A')];
      events[gap + 1] = cue.call(4, 5, 'B');
      const ed = new CheerEditor({ ...chart(), events });
      for (const run of [
        () => ed.shift(0, { start: 0.1 }),
        () => ed.place('note', 6, 7),
        () => ed.undo(),
        () => ed.redo(),
      ]) {
        run();
        assert.equal(gap in ed.chart.events, false);
      }
    }
  );
