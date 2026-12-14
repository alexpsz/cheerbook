'use strict'; // Without lyrics, keep the entire cheer aligned under its label. Recheck wrapping after filling names and resizing.
const {
  score,
  assert,
  withSite,
  desktop,
  tablet,
  phone,
  chineseViewport,
  draftPage,
  steps,
  inMode,
  editorReady,
} = require('./browser-page.cjs');
const { editFromMenu } = require('./watch-toolbar-browser.cjs');
const HINT = '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高';
// A full 120-character cheer without ！ stays in one capsule.
const LONG = 'ゴウセイ'.repeat(30),
  MIX =
    'あー！よっしゃいくぞー！合成タイガー！合成ファイヤー！合成サイバー！合成ファイバー！合成ダイバー！合成バイバー！合成ジャージャー！';
const examples = [
  // Event, kind, viewer name and text, editor title. Echo requires lyrics.
  [{ start: 1, end: 3, kind: 'note', text: '短提示' }, 'note', '', '短提示', '提示：短提示'],
  [{ start: 5, end: 8, kind: 'note', text: HINT }, 'note', '', HINT, '提示：合成提示：副歌前…'],
  [
    { start: 10, end: 14, kind: 'call', text: '{name}ちゃーん', members: ['a', 'b'] },
    'call',
    '',
    '合成甲・合成乙ちゃーん',
    'Call：合成甲・合成乙ち…',
  ],
  [
    { start: 16, end: 20, kind: 'call', name: '合成口号', text: 'おーれーの合成' },
    'call',
    '合成口号',
    'おーれーの合成',
    '合成口号',
  ],
  [{ start: 22, end: 30, kind: 'mix', text: MIX }, 'mix', '', MIX, 'あー！よっしゃいくぞー！…'],
  [
    { start: 32, end: 40, kind: 'mix', mixRef: 'tradition:synthetic-one', text: 'ゴウセイ！ミックス！' },
    'mix',
    'ゴウセイMIX',
    'ゴウセイ！ミックス！',
    'ゴウセイMIX',
  ],
  [{ start: 42, end: 46, kind: 'call', echo: true }],
  [{ start: 50, end: 58, kind: 'mix', text: LONG }, 'mix', '', LONG, LONG],
];
const CHART = score({ title: '合成观看之歌', artist: '合成组合', duration: 120 }, '合成作者', {
  members: [
    { id: 'a', name: '合成甲', color: '#E4007F' },
    { id: 'b', name: '合成乙', color: '#00A0E9' },
  ],
  events: examples.map(([event]) => event),
});
const ROWS = examples.map(([, ...expected]) => expected).filter(row => row.length);
const tags = page =>
  page.locator('#timeline .tag:not([data-kind="part"])').evaluateAll(all =>
    all
      .filter(tag => tag.checkVisibility())
      .map(tag => {
        const box = tag.getBoundingClientRect(),
          row = tag.closest('.row'),
          time = row.querySelector('.time');
        const words = tag.children[1],
          kind = tag.querySelector('.kind').getBoundingClientRect(),
          name = tag.querySelector('.name');
        const range = document.createRange();
        range.selectNodeContents(words); // One line box for every line, including wraps.
        const lines = [...range.getClientRects()]
          .filter(rect => rect.width > 0)
          .filter((rect, i, all) => all.findIndex(other => Math.abs(other.top - rect.top) < rect.height / 2) === i);
        const when = tag.querySelector('.when');
        return {
          whenShown: !!when && when.checkVisibility() && when.getBoundingClientRect().width > 0,
          radius: parseFloat(getComputedStyle(tag).borderTopLeftRadius),
          height: box.height,
          firstLine: lines[0] && { top: lines[0].top, bottom: lines[0].bottom },
          kindTop: kind.top,
          kindMid: (kind.top + kind.bottom) / 2,
          timeMid: time && (time.getBoundingClientRect().top + time.getBoundingClientRect().bottom) / 2,
          kind: tag.dataset.kind,
          name: name ? name.textContent : '',
          text: words.textContent,
          label: tag.getAttribute('aria-label'),
          width: box.width,
          list: document.querySelector('#timeline').clientWidth,
          spills: tag.scrollWidth > tag.clientWidth + 1,
          time: !!time && time.checkVisibility() && time.getBoundingClientRect().width > 0,
          kindLeft: kind.left,
          kindBottom: kind.bottom,
          nameBeside: !name || Math.abs(name.getBoundingClientRect().top - kind.top) < kind.height,
          wraps: lines.length,
          lineLefts: lines.map(rect => rect.left),
          wordsTop: lines[0]?.top,
          ruleLeft: row.querySelector('.body').getBoundingClientRect().left,
        };
      })
  );
