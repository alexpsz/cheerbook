'use strict'; // Track the cover from the home page click through the editor's first frame to the loaded video.
const {
  cue,
  suite,
  integers,
  checkEach,
  test,
  assert,
  expectAll,
  fakeClock,
  repoText: read,
  vm,
} = require('./helpers.cjs');
const { editorAppSource } = require('./fixtures/editor-words'),
  B = require('../lib/browse'),
  { createDocument } = require('./fixtures/dom.cjs');
const { compileEditor, editorAsset } = require('./fixtures/editor-script.cjs'),
  headScript = editorAsset('cover-sync.js');
const { flat } = require('./fixtures/source.cjs'),
  { cssQuotes } = require('../tools/check-styles');
const ID = 'Synthetic01',
  PATH = '/cheers/合成组合/合成之歌/合成作者.cheer.json',
  SRC = `https://i.ytimg.com/vi/${ID}/mqdefault.jpg`;
suite
  .from(
    'a cover note keeps only what the editor may draw, for a YouTube video',
    () => B.playIntent(PATH, cue.youtube(ID), 1000),
    intent => {
      const note = B.coverNote(intent, { palette: 'blue', initial: '合', scale: 0.05123456, src: SRC });
      assert.deepEqual(note, { path: PATH, id: ID, at: 1000, palette: 'blue', initial: '合', scale: 0.0512, src: SRC });
      // An image of another video, another host or another size name is never passed on; the sleeve still is.
      [
        `https://i.ytimg.com/vi/Synthetic02/mqdefault.jpg`,
        `https://example.com/vi/${ID}/mqdefault.jpg`,
        `https://i.ytimg.com/vi/${ID}/default.jpg`,
        42,
      ].forEach(src => assert.equal(B.coverNote(intent, { src }).src, undefined, String(src)));
      expectAll
        .equal(B.coverNote(intent, { palette: 'green' }).palette, 'rose')
        .equal(B.coverNote(intent, { scale: 3 }).scale, undefined);
      assert.equal(
        B.coverNote(B.playIntent(PATH, cue.bilibili('BV1xx411c7mD'), 1000), {}),
        null,
        'No Bilibili cover or ready note'
      );
      const own = B.playIntent(PATH, 'own', 1000);
      expectAll
        .equal(B.coverNote(own, {}), null, 'Require the chosen card ID for a personal video')
        .equal(B.coverNote(own, { id: ID }).id, ID);
      assert.equal(B.coverNote(null, { id: ID }), null);
    }
  )
  .from(
    'the editor’s head script uses the same keys and rules as lib/browse.js',
    () => headScript,
    source => {
      assert.ok(
        !read('site/editor/cover-sync.js').includes(".get('cheer')"),
        'the first frame uses the built shared URL reader'
      );
      assert.ok(source.includes(`var KEY = '${B.COVER_KEY}';`));
      assert.ok(source.includes(`var PLAY_KEY = '${B.PLAY_KEY}';`));
      assert.ok(source.includes(`var TTL = ${B.PLAY_TTL};`));
      assert.ok(source.includes(`var HOME = ${B.HOME_PATH};`));
      assert.ok(source.includes(`var SRC = ${B.COVER_SRC};`));
    }
  );
