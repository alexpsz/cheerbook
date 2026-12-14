'use strict';
const { suite, assert, ROOT, repoText, vm } = require('./helpers.cjs'),
  { maskLiterals } = require('../tools/check-cjk');
const { editorAppFiles, editorSource } = require('./fixtures/editor-words');
const { scriptBody, exportList } = require('./fixtures/editor-script.cjs'),
  { filesIn } = require('../tools/files-in');
// One import statement as prettier lays it out: a default name, or a braced list that may run over several lines.
const IMPORT = /^import ([\w$]+|\{[^}]*\}) from '\/editor\/([\w.-]+\.js)';$/;
// Every statement that starts with `import`, through its semicolon and the rest of that line.
const IMPORTS = /^[ \t]*import\b[^;]*;.*$/gm;
// An import or re-export from a relative path, also when its braced list runs over several lines, and import('./…').
const RELATIVE =
  /^\s*(?:import|export)\b[^'";]*?\bfrom\s*['"]\.{1,2}\/[^'"\n]*['"]|^\s*import\s*['"]\.{1,2}\/[^'"\n]*['"]|\bimport\(\s*['"]\.{1,2}\//gm;
// A top-level statement and the lines that continue it: prettier indents those or starts them with a closing bracket.
const CONTINUED = String.raw`(?:\n[ \t)\]}].*)*`;
const DECLARATION = new RegExp(String.raw`^(?:let|const) (.+${CONTINUED})`, 'gm');
const EXPORT = new RegExp(String.raw`^export (.+${CONTINUED})`, 'gm');
const LOCAL_ONLY = {
  'app.js': ['fileName'], // start.
  'app-timeline.js': [
    'moves', // renderSelected.
    'start', // ghostTag.
  ],
  'app-phone.js': [
    'frame', // sizeVideo.
    'rows', // sticksFitRows.
    'select', // focusField and wirePhoneLanguage.
    'start', // syncTiming.
  ],
  'app-members.js': [
    'commit', // wireMemberOrder's nested finish.
    'position', // insertNameCall.
    'rows', // wireMemberOrder.
    'select', // syncGroupPreset and openMemberOrder.
    'start', // renderHeldTags, placeAt and rowActions.
  ],
  'app-video.js': [
    'start', // Shared video start state across player loading, manual timing, file rows and saving.
  ],
  'app-drafts.js': ['rows'], // refreshDraftList.
  'app-motion.js': ['duration'], // closeMenu's destructuring.
  'app-menus.js': ['frame', 'start'], // The player's box in syncModal, videoMenuPosition and wireMenu; wireMenu's `start` option.
};
const ASSIGNMENTS = new Set('= += -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??= ++ --'.split(' '));
function* topLevelNames(code, exported = false) {
  // Exported and local declarations can each bind multiple names.
  for (const [, name] of code.matchAll(/^(?:async )?function ([\w$]+)\(/gm)) yield name;
  for (const [, declaration] of code.matchAll(DECLARATION)) {
    let depth = 0,
      binding = true;
    for (const [token, fields] of declaration.matchAll(
      /;[ \t]*(?:const|let)\b|[{\[]([^{}\[\]]*)[}\]](?=\s*=)|[\w$]+|[()[\]{},]/g
    )) {
      if (exported && depth === 0 && token.startsWith(';')) break;
      if (binding && fields !== undefined)
        yield* fields
          .split(',')
          .map(field => field.split(':').at(-1).trim())
          .filter(Boolean);
      else if (binding) yield token;
      if ('([{'.includes(token)) depth++;
      if (')]}'.includes(token)) depth--;
      binding = depth === 0 && (token === ',' || token.startsWith(';'));
    }
  }
}
const bindings = list =>
  list
    .replace(/[{}]/g, '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => part.split(/\s+as\s+/));
function moduleStatements(source, pattern = IMPORTS) {
  const code = maskLiterals(source);
  return [...source.matchAll(pattern)].filter(m =>
    /^\s*(?:import|export)\b/.test(code.slice(m.index, m.index + m[0].length))
  );
}
const files = new Map(editorAppFiles().map(name => [name, editorSource(name)]));
suite.rows(
  'exports end at the first statement while local declarations continue',
  () => ['let', 'const'],
  kind => {
    const code = maskLiterals(
      `const make = () => { let inner = 1; return inner; }, label = '; let quoted'; ${kind} { x: other } = obj;`
    );
    assert.deepEqual([...topLevelNames(code)], ['make', 'label', 'other']);
    assert.deepEqual([...topLevelNames(code, true)], ['make', 'label']);
  }
);
suite.test('module syntax is removed whatever its layout, keeping every line', () => {
  const source = [
    "import lib from '/editor/lib.js';",
    'import {',
    '  a,',
    '  b as c,',
    "} from '/editor/dom.js'; // Both names come from the page.",
    'export const d = lib.d;',
    'export {',
    '  d as e,',
    '};',
    'await globalThis.CBLocale?.ready;',
    'a(c, d);',
    '',
  ].join('\n');
  const body = scriptBody(source);
  assert.equal(body.split('\n').length, source.split('\n').length);
  assert.doesNotThrow(() => new vm.Script(body));
  assert.deepEqual(body.split('\n').filter(Boolean), ['const d = lib.d;', 'a(c, d);']);
  const imports = moduleStatements(source).map(([statement]) => IMPORT.exec(statement)?.slice(1));
  assert.deepEqual(imports, [['lib', 'lib.js'], undefined], 'A comment after an import is not part of the rule');
  assert.deepEqual(
    moduleStatements(source.replace(' // Both names come from the page.', '')).map(([statement]) =>
      bindings(IMPORT.exec(statement)[1])
    ),
    [[['lib']], [['a'], ['b', 'c']]]
  );
  const relative = source.replace('/editor/dom.js', './dom.js');
  assert.deepEqual(
    moduleStatements(relative, RELATIVE).map(([statement]) => statement.split('\n')[0]),
    ['import {']
  );
  const declared =
    'const first = 1,\n  second = () => {\n    const inner = 2;\n  };\nexport const third = [\n  4,\n],\n  fourth = 5;\n';
  assert.deepEqual([...topLevelNames(scriptBody(declared))], ['first', 'second', 'third', 'fourth']);
  assert.deepEqual(
    [...topLevelNames(Array.from(declared.matchAll(EXPORT), m => m[1]).join('\n'), true)],
    ['third', 'fourth']
  );
});
suite.rows(
  'each editor app file compiles after removing module syntax and locale await',
  () => files,
  ([file, source]) => assert.doesNotThrow(() => new vm.Script(scriptBody(source), { filename: file }))
);
suite.rows(
  'editor app imports are whole statements from absolute editor paths',
  () => files,
  ([file, source]) => {
    for (const [statement] of moduleStatements(source)) assert.match(statement, IMPORT, file);
  }
);
suite
  .rows(
    'no page script imports by a relative path',
    () => filesIn(ROOT, 'site'),
    file => {
      // Only absolute imports pin the deployed version.
      if (!file.endsWith('.js')) return;
      const relative = moduleStatements(repoText(file), RELATIVE)[0] ?? null;
      assert.equal(relative, null, `${file}: ${relative && relative[0]}`);
    }
  )
  .from(
    'editor app names have one owner and cross-module references use their exported bindings',
    () => [new Map(), new Map()],
    ([modules, owners]) => {
      for (const [file, source] of files) {
        const masked = maskLiterals(source),
          code = scriptBody(masked);
        const exported = new Set([
          ...topLevelNames(Array.from(masked.matchAll(EXPORT), m => m[1]).join('\n'), true),
          ...Array.from(masked.matchAll(exportList)).flatMap(match =>
            bindings(match[1]).map(([name, alias]) => alias ?? name)
          ),
        ]);
        modules.set(file, { code, exported });
        for (const name of topLevelNames(code)) {
          assert.ok(
            !owners.has(name) || owners.get(name) === file,
            name + ' is declared by ' + owners.get(name) + ' and ' + file
          );
          owners.set(name, file);
        }
      }
      for (const [file, source] of files) {
        const imported = new Map();
        for (const [statement] of moduleStatements(source)) {
          const match = IMPORT.exec(statement);
          if (!match) continue;
          const [, list, target] = match;
          for (const [name, alias] of bindings(list)) {
            if (/^app(?:-[\w-]+)?\.js$/.test(target))
              assert.ok(
                modules.get(target)?.exported.has(name),
                file + ' imports missing export ' + name + ' from ' + target
              );
            imported.set(alias ?? name, target);
          }
        }
        const tokens = Array.from(
          modules
            .get(file)
            .code.matchAll(/[\w$]+|(?:>>>|>>|<<|\*\*|&&|\|\||\?\?)=|[+\-*/%&|^]=|\+\+|--|===|==|=>|!=|<=|>=|\S/g),
          match => match[0]
        );
        for (const [index, name] of tokens.entries()) {
          const owner = owners.get(name);
          if ((!owner && !imported.has(name)) || LOCAL_ONLY[file]?.includes(name)) continue;
          const before = tokens[index - 1],
            after = tokens[index + 1];
          if (before === '.' || (after === ':' && (before === '{' || before === ','))) continue;
          if (owner && owner !== file && (name !== '$' || after === '('))
            assert.equal(imported.get(name), owner, file + ' uses ' + name + ' without importing it from ' + owner);
          if (!imported.has(name)) continue;
          // A prefix ++ or -- before `name.field` or `name[key]` changes that member, not the binding.
          const assigned =
            ASSIGNMENTS.has(after) || ((before === '++' || before === '--') && after !== '.' && after !== '[');
          assert.ok(!assigned, file + ' assigns to imported binding ' + name);
        }
      }
    }
  );
