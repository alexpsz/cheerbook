'use strict';
const { cue, suite, checkEach, assert, expectAll } = require('./helpers.cjs'),
  { editorMessages } = require('./fixtures/editor-words');
const { editor, gestureEditor, html } = require('./fixtures/editor-page.cjs');
/** The editor in a window of `options` with a video loaded, switched to watching, its video area measured once. */ function watching(
  options
) {
  const page = editor(options);
  page.video('youtube');
  page.get('mode-watch').click();
  page.layout();
  return page;
}
const openControls = () => editor();
function videoHistory(title, previous, duration = 90) {
  const { run, storage, transport, get } = editor(),
    key = run('VIDEOS_KEY');
  const existing = JSON.stringify({ [previous]: { link: cue.youtube('Synth0Video'), at: 1 } });
  storage.set(key, existing);
  transport.duration = () => duration;
  run(`(title, duration) => {
    state.ed = new lib['editor-model'].CheerEditor(E.newChart({ title, artist: 'Group', duration }, ''));
    state.video = { mode: 'youtube', link: { platform: 'youtube', id: 'Synth1Video' } };
  }`)(title, duration);
  return { run, storage, get, key, existing, transport };
}
suite
  .from(
    'seeking a lyric repaints only the changing edge, including zero-width characters and reduced motion',
    openControls,
    ({ run }) => {
      const view = run('V'),
        paint = run('paintInk'),
        widths = Array.from({ length: 256 }, (_, i) => i % 4),
        actual = [];
      const spans = widths.map((_, i) => ({
        style: {
          setProperty(_, value) {
            actual[i] = Number(value);
          },
        },
      }));
      let reads = 0;
      const last = new Proxy([], {
        get(array, key) {
          reads++;
          return array[key];
        },
      });
      const fill = {
        edges: view.characterEdges(widths),
        widths,
        feather: 3,
        lineSweep: { start: 0, span: 1 },
        spans,
        last,
      };
      for (const time of [0, 0.5, 0.501, 0.5, 1, 0.1, 0, 1]) {
        reads = 0;
        paint(fill, true, time);
        const inspected = reads;
        assert.deepEqual(actual, view.fillInks(fill, time));
        if (time === 0.501) assert.ok(inspected < 16, 'small advance inspected ' + inspected + ' characters');
      }
      run('const motion = { matches: true }; matchMedia = () => motion');
      paint(fill, false, 1);
      assert.deepEqual(
        actual,
        widths.map(() => 0)
      );
      run('motion.matches = false');
      paint(fill, true, 1);
      assert.deepEqual(actual, view.fillInks(fill, 1));
      const cue = {
        spans,
        last: [],
        words: view.wordRanges(
          widths.map((_, start) => ({ start, count: 1 })),
          widths.length
        ),
      };
      for (const time of [-1, 0, 254, 16, 15.999, 255, 16, -1]) {
        paint(cue, true, time);
        assert.deepEqual(actual, view.cueInks(cue, time));
      }
    }
  )
  .from(
    'a captured member drag previews, auto-scrolls, cancels or commits once; grip arrows reuse the order',
    openControls,
    ({ run, get }) => {
      const list = get('members'),
        view = run('window');
      const panel = {
        scrollTop: 0,
        scrollHeight: 240,
        clientHeight: 144,
        computedStyle: { overflowY: 'auto' }, // Real handlers, simulated layout and capture.
        getBoundingClientRect: () => ({ top: 100, bottom: 244 }),
      };
      const grip = new EventTarget();
      let captured = null,
        nextFrame;
      const row = i => {
        const style = new Map();
        return {
          dataset: { member: 'm' + (i + 1) },
          style: { setProperty: (k, v) => style.set(k, v), removeProperty: k => style.delete(k) },
          get shift() {
            return style.get('--member-shift');
          },
          getBoundingClientRect: () => ({
            top: 100 + 48 * i - panel.scrollTop,
            bottom: 148 + 48 * i - panel.scrollTop,
          }),
        };
      };
      list.replaceChildren(...Array.from({ length: 5 }, (_, i) => row(i)));
      Object.assign(list, {
        getBoundingClientRect: () => ({ top: 100 - panel.scrollTop }),
        closest: selector => (selector === '.tab-panels' ? panel : grip),
      });
      Object.assign(grip, {
        closest: () => list.children[0],
        setPointerCapture: id => {
          captured = id;
        },
        releasePointerCapture: () => {
          captured = null;
        },
        hasPointerCapture: id => id === captured,
      });
      Object.assign(view, {
        AbortController,
        nextFrame: callback => {
          nextFrame = callback;
          return 1;
        },
      });
      run(`
    const AbortController = window.AbortController;
    requestAnimationFrame = window.nextFrame;
    const cancelAnimationFrame = () => {};
    const roster = E.newChart({ title: 'Fixture', duration: 120 }, '');
    roster.members = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'].map((name, i) => ({ id: 'm' + (i + 1), name, color: '#123456' }));
    state.ed = new lib['editor-model'].CheerEditor(roster);
    let renders = 0, announcement;
    changed = () => { renders++; };
    status = message => { announcement = typeof message === 'function' ? message() : message; };
    memberControl = () => ({ focus() {} });
    wireMemberOrder();
  `);
      function pointer(type, y, id = 1) {
        (type === 'pointerdown' ? list : grip).dispatchEvent(
          Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: id, clientY: y })
        );
        return { captured, first: list.children[0] };
      }
      pointer('pointerdown', 124);
      expectAll
        .equal(pointer('pointermove', 128).first.dataset.lifted, undefined)
        .equal(pointer('pointermove', 180).first.shift, '56px');
      expectAll.equal(list.children[1].shift, '-48px').equal(pointer('pointercancel', 180, 2).captured, 1);
      expectAll
        .equal(pointer('pointercancel', 180).captured, null)
        .ok(list.children.every(item => item.shift === undefined));
      assert.equal(run('state.ed.canUndo'), false);
      pointer('pointerdown', 124);
      pointer('pointermove', 235);
      for (let now = 1000; now <= 1080; now += 16) nextFrame(now);
      assert.ok(panel.scrollTop > 0, 'holding still near the edge keeps scrolling');
      expectAll.equal(run('state.ed.canUndo'), false).equal(pointer('pointerup', 235).captured, null);
      expectAll
        .equal(run('renders'), 1)
        .equal(run('announcement'), 'Alpha，第 4 位，共 5 位。')
        .equal(run('state.ed.chart.members[3].id'), 'm1');
      list.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowUp' }));
      expectAll
        .equal(run('announcement'), 'Alpha，第 3 位，共 5 位。')
        .equal(run('state.ed.undo() && state.ed.chart.members[3].id'), 'm1');
      expectAll
        .equal(run('state.ed.undo() && state.ed.chart.members[0].id'), 'm1')
        .equal(run('state.ed.canUndo'), false);
    }
  );
function recordingKeys(width, keyWidths = Array(12).fill(96)) {
  const fixture = editor(),
    box = fixture.get('member-sticks');
  box.scrollLeft = 0;
  let nextLeft = 0;
  const members = keyWidths.map(keyWidth => {
    const key = fixture.document.createElement('button'),
      left = nextLeft;
    nextLeft += keyWidth + 8;
    return Object.assign(key, {
      className: 'stick',
      getBoundingClientRect: () => ({ left: left - box.scrollLeft, right: left + keyWidth - box.scrollLeft }),
    });
  });
  box.scrollBy = ({ left }) => {
    box.scrollLeft = Math.max(0, Math.min(nextLeft - 8 - width, box.scrollLeft + left));
  };
  box.replaceChildren(...members);
  box.getBoundingClientRect = () => ({ left: 0, right: width });
  function shown(action) {
    if (action === 'next' || action === 'back') fixture.run('pageSticks')(box, action === 'next');
    else if (typeof action === 'number') fixture.run('syncStickEdge')(box, members[action - 1]);
    return members.flatMap((key, i) => {
      const { left, right } = key.getBoundingClientRect();
      return left >= -0.5 && right <= width + 0.5 ? [i + 1] : [];
    });
  }
  return { ...fixture, box, shown };
}
function memberPages(size, count) {
  const stride = 102 * size,
    width = stride - 8,
    { box, run } = recordingKeys(width, Array(count).fill(94)); // 94px keys with 8px gaps.
  Object.assign(box.dataset, { layout: 'pages', pageSize: String(size) });
  let reads = 0;
  Object.assign(box, {
    clientWidth: width,
    scrollWidth: count * 102 - 8,
    computedStyle: { columnGap: '8px' },
    getBoundingClientRect: () => {
      reads++;
      return { left: 0, right: width, width };
    },
    scrollTo: ({ left }) => box.scrollBy({ left: left - box.scrollLeft }),
  });
  return { box, run, stride, width, measured: () => reads };
}
suite
  .from(
    'the replay plan rolls back both member selections only for the finger that owns them',
    () => require('../lib/lyricsview'),
    ({ resumeSticks }) => {
      const initial = { member: null, currentMember: 'm2', id: null },
        a = { member: 'm1', currentMember: 'm1', id: Symbol() };
      const c = { member: 'm3', currentMember: 'm3', id: Symbol() },
        fingerA = { previousSelection: initial, selectionId: a.id };
      const fingerC = { previousSelection: a, selectionId: c.id },
        mix = { stick: { key: 'mix' }, start: 2 };
      assert.deepEqual(resumeSticks([mix, { pendingPlace: true }], fingerA, a), {
        recordings: [mix],
        selection: initial,
        successor: undefined,
      });
      assert.deepEqual(resumeSticks([mix, fingerC], fingerA, c), {
        recordings: [mix, fingerC],
        selection: c,
        successor: fingerC,
      });
      assert.deepEqual(resumeSticks([fingerA], mix, a), { recordings: [fingerA], selection: a, successor: undefined });
    }
  )
  .from(
    'cancelling one of three fingers preserves the other events and ignores stale capture loss',
    () => ['member:m1', 'member:m2'],
    ([a, b]) => {
      function record(cancelB) {
        const { play, buttons, ed, run } = gestureEditor();
        if (cancelB) play([1, 'pointerdown', b, 1]);
        play([2, 'pointerdown', a, 2], [3, 'pointerdown', 'mix', 3]);
        if (cancelB) {
          play([4, 'pointerdown', a, 4], [4, 'pointerup', a, 4]);
          expectAll.deepEqual(buttons.get(a).captures, [2]).deepEqual(buttons.get('mix').captures, [3]);
          assert.equal(
            play([4, 'pointercancel', b, 1]).recordings.size,
            2,
            'cancel takes effect before capture is lost'
          );
          assert.equal(play([4, 'lostpointercapture', b, 1]).recordings.size, 2);
          expectAll.equal(ed.chart.events.length, 0).equal(ed.currentMember, 'm1').equal(run('state.member'), 'm1');
        }
        return play([6, 'pointerup', a, 2], [7, 'pointerup', 'mix', 3]).chart.events;
      }
      const events = record(true);
      assert.deepEqual(events, record(false));
      assert.deepEqual(events, [
        { kind: 'part', members: ['m1'], start: 2.75, end: 6.75 },
        { kind: 'mix', members: ['m1'], start: 3.75, end: 7.75 },
      ]);
    }
  );
