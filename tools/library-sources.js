'use strict';
// What the library checks and the website read besides the files under cheers/ as they are. A repository may keep
// charts that share one member table under scores/; tools/score-data.cjs, where it exists, restores them to their
// published bytes. Without it nothing is added. lib/ never looks for it (it runs in the Worker).
const fs = require('node:fs'),
  path = require('node:path'),
  { libraryEntries, readBytes } = require('../lib/library');
const data = fs.existsSync(path.join(__dirname, 'score-data.cjs')) ? require('./score-data.cjs') : null;
/** Charts kept under scores/, as their cheers/ paths mapped to the exact bytes they are published with. */
function storedCharts(root) {
  if (!data) return new Map();
  const { files, others } = libraryEntries(root, 'scores');
  if (others.length) throw Error(others.join('、') + '：scores/ 下只放普通文件，请删掉其中的符号链接或其他特殊文件。');
  const charts = data.readScores(new Map(files.map(name => [name, readBytes(root, name).toString()])));
  const twice = [...charts.keys()].filter(name => fs.existsSync(path.join(root, name)));
  if (twice.length) throw Error(twice.join('、') + '：cheers/ 里有这份应援文件，scores/ 里也存了一份，请只保留一处。');
  return charts;
}
/** The last argument of checkLibrary for the repository at root. */
const librarySources = root => ({ charts: storedCharts(root) });
module.exports = { librarySources };
