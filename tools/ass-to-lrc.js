'use strict';
const fs = require('node:fs');
const { MAX_ASS_BYTES, decodeASS, convertASS } = require('../lib/karaoke');

function readSubtitle(path) {
  const fd = fs.openSync(path, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_ASS_BYTES) throw new Error('请选择不超过 2 MB 的字幕文件。');
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const count = fs.readSync(fd, bytes, used, bytes.length - used, null);
      if (!count) break;
      used += count;
    }
    if (used > stat.size) throw new Error('字幕文件正在变动，请重新读取。');
    return decodeASS(bytes.subarray(0, used));
  } finally { fs.closeSync(fd); }
}

const [, , file, baseline, ...extra] = process.argv;
if (!file || extra.length) {
  console.error('用法：node tools/ass-to-lrc.js 字幕.ass [对照.lrc] > 逐字歌词.lrc');
  process.exitCode = 1;
} else {
  try {
    const result = convertASS(readSubtitle(file), baseline ? readSubtitle(baseline) : '');
    process.stdout.write(result.text);
    console.error(`${result.lines} 行，${result.words} 个逐字时间，匹配 ${result.matched} 行，偏移 ${result.offset} 秒`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
