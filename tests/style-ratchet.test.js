'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scan, compare, ratchet } = require('../tools/check-styles');

const tokens = 'site/tokens.css';
function audit(css, definitions = '', file = 'site/sample.css') {
  return scan({ [tokens]: definitions, [file]: css });
}

test('counts raw values in all six dimensions, including functions, shorthands and nested branches', () => {
  const result = audit(`@media (orientation: portrait) { @supports (display: grid) {
    a { border-radius: calc(var(--r) + 2px); font: 500 11px/1.5 system-ui;
      border-inline: 1px solid tomato; background: linear-gradient(var(--c), oklch(.6 .2 20));
      box-shadow: var(--s), 0 1px 3px currentColor; filter: drop-shadow(0 2px 3px currentColor);
      z-index: calc(var(--z) + 4); transition: opacity var(--t), transform 140ms;
      animation: glow 1s ease-out; }
  } }`, ':root { --r: 1rem; --c: red; --s: 0 2px 2px black; --z: 1; --t: .2s; }');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.entries.map(row => row[0]), ['color','color','duration','duration','font-size','radius','shadow','shadow','z-index']);
  assert.equal(new Set(result.entries.map(row => row[2])).size, 1);
  assert.ok(result.entries[0][2].includes('@supports'));
});

test('delegation, system paint, reset values, font weight/leading and non-design dimensions add no debt', () => {
  const result = audit(`section { --local: var(--c); background: var(--local); border: 1px solid currentColor;
    outline: 2px solid CanvasText; padding: 12px; border-radius: var(--r); z-index: auto;
    font: 700 var(--f)/1.55 system-ui; font-size: inherit;
    transition: opacity var(--t); animation-duration: var(--t);
    text-shadow: none; box-shadow: var(--s); }
    article { content: "red; { --typo: 1; var(--typo) }"; background-image: url("data:image/svg+xml;#fff"); }
    /* fake { color: red; z-index: 1; } */`,
    ':root { --c: tomato; --r: 12px; --z: 2; --f: 1rem; --t: 140ms; --s: 0 2px 3px #000; }');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.entries, []);
});

test('a local alias and a var fallback cannot conceal a new hardcoded value', () => {
  const { errors, entries } = audit(`.box { --first: 17px; --second: var(--first); font-size: var(--second);
    background: var(--paint, rgb(2 3 4)); border-radius: var(--rounding, 50%); }`,
    ':root { --paint: black; --rounding: 12px; }');
  assert.deepEqual(errors, []);
  assert.deepEqual(entries.map(e => e[0]), ['color', 'font-size', 'radius']);
  assert.equal(entries.find(e => e[0] === 'font-size')[5], '17px');
});

test('validates references in the token sheet, nested fallbacks, dark, contrast and phone branches', () => {
  const { errors } = audit(`article { color:var(--dark); outline-color:var(--unknown, var(--root));
      background:var(--root, var(--missing)); }
    #editor:not([data-phone]) a {color:var(--phone);}
    #editor[data-phone] a {color:var(--phone);}
    @media (prefers-color-scheme: dark) {
      article {color:var(--dark); border-color:var(--contrast);}
      @media (prefers-contrast: more) { article {border-color:var(--contrast);} }
    }
    section { color: var(--optional, var(--root)); }`,
    `:root {--root: black; --broken: var(--typo);}
    .choice { --optional: red; } #editor[data-phone] {--phone:var(--root);}
    @media (prefers-color-scheme: dark) { :root {--dark:white;}
      @media (prefers-contrast: more) { :root {--contrast:yellow;} } }`);
  assert.equal(errors.length, 6);
  assert.ok(errors.some(e => e.file === tokens));
  assert.equal(errors.filter(e => e.property === 'color' && e.selector.includes('data-phone')).length, 1);
});

test('a declaration in another document, a more selective state or reversed ancestry cannot supply a value', () => {
  const result = scan({
    [tokens]: ':root:not(.night){--bright:black;}',
    'site/editor/editor.css': '.unit .item {--inside:green;} .item .unit {color:var(--inside);} :root {color:var(--bright);}',
    'site/submit/embed.css': 'p {color:var(--inside);}',
  });
  assert.equal(result.errors.length, 3);
  assert.deepEqual(result.errors.map(e => e.file).sort(), ['site/editor/editor.css','site/editor/editor.css','site/submit/embed.css']);
});

test('registered CSSOM inputs need a write in the client of the consuming stylesheet', () => {
  const files = { 'site/editor/editor.css': '.unit { color:var(--member); }', 'site/submit/embed.css': '.unit { color:var(--member); }' };
  assert.equal(scan(files, {}).errors.length, 2);
  const result = scan(files, {'site/editor/app.js': "el.style.setProperty('--member', color);"});
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].file, 'site/submit/embed.css');
});

test('component-level token redefinitions and a new global design variable are rejected', () => {
  const result = audit('.unit {--established: var(--other);} :root {--new: red;}', ':root {--established:red; --other:green;}');
  assert.equal(result.errors.length, 2);
});