const phoneControls = () => gestureEditor();
suite
  .rows(
    'cancelling the last hold shows every deferred member change',
    () => [
      [
        ['keydown', 'KeyM'],
        ['keydown', 'Escape'],
      ],
      [['keydown', 'Digit2'], ['blur']],
      [
        ['pointerdown', 'mix', 1],
        ['pointercancel', 'mix', 1],
      ],
      [
        ['pointerdown', 'note', 2],
        ['lostpointercapture', 'note', 2],
      ],
    ],
    ([start, stop]) => {
      const { play, ed, run, get } = gestureEditor(),
        ids = () => get('member-sticks').children.map(button => button.dataset.stick),
        before = ids();
      play([1, ...start]);
      ed.addMember('Extra', '#123456');
      run('renderSticks()');
      assert.deepEqual(ids(), before);
      play([2, ...stop]);
      expectAll
        .deepEqual(
          ids(),
          ed.chart.members.map(member => 'member:' + member.id)
        )
        .equal(ed.chart.events.length, 0);
    }
  )
  .from(
    'sliding off the current member preserves the P hold and the member used at MIX release',
    phoneControls,
    ({ play, buttons, ed, run }) => {
      play([1, 'keydown', 'KeyP'], [2, 'pointerdown', 'member:m2', 1], [3, 'pointerdown', 'mix', 2]);
      const beta = buttons.get('member:m2');
      play([4, 'pointermove', 'member:m2', 1, 104]);
      assert.ok(beta.classList.contains('cancelling'));
      play([4, 'pointermove', 'member:m2', 1, 79]);
      assert.ok(!beta.classList.contains('cancelling'));
      play([4, 'pointermove', 'member:m2', 1, -25], [5, 'pointerup', 'member:m2', 1, -2]);
      assert.ok(!beta.classList.contains('down') && !beta.classList.contains('cancelling'));
      expectAll
        .equal(ed.currentMember, 'm1')
        .equal(run('state.member'), 'm1')
        .equal(run("state.held.get('member:m1').code"), 'KeyP');
      assert.deepEqual(play([6, 'keyup', 'KeyP'], [7, 'pointerup', 'mix', 2]).chart.events, [
        { kind: 'part', members: ['m1'], start: 1.75, end: 6.75 },
        { kind: 'mix', members: ['m1'], start: 3.75, end: 7.75 },
      ]);
      ed.undo();
      ed.undo();
      expectAll.equal(ed.chart.events.length, 0).equal(ed.chart.members.length, 3);
    }
  )
  .from(
    'B → MIX → A: cancelling A restores B for the dot, draft, P and MIX',
    phoneControls,
    ({ play, buttons, run }) => {
      play([1, 'pointerdown', 'member:m2', 1], [2, 'pointerdown', 'mix', 2], [3, 'pointerdown', 'member:m1', 3]);
      assert.equal(
        play([4, 'pointermove', 'member:m1', 3, -25], [4, 'pointerup', 'member:m1', 3, -25]).currentMember,
        'm2'
      );
      expectAll
        .equal(run('state.member'), 'm2')
        .equal(run('currentStick().id'), 'member:m2')
        .equal(run('drafts.read(documentDraft.current.id).value.member'), 'm2');
      expectAll
        .equal(buttons.get('member:m2').dataset.current, 'true')
        .equal(buttons.get('member:m1').dataset.current, undefined);
      assert.deepEqual(play([5, 'pointerup', 'member:m2', 1], [6, 'pointerup', 'mix', 2]).chart.events, [
        { kind: 'part', members: ['m2'], start: 1.75, end: 5.75 },
        { kind: 'mix', members: ['m2'], start: 2.75, end: 6.75 },
      ]);
    }
  )
  .from(
    'a later C selection survives cancelling A, and cancelling both skips A altogether',
    phoneControls,
    ({ play, ed, run }) => {
      run("state.ed.selectMember('m2'); state.member = null"); // A draft can have no dot while MIX still has a member.
      play(
        [1, 'pointerdown', 'member:m1', 1],
        [2, 'pointerdown', 'member:m3', 2],
        [3, 'pointercancel', 'member:m1', 1]
      );
      assert.equal(ed.currentMember, 'm3');
      expectAll
        .equal(run('state.member'), 'm3')
        .equal(play([4, 'pointercancel', 'member:m3', 2]).currentMember, 'm2')
        .equal(run('state.member'), null);
    }
  )
  .from(
    'a member chosen again using the bracket keys survives cancelling the original press',
    phoneControls,
    ({ play, run }) => {
      play([1, 'pointerdown', 'member:m2', 1], [2, 'keydown', 'BracketRight'], [3, 'keydown', 'BracketLeft']);
      expectAll.equal(play([4, 'pointercancel', 'member:m2', 1]).currentMember, 'm2').equal(run('state.member'), 'm2');
    }
  )
  .from(
    'losing one touch never moves a different recording’s start after recalibration',
    phoneControls,
    ({ play, ed }) => {
      for (const stop of ['pointercancel', 'lostpointercapture', 'pointerup']) {
        play([1, 'pointerdown', 'mix', 1], [2, 'pointerdown', 'member:m2', 2]);
        const start = ed.recordings.get('mix');
        ed.compensation = ed.compensation === 0.25 ? 0.1 : 0.25;
        play([3, stop, 'member:m2', 2, -30], [4, 'pointerup', 'mix', 1]);
        assert.equal(ed.chart.events.at(-1).start, start, stop);
      }
    }
  )
  .from(
    'paused phone placements wait for lift and survive another finger cancelling a running span',
    phoneControls,
    ({ play, transport, ed, buttons, run, get }) => {
      play([1, 'pointerdown', 'mix', 1]);
      transport.paused = true;
      play([2, 'pointerdown', 'call', 2]);
      assert.ok(buttons.get('call').classList.contains('down'));
      expectAll
        .equal(ed.chart.events.length, 0)
        .equal(play([3, 'lostpointercapture', 'mix', 1]).recordings.size, 0)
        .equal(run('stickRenders'), 0);
      transport.paused = false;
      assert.equal(play([3, 'pointerup', 'call', 2, 104]).chart.events[0].start, 3); // Down at 2, plus chart offset, even though the clock started.
      transport.paused = true;
      for (const [type, x] of [
        ['pointerup', -25],
        ['pointercancel', 0],
        ['lostpointercapture', 0],
      ]) {
        play([4, 'pointerdown', 'note', 3], [5, type, 'note', 3, x], [5, 'lostpointercapture', 'note', 3]);
        assert.ok(!buttons.get('note').classList.contains('down'));
      }
      expectAll
        .equal(get('status').textContent, '已取消这一下')
        .equal(get('phone-toast').hidden, true)
        .equal(run('stickRenders'), 3);
      assert.equal(
        play([6, 'pointerdown', 'note', 3], [6, 'keydown', 'Escape'], [7, 'pointerup', 'note', 3]).chart.events.length,
        1
      );
    }
  )
  .from(
    'a captured finger keeps its move and release rules across the phone breakpoint',
    phoneControls,
    ({ play, root, buttons }) => {
      play([1, 'pointerdown', 'call', 2], [2, 'pointerdown', 'note', 3]);
      delete root.dataset.phone;
      play([3, 'pointermove', 'call', 2, -26]);
      assert.ok(buttons.get('call').classList.contains('cancelling'));
      assert.deepEqual(play([3, 'pointerup', 'call', 2, -2], [4, 'pointerup', 'note', 3]).chart.events, [
        { kind: 'note', start: 2.75, end: 4.75 },
      ]);
    }
  )
  .from(
    'rotation drops holds but keeps the live workbench until leaving phone making',
    phoneControls,
    ({ play, root, run, ed, get }) => {
      root.dataset.phSeg = 'sticks';
      play([1, 'pointerdown', 'mix', 1]);
      run('syncPhoneMaking()');
      assert.equal(ed.recordings.size, 1);
      root.dataset.phone = 'wide';
      let restores = 0;
      run('phoneHomes').set(
        {},
        {
          replaceWith() {
            restores++;
          },
        }
      );
      run('syncPhoneMaking({ layoutChanged: true })');
      assert.equal(restores, 0);
      expectAll
        .equal(root.dataset.phSeg, 'sticks')
        .equal(ed.recordings.size, 0)
        .equal(play([2, 'lostpointercapture', 'mix', 1]).chart.events.length, 0);
      get('ph-seg').replaceChildren(
        ...['sticks', 'mix', 'selected', 'members'].map(name => {
          const tab = get('ph-tab-' + name);
          tab.dataset.seg = name;
          return tab;
        })
      );
      get('panel-mix').parentElement = { scrollTop: 10 };
      run("phoneSeg('mix')");
      assert.equal(get('ph-tab-mix').getAttribute('aria-selected'), 'true');
      root.dataset.phone = 'tall';
      run('syncPhoneMaking({ layoutChanged: true })');
      assert.equal(root.dataset.phSeg, 'mix');
      delete root.dataset.phone;
      run('syncPhoneMaking({ layoutChanged: true }); syncPhoneMaking()');
      expectAll.equal(restores, 1).equal(root.dataset.phSeg, undefined);
    }
  )
  .from(
    'desktop sticks still place on primary down and finish a recording on capture loss',
    () => gestureEditor(false),
    ({ play, transport, ed }) => {
      transport.paused = true;
      expectAll
        .equal(play([1, 'pointerdown', 'call', 2]).chart.events.length, 0)
        .equal(play([2, 'pointerdown', 'call', 1]).chart.events.length, 1);
      transport.paused = false;
      play([3, 'pointerdown', 'mix', 1], [4, 'pointermove', 'mix', 1, -100], [5, 'lostpointercapture', 'mix', 1]);
      assert.equal(ed.chart.events.length, 2);
    }
  )
  .from('member colours follow theme, contrast, edits and undo', phoneControls, ({ ed, run }) => {
    const read = run(`(dark, more) => {
    matchMedia = query => ({ matches: query.includes('contrast') ? more : dark });
    return memberPalette().get('m1');
  }`);
    ed.edit(chart => {
      chart.members[0].color = '#000000';
    });
    assert.deepEqual([read(true, false), read(true, true), read(false, true)], ['#666666', '#7f7f7f', '#000000']);
    ed.undo();
    assert.equal(read(false, true), '#ABCDEF');
  })
  .from('ordered packing accounts for gaps, exact fits and individually oversized keys', openControls, ({ run }) => {
    const fit = run('sticksFitRows');
    expectAll
      .equal(fit([], 8, 0, 2), true)
      .equal(fit([101, 137, 110], 8, 364, 1), true)
      .equal(fit([101, 137, 110], 8, 363, 1), false);
    expectAll
      .equal(fit([101, 137, 110], 8, 246, 2), true)
      .equal(fit([101, 137, 110], 8, 245, 2), false)
      .equal(fit([246], 8, 245, 2), false);
    const widths = Array.from({ length: 12 }, (_, i) => [101, 137, 110][i % 3]);
    expectAll
      .equal(fit(widths, 8, 967, 1), false)
      .equal(fit(widths, 8, 967, 2), true)
      .equal(fit(widths, 8, 479, 2), false);
  })
  .from(
    'two even rows need the widest key to fit each of ceil(n / 2) columns',
    () => editor().run('sticksGridColumns'),
    columns => {
      const widths = Array.from({ length: 12 }, (_, i) => [101, 137, 110][i % 3]);
      expectAll
        .equal(columns(widths, 8, 862), 6)
        .equal(columns(widths, 8, 861), null)
        .equal(columns(widths.slice(0, 11), 8, 862), 6);
      assert.equal(columns([120, 120], 8, 400), null);
    }
  )
  .from(
    'whole-key page capacity uses the visible port, gaps and rem-clamped widest key',
    () => editor().run('sticksPerPage'),
    capacity => {
      expectAll
        .equal(capacity([], 8, 400, 16), 0)
        .equal(capacity([101, 137, 110, 101], 8, 427, 16), 3)
        .equal(capacity([101, 137, 110, 101], 8, 426, 16), 2);
      expectAll
        .equal(capacity([200, 90], 8, 328, 16), 2)
        .equal(capacity([30, 60, 70], 8, 183, 16), 1)
        .equal(capacity([160, 90], 8, 75, 16), 1);
    }
  );
