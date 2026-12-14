'use strict'; // Use the same path and licence rules in the community checks and web editor.
const cheer = require('./cheer');
const LIBRARY_DIR = 'cheers',
  NAME_LIMIT = 80,
  namePrefix = new RegExp('^.{0,' + NAME_LIMIT + '}', 'su');
const ALBUM_LIMIT = 200,
  AUTHOR_LIMIT = 16; // The index copies these, so they are kept short; the format itself does not limit them.
const SUBMITTER_LIMIT = 64; // One visible line for submittedBy and the new submission's file name.
// Licences a contribution may carry in credits.license. Without one, an `original` file is
// published under CC BY 4.0 (CONTRIBUTING.md).
const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0'],
  DEFAULT_LICENSE = 'CC-BY-4.0';
/** How each of them is written for people. */
const LICENSE_NAMES = Object.freeze(
  Object.assign(Object.create(null), { 'CC0-1.0': 'CC0', 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' })
);
/** A licence as it is shown: its name here, or the identifier itself for one this does not list. */ const licenseName =
  id => LICENSE_NAMES[id] ?? id;
const FORBIDDEN = /[\u0000-\u001F\u007F/\\:*?"<>|]/gu,
  INVISIBLE = /\p{Cf}/gu; // Exclude invisible characters and names rejected by any target OS.
const RESERVED = /^(con|prn|aux|nul|com[0-9\u00B9\u00B2\u00B3]|lpt[0-9\u00B9\u00B2\u00B3])(\..*)?$/iu; // Windows device names, even with extensions.
/** User-supplied text inside a message: quoted, with line breaks and control characters escaped. */
const quote = value =>
  JSON.stringify(String(value)).replace(
    /[\u0085\u2028\u2029]/gu,
    c => '\\u' + c.codePointAt(0).toString(16).padStart(4, '0')
  );
/** How macOS and Windows compare names: case-insensitively. */ const nameKey = name =>
  name.normalize('NFC').toUpperCase().toLowerCase();
/** A folder name from a song's artist or title (CONTRIBUTING.md §3). */ function folderName(text) {
  const clean = value => {
    const s = cheer.trimmed(value);
    return s.endsWith('.') ? s.replace(/(^|[^. ])[. ]+$/u, '$1') : s;
  };
  const safe = clean(text.normalize('NFC').replace(INVISIBLE, '').replace(FORBIDDEN, '_')),
    name = clean(namePrefix.exec(safe)[0]) || '_';
  return RESERVED.test(name) ? name + '_' : name;
}
/** Whether the submission service takes this as a submitter name: the editor checks before verifying, the service on arrival. */
const submitterName = text =>
  typeof text === 'string' &&
  !!text.trim() &&
  [...text].length <= SUBMITTER_LIMIT &&
  !/[\p{C}\p{Zl}\p{Zp}]/u.test(text);
/** Where a file with this song belongs, relative to the repository root. */
const expectedFolder = song => [LIBRARY_DIR, folderName(song.artist), folderName(song.title)].join('/');
/** A maker's original work without explicit terms gets the default licence. Other implicit terms return null. */
function licenseOf(credits) {
  return credits.license !== undefined ? credits.license : credits.permission === 'original' ? DEFAULT_LICENSE : null;
}
module.exports = {
  LIBRARY_DIR,
  NAME_LIMIT,
  ALBUM_LIMIT,
  AUTHOR_LIMIT,
  LICENSES,
  DEFAULT_LICENSE,
  LICENSE_NAMES,
  licenseName,
  licenseOf,
  FORBIDDEN,
  INVISIBLE,
  RESERVED,
  quote,
  nameKey,
  folderName,
  submitterName,
  expectedFolder,
};