/** Runs cover-sync.js against a fake page; `parse()` then adds the editor's video area as the parser would. */
function syncPage({
  note,
  intent,
  search = '?cheer=' + encodeURIComponent(PATH),
  referrer = 'https://cheerbook.example.com/',
  now = 2000,
  hash = '',
  reduced = false,
  arriving = null,
} = {}) {
  const session = new Map();
  if (note !== undefined) session.set(B.COVER_KEY, typeof note === 'string' ? note : JSON.stringify(note));
  if (intent !== undefined) session.set(B.PLAY_KEY, JSON.stringify(intent));
  const listeners = {},
    nodes = {};
  let observer = null;
  const document = createDocument(),
    element = document.createElement,
    head = document.head;
  Object.assign(document, {
    referrer,
    activeViewTransition: arriving,
    getElementById: id => nodes[id] ?? null,
    querySelectorAll: () => [],
    addEventListener() {},
  });
  const window = {
    sessionStorage: {
      getItem: k => (session.has(k) ? session.get(k) : null),
      removeItem: k => session.delete(k),
      setItem: (k, v) => session.set(k, v),
    },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    matchMedia: query => ({ matches: reduced && query === '(prefers-reduced-motion: reduce)' }),
  };
  vm.runInContext(
    headScript,
    vm.createContext({
      window,
      document,
      location: { search, hash, origin: 'https://cheerbook.example.com' },
      URL,
      URLSearchParams,
      MutationObserver: class {
        constructor(fn) {
          observer = fn;
        }
        observe() {}
        disconnect() {
          observer = null;
        }
      },
      Date: { now: () => now },
    })
  );
  return {
    attrs: document.documentElement.attributes,
    session,
    listeners,
    head,
    window,
    parse() {
      nodes['editor'] = element('div');
      nodes['video-panel'] = Object.assign(element('section'), { hidden: true });
      nodes['video-frame'] = element('div');
      observer?.();
      return nodes;
    },
  };
}
const goodNote = () => ({ path: PATH, id: ID, at: 1000, palette: 'blue', initial: '合', scale: 0.05, src: SRC });
const goodIntent = () => B.playIntent(PATH, cue.youtube(ID), 1000),
  clicked = options => syncPage({ note: goodNote(), intent: goodIntent(), ...options });
suite
  .from(
    'the head script draws the clicked cover before the first frame, once',
    () => clicked(),
    page => {
      expectAll.equal(page.attrs.get('data-cover'), 'loading').ok(page.attrs.has('data-cover-morph'));
      assert.equal(page.session.has(B.COVER_KEY), false, 'taken at once');
      expectAll
        .equal(page.session.has(B.PLAY_KEY), true, 'the play intent stays for the editor')
        .equal(page.head.children[0].rel, 'expect');
      const nodes = page.parse();
      expectAll.equal(nodes['video-panel'].hidden, false).equal(nodes.editor.dataset.video, 'frame');
      const [cover] = nodes['video-frame'].children;
      expectAll.equal(cover.id, 'video-cover').equal(cover.dataset.palette, 'blue');
      const [sleeve, img] = cover.children;
      expectAll
        .equal(sleeve.children[0].textContent, '合')
        .equal(sleeve.children[0].style.getPropertyValue('font-size'), '5.000cqw');
      expectAll.equal(img.src, SRC).equal(page.window.__cbCover.id, ID).equal(page.window.__cbCover.element, cover);
    }
  )
  .rows(
    'the editor accepts only a validated thumbnail of the video actually clicked',
    () => [SRC.replace(ID, 'SynthCover1'), SRC.replace('i.ytimg.com', 'example.com')],
    src => {
      const [cover] = clicked({ note: { ...goodNote(), src } }).parse()['video-frame'].children;
      expectAll
        .equal(cover.children.length, 1)
        .equal(cover.children[0].className, 'video-cover-sleeve')
        .equal(cover.children[0].children[0].textContent, '合');
    }
  )
  .from(
    'less motion asked for: the editor draws nothing over its player, and the note is still taken away',
    () => clicked({ reduced: true }),
    page => {
      expectAll
        .equal(page.attrs.has('data-cover'), false)
        .equal(page.session.has(B.COVER_KEY), false)
        .deepEqual(page.parse()['video-frame'].children, []);
    }
  )
  .from(
    'without the image the same sleeve is drawn, and no image is asked for',
    () => goodNote(),
    note => {
      delete note.src;
      assert.equal(clicked({ note }).parse()['video-frame'].children[0].children.length, 1);
    }
  )
  .from(
    'a note for another page, too old, from elsewhere or without its play intent draws nothing and is dropped',
    () => ({
      'another file': { search: '?cheer=' + encodeURIComponent('/cheers/a/b/c.cheer.json') },
      'too old': { now: 1000 + B.PLAY_TTL + 1 },
      'from the future': { now: 999 },
      'not from the home page': { referrer: 'https://cheerbook.example.com/mix/' },
      'from another site': { referrer: 'https://example.com/' },
      'a draft in the address': { hash: '#draft=x' },
      'no play intent': { intent: undefined },
      'another video chosen': { intent: B.playIntent(PATH, cue.youtube('Synthetic02'), 1000) },
      'another click': { intent: goodIntent(), note: { ...goodNote(), at: 999 } },
      broken: { note: '{' },
    }),
    cases => {
      checkEach(
        Object.entries(cases),
        ([name, options]) => clicked(options),
        (page, [name, options]) => {
          expectAll.equal(page.attrs.has('data-cover'), false, name).equal(page.session.has(B.COVER_KEY), false, name);
          assert.deepEqual(page.parse()['video-frame'].children, [], name);
        }
      );
    }
  )
  .from(
    'no transition ever leaves the editor, and one into it runs only to show a cover',
    () => [],
    skipped => {
      const transition = name => ({
        skipTransition: () => skipped.push(name),
        ready: Promise.resolve(),
        finished: Promise.resolve(),
      });
      const plain = syncPage({});
      plain.listeners.pageswap({ viewTransition: transition('leave') });
      plain.listeners.pagereveal({ viewTransition: transition('plain arrival') });
      clicked().listeners.pagereveal({ viewTransition: transition('cover arrival') });
      assert.deepEqual(skipped, ['leave', 'plain arrival']);
    }
  );