suite
  .from(
    'layout recovers arrow space and measures natural widths again after wrapping or paging',
    openControls,
    ({ get, run }) => {
      const box = get('member-sticks'),
        prev = get('sticks-prev'),
        next = get('sticks-next');
      let available;
      const gap = 8,
        arrowSpace = 72;
      box.computedStyle = { columnGap: gap + 'px' };
      box.getBoundingClientRect = () => ({ width: available - (prev.hidden ? 0 : arrowSpace) });
      box.scrollLeft = 0;
      box.scrollTo = ({ left }) => {
        box.scrollLeft = left;
      };
      const widths = [101, 137, 110];
      const key = i => ({
        get computedStyle() {
          assert.equal(box.dataset.layout, undefined);
          return { width: widths[i % 3] + 'px' };
        },
        style: box.ownerDocument.createElement('button').style,
      });
      box.replaceChildren(...Array.from({ length: 12 }, (_, i) => key(i)));
      const layout = run('layoutMemberSticks');
      function sync(width = available) {
        available = width;
        layout(box, prev, next, prev.hidden ? 0 : arrowSpace);
        return box.dataset;
      }
      expectAll
        .equal(sync(967).layout, 'grid')
        .equal(prev.hidden && next.hidden, true)
        .equal(box.style.get('--stick-columns'), '6');
      expectAll
        .equal(sync(479).layout, 'pages')
        .equal(box.dataset.pageSize, '2')
        .equal(box.style.get('--stick-width'), 'calc((100% - 8px) / 2)');
      assert.equal(prev.hidden || next.hidden, false);
      expectAll
        .equal(sync().pageSize, '2')
        .equal(sync(755).layout, 'wrap', 'Folding arrows fits two rows despite six equal columns being too wide');
      assert.equal(box.children[1].style.get('--stick-natural'), '137px');
      box.appendChild(key(12));
      assert.equal(sync().layout, 'pages');
      box.replaceChildren(...box.children.slice(0, 4));
      expectAll.equal(sync().layout, undefined).equal(prev.hidden && next.hidden, true);
    }
  )
  .from(
    'equal-width pages align at both ends and Tab reveals the page containing the key',
    () => memberPages(4, 11),
    ({ box, run }) => {
      const page = run('pageSticks'),
        focus = run('syncStickEdge');
      const turnPage = forward => {
        page(box, forward);
        return box.scrollLeft;
      };
      const focusKey = index => {
        focus(box, box.children[index]);
        return box.scrollLeft;
      };
      expectAll.equal(turnPage(true), 408).equal(turnPage(true), 714).equal(turnPage(false), 408);
      assert.equal(turnPage(false), 0);
      box.scrollLeft = 310; // The browser has partly scrolled the port before focusin.
      expectAll.equal(focusKey(5), 408).equal(focusKey(10), 714).equal(focusKey(8), 714);
    }
  )
  .rows(
    'each page turn or focus jump measures at most once and reveals the entire member key',
    () => [1, 2, 4, 8],
    size => {
      const { box, run, stride, width, measured } = memberPages(size, 17),
        jump = run('syncStickEdge'),
        turn = run('pageSticks');
      for (const key of [...box.children].reverse()) {
        const before = measured();
        jump(box, key);
        const { left, right } = key.getBoundingClientRect();
        assert.ok(measured() - before <= 1, 'Reusing the measured row width on focus');
        assert.ok(left >= 0 && right <= width);
      }
      for (const forward of [true, false]) {
        const before = measured();
        turn(box, forward);
        assert.ok(measured() - before <= 1, 'Reusing the measured row width on paging');
        assert.equal(box.scrollLeft, forward ? stride : 0);
      }
    }
  )
  .rows(
    'MIX on a blank draft shows the timed toast only when the toolbar is clipped or on a phone',
    () => [
      ['inset(50%)', false, true],
      ['none', false, false],
      ['none', true, true],
    ],
    ([clipPath, phone, expected]) => {
      const { get, run, root } = editor();
      if (phone) root.dataset.phone = 'tall';
      get('status').clipPath = clipPath;
      const toast = get('phone-toast');
      run(`let expire, wait;
      const clearTimeout = () => {}, setTimeout = (f, ms) => { expire = f; wait = ms; return 1; };
      state.ed = { chart: { members: [] } };
      press({id:'mix'})`);
      expectAll
        .equal(get('status').textContent, '先填写歌曲时长或选择本地音频，再打点。')
        .equal(toast.hidden, !expected);
      if (expected) {
        expectAll
          .equal(toast.textContent, get('status').textContent)
          .equal(toast.getAttribute('aria-hidden'), 'true')
          .equal(run('wait === BRIEF_SHOWN'), true);
        run('expire()');
        assert.equal(toast.hidden, true);
      }
      run("status('已完成。', true, { kind: 'done' }); status('稍后处理。', true, { brief: true });");
      assert.equal(toast.hidden, true);
      run("status('已完成，注意核对。', true)");
      assert.equal(toast.hidden, !expected);
    }
  )
  .from(
    'a reply to what the user did stays its few seconds: a report arriving meanwhile shows after it, a problem at once',
    openControls,
    ({ get, run, root }) => {
      run(`const timers = [];
    const setTimeout = (f, ms) => timers.push([f, ms]), clearTimeout = id => { if (timers[id - 1]) timers[id - 1][0] = () => {}; };
    const timeUp = () => timers.findLast(([, ms]) => ms === BRIEF_SHOWN)[0]();`);
      function line(...messages) {
        for (const message of messages) message === 'expire' ? run('timeUp()') : run('status')(...message);
        return get('status').textContent;
      }
      const reply = text => [text, true, { kind: 'reply' }],
        done = text => [text, true, { kind: 'done' }];
      assert.equal(line(reply('已复制。'), done('已加载视频。'), done('已加载另一个视频。')), '已复制。');
      assert.equal(line('expire'), '已加载另一个视频。', 'the last report that waited shows once the reply is gone');
      assert.equal(
        line(reply('已复制。'), reply('已保存。')),
        '已保存。',
        'another thing the user did is answered at once'
      );
      assert.equal(
        line(done('已加载视频。'), ['视频无法播放。', true], 'expire'),
        '视频无法播放。',
        'a problem shows at once, and the report from before it does not come back'
      );
      root.dataset.phone = 'tall';
      run("status('已复制。', false, { kind: 'reply' });");
      assert.equal(get('phone-toast').hidden, false, 'Show on-screen feedback when the toolbar message is out of view');
      assert.equal(get('phone-toast').textContent, '已复制。');
    }
  )
  .from(
    'desktop selection keeps the tag and keyboard focus, with pre-roll only when paused and free',
    openControls,
    ({ run, get, document, transport, root }) => {
      const tags = [get('undo'), get('redo')];
      tags.forEach((tag, i) => {
        tag.dataset.event = String(i);
      });
      get('timeline').querySelectorAll = () => tags;
      run(`state.ed = { chart: { events: [{ start: 1.5 }, { start: 8 }], offset: 1 } };
    let seeks = [], selectedPanel;
    seek = time => seeks.push(time);
    renderSelected = () => { selectedPanel = state.selected; };
    showTab('members');`);
      function select(i, observe) {
        run('select')(i);
        if (observe) return run(observe);
      }
      tags[1].focus();
      select(1);
      assert.equal(select(1, 'state.selected'), 1);
      expectAll.equal(run('seeks.join()'), '6,6').equal(get('panel-selected').hidden, false);
      expectAll
        .equal(document.activeElement, tags[1])
        .equal(tags[1].getAttribute('aria-pressed'), 'true')
        .equal(select(0, 'seeks.at(-1)'), 0);
      run("showTab('members'); seeks = [];");
      transport.paused = false;
      expectAll.equal(select(1, 'selectedPanel'), 1).equal(tags[0].getAttribute('aria-pressed'), 'false');
      expectAll
        .equal(tags[1].getAttribute('aria-pressed'), 'true')
        .equal(get('panel-members').hidden, false)
        .equal(run('seeks.length'), 0);
      transport.paused = true;
      run("state.held.set('mix', {})");
      expectAll.equal(select(0, 'seeks.length'), 0).equal(get('panel-members').hidden, false);
      Object.assign(root.dataset, { phone: 'tall', phSeg: 'sticks' });
      assert.equal(select(0, 'state.selected'), null, 'Tapping the selection again clears it in phone editing');
      select(0);
      expectAll.equal(root.dataset.phSeg, 'sticks').equal(run('seeks.length'), 0);
      delete root.dataset.phone;
      root.dataset.mode = 'watch';
      expectAll
        .equal(select(1, 'seeks.join()'), '7', 'In watch mode seek to the event start and preserve the selection')
        .equal(run('state.selected'), 0);
    }
  )
  .from(
    'key edges, focus and pages use complete rectangles including an exact-fit seventh badge',
    () => recordingKeys(720),
    ({ run, shown, box }) => {
      expectAll.deepEqual(shown(), [1, 2, 3, 4, 5, 6, 7]).deepEqual(shown('next'), [6, 7, 8, 9, 10, 11, 12]);
      run("pageSticks($('member-sticks'), false)");
      assert.equal(box.scrollLeft, 0);
      const partial = recordingKeys(704);
      expectAll.deepEqual(partial.shown(), [1, 2, 3, 4, 5, 6]).deepEqual(partial.shown(7), [7, 8, 9, 10, 11, 12]);
      partial.box.scrollLeft = 25;
      assert.deepEqual(partial.shown(), [2, 3, 4, 5, 6, 7]);
    }
  )
  .from(
    'paging and keyboard focus reveal full keys with a mix of short and long member names',
    () => recordingKeys(304, [88, 132, 160, 104, 150, 88]),
    ({ shown }) => {
      expectAll.deepEqual(shown(), [1, 2]).deepEqual(shown('next'), [3, 4]);
      expectAll.deepEqual(shown('next'), [5, 6]).deepEqual(shown('back'), [3, 4]).deepEqual(shown(2), [2, 3]);
    }
  );
