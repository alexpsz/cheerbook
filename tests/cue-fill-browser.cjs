'use strict'; // Exercise word-by-word highlighting on synthetic cheers without external requests.
const {
  score,
  assert,
  expectAll,
  siteChecks,
  loadAudio,
  writeDraft,
  visitChart,
  fakeApi,
  common,
  desktop,
  phone,
  colorSchemes,
  locales,
  reducedMotion,
  contrast: contrasts,
  siteContext,
  pageAt,
  withPage,
  steps,
  countOf,
  waitFor,
  inLanguage,
  afterPaint,
  setSeek,
  readFrom,
  textOf,
} = require('./browser-page.cjs');
const MIX = 'あか！しろ！きい！みど！';
const OFFSET = 0.5,
  at = (start, end, rest) => ({ start: start + OFFSET, end: end + OFFSET, ...rest }); // Expose missing time conversions.
const chart = score({ title: 'Synthetic Fill Song', artist: 'Synthetic Group', duration: 30 }, 'Synthetic Author', {
  offset: OFFSET,
  members: [{ id: 'a', name: '合成甲', color: '#E4007F' }],
  events: [
    at(2, 6, { kind: 'mix', text: MIX }), // Separate row before the first lyric in below mode. One second per word.
    at(11, 12, { kind: 'call', text: 'はい！' }), // Two cues under one line. The second has word times and a name to fill in.
    at(12, 14, { kind: 'call', text: 'せーの！ {name}！', members: ['a'], steps: [0, 1.5] }),
    at(15, 16, { kind: 'call', echo: true }), // A sing-along has no words of its own.
    at(21, 23, { kind: 'call', text: 'Oi! Oi! Go!' }), // Splitting narrow letters must preserve layout and fill even the last one.
    at(25, 27, { kind: 'part', members: ['a'] }), // Singers stay off the cheer line and keep their own row without lyrics.
  ],
});
const LYRICS = '[00:10.00]Synthetic first line\n[00:14.00]Synthetic second line\n[00:20.00]Synthetic third line\n';
/** Every cheer under the lines as drawn: its words' pieces with the ink each was given and the ink it shows. */
const cues = (page, holder = '.cue') =>
  page.evaluate(
    holder =>
      [...document.querySelectorAll('#timeline ' + holder)].map(cue => {
        const say = cue.querySelector('.say');
        if (!say) return null;
        // What a reader sees is the product of every opacity from the piece up to the list.
        const shown = node => {
          let o = 1;
          for (let n = node; n && n.id !== 'timeline'; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
          return Math.round(o * 1000) / 1000;
        };
        return {
          text: say.textContent,
          settling: say.classList.contains('settling'),
          pieces: [...say.children].map(node => ({
            kind: node.className,
            b: node.style.getPropertyValue('--b'),
            ink: shown(node),
          })),
        };
      }),
    holder
  );
/** The words a cheer has lit in the list (pieces at full ink), and the words the band has reached (on or past), as text. */
const litWords = page =>
  page.evaluate(() => {
    const say = [...document.querySelectorAll('#timeline .say')].find(node => node.querySelector('.ch'));
    const list = say
      ? [...say.children]
          .filter(node => node.style.getPropertyValue('--b') === '1')
          .map(node => node.textContent)
          .join('')
      : '';
    const band = [...document.querySelectorAll('#band .item .w')]
      .filter(node => /\b(on|past)\b/.test(node.className))
      .map(node => node.textContent)
      .join('');
    return { list: list.trim(), band: band.trim() };
  });
const places = page =>
  page.evaluate(() => {
    // Anchor to row one. The phone player can move the entire list.
    const origin = document.querySelector('#timeline .row').getBoundingClientRect();
    const box = node =>
      (({ left, top, width, height }) => [left - origin.left, top - origin.top, width, height])(
        node.getBoundingClientRect()
      );
    return {
      rows: [...document.querySelectorAll('#timeline .row')].map(box),
      says: [...document.querySelectorAll('#timeline .say')].map(box),
      scroll: document.querySelector('.ed-lyrics').scrollTop,
    };
  });
/** Splitting a cheer into characters moves nothing: every box within half a pixel, the list where it was. */ function unmoved(
  before,
  after,
  message
) {
  assert.equal(after.scroll, before.scroll, message + '：列表滚动位置变了');
  for (const key of ['rows', 'says']) {
    assert.equal(after[key].length, before[key].length, message);
    after[key].forEach((box, i) =>
      box.forEach((value, j) =>
        assert.ok(Math.abs(value - before[key][i][j]) <= 0.5, `${message}：${key}[${i}] ${before[key][i]} → ${box}`)
      )
    );
  }
}
/** The lyric's own dim ink here (a line not being sung), which the cheers must not go under. */
const lyricDim = page =>
  page.evaluate(() =>
    Number(getComputedStyle(document.querySelector('#timeline .row.line:not(.focus) .text .ink')).opacity)
  );
const legibility = (page, holder = '.cue') =>
  page.evaluate(holder => {
    // Compare contrast on the same text at each opacity.
    const node = document.querySelector('#timeline ' + holder + ' .say').firstElementChild,
      numbers = value => value.match(/[\d.]+/g).map(Number);
    let ink = 1;
    for (let n = node; n && n.id !== 'timeline'; n = n.parentElement) ink *= Number(getComputedStyle(n).opacity);
    let ground = null;
    for (let n = node; n && !ground; n = n.parentElement) {
      const c = numbers(getComputedStyle(n).backgroundColor);
      if (c.length < 4 || c[3] > 0.99) ground = c;
    }
    const text = numbers(getComputedStyle(node).color);
    const light = c => {
      const [r, g, b] = c
        .slice(0, 3)
        .map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = alpha => {
      const [a, b] = [light(text.slice(0, 3).map((v, i) => v * alpha + ground[i] * (1 - alpha))), light(ground)].sort(
        (x, y) => y - x
      );
      return (a + 0.05) / (b + 0.05);
    };
    return {
      ink: Math.round(ink * 1000) / 1000,
      ratio: ratio(ink),
      at: Object.fromEntries([0.5, 0.6, 0.66, 0.72, 0.78, 1].map(alpha => [alpha, ratio(alpha)])),
    };
  }, holder);
const seek = (page, time) =>
  steps(
    page,
    [setSeek, time], // Read the first painted frame after the seek lands.
    [waitFor, time => Math.abs(Number(document.querySelector('#seek').value) - time) < 0.05, time],
    afterPaint
  );
/** The resting ink of cheer words still to come. */ const restInk = colorScheme =>
  colorScheme === 'dark' ? 0.6 : 0.66;
const whole = (cue, ink) =>
  cue.pieces.length === 1 && cue.pieces[0].kind === 'ink' && cue.pieces[0].ink === ink && !cue.settling;
async function seekAndRest(page, time, index, dim, holder) {
  await steps(page, [seek, time], [rested, index, dim, holder]);
}
/** A cheer that is over is one piece of text in the dim ink again, once it has eased back. */ async function rested(
  page,
  index,
  dim,
  holder = '.cue'
) {
  await page.waitForFunction(
    ([index, dim, holder]) => {
      const say = document.querySelectorAll('#timeline ' + holder)[index].querySelector('.say');
      return (
        say.children.length === 1 &&
        say.firstElementChild.className === 'ink' &&
        !say.classList.contains('settling') &&
        Math.abs(Number(getComputedStyle(say.firstElementChild).opacity) - dim) < 0.001
      );
    },
    [index, dim, holder]
  );
}
async function open(browser, origin, options, { lyrics = LYRICS, file = chart, video = false } = {}) {
  const context = await siteContext(
    browser,
    origin,
    options,
    video && (route => route.fulfill({ contentType: 'text/javascript', body: PLAYER }))
  );
  const opened = await pageAt(context, origin + '/guide/'),
    { page } = opened;
  await writeDraft(
    page,
    { chart: file, lyricsText: lyrics, lyricsOwned: true },
    { local: { 'cheerbook.editor.cues.v1': { band: true, below: true } } }
  );
  await visitChart(page, origin + '/editor/?draft=fixture', file.song.title);
  if (video) await page.locator('#video-frame iframe[data-video="SynthFill01"]').waitFor();
  else await loadAudio(page, 30);
  await page.waitForFunction(
    () => !document.querySelector('#seek').disabled && Number(document.querySelector('#seek').max) >= 29
  );
  return opened;
}
/** Changes the page's language to `locale` and waits until the page is drawn in it. */ async function chooseLanguage(
  page,
  locale
) {
  await steps(page, [readFrom, locale => CBLocale.choose(locale), locale], [inLanguage, locale], afterPaint);
}
const watching = page => page.evaluate(() => document.querySelector('#editor').dataset.mode === 'watch');
async function watch(page, selector, count, noLyrics = false) {
  if (!(await watching(page))) await page.locator('#mode-watch').click();
  const scope = '#editor[data-mode="watch"]' + (noLyrics ? '[data-lyrics="none"]' : '');
  await page.waitForFunction(
    ([items, length]) => document.querySelectorAll(items).length === length,
    [scope + ' ' + selector, count]
  );
}
const description = ({ viewport, colorScheme, locale, reducedMotion }, language) =>
  [viewport.width + '×' + viewport.height, colorScheme, ...(language ? [locale] : []), reducedMotion].join(' ');
async function scenario(browser, origin, options) {
  const still = options.reducedMotion === reducedMotion[1];
  const read = await withPage(open(browser, origin, options), async page => {
    if (!(await watching(page))) {
      // Making: no cheers are written under the lines, so nothing is filled.
      expectAll
        .equal(await steps(page, [seek, 4], [countOf, '#timeline .cues']), 0, '制作模式不画歌词下方的应援')
        .equal(await countOf(page, '#timeline .say .ch'), 0);
      await page.locator('#mode-watch').click();
    }
    await page.waitForFunction(
      () =>
        document.querySelector('#editor').dataset.mode === 'watch' &&
        document.querySelectorAll('#timeline .cue').length === 5
    );
    const lyric = await lyricDim(page);
    assert.ok(lyric > 0.3 && lyric < 1, '歌词行的暗墨：' + lyric);
    const standard = restInk(options.colorScheme),
      dim = Math.max(standard, lyric); // Use restInk's dim lyric target as the minimum.
    // Screen readers: the line of cheers stays hidden and the row keeps its one name.
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('#timeline .cues')].map(node => node.getAttribute('aria-hidden'))
      ),
      ['true', 'true', 'true', 'true']
    );
    const names = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('#timeline > li')].map(node => node.getAttribute('aria-label'))
      );
    const named = await names();
    assert.ok(named[0].includes(MIX) && named[1].includes('せーの！ 合成甲！'), named.join(' | '));
    const read = await steps(page, [seekAndRest, 1, 0, dim], legibility); // Each pending cue starts as one dim text run.
    expectAll
      .equal(read.ink, dim, '还没喊到的应援文字的墨色')
      .ok(read.ratio >= 4.5, `未填文字的对比度 ${read.ratio.toFixed(2)} 不低于 4.5:1`);
    // The dot and the kind beside the words rest as quiet as the words, until the row is the one being sung.
    assert.equal(
      await page.evaluate(() =>
        Number(getComputedStyle(document.querySelector('#timeline .row:not(.focus) .cue .kind')).opacity)
      ),
      standard,
      '种类与文字同样安静'
    );
    let drawn = await cues(page);
    assert.deepEqual(
      drawn.map(cue => cue && cue.text),
      [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!']
    );
    for (const cue of drawn.filter(Boolean)) assert.ok(whole(cue, dim), '开始前是暗墨的一整块：' + JSON.stringify(cue));
    const resting = await places(page);

    await seek(page, 4.02);
    drawn = await cues(page);
    assert.equal(drawn[0].text, MIX, 'Preserve the full MIX text on a jump into the middle');
    unmoved(resting, await places(page), '全角 MIX 拆成逐字');
    assert.deepEqual(
      drawn[0].pieces.map(piece => piece.kind),
      Array(12).fill('ch'),
      'Split the current row into character marks without moving it'
    );
    if (still) {
      // Reduce Motion: no sweep. The whole cheer is lit at once.
      assert.deepEqual(
        drawn[0].pieces.map(piece => [piece.b, piece.ink]),
        Array(12).fill(['1', 1]),
        '减少动态时整条一次点亮'
      );
    } else {
      // Word by word, as the band marks them: the third word began at 4 s and is whole at once, the fourth still dim.
      assert.deepEqual(
        drawn[0].pieces.slice(0, 9).map(piece => [piece.b, piece.ink]),
        Array(9).fill(['1', 1]),
        '第三个词一开始就整词点亮'
      );
      assert.deepEqual(
        drawn[0].pieces.slice(9).map(piece => [piece.b, piece.ink]),
        Array(3).fill(['0', dim]),
        '第四个词还是暗墨'
      );
      assert.deepEqual(
        await litWords(page),
        { list: 'あか！しろ！きい！', band: 'あか！しろ！きい！' },
        '列表与提示条亮到同一个词'
      );
    }
    for (const cue of drawn.slice(1).filter(Boolean))
      assert.ok(whole(cue, dim), '别的应援不受影响：' + JSON.stringify(cue));
    assert.equal(await countOf(page, '#timeline .say .ch'), 12, '只有进行中的应援拆成逐字');
    assert.equal(
      await textOf(page, '#band .item .w.on'),
      'きい！',
      'The bottom band and timeline must highlight the same word'
    );
    assert.deepEqual(await names(), named);

    for (const checked of [false, true]) {
      // The list drawn again in the middle of a cheer (the display choice) is right at once.
      await page.evaluate(checked => {
        const box = document.querySelector('#show-below');
        box.checked = checked;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      }, checked);
      if (!checked) assert.equal(await countOf(page, '#timeline .say .ch'), 0);
    }
    drawn = await steps(page, afterPaint, cues);
    assert.deepEqual(
      [drawn[0].pieces.length, drawn[0].pieces[0].ink, drawn[0].pieces[11].ink],
      [12, 1, still ? 1 : dim],
      '重画后立刻对上'
    );
    // Changing the page language mid-cheer must preserve the words and current progress.
    const texts = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('#timeline .say, #timeline .row.line .text')].map(node => node.textContent)
      );
    const written = await texts();
    await chooseLanguage(page, options.locale === 'en' ? 'ja' : 'en');
    assert.deepEqual(await texts(), written, '切换语言后列表里的文字不变');
    drawn = await cues(page);
    assert.deepEqual(
      [drawn[0].pieces.length, drawn[0].pieces[0].ink, drawn[0].pieces[11].ink],
      [12, 1, still ? 1 : dim],
      '切换语言后这条继续填'
    );
    assert.equal(await countOf(page, '#timeline .say .ch'), 12);
    drawn = await steps(page, [seek, 4.9], cues);
    if (!still)
      assert.deepEqual(
        drawn[0].pieces.map(piece => piece.ink),
        [...Array(9).fill(1), dim, dim, dim],
        '切换语言后照样逐词：' + JSON.stringify(drawn[0].pieces.slice(6))
      );

    assert.equal(
      await steps(page, [seekAndRest, 7, 0, dim], [countOf, '#timeline .say .ch']),
      0,
      'Text must rejoin as the highlight fades'
    );
    drawn = await steps(page, [seek, 11.5], cues);
    assert.deepEqual(
      [drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink],
      [3, 1, 1],
      'Each cheer keeps its own time'
    );
    assert.ok(whole(drawn[0], dim) && whole(drawn[2], dim));
    drawn = await steps(page, [seekAndRest, 13.6, 1, dim], cues);
    assert.equal(drawn[2].pieces.length, 9, 'Render all nine characters while the timed name lights');
    assert.deepEqual(
      drawn[2].pieces.slice(0, 4).map(piece => piece.ink),
      [1, 1, 1, 1]
    );
    assert.deepEqual(
      drawn[2].pieces.slice(4).map(piece => piece.ink),
      [1, 1, 1, 1, 1],
      '名字这个词随自己的时间整词点亮'
    );
    assert.equal(await textOf(page, '#band .item .w.on'), '合成甲！');
    await seekAndRest(page, 20.5, 2, dim); // Latin text stays put. The last word is dark halfway through and fully filled at the end.
    await chooseLanguage(page, options.locale); // Return to the original language after two lines have already split into characters.
    assert.deepEqual(await texts(), written, '唱过的歌词行在切换语言后文字不变');
    const latinRest = await places(page);
    drawn = await steps(page, [seek, 22], cues);
    unmoved(latinRest, await places(page), '半角 Call 拆成逐字');
    expectAll.equal(drawn[4].pieces.length, 11).deepEqual(
      drawn[4].pieces.slice(0, 3).map(piece => piece.ink),
      [1, 1, 1]
    );
    assert.deepEqual(
      drawn[4].pieces.slice(8).map(piece => piece.ink),
      still ? [1, 1, 1] : [dim, dim, dim]
    );
    assert.deepEqual(
      (await steps(page, [seek, 22.97], cues))[4].pieces.map(piece => piece.ink),
      Array(11).fill(1),
      '结束前每个字都到满墨'
    );
    await seekAndRest(page, 23.5, 4, dim);
    unmoved(latinRest, await places(page), '半角 Call 还原成一整块');
    await seekAndRest(page, 1, 2, dim); // Back before everything: dark again.
    for (const cue of (await cues(page)).filter(Boolean)) assert.ok(whole(cue, dim));
    if (!still) {
      // Playing: the fill runs on by itself.
      await steps(page, [seek, 1.8], '#play');
      await page.waitForFunction(() => {
        const marks = [...document.querySelectorAll('#timeline .cue:first-child .say .ch')].map(node =>
          node.style.getPropertyValue('--b')
        );
        return marks.length === 12 && marks[0] === '1' && marks[11] === '0';
      });
      await page.locator('#play').click();
    }
    return read;
  });
  console.log(
    'PASS',
    description(options, true),
    `未填 ${read.ink}（对比度 ${read.ratio.toFixed(2)}，0.5 时 ${read.at[0.5].toFixed(2)}）`
  );
}
/** Increase Contrast: the dim ink is the lyric's stronger one, never weaker than the line above. */
async function contrast(browser, origin, colorScheme) {
  await withPage(
    open(browser, origin, { viewport: desktop[0], contrast: contrasts[1], colorScheme, locale: locales[0] }),
    async page => {
      const dim = await steps(
        page,
        '#mode-watch',
        [waitFor, () => document.querySelectorAll('#timeline .cue').length === 5],
        lyricDim
      );
      assert.ok(await page.evaluate(() => matchMedia('(prefers-contrast: more)').matches));
      assert.equal((await legibility(page)).ink, dim, '增强对比度下未填文字用歌词行更深的暗墨');
      const drawn = await steps(page, [seek, 4.02], cues);
      assert.ok(dim >= 0.75, '增强对比度下的暗墨：' + dim);
      expectAll.deepEqual([drawn[0].pieces[0].ink, drawn[0].pieces[11].ink], [1, dim]).ok(whole(drawn[1], dim));
    }
  );
  console.log('PASS increased contrast', colorScheme);
}
/** A chart without lyrics: every cheer has a row of its own, which says its words and fills them the same way. */
async function bare(browser, origin, options) {
  const still = options.reducedMotion === reducedMotion[1],
    TAG = '.tag';
  const read = await withPage(open(browser, origin, options, { lyrics: '' }), async page => {
    await watch(page, '#timeline .tag', 6, true);
    assert.equal(await countOf(page, '#timeline .cues'), 0);
    // The words have the row's width.
    const [tagWidth, rowWidth] = await page.evaluate(() => {
      const row = document.querySelector('#timeline .row');
      return [row.querySelector('.tag').getBoundingClientRect().width, row.getBoundingClientRect().width];
    });
    assert.ok(tagWidth > rowWidth * 0.6, `应援的文字占这一行的大半，不挤在时间列里：${tagWidth} / ${rowWidth}`);
    const column = await page.evaluate(() =>
      [...document.querySelectorAll('#timeline .row')].map(row => {
        // No timestamp gutter, even on phones.
        const style = getComputedStyle(row),
          words = row.querySelector('.tag').getBoundingClientRect();
        return {
          time: !!row.querySelector('.time')?.getClientRects().length,
          inset:
            words.left -
            row.getBoundingClientRect().left -
            parseFloat(style.borderInlineStartWidth) -
            parseFloat(style.paddingInlineStart),
        };
      })
    );
    for (const row of column)
      assert.ok(
        !row.time && Math.abs(row.inset) <= 1,
        '没有歌词的观看列表不显示时间列，文字从这一行的起点开始：' + JSON.stringify(row)
      );
    const names = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('#timeline > li, #timeline .tag')].map(node => node.getAttribute('aria-label'))
      );
    const named = await names();
    assert.ok(
      named.some(name => name && name.includes(MIX) && name.includes('0:02.0')),
      named.join(' | ')
    ); // Speak times with the full text.
    let drawn = await steps(page, [seek, 1], [cues, TAG]);
    assert.deepEqual(
      drawn.map(cue => cue && cue.text),
      [MIX, 'はい！', 'せーの！ 合成甲！', null, 'Oi! Oi! Go!', null]
    );
    const read = await legibility(page, TAG),
      dim = read.ink;
    expectAll
      .equal(dim, restInk(options.colorScheme), '没有歌词的列表里未填文字的墨色')
      .ok(read.ratio >= 4.5, `未填文字的对比度 ${read.ratio.toFixed(2)} 不低于 4.5:1`);
    const lines = await page.evaluate(() =>
      [...document.querySelectorAll('#timeline .tag:has(.say)')].map(tag => {
        const kind = tag.querySelector('.kind').getBoundingClientRect(),
          say = tag.querySelector('.say').getBoundingClientRect();
        return {
          left: Math.abs(kind.left - say.left),
          below: say.top - kind.bottom,
          smaller:
            parseFloat(getComputedStyle(tag.querySelector('.kind')).fontSize) <
            parseFloat(getComputedStyle(tag.querySelector('.say')).fontSize),
        };
      })
    );
    assert.equal(lines.length, 4, 'Measure all four lines before checking their alignment');
    for (const line of lines)
      assert.ok(
        line.left <= 0.5 && line.below >= -0.5 && line.smaller,
        '种类在上、全文在下，左边对齐：' + JSON.stringify(line)
      );
    assert.equal(await countOf(page, '#timeline .tag .name'), 0, '没有名称的应援不另起名称');
    for (const cue of drawn.filter(Boolean)) assert.ok(whole(cue, dim), '开始前是一整块：' + JSON.stringify(cue));
    assert.equal(
      await steps(page, [seek, 1.9], [countOf, '#timeline .say .ch']),
      0,
      'Keep the words intact 100 ms before the MIX'
    );
    const resting = await places(page);
    drawn = await steps(page, [seek, 4.02], [cues, TAG]);
    unmoved(resting, await places(page), '没有歌词的列表：MIX 拆成逐字');
    assert.deepEqual(
      drawn[0].pieces.map(piece => piece.kind),
      Array(12).fill('ch')
    );
    assert.deepEqual(
      drawn[0].pieces.slice(0, 6).map(piece => piece.ink),
      Array(6).fill(1),
      '前两个词满墨'
    );
    assert.deepEqual(
      drawn[0].pieces.slice(9).map(piece => piece.ink),
      Array(3).fill(still ? 1 : dim),
      '第四个词还没亮'
    );
    if (!still)
      assert.deepEqual(
        drawn[0].pieces.slice(6, 9).map(piece => piece.ink),
        [1, 1, 1],
        '第三个词一开始就整词点亮'
      );
    if (!still)
      assert.deepEqual(
        await litWords(page),
        { list: 'あか！しろ！きい！', band: 'あか！しろ！きい！' },
        '列表与提示条亮到同一个词'
      );
    expectAll
      .equal(await textOf(page, '#band .item .w.on'), 'きい！')
      .equal(await countOf(page, '#timeline .say .ch'), 12);
    assert.deepEqual(await names(), named, '读屏名称不变');
    drawn = await steps(page, [chooseLanguage, options.locale === 'en' ? 'ja' : 'en'], [cues, TAG]);
    assert.deepEqual(
      [drawn[0].text, drawn[0].pieces.length, drawn[0].pieces[0].ink],
      [MIX, 12, 1],
      'Keep filling across a language switch'
    );

    await page.locator('#timeline .row').nth(1).click(); // Seek to this cue and check its fill with the pointer elsewhere.
    await page.waitForFunction(() => Math.abs(Number(document.querySelector('#seek').value) - 11) < 0.05);
    if (!options.hasTouch) await page.mouse.move(2, 2);
    drawn = await steps(page, [seekAndRest, 11.5, 0, dim, TAG], [cues, TAG]);
    assert.deepEqual([drawn[1].pieces.length, drawn[1].pieces[0].ink, drawn[1].pieces[2].ink], [3, 1, 1]);
    for (const index of [3, 5]) {
      // Sing-alongs have no words and singers aren't cheers. Both rows stay intact.
      assert.equal(await page.locator('#timeline .row').nth(index).locator('.say').count(), 0);
      assert.ok((await page.locator('#timeline .row').nth(index).locator('.tag').innerText()).trim().length > 0);
    }
    assert.ok((await page.locator('#timeline .row').nth(5).locator('.tag').innerText()).includes('合成甲'));
    assert.deepEqual(
      (await steps(page, [seek, 22.97], [cues, TAG]))[4].pieces.map(piece => piece.ink),
      Array(11).fill(1),
      '结束前每个字都到满墨'
    );
    await seekAndRest(page, 23.5, 4, dim, TAG);
    return read;
  });
  console.log(
    'PASS no lyrics',
    description(options, false),
    `未填 ${read.ink}（对比度 ${read.ratio.toFixed(2)}，0.78 时 ${read.at[0.78].toFixed(2)}）`
  );
}
const PLAYER = fakeApi({ ready: 100, duration: 60, expose: true }); // testPlayer.time runs on the fake YouTube video's clock.
/** The video has three seconds of pre-roll before song time zero. */ async function beforeSong(browser, origin) {
  const file = {
    ...chart,
    events: [{ start: 0.2, end: 1.7, kind: 'call', text: 'いくよ！' }, ...chart.events],
    videos: [{ platform: 'youtube', id: 'SynthFill01', start: 3 }],
  };
  await withPage(
    open(
      browser,
      origin,
      { viewport: desktop[0], colorScheme: colorSchemes[1], locale: locales[0] },
      { file, video: true }
    ),
    async page => {
      const videoAt = async (time, clock) => {
        await page.evaluate(time => {
          window.testPlayer.time = time;
        }, time);
        await steps(
          page,
          [waitFor, clock => document.querySelector('#clock').textContent.startsWith(clock), clock],
          afterPaint
        );
      };
      await watch(page, '#timeline .cue', 6);
      const dim = restInk(colorSchemes[1]);
      await videoAt(3 + 4.02, '0:04.0'); // Well into the song first, so the steps back are jumps the player reports.
      assert.equal((await cues(page))[1].pieces.length, 12);
      await videoAt(2.9, '0:00.0'); // 0.1 s before the song (video 2.9 s): by the file's offset alone the first cheer would be under way.
      let drawn = await steps(page, [rested, 1, dim], cues);
      assert.ok(whole(drawn[0], dim), '歌曲开始之前不亮：' + JSON.stringify(drawn[0]));
      assert.equal(await countOf(page, '#band .item .w'), 0, '提示条在歌曲开始之前也没有进行中的应援');
      await videoAt(3.4, '0:00.4'); // 0.4 s into the song, inside the first cue (−0.3 to 1.2 s).
      drawn = await cues(page);
      assert.deepEqual([drawn[0].pieces.length, drawn[0].pieces[0].ink], [4, 1], '歌曲开始之后照常填色');
    }
  );
  console.log('PASS before the song starts in a video');
}
/** Use the chart language for cheer names and words even when the page language differs. */ async function languages(
  browser,
  origin
) {
  const file = {
    ...chart,
    song: { title: 'スイートな合成曲', artist: '합성그룹', duration: 30 },
    events: [
      at(2, 4, { kind: 'call', text: '举灯！举灯！' }),
      at(5, 7, { kind: 'call', text: 'はい！はい！', name: '合成コール' }),
      at(8, 9, { kind: 'call', text: '사랑해！' }),
    ],
  };
  const lyrics = '[00:01.00]合成の歌詞を歌う\n[00:10.00]合成的第二行歌词\n';
  const langs = (page, selector) =>
    page.evaluate(
      selector => [...document.querySelectorAll(selector)].map(node => node.getAttribute('lang')),
      selector
    );
  const look = async page => ({
    title: await langs(page, '#song-summary .song-title'),
    artist: await langs(page, '#song-summary .song-artist'),
    lyrics: await langs(page, '#timeline .row.line .text'),
    words: await langs(page, '#timeline .say'),
  });
  const openSong = (file, lyrics) =>
    open(browser, origin, { viewport: desktop[0], colorScheme: colorSchemes[0], locale: locales[0] }, { file, lyrics });
  for (const [declared, cheers] of [
    [undefined, [null, 'ja', 'ko']],
    ['zh-Hans', ['zh-Hans', 'zh-Hans', 'zh-Hans']],
  ]) {
    const where = declared ? `the file says ${declared}` : 'the file names no language',
      named = declared ? { ...file, language: declared } : file;
    await withPage(openSong(named, lyrics), async page => {
      await watch(page, '#timeline .cue', 3);
      assert.deepEqual(
        await look(page),
        { title: ['ja'], artist: ['ko'], lyrics: ['ja', null], words: cheers },
        where + ': the title, artist, lyrics and cheers'
      );
      await seek(page, 2.5); // The band shows the same cheers in the same language, and the name of the one coming next.
      assert.deepEqual(
        [...new Set(await langs(page, '#band .item .orig'))],
        [cheers[0]],
        where + ': the band, a Chinese cheer'
      );
      await seek(page, 5.5);
      assert.deepEqual(
        [...new Set(await langs(page, '#band .item .orig'))],
        [cheers[1]],
        where + ': the band, a Japanese cheer'
      );
      assert.deepEqual(
        await steps(page, [seek, 4.6], [langs, '#band .next [lang]']),
        [cheers[1]],
        where + ': the name of the cheer coming next'
      );
    });
    await withPage(openSong(named, ''), async page => {
      // Without lyrics, one row per cheer with its name over the words.
      await watch(page, '#timeline .tag', 3);
      assert.deepEqual(
        { words: await langs(page, '#timeline .tag .say'), names: await langs(page, '#timeline .tag .name') },
        { words: cheers, names: [cheers[1]] },
        where + ': a list of cheers alone'
      );
    });
  }
  console.log('PASS the words of a file tagged with their language');
}
const noLyrics = [
  common[0],
  common[2],
  common[3],
  {
    viewport: phone.portrait,
    colorScheme: colorSchemes[0],
    locale: locales[0],
    reducedMotion: reducedMotion[1],
    isMobile: true,
    hasTouch: true,
  },
];
siteChecks([languages], [scenario, null, common], [contrast, null, colorSchemes], [bare, null, noLyrics], [beforeSong]);
