'use strict';
const { cue, suite, integers, pairs, checkEach, assert, expectAll } = require('./helpers.cjs'),
  E = require('../lib/editor'),
  { CheerEditor } = require('../lib/editor-model'),
  V = require('../lib/lyricsview');
const C = require('../lib/cheer'),
  { firstAfter, prefixMax, timelineRows, lineSingers } = require('../lib/timeline'),
  { GRID_BPM } = require('../lib/suggest');
suite
  .test('reading and editing use the same stable order without dropping or changing an event', () => {
    const file = JSON.parse(E.serialize(E.newChart(cue.song(10, 'Fixture', 'Group'), 'Example')));
    for (let n = 0; n < 32; n++) {
      const events = Array.from({ length: n }, (_, i) => ({
        kind: 'note',
        start: i % 3,
        end: 4 + (i % 2),
        text: String(i),
      })).reverse();
      const input = structuredClone(events),
        expected = events.toSorted((a, b) => a.start - b.start || a.end - b.end);
      const result = C.parse(Buffer.from(JSON.stringify({ ...file, events })));
      assert.ok(result.valid);
      expectAll
        .deepEqual(result.chart.events, expected)
        .deepEqual(E.sortedEvents(events), expected)
        .deepEqual(E.sortedEvents(expected), expected);
      assert.deepEqual(events, input);
      if (n) assert.throws(() => E.sortedEvents([...events, undefined]), TypeError);
    }
  })
  .rows(
    'the two-step prompt never counts past two or down to zero at a boundary',
    () => integers(GRID_BPM.min, GRID_BPM.max),
    bpm => {
      const beat = 60 / bpm;
      for (const boundary of [0, beat, 2 * beat])
        checkEach(
          [-2, -1, -0.9, 0, 0.9, 1, 1.1, 2],
          delta => boundary + delta * 1e-6,
          left => {
            const prompt = E.wordTapPrompt(0, 4, 0, left, beat);
            assert.equal(prompt.kind, left <= 1e-6 ? 'next' : left > 2 * beat + 1e-6 ? 'waiting' : 'countdown');
            if (prompt.kind === 'countdown')
              assert.ok([1, 2].includes(prompt.value), JSON.stringify({ bpm, left, prompt }));
          }
        );
    }
  )
  .from(
    'every seek agrees with a full scan, including ties, overlaps, gaps and exact ends',
    () => ['part', 'note', 'mix', 'call'],
    kinds => {
      for (let seed = 0; seed < 32; seed++) {
        const events = Array.from({ length: seed }, (_, i) => {
          const start = (i * 7 + seed) % 11;
          return {
            start,
            end: start + 1 + ((seed * i) % 5),
            kind: kinds[(i + seed) % 4],
            text: 't' + i,
            members: ['m' + i],
          };
        });
        const members = events.map(({ members: [id] }) => cue.member(id, id, '#abcdef'));
        const { chart } = new CheerEditor({ members, events }),
          sorted = events.slice().sort((a, b) => a.start - b.start || a.end - b.end);
        for (const practice of [false, true]) {
          const read = E.bandFrames(chart, { practice, lead: 7 });
          for (let i = 0; i < 49; i++) {
            const time = ((i * 23) % 49) / 2 - 7,
              active = sorted.filter(e => e.start <= time && time < e.end);
            const next = sorted.find(e => e.start > time && e.kind !== 'part' && (practice || e.kind !== 'note')),
              delay = next && next.start - time;
            const shown = delay <= (practice ? 7 : 5),
              view = E.bandItems(chart, time, { practice, lead: 7 }),
              frame = read(time);
            expectAll.deepEqual(frame, view).equal(read(time + 0.01), frame);
            assert.deepEqual(
              view.current.map(e => e.text),
              active.filter(e => e.kind !== 'part').map(e => e.text)
            );
            assert.deepEqual(
              view.singers.map(s => s.id),
              active.findLast(e => e.kind === 'part')?.members || []
            );
            expectAll
              .equal(view.upcoming?.text, shown ? next.text : undefined)
              .equal(view.countdown, shown ? Math.ceil(delay) : null);
            expectAll.equal(view.imminent, shown && delay <= 3).equal(view.showsUpcomingText, shown && practice);
          }
        }
      }
    }
  )
  .from(
    'edits, undo, redo and in-place changes are visible on the very next frame',
    () => ({ kind: 'note', text: 'a', start: 0, end: 2 }),
    event => {
      const mutable = { events: Object.freeze([event]) },
        editor = new CheerEditor(mutable);
      const current = chart => E.bandItems(chart, 1).current.map(e => e.text);
      for (let i = 0; i < 16; i++) {
        assert.deepEqual(current(mutable), current(editor.chart));
        const before = current(editor.chart);
        event.start = i % 2 ? 0 : 1.5;
        editor.edit(draft => {
          draft.events[0].start = event.start;
        });
        assert.deepEqual(current(editor.chart), current(mutable));
        editor.undo();
        assert.deepEqual(current(editor.chart), before);
        editor.redo();
        assert.deepEqual(current(editor.chart), current(mutable));
      }
    }
  )
  .test('frozen rows still reflect names and kinds added to their prototypes between frames', () => {
    const fields = {},
      row = data => Object.freeze([Object.freeze(Object.assign(Object.create(fields), data))]);
    const events = row({ start: 1, end: 3, text: 'A' }),
      roster = row({ id: 'm', color: '#123456' });
    for (const patch of [{}, { name: 'AB', kind: 'call' }, { name: 'CD', kind: 'part' }, { name: 'EF', kind: 'mix' }]) {
      Object.assign(fields, patch);
      assert.equal(E.fillSlots('{name}', ['m'], roster), patch.name ?? '');
      assert.equal(E.bandItems({ events }, 0).upcoming?.text, ['mix', 'call'].includes(patch.kind) ? 'A' : undefined);
    }
  })
  .test('custom iteration or mapping on a frozen array can change between frames', () => {
    let name, start;
    const member = Object.freeze(cue.member('m', 'one', '#123456')),
      event = Object.freeze({ kind: 'call', start: 1, end: 5, text: 'A' });
    const roster = Object.freeze(
      Object.assign([member], {
        *[Symbol.iterator]() {
          yield { ...member, name };
        },
      })
    );
    const events = Object.freeze(
      Object.assign([event], {
        map(fn) {
          return [{ ...event, start }].map(fn);
        },
      })
    );
    for (start of [1, 4, 2]) {
      name = String(start);
      expectAll
        .equal(E.fillSlots('{name}', ['m'], roster), name)
        .equal(E.bandItems({ events }, 2).current.length, Number(start <= 2));
    }
  });
