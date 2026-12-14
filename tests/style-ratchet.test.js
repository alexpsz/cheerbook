'use strict';
const { suite, assert, expectAll } = require('./helpers.cjs'),
  { scan, compare, ratchet, declarations, cssQuotes } = require('../tools/check-styles');
const tokens = 'site/tokens.css',
  audit = (css, definitions = '', file = 'site/sample.css') => scan({ [tokens]: definitions, [file]: css });
suite
  .test('counts raw values in all six dimensions, including functions, shorthands and nested branches', () => {
    const result = audit(
      `@media (orientation: portrait) { @supports (display: grid) {
    a { border-radius: calc(var(--cb-r) + 2px); font: 500 11px/1.5 system-ui;
      border-inline: 1px solid tomato; background: linear-gradient(var(--cb-c), oklch(.6 .2 20));
      box-shadow: var(--cb-s), 0 1px 3px currentColor; filter: drop-shadow(0 2px 3px currentColor);
      z-index: calc(var(--cb-z) + 4); transition: opacity var(--cb-t), transform 140ms;
      animation: glow 1s ease-out; }
  } }`,
      ':root { --cb-r: 1rem; --cb-c: red; --cb-s: 0 2px 2px black; --cb-z: 1; --cb-t: .2s; }'
    );
    assert.deepEqual(result.errors, []);
    assert.deepEqual(
      result.entries.map(row => row[0]),
      ['color', 'color', 'duration', 'duration', 'font-size', 'radius', 'shadow', 'shadow', 'z-index']
    );
    expectAll.equal(new Set(result.entries.map(row => row[2])).size, 1).ok(result.entries[0][2].includes('@supports'));
  })
  .test('delegation, system paint, reset values, font weight/leading and non-design dimensions add no debt', () => {
    const result = audit(
      `section { --local: var(--cb-c); background: var(--local); border: 1px solid currentColor;
    outline: 2px solid CanvasText; padding: 12px; border-radius: var(--cb-r); z-index: auto;
    font: 700 var(--cb-f)/1.55 system-ui; font-size: inherit;
    transition: opacity var(--cb-t); animation-duration: var(--cb-t);
    text-shadow: none; box-shadow: var(--cb-s); }
    article { content: "red; { --typo: 1; var(--typo) }"; background-image: url("data:image/svg+xml;#fff"); }
    /* fake { color: red; z-index: 1; } */`,
      ':root { --cb-c: tomato; --cb-r: 12px; --cb-z: 2; --cb-f: 1rem; --cb-t: 140ms; --cb-s: 0 2px 3px #000; }'
    );
    expectAll.deepEqual(result.errors, []).deepEqual(result.entries, []);
  })
  .from(
    'a local alias and a var fallback cannot conceal a new hardcoded value',
    () =>
      audit(
        `.box { --first: 17px; --second: var(--first); font-size: var(--second);
    background: var(--cb-paint, rgb(2 3 4)); border-radius: var(--cb-rounding, 50%); }`,
        ':root { --cb-paint: black; --cb-rounding: 12px; }'
      ),
    ({ errors, entries }) => {
      expectAll
        .deepEqual(errors, [])
        .deepEqual(
          entries.map(e => e[0]),
          ['color', 'font-size', 'radius']
        )
        .equal(entries.find(e => e[0] === 'font-size')[5], '17px');
    }
  )
  .test('validates references in the token sheet, nested fallbacks, dark, contrast and phone branches', () => {
    const { errors } = audit(
      `article { color:var(--cb-dark); outline-color:var(--unknown, var(--cb-root));
      background:var(--cb-root, var(--missing)); }
    #editor:not([data-phone]) a {color:var(--cb-phone);}
    #editor[data-phone] a {color:var(--cb-phone);}
    @media (prefers-color-scheme: dark) {
      article {color:var(--cb-dark); border-color:var(--cb-contrast);}
      @media (prefers-contrast: more) { article {border-color:var(--cb-contrast);} }
    }
    section { --optional: red; color: var(--optional, var(--cb-root)); }`,
      `:root {--cb-root: black; --cb-broken: var(--typo);}
    #editor[data-phone] {--cb-phone:var(--cb-root);}
    @media (prefers-color-scheme: dark) { :root {--cb-dark:white;}
      @media (prefers-contrast: more) { :root {--cb-contrast:yellow;} } }`
    );
    expectAll.equal(errors.length, 6).ok(errors.some(e => e.file === tokens));
    assert.equal(errors.filter(e => e.property === 'color' && e.selector.includes('data-phone')).length, 1);
  })
  .from(
    'a declaration in another document, a more selective state or reversed ancestry cannot supply a value',
    () =>
      scan({
        [tokens]: ':root:not(.night){--cb-bright:black;}',
        'site/editor/editor.css':
          '.unit .item {--inside:green;} .item .unit {color:var(--inside);} :root {color:var(--cb-bright);}',
        'site/submit/embed.css': 'p {color:var(--inside);}',
      }),
    result => {
      assert.equal(result.errors.length, 3);
      assert.deepEqual(result.errors.map(e => e.file).sort(), [
        'site/editor/editor.css',
        'site/editor/editor.css',
        'site/submit/embed.css',
      ]);
    }
  )
  .test('registered CSSOM inputs need a write in the client of the consuming stylesheet', () => {
    const files = {
      'site/editor/editor.css': '.unit { color:var(--member); }',
      'site/submit/embed.css': '.unit { color:var(--member); }',
    };
    assert.equal(scan(files, {}).errors.length, 2);
    const result = scan(files, { 'site/editor/app.js': "el.style.setProperty('--member', color);" });
    expectAll.equal(result.errors.length, 1).equal(result.errors[0].file, 'site/submit/embed.css');
  })
  .test('component-level token redefinitions and a new global design variable are rejected', () => {
    const result = audit(
      '.unit {--cb-established: var(--cb-other);} :root {--new: red;}',
      ':root {--cb-established:red; --cb-other:green;}'
    );
    assert.equal(result.errors.length, 2);
  })
  .test(
    'ratchet compares identities and multiplicities; retirement on one surface cannot mask a new value on another',
    () => {
      const before = audit('p {font-size:13px;font-size:13px;} @media (width < 40rem){p {font-size:13px;}}').entries;
      const after = audit('p {font-size:13px;} @media (width > 40rem){p {font-size:13px;}}').entries;
      expectAll.deepEqual(compare(before, before), []).deepEqual(
        compare(after, before)
          .map(c => c.delta)
          .sort(),
        [-1, -1, 1]
      );
      expectAll
        .deepEqual(
          compare(after, []).map(c => c.delta),
          [1, 1]
        )
        .deepEqual(
          compare([], before)
            .map(c => c.delta)
            .sort(),
          [-1, -2]
        );
    }
  )
  .test('a sibling cannot transmit a variable, and only confirmed editor descendants inherit editor aliases', () => {
    const result = scan(
      {
        [tokens]: '.editor {--cb-paper: white;}',
        'site/editor/editor.css': `.handle {--local:red;}
      .handle + .outside {color:var(--local);} .inside {background:var(--cb-paper);}
      body {color:var(--cb-paper);} header {color:var(--cb-paper);} footer .shared {color:var(--cb-paper);}
      #editor + .sibling {color:var(--cb-paper);} #editor .inside {color:var(--cb-paper);} `,
      },
      {},
      {
        'site/editor/page.html': '<div class="editor" id="editor"><b class="inside shared"></b></div>',
        shell: '<footer><a class="shared"></a></footer>',
      }
    );
    expectAll.equal(result.errors.length, 5).equal(result.errors.filter(e => e.selector.includes('.inside')).length, 0);
  })
  .test('effective root values reject self and mutual cycles, including one introduced only by dark mode', () => {
    const result = audit(
      'p {color:var(--cb-a);}',
      `:root {--cb-a:var(--cb-b);--cb-b:white;}
    @media (prefers-color-scheme: dark){ :root {--cb-b:var(--cb-a);} }
    @media (prefers-contrast: more){ :root {--cb-fixed:var(--cb-fixed, black);} }`
    );
    expectAll.equal(result.errors.length, 2).ok(result.errors.every(e => e.reason.includes('循环')));
  })
  .from(
    'image and paint shorthands include named and functional stops in vendor masks, markers and border images',
    () =>
      audit(
        `i {
    -webkit-mask-image: linear-gradient(black, transparent);
    mask: linear-gradient(var(--cb-shade), #abc 50%);
    border-image: conic-gradient(azure, orange) 1;
    list-style: inside linear-gradient(var(--cb-shade), rgb(2 3 4));
    -webkit-text-stroke: 1px red;
    mask-border-source: radial-gradient(currentColor, var(--cb-shade)); }
    i::before { content: "orange"; }`,
        ':root {--cb-shade:gray;}'
      ),
    ({ errors, entries }) => {
      expectAll
        .deepEqual(errors, [])
        .equal(entries.length, 5)
        .ok(entries.every(row => row[0] === 'color'));
    }
  )
  .test('public roles require coverage on the reading branch even when optional component data can fall back', () => {
    const result = audit(
      `p {color:var(--cb-night, currentColor); background:var(--local, transparent);}
    .panel {--local:currentColor;} @media (prefers-color-scheme: dark){a {color:var(--cb-night);}}`,
      '@media (prefers-color-scheme: dark){:root {--cb-night:white;}}'
    );
    expectAll.equal(result.errors.length, 1).equal(result.errors[0].value, 'var(--cb-night, currentColor)');
  })
  .from(
    'all pages share public design roles; a local layout variable stays with its component',
    () => ({
      [tokens]: ':root {--cb-paper:white;}',
      'site/components.css': '.group {--row-gap:.5rem; color:var(--cb-paper); gap:var(--row-gap);}',
      'site/home.css': '.group article {gap:var(--row-gap); background:var(--cb-paper);}',
    }),
    sheets => {
      assert.deepEqual(scan(sheets), { entries: [], errors: [] });
      const invalid = scan({ ...sheets, [tokens]: sheets[tokens] + ':root {--old-paper:var(--cb-paper);}' });
      expectAll.equal(invalid.errors.length, 1).equal(invalid.errors[0].property, '--old-paper');
    }
  )
  .from(
    'rewriting the inventory together with the CSS cannot grow a historical allowance',
    () => audit('p {font-size:12px;}').entries,
    before => {
      const more = audit('p {font-size:12px;font-size:12px;} i {border-radius:5px;}').entries;
      const historical = [{ ref: 'base', rows: before }],
        masked = ratchet(more, more, historical);
      expectAll.equal(masked.changes.length, 0).deepEqual(
        masked.growth.map(change => change.delta),
        [1, 1]
      );
      assert.equal(ratchet(before, before, [{ ref: 'head', rows: more }, ...historical]).growth.length, 0);
      assert.deepEqual(ratchet([], [], historical), { changes: [], growth: [] });
      for (const initial of [[{ ref: 'base', rows: null }], []]) {
        // The initial inventory must be exact even without a historical ceiling.
        expectAll
          .deepEqual(ratchet(more, more, initial), { changes: [], growth: [] })
          .ok(ratchet(more, before, initial).changes.length > 0);
      }
    }
  )
  .test('strings and attribute values read the same in single, double or no quotes', () => {
    const sheet = [
      '#editor[data-phone="tall"][data-ph-seg] {--key-h:1rem;}',
      "#editor[data-phone='wide'][data-mode=edit][data-ph-seg] {--key-h:2rem;}",
      '#editor[data-phone][data-ph-seg] .stick {height:var(--key-h);}',
    ];
    assert.deepEqual(audit(sheet.join('\n'), '', 'site/editor/editor.css').errors, []);
    const result = audit(sheet.slice(1).join('\n'), '', 'site/editor/editor.css');
    expectAll
      .equal(result.errors.length, 1)
      .equal(result.errors[0].selector, '#editor[data-phone][data-ph-seg] .stick');
    const written = "/* Don't read this. */ a[data-x='y'] { grid-template-areas: 'x y' 'z w'; content: 'say \"hi\"'; }";
    assert.deepEqual(
      declarations('site/a.css', written).map(r => [r.selector, r.value]),
      [
        ['a[data-x="y"]', '"x y" "z w"'],
        ['a[data-x="y"]', `'say "hi"'`],
      ]
    );
    assert.equal(
      cssQuotes(written),
      `/* Don't read this. */ a[data-x="y"] { grid-template-areas: "x y" "z w"; content: 'say "hi"'; }`
    );
  })
  .test('ordinary property names are case-insensitive and custom-property names are case-sensitive', () => {
    const result = audit('p {FONT-SIZE:17px; CoLoR:var(--brand);}', ':root {--cb-Brand:red;}');
    expectAll
      .deepEqual(
        result.entries.map(e => [e[0], e[4]]),
        [['font-size', 'font-size']]
      )
      .equal(result.errors.length, 1);
  });