suite
  .from(
    'mode selection updates both radios, focus and the sole Tab stop without passing arrows to seek',
    openControls,
    ({ get, video, key, root, document }) => {
      video('youtube');
      expectAll
        .equal(get('mode-switch').getAttribute('role'), 'radiogroup')
        .equal(get('mode-edit').getAttribute('aria-checked'), 'true');
      for (const [from, arrow, to] of [
        ['edit', 'ArrowRight', 'watch'],
        ['watch', 'ArrowLeft', 'edit'],
      ]) {
        const event = key('mode-' + from, arrow);
        assert.ok(event.defaultPrevented && event.cancelBubble);
        expectAll
          .equal(root.dataset.mode, to)
          .equal(document.activeElement, get('mode-' + to))
          .equal(document.activeElement.getAttribute('aria-checked'), 'true');
        expectAll
          .equal(document.activeElement.tabIndex, 0)
          .equal(get('mode-' + from).getAttribute('aria-checked'), 'false')
          .equal(get('mode-' + from).tabIndex, -1);
      }
      root.dataset.folded = ''; // Inside 更多, Home and End belong to the menu.
      checkEach(
        ['Home', 'End'],
        name => key('mode-edit', name),
        (event, name) => {
          assert.ok(!event.defaultPrevented && !event.cancelBubble, name);
          assert.equal(root.dataset.mode, 'edit');
        }
      );
      delete root.dataset.folded;
      assert.ok(key('mode-edit', 'End').defaultPrevented);
      expectAll.equal(root.dataset.mode, 'watch').ok(key('mode-watch', 'Home').defaultPrevented);
      expectAll.equal(root.dataset.mode, 'edit').equal(key('mode-edit', 'Tab').defaultPrevented, false);
      get('mode-watch').click();
      assert.equal(root.dataset.mode, 'watch');
    }
  )
  .from(
    'timing disclosure tracks the signed start and mode preference, Escape folds and restores focus',
    openControls,
    ({ get, run, video, key, document, transport }) => {
      video('youtube');
      const toggle = get('timing-toggle'),
        bar = get(toggle.getAttribute('aria-controls'));
      expectAll.equal(toggle.getAttribute('aria-expanded'), 'true').equal(get('timing-caption').textContent, '收起');
      get('mode-watch').click();
      assert.equal(
        toggle.nextElementSibling,
        undefined,
        'The menu must expose the start control when the toolbar folds'
      );
      expectAll
        .equal(get('timing-bar').hidden, true)
        .equal(get('phone-menu-timing').hidden, false)
        .equal(get('phone-timing').textContent, '对时 0:02.0');
      expectAll
        .equal(get('phone-timing').getAttribute('aria-expanded'), 'false')
        .equal(bar.hidden, true)
        .equal(toggle.getAttribute('aria-expanded'), 'false');
      expectAll
        .equal(get('timing-caption').textContent, '对时 0:02.0')
        .equal(toggle.getAttribute('aria-label'), '对时，起点 0:02.0，已收起');
      transport.videoOffset = -0.1;
      run('syncTiming()');
      assert.equal(toggle.getAttribute('aria-label'), '对时，起点 −0:00.1，已收起');
      assert.match(
        html,
        /<button type="button" id="timing-toggle"/,
        'Enter and Space must still activate the disclosure'
      );
      toggle.click();
      expectAll.equal(bar.hidden, false).equal(toggle.getAttribute('aria-label'), '对时，起点 −0:00.1，已展开');
      get('mode-edit').click();
      get('mode-watch').click();
      assert.equal(toggle.getAttribute('aria-expanded'), 'true');
      const event = key('timing-bar', 'Escape');
      assert.ok(event.defaultPrevented && event.cancelBubble);
      assert.equal(bar.hidden, true);
      assert.equal(document.activeElement, toggle); // The desktop handoff to 更多 needs watch-toolbar.js and is covered in watch-toolbar-browser.cjs.
      video('bilibili');
      expectAll
        .equal(bar.hidden, false)
        .equal(get('timing-caption').textContent, '收起', 'The expanded timing control should offer to collapse');
      expectAll
        .equal(toggle.getAttribute('aria-label'), '对时，起点 −0:01.0，已展开')
        .equal(get('phone-timing').textContent, '收起对时');
      toggle.click();
      run('syncTiming()');
      assert.equal(bar.hidden, true);
      video('external');
      expectAll.equal(toggle.hidden, true).equal(bar.hidden, false);
    }
  );
const viewports = [
  [600, 900],
  [1280, 720],
  [1512, 827],
  [1920, 970],
  [2560, 1330],
  [3840, 2050],
];
suite
  .rows(
    'external timing reserves a column beside the lyrics even without an embedded player',
    () => viewports.slice(1),
    ([width, height]) => {
      const { video, layout, root, work } = editor({ width, height });
      video('external');
      assert.equal(layout({ mode: 'watch' }), 'bench');
      const column = parseFloat(work.style.get('--left-w'));
      assert.ok(column > 0 && root.clientWidth - column - 16 >= 24 * 16);
    }
  )
  .test('watching in a window taller than wide, the player takes the whole width when that makes it larger', () => {
    for (const [width, height] of [
      [820, 1180],
      [834, 1194],
      [810, 1010],
    ]) {
      // On tall tablets, reserve list width before sizing the player.
      const { get, layout, root } = watching({ width, height });
      assert.equal(root.dataset.layout, 'page', `${width}x${height} watching`);
      assert.equal(
        parseFloat(get('video-panel').style.get('--video-w')),
        root.clientWidth,
        `${width}x${height}: the whole width`
      );
      assert.ok(
        parseFloat(root.style.get('--watch-lyrics-h')) >= 14 * 16,
        `${width}x${height}: the list keeps its room`
      );
      assert.equal(layout(), 'page', 'Measuring again with timing open must leave the editing bench available');
      assert.equal(layout({ mode: 'edit' }), 'bench', `${width}x${height} editing`);
    }
    // Held sideways the height is what is short: the columns stay, and the list keeps its 24rem.
    checkEach(
      [
        [1180, 820],
        [1024, 768],
        [984, 857],
      ],
      ([width, height]) => watching({ width, height }),
      ({ root, work }, [width, height]) => {
        assert.equal(root.dataset.layout, 'bench', `${width}x${height} watching`);
        assert.ok(
          root.clientWidth - parseFloat(work.style.get('--left-w')) - 16 >= 384,
          `${width}x${height}: the list's width`
        );
      }
    );
    const { run, root, layout } = watching({ width: 820, height: 1180 });
    assert.equal(root.dataset.layout, 'page', 'Follow the viewport through both rotations');
    expectAll.equal(layout({ width: 1180, height: 820 }), 'bench').equal(layout({ width: 820, height: 1180 }), 'page');
    // Leaving the bench needs the same 16px to spare as returning to it.
    const stacks = (room, stacked, full = 788) =>
      run(`W.stacksPlayer({ full: ${full}, beside: 388, room: ${room}, list: 256, stacked: ${stacked} })`);
    assert.deepEqual(
      [stacks(699.25, true), stacks(699.25, false), stacks(715.25, false), stacks(699, true)],
      [true, false, true, false]
    );
    assert.deepEqual(
      [stacks(2000, true, 582), stacks(2000, true, 581)],
      [true, false],
      'half as wide again, or the columns stay'
    );
  })
  .test('the player over the list is a choice of the watching page alone, and a steady one', () => {
    const upright = watching({ width: 810, height: 1010 }); // Timing controls take list height without toggling columns.
    for (let click = 0; click < 4; click++) {
      assert.equal(upright.root.dataset.layout, 'page', 'after ' + click + ' clicks on the timing toggle');
      upright.get('timing-toggle').click();
      upright.run('sizeVideo()');
    }
    assert.equal(upright.root.dataset.stacked, 'true', 'The phone stylesheet must take over after a desktop layout');
    upright.root.dataset.phone = 'tall';
    upright.run('sizeVideo()');
    assert.deepEqual([upright.root.dataset.layout, upright.root.dataset.stacked], ['page', 'false']);
    // A window wider than it is tall gains little from the whole width and would leave the list a strip.
    checkEach(
      [
        [1440, 1200],
        [1512, 1250],
        [1300, 1400],
      ],
      ([width, height]) => watching({ width, height }),
      ({ root }, [width, height]) => assert.equal(root.dataset.layout, 'bench', `${width}x${height} watching`)
    );
    // That watching chose the page says nothing about whether the columns fit: editing has them either way.
    checkEach(
      [
        [800, 1280],
        [790, 1100],
      ],
      ([width, height]) => editor({ width, height }),
      (fresh, [width, height]) => {
        fresh.video('youtube');
        fresh.layout();
        const { layout, root } = watching({ width, height });
        assert.equal(root.dataset.layout, 'page', `${width}x${height} watching`);
        expectAll
          .equal(layout({ mode: 'edit' }), fresh.root.dataset.layout, `${width}x${height} editing after watching`)
          .equal(root.dataset.layout, 'bench');
      }
    );
  })
  .rows(
    'six viewports reserve chrome, readable lyrics and panel space in both modes and timing states',
    () => viewports,
    ([width, height]) => {
      const { get, run, video, root, work, dock, top } = editor({ width, height });
      video('youtube');
      for (const mode of ['edit', 'watch']) {
        get('mode-' + mode).click();
        const sizes = [];
        for (const open of [false, true, false]) {
          if (get('video-timing').hidden === open) get('timing-toggle').click();
          run('sizeVideo()');
          const bench = root.dataset.layout === 'bench',
            watch = mode === 'watch';
          assert.equal(bench, width !== 600);
          const w = parseFloat(get('video-panel').style.get('--video-w')),
            h = (w * 9) / 16;
          const lyrics = bench
            ? root.clientWidth - parseFloat(work.style.get('--left-w')) - (watch ? 16 : 14)
            : root.clientWidth;
          assert.ok(w >= 356 && (watch || w <= 960) && h >= 200);
          assert.ok(lyrics >= 384);
          const compactEdit = !watch && bench && height <= 864;
          const chrome =
            top +
            (compactEdit ? 12 : 24) +
            dock.offsetHeight +
            10 +
            (get('timing-bar').hidden ? 0 : 8 + get('timing-bar').offsetHeight);
          const alongside = compactEdit && width >= 1152 && height <= 736;
          const content =
            height - chrome - h - (alongside ? 10 + 2 + 8 : compactEdit ? 10 + 36 + 28 + 3 + 8 : 18 + 44 + 36 + 3 + 28);
          if (bench && !watch) {
            assert.ok(content >= 208 - 0.01);
          } else if (bench) assert.ok(chrome + h <= height + 0.01);
          else if (watch) {
            const lines = parseFloat(root.style.get('--watch-lyrics-h'));
            assert.ok(lines >= 96);
            assert.ok(chrome + h + 6 + 12 + lines <= height + 0.01);
          }
          sizes.push(w);
          if (process.env.CHEERBOOK_LAYOUT_TABLE && sizes.length <= 2)
            console.log(
              [
                width,
                height,
                mode,
                open,
                Math.round(w),
                Math.round(h),
                Math.round(lyrics),
                !watch && bench ? Math.round(content) : '',
              ].join(' ')
            );
        }
        assert.equal(sizes[0], sizes[2]);
        if (mode === 'watch' && (width === 1280 || width === 1512)) {
          assert.ok(sizes[0] > sizes[1], 'the folded toolbar gives its space back to the video');
          assert.equal(get('timing-bar').offsetHeight, 0);
        }
        if (mode === 'watch' && width === 1920) assert.equal(Math.round(sizes[1]), 1112);
      }
    }
  );
