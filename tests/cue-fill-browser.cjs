// Offline browser regression: the cheers in the watching list fill word by word (site/editor/app-cue-fill.js).
// Run with PLAYWRIGHT_PATH pointing to the installed playwright-core. Synthetic data only.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve, youtube } = require('./cover-morph-browser.cjs');
const { common, desktop, phone, colorSchemes, locales, reducedMotion, contrast: contrasts, watchPageErrors } = require('./browser-matrix.cjs');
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
  return { ink: Math.round(ink * 1000) / 1000, ratio: ratio(ink), at: Object.fromEntries([0.5, 0.6, 0.72, 0.78, 1].map(alpha => [alpha, ratio(alpha)])) };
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
  await page.waitForFunction(() => document.querySelector('#song-summary .song-title')?.textContent === 'Synthetic Fill Song');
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
    // The words still to come: never fainter than the line was before it filled (0.72, a phone 0.6), nor than the lyric's dim ink.
    // A phone's is a little over what it was, to read at 4.5:1 on its light ground.
    const before = await onPhone(page) ? 0.6 : 0.72;
    const dim = Math.max(before === 0.6 ? 0.62 : before, lyric);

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
    assert.ok(read.ratio >= read.at[before] - 1e-9, `未填文字的对比度 ${read.ratio.toFixed(2)} 不低于改动前的 ${read.at[before].toFixed(2)}`);
    if (options.colorScheme === 'light') assert.ok(read.ratio >= 4.5, '浅色下未填文字的对比度：' + read.ratio.toFixed(2));
    let drawn = await cues(page);
    assert.deepEqual(drawn.map(cue => cue && cue.text), [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!']);
    for (const cue of drawn.filter(Boolean)) assert.ok(whole(cue, dim), '开始前是暗墨的一整块：' + JSON.stringify(cue));
    const resting = await places(page);

    // Halfway through the MIX (a jump into its middle): its first two words are full ink, the fourth still dim.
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
      assert.deepEqual(drawn[0].pieces.slice(0, 6).map(piece => [piece.b, piece.ink]), Array(6).fill(['1', 1]), '前两个词满墨');
      assert.deepEqual(drawn[0].pieces.slice(9).map(piece => [piece.b, piece.ink]), Array(3).fill(['0', dim]), '第四个词还是暗墨');
      assert.ok(drawn[0].pieces[6].ink > dim && drawn[0].pieces[8].ink < 1, '第三个词正在填：' + JSON.stringify(drawn[0].pieces.slice(6, 9)));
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
    if (!still) assert.ok(drawn[0].pieces[6].ink === 1 && drawn[0].pieces[7].ink === 1 && drawn[0].pieces[8].ink > dim && drawn[0].pieces[11].ink === dim, '切换语言后进度继续往前走：' + JSON.stringify(drawn[0].pieces.slice(6)));

    // After it ends it eases back to the dim ink and is one piece of text again.
    await seek(page, 7);
    await rested(page, 0, dim);
    assert.equal(await page.locator('#timeline .say .ch').count(), 0);

    // Two cheers under one line each keep their own time.
    await seek(page, 11.5);
    drawn = await cues(page);
    assert.deepEqual([drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink], [3, 1, still ? 1 : dim]);
    assert.ok(whole(drawn[0], dim) && whole(drawn[2], dim));

    // Its own word times: 1.6 s in, the first word (three quarters of the time) is done, the name after it just begun.
    await seek(page, 13.6);
    await rested(page, 1, dim);
    drawn = await cues(page);
    assert.equal(drawn[2].pieces.length, 9);
    assert.deepEqual(drawn[2].pieces.slice(0, 4).map(piece => piece.ink), [1, 1, 1, 1]);
    assert.deepEqual(drawn[2].pieces.slice(7).map(piece => piece.ink), still ? [1, 1] : [dim, dim]);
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
    // The words have the row's width (a phone keeps its narrow time column beside them, not around them).
    const [tagWidth, rowWidth] = await page.evaluate(() => { const row = document.querySelector('#timeline .row'); return [row.querySelector('.tag').getBoundingClientRect().width, row.getBoundingClientRect().width]; });
    assert.ok(tagWidth > rowWidth * 0.6, `应援的文字占这一行的大半，不挤在时间列里：${tagWidth} / ${rowWidth}`);
    const names = () => page.evaluate(() => [...document.querySelectorAll('#timeline > li, #timeline .tag')].map(node => node.getAttribute('aria-label')));
    const named = await names();
    // Spoken, a row keeps its short name and its times; shown, it says the words in full.
    assert.ok(named.some(name => name && name.includes('あか！しろ！…')), named.join(' | '));
    await seek(page, 1);
    let drawn = await cues(page, TAG);
    assert.deepEqual(drawn.map(cue => cue && cue.text), [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!', null]);
    const read = await legibility(page, TAG);
    const dim = read.ink;
    assert.ok(dim >= 0.78, '没有歌词的列表里未填文字不比改动前淡：' + dim);
    assert.ok(read.ratio >= read.at[0.78] - 1e-9);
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
    if (!still) assert.ok(drawn[0].pieces[6].ink > dim && drawn[0].pieces[8].ink < 1, '第三个词正在填');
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
    assert.deepEqual([drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink], [3, 1, still ? 1 : dim]);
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

    // A row may show something other than the cheer's words (its name; which one a row shows is not this
    // module's to decide). That has no words to follow: it is lit whole while the cheer is under way, never
    // split, and eases back after. Tried on the page's own styles with the module itself.
    const titled = await page.evaluate(async () => {
      const { setupCueFill } = await import('/editor/app-cue-fill.js');
      const fill = setupCueFill({ tint: () => null, cheerAt: time => time + 0.5, begun: time => time >= 0 });
      const cue = { kind: 'mix', label: 'MIX', text: 'あか！しろ！', words: ['あか！', 'しろ！'], steps: [10, 11], start: 10, end: 12, members: [] };
      const node = fill.say(cue, true, '合成MIX');
      const holder = document.querySelector('#timeline .row:last-child .tag');
      const before = holder.getBoundingClientRect().height;
      holder.append(node);
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const look = () => ({ text: node.textContent, pieces: [...node.children].map(child => child.className), ink: Number(getComputedStyle(node.firstElementChild).opacity) });
      const seen = {};
      fill.update(9); await frame(); seen.ahead = look();
      fill.update(9.6); await frame(); seen.first = look();
      fill.update(10.9); await frame(); seen.second = look();
      // Before the song starts nothing is under way; back inside the cheer it is lit again at once.
      fill.update(-1); await frame(); seen.unbegun = look().pieces;
      fill.update(10.9); await frame(); seen.again = look();
      fill.update(11.6); await new Promise(resolve => setTimeout(resolve, 500)); seen.after = look();
      seen.settled = !node.classList.contains('settling');
      node.remove();
      seen.same = holder.getBoundingClientRect().height === before;
      return seen;
    });
    const piece = ink => ({ text: '合成MIX', pieces: ['ink'], ink });
    assert.deepEqual(titled, { ahead: piece(dim), first: piece(1), second: piece(1), unbegun: ['ink'], again: piece(1), after: piece(dim), settled: true, same: true }, '显示名称的行：进行中整行点亮，不拆字，结束回暗');
    noErrors();
    console.log('PASS no lyrics', label, `未填 ${read.ink}（对比度 ${read.ratio.toFixed(2)}，改动前 ${read.at[0.78].toFixed(2)}）`);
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
    const dim = 0.72;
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

async function main() {
  const { work, out } = build();
  let browser, server;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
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