test('ratchet compares identities and multiplicities; retirement on one surface cannot mask a new value on another', () => {
  const before = audit('p {font-size:13px;font-size:13px;} @media (width < 40rem){p {font-size:13px;}}').entries;
  const after = audit('p {font-size:13px;} @media (width > 40rem){p {font-size:13px;}}').entries;
  assert.deepEqual(compare(before,before), []);
  assert.deepEqual(compare(after,before).map(c => c.delta).sort(), [-1,-1,1]);
  assert.deepEqual(compare(after,[]).map(c => c.delta), [1,1]);
  assert.deepEqual(compare([],before).map(c => c.delta).sort(), [-1,-2]);
});

test('a sibling cannot transmit a variable, and only confirmed editor descendants inherit editor aliases', () => {
  const result = scan({ [tokens]: '.editor {--paper: white;}',
    'site/editor/editor.css': `.handle {--local:red;}
      .handle + .outside {color:var(--local);} .inside {background:var(--paper);}
      body {color:var(--paper);} header {color:var(--paper);} footer .shared {color:var(--paper);}
      #editor + .sibling {color:var(--paper);} #editor .inside {color:var(--paper);} ` },
    {}, { 'site/editor/page.html': '<div class="editor" id="editor"><b class="inside shared"></b></div>', shell: '<footer><a class="shared"></a></footer>' });
  assert.equal(result.errors.length, 5);
  assert.equal(result.errors.filter(e => e.selector.includes('.inside')).length, 0);
});

test('effective root values reject self and mutual cycles, including one introduced only by dark mode', () => {
  const result = audit('p {color:var(--a);}', `:root {--a:var(--b);--b:white;}
    @media (prefers-color-scheme: dark){ :root {--b:var(--a);} }
    @media (prefers-contrast: more){ :root {--fixed:var(--fixed, black);} }`);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every(e => e.reason.includes('循环')));
});

test('image and paint shorthands include named and functional stops in vendor masks, markers and border images', () => {
  const { errors, entries } = audit(`i {
    -webkit-mask-image: linear-gradient(black, transparent);
    mask: linear-gradient(var(--shade), #abc 50%);
    border-image: conic-gradient(azure, orange) 1;
    list-style: inside linear-gradient(var(--shade), rgb(2 3 4));
    -webkit-text-stroke: 1px red;
    mask-border-source: radial-gradient(currentColor, var(--shade)); }
    i::before { content: "orange"; }`, ':root {--shade:gray;}');
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 5);
  assert.ok(entries.every(row => row[0] === 'color'));
});

test('public roles require coverage on the reading branch even when optional component data can fall back', () => {
  const result = audit(`p {color:var(--cb-night, currentColor); background:var(--local, transparent);}
    .panel {--local:currentColor;} @media (prefers-color-scheme: dark){a {color:var(--cb-night);}}`,
    '@media (prefers-color-scheme: dark){:root {--cb-night:white;}}');
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].value, 'var(--cb-night, currentColor)');
});

test('migrated sheets use public design roles and can still inherit component layout data', () => {
  const sheets = {
    [tokens]: ':root {--cb-paper:white; --bg:var(--cb-paper); --legacy-paint:var(--cb-paper);}',
    'site/style.css': 'section {background:var(--bg); color:var(--legacy-paint);}',
    'site/components.css': '.group {--row-gap:.5rem; color:var(--cb-paper); gap:var(--row-gap);}',
    'site/home.css': '.group article {gap:var(--row-gap); background:var(--cb-paper);}',
  };
  const valid = scan(sheets);
  assert.deepEqual(valid.errors, []);
  assert.deepEqual(valid.entries, []);
  for (const file of ['site/components.css', 'site/home.css']) {
    const extra = '@media (prefers-color-scheme: dark) {article {--local:var(--legacy-paint); color:var(--local); background:var(--cb-paper, var(--bg));}}';
    const invalid = scan({ ...sheets, [file]: sheets[file] + extra });
    assert.deepEqual(invalid.errors.map(e => [e.file, e.property]), [[file, '--local'], [file, 'background']]);
    assert.deepEqual(invalid.entries, []);
  }
});

test('rewriting the inventory together with the CSS cannot grow a historical allowance', () => {
  const before = audit('p {font-size:12px;}').entries;
  const more = audit('p {font-size:12px;font-size:12px;} i {border-radius:5px;}').entries;
  const historical = [{ ref: 'base', rows: before }];
  const masked = ratchet(more, more, historical);
  assert.equal(masked.changes.length, 0);
  assert.deepEqual(masked.growth.map(change => change.delta), [1, 1]);
  assert.equal(ratchet(before, before, [{ ref: 'head', rows: more }, ...historical]).growth.length, 0);
  assert.deepEqual(ratchet([], [], historical), { changes: [], growth: [] });
  // At the first introduction of the list there is no historical ceiling, but it must still
  // agree exactly with the CSS; likewise for an unpacked source tree with no Git metadata.
  for (const initial of [[{ ref: 'base', rows: null }], []]) {
    assert.deepEqual(ratchet(more, more, initial), { changes: [], growth: [] });
    assert.ok(ratchet(more, before, initial).changes.length > 0);
  }
});

test('ordinary property names are case-insensitive and custom-property names are case-sensitive', () => {
  const result = audit('p {FONT-SIZE:17px; CoLoR:var(--brand);}', ':root {--Brand:red;}');
  assert.deepEqual(result.entries.map(e => [e[0], e[4]]), [['font-size', 'font-size']]);
  assert.equal(result.errors.length, 1);
});
