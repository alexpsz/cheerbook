'use strict';
const fs = require('node:fs'),
  path = require('node:path');
function* filesIn(root, dir = '', descend = () => true) {
  // Yield repo paths in directory order. Descend only into real directories.
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name;
    if (!entry.isDirectory()) yield file;
    else if (descend(entry.name)) yield* filesIn(root, file, descend);
  }
}
/** Script checks use regular files only. Keep repository paths the same on Windows. */ const scriptFiles = (
  root,
  ...dirs
) =>
  dirs.flatMap(dir =>
    fs
      .readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.[cm]?js$/.test(entry.name))
      .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  );
module.exports = { filesIn, scriptFiles };