let createCover, READY_HOLD, STALL; // The hand-over, with a fake frame and fake timers.
test.before(async () => {
  ({ createCover, READY_HOLD, STALL } = await require('./fixtures/editor-module.cjs')('cover'));
});
function covered({ morph = false } = {}) {
  const document = createDocument(),
    make = document.createElement;
  document.documentElement.setAttribute('data-cover', 'loading');
  const attrs = document.documentElement.attributes,
    play = make('button'),
    frame = make('div'),
    element = make('div');
  document.getElementById = id => (id === 'play' ? play : null);
  frame.append(element);
  const clock = fakeClock();
  if (morph) attrs.set('data-cover-morph', '');
  const cover = createCover({ id: ID, element }, { ...clock.timers, fadeMs: () => 0 });
  const page = {
    // Keep the boolean returned by cover.track separate from the phase after a playback change.
    element,
    frame,
    attrs,
    document,
    play,
    get problem() {
      return element.querySelector('.video-cover-problem');
    },
    advance(ms) {
      clock.advance(ms / 1000);
      return cover.phase;
    },
    show(video) {
      cover.track(video);
      return cover.phase;
    },
  };
  return { page, cover };
}
const video = (mode, extra = {}) => ({ mode, link: cue.youtube(ID), ...extra }),
  openCover = () => covered();
suite
  .from(
    'a ready player that is not playing takes over after a short hold, never only on playing',
    openCover,
    ({ page, cover }) => {
      let redraws = 0;
      cover.bind({ changed: () => redraws++ });
      assert.equal(cover.track(null), true, 'before the editor decides, no video yet is only the start');
      expectAll
        .equal(cover.track(video('youtube', { loading: true })), true)
        .equal(cover.track(video('youtube', { player: { paused: true } })), true);
      expectAll.equal(cover.phase, 'ready').equal(page.advance(READY_HOLD - 1), 'ready');
      expectAll
        .equal(page.advance(1), 'gone')
        .equal(page.element.parentNode, null)
        .equal(page.attrs.has('data-cover'), false);
      return Promise.resolve().then(() => assert.equal(redraws, 1));
    }
  )
  .from('a player already playing takes over at once', openCover, ({ page }) =>
    assert.equal(page.show(video('youtube', { player: { paused: false } })), 'gone')
  );
