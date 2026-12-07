// Offline browser regression: the cheers in the watching list light word by word, a whole word at a time and the
// same word as the band (site/editor/app-cue-fill.js).
// Run with PLAYWRIGHT_PATH pointing to the installed playwright-core. Synthetic data only.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const { common, desktop, phone, colorSchemes, locales, reducedMotion, contrast: contrasts, watchPageErrors, launchBrowser } = require('./browser-matrix.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const DRAFT = 'cheerbook.editor.draft.v2.fixture';
const MIX = 'あか！しろ！きい！みど！';
// The file's times run half a second ahead of the audio (its offset), so a fill that forgot the offset is
// half a second late. The times in the comments and in `seek()` below are the audio's.
const OFFSET = 0.5;
const at = (start, end, rest) => ({ start: start + OFFSET, end: end + OFFSET, ...rest });
const chart = {
  format: 'liveglow-cheer', version: 1,
  song: { title: 'Synthetic Fill Song', artist: 'Synthetic Group', duration: 30 },
  offset: OFFSET,
  members: [{ id: 'a', name: '合成甲', color: '#E4007F' }],
  events: [
    // Before the first line: a row of its own while cheers show under the lines. Four words, one second each.
    at(2, 6, { kind: 'mix', text: MIX }),
    // Two under the first line, each on its own time; the second with its own word times and a name to fill in.
    at(11, 12, { kind: 'call', text: 'はい！' }),
    at(12, 14, { kind: 'call', text: 'せーの！ {name}！', members: ['a'], steps: [0, 1.5] }),
    // A sing-along has no words of its own.
    at(15, 16, { kind: 'call', echo: true }),
    // Latin letters are narrow: the last of them must still reach the full ink, and splitting them must not move anything.
    at(21, 23, { kind: 'call', text: 'Oi! Oi! Go!' }),
    // Who sings is not a cheer: no line under a lyric, and without lyrics a row that stays as it was.
    at(25, 27, { kind: 'part', members: ['a'] }),
  ],
  credits: { authors: [{ name: 'Synthetic Author' }], permission: 'original' },
};
const LYRICS = '[00:10.00]Synthetic first line\n[00:14.00]Synthetic second line\n[00:20.00]Synthetic third line\n';

