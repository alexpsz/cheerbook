'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  { createHash } = require('node:crypto');
const blobId = (bytes, sample) =>
  createHash(sample.length === 40 ? 'sha1' : 'sha256')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
/** Disk backing avoids pipe limits. Allow 20 digits plus LF for the 64-bit batch size. */ function* readBlobs(
  run,
  tmp,
  items
) {
  if (!items.length) return;
  const stdout = fs.openSync(path.join(tmp, 'blobs'), 'w+');
  try {
    run(['cat-file', '--batch=%(objectsize)'], { input: items.map(item => item.id + '\n').join(''), stdout });
    const header = Buffer.alloc(21);
    let at = 0;
    for (const item of items) {
      const n = fs.readSync(stdout, header, 0, header.length, at),
        end = header.subarray(0, n).indexOf(10),
        size = Number(header.toString('ascii', 0, end));
      if (end < 1 || !Number.isSafeInteger(size) || size < 0) throw new Error('无法读取变更文件 ' + item.id);
      at += end + 1;
      const bytes = Buffer.alloc(size);
      if (fs.readSync(stdout, bytes, 0, size, at) !== size || blobId(bytes, item.id) !== item.id)
        throw new Error('读取的文件与源提交不符，请检查仓库。');
      at += size + 1;
      yield [item, bytes];
    }
  } finally {
    fs.closeSync(stdout);
  }
}
module.exports = { blobId, readBlobs };
