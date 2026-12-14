'use strict'; // Match source code by what it says, not how it is laid out: prettier may wrap any statement over several lines.
/**
 * `code` on one line: every run of blanks and line breaks is one space, with none just inside ( ) or [ ] and no comma
 * before a closing bracket. A statement reads the same whether it was written on one line or wrapped by prettier.
 */
const flat = code =>
  code
    .replace(/\s+/g, ' ')
    .replace(/([([]) | (?=[)\]])/g, '$1')
    .replace(/,(?= ?[)\]}])/g, '');
module.exports = { flat };