async function open(browser, origin, viewport, lyricsText = '') {
  const options = chineseViewport(viewport),
    record = { chart: CHART, ...(lyricsText ? { lyricsText, lyricsOwned: true } : {}) };
  return { ...(await draftPage(browser, origin, options, { record, mode: null })), small: !!options.isMobile };
}
async function review(browser, origin, viewport) {
  const { page, close, small } = await open(browser, origin, viewport);
  await editorReady(page);
  if (!small) await page.locator('#mode-watch').click(); // A draft with cheers opens in watch mode only on phones.
  await inMode(page, 'watch');
  const where = `${viewport.width}x${viewport.height}`;
  const jumps = await page.locator('#seek').evaluate(
    (seek, positions) => {
      // Count synchronous position reports for seeks in both directions.
      const observer = new MutationObserver(() => {});
      observer.observe(document.querySelector('#clock'), { childList: true, characterData: true, subtree: true });
      const results = positions.map(position => {
        seek.value = String(position);
        seek.dispatchEvent(new Event('input', { bubbles: true }));
        return [document.querySelector('#timeline .row.focus')?.dataset.row ?? null, observer.takeRecords().length];
      });
      observer.disconnect();
      return results;
    },
    [10, 32, 5, 1, 0]
  );
  assert.deepEqual(
    jumps.map(([row]) => row),
    ['2', '5', '1', '0', null],
    where
  );
  assert.ok(
    jumps.every(([, writes]) => writes <= 1),
    `${where}: each seek updates the clock once, got ${JSON.stringify(jumps)}`
  );
  const shown = (await tags(page)).filter(tag => !/跟唱/.test(tag.label));
  assert.deepEqual(
    shown.map(tag => [tag.kind, tag.name, tag.text]),
    ROWS.map(([kind, name, text]) => [kind, name, text]),
    `${where}: what each cheer shows`
  );
  for (const [i, tag] of shown.entries()) {
    assert.ok(
      tag.label.includes(ROWS[i][1]) && tag.label.includes(ROWS[i][2]),
      `${where}: the spoken name of “${ROWS[i][2]}” carries the same name and words`
    );
    assert.ok(!tag.spills, `${where}: “${tag.text}” stays inside its row`);
    assert.ok(
      tag.nameBeside && tag.wordsTop >= tag.kindBottom - 0.5,
      `${where}: “${tag.text}” sits under the line of its kind and name`
    );
    assert.ok(
      tag.lineLefts.every(left => Math.abs(left - tag.kindLeft) <= 0.5),
      `${where}: every line of “${tag.text}” starts where its kind does (${tag.lineLefts} / ${tag.kindLeft})`
    );
    if (small)
      assert.ok(
        Math.abs(tag.ruleLeft - tag.kindLeft) <= 0.5,
        `${where}: the rule between rows starts where the words do`
      );
    assert.ok(!tag.time, `${where}: no time column beside “${tag.text}”`);
    if (small)
      assert.ok(
        tag.width > tag.list * 0.8,
        `${where}: the words take the row's whole width (${Math.round(tag.width)} of ${tag.list})`
      );
  }
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    `${where}: the page does not scroll sideways`
  );
  // The long ones wrap on a phone, and the wrapped lines are the ones checked above.
  if (small && viewport === phone.portrait)
    assert.ok(shown.find(tag => tag.text === MIX).wraps > 1, `${where}: the long MIX wraps`);
  if (small && viewport === phone.portrait) {
    // Making on a phone: a row that wraps keeps its kind and its time on its first line.
    const long = (await steps(page, '#phone-edit', [inMode, 'edit'], tags)).find(tag => tag.text === LONG);
    const onFirst = mid => mid >= long.firstLine.top && mid <= long.firstLine.bottom;
    assert.ok(long.wraps > 1, `${where}: making, the longest words wrap (${long.wraps})`);
    assert.ok(
      onFirst(long.kindMid) && onFirst(long.timeMid),
      `${where}: making, the kind and the time sit on the first line (${long.kindMid} / ${long.timeMid} / ${JSON.stringify(long.firstLine)})`
    );
  }
  if (!small) {
    const capsules = (await steps(page, editFromMenu, tags)).filter(tag => !/跟唱/.test(tag.label)); // The editor's capsules keep their short titles.
    assert.deepEqual(
      capsules.map(tag => tag.text),
      ROWS.map(row => row[3]),
      `${where}: editing shows the short titles`
    );
    assert.deepEqual(
      capsules.filter(tag => tag.whenShown).map(tag => tag.text),
      [],
      `${where}: without lyrics a capsule shows no time of its own`
    );
    const one = capsules.find(tag => tag.text === ROWS[0][3]),
      long = capsules.find(tag => tag.text === LONG);
    assert.ok(
      one.wraps === 1 && one.radius >= one.height / 2 - 0.5,
      `${where}: a one-line capsule stays a capsule (${one.radius} / ${one.height})`
    );
    assert.ok(long.wraps > 1, `${where}: the longest words wrap (${long.wraps})`);
    assert.ok(
      Math.abs(long.radius - one.height / 2) <= 0.5,
      `${where}: a wrapped capsule's corners are half a one-line capsule's height (${long.radius} / ${one.height})`
    );
    assert.ok(
      long.lineLefts.every(left => Math.abs(left - long.lineLefts[0]) <= 0.5),
      `${where}: a wrapped capsule's lines start on the left (${long.lineLefts})`
    );
    assert.ok(
      long.kindTop >= long.firstLine.top - 1 && long.kindTop < long.firstLine.bottom,
      `${where}: the kind sits on the first line (${long.kindTop} / ${JSON.stringify(long.firstLine)})`
    );
  }
  await close();
}
/** With lyrics a capsule sits under its line, whose time is not its own: it keeps its time. */ async function withLyrics(
  browser,
  origin
) {
  const { page, close } = await open(browser, origin, desktop[0], '[00:00.00]合成第一行\n[00:30.00]合成第二行\n');
  await page.waitForFunction(
    () =>
      document.querySelector('#editor')?.inert === false &&
      document.querySelector('#editor').dataset.mode === 'edit' &&
      document.querySelector('#editor').dataset.lyrics !== 'none'
  );
  const capsules = (await tags(page)).filter(tag => !/跟唱/.test(tag.label));
  assert.ok(
    capsules.length && capsules.every(tag => tag.whenShown),
    'with lyrics every capsule shows its time: ' + JSON.stringify(capsules.map(tag => [tag.text, tag.whenShown]))
  );
  assert.equal(
    await page.locator('#seek').evaluate(seek => {
      const line = document.querySelectorAll('#timeline .row.line .text')[1];
      const observer = new MutationObserver(() => {});
      observer.observe(line, { childList: true });
      seek.value = '31';
      seek.dispatchEvent(new Event('input', { bubbles: true }));
      const writes = observer.takeRecords().filter(record => record.addedNodes.length).length;
      observer.disconnect();
      return writes;
    }),
    1,
    'a single seek splits and measures the newly focused line once'
  );
  await close();
}
async function main(browser, origin) {
  for (const viewport of [desktop[0], tablet.portrait, tablet.landscape, phone.portrait, phone.landscape])
    await review(browser, origin, viewport);
  await withLyrics(browser, origin);
  console.log('watching without lyrics shows whole cheers: ok');
}
module.exports = { CHART };
if (require.main === module) withSite(main);