suite
  .test('a frozen array with a live slot reads each event once, including after a seek', () => {
    let row,
      reads = 0;
    const later = Object.freeze({ kind: 'call', text: 'later', start: 10, end: 12 });
    const events = Object.freeze(
      Object.defineProperty([null, later], 0, {
        get() {
          reads++;
          return row;
        },
      })
    );
    for (const start of [0, 5, 1, 8]) {
      row = Object.freeze({ kind: 'call', text: String(start), start, end: start + 2 });
      assert.deepEqual(
        E.bandItems({ events }, 1).current.map(item => item.text),
        start <= 1 ? [String(start)] : []
      );
    }
    assert.equal(reads, 4);
  })
  .test('sing-along playback reuses each timed match until its timing or lyrics change', () => {
    let reads = 0;
    const lines = Array.from({ length: 128 }, (_, i) => ({
      get start() {
        reads++;
        return i;
      },
      text: String(i),
    }));
    const event = { kind: 'call', start: 3, end: 4, echo: true },
      chart = { events: [event] };
    const source = { lyrics: { lines, offset: 1 }, echoes: new WeakMap() },
      text = () => E.bandItems(chart, 3.5, source).current[0].text;
    assert.equal(text(), '4');
    const first = reads;
    for (let i = 0; i < 60; i++) assert.equal(text(), '4');
    assert.equal(reads, first);
    chart.offset = 1;
    assert.equal(text(), '3');
    source.userOffset = 1;
    assert.equal(text(), '2');
    event.end = 5;
    assert.equal(text(), '2 / 3');
    source.lyrics = { lines: [cue.line(1, 'Replacement')] };
    assert.equal(text(), 'Replacement');
  })
  .rows(
    'seeking between sing-alongs shares timing work and keeps file order at equal and out-of-order starts',
    () => [1, 2, 7],
    stride => {
      let reads = 0;
      const times = Array.from({ length: 64 }, (_, i) => ((i * stride) % 64) >> 1);
      const lines = times.map((at, i) => ({
        get start() {
          reads++;
          return at;
        },
        end: at + 1,
        text: String(i),
      }));
      // Exactly 50 ms at zero counts as silence. Elsewhere dropping the quarter-second offset pulls in the next line.
      const events = Array.from({ length: 32 }, (_, i) => cue.echo(i, i ? i + 0.875 : 0.05));
      const read = E.bandFrames(
        { events, offset: 1 },
        { lyrics: { lines, offset: 1.25 }, userOffset: 0.25, echoes: new WeakMap() }
      );
      for (let t = 31; t >= 0; t--) {
        const matches = times.flatMap((at, i) =>
          t > 0 && at <= t && t < Math.max(at + 1, times[i + 1] ?? 0) ? [i] : []
        );
        assert.equal(read(t).current[0].text, matches.join(' / '));
      }
      assert.ok(reads <= 4 * lines.length, 'seeking must not rescan the lyrics at every sing-along: ' + reads);
    }
  )
  .rows(
    'lighting a long line reads character widths at most twice, including at the last word',
    () => [8, 32, 128],
    size => {
      let reads = 0;
      const widths = new Proxy(Array(size).fill(1), {
        get(target, key) {
          if (/^\d+$/.test(key)) reads++;
          return target[key];
        },
      });
      const words = V.wordRanges(
        Array.from({ length: size }, (_, start) => ({ start, count: 1 })),
        size
      );
      reads = 0;
      expectAll
        .equal(V.litWidth(widths, size - 0.5, { words }), size - 0.5)
        .ok(reads <= 2 * size, `${size} characters took ${reads} reads`);
      const edges = V.characterEdges(widths);
      reads = 0;
      for (let t = size; t >= 0; t -= 0.5) assert.equal(V.litWidth(widths, t, { words, edges }), t);
      assert.equal(reads, 0, 'seeking across a measured lyric must reuse the same edges');
    }
  )
  .test('every possible search cut up to the file limit, including duplicates and both extremes', () => {
    assert.ok(C.MAX_EVENTS >= 2000); // For fixed length and cut, zeros followed by ones cover every comparison outcome of the search.
    for (let size = 0; size <= C.MAX_EVENTS; size++) {
      const times = new Array(size).fill(1);
      for (let cut = 0; cut <= size; cut++) {
        assert.equal(firstAfter(times, 0), cut);
        if (cut < size) times[cut] = 0;
      }
    }
  })
  .rows(
    'the longest overlapping part wins in file order, even on tied or overlapping lines',
    () => pairs([-1, 0, 0.1, 3], integers(0, 25)),
    ([offset, n]) => {
      const lines = Array.from({ length: n }, (_, i) => ({ start: i >> 1, end: i % 3 ? i / 2 + (i % 5) : undefined }));
      const events = Array.from({ length: n + 2 }, (_, i) => ({
        kind: i % 5 ? 'part' : 'note',
        start: i >> 1,
        end: (i >> 1) + 1 + (i % 3),
        members: [String(i)],
      })).reverse();
      const at = t => t - offset,
        singers = lineSingers(lines, events, at);
      checkEach(
        lines.entries(),
        ([i, line]) => line.end ?? lines[i + 1]?.start ?? line.start + 4,
        (end, [i, line]) => {
          const overlap = e => Math.min(end, at(e.end)) - Math.max(line.start, at(e.start));
          const best = events
            .filter(e => e.kind === 'part' && overlap(e) > 0)
            .sort((a, b) => overlap(b) - overlap(a))[0];
          assert.deepEqual(singers[i], best?.members);
        }
      );
    }
  )
  .test('seeking to a late row reads logarithmically many boundaries, even on a plateau', () => {
    for (let n = 1; n <= 4096; n *= 2) {
      let reads = 0;
      const times = Array.from({ length: n }, (_, i) => Math.floor(i / 4));
      const observed = new Proxy(times, {
        get(input, key) {
          if (key !== 'length') reads++;
          return input[key];
        },
      });
      for (const t of [-1, 0, n / 8, n]) {
        reads = 0;
        expectAll
          .equal(firstAfter(observed, t), times.filter(v => v <= t).length)
          .ok(reads <= Math.ceil(Math.log2(n + 1)));
      }
    }
  })
  .rows(
    'focus stops at the first future row, and no ended prefix can hide a longer event',
    () => integers(0, 4 ** 5 - 1),
    code => {
      const rows = Array.from({ length: 5 }, (_, i) => ({ start: (code >> (i * 2)) & 3, end: i + 1 })),
        starts = V.focusStarts(rows);
      const sorted = rows.slice().sort((a, b) => a.start - b.start),
        ends = prefixMax(sorted, 'end'),
        stops = V.stepStarts([...new Set(sorted.map(row => row.start))]);
      for (const pos of [-1, 0, 1, 1.7, 2, 3, 4, 5]) {
        assert.equal(
          starts.recordingAt(pos),
          rows.findLastIndex(row => row.start <= pos + 0.02)
        );
        const row = Math.max(
          0,
          V.stepIndex(
            rows.map(r => r.start),
            pos
          )
        );
        assert.deepEqual(starts.loop(pos, 10), V.loopSpan(rows, row, 10));
        const next = stops.find((stop, i) => stop > pos + Math.min(0.25, (stop - (stops[i - 1] ?? -Infinity)) / 2));
        assert.equal(starts.step(pos, 1), next ?? null);
        const future = rows.findIndex(row => row.start > pos + V.FOCUS_LEAD);
        assert.equal(V.focusIndex(starts, pos), (future < 0 ? rows.length : future) - 1);
        assert.equal(
          V.focusIndex(
            rows.map(row => row.start),
            pos
          ),
          V.focusIndex(starts, pos)
        );
        assert.deepEqual(
          E.activeAt(sorted, pos, ends),
          rows.filter(r => r.start <= pos && pos < r.end).sort((a, b) => a.start - b.start)
        );
      }
    }
  )
  .rows(
    'all taps and suggestions land exactly once, including ties and the 300 ms / 50 ms edges',
    () => integers(0, 24),
    n => {
      const lines = Array.from({ length: n }, (_, i) => ({ start: 1 + i * 5, end: 2 + i * 5 }));
      const gaps = Array.from({ length: n + 1 }, (_, i) => ({ start: i * 5, end: i * 5 + 1 }));
      const times = [
        0,
        ...lines.flatMap(line => [line.start - 0.301, line.start - 0.3, line.start, line.end + 0.05, line.end + 0.051]),
      ];
      const events = times.toReversed().map((at, index) => ({ at, index }));
      const ghosts = times.map((at, index) => ({ at, index })),
        rows = timelineRows(lines, events, ghosts, n * 5 + 1, gaps);
      for (const [key, source] of [
        ['events', events],
        ['ghosts', ghosts],
      ]) {
        assert.deepEqual(
          rows.flatMap(r => r[key]).sort((a, b) => a.index - b.index),
          source
        );
        for (const row of rows)
          for (const { at } of row[key]) {
            const i = lines.findLastIndex(line => line.start - 0.3 <= at);
            if (!n) assert.equal(row.start, at);
            else if (i < 0 || at > lines[i].end + 0.05) assert.equal(row.before, i + 1);
            else assert.equal(row.lineIndex, i);
          }
      }
      expectAll
        .deepEqual(
          rows.filter(r => r.kind === 'line').map(r => r.line),
          lines
        )
        .ok(rows.every(r => r.events.every((e, i) => !i || r.events[i - 1].at <= e.at)));
    }
  )
  .rows(
    'only the first unfinished word interpolates, even across gaps, overlaps and backwards seeks',
    () => integers(1, 28),
    seed => {
      const widths = Array.from({ length: seed }, (_, i) => (((seed * i) % 13) - 2) / 4);
      const words = V.wordRanges(
          widths.map((_, i) => ({ start: i, end: i + (i % 4) * 0.75, count: 1 })),
          seed
        ),
        offsets = [0];
      for (const width of widths) offsets.push(offsets.at(-1) + Math.max(0, width));
      const edges = V.characterEdges(widths),
        finishes = V.wordFinishes(words);
      assert.equal(
        V.litWidth([seed], 0, { words: [words[0]] }),
        seed,
        'a zero-duration word lights at its exact start'
      );
      for (let time = seed + 2; time >= -1; time -= 0.25) {
        const reached = words.filter(w => w.start <= time),
          active = reached.find(w => w.end > time);
        const expected = active
          ? offsets[active.from] +
            ((offsets[active.to] - offsets[active.from]) * (time - active.start)) / (active.end - active.start)
          : offsets[reached.length];
        expectAll
          .equal(V.litWidth(widths, time, { words }), expected)
          .equal(V.litWidth(widths, time, { words, edges }), expected);
        assert.equal(V.litWidth(widths, time, { words, edges, finishes }), expected);
        assert.deepEqual(
          V.fillInks({ widths, edges, words, feather: 1 }, time),
          offsets.slice(0, -1).map(x => Math.round(Math.max(0, Math.min(1, expected - x)) * 50) / 50)
        );
      }
    }
  );