// On wide displays, let the player use spare width without shrinking the list on ordinary desktops.
suite
  .rows(
    'watching on a big monitor, the list keeps its width and the player takes the rest, up to the height of its row',
    () => [
      [1920, 1080, true],
      [1728, 1000, true],
      [2560, 1272],
      [3840, 2050],
      [3440, 1440],
    ],
    ([width, height, usual]) => {
      const where = `${width}x${height}`,
        { get, run, root, work, document } = watching({ width, height });
      assert.equal(root.dataset.layout, 'bench', where);
      const room = run('workRoom()'),
        w = parseFloat(get('video-panel').style.get('--video-w'));
      const list = root.clientWidth - parseFloat(work.style.get('--left-w')) - 16;
      if (usual) assert.equal(w, 72 * 16, `${where}: the player keeps its usual measure`);
      else
        assert.ok(
          Math.abs(w - Math.min((room * 16) / 9, root.clientWidth - 16 - 45 * 16)) <= 1,
          `${where}: the player (${Math.round(w)} × ${Math.round((w * 9) / 16)}) takes what the list leaves, up to its row (${Math.round(room)}px)`
        );
      assert.ok((w * 9) / 16 <= room + 1, `${where}: within its row`);
      if (width >= 1920)
        assert.ok(Math.abs(list - 45 * 16) <= 1, `${where}: the list keeps its width (${Math.round(list)}px)`);
      assert.ok(root.clientWidth <= width - 32, `${where}: within the window`);
      // Limit expansion to the space the player needs so ultrawide screens retain margins.
      if (width === 3440)
        assert.ok(
          root.clientWidth < width - 32 && Math.abs((w * 9) / 16 - room) <= 1,
          `${where}: margins, the row filled`
        );
      get('mode-edit').click();
      run('sizeVideo()');
      assert.equal(
        document.documentElement.style.get('--watch-page-want'),
        undefined,
        `${where}: editing keeps the page's measure`
      );
      assert.equal(root.clientWidth, Math.min(width, 1920) - 32, where);
    }
  )
  .from(
    'paging follows label widths even when twelve shorter names would fit the same dock',
    openControls,
    ({ run }) => {
      checkEach(
        viewports,
        ([width]) => Math.min(1920, width) - (width <= 640 ? 16 + 22 : 32 + 26),
        (row, [width]) => {
          const compact = row <= 720,
            kinds = 3 * 84 + 2 * 8,
            viewport = compact ? row : row - kinds - 116 - 2 * 16;
          for (const names of [Array(12).fill(88), Array.from({ length: 12 }, (_, i) => 128 + (i % 3) * 16)]) {
            const members = names.reduce((sum, key) => sum + key, 11 * 8);
            const content = compact ? members + kinds + 116 + 3 * 8 : members,
              expectPages = width < 1920 || names[0] > 88;
            [0, 2 * (28 + 8)].forEach(arrows =>
              assert.equal(
                run(`needsStickPages(${viewport - arrows}, ${Math.max(content, viewport - arrows)}, ${arrows})`),
                expectPages
              )
            );
          }
        }
      );
    }
  )
  .from(
    'sharing distinguishes a local video, a changed start, a full list and an av link',
    openControls,
    ({ get, run, transport }) => {
      run(`state.ed = {chart:{videos:[]}};
    state.video = {mode:'youtube', link:VD.parseVideoLink('https://youtu.be/abcdefghijk')};
    renderFileVideoRow();`);
      const prompt = get('share-video-prompt'),
        attach = get('share-video-attach');
      expectAll
        .equal(prompt.hidden, false)
        .equal(get('share-video-detail').textContent, 'YouTube · 歌曲起点在视频 0:02.0');
      run("state.skippedShareVideos.add($('share-video-prompt').dataset.key); renderFileVideoRow()");
      expectAll.equal(prompt.hidden, true).equal(get('video-local-hint').hidden, false);
      transport.videoOffset = -2;
      run('renderFileVideoRow()');
      expectAll
        .equal(prompt.hidden, false)
        .equal(get('share-video-detail').textContent, 'YouTube · 视频从歌曲 0:02.0 开始');
      run(
        "chart().videos = ['12345678901','12345678902','12345678903','12345678904'].map(id => ({platform:'youtube',id,start:0})); renderFileVideoRow()"
      );
      expectAll.equal(attach.hidden, true).match(get('share-video-question').textContent, /4 个视频/);
      run('chart().videos[0] = VD.fileEntry(state.video.link, 0); renderFileVideoRow()');
      expectAll.equal(attach.hidden, false).equal(attach.textContent, '更新附带起点');
      run('chart().videos[0].start = -2; renderFileVideoRow()');
      expectAll.equal(prompt.hidden, true).equal(get('video-local-hint').hidden, true);
      run(
        "state.video = {mode:'bilibili',link:VD.parseVideoLink('https://www.bilibili.com/video/av1234/')}; renderFileVideoRow()"
      );
      expectAll.equal(attach.hidden, true).match(get('share-video-question').textContent, /BV 号/);
      run('state.video = null; renderFileVideoRow()');
      assert.equal(prompt.hidden, true);
    }
  )
  .test('narrow player exception, larger text, short windows and bench hysteresis', () => {
    checkEach(
      [200, 284, 355, 356, 400],
      available => watching({ width: available + 16, height: 650, rem: 32 }),
      ({ get, root }, available) => {
        assert.equal(root.dataset.layout, 'page');
        const w = parseFloat(get('video-panel').style.get('--video-w'));
        if (available < 356) assert.equal(w, available);
        else assert.ok(w >= 356 && w <= available);
        assert.equal(Math.max(200, (w * 9) / 16), available >= 356 ? (w * 9) / 16 : 200);
      }
    );
    const { run, layout, video } = editor({ width: 1280, height: 720 });
    video('youtube');
    expectAll.equal(layout(), 'bench').equal(layout({ height: 510 }), 'page');
    expectAll
      .equal(run("W.fitsBench(900, 510, 900, 500, 'bench')"), true)
      .equal(run("W.fitsBench(915, 516, 900, 500, 'page')"), false);
    expectAll
      .equal(run("W.fitsBench(916, 515, 900, 500, 'page')"), false)
      .equal(run("W.fitsBench(916, 516, 900, 500, 'page')"), true);
  })
  .test('divider gestures persist ratios once, migrate old preferences, clamp temporarily and reset', () => {
    const { get, run, video, root, storage, key } = editor({ width: 1920, height: 970 });
    storage.set('cheerbook.editor.split.v1', 56);
    storage.set('cheerbook.editor.video-height.v1', 250);
    const writes = [];
    storage.set = (k, v) => {
      writes.push(k);
      Map.prototype.set.call(storage, k, v);
    };
    video('youtube');
    run("wireDivider('x'); wireDivider('y'); sizeVideo()");
    assert.equal(run('splitPrefs.x.ratio'), 0.56);
    expectAll
      .equal(get('vsplitter').getAttribute('aria-valuenow'), '250')
      .deepEqual(writes, ['cheerbook.editor.video-ratio.v2']);
    writes.length = 0;
    const handle = get('splitter');
    key('splitter', 'End');
    key('splitter', 'ArrowLeft');
    assert.deepEqual(writes, []);
    handle.dispatchEvent(Object.assign(new Event('keyup'), { key: 'ArrowLeft' }));
    assert.deepEqual(writes, ['cheerbook.editor.column-ratio.v2']);
    const preferred = run('splitPrefs.x.ratio'),
      shown = handle.getAttribute('aria-valuenow'),
      original = root.clientWidth;
    root.clientWidth = 850;
    run('sizeVideo()');
    expectAll
      .equal(handle.getAttribute('aria-valuenow'), handle.getAttribute('aria-valuemax'))
      .equal(run('splitPrefs.x.ratio'), preferred);
    root.clientWidth = original;
    run('sizeVideo()');
    expectAll.equal(handle.getAttribute('aria-valuenow'), shown).equal(writes.length, 1);
    const vertical = get('vsplitter');
    vertical.setPointerCapture = () => {};
    const drag = (type, clientY) =>
      vertical.dispatchEvent(Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: 1, clientY }));
    drag('pointerdown', 200);
    drag('pointermove', 240);
    drag('pointermove', 256);
    assert.equal(writes.length, 1);
    drag('lostpointercapture', 256);
    assert.equal(writes.length, 2);
    const y = vertical.getAttribute('aria-valuenow');
    run('window.innerHeight = 720; sizeVideo()');
    assert.ok(Number(vertical.getAttribute('aria-valuenow')) < Number(y));
    run('window.innerHeight = 970; sizeVideo()');
    expectAll.equal(vertical.getAttribute('aria-valuenow'), y).equal(writes.length, 2);
    key('vsplitter', 'Enter');
    vertical.dispatchEvent(Object.assign(new Event('keyup'), { key: 'Enter' }));
    handle.dispatchEvent(new Event('dblclick'));
    assert.equal(storage.get('cheerbook.editor.video-ratio.v2'), 'auto');
    expectAll.equal(run('splitPrefs.y.ratio'), null).equal(storage.get('cheerbook.editor.column-ratio.v2'), 0.46);
  })
  .from(
    'a legacy video height survives a refresh in a shorter window',
    () => editor({ width: 1920, height: 970 }),
    first => {
      first.storage.set('cheerbook.editor.video-height.v1', 250);
      first.video('youtube');
      first.run('sizeVideo(); window.innerHeight = 720; sizeVideo()');
      const fresh = editor({ width: 1920, height: 720 });
      for (const [key, value] of first.storage) fresh.storage.set(key, value);
      fresh.video('youtube');
      fresh.run('sizeVideo()');
      assert.equal(
        fresh.get('vsplitter').getAttribute('aria-valuenow'),
        first.get('vsplitter').getAttribute('aria-valuenow')
      );
      fresh.run('window.innerHeight = 970; sizeVideo()');
      assert.equal(fresh.get('vsplitter').getAttribute('aria-valuenow'), '250');
    }
  )
  .rows(
    'a dialog focuses its text field as it opens on a computer, never on a phone',
    () => [false, true],
    phone => {
      const { get, run, root, document } = editor();
      if (phone) root.dataset.phone = 'tall';
      get('paste-dialog').showModal = () => {};
      get('paste-result').textContent = 'x';
      document.activeElement = null;
      run('openPasteDialog()');
      assert.equal(document.activeElement, phone ? null : get('paste-text'));
    }
  );