suite
  .from(
    'nothing ready in time, or a failure, says so on the cover; retry waits again; a late player still takes over',
    openCover,
    ({ page, cover }) => {
      const retried = [];
      cover.bind({
        words: key => '«' + key + '»',
        retry: () => {
          retried.push(cover.track(null));
          cover.track(video('youtube', { loading: true }));
        },
      });
      cover.track(video('youtube', { loading: true }));
      assert.equal(page.advance(STALL), 'failed');
      const problem = page.problem;
      assert.equal(problem.children[0].textContent, '«editor.cover.failed»');
      const [again, open] = problem.children[1].children;
      assert.equal(again.textContent, '«editor.video.retry»');
      expectAll.equal(open.href, `https://www.youtube.com/watch?v=${ID}`).equal(open.rel, 'noopener noreferrer');
      again.dispatch('click');
      expectAll
        .deepEqual(retried, [true], 'the moment without a video while retrying is not a close')
        .equal(cover.phase, 'waiting');
      expectAll
        .equal(page.problem, null)
        .equal(page.show(video('failed', { failure: 'embedDisabled' })), 'failed')
        .equal(cover.failure, 'embedDisabled');
      expectAll.equal(page.show(video('youtube', { player: { paused: true } })), 'ready').equal(page.problem, null);
    }
  )
  .test('another video, none once decided, or a close removes the cover at once', () => {
    checkEach(
      Object.entries({
        'another video': [video('youtube', { link: cue.youtube('Synthetic02') })],
        'a Bilibili video': [{ mode: 'bilibili', link: { platform: 'bilibili', bvid: 'BV1xx411c7mD' } }],
        'closed after loading': [video('youtube', { loading: true }), null],
      }),
      ([name, steps]) => covered(),
      ({ cover }, [name, steps]) => {
        for (const step of steps) cover.track(step);
        expectAll.equal(cover.phase, 'gone', name).equal(cover.holding(), false, name);
      }
    );
    const { page, cover } = covered();
    expectAll.equal(cover.settle(null), false, 'the editor decided to load nothing').equal(page.advance(STALL), 'gone');
  })
  .from(
    'with no cover every call holds nothing',
    () => createCover(null),
    cover => {
      expectAll
        .equal(cover.track(video('youtube', { loading: true })), false)
        .equal(cover.settle(null), false)
        .equal(cover.holding(), false);
    }
  )
  .from(
    'the home page names only the clicked cover, and drops it with the choice',
    () => flat(read('site/browse.js')),
    source => {
      assert.match(source, /intent\.explicit \|\| \(onCover && leaveByCover\(link, tile, intent\)\)/);
      assert.match(source, /const dropIntent = \(\) => \{[^{}]*B\.COVER_KEY[^{}]*unname\(\); \}/); // Within its own body.
      // The clicked cover's transition is left to run, with its interruption taken; any other is skipped.
      assert.match(
        source,
        /addEventListener\('pageswap', event => \{ if \(named\) B\.quietTransition\(event\.viewTransition\); else B\.skipTransition\(event\.viewTransition\); \}\)/
      );
      ['site/home.css', 'site/editor/editor.css'].forEach(file =>
        // Neither page opts in under reduced motion.
        assert.match(
          flat(cssQuotes(read(file))),
          /@media \(prefers-reduced-motion: no-preference\) \{\s*@view-transition \{ navigation: auto; \}\s*\}/,
          file
        )
      );
    }
  )
  .from(
    'the wait for a player counts from when the editor starts loading it, not from the page’s start',
    openCover,
    ({ page, cover }) => {
      assert.equal(page.advance(STALL * 2), 'waiting', 'the editor is still fetching the file');
      cover.track(video('youtube', { loading: true }));
      expectAll.equal(page.advance(STALL - 1), 'waiting').equal(page.advance(1), 'failed');
    }
  )
  .from(
    'the editor’s own retry keeps the cover over the new load; the end clears the transition mark',
    () => covered({ morph: true }),
    ({ page, cover }) => {
      cover.track(video('failed', { failure: 'failed' }));
      cover.again(() => {
        cover.track(null);
        cover.track(video('youtube', { loading: true }));
      });
      expectAll.equal(cover.phase, 'waiting').equal(page.problem, null);
      expectAll
        .equal(page.show(video('youtube', { player: { paused: false } })), 'gone')
        .equal(page.attrs.has('data-cover-morph'), false);
    }
  )
  .from(
    'the editor’s hooks: watching taken ahead for a cover never hides a phone’s own watch entry or a chosen mode',
    () => flat(editorAppSource()),
    app => {
      // Ahead of the file, only the mark and the size; setMode once the file is in.
      assert.match(
        app,
        /if \(cover\.holding\(\) && !incomingHash && [^{};]*\) \{ root\.dataset\.mode = 'watch'; sizeVideo\(\); \}/
      );
      // The phone's watch entry reads the switch, not the mark, so it still calls setMode.
      assert.match(
        app,
        /if \(entry === 'watch' && \$\('mode-watch'\)\.getAttribute\('aria-checked'\) !== 'true'\) setMode\(true\);/
      );
      // Only a mark that no setMode followed goes back to editing, before the cover settles.
      assert.match(
        app,
        /if \(\$\('mode-watch'\)\.getAttribute\('aria-checked'\) !== String\(root\.dataset\.mode === 'watch'\)\) setMode\(false\);\s*cover\.settle\(state\.video\);/
      );
      // The cover's retry loads the video afresh, whether it failed or is still trying to connect.
      assert.match(
        app,
        /retry: \(\) => \{ const video = state\.video; if \(video && \(video\.mode === 'failed' \|\| video\.loading\) && video\.link\) loadVideo\(/
      );
    }
  )
  .rows(
    'an error just after ready still wins: the cover offers retry instead of fading away',
    () => integers(0, READY_HOLD - 1),
    ms => {
      const { page } = covered();
      assert.equal(page.show(video('youtube', { player: { paused: true } })), 'ready');
      page.advance(ms);
      assert.equal(page.show(video('failed', { failure: 'embedDisabled' })), 'failed');
      expectAll
        .equal(page.advance(READY_HOLD * 2), 'failed', 'the hand-over waiting to start was cancelled')
        .ok(page.problem);
    }
  )
  .test('focus on the cover’s buttons goes somewhere stable when they go', () => {
    let { page, cover } = covered();
    cover.bind({ words: key => key });
    cover.track(video('youtube', { loading: true }));
    page.advance(STALL);
    const [again] = page.problem.children[1].children;
    again.focus();
    again.dispatch('click');
    assert.equal(page.document.activeElement, page.element, 'Focus the connecting cover during a keyboard retry');
    expectAll
      .equal(page.element.attributes.get('role'), 'status')
      .equal(page.element.attributes.get('aria-label'), 'editor.video.connectingYoutube');
    assert.equal(page.element.attributes.has('aria-hidden'), false);
    const iframe = Object.assign(page.document.createElement('iframe'), {
      focus() {
        page.document.activeElement = this;
      },
    });
    page.frame.append(iframe);
    expectAll
      .equal(page.show(video('youtube', { player: { paused: false } })), 'gone')
      .equal(page.document.activeElement, iframe);
    ({ page, cover } = covered());
    cover.track(video('failed', { failure: 'failed' }));
    const [, open] = page.problem.children[1].children;
    open.focus();
    cover.track(video('youtube', { player: { paused: true } }));
    assert.equal(
      page.document.activeElement,
      page.play,
      'If the player recovers before its frame arrives, move focus from YouTube to Play'
    );
  })
  .from(
    'while YouTube’s player script is still on its way the cover says it is connecting, and offers retry only on a real failure',
    openCover,
    ({ page, cover }) => {
      let connecting = true;
      const retried = [];
      cover.bind({ words: key => key, connecting: () => connecting, retry: () => retried.push(true) });
      cover.track(video('youtube', { loading: true }));
      assert.equal(page.advance(STALL), 'waiting', 'not failed: the request is still out');
      let box = page.problem;
      expectAll.equal(box.dataset.kind, 'connecting').equal(box.attributes.get('role'), 'status');
      assert.equal(box.children[0].textContent, 'editor.video.connectingYoutube');
      assert.deepEqual(
        box.children[1].children.map(child => child.textContent),
        ['editor.cover.open'],
        'no retry while connecting'
      );
      page.advance(STALL);
      assert.equal(page.problem, box, 'A second stall must keep the existing connection message');
      box.children[1].children[0].focus();
      assert.equal(page.show(video('failed', { failure: 'failed' })), 'failed', 'Treat a script timeout as a failure');
      box = page.problem;
      assert.equal(box.dataset.kind, 'failed');
      const [again] = box.children[1].children;
      assert.equal(again.textContent, 'editor.video.retry');
      assert.equal(page.document.activeElement, again, 'focus on the replaced message goes to the new first control');
      const { page: late, cover: other } = covered();
      let still = true;
      other.bind({ words: key => key, connecting: () => still });
      other.track(video('youtube', { loading: true }));
      late.advance(STALL);
      assert.equal(
        late.problem.dataset.kind,
        'connecting',
        'Stay in connecting state while the script is still loading'
      );
      still = false;
      expectAll.equal(late.advance(STALL), 'failed').equal(late.problem.dataset.kind, 'failed');
    }
  )
  .from(
    'Enter on retry: the focused cover stays the same node while the editor empties the area and loads again',
    openCover,
    ({ page, cover }) => {
      const { clearVideoFrame } = compileEditor('app-video.js', 'clearVideoFrame').runInNewContext({
        lib: { browse: B, cheer: require('../lib/cheer') },
        cover,
        $: id => (id === 'video-frame' ? page.frame : null),
      });
      const player = page.document.createElement('div');
      let during = null;
      cover.bind({
        words: key => key,
        retry: () => {
          // loadVideo removes the failed player before installing the replacement.
          clearVideoFrame();
          cover.track(null);
          page.frame.prepend(player);
          cover.track(video('youtube', { loading: true }));
          during = page.document.activeElement;
        },
      });
      const old = page.document.createElement('iframe');
      page.frame.prepend(old);
      cover.track(video('failed', { failure: 'failed' }));
      const [again] = page.problem.children[1].children;
      again.focus();
      again.dispatch('click');
      expectAll
        .equal(during, page.element, 'focus was on the cover while the editor reloaded')
        .equal(page.document.activeElement, page.element);
      expectAll
        .equal(page.element.removed || 0, 0, 'the cover was never taken out')
        .equal(page.element.parentNode, page.frame);
      expectAll
        .equal(old.parentNode, null, 'the old player went')
        .deepEqual(page.frame.children, [player, page.element])
        .equal(cover.phase, 'waiting');
      cover.track(video('youtube', { player: { paused: false } }));
      assert.equal(cover.owns(page.element), false, 'Release ownership when the cover goes away');
    }
  );
suite.from(
  'the editor empties the video area around the cover, and tells the cover whether YouTube is still connecting',
  () => flat(editorAppSource()),
  app => {
    assert.equal((app.match(/clearVideoFrame\(\);/g) || []).length, 2, 'closeVideo and videoFailed');
    expectAll
      .match(app, /if \(!cover\.owns\(child\)\) child\.remove\(\)/)
      .match(app, /connecting: \(\) => youtubeAPILoading\(\)/);
    assert.match(
      flat(read('site/editor/youtube.js')),
      /if \(!child\.classList\?\.contains\('video-cover'\)\) child\.remove\(\);\s*container\.prepend\(holder\);/
    );
  }
);
/** A transition whose `ready` records what is attached to it. */ function heldTransition() {
  const caught = [];
  return {
    caught,
    skipped: 0,
    skipTransition() {
      this.skipped++;
    },
    finished: Promise.resolve(),
    ready: {
      catch: fn => {
        caught.push(fn);
      },
    },
  };
}
suite
  .from(
    'an interrupted page transition is taken quietly; any other failure is still reported',
    () => heldTransition(),
    transition => {
      B.quietTransition(transition);
      const [taken] = transition.caught;
      assert.equal(typeof taken, 'function');
      // What browsers reject `ready` with when a transition is skipped, given up or timed out.
      for (const name of ['AbortError', 'InvalidStateError', 'TimeoutError'])
        assert.equal(taken(new DOMException('synthetic', name)), undefined, name);
      assert.throws(() => taken(new TypeError('synthetic')), TypeError);
      assert.throws(() => taken(new DOMException('synthetic', 'DataError')), { name: 'DataError' });
      for (const none of [null, undefined, {}]) assert.doesNotThrow(() => B.quietTransition(none));
    }
  )
  .test(
    'the editor takes its arriving transition before the first frame, where the browser may already give it up',
    () => {
      checkEach(
        [{ note: goodNote(), intent: goodIntent() }, {}],
        () => heldTransition(),
        (arriving, options) => {
          // Both cases precede pagereveal.
          const page = syncPage({ ...options, arriving });
          expectAll
            .equal(arriving.caught.length, 1, 'taken as the script runs')
            .equal(arriving.skipped, 0, 'and left to the page reveal to keep or skip');
          assert.equal(typeof page.listeners.pagereveal, 'function');
        }
      );
      assert.doesNotThrow(() => syncPage({ arriving: undefined })); // No active transition or no activeViewTransition API.
      // Every place that takes a transition's interruption goes through the one function.
      for (const file of ['site/editor/cover-sync.js', 'site/browse.js'])
        assert.doesNotMatch(read(file), /ready\??\.catch\(/, file);
    }
  );
