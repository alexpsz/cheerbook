'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { editorAppFiles, editorSource } = require('./fixtures/editor-words');

const IMPORT = /^import ([\w$]+|\{[^}]*\}) from '\/editor\/([\w.-]+\.js)';$/;
const EXPORT_LIST = /^export \{([^}]*)\};$/gm;
const LOCAL_ONLY = {
  'app.js': ['fileName'], // start.
  'app-timeline.js': [
    'moves', // renderSelected.
    'start', // buildRows, renderHeldTags and ghostTag.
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
    'start', // placeAt, rowActions and cancelHeld.
  ],
  'app-video.js': [
    // startWords, describeStart, describeFileVideo, fileVideoChoice, loadFromDialog, loadVideo,
    // bilibiliLost, pressStart, renderFileVideoRow and writeVideo.
    'start',
  ],
  'app-drafts.js': ['rows'], // refreshDraftList.
  'app-motion.js': ['duration'], // closeMenu's destructuring.
  'app-menus.js': ['frame', 'start'], // The player's box in syncModal, videoMenuPosition and wireMenu; wireMenu's `start` option.
};
const ASSIGNMENTS = new Set('= += -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??= ++ --'.split(' '));

function script(source) {
  return source.replace(/^import\b.*$/gm, '').replace(EXPORT_LIST, '')
    .replace(/^export /gm, '').replace(/^await globalThis\.CBLocale\?\.ready;$/m, '');
}

