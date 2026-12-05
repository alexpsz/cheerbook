// Offline browser regression. Run with PLAYWRIGHT_PATH pointing to the installed playwright-core.
// Watching without lyrics, the cheers are the whole list. Each row is two lines from one left
// edge: small, the dot, the kind and the cheer's name if it has one; under them all its words, with members'
// names filled in, never a shortened title, wrapping back to that edge. Read out, the row says the same.
// On a phone the time column stays, the words take the rest of the width, and the rule between rows starts
// where the words do.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { build, serve } = require('./cover-morph-browser.cjs');
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { desktop, tablet, phone, watchPageErrors } = require('./browser-matrix.cjs');
const { openMenu } = require('./watch-toolbar-browser.cjs');

const HINT = '合成提示：副歌前把应援棒换成红色，听到鼓点再一起举高';
const MIX = 'あー！よっしゃいくぞー！合成タイガー！合成ファイヤー！合成サイバー！合成ファイバー！合成ダイバー！合成バイバー！合成ジャージャー！';
const CHART = {
  format: 'liveglow-cheer', version: 1,
  song: { title: '合成观看之歌', artist: '合成组合', duration: 120 },
  members: [{ id: 'a', name: '合成甲', color: '#E4007F' }, { id: 'b', name: '合成乙', color: '#00A0E9' }],
  events: [
    { start: 1, end: 3, kind: 'note', text: '短提示' },
    { start: 5, end: 8, kind: 'note', text: HINT },
    { start: 10, end: 14, kind: 'call', text: '{name}ちゃーん', members: ['a', 'b'] },
    { start: 16, end: 20, kind: 'call', name: '合成口号', text: 'おーれーの合成' },
    { start: 22, end: 30, kind: 'mix', text: MIX },
    { start: 32, end: 40, kind: 'mix', mixRef: 'tradition:synthetic-one', text: 'ゴウセイ！ミックス！' },
    { start: 42, end: 46, kind: 'call', echo: true },
  ],
  credits: { authors: [{ name: '合成作者' }], permission: 'original' },
};
// [kind, the name above (none: ''), the words under it while watching, the short title the editor's capsules keep]
const ROWS = [
  ['note', '', '短提示', '提示：短提示'],
  ['note', '', HINT, '提示：合成提示：副歌前…'],
  ['call', '', '合成甲・合成乙ちゃーん', 'Call：合成甲・合成乙ち…'],
  ['call', '合成口号', 'おーれーの合成', '合成口号'],
  ['mix', '', MIX, 'あー！よっしゃいくぞー！…'],
  ['mix', 'ゴウセイMIX', 'ゴウセイ！ミックス！', 'ゴウセイMIX'],
];

const tags = page => page.locator('#timeline .tag:not([data-kind="part"])').evaluateAll(all => all.filter(tag => tag.checkVisibility()).map(tag => {
  const box = tag.getBoundingClientRect(), row = tag.closest('.row'), time = row.querySelector('.time');
  const words = tag.children[1], kind = tag.querySelector('.kind').getBoundingClientRect(), name = tag.querySelector('.name');
  // Every line the words take, including the ones they wrap onto: the text's own line boxes, one per line.
  const range = document.createRange();
  range.selectNodeContents(words);
  const lines = [...range.getClientRects()].filter(rect => rect.width > 0)
    .filter((rect, i, all) => all.findIndex(other => Math.abs(other.top - rect.top) < rect.height / 2) === i);
  return {
    kind: tag.dataset.kind, name: name ? name.textContent : '', text: words.textContent, label: tag.getAttribute('aria-label'),
    width: box.width, list: document.querySelector('#timeline').clientWidth, spills: tag.scrollWidth > tag.clientWidth + 1,
    time: !!time && time.checkVisibility() && time.getBoundingClientRect().width > 0,
    kindLeft: kind.left, kindBottom: kind.bottom, nameBeside: !name || Math.abs(name.getBoundingClientRect().top - kind.top) < kind.height,
    wraps: lines.length, lineLefts: lines.map(rect => rect.left), wordsTop: lines[0]?.top,
    ruleLeft: row.querySelector('.body').getBoundingClientRect().left,
  };
}));

async function review(browser, origin, viewport) {
  const small = viewport === phone.portrait || viewport === phone.landscape;
  const context = await browser.newContext({ viewport, locale: 'zh-CN', ...(small ? { isMobile: true, hasTouch: true } : {}) });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(chart => {
    localStorage.setItem('cheerbook.editor.draft.v2.fixture', JSON.stringify({ chart, version: 2, id: 'fixture', updatedAt: 1 }));
  }, CHART);
  const page = await context.newPage();
  const assertNoErrors = watchPageErrors(page);
  page.setDefaultTimeout(8000);
  await page.goto(origin + '/editor/');
  await page.waitForFunction(() => document.querySelector('#editor')?.inert === false);
  // A phone opens a draft with cheers in it for watching; a wider window opens it for editing.
  if (!small) await page.locator('#mode-watch').click();
  await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'watch');
  const where = `${viewport.width}x${viewport.height}`;
  const shown = (await tags(page)).filter(tag => !/跟唱/.test(tag.label));
  assert.deepEqual(shown.map(tag => [tag.kind, tag.name, tag.text]), ROWS.map(([kind, name, text]) => [kind, name, text]), `${where}: what each cheer shows`);
  for (const [i, tag] of shown.entries()) {
    assert.ok(tag.label.includes(ROWS[i][1]) && tag.label.includes(ROWS[i][2]), `${where}: the spoken name of “${ROWS[i][2]}” carries the same name and words`);
    assert.ok(!tag.spills, `${where}: “${tag.text}” stays inside its row`);
    assert.ok(tag.nameBeside && tag.wordsTop >= tag.kindBottom - 0.5, `${where}: “${tag.text}” sits under the line of its kind and name`);
    assert.ok(tag.lineLefts.every(left => Math.abs(left - tag.kindLeft) <= 0.5), `${where}: every line of “${tag.text}” starts where its kind does (${tag.lineLefts} / ${tag.kindLeft})`);
    if (small) {
      assert.ok(Math.abs(tag.ruleLeft - tag.kindLeft) <= 0.5, `${where}: the rule between rows starts where the words do`);
      assert.ok(tag.time, `${where}: the time column is shown`);
      assert.ok(tag.width > tag.list / 2, `${where}: the words take the width beside the time (${Math.round(tag.width)} of ${tag.list})`);
    }
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${where}: the page does not scroll sideways`);
  // The long ones wrap on a phone, and the wrapped lines are the ones checked above.
  if (small && viewport === phone.portrait) assert.ok(shown.find(tag => tag.text === MIX).wraps > 1, `${where}: the long MIX wraps`);
  if (!small) {
    // The editor's capsules keep their short titles.
    await openMenu(page);
    await page.locator('#mode-edit').click();
    await page.waitForFunction(() => document.querySelector('#editor').dataset.mode === 'edit');
    assert.deepEqual((await tags(page)).filter(tag => !/跟唱/.test(tag.label)).map(tag => tag.text), ROWS.map(row => row[3]), `${where}: editing shows the short titles`);
  }
  await context.close();
  assertNoErrors();
}

async function main() {
  const { work, out } = build();
  let server, browser;
  try {
    server = await serve(out);
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = process.env.BROWSER === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ channel: 'chrome' });
    for (const viewport of [desktop[0], tablet.portrait, tablet.landscape, phone.portrait, phone.landscape]) await review(browser, origin, viewport);
    console.log('watching without lyrics shows whole cheers: ok');
  } finally {
    await browser?.close();
    server?.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { CHART };
if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