suite
  .from(
    'closing a video returns focus to More and keeps the aligned video available for manual reload',
    openControls,
    ({ get, run, video, transport }) => {
      video('youtube');
      run(`state.ed = { chart: { song: { duration: 120 } } };
    state.video.marked = true;
    clear = clearVideoFrame = () => {}; renderVideo = frame = syncSource = status = () => {};`);
      Object.assign(transport, {
        kind: 'video',
        useSilent: () => {
          transport.kind = 'silent';
        },
      });
      run('closeVideo({ keepWordTap: true })');
      expectAll
        .equal(run('state.video'), null)
        .equal(run('state.resumeVideo.link.platform'), 'youtube')
        .equal(run('state.resumeVideo.offset'), 2);
      expectAll
        .equal(run('state.resumeVideo.marked'), true)
        .equal(run('document.activeElement.id'), 'more-button')
        .equal(run('state.deferredVideo'), null);
      expectAll.equal(get('video-offer'), null).equal(get('video-offer-shortcut'), null);
      expectAll
        .equal(get('toolbar-video-options'), null)
        .equal(get('video-pending'), null)
        .equal(transport.kind, 'silent');
    }
  )
  .from('a local audio source keeps playing when an imported chart has a video', openControls, ({ run, transport }) => {
    run(`state.ed = { chart: {song:{title:'A',artist:'B'}, videos:[{platform:'youtube', id:'Synth0Video'}]} };
    loadVideo = () => { throw new Error('video replaced the local audio'); };`);
    transport.kind = 'audio';
    run('openChartVideo()');
    assert.equal(transport.kind, 'audio');
    expectAll
      .equal(run('state.video'), null)
      .equal(run('state.deferredVideo'), null)
      .equal(run('preferredVideo().link.id'), 'Synth0Video');
  })
  .rows(
    'closing an undersized player keeps word taps and resumes the running silent clock',
    () => [true, false],
    playing => {
      const { run, video, root, transport } = editor();
      video('youtube');
      run(`state.wordTap = { presses: [1, 2] }; clear = clearVideoFrame = () => {}; renderVideo = frame = syncSource = status = () => {};
      state.ed = { chart: {song:{duration:120}} };`);
      transport.kind = 'video';
      transport.paused = !playing;
      Object.assign(transport, {
        pause: () => {
          transport.paused = true;
        },
        useSilent: () => {
          transport.kind = 'silent';
        },
      });
      transport.play = async () => {
        transport.paused = false;
      };
      root.clientWidth = 199;
      run('sizeVideo()');
      expectAll
        .equal(run('state.video'), null)
        .equal(run('state.wordTap.presses.join()'), '1,2')
        .equal(transport.kind, 'silent');
      expectAll
        .equal(transport.paused, !playing)
        .equal(run('state.deferredVideo.link.platform'), 'youtube')
        .equal(run('state.deferredVideo.offset'), 2);
      root.clientWidth = 390;
      run('loadVideo = (link, timing) => { state.video = { link, timing }; state.deferredVideo = null; }; sizeVideo()');
      expectAll
        .equal(run('state.video.link.platform'), 'youtube')
        .equal(run('state.video.timing.offset'), 2)
        .equal(run('state.deferredVideo'), null);
    }
  )
  .from(
    'top, timing and beat menus fit outside the player in a single column',
    () => editor({ width: 390, height: 720 }),
    ({ get, run }) => {
      const frame = { left: 16, right: 374, top: 120, bottom: 322, width: 358 };
      get('video-frame').getBoundingClientRect = () => frame;
      for (const [menuId, buttonId, y, up] of [
        ['more-menu', 'more-button', 84, false],
        ['phone-language-menu', 'phone-language', 84, false],
        ['video-more', 'video-more-button', 330, false],
        ['beat-menu', 'beat-button', 680, true],
        ['rate-menu', 'rate', 680, true],
      ]) {
        get(buttonId).getBoundingClientRect = () => ({ right: 250, top: y, bottom: y + 32 });
        run(`wireMenu($('${menuId}'), $('${buttonId}'), { up: ${up} });`);
        const menu = Object.assign(get(menuId), { offsetHeight: 380, querySelectorAll: () => [] });
        menu.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState: 'open' }));
        const height = parseFloat(menu.style.maxHeight);
        const top = up ? 720 - parseFloat(menu.style.bottom) - height : parseFloat(menu.style.top),
          bottom = top + height;
        assert.ok(height >= 120 && top >= 0 && bottom <= 720, menuId);
        assert.ok(top >= frame.bottom || bottom <= frame.top, menuId);
      }
    }
  )
  .from(
    'video menu opens against its button, off the video, and scrolls when the window is short',
    openControls,
    ({ run }) => {
      const rect = (left, top, right, bottom) => ({ width: right - left, left, top, right, bottom }),
        cases = [
          [1512, 827, rect(277, 293, 307, 325), rect(193, 80, 550, 280), 416], // Below the button, over the panels and transport.
          [1280, 720, rect(260, 388, 290, 420), rect(95, 110, 470, 382), 280],
          [1280, 720, rect(780, 442, 810, 475), rect(70, 110, 500, 405), 340], // Open above if space is short and the frame is clear.
          [390, 720, rect(280, 335, 310, 365), rect(16, 110, 374, 324), 380], // A phone: what fits below, scrolling.
        ];
      for (const [width, height, anchor, frame, wanted] of cases) {
        const args = [anchor, frame, { width, height }, 288, wanted].map(x => JSON.stringify(x)).join(','),
          placement = run('videoMenuPosition(' + args + ')');
        const shown = Math.min(wanted, placement.height),
          box = rect(placement.left, placement.top, placement.left + 288, placement.top + shown);
        assert.ok(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height);
        assert.ok(
          box.left >= frame.right || box.right <= frame.left || box.top >= frame.bottom || box.bottom <= frame.top,
          'off the video'
        );
        assert.ok(box.top === anchor.bottom + 8 || box.bottom === anchor.top - 8, 'against the button');
        assert.ok(box.left < anchor.right && box.right >= anchor.right - 1, 'aligned to the button');
        assert.ok(shown >= 200);
        if (width === 390) assert.ok(placement.height < wanted);
      }
    }
  )
  .from(
    'a portrait phone whose keyboard shrinks the page is not taken for a sideways one',
    () => editor({ width: 393, height: 659 }),
    ({ run }) => {
      const held = (width, height, touch, type, legacy) =>
        run(`(() => {
    Object.assign(window, { innerWidth: ${width}, innerHeight: ${height}, orientation: ${JSON.stringify(legacy)},
      matchMedia: () => ({ matches: ${touch} }), screen: ${type === undefined ? 'undefined' : JSON.stringify({ orientation: { type } })} });
    return heldSideways();
  })()`);
      assert.equal(held(393, 659, true, 'portrait-primary'), false);
      assert.equal(
        held(393, 300, true, 'portrait-primary'),
        false,
        'Keep portrait mode when the keyboard shrinks the viewport'
      );
      expectAll
        .equal(held(393, 300, true, 'portrait-secondary'), false)
        .equal(held(734, 343, true, 'landscape-primary'), true);
      assert.equal(held(393, 300, true, undefined, 0), false, 'Respect legacy orientation angles in older browsers');
      expectAll.equal(held(734, 343, true, undefined, 90), true).equal(held(734, 343, true, undefined, -90), true);
      assert.equal(
        held(500, 300, false, 'landscape-primary'),
        true,
        'Desktop windows follow their shape regardless of monitor orientation'
      );
      assert.equal(held(300, 500, false, 'landscape-primary'), false);
    }
  )
  .from(
    'menu navigation skips hidden and disabled choices, cycles, leaves Tab alone and restores the opener on Escape',
    openControls,
    ({ get, run, key, document }) => {
      const menu = get('more-menu'),
        choices = ['pick-audio', 'open-video', 'open-lyrics', 'save-local', 'open-more'].map(get);
      for (const choice of choices) choice.checkVisibility = () => true;
      choices[1].disabled = true;
      choices[3].checkVisibility = () => false;
      menu.querySelectorAll = () => choices;
      run("wireMenu($('more-menu'), $('more-button'))");
      choices[0].focus();
      for (const [pressed, index] of [
        ['ArrowDown', 2],
        ['End', 4],
        ['ArrowDown', 0],
        ['ArrowUp', 4],
        ['Home', 0],
      ]) {
        const event = key('more-menu', pressed);
        assert.ok(event.defaultPrevented && event.cancelBubble);
        assert.equal(document.activeElement, choices[index]);
      }
      assert.equal(key('more-menu', 'Tab').defaultPrevented, false);
      let closed = false;
      menu.hidePopover = () => {
        closed = true;
      };
      const escape = key('more-menu', 'Escape');
      assert.ok(escape.cancelBubble && escape.defaultPrevented && closed);
      assert.equal(document.activeElement, get('more-button'));
    }
  )
  .from('playback rate tracks the player and exposes one checked radio choice', openControls, ({ get, run }) => {
    const choices = ['0.5', '0.75', '1'].map(value => ({
      value,
      setAttribute(name, state) {
        this[name] = state;
      },
    }));
    get('rate-menu').querySelectorAll = () => choices;
    const displayedRate = value => {
      run('showRate')(value);
      return get('rate').value;
    };
    expectAll.equal(displayedRate('0.75'), '0.75').equal(get('rate').getAttribute('aria-label'), '播放速度，0.75×');
    expectAll
      .deepEqual(
        choices.map(c => c['aria-checked']),
        ['false', 'true', 'false']
      )
      .equal(displayedRate('4'), '0.75');
  });