// Preserve line and column positions while masking comments, literals and template text.
// Template substitutions remain code, including substitutions inside nested templates.
function maskLiterals(source) {
  const chunks = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\x60|[{}]|\/|\s+|[\w$]+|./gy;
  const template = /(?:\\[\s\S]|[^\\\x60$]|\$(?!\{))*(?:\x60|\$\{)/gy;
  const regex = /\/(?:\\.|[^/\\[\n]|\[(?:\\.|[^\]\\\n])*\])+\/[a-z]*/gy;
  const masked = text => text.replace(/[^\n]/g, ' ');

  function code(at, substitution = false) {
    const parts = [];
    let braces = 0;
    let previous;
    while (at < source.length) {
      chunks.lastIndex = at;
      const [token] = chunks.exec(source);
      at += token.length;
      if (token === '}' && substitution && braces === 0) return [parts.join(''), at];
      if (token === '{') braces++;
      if (token === '}') braces--;
      if (token.charCodeAt(0) === 96) {
        parts.push(' ');
        while (at < source.length) {
          template.lastIndex = at;
          const [text] = template.exec(source);
          at += text.length;
          if (!text.endsWith('$' + '{')) {
            parts.push(masked(text));
            break;
          }
          const [expression, end] = code(at, true);
          parts.push(masked(text.slice(0, -1)), '(', expression, ')');
          at = end;
        }
      } else if (token.startsWith('//') || token.startsWith('/*')) {
        parts.push(masked(token));
        continue;
      } else if (token.startsWith("'") || token.startsWith('"')) {
        parts.push(masked(token));
      } else if (token === '/' && ['=', '(', ',', 'return', ':', '=>'].includes(previous)) {
        regex.lastIndex = at - 1;
        const literal = regex.exec(source);
        parts.push(literal ? masked(literal[0]) : token);
        if (literal) at = regex.lastIndex;
      } else {
        parts.push(token);
      }
      if (token.trim()) previous = token;
    }
    return [parts.join(''), at];
  }

  return code(0)[0];
}

function topLevelNames(code) {
  const names = [];
  for (const [, name] of code.matchAll(/^(?:async )?function ([\w$]+)\(/gm)) names.push(name);
  for (const [, declaration] of code.matchAll(/^(?:let|const) (.+)$/gm)) {
    const object = declaration.match(/^\{([^}]*)\}\s*=/);
    if (object) {
      for (const binding of object[1].split(',')) names.push(binding.split(':').at(-1).trim());
      continue;
    }
    let depth = 0;
    let nextName = true;
    for (const [token] of declaration.matchAll(/[\w$]+|[()[\]{},]/g)) {
      if (nextName) {
        names.push(token);
        nextName = false;
      }
      if ('([{'.includes(token)) depth++;
      if (')]}'.includes(token)) depth--;
      if (token === ',' && depth === 0) nextName = true;
    }
  }
  return names;
}

function bindings(list) {
  return list.replace(/[{}]/g, '').split(',').map(part => part.trim()).filter(Boolean)
    .map(part => part.split(/\s+as\s+/));
}

const files = new Map(editorAppFiles().map(name => [name, editorSource(name)]));

test('each editor app file compiles after removing module syntax and locale await', () => {
  for (const [file, source] of files) {
    assert.doesNotThrow(() => new vm.Script(script(source), { filename: file }));
  }
});

test('editor app imports use single lines and absolute editor paths', () => {
  for (const [file, source] of files) {
    for (const [line] of source.matchAll(/^[ \t]*import\b.*$/gm)) {
      assert.match(line, IMPORT, file);
    }
  }
});

// The build stamps its version only into absolute paths (tools/build-site.js ASSET): a relative import
// would load a second, unversioned copy of the module that can lag behind the page for hours.
test('no page script imports by a relative path', () => {
  const fs = require('node:fs'), path = require('node:path');
  const site = path.join(__dirname, '..', 'site');
  const scripts = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? scripts(path.join(dir, entry.name)) : entry.name.endsWith('.js') ? [path.join(dir, entry.name)] : []);
  for (const file of scripts(site)) {
    const relative = fs.readFileSync(file, 'utf8').match(/^\s*(?:import|export)\b[^'"\n]*['"]\.{1,2}\/[^'"\n]*['"]|\bimport\(\s*['"]\.{1,2}\//m);
    assert.equal(relative, null, `${path.relative(site, file)}: ${relative && relative[0]}`);
  }
});

test('editor app names have one owner and cross-module references use their exported bindings', () => {
  const modules = new Map();
  const owners = new Map();
  for (const [file, source] of files) {
    const code = maskLiterals(script(source));
    const exported = new Set([
      ...Array.from(source.matchAll(/^export (?:async )?(?:let|const|function) ([\w$]+)/gm), match => match[1]),
      ...Array.from(source.matchAll(EXPORT_LIST)).flatMap(match => bindings(match[1]).map(([name, alias]) => alias ?? name)),
    ]);
    modules.set(file, { code, exported });
    for (const name of topLevelNames(code)) {
      assert.ok(!owners.has(name) || owners.get(name) === file, name + ' is declared by ' + owners.get(name) + ' and ' + file);
      owners.set(name, file);
    }
  }

  for (const [file, source] of files) {
    const imported = new Map();
    for (const line of source.split('\n')) {
      const match = IMPORT.exec(line);
      if (!match) continue;
      const [, list, target] = match;
      for (const [name, alias] of bindings(list)) {
        if (/^app(?:-[\w-]+)?\.js$/.test(target)) {
          assert.ok(modules.get(target)?.exported.has(name), file + ' imports missing export ' + name + ' from ' + target);
        }
        imported.set(alias ?? name, target);
      }
    }
    const tokens = Array.from(modules.get(file).code.matchAll(/[\w$]+|(?:>>>|>>|<<|\*\*|&&|\|\||\?\?)=|[+\-*/%&|^]=|\+\+|--|===|==|=>|!=|<=|>=|\S/g), match => match[0]);
    for (const [index, name] of tokens.entries()) {
      const owner = owners.get(name);
      if ((!owner && !imported.has(name)) || LOCAL_ONLY[file]?.includes(name)) continue;
      const before = tokens[index - 1];
      const after = tokens[index + 1];
      if (before === '.' || (after === ':' && (before === '{' || before === ','))) continue;
      if (owner && owner !== file && (name !== '$' || after === '(')) {
        assert.equal(imported.get(name), owner, file + ' uses ' + name + ' without importing it from ' + owner);
      }
      if (imported.has(name)) {
        // A prefix ++ or -- before `name.field` or `name[key]` changes that member, not the binding.
        const assigned = ASSIGNMENTS.has(after) || ((before === '++' || before === '--') && after !== '.' && after !== '[');
        assert.ok(!assigned, file + ' assigns to imported binding ' + name);
      }
    }
  }
});