// Thirty seconds of silent mono PCM, taken by the editor's ordinary audio file input.
function silentWave(seconds = 30) {
  const size = seconds * 8000 * 2, wav = Buffer.alloc(44 + size);
  wav.write('RIFF'); wav.writeUInt32LE(36 + size, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(size, 40);
  return wav;
}

/** Every cheer under the lines as drawn: its words' pieces with the ink each was given and the ink it shows. */
const cues = (page, holder = '.cue') => page.evaluate(holder => [...document.querySelectorAll('#timeline ' + holder)].map(cue => {
  const say = cue.querySelector('.say');
  if (!say) return null;
  // What a reader sees is the product of every opacity from the piece up to the list.
  const shown = node => { let o = 1; for (let n = node; n && n.id !== 'timeline'; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return Math.round(o * 1000) / 1000; };
  return { text: say.textContent, settling: say.classList.contains('settling'),
    pieces: [...say.children].map(node => ({ kind: node.className, b: node.style.getPropertyValue('--b'), ink: shown(node) })) };
}), holder);
/** The words a cheer has lit in the list (pieces at full ink), and the words the band has reached (on or past), as text. */
const litWords = page => page.evaluate(() => {
  const say = [...document.querySelectorAll('#timeline .say')].find(node => node.querySelector('.ch'));
  const list = say ? [...say.children].filter(node => node.style.getPropertyValue('--b') === '1').map(node => node.textContent).join('') : '';
  const band = [...document.querySelectorAll('#band .item .w')].filter(node => /\b(on|past)\b/.test(node.className)).map(node => node.textContent).join('');
  return { list: list.trim(), band: band.trim() };
});
/**
 * Where everything in the list sits: each row and each cheer's words (left, top, width, height) and how far
 * the list is scrolled. Measured from the first row: on a phone the band above the list grows and shrinks
 * with what it shows, which resizes the list's box and the room kept above its first row — the whole list
 * moves as one, which is not what is asked here.
 */
const places = page => page.evaluate(() => {
  const origin = document.querySelector('#timeline .row').getBoundingClientRect();
  const box = node => (({ left, top, width, height }) => [left - origin.left, top - origin.top, width, height])(node.getBoundingClientRect());
  return { rows: [...document.querySelectorAll('#timeline .row')].map(box), says: [...document.querySelectorAll('#timeline .say')].map(box), scroll: document.querySelector('.ed-lyrics').scrollTop };
});
/** Splitting a cheer into characters moves nothing: every box within half a pixel, the list where it was. */
function unmoved(before, after, message) {
  assert.equal(after.scroll, before.scroll, message + '：列表滚动位置变了');
  for (const key of ['rows', 'says']) {
    assert.equal(after[key].length, before[key].length, message);
    after[key].forEach((box, i) => box.forEach((value, j) => assert.ok(Math.abs(value - before[key][i][j]) <= 0.5, `${message}：${key}[${i}] ${before[key][i]} → ${box}`)));
  }
}
/** The lyric's own dim ink here (a line not being sung), which the cheers must not go under. */
const lyricDim = page => page.evaluate(() => Number(getComputedStyle(document.querySelector('#timeline .row.line:not(.focus) .text .ink')).opacity));
const onPhone = page => page.evaluate(() => !!document.querySelector('#editor').dataset.phone);
/**
 * How legible the first cheer's words are against what is behind them (WCAG contrast): `ratio` as drawn,
 * and `at` what the same text would give at other inks, to compare with how it was drawn before it filled.
 */
const legibility = (page, holder = '.cue') => page.evaluate(holder => {
  const node = document.querySelector('#timeline ' + holder + ' .say').firstElementChild;
  const numbers = value => value.match(/[\d.]+/g).map(Number);
  let ink = 1;
  for (let n = node; n && n.id !== 'timeline'; n = n.parentElement) ink *= Number(getComputedStyle(n).opacity);
  let ground = null;
  for (let n = node; n && !ground; n = n.parentElement) { const c = numbers(getComputedStyle(n).backgroundColor); if (c.length < 4 || c[3] > 0.99) ground = c; }
  const text = numbers(getComputedStyle(node).color);
  const light = c => { const [r, g, b] = c.slice(0, 3).map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = alpha => { const [a, b] = [light(text.slice(0, 3).map((v, i) => v * alpha + ground[i] * (1 - alpha))), light(ground)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  return { ink: Math.round(ink * 1000) / 1000, ratio: ratio(ink), at: Object.fromEntries([0.5, 0.6, 0.66, 0.72, 0.78, 1].map(alpha => [alpha, ratio(alpha)])) };
}, holder);
async function seek(page, time) {
  await page.evaluate(time => {
    const node = document.querySelector('#seek');
    node.value = String(time);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, time);
  await page.waitForFunction(time => Math.abs(Number(document.querySelector('#seek').value) - time) < 0.05, time);
  // A frame after the seek has landed, so what is read is what is drawn.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
/** The resting ink of cheer words still to come. */
const restInk = colorScheme => (colorScheme === 'dark' ? 0.6 : 0.66);
const whole = (cue, ink) => cue.pieces.length === 1 && cue.pieces[0].kind === 'ink' && cue.pieces[0].ink === ink && !cue.settling;
/** A cheer that is over is one piece of text in the dim ink again, once it has eased back. */
async function rested(page, index, dim, holder = '.cue') {
  await page.waitForFunction(([index, dim, holder]) => {
    const say = document.querySelectorAll('#timeline ' + holder)[index].querySelector('.say');
    return say.children.length === 1 && say.firstElementChild.className === 'ink' && !say.classList.contains('settling')
      && Math.abs(Number(getComputedStyle(say.firstElementChild).opacity) - dim) < 0.001;
  }, [index, dim, holder]);
}

async function open(browser, origin, options, { lyrics = LYRICS, file = chart, video = false } = {}) {
  const context = await browser.newContext(options);
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  if (video) await youtube(context, route => route.fulfill({ contentType: 'text/javascript', body: PLAYER }));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const noErrors = watchPageErrors(page);
  await page.goto(origin + '/guide/');
  await page.evaluate(([key, chart, lyricsText]) => {
    localStorage.setItem(key, JSON.stringify({ chart, lyricsText, lyricsOwned: true, version: 2, id: 'fixture', updatedAt: 1 }));
    localStorage.setItem('cheerbook.editor.cues.v1', JSON.stringify({ band: true, below: true }));
  }, [DRAFT, file, lyrics]);
  await page.goto(origin + '/editor/?draft=fixture');
  await page.waitForFunction(title => document.querySelector('#song-summary .song-title')?.textContent === title, file.song.title);
  if (video) await page.locator('#video-frame iframe[data-video="SynthFill01"]').waitFor();
  else await page.locator('#audio-file').setInputFiles({ name: 'synthetic.wav', mimeType: 'audio/wav', buffer: silentWave() });
  await page.waitForFunction(() => !document.querySelector('#seek').disabled && Number(document.querySelector('#seek').max) >= 29);
  return { context, page, noErrors };
}
const watching = page => page.evaluate(() => document.querySelector('#editor').dataset.mode === 'watch');

async function scenario(browser, origin, options, label) {
  const { context, page, noErrors } = await open(browser, origin, options);
  const still = options.reducedMotion === reducedMotion[1];
  try {
    // Making: no cheers are written under the lines, so nothing is filled.
    if (!await watching(page)) {
      await seek(page, 4);
      assert.equal(await page.locator('#timeline .cues').count(), 0, '制作模式不画歌词下方的应援');
      assert.equal(await page.locator('#timeline .say .ch').count(), 0);
      await page.locator('#mode-watch').click();
    }
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelectorAll('#timeline .cue').length === 5);
    const lyric = await lyricDim(page);
    assert.ok(lyric > 0.3 && lyric < 1, '歌词行的暗墨：' + lyric);
    // The words still to come (held by npm run check:browser): 0.66 on light, 0.60 on dark, on a
    // computer and a phone alike; never under the lyric's dim ink.
    const standard = restInk(options.colorScheme);
    const dim = Math.max(standard, lyric);

    // Screen readers: the line of cheers stays hidden and the row keeps its one name.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#timeline .cues')].map(node => node.getAttribute('aria-hidden'))), ['true', 'true', 'true', 'true']);
    const names = () => page.evaluate(() => [...document.querySelectorAll('#timeline > li')].map(node => node.getAttribute('aria-label')));
    const named = await names();
    assert.ok(named[0].includes(MIX) && named[1].includes('せーの！ 合成甲！'), named.join(' | '));

    // Before anything starts every cheer is one piece of text in the lyric's dim ink.
    await seek(page, 1);
    await rested(page, 0, dim);
    const read = await legibility(page);
    assert.equal(read.ink, dim, '还没喊到的应援文字的墨色');
    assert.ok(read.ratio >= 4.5, `未填文字的对比度 ${read.ratio.toFixed(2)} 不低于 4.5:1`);
    // The dot and the kind beside the words rest as quiet as the words, until the row is the one being sung.
    assert.equal(await page.evaluate(() => Number(getComputedStyle(document.querySelector('#timeline .row:not(.focus) .cue .kind')).opacity)), standard, '种类与文字同样安静');
    let drawn = await cues(page);
    assert.deepEqual(drawn.map(cue => cue && cue.text), [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!']);
    for (const cue of drawn.filter(Boolean)) assert.ok(whole(cue, dim), '开始前是暗墨的一整块：' + JSON.stringify(cue));
    const resting = await places(page);

    // Halfway through the MIX (a jump into its middle): its first three words are full ink, the fourth still dim.
    await seek(page, 4.02);
    drawn = await cues(page);
    assert.equal(drawn[0].text, MIX);
    // The same row is being sung at 1 s and here, so nothing but the ink may differ.
    unmoved(resting, await places(page), '全角 MIX 拆成逐字');
    assert.deepEqual(drawn[0].pieces.map(piece => piece.kind), Array(12).fill('ch'));
    if (still) {
      // Reduce Motion: no sweep. The whole cheer is lit at once.
      assert.deepEqual(drawn[0].pieces.map(piece => [piece.b, piece.ink]), Array(12).fill(['1', 1]), '减少动态时整条一次点亮');
    } else {
      // Word by word, as the band marks them: the third word began at 4 s and is whole at once, the fourth still dim.
      assert.deepEqual(drawn[0].pieces.slice(0, 9).map(piece => [piece.b, piece.ink]), Array(9).fill(['1', 1]), '第三个词一开始就整词点亮');
      assert.deepEqual(drawn[0].pieces.slice(9).map(piece => [piece.b, piece.ink]), Array(3).fill(['0', dim]), '第四个词还是暗墨');
      assert.deepEqual(await litWords(page), { list: 'あか！しろ！きい！', band: 'あか！しろ！きい！' }, '列表与提示条亮到同一个词');
    }
    for (const cue of drawn.slice(1).filter(Boolean)) assert.ok(whole(cue, dim), '别的应援不受影响：' + JSON.stringify(cue));
    assert.equal(await page.locator('#timeline .say .ch').count(), 12, '只有进行中的应援拆成逐字');
    // The band along the bottom marks the same word at the same moment.
    assert.equal(await page.locator('#band .item .w.on').textContent(), 'きい！');
    assert.deepEqual(await names(), named);

    // The list drawn again in the middle of a cheer (the display choice) is right at once.
    for (const checked of [false, true]) {
      await page.evaluate(checked => { const box = document.querySelector('#show-below'); box.checked = checked; box.dispatchEvent(new Event('change', { bubbles: true })); }, checked);
      if (!checked) assert.equal(await page.locator('#timeline .say .ch').count(), 0);
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    drawn = await cues(page);
    assert.deepEqual([drawn[0].pieces.length, drawn[0].pieces[0].ink, drawn[0].pieces[11].ink], [12, 1, still ? 1 : dim], '重画后立刻对上');

    // The page's language changed in the middle of a cheer: its words stay as they are and go on filling,
    // and the cheers after it fill as before.
    const texts = () => page.evaluate(() => [...document.querySelectorAll('#timeline .say, #timeline .row.line .text')].map(node => node.textContent));
    const written = await texts();
    const next = options.locale === 'en' ? 'ja' : 'en';
    await page.evaluate(next => CBLocale.choose(next), next);
    await page.waitForFunction(next => document.documentElement.lang === next, next);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await texts(), written, '切换语言后列表里的文字不变');
    drawn = await cues(page);
    assert.deepEqual([drawn[0].pieces.length, drawn[0].pieces[0].ink, drawn[0].pieces[11].ink], [12, 1, still ? 1 : dim], '切换语言后这条继续填');
    assert.equal(await page.locator('#timeline .say .ch').count(), 12);
    await seek(page, 4.9);
    drawn = await cues(page);
    if (!still) assert.deepEqual(drawn[0].pieces.map(piece => piece.ink), [...Array(9).fill(1), dim, dim, dim], '切换语言后照样逐词：' + JSON.stringify(drawn[0].pieces.slice(6)));

    // After it ends it eases back to the dim ink and is one piece of text again.
    await seek(page, 7);
    await rested(page, 0, dim);
    assert.equal(await page.locator('#timeline .say .ch').count(), 0);

    // Two cheers under one line each keep their own time.
    await seek(page, 11.5);
    drawn = await cues(page);
    assert.deepEqual([drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink], [3, 1, 1]);
    assert.ok(whole(drawn[0], dim) && whole(drawn[2], dim));

    // Its own word times: 1.6 s in, the name (its own time 1.5 s) has begun, so it is whole, with the band.
    await seek(page, 13.6);
    await rested(page, 1, dim);
    drawn = await cues(page);
    assert.equal(drawn[2].pieces.length, 9);
    assert.deepEqual(drawn[2].pieces.slice(0, 4).map(piece => piece.ink), [1, 1, 1, 1]);
    assert.deepEqual(drawn[2].pieces.slice(4).map(piece => piece.ink), [1, 1, 1, 1, 1], '名字这个词随自己的时间整词点亮');
    assert.equal(await page.locator('#band .item .w.on').textContent(), '合成甲！');

    // Narrow Latin letters with spaces: splitting them moves nothing, the last word is dark at half time
    // and every letter is full ink just before the cheer ends.
    await seek(page, 20.5);
    await rested(page, 2, dim);
    // The language changes back after two lyric lines were sung (each was split into characters to fill):
    // every line and every cheer still reads as it did.
    await page.evaluate(locale => CBLocale.choose(locale), options.locale);
    await page.waitForFunction(locale => document.documentElement.lang === locale, options.locale);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await texts(), written, '唱过的歌词行在切换语言后文字不变');
    const latinRest = await places(page);
    await seek(page, 22);
    drawn = await cues(page);
    unmoved(latinRest, await places(page), '半角 Call 拆成逐字');
    assert.equal(drawn[4].pieces.length, 11);
    assert.deepEqual(drawn[4].pieces.slice(0, 3).map(piece => piece.ink), [1, 1, 1]);
    assert.deepEqual(drawn[4].pieces.slice(8).map(piece => piece.ink), still ? [1, 1, 1] : [dim, dim, dim]);
    await seek(page, 22.97);
    assert.deepEqual((await cues(page))[4].pieces.map(piece => piece.ink), Array(11).fill(1), '结束前每个字都到满墨');
    await seek(page, 23.5);
    await rested(page, 4, dim);
    unmoved(latinRest, await places(page), '半角 Call 还原成一整块');

    // Back before everything: dark again.
    await seek(page, 1);
    await rested(page, 2, dim);
    for (const cue of (await cues(page)).filter(Boolean)) assert.ok(whole(cue, dim));

    // Playing: the fill runs on by itself.
    if (!still) {
      await seek(page, 1.8);
      await page.locator('#play').click();
      await page.waitForFunction(() => {
        const marks = [...document.querySelectorAll('#timeline .cue:first-child .say .ch')].map(node => node.style.getPropertyValue('--b'));
        return marks.length === 12 && marks[0] === '1' && marks[11] === '0';
      });
      await page.locator('#play').click();
    }
    noErrors();
    console.log('PASS', label, `未填 ${read.ink}（对比度 ${read.ratio.toFixed(2)}，0.5 时 ${read.at[0.5].toFixed(2)}）`);
  } finally {
    await context.close();
  }
}

// Increase Contrast: the dim ink is the lyric's stronger one, never weaker than the line above.
async function contrast(browser, origin, colorScheme) {
  const { context, page, noErrors } = await open(browser, origin, { viewport: desktop[0], contrast: contrasts[1], colorScheme, locale: locales[0] });
  try {
    await page.locator('#mode-watch').click();
    await page.waitForFunction(() => document.querySelectorAll('#timeline .cue').length === 5);
    const dim = await lyricDim(page);
    assert.ok(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches));
    assert.equal((await legibility(page)).ink, dim, '增强对比度下未填文字用歌词行更深的暗墨');
    await seek(page, 4.02);
    const drawn = await cues(page);
    assert.ok(dim >= 0.75, '增强对比度下的暗墨：' + dim);
    assert.deepEqual([drawn[0].pieces[0].ink, drawn[0].pieces[11].ink], [1, dim]);
    assert.ok(whole(drawn[1], dim));
    noErrors();
    console.log('PASS increased contrast', colorScheme);
  } finally {
    await context.close();
  }
}

// A chart without lyrics: every cheer has a row of its own, which says its words and fills them the same way.
async function bare(browser, origin, options, label) {
  const { context, page, noErrors } = await open(browser, origin, options, { lyrics: '' });
  const still = options.reducedMotion === reducedMotion[1];
  const TAG = '.tag';
  try {
    if (!await watching(page)) await page.locator('#mode-watch').click();
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelector('#editor').dataset.lyrics === 'none' && document.querySelectorAll('#timeline .tag').length === 6);
    assert.equal(await page.locator('#timeline .cues').count(), 0);
    // The words have the row's width.
    const [tagWidth, rowWidth] = await page.evaluate(() => { const row = document.querySelector('#timeline .row'); return [row.querySelector('.tag').getBoundingClientRect().width, row.getBoundingClientRect().width]; });
    assert.ok(tagWidth > rowWidth * 0.6, `应援的文字占这一行的大半，不挤在时间列里：${tagWidth} / ${rowWidth}`);
    // No time column in any layout, a phone's included: the words start at the row's own edge, and the
    // time stays in the spoken name (below).
    const column = await page.evaluate(() => [...document.querySelectorAll('#timeline .row')].map(row => {
      const style = getComputedStyle(row), words = row.querySelector('.tag').getBoundingClientRect();
      return { time: !!row.querySelector('.time')?.getClientRects().length, inset: words.left - row.getBoundingClientRect().left - parseFloat(style.borderInlineStartWidth) - parseFloat(style.paddingInlineStart) };
    }));
    for (const row of column) assert.ok(!row.time && Math.abs(row.inset) <= 1, '没有歌词的观看列表不显示时间列，文字从这一行的起点开始：' + JSON.stringify(row));
    const names = () => page.evaluate(() => [...document.querySelectorAll('#timeline > li, #timeline .tag')].map(node => node.getAttribute('aria-label')));
    const named = await names();
    // Spoken and shown alike, a row says the words in full; spoken, with its times.
    assert.ok(named.some(name => name && name.includes(MIX) && name.includes('0:02.0')), named.join(' | '));
    await seek(page, 1);
    let drawn = await cues(page, TAG);
    assert.deepEqual(drawn.map(cue => cue && cue.text), [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!', null]);
    const read = await legibility(page, TAG);
    const dim = read.ink;
    assert.equal(dim, restInk(options.colorScheme), '没有歌词的列表里未填文字的墨色');
    assert.ok(read.ratio >= 4.5, `未填文字的对比度 ${read.ratio.toFixed(2)} 不低于 4.5:1`);
    // Two lines from one left edge: the dot and the kind small above, the words under them.
    const lines = await page.evaluate(() => [...document.querySelectorAll('#timeline .tag:has(.say)')].map(tag => {
      const kind = tag.querySelector('.kind').getBoundingClientRect(), say = tag.querySelector('.say').getBoundingClientRect();
      return { left: Math.abs(kind.left - say.left), below: say.top - kind.bottom, smaller: parseFloat(getComputedStyle(tag.querySelector('.kind')).fontSize) < parseFloat(getComputedStyle(tag.querySelector('.say')).fontSize) };
    }));
    assert.equal(lines.length, 4);
    for (const line of lines) assert.ok(line.left <= 0.5 && line.below >= -0.5 && line.smaller, '种类在上、全文在下，左边对齐：' + JSON.stringify(line));
    assert.equal(await page.locator('#timeline .tag .name').count(), 0, '没有名称的应援不另起名称');
    for (const cue of drawn.filter(Boolean)) assert.ok(whole(cue, dim), '开始前是一整块：' + JSON.stringify(cue));
    // A tenth of a second before the MIX its row is already the one the list rests on, the words not yet split.
    await seek(page, 1.9);
    assert.equal(await page.locator('#timeline .say .ch').count(), 0);
    const resting = await places(page);

    await seek(page, 4.02);
    drawn = await cues(page, TAG);
    unmoved(resting, await places(page), '没有歌词的列表：MIX 拆成逐字');
    assert.deepEqual(drawn[0].pieces.map(piece => piece.kind), Array(12).fill('ch'));
    assert.deepEqual(drawn[0].pieces.slice(0, 6).map(piece => piece.ink), Array(6).fill(1), '前两个词满墨');
    assert.deepEqual(drawn[0].pieces.slice(9).map(piece => piece.ink), Array(3).fill(still ? 1 : dim), '第四个词还没亮');
    if (!still) assert.deepEqual(drawn[0].pieces.slice(6, 9).map(piece => piece.ink), [1, 1, 1], '第三个词一开始就整词点亮');
    if (!still) assert.deepEqual(await litWords(page), { list: 'あか！しろ！きい！', band: 'あか！しろ！きい！' }, '列表与提示条亮到同一个词');
    assert.equal(await page.locator('#band .item .w.on').textContent(), 'きい！');
    assert.equal(await page.locator('#timeline .say .ch').count(), 12);
    assert.deepEqual(await names(), named, '读屏名称不变');

    // The page's language changes in the middle of a cheer: the words stay, and go on filling.
    const next = options.locale === 'en' ? 'ja' : 'en';
    await page.evaluate(next => CBLocale.choose(next), next);
    await page.waitForFunction(next => document.documentElement.lang === next, next);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    drawn = await cues(page, TAG);
    assert.deepEqual([drawn[0].text, drawn[0].pieces.length, drawn[0].pieces[0].ink], [MIX, 12, 1]);

    // A click on a row goes to its cheer, as before; that cheer then fills (the pointer left elsewhere).
    await page.locator('#timeline .row').nth(1).click();
    await page.waitForFunction(() => Math.abs(Number(document.querySelector('#seek').value) - 11) < 0.05);
    if (!options.hasTouch) await page.mouse.move(2, 2);
    await seek(page, 11.5);
    await rested(page, 0, dim, TAG);
    drawn = await cues(page, TAG);
    assert.deepEqual([drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink], [3, 1, 1]);
    // A sing-along has no words of its own, and who sings is not a cheer: those rows are as they were.
    for (const index of [3, 5]) {
      assert.equal(await page.locator('#timeline .row').nth(index).locator('.say').count(), 0);
      assert.ok((await page.locator('#timeline .row').nth(index).locator('.tag').innerText()).trim().length > 0);
    }
    assert.ok((await page.locator('#timeline .row').nth(5).locator('.tag').innerText()).includes('合成甲'));
    await seek(page, 22.97);
    assert.deepEqual((await cues(page, TAG))[4].pieces.map(piece => piece.ink), Array(11).fill(1), '结束前每个字都到满墨');
    await seek(page, 23.5);
    await rested(page, 4, dim, TAG);

    noErrors();
    console.log('PASS no lyrics', label, `未填 ${read.ink}（对比度 ${read.ratio.toFixed(2)}，0.78 时 ${read.at[0.78].toFixed(2)}）`);
  } finally {
    await context.close();
  }
}

// A stand-in for YouTube's player whose time the test sets: `testPlayer.time` is the video's.
const PLAYER = `(() => {
  const PlayerState = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 };
  class Player {
    constructor(mount, options) {
      const frame = document.createElement('iframe');
      frame.title = 'stand-in player';
      frame.dataset.video = options.videoId;
      frame.src = 'https://www.youtube.com/embed/' + options.videoId;
      mount.replaceWith(frame);
      this.time = (options.playerVars && options.playerVars.start) || 0;
      window.testPlayer = this;
      setTimeout(() => options.events.onReady({ target: this }), 100);
    }
    getCurrentTime() { return this.time; } getPlayerState() { return PlayerState.PAUSED; } getPlaybackRate() { return 1; }
    getDuration() { return 60; } playVideo() {} pauseVideo() {} seekTo(time) { this.time = time; } setPlaybackRate() {} destroy() {}
  }
  window.YT = { Player, PlayerState };
  if (typeof window.onYouTubeIframeAPIReady === 'function') window.onYouTubeIframeAPIReady();
})();`;

// A video runs three seconds before the song starts. The file's first cheer is at its 0.2 s, which the
// offset alone would put before the song (audio −0.3 s): nothing is under way there, on the band or in the list.
async function beforeSong(browser, origin) {
  const file = { ...chart, events: [{ start: 0.2, end: 1.7, kind: 'call', text: 'いくよ！' }, ...chart.events], videos: [{ platform: 'youtube', id: 'SynthFill01', start: 3 }] };
  const { context, page, noErrors } = await open(browser, origin, { viewport: desktop[0], colorScheme: colorSchemes[1], locale: locales[0] }, { file, video: true });
  const videoAt = async (time, clock) => {
    await page.evaluate(time => { window.testPlayer.time = time; }, time);
    await page.waitForFunction(clock => document.querySelector('#clock').textContent.startsWith(clock), clock);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  try {
    if (!await watching(page)) await page.locator('#mode-watch').click();
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelectorAll('#timeline .cue').length === 6);
    const dim = restInk(colorSchemes[1]);
    // Well into the song first, so the steps back are jumps the player reports.
    await videoAt(3 + 4.02, '0:04.0');
    assert.equal((await cues(page))[1].pieces.length, 12);
    // 0.1 s before the song (video 2.9 s): by the file's offset alone the first cheer would be under way.
    await videoAt(2.9, '0:00.0');
    await rested(page, 1, dim);
    let drawn = await cues(page);
    assert.ok(whole(drawn[0], dim), '歌曲开始之前不亮：' + JSON.stringify(drawn[0]));
    assert.equal(await page.locator('#band .item .w').count(), 0, '提示条在歌曲开始之前也没有进行中的应援');
    // 0.4 s into the song: the first cheer (audio −0.3 to 1.2 s) is under way.
    await videoAt(3.4, '0:00.4');
    drawn = await cues(page);
    assert.deepEqual([drawn[0].pieces.length, drawn[0].pieces[0].ink], [4, 1], '歌曲开始之后照常填色');
    noErrors();
    console.log('PASS before the song starts in a video');
  } finally {
    await context.close();
  }
}

// The words a file holds are tagged with their language, for its fonts and line breaking whatever the page's
// (lib/contentlang.js textLang): a cheer's words and name in the file's own `language`, else their script's;
// the song's title, artist and lyrics, which that field does not speak for, their script's. Where the script
// cannot tell (Chinese, Latin letters) nothing is tagged and the page's language holds.
async function languages(browser, origin) {
  const file = {
    ...chart, song: { title: 'スイートな合成曲', artist: '합성그룹', duration: 30 },
    events: [
      at(2, 4, { kind: 'call', text: '举灯！举灯！' }),
      at(5, 7, { kind: 'call', text: 'はい！はい！', name: '合成コール' }),
      at(8, 9, { kind: 'call', text: '사랑해！' }),
    ],
  };
  const lyrics = '[00:01.00]合成の歌詞を歌う\n[00:10.00]合成的第二行歌词\n';
  const langs = (page, selector) => page.evaluate(selector => [...document.querySelectorAll(selector)].map(node => node.getAttribute('lang')), selector);
  const look = async page => ({
    title: await langs(page, '#song-summary .song-title'), artist: await langs(page, '#song-summary .song-artist'),
    lyrics: await langs(page, '#timeline .row.line .text'), words: await langs(page, '#timeline .say'),
  });
  for (const [declared, cheers] of [[undefined, [null, 'ja', 'ko']], ['zh-Hans', ['zh-Hans', 'zh-Hans', 'zh-Hans']]]) {
    const where = declared ? `the file says ${declared}` : 'the file names no language';
    const named = declared ? { ...file, language: declared } : file;
    const { context, page, noErrors } = await open(browser, origin, { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0] }, { file: named, lyrics });
    try {
      if (!await watching(page)) await page.locator('#mode-watch').click();
      await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelectorAll('#timeline .cue').length === 3);
      assert.deepEqual(await look(page), { title: ['ja'], artist: ['ko'], lyrics: ['ja', null], words: cheers }, where + ': the title, artist, lyrics and cheers');
      // The band shows the same cheers in the same language, and the name of the one coming next.
      await seek(page, 2.5);
      assert.deepEqual([...new Set(await langs(page, '#band .item .orig'))], [cheers[0]], where + ': the band, a Chinese cheer');
      await seek(page, 5.5);
      assert.deepEqual([...new Set(await langs(page, '#band .item .orig'))], [cheers[1]], where + ': the band, a Japanese cheer');
      await seek(page, 4.6);
      assert.deepEqual(await langs(page, '#band .next [lang]'), [cheers[1]], where + ': the name of the cheer coming next');
      noErrors();
    } finally {
      await context.close();
    }
    // Without lyrics every cheer is a row of its own, with its name over its words.
    const bareRows = await open(browser, origin, { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0] }, { file: named, lyrics: '' });
    try {
      if (!await watching(bareRows.page)) await bareRows.page.locator('#mode-watch').click();
      await bareRows.page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch' && document.querySelectorAll('#timeline .tag').length === 3);
      assert.deepEqual({ words: await langs(bareRows.page, '#timeline .tag .say'), names: await langs(bareRows.page, '#timeline .tag .name') },
        { words: cheers, names: [cheers[1]] }, where + ': a list of cheers alone');
      bareRows.noErrors();
    } finally {
      await bareRows.context.close();
    }
  }
  console.log('PASS the words of a file tagged with their language');
}

async function main() {
  const { work, out } = build();
  let browser, server;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await launchBrowser(pw, process.env.BROWSER);
    await languages(browser, origin);
    for (const options of common) {
      await scenario(browser, origin, options, [options.viewport.width + '×' + options.viewport.height, options.colorScheme, options.locale, options.reducedMotion].join(' '));
    }
    for (const colorScheme of colorSchemes) await contrast(browser, origin, colorScheme);
    for (const options of [common[0], common[2], common[3], { viewport: phone.portrait, colorScheme: colorSchemes[0], locale: locales[0], reducedMotion: reducedMotion[1], isMobile: true, hasTouch: true }]) {
      await bare(browser, origin, options, [options.viewport.width + '×' + options.viewport.height, options.colorScheme, options.reducedMotion].join(' '));
    }
    await beforeSong(browser, origin);
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