function landscapeWatch(width, height, video, bar) {
  const { root, get, run } = editor({ width, height });
  Object.assign(root.dataset, { phone: 'wide', mode: 'watch', video: 'frame' });
  root.clientHeight = height;
  get('video-frame').getBoundingClientRect = () => ({ height: video });
  const sync = run('syncPhoneWatchRows');
  function measure(timing = 0) {
    get('timing-bar').getBoundingClientRect = () => ({ height: timing });
    sync(get('timing-bar'), get('video-frame'), { getBoundingClientRect: () => ({ height: bar }) });
    return root.hasAttribute('data-ph-bar-right');
  }
  return { root, measure };
}
suite.from(
  'landscape watch measures the normal grid again when timing opens, wraps or closes',
  () => landscapeWatch(667, 375, 225, 52),
  ({ root, measure }) => {
    let timingHeight = 80;
    Object.defineProperty(root, 'scrollHeight', {
      get() {
        // Left stack fits at 225 + 56 + 52px. Expanded grid scroll height was 387px.
        expectAll
          .equal(root.hasAttribute('data-ph-bar-right'), false, 'test fit in the original column')
          .equal(root.style.get('--ph-timing-h'), timingHeight + 'px');
        return timingHeight === 80 ? 387 : 375;
      },
    });
    expectAll
      .equal(measure(timingHeight), true)
      .equal(measure(timingHeight), true, 'a resize notification after moving the bar leaves it there');
    timingHeight = 44;
    assert.equal(measure(timingHeight), false, 'an open single timing row fits');
    timingHeight = 0;
    assert.equal(measure(timingHeight), false, 'folding timing restores the usual left bar');
  }
);
suite
  .rows(
    'landscape watch moves the band beside the player before the bar leaves the foot',
    () => [
      // Safari leaves 292px for 200 + 69, without band.
      [292, true, false, 'the band heads the lyrics, the bar stays along the foot'],
      [350, false, false, 'with room the band stays under the player'],
      [250, false, true, 'only when the player and the bar cannot stack does the bar move beside the list'],
      [292, false, false, 'the cheers only under the lyrics keep no room for the band', 'off'],
    ],
    ([height, band, bar, why, shown = 'on']) => {
      const { root, measure } = landscapeWatch(874, height, 200, 69);
      root.dataset.band = shown;
      const beside = () => root.hasAttribute('data-ph-band-right');
      Object.defineProperty(root, 'scrollHeight', {
        get: () => Math.max(height, 200 + (beside() || shown === 'off' ? 0 : 56) + 69),
      });
      const barRight = measure();
      expectAll.equal(beside(), band, `${height}px: ${why}`).equal(barRight, bar, `${height}px: ${why}`);
    }
  )
  .from(
    'phone blur commits the signed start once, desktop blur and Escape abandon it',
    openControls,
    ({ run, get, root, key, transport }) => {
      const input = get('video-start-edit');
      input.select = () => {};
      run(`wireStartEdit(); status = () => {}; const written = [];
    setStart = value => { written.push(value); transport.videoOffset = value; };`);
      function edit(value, press) {
        if (value !== undefined) {
          get('video-mark-at').click();
          input.value = value;
        }
        if (press) key('video-start-edit', press);
        input.dispatchEvent(new Event('blur'));
        return transport.videoOffset;
      }
      assert.equal(edit('-1:02.5'), 2);
      root.dataset.phone = 'tall';
      for (const [value, seconds] of [
        ['-1.25', -1.25],
        ['1:02.4', 62.4],
      ])
        expectAll.equal(edit(value), seconds).equal(input.hidden, true);
      expectAll.equal(edit('bad'), 62.4).equal(input.hidden, false);
      input.value = '5';
      assert.equal(edit(undefined, 'Escape'), 62.4);
      edit('-0.5', 'Enter');
      assert.deepEqual([...run('written')], [-1.25, 62.4, -0.5]);
    }
  )
  .from(
    'saving commits a focused phone video start through its blur handler',
    openControls,
    ({ run, get, root, transport }) => {
      root.dataset.phone = 'tall';
      const field = get('video-start-edit');
      Object.assign(field, {
        select: () => {},
        matches: () => true,
        blur: () => field.dispatchEvent(new Event('blur')),
      });
      run('wireStartEdit(); status = () => {}; setStart = value => { transport.videoOffset = value; };');
      get('video-mark-at').click();
      field.value = '6';
      field.focus();
      run('commitPendingFields()');
      assert.equal(transport.videoOffset, 6);
    }
  )
  .from(
    'an oversized local cheer stops at the first byte over the limit and still names the file',
    openControls,
    async ({ run, get }) => {
      const limit = require('../lib/cheer').MAX_BYTES,
        read = [];
      run('const clearTimeout = () => {};');
      const part = size => ({
        size,
        name: 'large.cheer.json',
        slice: (from, end) => part(end - from),
        async arrayBuffer() {
          read.push(size);
          return new ArrayBuffer(Math.min(size, limit + 1));
        },
      });
      for (const extra of [1, limit, 2 ** 32]) {
        expectAll.equal(await run('importCheer')(part(limit + extra)), false).equal(read.at(-1), limit + 1);
        assert.match(get('status').textContent, /无法打开“large\.cheer\.json”.*512 KB/);
      }
    }
  )
  .from(
    'a Liveglow link supplies its decoded chart to incoming draft creation',
    () => require('../lib/handoff'),
    async H => {
      const { newChart, serialize } = require('../lib/editor'),
        chart = JSON.parse(serialize(newChart(cue.song(120, '合成曲', '合成组合'), '')));
      const made = await H.encode({ chart }),
        hash = '#draft=' + made.payload;
      const page = editor({ hash, search: '?cheer=%2Fcheers%2Fa.cheer.json' });
      assert.equal(page.run('location.hash'), hash);
      page.run(
        'globalThis.opened = []; bring = async read => { opened.push((await read()).chart.song.title); return true; };'
      );
      expectAll
        .equal(await page.run(`receiveDraftPayload(${JSON.stringify(made.payload)})`), true)
        .deepEqual([...page.run('opened')], ['合成曲']);
      assert.equal(page.run('globalThis.__cbArrival'), undefined);
    }
  )
  .from(
    'a repeated lyric in a warning follows playback time, choosing the earlier line at a tie',
    openControls,
    ({ run }) => {
      const warning = run(`(offset, start) => {
    const text = '合成的重复句';
    state.lyrics = { lines: [12, 18, 24].map(start => ({ start, text })) };
    state.ed = { chart: { offset, members: [], events: [{ kind: 'call', text, start }] } };
    return issueParts({ code: 'lyricOverlap', path: 'events[0].text' }, chart());
  }`);
      for (let offset = -10; offset <= 10; offset += 0.5)
        for (const [time, hit] of [
          [12, 12],
          [15, 12],
          [15.5, 18],
          [21, 18],
          [21.5, 24],
        ]) {
          const { where, detail } = warning(offset, time + offset),
            example = JSON.stringify({ offset, time, hit });
          assert.ok(where.includes(' · 0:' + time.toFixed(1) + ' · '), example);
          assert.equal(detail, '「合成的重复句」 · 撞上歌词 0:' + hit + '.0「合成的重复句」', example);
        }
    }
  )
  .from(
    'the issues panel gives the checks in the page language, places included',
    () => editorMessages(),
    zh => {
      const ja = {
        locale: 'ja',
        messages: {
          ...zh.messages,
          'messages.issue.notJSON': '合成：読めません',
          'messages.place.member': '合成：メンバー {n}',
          'messages.place.join': '{place} / {sentence}',
        },
      };
      const { run } = editor({ messages: ja });
      const parts = JSON.parse(
        run(
          `JSON.stringify(issueParts({ code: 'notJSON', path: 'members[1].name', error: true }, { events: [], credits: {} }))`
        )
      );
      assert.deepEqual(parts, { index: null, where: '合成：メンバー 2', sentence: '合成：読めません', detail: '' });
      assert.equal(
        run(`issueText({ code: 'notJSON', path: 'members[1].name' })`),
        '合成：メンバー 2 / 合成：読めません'
      );
      assert.equal(
        editor().run(`issueText({ code: 'notJSON', path: 'members[1].name' })`),
        '第 2 位成员：这不是有效的应援文件，内容无法读取。',
        'Keep Chinese source text'
      );
    }
  );
function shareVideoPanel(videos, referenced = false) {
  // Restore a raw draft before checking controls and download.
  const { get, run, document } = editor(),
    list = get('share-videos-list');
  get('share-dialog').open = true;
  document.querySelector = () => ({ value: 'unsure' });
  get('share-repost').checked = referenced;
  get('share-link').value = 'https://example.com/source';
  get('share-author').value = '合成作者';
  get('share-citations').value = '';
  run(`
    const formatTime = String;
    const draft = E.newChart({ title: '合成曲', artist: '合成组合', duration: 90 }, '合成作者');
    draft.videos = ${JSON.stringify(videos)};
    if (${referenced}) {
      draft.credits.permission = 'public-only';
      draft.credits.sources = [{ kind: 'video', url: 'https://example.com/source' }];
    }
    const stored = drafts.save("fixture", { chart: draft }).value;
    state.ed = new lib['editor-model'].CheerEditor(drafts.read(stored.id).value.chart);
    documentDraft.open(stored, draftRecord());
    syncSource = renderIssues = renderAll = status = () => {};
    accountless = { refresh(eligible) { $('share-submit').disabled = !eligible; } };
    renderShare();
  `);
  const control = (index, tag) => list.children[index].querySelector(tag);
  return { get, run, list, document, control, videos: () => JSON.parse(run('JSON.stringify(chart().videos || [])')) };
}
const brokenVideo = cue.niconico('sm0'),
  pagedVideo = { platform: 'niconico', id: 'sm9', page: 2 };
const timedVideo = cue.niconico('sm9', 12),
  validVideo = cue.youtube('Synth0Video', 3),
  sourceNotePanel = () => shareVideoPanel([pagedVideo], true);
const selectKind = (control, value) => {
  control.value = value;
  control.dispatch('change');
};
suite
  .from(
    'share rows retain unplayable draft entries in the order used by the warning',
    () => shareVideoPanel([brokenVideo, pagedVideo]),
    ({ get, list, control }) => {
      expectAll
        .equal(get('share-videos').hidden, false)
        .equal(list.children.length, 2)
        .match(list.children[0].textContent, /第 1 个对时视频.*编号不对/);
      expectAll.match(list.children[1].textContent, /第 2 个对时视频.*分 P/).equal(get('share-submit').disabled, true);
      control(0, 'button').click();
      assert.match(list.children[0].textContent, /第 1 个对时视频.*分 P/);
      control(0, 'button').click();
      expectAll.equal(get('share-videos').hidden, true).equal(get('share-submit').disabled, false);
    }
  )
  .test('removing the second share row preserves the first start of the same video', () => {
    const { get, control, videos } = shareVideoPanel([timedVideo, { ...timedVideo, start: 25 }]);
    assert.equal(get('share-submit').disabled, true);
    control(1, 'button').click();
    expectAll.deepEqual(videos(), [timedVideo]).equal(get('share-submit').disabled, false);
  })
  .from(
    'share enables the source note download for a public-only draft with an unusable video',
    sourceNotePanel,
    ({ get }) => {
      assert.equal(get('share-download').disabled, false);
      expectAll
        .equal(get('share-download').textContent, editorMessages().messages['editor.share.downloadNote'])
        .equal(get('share-submit').disabled, true);
    }
  )
  .from(
    'share review refreshes rows and the outcome on undo and redo',
    () => shareVideoPanel([brokenVideo, validVideo]),
    ({ run, get, list, control, videos }) => {
      control(0, 'button').click();
      run('undo()');
      expectAll.equal(list.children.length, 2).equal(get('share-submit').disabled, true);
      run('redo()');
      expectAll.equal(list.children.length, 1).equal(get('share-submit').disabled, false);
      run('undo()');
      control(1, 'button').click();
      assert.deepEqual(videos(), [brokenVideo]);
    }
  )
  .from(
    'share review discards a stale removal when only the start has changed',
    () => shareVideoPanel([timedVideo]),
    ({ run, control, videos }) => {
      const stale = control(0, 'button');
      run('state.ed.edit(draft => { draft.videos[0].start = 25; })');
      stale.click();
      expectAll.deepEqual(videos(), [{ ...timedVideo, start: 25 }]).match(control(0, 'span').textContent, /25/);
    }
  )
  .from(
    'share review ignores a stale kind control after redo removes its row',
    () => shareVideoPanel([brokenVideo, validVideo]),
    ({ run, control, videos }) => {
      const stale = control(1, 'select');
      control(0, 'button').click();
      run('undo(); redo();');
      selectKind(stale, 'mv');
      assert.deepEqual(videos(), [validVideo]);
    }
  )
  .test('share review preserves the focused select across successive kind changes', () => {
    const { control, document, videos } = shareVideoPanel([cue.niconico('sm9')]),
      kind = control(0, 'select');
    kind.focus();
    for (const [value, label] of [
      ['mv', 'MV'],
      ['live', '现场'],
    ]) {
      selectKind(kind, value);
      expectAll.equal(control(0, 'select'), kind).equal(document.activeElement, kind).equal(videos()[0].kind, value);
      assert.ok(control(0, 'span').textContent.includes(label));
    }
  })
  .from(
    'share review shows the validator warning even when the outcome is a source note',
    sourceNotePanel,
    ({ control }) => assert.match(control(0, 'span').textContent, /第 1 个对时视频.*分 P 只用于 Bilibili/)
  );
suite
  .test('share review restores select focus by index when a changed start requires rebuilding rows', () => {
    const { control, document, run, videos } = shareVideoPanel([timedVideo]),
      stale = control(0, 'select');
    stale.focus();
    run('state.ed.edit(draft => { draft.videos[0].start = 25; })');
    selectKind(stale, 'mv');
    expectAll
      .deepEqual(videos(), [{ platform: 'niconico', id: 'sm9', start: 25 }])
      .equal(document.activeElement, control(0, 'select'));
  })
  .test('share review names the video and its ordinal on removal and kind controls', () => {
    const { control } = shareVideoPanel([brokenVideo, cue.niconico('sm9')]);
    assert.match(control(0, 'button').getAttribute('aria-label') || '', /移除.*第 1 个视频.*niconico sm0/);
    assert.match(control(1, 'button').getAttribute('aria-label') || '', /移除.*第 2 个视频.*niconico sm9/);
    assert.match(control(1, 'select').getAttribute('aria-label'), /第 2 个视频.*niconico sm9/);
  })
  .from(
    'an unavailable word never becomes content in a saved file',
    () => editor({ messages: null, missingWords: 'quiet' }),
    ({ run }) => {
      assert.equal(run("fileWord('editor.share.unheardNote')"), null);
      run(`globalThis.CB_MESSAGES = ${JSON.stringify(editorMessages())}`);
      assert.equal(run("fileWord('editor.share.unheardNote')"), editorMessages().messages['editor.share.unheardNote']);
    }
  )
  .test('suggestion cards and gap rows speak the page language, and say in Chinese what lib/suggest.js says', () => {
    const S = require('../lib/suggest'),
      V = require('../lib/lyricsview');
    const zh = editor();
    zh.run(
      `state.lyrics = { lines: [{ start: 15.4, text: 'a' }, { start: 30, text: 'b' }, { start: 52.6, text: 'c' }] };`
    );
    const gaps = [
      { kind: 'intro', start: 0, end: 15.4 },
      { kind: 'interlude', start: 61.2, end: 75, barStart: 61.2, bars: 8 },
      { kind: 'chorusLead', start: 125, end: 133.6 },
    ];
    for (const gap of gaps) {
      const title = S.GAP_TITLES[gap.kind];
      const span = `${Math.trunc(gap.start / 60)}:${String(Math.trunc(gap.start) % 60).padStart(2, '0')}–${Math.trunc(gap.end / 60)}:${String(Math.trunc(gap.end) % 60).padStart(2, '0')}`;
      const expected = `${title} · ${span} · ${gap.bars !== undefined ? `${gap.bars} 小节` : `${Math.round(gap.end - gap.start)} 秒`}`;
      assert.equal(
        zh.run(`suggestionSummary(${JSON.stringify(gap)})`),
        expected,
        'the Chinese summary as lib/suggest.js writes it'
      );
    }
    const rows = [
      { before: 0, start: 0, end: 15.4 },
      { before: 2, start: 40, end: 52.6 },
      { before: 3, start: 200, end: 210 },
      { before: 1 },
    ];
    for (const row of rows) assert.equal(zh.run(`gapLabel(${JSON.stringify(row)})`), V.gapLabel(row, 3));

    const messages = {
      ...editorMessages().messages,
      'editor.mix.gap.intro': 'Intro',
      'editor.mix.confidence.gapOnly': 'Gap only',
      'editor.mix.summarySeconds': {
        one: '{title} · {span} · {count} second',
        other: '{title} · {span} · {count} seconds',
      },
      'editor.mix.suggestionLabel': 'Suggestion: {summary}',
      'editor.mix.suggestSeconds': { one: '{title} {count} s', other: '{title} {count} s' },
      'editor.timeline.gapSeconds': { one: '{name} · {count} second', other: '{name} · {count} seconds' },
    };
    const en = editor({ messages: { locale: 'en', messages } });
    en.run(
      `state.lyrics = { lines: [{ start: 15.4, text: 'a' }, { start: 30, text: 'b' }, { start: 52.6, text: 'c' }] };`
    );
    const card = JSON.parse(
      en.run(`(() => {
    const node = ghostTag({ suggestion: { id: 'intro-0', gap: { kind: 'intro', title: '前奏', start: 0, end: 15 }, candidates: [], confidence: 'gapOnly', confidenceTitle: '只标空位', summary: '前奏 · 0:00–0:15 · 15 秒' } });
    return JSON.stringify({ label: node.getAttribute('aria-label'), text: node.textContent });
  })()`)
    );
    expectAll
      .equal(card.label, 'Suggestion: Intro · 0:00–0:15 · 15 seconds')
      .doesNotMatch(card.text, /[前奏只标空位秒]/u)
      .match(card.text, /Intro 15 s/);
    expectAll
      .match(card.text, /Gap only/)
      .equal(en.run(`gapLabel({ before: 0, start: 0, end: 15 })`), 'Intro · 15 seconds');
  })
  .from('restoring a native source accepts the same path as the envelope', openControls, ({ run }) => {
    const path = 'cheers/Group/Song#/File.cheer.json';
    assert.ok(require('../lib/handoff').validSourcePath(path));
    assert.equal(run('safeLibraryPath(' + JSON.stringify(path) + ')'), path);
  })
  .from(
    'restoring analysis for a different same-length recording keeps the typed grid',
    openControls,
    ({ run, transport }) => {
      Object.assign(transport, { kind: 'audio', duration: () => 90 });
      run(`state.audioName = 'A.wav'; saveDraft = () => {}; rememberManualGrid({ bpm: 102, anchor: 1 });
    state.audioName = 'B.wav'; state.autoGrid = { bpm: 95 }; setGrid = () => {};
    status = () => {}; $('grid-dialog').close = () => {}; restoreAutoGrid();`);
      assert.equal(run('typedForThisAudio()'), false);
      run("state.audioName = 'A.wav'");
      assert.ok(run('typedForThisAudio()'));
      assert.equal(run('state.manualGrid.bpm'), 102);
      transport.duration = () => 95;
      assert.equal(run('typedForThisAudio()'), false);
    }
  )
  .from(
    '视频记忆不按没打完的歌名写：焦点还在歌名或艺人框时留着，离开后的保存才写',
    () => videoHistory('Star', 'Group\nStar'),
    ({ run, storage, get, key, existing }) => {
      for (const id of ['song-title', 'song-artist']) {
        get(id).focus();
        run('saveDraft(true); finishSave();');
        assert.equal(storage.get(key), existing, id);
      }
      get('song-album').focus();
      run('finishSave()');
      assert.equal(JSON.parse(storage.get(key))['Group\nStar'].link.id, 'Synth1Video');
    }
  )
  .rows(
    'a failed player keeps the latest alignment even before the length arrives',
    () => [-80, -12.5, 0, 1, 33.75],
    offset => {
      const { run, transport } = videoHistory('New', 'Old', 0),
        state = run('state');
      Object.assign(transport, {
        setRate() {},
        useVideo(_, start) {
          this.kind = 'video';
          this.videoOffset = start;
        },
        useSilent() {
          this.kind = 'silent';
          this.videoOffset = 0;
        },
      });
      state.video.again = { offset: 7 };
      run('refreshVideo = () => {}');
      run('followPlayer')(state.video, { duration: () => 0, destroy() {} }, offset, true);
      assert.equal(run('chart().song.duration'), 0);
      transport.videoOffset = offset + 0.25;
      run('videoFailed(state.video, "connection")');
      expectAll.equal(state.video.again.offset, offset + 0.25).equal(state.video.again.marked, true);
    }
  )
  .rows(
    'corrupt video history cannot block the draft',
    () => [null, 'unknown', { toString: 1, valueOf: 2 }, 7],
    at => {
      const { run, storage, key } = videoHistory('Current', 'Older');
      storage.set(key, JSON.stringify({ Older: { link: cue.youtube('Synth0Video'), at }, Broken: null }));
      run('saveDraft(true); finishSave()');
      const history = JSON.parse(storage.get(key));
      expectAll.equal(history.Older.at, at === 7 ? 7 : 0).equal(history.Broken, undefined);
      assert.equal(run('drafts.read(documentDraft.current.id).value.chart.song.title'), 'Current');
    }
  )
  .rows(
    'a late video duration preserves how the song was made, including on disk',
    () => [false, true],
    watched => {
      const { run, transport } = videoHistory('Late', 'Older', 0);
      Object.assign(transport, { kind: 'video', duration: () => 90 });
      run(`watched => {
    syncSource = renderAll = () => {};
    state.watched = watched; documentDraft.open(null, draftRecord()); fillLengthFromVideo(90); finishSave();
  }`)(watched);
      const read = () => run('drafts.read(documentDraft.current.id).value'),
        saved = read();
      expectAll.equal(run('state.watched'), watched).equal(saved.chart.song.duration, 90).equal(saved.watched, watched);
      run("updateSong({ title: 'Hand edit' }); finishSave()");
      assert.equal(read().watched, true);
    }
  )
  .from(
    'video history refuses to overwrite other songs after a read failure',
    () => videoHistory('B', 'A'),
    ({ run, storage, key, existing }) => {
      run(`const oldRead = localStorage.getItem; localStorage.getItem = () => { throw Error(); };
    rememberVideo(); localStorage.getItem = oldRead;`);
      assert.equal(storage.get(key), existing);
    }
  );
